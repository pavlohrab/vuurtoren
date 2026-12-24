import { type MenuItem, MenuButton } from "../library/MenuButton.js";
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Heading,
  Pencil,
  Pilcrow,
  Plus,
  SkipForward,
  Undo2,
} from "lucide-react";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { paragraphStarts } from "@app/core";
import { Button } from "@app/ui";
import {
  type ReviewChange,
  type ReviewFlag,
  type ReviewImage,
  type ReviewState,
  acceptChange,
  appliedChanges,
  backInsertions,
  bringBack,
  fixFlag,
  flagHidden,
  listedChanges,
  pendingCount,
  pickReading,
  readingsToPick,
  undoChange,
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
import {
  ChangeCard,
  ReadingRow,
  Readings,
  broughtRuns,
  markSpans,
  markWords,
  oldParts,
  trimParts,
} from "./CarefulChanges.js";
import { type MarkSpan, readingMarks, wordCounts } from "../../services/carefulEdits.js";
import { LeftOut, reasonLabel, shortText } from "./LeftOut.js";
import "./ocrReview.css";

const REASON: Record<ReviewFlag["reason"], string> = {
  unknown: "Not a Dutch word",
  hyphen: "Word split over a line end",
  confusable: "Often a misreading",
  low: "Unclear in the scan",
};

/** The line that says what is left to check; a button that waits for it points at it. */
export const OCR_LEFT_ID = "ocr-left";

/** The icons of the menu's rows, also of those a caller adds. */
const MENU_ICONS: Record<string, ReactNode> = {
  "Edit the whole text": <Pencil size={16} aria-hidden />,
  "Mark headings": <Heading size={16} aria-hidden />,
  "Accept all suggestions": <CheckCheck size={16} aria-hidden />,
  "Skip review": <SkipForward size={16} aria-hidden />,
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
 * margin stands in for it). Careful mode's changes in the text show in place of the text they
 * replace (`change`, edit `k`; -1 is the marker of a change with no edit), an undone one's text
 * is marked (`undone`), a page the AI read again shows both readings until one is picked
 * (`readings`) and which one stands after (`readRow`), and a page the AI left as read says so.
 */
type Piece =
  | ({ kind: "text"; s: string; gap?: string; undone?: string } & RunStyle)
  | ({ kind: "flag"; i: number } & RunStyle)
  | { kind: "heading"; at: number; on: boolean; name: string }
  | { kind: "mark"; m: number }
  | { kind: "leftOut"; page: number }
  | { kind: "back"; i: number; lead: string; block: string; tail: string }
  | { kind: "change"; id: string; k: number; heading?: 1 | 2 | 3 }
  | { kind: "readings"; id: string }
  | { kind: "readRow"; id: string }
  | { kind: "asRead"; page: number; failed: boolean }
  | { kind: "undoneMark"; id: string };

function pieces(state: ReviewState, marking: boolean): Piece[] {
  const { text, outline, marked, leftOut } = state;
  const applied = appliedChanges(state);
  const listed = listedChanges(state);
  const spanOf = (list: readonly ReviewChange[]) =>
    list.flatMap((c) =>
      c.edits.flatMap((e, k) => (e.start < e.end ? [{ start: e.start, end: e.end, c, k }] : [])),
    );
  // A page's two readings, while one is still to pick, stand over the page like a change.
  const toPick = state.changes.filter((c) => c.op === "reread" && !c.kept && c.state === "pending");
  const spans = spanOf([...applied, ...toPick]);
  const undone = spanOf(listed.filter((c) => c.state === "undone"));
  const flags = state.flags.flatMap((f, i) => (flagHidden(state, i) ? [] : [{ f, i }]));
  const inFlag = (pos: number) => flags.some(({ f }) => f.start < pos && pos < f.end);
  const inSpan = (pos: number) => spans.find((x) => x.start < pos && pos < x.end);
  const out = (pos: number) => {
    const x = inSpan(pos);
    if (x) return x.end;
    const f = flags.find(({ f: g }) => g.start < pos && pos < g.end);
    return f ? f.f.end : pos;
  };
  const inside = (pos: number, start: number, length: number) =>
    start <= pos && pos < start + length;
  const removed = new Set(applied.flatMap((c) => c.outline?.remove ?? []));
  const starts = paragraphStarts(text);
  // Headings a change made at a block's start (a heading made of a paragraph), styled like the
  // others: the whole paragraph.
  const madeHeads = applied.flatMap((c) =>
    (c.outline?.add ?? []).flatMap((a) => {
      if (a.edit !== undefined) return [];
      const end = starts.find((p) => p > a.char) ?? text.length;
      return [{ level: a.level, char: a.char, text: text.slice(a.char, end).trimEnd() }];
    }),
  );
  const heads = [...outline.filter((o) => !removed.has(o.char)), ...madeHeads];
  const marks = marked.flatMap((m, k) =>
    spans.some((x) => x.start < m.offset + m.length && m.offset < x.end) ? [] : [{ m, k }],
  );
  const restored = new Set(applied.map((c) => c.leftOut));

  // What goes at each offset, in this order: the pages' left-out blocks, a page's careful line,
  // the brought-back blocks, the changes put in, then a Heading toggle, then a marked block's label.
  const at = new Map<number, Piece[]>();
  const put = (pos: number, p: Piece) => at.set(pos, [...(at.get(pos) ?? []), p]);
  const away = leftOut.filter((b, i) => !b.back && !restored.has(i));
  const pages = [...new Set(away.map((b) => b.page))].sort((a, b) => a - b);
  for (const page of pages) {
    // Where the page's last block goes back: the end of its text (or the next paragraph's start).
    const last = Math.max(...away.filter((b) => b.page === page).map((b) => b.at));
    put(out(starts.find((p) => p >= last) ?? text.length), { kind: "leftOut", page });
  }
  for (const a of state.asRead)
    put(out(a.at), { kind: "asRead", page: a.page, failed: Boolean(a.failed) });
  for (const c of state.changes) {
    const e = c.edits[0];
    if (c.op === "reread" && !c.kept && c.state !== "pending" && e)
      put(e.start, { kind: "readRow", id: c.id });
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
  for (const c of applied)
    c.edits.forEach((e, k) => {
      if (e.start === e.end) put(e.start, { kind: "change", id: c.id, k });
    });
  for (const c of listed)
    if (c.edits.length === 0 && c.at) put(c.at.start, { kind: "change", id: c.id, k: -1 });
  // An undone change that took no words out (a paragraph added, a join, a split): a mark where
  // it was, to redo it.
  for (const c of listed) {
    const e = c.edits[0];
    if (c.state !== "undone" || !e) continue;
    if (c.edits.some((x) => text.slice(x.start, x.end).trim())) continue;
    put(e.start, { kind: "undoneMark", id: c.id });
  }
  if (marking) {
    starts.forEach((p, k) => {
      if (inFlag(p) || inSpan(p) || marks.some(({ m }) => inside(p, m.offset, m.length))) return;
      put(p, {
        kind: "heading",
        at: p,
        on: heads.some((o) => o.char === p),
        name: shortText(text.slice(p, starts[k + 1] ?? text.length)),
      });
    });
  }
  for (const { m, k } of marks) if (!inFlag(m.offset)) put(m.offset, { kind: "mark", m: k });

  const cuts = new Set([0, text.length, ...at.keys()]);
  for (const { f } of flags) cuts.add(f.start).add(f.end);
  for (const o of heads) cuts.add(o.char).add(o.char + o.text.length);
  for (const { m } of marks) cuts.add(m.offset).add(m.offset + m.length);
  for (const x of [...spans, ...undone]) cuts.add(x.start).add(x.end);
  const sorted = [...cuts].filter((c) => c >= 0 && c <= text.length && !inFlag(c) && !inSpan(c));
  sorted.sort((a, b) => a - b);

  /** The heading `pos` is in, if it is in one. */
  const headingAt = (pos: number): RunStyle => {
    const level = heads.find((o) => inside(pos, o.char, o.text.length))?.level;
    return level ? { heading: level } : {};
  };

  const list: Piece[] = [];
  for (let k = 0; k < sorted.length; k++) {
    const a = sorted[k] as number;
    list.push(...(at.get(a) ?? []));
    const b = sorted[k + 1];
    if (b === undefined) break;
    const span = spans.find((x) => x.start === a);
    if (span) {
      list.push(
        span.c.op === "reread" && span.c.state === "pending"
          ? { kind: "readings", id: span.c.id }
          : { kind: "change", id: span.c.id, k: span.k, ...headingAt(a) },
      );
      continue;
    }
    const struck = marks.some(({ m }) => m.struck && inside(a, m.offset, m.length));
    const style: RunStyle = {
      ...headingAt(a),
      ...(struck ? { struck } : {}),
    };
    const i = flags.find(({ f }) => f.start === a)?.i ?? -1;
    // The break before a page's left-out blocks is their margin, the same after every page.
    const run = text.slice(a, b);
    const s = at.get(b)?.some((p) => p.kind === "leftOut") ? run.trimEnd() : run;
    const gap = run.slice(s.length);
    const was = undone.find((x) => x.start <= a && a < x.end)?.c.id;
    list.push(
      i >= 0
        ? { kind: "flag", i, ...style }
        : { kind: "text", s, ...(gap ? { gap } : {}), ...(was ? { undone: was } : {}), ...style },
    );
  }
  return list;
}

/**
 * The text `core` of edit `k` of change `c` (starting at `from` in the edit's text) cut into its
 * lines, each with the level of the heading the change makes there.
 */
function headingLines(
  c: ReviewChange,
  k: number,
  from: number,
  core: string,
): { s: string; level?: number }[] {
  const adds = (c.outline?.add ?? []).filter((a) => a.edit === k);
  if (adds.length === 0) return [{ s: core }];
  const out: { s: string; level?: number }[] = [];
  let at = 0;
  for (const m of core.matchAll(/[^\n]*\n?/g)) {
    if (!m[0]) continue;
    const level = adds.find((a) => a.char === from + at)?.level;
    out.push({ s: m[0], ...(level ? { level } : {}) });
    at += m[0].length;
  }
  return out;
}

/**
 * The AI's reading of a page (edit `k` of reading `c`, its words `core` from `from` in the edit's
 * text), line by line with the headings it makes, and the words that differ from our reading
 * marked by their place (readingMarks).
 */
function readingLines(state: ReviewState, c: ReviewChange, k: number, from: number, core: string) {
  const e = c.edits[k];
  if (!e) return null;
  return markedLines(c, k, from, core, readingMarks(state.text.slice(e.start, e.end), e.text));
}

/**
 * Edit `k` of change `c` (its words `core` from `from` in the edit's text), line by line with the
 * headings it makes, and `spans` (offsets in the edit's text) marked.
 */
function markedLines(
  c: ReviewChange,
  k: number,
  from: number,
  core: string,
  spans: readonly MarkSpan[],
) {
  const e = c.edits[k];
  if (!e) return null;
  let at = from;
  return headingLines(c, k, from, core).map((line, n) => {
    const start = at;
    at += line.s.length;
    return (
      <span key={n} data-heading={line.level}>
        {markSpans(e.text, spans, start, at)}
      </span>
    );
  });
}

/** The first change still pending, of those listed one by one; null when none is. */
const firstPending = (state: ReviewState) =>
  listedChanges(state).find((c) => c.state === "pending")?.id ?? null;

/** The page picture with a quiet frame around the chosen word. */
function PageView({
  flag,
  img,
  page,
}: {
  flag: ReviewFlag | undefined;
  img: ReviewImage | null;
  page: number;
}) {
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
    // A scroll area takes keyboard focus, so the page can be scrolled without a pointer.
    <div
      className="ocr-page"
      ref={scroller}
      tabIndex={0}
      role="region"
      aria-label={`Photo of page ${page}`}
    >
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
  /** The whole text while it is edited (null: it is not), kept by the parent; else kept here. */
  whole?: string | null;
  onWhole?: (whole: string | null) => void;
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
  whole,
  onWhole,
}: OcrReviewProps) {
  const [active, setActive] = useState(() => Math.max(0, nextOpen(value, -1, 1)));
  // Careful mode's chosen change (null: the chosen word to check shows): the first pending one.
  const [chosen, setChosen] = useState<string | null>(() => firstPending(value));
  const listed = listedChanges(value);
  const change = listed.find((c) => c.id === chosen);
  const pending = pendingCount(value);
  const [shown, setShown] = useState(
    () =>
      (change && pages.includes(change.page) ? change.page : undefined) ??
      value.flags[active]?.box.page ??
      pages[0] ??
      1,
  );
  const [draft, setDraft] = useState<string | null>(null);
  // Edit selects the word in the commit that shows its box, before the next key can land.
  const [editAt, setEditAt] = useState(0);
  useLayoutEffect(() => {
    if (editAt) input.current?.select();
  }, [editAt]);
  const [ownWhole, setOwnWhole] = useState<string | null>(null);
  const editingAll = onWhole ? (whole ?? null) : ownWhole;
  const setEditingAll = onWhole ?? setOwnWhole;
  const [marking, setMarking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const flagEls = useRef(new Map<number, HTMLSpanElement>());
  const changeEls = useRef(new Map<string, HTMLElement>());
  const input = useRef<HTMLInputElement>(null);
  const flag = flagHidden(value, active) ? undefined : value.flags[active];
  const left = openCount(value);
  const pageImg = image(shown);
  // The pages before and after the one shown (which need not have a picture itself).
  const prevPage = pages.filter((n) => n < shown).at(-1);
  const nextPage = pages.find((n) => n > shown);
  const firstPage = pages[0] ?? 1;
  // Pages 1..N read "Page 2 of 5"; other pages (a course book's 12 and 13) give the book's page and
  // the count of pages in this check: "Page 12, 1 of 2".
  const oneToN = pages.every((n, k) => n === k + 1);
  const pagerLabel = oneToN
    ? `Page ${shown} of ${pages.length}`
    : `Page ${shown}, ${pages.indexOf(shown) + 1} of ${pages.length}`;
  const paged = pages.length > 1;

  // A new text (the next course page): start at its first open word. The learner's own edit of
  // the whole text is not a new text: the page in view stays.
  const textRef = useRef(value.text);
  useEffect(() => {
    if (textRef.current === value.text) return;
    textRef.current = value.text;
    const first = Math.max(0, nextOpen(value, -1, 1));
    setActive(first);
    setChosen(firstPending(value));
    setShown(value.flags[first]?.box.page ?? firstPage);
    setDraft(null);
  }, [value, firstPage]);

  // The panel with the chosen word lies over the text: at a phone's foot, at the top of a
  // computer's column. Once the learner has chosen a word it stays in sight beside the panel, also
  // when the panel grows, the keyboard opens or the phone is turned. Paging the photo leaves the
  // text where it is.
  const panel = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  const chosenEl = () =>
    change ? changeEls.current.get(change.id) : flag ? flagEls.current.get(active) : undefined;
  const keepInSight = useRef(() => {});
  useLayoutEffect(() => {
    keepInSight.current = () => {
      root.current?.style.setProperty("--ocr-panel-h", `${panel.current?.offsetHeight ?? 0}px`);
      if (follow.current) chosenEl()?.scrollIntoView({ block: "nearest" });
    };
  });
  const typing = draft !== null;
  useLayoutEffect(() => keepInSight.current(), [active, chosen, typing]);
  useEffect(() => {
    const again = () => keepInSight.current();
    window.addEventListener("resize", again);
    const el = panel.current;
    const sizes = el && typeof ResizeObserver === "function" ? new ResizeObserver(again) : null;
    if (el) sizes?.observe(el);
    return () => {
      window.removeEventListener("resize", again);
      sizes?.disconnect();
    };
  }, [editingAll]);

  /** Turn to a page; its first open word (else its first word) becomes the chosen one. */
  const turn = (page: number | undefined) => {
    if (page === undefined) return;
    follow.current = false;
    setShown(page);
    const on = value.flags.findIndex((f) => f.box.page === page && f.status === "open");
    const i = on >= 0 ? on : value.flags.findIndex((f) => f.box.page === page);
    if (i >= 0) setActive(i);
    setDraft(null);
  };
  const go = (i: number, focus = true) => {
    if (i < 0) return;
    follow.current = true;
    setChosen(null);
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

  // Careful mode's changes: choosing one shows it above the text, with its page.
  const choose = (id: string, focus = true) => {
    follow.current = true;
    setChosen(id);
    setDraft(null);
    const c = listed.find((x) => x.id === id);
    if (c && pages.includes(c.page)) setShown(c.page);
    if (focus) {
      const el = changeEls.current.get(id);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest" });
    }
  };
  const stepChange = (dir: 1 | -1) => {
    const n = listed.length;
    const at = listed.findIndex((c) => c.id === chosen);
    const next = listed[(((at + dir) % n) + n) % n];
    if (next) choose(next.id);
  };
  /** Accept or undo the chosen change; a pending one moves on to the next pending one. */
  const settle = (next: ReviewState) => {
    onChange(next);
    if (change?.state !== "pending") return;
    const after = listedChanges(next);
    const at = after.findIndex((c) => c.id === chosen);
    const n = after.length;
    for (let k = 1; k < n; k++) {
      const c = after[(at + k) % n];
      if (c?.state === "pending") return choose(c.id);
    }
  };
  // The two readings go once one is picked: the focus goes to the row that replaces them.
  const followReading = useRef<number | null>(null);
  useEffect(() => {
    const page = followReading.current;
    if (page === null) return;
    followReading.current = null;
    root.current?.querySelector<HTMLElement>(`[data-reading="${page}"]`)?.focus();
  }, [value]);
  const pick = (page: number, which: "ours" | "theirs") => {
    followReading.current = page;
    onChange(pickReading(value, page, which));
  };

  useEffect(() => {
    if (editingAll !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        if (change) stepChange(e.key === "ArrowRight" ? 1 : -1);
        else step(e.key === "ArrowRight" ? 1 : -1);
      } else if (change) {
        return;
      } else if (/^[1-3]$/.test(e.key) && flag) {
        const s = flag.suggestions[Number(e.key) - 1];
        if (s) {
          e.preventDefault();
          take(s);
        }
      } else if ((e.key === "e" || e.key === "E") && flag) {
        e.preventDefault();
        setDraft(shownWord(value, flag));
        setEditAt((n) => n + 1);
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
    // A heading careful mode made: undo the change when that is all it does.
    const made = appliedChanges(value).find(
      (c) =>
        c.edits.length === 0 &&
        !reviewOutline(undoChange(value, c.id)).some((o) => o.char === char),
    );
    if (made) {
      onChange(undoChange(value, made.id));
      return true;
    }
    const at = stateOffset(value, char);
    if (at === null) return false;
    onChange(toggleHeading(value, at));
    return true;
  };
  // A left-out block's control moves between its page's group and the text: the focus follows.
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
    // A change still to accept or undo would be lost in the edit.
    ...(allowTextEdit && editingAll === null && pending === 0
      ? [{ label: "Edit the whole text", onSelect: () => setEditingAll(reviewText(value)) }]
      : []),
    ...(headings && !showOutline && editingAll === null
      ? [{ label: "Mark headings", onSelect: () => setMarking(true) }]
      : []),
    // Skip review and the rest would drop what is typed in the box.
    ...(editingAll === null ? more : []),
  ].map((it) => ({ icon: MENU_ICONS[it.label], ...it }));

  // Only the words on the text that stands: not those under a change or a reading picked.
  const shownTotal = value.flags.filter((_, i) => !flagHidden(value, i)).length;
  const words =
    shownTotal === 0
      ? "Nothing to check."
      : left === 0
        ? `All ${shownTotal} words checked.`
        : `${left} ${left === 1 ? "word" : "words"} to check`;
  const paged2 = pages.length > 1;
  // The readings still to pick are named on their own: Accept all leaves them.
  const toPick = readingsToPick(value);
  const changesLeft = pending - toPick.length;
  const pickLine =
    toPick.length === 0
      ? ""
      : !paged2
        ? "Pick a reading for the page."
        : toPick.length === 1
          ? `Pick a reading for page ${toPick[0]}.`
          : `Pick a reading for pages ${toPick.slice(0, -1).join(", ")} and ${toPick.at(-1)}.`;
  const counts = [
    changesLeft > 0 ? `${changesLeft} AI ${changesLeft === 1 ? "change" : "changes"} to check` : "",
    pending === 0 || left > 0 ? words : "",
  ]
    .filter(Boolean)
    .join(", ");
  const summary = [pickLine, counts].filter(Boolean).join(" ");
  // Each change's brought-in words are marked once, across its edits, in this render.
  const marksLeft = new Map<string, Map<string, number>>();
  const wordsOf = (c: ReviewChange) => {
    let m = marksLeft.get(c.id);
    if (!m) marksLeft.set(c.id, (m = wordCounts(c.broughtIn)));
    return m;
  };
  const wasId = useId();
  /**
   * A change in the text, to choose: its name says the words (`words`, none for a mark), what the
   * AI did and whether it was accepted or undone; chosen, it points at what we read before.
   */
  const changeAttrs = (c: ReviewChange, first: boolean, words?: string) => ({
    role: "button",
    tabIndex: 0,
    "data-state": c.state,
    "data-op": c.op,
    "data-active": c.id === change?.id || undefined,
    "aria-pressed": c.id === change?.id,
    "aria-label": `${words ? `${words.replace(/[.!?…:;,]+$/, "")}: ` : ""}${c.label}${
      c.state === "accepted" ? " Accepted." : c.state === "undone" ? " Undone." : ""
    }`,
    ...(c.id === change?.id && !c.drop && oldParts(value, c).length
      ? { "aria-describedby": wasId }
      : {}),
    ref: (el: HTMLElement | null) => {
      if (!first) return;
      if (el) changeEls.current.set(c.id, el);
      else changeEls.current.delete(c.id);
    },
    onClick: () => choose(c.id, false),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        choose(c.id, false);
      }
    },
  });

  return (
    <div className="ocr-review" ref={root}>
      <div className="ocr-review__bar">
        <p className="ocr-review__summary" role="status" id={OCR_LEFT_ID}>
          {label}
          {summary}
        </p>
        <div className="ocr-review__actions">
          {menu.length ? (
            <MenuButton label="Menu of this text" items={menu} className="ocr-review__more" />
          ) : null}
          {editingAll === null ? actions : null}
        </div>
      </div>

      <div className="ocr-review__grid" data-picture={pageImg !== null || paged ? true : undefined}>
        {pageImg !== null || paged ? (
          <div className="ocr-review__page">
            {pageImg ? (
              <PageView
                flag={!change && flag?.box.page === shown ? flag : undefined}
                img={pageImg}
                page={shown}
              />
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
              <div className="ocr-panel" ref={panel}>
                {change ? (
                  <ChangeCard
                    state={value}
                    change={change}
                    pos={listed.indexOf(change) + 1}
                    total={listed.length}
                    onStep={stepChange}
                    onUndo={() => settle(undoChange(value, change.id))}
                    onAccept={() => settle(acceptChange(value, change.id))}
                    wasId={wasId}
                  />
                ) : flag ? (
                  <div className="ocr-word" aria-label="Chosen word">
                    {flag.box.page === shown ? (
                      <WordCrop flag={flag} img={image(flag.box.page)} />
                    ) : null}
                    <div className="ocr-word__head">
                      <span>
                        <span className="ocr-word__read" lang="nl">
                          {shownWord(value, flag)}
                        </span>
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
                        <>
                          {flag.suggestions.length ? (
                            <div className="ocr-word__choices">
                              {flag.suggestions.map((s, k) => (
                                <Button
                                  key={s}
                                  size="sm"
                                  variant="secondary"
                                  className="ocr-word__take"
                                  onClick={() => take(s)}
                                >
                                  <kbd aria-hidden>{k + 1}</kbd>
                                  <span lang="nl">{s}</span>
                                </Button>
                              ))}
                            </div>
                          ) : null}
                          <div className="ocr-word__choices">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setDraft(shownWord(value, flag));
                                setEditAt((n) => n + 1);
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
                        </>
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
              </div>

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
                  if (p.kind === "text" && p.undone) {
                    // An undone change's words: a button to choose it; the spaces around are text.
                    const c = value.changes.find((x) => x.id === p.undone);
                    const [lead, core, trail] = trimParts(p.s);
                    return c ? (
                      <Fragment key={k}>
                        {lead}
                        {core ? (
                          <span className="ocr-change" {...changeAttrs(c, true, core)}>
                            {core}
                          </span>
                        ) : null}
                        {trail}
                      </Fragment>
                    ) : null;
                  }
                  if (p.kind === "change") {
                    const c = value.changes.find((x) => x.id === p.id);
                    if (!c) return null;
                    if (p.k < 0)
                      return (
                        <button
                          key={k}
                          type="button"
                          lang="en"
                          className="k-toggle k-toggle--sm ocr-para-toggle ocr-change-chip ocr-hit"
                          data-ui
                          {...changeAttrs(c, true)}
                          role={undefined}
                        >
                          {c.outline?.add.length ? "Heading" : "Not a heading"}
                        </button>
                      );
                    const e = c.edits[p.k];
                    if (!e) return null;
                    const [lead, core, trail] = trimParts(
                      c.drop ? value.text.slice(e.start, e.end) : e.text,
                    );
                    if (!core)
                      return (
                        <Fragment key={k}>
                          {lead}
                          <button
                            type="button"
                            lang="en"
                            className="ocr-change-dot ocr-hit"
                            data-ui
                            {...changeAttrs(c, p.k === 0)}
                            role={undefined}
                          >
                            <Pilcrow size={14} aria-hidden />
                          </button>
                          {trail}
                        </Fragment>
                      );
                    return (
                      <Fragment key={k}>
                        {lead}
                        {c.drop ? (
                          <s className="ocr-change" {...changeAttrs(c, p.k === 0, core)}>
                            {core}
                          </s>
                        ) : c.op === "reread" && !c.kept ? (
                          // The AI's reading of a whole page (its row above says so): the words
                          // that differ from ours marked, not to choose.
                          <span className="ocr-change" data-op="reread" data-state={c.state}>
                            {readingLines(value, c, p.k, lead.length, core)}
                          </span>
                        ) : c.kept ? (
                          // A change that is part of the edited text now: marked, not to choose.
                          <span className="ocr-change" data-op="kept" data-state={c.state}>
                            {headingLines(c, p.k, lead.length, core).map((line, n) => (
                              <span key={n} data-heading={line.level}>
                                {markWords(line.s, wordsOf(c))}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span
                            className="ocr-change"
                            data-heading={p.heading}
                            {...changeAttrs(c, p.k === 0, core)}
                          >
                            {markedLines(
                              c,
                              p.k,
                              lead.length,
                              core,
                              broughtRuns(value.text.slice(e.start, e.end), e.text, wordsOf(c)),
                            )}
                          </span>
                        )}
                        {trail}
                      </Fragment>
                    );
                  }
                  if (p.kind === "readings") {
                    const c = value.changes.find((x) => x.id === p.id);
                    return c ? (
                      <Readings
                        key={k}
                        state={value}
                        reading={c}
                        paged={paged2}
                        onPick={(which) => pick(c.page, which)}
                      />
                    ) : null;
                  }
                  if (p.kind === "readRow") {
                    const c = value.changes.find((x) => x.id === p.id);
                    return c ? (
                      <ReadingRow
                        key={k}
                        reading={c}
                        paged={paged2}
                        onPick={(which) => pick(c.page, which)}
                      />
                    ) : null;
                  }
                  if (p.kind === "undoneMark") {
                    const c = value.changes.find((x) => x.id === p.id);
                    return c ? (
                      <button
                        key={k}
                        type="button"
                        lang="en"
                        className="ocr-change-dot ocr-hit"
                        data-ui
                        {...changeAttrs(c, true)}
                        role={undefined}
                      >
                        <Pilcrow size={14} aria-hidden />
                      </button>
                    ) : null;
                  }
                  if (p.kind === "asRead")
                    return (
                      <span key={k} className="ocr-asread" lang="en" data-ui>
                        {p.failed
                          ? `The AI could not check ${paged2 ? `page ${p.page}` : "the text"}. It stays as we read it.`
                          : paged2
                            ? `The AI left page ${p.page} as we read it.`
                            : "The AI left the text as we read it."}
                      </span>
                    );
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
                      data-active={(!change && p.i === active) || undefined}
                      aria-pressed={!change && p.i === active}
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
              {flag && !change ? (
                <p className="ocr-review__keys k-keyhint">
                  <span>
                    <kbd>←</kbd> <kbd>→</kbd> move between words
                  </span>{" "}
                  <span>
                    <kbd>1</kbd>–<kbd>3</kbd> take a suggestion
                  </span>{" "}
                  <span>
                    <kbd>E</kbd> edit
                  </span>{" "}
                  <span>
                    <kbd>K</kbd> keep
                  </span>
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
