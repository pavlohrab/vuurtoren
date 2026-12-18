import { type MenuItem, MenuButton } from "../library/MenuButton.js";
import { Check, ChevronLeft, ChevronRight, Plus, Undo2 } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { paragraphStarts } from "@app/core";
import { Button } from "@app/ui";
import {
  type ReviewFlag,
  type ReviewImage,
  type ReviewState,
  backInsertions,
  bringBack,
  fixFlag,
  keepFlag,
  leaveOut,
  nextOpen,
  openCount,
  rebase,
  reopenFlag,
  reviewOutline,
  reviewText,
  shownWord,
  stateOffset,
  strikeMarked,
  toggleHeading,
} from "../../services/ocrReview.js";
import { CheckOutline } from "./CheckOutline.js";
import { LeftOut, reasonLabel, shortText } from "./LeftOut.js";
import "./ocrReview.css";

const REASON: Record<ReviewFlag["reason"], string> = {
  unknown: "Not a Dutch word",
  hyphen: "Word split over a line end",
  confusable: "Often a misreading",
  low: "Unclear in the scan",
};

/** Natural size of an image (from the props when known, else measured once loaded). */
function useImageSize(img: ReviewImage | null | undefined): { w: number; h: number } | null {
  const [measured, setMeasured] = useState<{ src: string; w: number; h: number } | null>(null);
  const src = img?.src;
  useEffect(() => {
    if (!src || (img?.width && img.height)) return;
    const el = new Image();
    el.onload = () => setMeasured({ src, w: el.naturalWidth, h: el.naturalHeight });
    el.src = src;
  }, [src, img?.width, img?.height]);
  if (img?.width && img.height) return { w: img.width, h: img.height };
  return measured && measured.src === src ? { w: measured.w, h: measured.h } : null;
}

/** The scan around one word, enlarged: a CSS crop of the page picture. */
function WordCrop({ flag, img }: { flag: ReviewFlag; img: ReviewImage | null | undefined }) {
  const size = useImageSize(img);
  if (img === undefined) return <div className="ocr-crop ocr-crop--empty" aria-hidden />;
  if (!img || !size) return null;
  const { x, y, w, h } = flag.box;
  const padX = Math.max(0.03, w * 0.35);
  const padY = h * 0.9;
  const cx = Math.max(0, x - padX);
  const cy = Math.max(0, y - padY);
  const cw = Math.min(1 - cx, w + 2 * padX);
  const ch = Math.min(1 - cy, h + 2 * padY);
  const ratio = (cw * size.w) / (ch * size.h);
  // The box keeps the crop's shape: its width is capped by the height limit too (in the CSS), so
  // the whole crop shows and none of it is cut off.
  return (
    <div
      className="ocr-crop"
      role="img"
      aria-label={`The scan of “${flag.word}”`}
      style={{
        ["--crop-ratio" as string]: String(ratio),
        aspectRatio: String(ratio),
        backgroundImage: `url("${img.src}")`,
        backgroundSize: `${100 / cw}% auto`,
        backgroundPosition: `${cw < 1 ? (cx / (1 - cw)) * 100 : 0}% ${
          ch < 1 ? (cy / (1 - ch)) * 100 : 0
        }%`,
      }}
    />
  );
}

/** What a run of the text is part of: a heading (its level) and a marked block (struck or not). */
interface RunStyle {
  heading?: 1 | 2 | 3;
  struck?: boolean;
}

/**
 * The text cut into runs and flags, with what goes between them: each page's left-out blocks
 * after its text (at the paragraph where its last one would go back), the brought-back blocks
 * where they go into the text, a Heading toggle at each paragraph start but a marked block's
 * (while marking headings) and a marked block's label and toggle at its start. A text run's `gap`
 * is the paragraph break before a page's left-out blocks: kept in the text, not shown (their
 * margin stands in for it).
 */
type Piece =
  | ({ kind: "text"; s: string; gap?: string } & RunStyle)
  | ({ kind: "flag"; i: number } & RunStyle)
  | { kind: "heading"; at: number; on: boolean; name: string }
  | { kind: "mark"; m: number }
  | { kind: "leftOut"; page: number }
  | { kind: "back"; i: number; lead: string; block: string; tail: string };

function pieces(state: ReviewState, marking: boolean): Piece[] {
  const { text, flags, outline, marked, leftOut } = state;
  const inFlag = (pos: number) => flags.some((f) => f.start < pos && pos < f.end);
  const out = (pos: number) => {
    const f = flags.find((g) => g.start < pos && pos < g.end);
    return f ? f.end : pos;
  };
  const inside = (pos: number, start: number, length: number) =>
    start <= pos && pos < start + length;

  // What goes at each offset, in this order: the pages' left-out blocks, then a Heading toggle,
  // then a marked block's label.
  const at = new Map<number, Piece[]>();
  const put = (pos: number, p: Piece) => at.set(pos, [...(at.get(pos) ?? []), p]);
  const starts = paragraphStarts(text);
  const away = leftOut.filter((b) => !b.back);
  const pages = [...new Set(away.map((b) => b.page))].sort((a, b) => a - b);
  for (const page of pages) {
    // Where the page's last block goes back: the end of its text (or the next paragraph's start).
    const last = Math.max(...away.filter((b) => b.page === page).map((b) => b.at));
    put(out(starts.find((p) => p >= last) ?? text.length), { kind: "leftOut", page });
  }
  for (const { i, edit } of backInsertions(state)) {
    const block = leftOut[i]?.text ?? "";
    const from = edit.text.indexOf(block);
    put(edit.start, {
      kind: "back",
      i,
      lead: edit.text.slice(0, from),
      block,
      tail: edit.text.slice(from + block.length),
    });
  }
  if (marking) {
    starts.forEach((p, k) => {
      if (inFlag(p) || marked.some((m) => inside(p, m.offset, m.length))) return;
      put(p, {
        kind: "heading",
        at: p,
        on: outline.some((o) => o.char === p),
        name: shortText(text.slice(p, starts[k + 1] ?? text.length)),
      });
    });
  }
  marked.forEach((m, k) => {
    if (!inFlag(m.offset)) put(m.offset, { kind: "mark", m: k });
  });

  const cuts = new Set([0, text.length, ...at.keys()]);
  for (const f of flags) cuts.add(f.start).add(f.end);
  for (const o of outline) cuts.add(o.char).add(o.char + o.text.length);
  for (const m of marked) cuts.add(m.offset).add(m.offset + m.length);
  const sorted = [...cuts].filter((c) => c >= 0 && c <= text.length && !inFlag(c));
  sorted.sort((a, b) => a - b);

  const list: Piece[] = [];
  for (let k = 0; k < sorted.length; k++) {
    const a = sorted[k] as number;
    list.push(...(at.get(a) ?? []));
    const b = sorted[k + 1];
    if (b === undefined) break;
    const level = outline.find((o) => inside(a, o.char, o.text.length))?.level;
    const struck = marked.some((m) => m.struck && inside(a, m.offset, m.length));
    const style: RunStyle = {
      ...(level ? { heading: level } : {}),
      ...(struck ? { struck } : {}),
    };
    const i = flags.findIndex((f) => f.start === a);
    // The break before a page's left-out blocks is their margin, the same after every page.
    const run = text.slice(a, b);
    const s = at.get(b)?.some((p) => p.kind === "leftOut") ? run.trimEnd() : run;
    const gap = run.slice(s.length);
    list.push(
      i >= 0
        ? { kind: "flag", i, ...style }
        : { kind: "text", s, ...(gap ? { gap } : {}), ...style },
    );
  }
  return list;
}

/** The page picture with a quiet frame around the chosen word. */
function PageView({ flag, img }: { flag: ReviewFlag | undefined; img: ReviewImage | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const size = useImageSize(img);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !flag || !size) return;
    const shownHeight = (el.clientWidth / size.w) * size.h;
    el.scrollTop = Math.max(0, flag.box.y * shownHeight - el.clientHeight / 2);
  }, [flag, size]);
  if (!img) return null;
  return (
    <div className="ocr-page" ref={scroller}>
      <div className="ocr-page__frame">
        <img src={img.src} alt="The scanned page" />
        {flag ? (
          <span
            className="ocr-page__mark"
            aria-hidden
            style={{
              left: `${flag.box.x * 100}%`,
              top: `${flag.box.y * 100}%`,
              width: `${flag.box.w * 100}%`,
              height: `${flag.box.h * 100}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export interface OcrReviewProps {
  value: ReviewState;
  onChange: (next: ReviewState) => void;
  /** Picture of a page: undefined while it loads, null when there is none. */
  image: (page: number) => ReviewImage | null | undefined;
  /** Offer "Edit the whole text" (a plain text box). */
  allowTextEdit?: boolean;
  /** The buttons in the bar above the text: Cancel and the one primary. */
  actions: ReactNode;
  /** Less used actions, in a "…" menu before them (Accept all suggestions, Skip review). */
  more?: MenuItem[];
  /** Shown before the count of words to check, e.g. "Page 12 · ". */
  label?: ReactNode;
  /** The page numbers with a picture, in order. With more than one, a pager under the picture. */
  pages?: number[];
  /** Show the headings above the text and let the learner mark and unmark them. */
  headings?: boolean;
}

/**
 * Review of OCR'd text: the page picture beside the text (stacked on phones), words that may be
 * misread underlined; choosing one shows the scan around it and suggestions to take, a box to
 * type the word, or "Keep". The picture follows the chosen word's page; a pager turns it. Keys:
 * ← → move between the words, 1–3 take a suggestion, E edits, K keeps. A scan's layout shows too:
 * its headings above the text, the blocks left out of each page under that page's text, and the
 * captions, footnotes and side texts in the text, each of which can be struck.
 */
export function OcrReview({
  value,
  onChange,
  image,
  allowTextEdit = false,
  actions,
  more = [],
  label,
  pages = [1],
  headings = false,
}: OcrReviewProps) {
  const [active, setActive] = useState(() => Math.max(0, nextOpen(value, -1, 1)));
  const [shown, setShown] = useState(() => value.flags[active]?.box.page ?? pages[0] ?? 1);
  const [draft, setDraft] = useState<string | null>(null);
  const [editingAll, setEditingAll] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const flagEls = useRef(new Map<number, HTMLSpanElement>());
  const input = useRef<HTMLInputElement>(null);
  const flag = value.flags[active];
  const left = openCount(value);
  const pageImg = image(shown);
  // The pages before and after the one shown (which need not have a picture itself).
  const prevPage = pages.filter((n) => n < shown).at(-1);
  const nextPage = pages.find((n) => n > shown);
  const firstPage = pages[0] ?? 1;
  // Pages 1..N read "Page 2 of 5"; other pages (a course book's 12 and 13) give the book's page and
  // the count of pages in this check: "Page 12 · 1 of 2".
  const oneToN = pages.every((n, k) => n === k + 1);
  const pagerLabel = oneToN
    ? `Page ${shown} of ${pages.length}`
    : `Page ${shown} · ${pages.indexOf(shown) + 1} of ${pages.length}`;
  const paged = pages.length > 1;

  // A new text (the next course page): start at its first open word. The learner's own edit of
  // the whole text is not a new text: the page in view stays.
  const textRef = useRef(value.text);
  useEffect(() => {
    if (textRef.current === value.text) return;
    textRef.current = value.text;
    const first = Math.max(0, nextOpen(value, -1, 1));
    setActive(first);
    setShown(value.flags[first]?.box.page ?? firstPage);
    setDraft(null);
  }, [value, firstPage]);

  /** Turn to a page; its first open word (else its first word) becomes the chosen one. */
  const turn = (page: number | undefined) => {
    if (page === undefined) return;
    setShown(page);
    const on = value.flags.findIndex((f) => f.box.page === page && f.status === "open");
    const i = on >= 0 ? on : value.flags.findIndex((f) => f.box.page === page);
    if (i >= 0) setActive(i);
    setDraft(null);
  };
  const go = (i: number, focus = true) => {
    if (i < 0) return;
    setActive(i);
    const page = value.flags[i]?.box.page;
    if (page !== undefined) setShown(page);
    setDraft(null);
    if (focus) {
      const el = flagEls.current.get(i);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest" });
    }
  };
  const total = value.flags.length;
  /** To the next/previous open word; once all are decided, simply to the neighbour. */
  const step = (dir: 1 | -1) => {
    const i = nextOpen(value, active, dir);
    if (i >= 0) go(i);
    else if (total > 0) go((active + dir + total) % total);
  };
  const decide = (next: ReviewState) => {
    onChange(next);
    setDraft(null);
    const after = nextOpen(next, active, 1);
    if (after >= 0) go(after);
  };
  const take = (s: string) => decide(fixFlag(value, active, s));

  useEffect(() => {
    if (editingAll !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        step(e.key === "ArrowRight" ? 1 : -1);
      } else if (/^[1-3]$/.test(e.key) && flag) {
        const s = flag.suggestions[Number(e.key) - 1];
        if (s) {
          e.preventDefault();
          take(s);
        }
      } else if ((e.key === "e" || e.key === "E") && flag) {
        e.preventDefault();
        setDraft(shownWord(value, flag));
        requestAnimationFrame(() => input.current?.select());
      } else if ((e.key === "k" || e.key === "K") && flag) {
        e.preventDefault();
        decide(keepFlag(value, active));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The original text with each flag's current word, and the layout's controls between.
  const parts = useMemo(() => pieces(value, headings && marking), [value, headings, marking]);
  // The headings of the checked text; a heading's place there maps back to the review's text.
  const outline = useMemo(() => (headings ? reviewOutline(value) : []), [value, headings]);
  const showOutline = headings && editingAll === null && (outline.length > 0 || marking);
  // When the headings section goes with the focus in it, the focus goes to the menu.
  const hadOutline = useRef(showOutline);
  useEffect(() => {
    const went = hadOutline.current && !showOutline;
    hadOutline.current = showOutline;
    if (went && (!document.activeElement || document.activeElement === document.body))
      root.current?.querySelector<HTMLButtonElement>(".ocr-review__more")?.focus();
  }, [showOutline]);
  const unmark = (char: number) => {
    const at = stateOffset(value, char);
    if (at === null) return false;
    onChange(toggleHeading(value, at));
    return true;
  };
  // A left-out block's control moves between its page's group and the text: the focus follows.
  const root = useRef<HTMLDivElement>(null);
  const followLeftOut = useRef<number | null>(null);
  useEffect(() => {
    const i = followLeftOut.current;
    if (i === null) return;
    followLeftOut.current = null;
    root.current?.querySelector<HTMLElement>(`[data-left-out="${i}"]`)?.focus();
  }, [value]);
  const toggleLeftOut = (i: number) => {
    followLeftOut.current = i;
    onChange(value.leftOut[i]?.back ? leaveOut(value, i) : bringBack(value, i));
  };
  const leftOutLabel = (page: number) =>
    pages.length > 1 ? `Left out of page ${page}` : "Left out of the text";

  const menu: MenuItem[] = [
    ...(allowTextEdit && editingAll === null
      ? [{ label: "Edit the whole text", onSelect: () => setEditingAll(reviewText(value)) }]
      : []),
    ...(headings && !showOutline && editingAll === null
      ? [{ label: "Mark headings", onSelect: () => setMarking(true) }]
      : []),
    // Skip review and the rest would drop what is typed in the box.
    ...(editingAll === null ? more : []),
  ];

  const summary =
    total === 0
      ? "Nothing to check."
      : left === 0
        ? `All ${total} words checked.`
        : `${left} ${left === 1 ? "word" : "words"} to check`;

  return (
    <div className="ocr-review" ref={root}>
      <div className="ocr-review__bar">
        <p className="ocr-review__summary" role="status">
          {label}
          {summary}
        </p>
        <div className="ocr-review__actions">
          {menu.length ? (
            <MenuButton label="More for this text" items={menu} className="ocr-review__more" />
          ) : null}
          {editingAll === null ? actions : null}
        </div>
      </div>

      <div className="ocr-review__grid" data-picture={pageImg !== null || paged ? true : undefined}>
        {pageImg !== null || paged ? (
          <div className="ocr-review__page">
            {pageImg ? (
              <PageView flag={flag?.box.page === shown ? flag : undefined} img={pageImg} />
            ) : (
              <div className="ocr-page ocr-page--empty" aria-busy={pageImg === undefined}>
                {pageImg === null ? <p>The photo of this page could not be loaded.</p> : null}
              </div>
            )}
            {paged ? (
              <div className="ocr-pager">
                <Button
                  size="sm"
                  variant="ghost"
                  icon
                  aria-label="Previous page"
                  disabled={prevPage === undefined}
                  onClick={() => turn(prevPage)}
                >
                  <ChevronLeft size={16} aria-hidden />
                </Button>
                <span className="ocr-pager__pos">{pagerLabel}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon
                  aria-label="Next page"
                  disabled={nextPage === undefined}
                  onClick={() => turn(nextPage)}
                >
                  <ChevronRight size={16} aria-hidden />
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="ocr-review__text">
          {editingAll !== null ? (
            <div className="stack">
              <textarea
                className="k-textarea ocr-review__textarea"
                aria-label="Recognized text"
                value={editingAll}
                rows={16}
                onChange={(e) => setEditingAll(e.target.value)}
              />
              <div className="row">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const next = rebase(value, editingAll);
                    textRef.current = next.text;
                    onChange(next);
                    setEditingAll(null);
                    setActive(Math.max(0, nextOpen(next, -1, 1)));
                  }}
                >
                  Done editing
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditingAll(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <>
              {flag ? (
                <div className="ocr-word" aria-label="Chosen word">
                  {flag.box.page === shown ? (
                    <WordCrop flag={flag} img={image(flag.box.page)} />
                  ) : null}
                  <div className="ocr-word__head">
                    <span>
                      <span className="ocr-word__read">{shownWord(value, flag)}</span>
                      <span className="ocr-word__why">
                        {flag.status === "fixed"
                          ? `Changed from “${value.text.slice(flag.start, flag.end)}”`
                          : flag.status === "kept"
                            ? "Kept as recognized"
                            : REASON[flag.reason]}
                      </span>
                    </span>
                    <span className="ocr-word__nav">
                      <Button
                        size="sm"
                        variant="ghost"
                        icon
                        aria-label="Previous word to check"
                        onClick={() => step(-1)}
                      >
                        <ChevronLeft size={16} aria-hidden />
                      </Button>
                      <span className="ocr-word__pos">
                        {active + 1} / {total}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon
                        aria-label="Next word to check"
                        onClick={() => step(1)}
                      >
                        <ChevronRight size={16} aria-hidden />
                      </Button>
                    </span>
                  </div>
                  {flag.status === "open" ? (
                    draft === null ? (
                      <div className="ocr-word__choices">
                        {flag.suggestions.map((s, k) => (
                          <Button key={s} size="sm" variant="secondary" onClick={() => take(s)}>
                            {s}
                            <kbd aria-hidden>{k + 1}</kbd>
                          </Button>
                        ))}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setDraft(shownWord(value, flag));
                            requestAnimationFrame(() => input.current?.select());
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => decide(keepFlag(value, active))}
                        >
                          Keep
                        </Button>
                      </div>
                    ) : (
                      <form
                        className="ocr-word__choices"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (draft.trim()) take(draft.trim());
                        }}
                      >
                        <input
                          ref={input}
                          className="k-input ocr-word__input"
                          aria-label="Correct word"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setDraft(null);
                              flagEls.current.get(active)?.focus();
                            }
                          }}
                        />
                        <Button size="sm" variant="secondary" type="submit">
                          Use
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                          Cancel
                        </Button>
                      </form>
                    )
                  ) : (
                    <div className="ocr-word__choices">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onChange(reopenFlag(value, active))}
                      >
                        <Undo2 size={14} aria-hidden /> Undo
                      </Button>
                    </div>
                  )}
                </div>
              ) : null}

              {showOutline ? (
                <CheckOutline
                  outline={outline}
                  marking={marking}
                  onMarking={setMarking}
                  onToggle={unmark}
                />
              ) : null}
              <div className="ocr-review__prose" lang="nl">
                {parts.map((p, k) => {
                  const style = p.kind === "text" || p.kind === "flag" ? p : null;
                  const runAttrs = style
                    ? { "data-heading": style.heading, "data-struck": style.struck || undefined }
                    : {};
                  if (p.kind === "text") {
                    const run = style?.struck ? (
                      <s className="ocr-run" {...runAttrs}>
                        {p.s}
                      </s>
                    ) : (
                      <span className={p.heading ? "ocr-run" : undefined} {...runAttrs}>
                        {p.s}
                      </span>
                    );
                    return (
                      <Fragment key={k}>
                        {run}
                        {p.gap ? <span className="ocr-gap">{p.gap}</span> : null}
                      </Fragment>
                    );
                  }
                  if (p.kind === "back") {
                    const b = value.leftOut[p.i];
                    if (!b) return null;
                    return (
                      <Fragment key={k}>
                        {p.lead}
                        <span className="ocr-mark" lang="en" data-ui>
                          <span className="ocr-mark__label">{reasonLabel(b.reason, b.box)}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="ocr-mark__toggle ocr-hit"
                            data-left-out={p.i}
                            aria-label={`Leave out “${shortText(b.text)}”`}
                            onClick={() => toggleLeftOut(p.i)}
                          >
                            Leave out
                          </Button>
                        </span>
                        <span className="ocr-back">{p.block}</span>
                        {p.tail}
                      </Fragment>
                    );
                  }
                  if (p.kind === "heading")
                    return (
                      <button
                        key={k}
                        type="button"
                        lang="en"
                        className="k-toggle k-toggle--sm ocr-para-toggle ocr-hit"
                        data-ui
                        aria-pressed={p.on}
                        aria-label={`Heading: ${p.name}`}
                        onClick={() => onChange(toggleHeading(value, p.at))}
                      >
                        {p.on ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
                        Heading
                      </button>
                    );
                  if (p.kind === "mark") {
                    const m = value.marked[p.m];
                    if (!m) return null;
                    const name = shortText(value.text.slice(m.offset, m.offset + m.length));
                    return (
                      <span key={k} className="ocr-mark" lang="en" data-ui>
                        <span className="ocr-mark__label">
                          {m.struck ? <span className="k-sr">Left out: </span> : null}
                          {reasonLabel(m.mark)}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="ocr-mark__toggle ocr-hit"
                          aria-label={m.struck ? `Bring back “${name}”` : `Leave out “${name}”`}
                          onClick={() => onChange(strikeMarked(value, p.m))}
                        >
                          {m.struck ? "Bring back" : "Leave out"}
                        </Button>
                      </span>
                    );
                  }
                  if (p.kind === "leftOut")
                    return (
                      <LeftOut
                        key={k}
                        label={leftOutLabel(p.page)}
                        blocks={value.leftOut
                          .map((block, i) => ({ i, block }))
                          .filter(({ block }) => block.page === p.page && !block.back)}
                        onToggle={toggleLeftOut}
                      />
                    );
                  // A span, not a <button>: a button is always an inline block, and a flag
                  // can span a line or paragraph break (a split hyphenation).
                  return (
                    <span
                      key={k}
                      role="button"
                      tabIndex={0}
                      ref={(el) => {
                        if (el) flagEls.current.set(p.i, el);
                        else flagEls.current.delete(p.i);
                      }}
                      className="ocr-flag"
                      {...runAttrs}
                      data-status={value.flags[p.i]?.status}
                      data-active={p.i === active || undefined}
                      aria-pressed={p.i === active}
                      onClick={() => go(p.i, false)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          go(p.i, false);
                        }
                      }}
                    >
                      {value.flags[p.i] ? shownWord(value, value.flags[p.i] as ReviewFlag) : null}
                    </span>
                  );
                })}
              </div>
              {total > 0 ? (
                <p className="ocr-review__keys k-keyhint">
                  <kbd>←</kbd> <kbd>→</kbd> move between words · <kbd>1</kbd>–<kbd>3</kbd> take a
                  suggestion · <kbd>E</kbd> edit · <kbd>K</kbd> keep
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
