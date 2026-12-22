import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import type {
  AnalyzedToken,
  PlannedToken,
  SegmentPlan,
  SentencePairs,
  TokenLabel,
} from "@app/core";
import { isCounted } from "@app/core";
import { cn } from "./cn.js";

/** When the English of a sentence shows in the side-by-side reader. */
export type EnglishVisibility = "always" | "hard" | "tap";

/** A short word-order note for the structure view ("Verb second" + one line). */
export interface StructureNote {
  label: string;
  note: string;
}

export interface SideBySideProps {
  /** Source text; whitespace between tokens is taken from here. */
  text: string;
  tokens: AnalyzedToken[];
  /** The plan of the page to show. */
  plan: SegmentPlan;
  /** English and word pairs by sentence number (`AnalyzedToken.sent`); missing = loading. */
  pairs?: ReadonlyMap<number, SentencePairs>;
  /** always; hard: only sentences with less than `hardBelow` known; tap: "Show English". */
  visibility?: EnglishVisibility;
  /** Coverage below which a sentence is hard (default 0.85). */
  hardBelow?: number;
  /** Word-order notes by sentence number, shown in the structure view. */
  notes?: ReadonlyMap<number, StructureNote>;
  selectedToken?: number | null;
  /** A Dutch word was chosen (opens the word inspector). */
  onTokenClick?: (i: number) => void;
  /** Open the sentence's details (a click on its English, Ctrl/⌘-click on a Dutch word). */
  onSentenceOpen?: (sent: number, token: number) => void;
  /** Something to show after each Dutch sentence (a play button), given its number and text. */
  sentenceAction?: (sent: number, text: string) => ReactNode;
  /**
   * Heading level by the char where a paragraph starts (its first non-space character): the
   * Dutch side of that paragraph is drawn as a heading.
   */
  headings?: ReadonlyMap<number, 1 | 2 | 3>;
  /** Dutch tokens in one of the learner's highlights: they carry `data-hl`. */
  highlighted?: ReadonlySet<number>;
}

/** The pair a word belongs to: its sentence and the pair's index there. */
interface PairRef {
  sent: number;
  pair: number;
}

/** Soft structure colours (`--pair-1` … `--pair-9` in styles.css). */
const PALETTE_SIZE = 9;

const same = (a: PairRef | null, b: PairRef | null) =>
  a !== null && b !== null && a.sent === b.sent && a.pair === b.pair;

interface Sentence {
  sent: number;
  tokens: AnalyzedToken[];
  /** Source text before the sentence's first token (inside the page). */
  before: string;
  coverage: number;
  /**
   * A heading the analysis joined to the next paragraph's first sentence: this part, up to the
   * blank line, is a row of its own, Dutch only. The rest of the sentence has the English.
   */
  heading?: 1 | 2 | 3;
  /**
   * The part of a sentence before a heading that starts inside it (the paragraph before the
   * heading has no sentence end): a row of its own, Dutch only.
   */
  lead?: boolean;
}

/**
 * Side by side: each sentence of the page with its English, matched sentence by sentence.
 * From 900px the Dutch and the English stand in two columns; narrower, the English sits under
 * each Dutch sentence. Hovering, focusing or clicking a word lights up its partner words on the
 * other side (a split separable verb lights up both parts); a Dutch word also opens the
 * inspector. The structure view colours every pair and adds a word-order note.
 */
export function SideBySide({
  text,
  tokens,
  plan,
  pairs,
  visibility = "hard",
  hardBelow = 0.85,
  notes,
  selectedToken = null,
  onTokenClick,
  onSentenceOpen,
  sentenceAction,
  headings,
  highlighted,
}: SideBySideProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<PairRef | null>(null);
  const [pinned, setPinned] = useState<PairRef | null>(null);
  // Pairs colored by clicking their English, as in the Sentence tab: one sentence, the pairs in
  // the order they were marked (color 1, 2, …).
  const [marked, setMarked] = useState<{ sent: number; pairs: number[] } | null>(null);
  const pressTimer = useRef<number | undefined>(undefined);
  const pressed = useRef(false);
  /** One click: this pair alone (again: none). Add: one more colour (again: that one off). */
  const mark = (ref: PairRef, add: boolean) =>
    setMarked((cur) => {
      if (!add || !cur || cur.sent !== ref.sent) {
        const alone = cur?.sent === ref.sent && cur.pairs.length === 1 && cur.pairs[0] === ref.pair;
        return alone ? null : { sent: ref.sent, pairs: [ref.pair] };
      }
      const pairs = cur.pairs.includes(ref.pair)
        ? cur.pairs.filter((p) => p !== ref.pair)
        : [...cur.pairs, ref.pair];
      return pairs.length ? { sent: ref.sent, pairs } : null;
    });
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const [structure, setStructure] = useState<ReadonlySet<number>>(new Set());
  const active = hover ?? pinned;

  const planned = useMemo(() => new Map(plan.tokens.map((p) => [p.i, p])), [plan]);

  // The page's sentences in order, grouped into paragraphs at blank lines.
  const paragraphs = useMemo(() => {
    const out: Sentence[][] = [[]];
    let cursor = plan.segment.charStart;
    // The end of the last token with text: a paragraph break can be the previous sentence's
    // last token, so it is looked for from there.
    let solid = cursor;
    let cur: Sentence | null = null;
    // Where each sentence's first token with text starts, and whether it was split already.
    let first: number | null = null;
    for (const t of tokens) {
      if (!planned.has(t.i)) continue;
      const blank = cur !== null && /\n[ \t]*\n/.test(text.slice(solid, t.start));
      if (cur === null || t.sent !== cur.sent) {
        const gap = text.slice(cursor, t.start);
        if (blank) out.push([]);
        cur = { sent: t.sent, tokens: [], before: gap, coverage: 1 };
        out[out.length - 1]?.push(cur);
        first = null;
      } else if (blank && first !== null && (headings?.has(first) || headings?.has(t.start))) {
        // The sentence runs on past a blank line from a heading or into one: the heading gets
        // its own row, and so does the part before it.
        const level = headings.get(first);
        if (level) cur.heading = level;
        else cur.lead = true;
        out.push([]);
        cur = { sent: t.sent, tokens: [], before: text.slice(cursor, t.start), coverage: 1 };
        out[out.length - 1]?.push(cur);
        first = null;
      }
      if (first === null && text.slice(t.start, t.end).trim()) first = t.start;
      cur.tokens.push(t);
      cursor = t.end;
      if (text.slice(t.start, t.end).trim()) solid = t.end;
    }
    for (const para of out) {
      for (const s of para) {
        let sum = 0;
        let n = 0;
        for (const t of s.tokens) {
          const p = planned.get(t.i);
          if (!p || !isCounted(t, p)) continue;
          sum += p.pKnown;
          n++;
        }
        s.coverage = n ? sum / n : 1;
      }
    }
    return out.filter((p) => p.length > 0);
  }, [tokens, planned, plan, text, headings]);

  /** Dutch token -> its pair; English token per sentence -> its pair. */
  const index = useMemo(() => {
    const nl = new Map<number, PairRef>();
    const en = new Map<string, PairRef>();
    for (const [sent, s] of pairs ?? []) {
      s.pairs.forEach((p, k) => {
        for (const i of p.nl) nl.set(i, { sent, pair: k });
        for (const j of p.en) en.set(`${sent}:${j}`, { sent, pair: k });
      });
    }
    return { nl, en };
  }, [pairs]);

  const selectedGroup = useMemo(() => {
    const s = new Set<number>();
    if (selectedToken == null) return s;
    s.add(selectedToken);
    const tok = tokens[selectedToken];
    if (tok?.particle_of != null) s.add(tok.particle_of);
    for (const t of tokens) if (t.particle_of === selectedToken) s.add(t.i);
    return s;
  }, [selectedToken, tokens]);

  const firstWord = paragraphs.flat()[0]?.tokens.find((t) => t.is_word)?.i ?? -1;
  const tabStop =
    selectedToken != null && planned.has(selectedToken) && tokens[selectedToken]?.is_word
      ? selectedToken
      : firstWord;

  const toggle = (set: ReadonlySet<number>, n: number) => {
    const next = new Set(set);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    return next;
  };
  const toggleStructure = (sent: number) => {
    setStructure((s) => toggle(s, sent));
    setShown((s) => new Set(s).add(sent)); // the structure needs the English
  };

  /** Move the focus along one side (Dutch or English), or across to the partner. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>, side: "nl" | "en", ref: PairRef | null) => {
    const root = rootRef.current;
    if (!root) return;
    if (["ArrowRight", "ArrowLeft", "j", "k"].includes(e.key)) {
      e.preventDefault();
      const all = Array.from(root.querySelectorAll<HTMLElement>(`[data-side="${side}"]`));
      const dir = e.key === "ArrowRight" || e.key === "j" ? 1 : -1;
      all[all.indexOf(e.currentTarget) + dir]?.focus();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && ref) {
      // To the partner on the other side.
      e.preventDefault();
      const other = side === "nl" ? "en" : "nl";
      root
        .querySelector<HTMLElement>(
          `[data-side="${other}"][data-sent="${ref.sent}"][data-pair="${ref.pair}"]`,
        )
        ?.focus();
    }
  };

  const pairHandlers = (ref: PairRef | null) =>
    ref
      ? {
          // A mouse only: after a tap a phone sends mouse events too, and once the page
          // scrolls (the word sheet opening) they would light whatever word is under the
          // finger's old place instead of the tapped one (which stays pinned).
          onPointerEnter: (e: PointerEvent) => {
            if (e.pointerType === "mouse") setHover(ref);
          },
          onPointerLeave: (e: PointerEvent) => {
            if (e.pointerType === "mouse") setHover(null);
          },
          onFocus: () => setHover(ref),
          onBlur: () => setHover(null),
        }
      : {};

  const pairAttrs = (ref: PairRef | null, structured: boolean) =>
    ref
      ? {
          "data-pair": ref.pair,
          ...(same(ref, active) ? { "data-active": "" } : {}),
          ...(structured
            ? { "data-pc": (ref.pair % PALETTE_SIZE) + 1 }
            : marked?.sent === ref.sent && marked.pairs.includes(ref.pair)
              ? { "data-pc": (marked.pairs.indexOf(ref.pair) % PALETTE_SIZE) + 1 }
              : {}),
        }
      : {};

  const englishOf = (ref: PairRef) => {
    const s = pairs?.get(ref.sent);
    const p = s?.pairs[ref.pair];
    let said = "";
    let end = -1;
    for (const j of p?.en ?? []) {
      const word = s?.englishTokens[j];
      if (!word) continue;
      // "doesn't" is two pieces that touch.
      said += (said && word.start !== end ? " " : "") + word.text;
      end = word.end;
    }
    return said;
  };
  const dutchOf = (ref: PairRef) =>
    (pairs?.get(ref.sent)?.pairs[ref.pair]?.nl ?? []).map((i) => tokens[i]?.text ?? "").join(" ");

  const labelOf = (t: AnalyzedToken, p: PlannedToken): TokenLabel => {
    const verb = t.particle_of != null ? planned.get(t.particle_of)?.label : undefined;
    const label = verb ?? p.label;
    return label === "cloze" ? "known" : label;
  };

  /** A sentence's tokens without the paragraph break it ends with (it showed as an empty line
   *  before the play button). */
  const spoken = (s: Sentence) => {
    let end = s.tokens.length;
    while (end > 0 && !text.slice(s.tokens[end - 1]!.start, s.tokens[end - 1]!.end).trim()) end--;
    return s.tokens.slice(0, end);
  };
  const renderDutch = (s: Sentence, structured: boolean): ReactNode[] => {
    const out: ReactNode[] = [];
    let cursor = s.tokens[0]?.start ?? 0;
    for (const t of spoken(s)) {
      const gap = text.slice(cursor, t.start);
      if (gap) out.push(gap);
      cursor = t.end;
      const p = planned.get(t.i);
      const surface = text.slice(t.start, t.end);
      if (!p || !t.is_word || p.label === "nonword") {
        out.push(surface);
        continue;
      }
      const ref = index.nl.get(t.i) ?? null;
      const en = ref ? englishOf(ref) : "";
      out.push(
        <button
          key={t.i}
          type="button"
          className={cn("k-tok k-sbs-w", t.particle_of != null && "k-tok--particle")}
          data-tok=""
          data-side="nl"
          data-i={t.i}
          data-sent={s.sent}
          data-label={labelOf(t, p)}
          {...(highlighted?.has(t.i) ? { "data-hl": "" } : {})}
          data-selected={selectedGroup.has(t.i)}
          tabIndex={t.i === tabStop ? 0 : -1}
          {...(en ? { "aria-label": `${surface} (English: ${en})` } : {})}
          {...pairAttrs(ref, structured)}
          {...pairHandlers(ref)}
          onClick={(e: MouseEvent) => {
            if (e.altKey) {
              toggleStructure(s.sent);
              return;
            }
            if ((e.ctrlKey || e.metaKey) && onSentenceOpen) {
              onSentenceOpen(s.sent, t.i);
              return;
            }
            if (ref) setPinned(ref);
            onTokenClick?.(t.i);
          }}
          onKeyDown={(e) => onKeyDown(e, "nl", ref)}
        >
          {surface}
        </button>,
      );
    }
    return out;
  };

  const renderEnglish = (s: Sentence, sp: SentencePairs, structured: boolean): ReactNode[] => {
    const out: ReactNode[] = [];
    let cursor = 0;
    sp.englishTokens.forEach((et, j) => {
      const gap = sp.english.slice(cursor, et.start);
      if (gap) out.push(gap);
      cursor = et.end;
      const ref = index.en.get(`${s.sent}:${j}`) ?? null;
      if (!ref) {
        out.push(et.text);
        return;
      }
      out.push(
        <button
          key={j}
          type="button"
          className="k-sbs-w k-sbs-en-w"
          data-side="en"
          data-sent={s.sent}
          tabIndex={-1}
          aria-label={`${et.text} (Dutch: ${dutchOf(ref)})`}
          aria-pressed={
            same(ref, pinned) || (marked?.sent === ref.sent && marked.pairs.includes(ref.pair))
          }
          {...pairAttrs(ref, structured)}
          {...pairHandlers(ref)}
          // A long press adds a colour on a phone, as Ctrl+click does with a mouse.
          onPointerDown={(e) => {
            if (e.pointerType === "mouse") return;
            pressed.current = false;
            window.clearTimeout(pressTimer.current);
            pressTimer.current = window.setTimeout(() => {
              pressed.current = true;
              mark(ref, true);
            }, 450);
          }}
          onPointerUp={() => window.clearTimeout(pressTimer.current)}
          onPointerCancel={() => window.clearTimeout(pressTimer.current)}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e: MouseEvent) => {
            if (pressed.current) {
              pressed.current = false;
              return;
            }
            mark(ref, e.ctrlKey || e.metaKey);
          }}
          onKeyDown={(e) => onKeyDown(e, "en", ref)}
        >
          {et.text}
        </button>,
      );
    });
    const rest = sp.english.slice(cursor);
    if (rest) out.push(rest);
    return out;
  };

  const renderRow = (s: Sentence, level: 1 | 2 | 3 | undefined): ReactNode => {
    const sp = pairs?.get(s.sent);
    const hard = s.coverage < hardBelow;
    const visible = visibility === "always" || (visibility === "hard" && hard) || shown.has(s.sent);
    const structured = structure.has(s.sent) && visible && !!sp?.english;
    const dutch = renderDutch(s, structured);
    if (s.lead) {
      // The part of a sentence before a heading: Dutch only, the English is on the last row.
      return (
        <div key={`${s.sent}-lead`} className="k-sbs-row" data-sent={s.sent}>
          <p className="k-sbs-nl" lang="nl">
            {dutch}
          </p>
        </div>
      );
    }
    if (s.heading) {
      // A heading split from its sentence: Dutch only, the English is on the rest's row.
      return (
        <div key={`${s.sent}-head`} className="k-sbs-row" data-sent={s.sent} data-head="">
          <p
            className="k-sbs-nl k-head"
            lang="nl"
            role="heading"
            aria-level={s.heading + 1}
            data-level={s.heading}
          >
            {dutch}
          </p>
        </div>
      );
    }
    // The tail: the last word with the punctuation after it (strings without spaces).
    let cut = dutch.length;
    while (cut > 0 && typeof dutch[cut - 1] === "string" && !/\s/.test(dutch[cut - 1] as string))
      cut--;
    if (cut > 0 && typeof dutch[cut - 1] !== "string") cut--;
    const tail = dutch.splice(cut);
    const note = notes?.get(s.sent);
    const noteId = `k-sbs-note-${s.sent}`;
    let english: ReactNode;
    if (!visible) {
      english = (
        <button
          type="button"
          className="k-sbs-show"
          onClick={() => setShown((cur) => new Set(cur).add(s.sent))}
        >
          Show English
        </button>
      );
    } else if (!sp) {
      english = <span className="k-sbs-wait" aria-label="Translating" />;
    } else if (!sp.english) {
      english = <span className="k-sbs-none">No translation for this sentence.</span>;
    } else {
      english = (
        <span
          className="k-sbs-en-text"
          {...(sp.source === "ai"
            ? { title: "Translated by your AI provider" }
            : sp.source === "story"
              ? { title: "The story's own translation" }
              : {})}
        >
          {renderEnglish(s, sp, structured)}
        </span>
      );
    }
    return (
      <div
        key={s.sent}
        className="k-sbs-row"
        data-sent={s.sent}
        {...(structured ? { "data-structure": "" } : {})}
        {...(hard ? { "data-hard": "" } : {})}
        {...(level ? { "data-head": "" } : {})}
      >
        <p
          className={cn("k-sbs-nl", level && "k-head")}
          lang="nl"
          {...(level ? { role: "heading", "aria-level": level + 1, "data-level": level } : {})}
        >
          {dutch}
          {/* The last word and the play button stay on one line (it wrapped alone). */}
          <span className="k-sbs-tail">
            {tail}
            {sentenceAction && spoken(s).length
              ? sentenceAction(
                  s.sent,
                  text.slice(spoken(s)[0]!.start, spoken(s)[spoken(s).length - 1]!.end),
                )
              : null}
          </span>
        </p>
        <div className="k-sbs-en" lang="en">
          {english}
        </div>
        {visible && sp?.english ? (
          <button
            type="button"
            className="k-sbs-struct"
            aria-pressed={structured}
            {...(structured && note ? { "aria-describedby": noteId } : {})}
            title={
              structured
                ? "Hide the structure (Alt-click a word)"
                : "Show the structure (Alt-click a word)"
            }
            aria-label="Structure"
            onClick={() => toggleStructure(s.sent)}
          >
            {/* Mock 14, A: a small ⇄ in the left margin, where Read has its grammar lines. */}
            <span aria-hidden>⇄</span>
          </button>
        ) : null}
        {structured ? (
          <p className="k-sbs-note" id={noteId}>
            {note ? (
              <>
                <strong>{note.label}.</strong> {note.note}
              </>
            ) : (
              "Each color is one pair of Dutch and English words."
            )}
          </p>
        ) : null}
      </div>
    );
  };

  // The box is a size container: the two columns follow the width the reader really has
  // (beside the sidebar and the word panel), not the window's.
  return (
    <div className="k-sbs-box">
      <div
        ref={rootRef}
        className="k-sbs"
        onMouseLeave={() => setHover(null)}
        aria-describedby="k-sbs-help"
      >
        <p id="k-sbs-help" className="k-sr">
          Each Dutch sentence with its English. Arrow keys move along a side; up and down jump to
          the partner word on the other side.
        </p>
        {paragraphs.map((para, k) => {
          // The paragraph's first character that is not a space, as the Reader keys headings. A
          // sentence that runs on past a blank line (a heading without a full stop can join the
          // next paragraph's first sentence) is not drawn as a heading.
          const solid = para
            .flatMap((s) => s.tokens)
            .filter((t) => text.slice(t.start, t.end).trim());
          const first = solid[0];
          const last = solid[solid.length - 1];
          const level =
            first && last && !/\n[ \t]*\n/.test(text.slice(first.start, last.end))
              ? headings?.get(first.start)
              : undefined;
          return (
            <div key={k} className="k-sbs-para">
              {para.map((s) => renderRow(s, level))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
