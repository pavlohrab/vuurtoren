import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { AnalyzedToken, PlannedToken, SegmentPlan, TokenLabel } from "@app/core";
import { stripAccents } from "@app/core";
import { cn } from "./cn.js";
import type { ReaderMode } from "./types.js";
/** A not-yet-studied word from this recall on reads as probably known (plan's UNKNOWN_THRESHOLD). */
const PROBABLY_KNOWN = 0.5;

export interface ReaderProps {
  /** Source text; whitespace between tokens is taken from here. */
  text: string;
  tokens: AnalyzedToken[];
  /** Plans for the segments to render (pass one for a single segment, all for the full text). */
  plans: SegmentPlan[];
  selectedToken?: number | null;
  /** Cloze tokens whose answer is shown. */
  revealed?: ReadonlySet<number>;
  onTokenClick?: (i: number) => void;
  /**
   * A cloze was answered. `hints`: 0 none, 1 first letter + length shown, 2 revealed (gave up;
   * `answer` is then "").
   */
  onClozeAnswer?: (i: number, answer: string, hints: number) => void;
  /** Translations keyed by token index: inline in gloss mode, meaning hints on clozes. */
  glosses?: Readonly<Record<number, string>>;
  /**
   * Where a guessed translation came from ("from woord + -loos", "in this sentence"): such
   * glosses are shown lighter, with the note in the tooltip.
   */
  glossNotes?: Readonly<Record<number, string>>;
  /** read: clozes shown as plain words; cloze/undefined: blanks; gloss: glosses shown inline. */
  mode?: ReaderMode;
  /** Show cloze blanks. Default: only in cloze mode (or when no mode is given). */
  blanks?: boolean;
  /**
   * Grammar spotlights: token index -> short description of the constructions it belongs to
   * (e.g. "Inversion · Separable verbs"). Those words get a quiet underline; clicking them still
   * calls `onTokenClick`.
   */
  spotlights?: ReadonlyMap<number, string>;
  /** Tokens of the grammar hit the learner jumped to: their underline is a little stronger. */
  spotlightCurrent?: ReadonlySet<number>;
  /**
   * Margin marks: sentence number (`AnalyzedToken.sent`) -> accessible name of the mark
   * ("Grammar: Separable verbs"). A tiny line in the left margin beside the sentence's first
   * line; clicking it calls `onMarkClick` with the mark element (to anchor a popover).
   */
  marks?: ReadonlyMap<number, string>;
  /** The sentence whose mark is open (drawn active, `aria-expanded`). */
  openMark?: number | null;
  onMarkClick?: (sent: number, anchor: HTMLElement) => void;
  /**
   * Reading focus: dim every paragraph except the current one (the one with the keyboard focus
   * or the selected word, else the one in the middle of the viewport).
   */
  focusParagraphs?: boolean;
  /**
   * Heading level by the char where a paragraph starts (its first non-space character, as in
   * `paragraphStarts`). That paragraph is drawn as a heading; its words stay words.
   */
  headings?: ReadonlyMap<number, 1 | 2 | 3>;
  /** Tokens in one of the learner's highlights: they and their blanks carry `data-hl`. */
  highlighted?: ReadonlySet<number>;
}

/** Letter hint: the first `shown` letters, then one underscore per remaining letter. */
function letterHint(word: string, shown = 1): string {
  const chars = [...word];
  return chars.map((c, k) => (k < shown || !/\p{L}/u.test(c) ? c : "_")).join(" ");
}

/**
 * Cloze help ladder: 0 meaning (tooltip on focus) → 1 first letter → 2 first half → reveal.
 * `onClozeAnswer` receives the level used; a reveal is reported as answer "" with level 3.
 */
const CLOZE_REVEAL_LEVEL = 3;
const HINT_TITLES = ["Show the first letter (?)", "Show half of the word (?)", "Show the word (?)"];

/** Opacity of the "learning" underline: fades as recall grows, clamped to 0.25..1. */
export function learningOpacity(pKnown: number): number {
  return Math.max(0.25, Math.min(1, 1 - pKnown));
}

/** Lower-case, NFC-normalised, trimmed form used to compare an answer with the word. */
const normalize = (s: string) => s.normalize("NFC").trim().toLocaleLowerCase();

/**
 * How an answer compares with the target word. Matching is case-insensitive and
 * Unicode-normalised (NFC). Missing diacritics ("een" for "één", "cafe" for "café") count as
 * correct, because learners often type without them; the result is then "accents" so the UI
 * can add a quiet note. Anything else is "incorrect".
 */
export function matchAnswer(answer: string, target: string): "exact" | "accents" | "incorrect" {
  if (normalize(answer) === normalize(target)) return "exact";
  return stripAccents(normalize(answer)) === stripAccents(normalize(target))
    ? "accents"
    : "incorrect";
}

/** Renders analysed text with word-state treatments, cloze blanks and keyboard navigation. */
function ReaderView({
  text,
  tokens,
  plans,
  selectedToken = null,
  revealed,
  onTokenClick,
  onClozeAnswer,
  glosses,
  glossNotes,
  mode,
  blanks,
  spotlights,
  spotlightCurrent,
  marks,
  openMark = null,
  onMarkClick,
  focusParagraphs = false,
  headings,
  highlighted,
}: ReaderProps) {
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [hints, setHints] = useState<Record<number, number>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  // Token to focus after the next render (the answered word, when no blank follows).
  const focusAfterRender = useRef<number | null>(null);
  useEffect(() => {
    const i = focusAfterRender.current;
    if (i === null) return;
    focusAfterRender.current = null;
    rootRef.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.focus();
  }, [answers]);

  // Reading focus: the current paragraph follows the keyboard focus and the selected word,
  // and the middle of the viewport while scrolling (whichever happened last).
  const [currentPara, setCurrentPara] = useState<number | null>(null);
  useEffect(() => {
    if (!focusParagraphs) return;
    const root = rootRef.current;
    if (!root) return;
    const paras = () => Array.from(root.querySelectorAll<HTMLElement>(":scope > p"));
    const indexOf = (el: Element | null) => {
      const p = el?.closest(".k-reader > p");
      return p ? paras().indexOf(p as HTMLElement) : -1;
    };
    const fromSelection = () => {
      const sel = selectedToken != null ? root.querySelector(`[data-i="${selectedToken}"]`) : null;
      const k =
        indexOf(document.activeElement) >= 0 ? indexOf(document.activeElement) : indexOf(sel);
      return k;
    };
    // The middle of what is scrolled: the nearest scrolling ancestor (Scroll's inner scroller),
    // else the window.
    const scroller = (): HTMLElement | null => {
      for (let el = root.parentElement; el; el = el.parentElement) {
        const y = getComputedStyle(el).overflowY;
        if (y === "auto" || y === "scroll") return el;
      }
      return null;
    };
    const fromViewport = () => {
      const box = scroller()?.getBoundingClientRect();
      const mid = box ? (box.top + box.bottom) / 2 : window.innerHeight / 2;
      let bestK = 0;
      let bestD = Infinity;
      paras().forEach((p, k) => {
        const r = p.getBoundingClientRect();
        const d =
          r.top <= mid && r.bottom >= mid
            ? 0
            : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      });
      return bestK;
    };
    const initial = fromSelection();
    setCurrentPara(initial >= 0 ? initial : fromViewport());
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setCurrentPara(fromViewport()));
    };
    const onFocus = () => {
      const k = indexOf(document.activeElement);
      if (k >= 0) setCurrentPara(k);
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    root.addEventListener("focusin", onFocus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll, { capture: true });
      root.removeEventListener("focusin", onFocus);
    };
  }, [focusParagraphs, selectedToken]);

  const planned = useMemo(() => {
    const m = new Map<number, PlannedToken>();
    for (const p of plans) for (const t of p.tokens) m.set(t.i, t);
    return m;
  }, [plans]);

  /**
   * Tokens whose word already came earlier on this page: a word to learn is marked strongly
   * once, then lightly, and Gloss mode gives its English once (a tap still shows it).
   */
  const repeats = useMemo(() => {
    const seen = new Set<string>();
    const out = new Set<number>();
    for (const pl of plans)
      for (const p of pl.tokens) {
        const t = tokens[p.i];
        if (p.key === null || !t?.is_word || t.particle_of != null) continue;
        if (p.label === "nonword" || p.label === "ignored" || p.label === "cloze") continue;
        if (seen.has(p.key)) out.add(p.i);
        else seen.add(p.key);
      }
    return out;
  }, [plans, tokens]);

  const clickable = (t: AnalyzedToken) => {
    const p = planned.get(t.i);
    return p !== undefined && p.label !== "nonword" && t.is_word;
  };

  /**
   * Label to style a token with: detached particles borrow their verb's, except that a cloze
   * verb must not turn its particle into a second blank; the particle then keeps its own
   * planned label (a cloze one degrades to a plain known word).
   */
  const labelOf = (t: AnalyzedToken): TokenLabel => {
    const own = planned.get(t.i)?.label ?? "nonword";
    if (t.particle_of == null) return own;
    const verb = planned.get(t.particle_of)?.label ?? own;
    if (verb !== "cloze") return verb;
    return own === "cloze" ? "known" : own;
  };

  // The roving-tabindex anchor: the selected token, else the first clickable one.
  const firstClickable = tokens.find((t) => planned.has(t.i) && clickable(t))?.i ?? -1;
  const tabStop =
    selectedToken != null && planned.has(selectedToken) ? selectedToken : firstClickable;
  const selectedGroup = useMemo(() => {
    const s = new Set<number>();
    if (selectedToken == null) return s;
    s.add(selectedToken);
    const tok = tokens[selectedToken];
    if (tok?.particle_of != null) s.add(tok.particle_of);
    for (const t of tokens) if (t.particle_of === selectedToken) s.add(t.i);
    return s;
  }, [selectedToken, tokens]);

  const move = (from: HTMLElement, dir: 1 | -1) => {
    const els = Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[data-tok]") ?? []);
    const next = els[els.indexOf(from) + dir];
    next?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>, i: number) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onTokenClick?.(i);
    } else if (e.key === "ArrowRight" || e.key === "j") {
      e.preventDefault();
      move(e.currentTarget, 1);
    } else if (e.key === "ArrowLeft" || e.key === "k") {
      e.preventDefault();
      move(e.currentTarget, -1);
    }
  };

  const renderToken = (t: AnalyzedToken): ReactNode => {
    const p = planned.get(t.i);
    const surface = text.slice(t.start, t.end);
    if (!p || p.label === "nonword" || !t.is_word) return surface;

    const label = labelOf(t);
    const gloss = glosses?.[t.i];
    const isSelected = selectedGroup.has(t.i);
    const hl = highlighted?.has(t.i) ? { "data-hl": "" } : {};

    const showBlanks = blanks ?? (mode === undefined || mode === "cloze");
    if (label === "cloze" && showBlanks) {
      const answer = answers[t.i];
      const hint = hints[t.i] ?? 0;
      const show = revealed?.has(t.i) === true || answer !== undefined;
      if (!show) {
        const advanceHint = () => {
          if (hint >= CLOZE_REVEAL_LEVEL - 1) {
            // last step = reveal (counts as not recalled)
            setAnswers((a) => ({ ...a, [t.i]: "" }));
            setHints((h) => ({ ...h, [t.i]: CLOZE_REVEAL_LEVEL }));
            onClozeAnswer?.(t.i, "", CLOZE_REVEAL_LEVEL);
          } else setHints((h) => ({ ...h, [t.i]: hint + 1 }));
        };
        const shownLetters = hint >= 2 ? Math.ceil([...surface].length / 2) : 1;
        const hintId = `k-cloze-hint-${t.i}`;
        return (
          <span key={t.i} className={cn("k-cloze-wrap", hint >= 1 && "k-cloze-wrap--pinned")}>
            {gloss ? (
              <span id={hintId} className="k-cloze-hint" role="tooltip" title={gloss}>
                {gloss}
              </span>
            ) : null}
            <input
              data-tok=""
              data-blank={t.i}
              {...hl}
              className="k-cloze"
              type="text"
              size={Math.max(3, surface.length + 1)}
              aria-label="Fill in the missing word (press ? for a hint)"
              {...(gloss ? { "aria-describedby": hintId } : {})}
              {...(hint >= 1 ? { placeholder: letterHint(surface, shownLetters) } : {})}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "?") {
                  e.preventDefault();
                  advanceHint();
                } else if (e.key === "Enter" && e.currentTarget.value.trim() !== "") {
                  const value = e.currentTarget.value.trim();
                  // Move on: the next blank if there is one, else the answered word.
                  const blanks = Array.from(
                    rootRef.current?.querySelectorAll<HTMLInputElement>("input.k-cloze") ?? [],
                  );
                  const next = blanks[blanks.indexOf(e.currentTarget) + 1];
                  if (next) next.focus();
                  else focusAfterRender.current = t.i;
                  setAnswers((a) => ({ ...a, [t.i]: value }));
                  onClozeAnswer?.(t.i, value, hint);
                }
              }}
            />
            <button
              type="button"
              className="k-cloze-hintbtn"
              tabIndex={-1}
              aria-label={(HINT_TITLES[hint] ?? "Show the word").replace(" (?)", "")}
              title={HINT_TITLES[hint] ?? "Show the word"}
              onClick={advanceHint}
            >
              ?
            </button>
          </span>
        );
      }
      const match = answer ? matchAnswer(answer, surface) : null;
      const result =
        answer === undefined
          ? undefined
          : answer === ""
            ? "revealed"
            : match === "incorrect"
              ? "incorrect"
              : "correct";
      return (
        <span
          key={t.i}
          data-tok=""
          data-i={t.i}
          data-label="cloze"
          {...hl}
          {...(result ? { "data-result": result } : {})}
          data-selected={isSelected}
          className="k-tok"
          role="button"
          tabIndex={t.i === tabStop ? 0 : -1}
          {...(match === "accents"
            ? { "data-note": "accents", title: "Correct, but check the accents" }
            : gloss
              ? { title: gloss }
              : {})}
          onClick={() => onTokenClick?.(t.i)}
          onKeyDown={(e) => onKeyDown(e, t.i)}
        >
          {result === "incorrect" ? <s className="k-cloze-attempt">{answer}</s> : null}
          {surface}
        </span>
      );
    }

    // In read mode a cloze degrades to a plain (known/learning-style) word.
    const shownLabel: TokenLabel = label === "cloze" ? "known" : label;
    const spot = spotlights?.get(t.i);
    const glossNote = glossNotes?.[t.i];
    const repeat = repeats.has(t.i);
    // Not studied yet but probably known (recall ≥ 50%): plain, not a loud "new".
    const probable = shownLabel === "new" && p.pKnown >= PROBABLY_KNOWN;
    const glossTitle = gloss && glossNote ? `${gloss} · ${glossNote}` : gloss;
    const title =
      gloss && mode === "gloss" ? (spot ? `${glossTitle} · ${spot}` : glossTitle) : spot;
    return (
      <span
        key={t.i}
        data-tok=""
        data-i={t.i}
        data-label={shownLabel}
        {...hl}
        data-pos={t.pos}
        {...(repeat ? { "data-repeat": "" } : {})}
        {...(probable ? { "data-probable": "" } : {})}
        data-selected={isSelected}
        {...(isSelected && t.i !== selectedToken ? { "data-partner": "" } : {})}
        className={cn(
          "k-tok",
          t.particle_of != null && "k-tok--particle",
          spot !== undefined && "k-tok--spot",
          spot !== undefined && spotlightCurrent?.has(t.i) && "k-tok--spot-current",
        )}
        role="button"
        tabIndex={t.i === tabStop ? 0 : -1}
        {...(title ? { title } : {})}
        {...(spot ? { "aria-description": `Grammar: ${spot}` } : {})}
        {...(gloss && mode === "gloss" && !repeat ? { "data-gloss": gloss } : {})}
        {...(shownLabel === "learning"
          ? {
              style: {
                textDecorationColor: `color-mix(in srgb, var(--state-learning-line) ${Math.round(learningOpacity(p.pKnown) * 100)}%, transparent)`,
              },
            }
          : {})}
        onClick={() => onTokenClick?.(t.i)}
        onKeyDown={(e) => onKeyDown(e, t.i)}
      >
        {surface}
        {gloss && mode === "gloss" && !repeat ? (
          <sup className={cn("k-gloss-mark", glossNote && "k-gloss-mark--guess")} lang="en">
            {gloss}
          </sup>
        ) : null}
      </span>
    );
  };

  const renderMark = (sent: number, label: string): ReactNode => (
    <button
      key={`mark-${sent}`}
      type="button"
      className="k-gmark"
      data-sent={sent}
      data-open={openMark === sent}
      aria-label={label}
      aria-expanded={openMark === sent}
      aria-haspopup="dialog"
      title={label}
      onClick={(e) => onMarkClick?.(sent, e.currentTarget)}
    />
  );

  // Build paragraphs from the tokens inside the planned region, keeping gaps from `text`. Each
  // paragraph keeps the char of its first non-space character (null: none yet), for headings.
  const buildParagraphs = (): { nodes: ReactNode[]; start: number | null }[] => {
    const inRegion = tokens.filter((t) => planned.has(t.i));
    if (plans.length === 0 || inRegion.length === 0) {
      const plain: { nodes: ReactNode[]; start: number | null }[] = [];
      const add = (from: number, to: number) => {
        const s = text.slice(from, to);
        const lead = s.search(/\S/);
        plain.push({ nodes: [s], start: lead < 0 ? null : from + lead });
      };
      let from = 0;
      for (const m of text.matchAll(/\n[ \t]*\n/g)) {
        add(from, m.index);
        from = m.index + m[0].length;
      }
      add(from, text.length);
      return plain;
    }
    const regionStart = Math.min(...plans.map((p) => p.segment.charStart));
    const regionEnd = Math.max(...plans.map((p) => p.segment.charEnd));
    const out: { nodes: ReactNode[]; start: number | null }[] = [{ nodes: [], start: null }];
    const push = (node: ReactNode, at: number) => {
      const para = out[out.length - 1]!;
      para.nodes.push(node);
      para.start ??= at;
    };
    let cursor = regionStart;
    const addGap = (gap: string, at: number) => {
      if (!gap) return;
      const re = /\n[ \t]*\n\s*/g;
      let from = 0;
      const part = (to: number) => {
        const s = gap.slice(from, to);
        if (!s) return;
        const lead = s.search(/\S/);
        if (lead < 0) out[out.length - 1]!.nodes.push(s);
        else push(s, at + from + lead);
      };
      for (const m of gap.matchAll(re)) {
        part(m.index);
        out.push({ nodes: [], start: null });
        from = m.index + m[0].length;
      }
      part(gap.length);
    };
    let lastSent: number | null = null;
    for (const t of inRegion) {
      // The analysis can return a blank line as a token of its own (spaCy's SPACE): it is a
      // gap, so a new paragraph starts there instead of an empty line inside one (the book
      // then began a page with that empty line).
      if (!text.slice(t.start, t.end).trim()) {
        addGap(text.slice(cursor, t.end), cursor);
        cursor = t.end;
        continue;
      }
      addGap(text.slice(cursor, t.start), cursor);
      // A dash or a quote before the first word is not it: a line can break after "– ".
      if (t.sent !== lastSent && /[\p{L}\p{N}]/u.test(text.slice(t.start, t.end))) {
        lastSent = t.sent;
        const label = marks?.get(t.sent);
        // The mark and the sentence's first word share one span, so the mark goes to the next
        // line with the word. Every sentence has the span, also without a mark. A mark that
        // arrives later then leaves the word and its focus in place.
        push(
          <span key={`sent-${t.i}`} className="k-sent">
            {label !== undefined ? renderMark(t.sent, label) : null}
            {renderToken(t)}
          </span>,
          t.start,
        );
      } else push(renderToken(t), t.start);
      cursor = t.end;
    }
    addGap(text.slice(cursor, regionEnd), cursor);
    return out.filter((p) => p.nodes.some((n) => (typeof n === "string" ? n.trim() : true)));
  };

  return (
    <div
      ref={rootRef}
      className={cn("k-reader", focusParagraphs && "k-reader--focus")}
      data-mode={mode}
      data-spots={spotlights?.size ? "" : undefined}
      lang="nl"
    >
      {buildParagraphs().map(({ nodes, start }, idx) => {
        const level = start === null ? undefined : headings?.get(start);
        return (
          <p
            key={idx}
            {...(focusParagraphs && idx === currentPara ? { "data-current": "" } : {})}
            {...(level
              ? {
                  role: "heading",
                  "aria-level": level + 1,
                  className: "k-head",
                  "data-level": level,
                }
              : {})}
          >
            {nodes}
          </p>
        );
      })}
    </div>
  );
}

/**
 * Memo'd: it draws every word of a text, so it draws again only when its own props change, not
 * on each state change of the page around it.
 */
export const Reader = memo(ReaderView);
