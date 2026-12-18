/**
 * OCR review state: the recognised text stays as it came from the server, and each flagged word
 * carries the learner's decision (a fix, or "keep as is"). So do the outline, the left-out blocks
 * the learner brings back and the marked blocks they strike. The text with every decision applied
 * is derived, so offsets never shift while reviewing. Offsets are UTF-16 code units.
 */
import { cleanOutline, paragraphStarts, type OutlineEntry } from "@app/core";
import type { CarefulOutcome } from "@app/ai";
import type { LeftOutBlock, OcrBlock, OcrFlag } from "@app/nlp-client";

export type ReviewFlag = OcrFlag & {
  status: "open" | "fixed" | "kept";
  /** The replacement when `status` is "fixed". */
  fix?: string;
};

/** A caption, footnote or side text in the text; `struck` takes it out with its paragraph break. */
interface MarkedBlock {
  page: number;
  offset: number;
  mark: "caption" | "footnote" | "aside";
  length: number;
  struck: boolean;
}

export interface ReviewState {
  text: string;
  flags: ReviewFlag[];
  /** Headings of `text`. */
  outline: OutlineEntry[];
  /** Page furniture left out of `text`; `back` puts it in at `at` as its own paragraph. */
  leftOut: (LeftOutBlock & { back: boolean })[];
  marked: MarkedBlock[];
}

/** The scan's layout the review starts from (all optional). */
export interface ReviewLayout {
  outline?: readonly OutlineEntry[];
  blocks?: readonly OcrBlock[];
  leftOut?: readonly LeftOutBlock[];
}

/** A replacement of `[start, end)` of the original text. */
export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/** A picture of a page for the review screen (`src` is any image URL). */
export interface ReviewImage {
  src: string;
  width?: number;
  height?: number;
}

/** What the Import screen reviews: the whole recognised text, and the pictures of its pages. */
export interface OcrReviewDoc {
  text: string;
  flags: OcrFlag[];
  /** The pages, in order; one without `image` gets its picture from `photo`. */
  pages: { n: number; image?: string; width?: number; height?: number }[];
  /** Loads a page's picture when the check screen first shows it (a scan's photo on the phone). */
  photo?: (n: number) => Promise<ReviewImage>;
  /** Scanned pages on which no words were read. */
  emptyPages?: number[];
  /** The server's headings of `text` (absent: it sent none, the outline is unknown). */
  outline?: OutlineEntry[];
  /** The blocks of `text`, with the captions, footnotes and side texts marked. */
  blocks?: OcrBlock[];
  /** The page furniture left out of `text`. */
  leftOut?: LeftOutBlock[];
  /** Careful mode: what the AI provider made of each page sent, in page order. */
  careful?: { n: number; outcome: CarefulOutcome }[];
  /** Careful mode was ticked, but the photo was read the old way (`/ocr`), so none was sent. */
  carefulSkipped?: true;
}

/** The text the learner checked, and its headings. */
export interface CheckedText {
  text: string;
  outline: OutlineEntry[];
}

/** The text and headings of `state` with every decision applied. */
export const checkedText = (state: ReviewState): CheckedText => ({
  text: reviewText(state),
  outline: reviewOutline(state),
});

/** Shows the review and resolves with the checked text, or null when the learner backs out. */
export type OcrReviewHandler = (doc: OcrReviewDoc) => Promise<CheckedText | null>;

/** One flagged page of a course book. `image` loads its picture (null: there is none). */
export interface CourseReviewPage {
  n: number;
  text: string;
  flags: OcrFlag[];
  image: (() => Promise<string | null>) | null;
}

/** Resolves with the edits per page number, or null to keep the text as recognised. */
export type CourseReviewHandler = (
  pages: CourseReviewPage[],
) => Promise<Map<number, TextEdit[]> | null>;

/** Thrown by an import when the learner left the review without importing. */
export class ImportCancelledError extends Error {
  constructor() {
    super("The import was canceled.");
    this.name = "ImportCancelledError";
  }
}

/**
 * Thrown by a scan's import when no language server answered (none set up, unreachable, timed
 * out, or down). The scan stays on the phone under Saved scans, with its checked text when it
 * has one; `computer`: the phone adds texts through its paired computer. `message`: what stands
 * in the way instead, when the computer said it (its language server is down, it is too old).
 */
export class ScanKeptError extends Error {
  constructor(computer: boolean, message?: string, options?: ErrorOptions) {
    super(
      message ??
        (computer
          ? "Saved on your phone. Finish it here when your computer is on the same Wi-Fi, with Vuurtoren open."
          : "Saved on your phone. Finish it here when your server can be reached."),
      options,
    );
    this.name = "ScanKeptError";
  }
}

/** `out[i]` is the UTF-16 offset of code point `i` of `text`; the last entry is its length. */
function utf16Offsets(text: string): number[] {
  const out = [0];
  let at = 0;
  for (const ch of text) out.push((at += ch.length));
  return out;
}

/**
 * The review of `text`. `flags` come from the server, their offsets in code points; the state
 * holds them in UTF-16 code units like everything else.
 */
export function initReview(
  text: string,
  flags: readonly OcrFlag[],
  layout: ReviewLayout = {},
): ReviewState {
  const units = /[\uD800-\uDFFF]/.test(text) ? utf16Offsets(text) : null;
  const sorted = flags
    .map((f) => (units ? { ...f, start: units[f.start] ?? -1, end: units[f.end] ?? -1 } : f))
    .sort((a, b) => a.start - b.start);
  // Overlapping flags cannot both be applied: keep the first.
  const clean: ReviewFlag[] = [];
  for (const f of sorted) {
    const last = clean[clean.length - 1];
    if (f.start < 0 || f.end <= f.start || f.end > text.length) continue;
    if (last && f.start < last.end) continue;
    clean.push({ ...f, status: "open" });
  }
  const marked: MarkedBlock[] = [];
  for (const b of layout.blocks ?? []) {
    if (b.mark && b.offset >= 0 && b.offset + b.text.length <= text.length)
      marked.push({
        page: b.page,
        offset: b.offset,
        mark: b.mark,
        length: b.text.length,
        struck: false,
      });
  }
  return {
    text,
    flags: clean,
    outline: cleanOutline(text, layout.outline ?? []),
    leftOut: (layout.leftOut ?? [])
      .filter((b) => b.at >= 0 && b.at <= text.length)
      .map((b) => ({ ...b, back: false })),
    marked,
  };
}

/** The flag's word as it now reads (its fix, or the recognised word). */
export const shownWord = (state: ReviewState, f: ReviewFlag) =>
  f.status === "fixed" && f.fix !== undefined ? f.fix : state.text.slice(f.start, f.end);

/**
 * The struck blocks as deletions: each with the whitespace after it, overlapping ones merged; one
 * that reaches the end of the text also takes the whitespace before it.
 */
function struckRanges(state: ReviewState): TextEdit[] {
  const { text } = state;
  const raw = state.marked
    .filter((m) => m.struck)
    .map((m) => {
      const end = m.offset + m.length;
      return { start: m.offset, end: end + (/^\s*/.exec(text.slice(end))?.[0].length ?? 0) };
    })
    .sort((a, b) => a.start - b.start);
  const out: TextEdit[] = [];
  for (const r of raw) {
    const last = out.at(-1);
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r, text: "" });
  }
  const last = out.at(-1);
  if (last?.end === text.length)
    last.start -= /\s*$/.exec(text.slice(0, last.start))?.[0].length ?? 0;
  return out;
}

const BREAK_BEFORE = /\n[ \t]*\n\s*$/;
const BREAK_AFTER = /^[ \t]*\n[ \t]*\n/;

/** A brought-back block as its own paragraph at `at`. */
function insertion(text: string, at: number, block: string): TextEdit {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before.trim() && !BREAK_BEFORE.test(before) ? "\n\n" : "";
  const tail = after.trim() && !BREAK_AFTER.test(after) ? "\n\n" : "";
  return { start: at, end: at, text: lead + block + tail };
}

/** The struck blocks and the fixes as edits of the original text; struck blocks win. */
function replacements(state: ReviewState): TextEdit[] {
  const ranges = struckRanges(state);
  const overlaps = (c: TextEdit) => ranges.some((r) => c.start < r.end && r.start < c.end);
  for (const f of state.flags) {
    const c = { start: f.start, end: f.end, text: shownWord(state, f) };
    if (c.text !== state.text.slice(c.start, c.end) && !overlaps(c)) ranges.push(c);
  }
  return ranges;
}

/**
 * The brought-back blocks as they go into the text: left-out block `i` inserted at `edit.start`
 * of the original text, with its paragraph breaks. One whose place falls inside an edit moves to
 * the edit's start.
 */
export function backInsertions(
  state: ReviewState,
  ranges: readonly TextEdit[] = replacements(state),
): { i: number; edit: TextEdit }[] {
  const out: { i: number; edit: TextEdit }[] = [];
  state.leftOut.forEach((b, i) => {
    if (!b.back) return;
    const inside = ranges.find((r) => r.start < b.at && b.at < r.end);
    out.push({ i, edit: insertion(state.text, inside ? inside.start : b.at, b.text) });
  });
  return out;
}

/**
 * Every decision as edits of the original text (`start === end` inserts), sorted by offset.
 * At one offset, insertions come first.
 */
function changes(state: ReviewState): TextEdit[] {
  const ranges = replacements(state);
  const inserts = backInsertions(state, ranges).map((b) => b.edit);
  return [...inserts, ...ranges].sort((a, b) => a.start - b.start); // stable: inserts first
}

function apply(text: string, list: readonly TextEdit[]): string {
  let out = "";
  let at = 0;
  for (const c of list) {
    out += text.slice(at, c.start) + c.text;
    at = c.end;
  }
  return out + text.slice(at);
}

/**
 * Where a start offset of the original text lands in the changed text: after an insertion at
 * it, at the start of a replacement it falls in, null when it falls in a deletion.
 */
function mapStart(list: readonly TextEdit[], pos: number): number | null {
  let delta = 0;
  for (const c of list) {
    if (c.start === c.end) {
      if (c.start > pos) break;
      delta += c.text.length;
    } else if (pos >= c.end) delta += c.text.length - (c.end - c.start);
    else if (pos >= c.start) return c.text ? c.start + delta : null;
    else break;
  }
  return pos + delta;
}

/** Where an end offset lands: before an insertion at it, at the end of a replacement it ends in. */
function mapEnd(list: readonly TextEdit[], pos: number): number {
  let delta = 0;
  for (const c of list) {
    if (c.start >= pos) break;
    if (c.end >= pos) return c.start + delta + c.text.length;
    delta += c.text.length - (c.end - c.start);
  }
  return pos + delta;
}

/** Text with every decision applied. */
export function reviewText(state: ReviewState): string {
  return apply(state.text, changes(state));
}

/** The outline of `reviewText`: each heading moved through the same changes, with its new text. */
export function reviewOutline(state: ReviewState): OutlineEntry[] {
  const list = changes(state);
  const text = apply(state.text, list);
  const moved: OutlineEntry[] = [];
  for (const o of state.outline) {
    const start = mapStart(list, o.char);
    if (start === null) continue;
    const end = mapEnd(list, o.char + o.text.length);
    moved.push({ level: o.level, text: text.slice(start, end), char: start });
  }
  return cleanOutline(text, moved);
}

/** End of the paragraph that starts at `at` (the next paragraph's start, or the text's end). */
const nextStart = (text: string, at: number) =>
  paragraphStarts(text).find((p) => p > at) ?? text.length;

/**
 * The offset in `state.text` of offset `char` of `reviewText` (for a paragraph start the screen
 * shows); null inside a brought-back block or inside a fixed word.
 */
export function stateOffset(state: ReviewState, char: number): number | null {
  let delta = 0;
  for (const c of changes(state)) {
    const start = c.start + delta;
    if (char < start) break;
    if (char < start + c.text.length) return c.start === c.end || char > start ? null : c.start;
    delta += c.text.length - (c.end - c.start);
  }
  return char - delta;
}

/** A heading at `char` becomes text; a paragraph start of `text` becomes a level 2 heading. */
export function toggleHeading(state: ReviewState, char: number): ReviewState {
  if (state.outline.some((o) => o.char === char))
    return { ...state, outline: state.outline.filter((o) => o.char !== char) };
  if (!paragraphStarts(state.text).includes(char)) return state;
  const text = state.text.slice(char, nextStart(state.text, char)).trim();
  return {
    ...state,
    outline: cleanOutline(state.text, [...state.outline, { level: 2, text, char }]),
  };
}

const setBack = (state: ReviewState, i: number, back: boolean): ReviewState =>
  state.leftOut[i]
    ? { ...state, leftOut: state.leftOut.map((b, k) => (k === i ? { ...b, back } : b)) }
    : state;

/** Put left-out block `i` back into the text. */
export const bringBack = (state: ReviewState, i: number) => setBack(state, i, true);

/** Leave left-out block `i` out again. */
export const leaveOut = (state: ReviewState, i: number) => setBack(state, i, false);

/** Strike marked block `i` out of the text, or put it back. */
export function strikeMarked(state: ReviewState, i: number): ReviewState {
  if (!state.marked[i]) return state;
  return {
    ...state,
    marked: state.marked.map((m, k) => (k === i ? { ...m, struck: !m.struck } : m)),
  };
}

/** The fixes as edits of the original text. */
export function reviewEdits(state: ReviewState): TextEdit[] {
  return state.flags
    .filter((f) => f.status === "fixed" && f.fix !== undefined)
    .map((f) => ({ start: f.start, end: f.end, text: f.fix ?? "" }));
}

const update = (state: ReviewState, i: number, patch: Partial<ReviewFlag>): ReviewState => ({
  ...state,
  flags: state.flags.map((f, k) => (k === i ? { ...f, ...patch } : f)),
});

/** Replace flag `i` with `fix` (a fix equal to the recognised word counts as "keep"). */
export function fixFlag(state: ReviewState, i: number, fix: string): ReviewState {
  const f = state.flags[i];
  if (!f) return state;
  if (fix === state.text.slice(f.start, f.end)) return keepFlag(state, i);
  return update(state, i, { status: "fixed", fix });
}

function setStatus(state: ReviewState, i: number, status: "open" | "kept"): ReviewState {
  return {
    ...state,
    flags: state.flags.map((f, k) => {
      if (k !== i) return f;
      const next: ReviewFlag = { ...f, status };
      delete next.fix;
      return next;
    }),
  };
}

export const keepFlag = (state: ReviewState, i: number) => setStatus(state, i, "kept");

/** Undo a decision: the flag is open again. */
export const reopenFlag = (state: ReviewState, i: number) => setStatus(state, i, "open");

/** Take the first suggestion of every open flag that has one. */
export function acceptAllSuggestions(state: ReviewState): ReviewState {
  return {
    ...state,
    flags: state.flags.map((f) =>
      f.status === "open" && f.suggestions[0] !== undefined
        ? { ...f, status: "fixed", fix: f.suggestions[0] }
        : f,
    ),
  };
}

export const openCount = (state: ReviewState) =>
  state.flags.filter((f) => f.status === "open").length;

export const suggestionCount = (state: ReviewState) =>
  state.flags.filter((f) => f.status === "open" && f.suggestions.length > 0).length;

export const changedCount = (state: ReviewState) =>
  state.flags.filter((f) => f.status === "fixed").length;

/** Index of the next (dir 1) or previous (dir -1) open flag after `from`, wrapping; -1 if none. */
export function nextOpen(state: ReviewState, from: number, dir: 1 | -1): number {
  const n = state.flags.length;
  for (let step = 1; step <= n; step++) {
    const i = (((from + dir * step) % n) + n) % n;
    if (state.flags[i]?.status === "open") return i;
  }
  return -1;
}

/**
 * First paragraph start of `text` from `from` on that begins with `head` as whole words (no
 * letter or digit right after it); -1 when none.
 */
const findParagraph = (text: string, head: string, from: number) =>
  paragraphStarts(text).find(
    (p) =>
      p >= from &&
      text.startsWith(head, p) &&
      !/^[\p{L}\p{N}]/u.test(text.slice(p + head.length, p + head.length + 2)),
  ) ?? -1;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * First paragraph of `text` from `from` on that is `head` (spaces aside): its start and its
 * trimmed text; null when none.
 */
const findHeading = (text: string, head: string, from: number) => {
  const want = squash(head);
  for (const p of paragraphStarts(text)) {
    if (p < from) continue;
    const end = text.slice(p).search(/\n[ \t]*\n/);
    const line = (end < 0 ? text.slice(p) : text.slice(p, p + end)).trim();
    if (squash(line) === want) return { at: p, text: line };
  }
  return null;
};

/** The first four words of `paragraph` (one paragraph): what a left-out block's place is found by. */
const firstWords = (paragraph: string) => /^\S+(?:\s+\S+){0,3}/.exec(paragraph)?.[0] ?? "";

/**
 * After the learner edited the whole text by hand: the edited text becomes the new original,
 * with every decision part of it. Open flags are looked up again near where they were (by their
 * word); headings, marked blocks and the places of the blocks still left out are found again by
 * their text, in order. What is not found is dropped, and so are brought-back blocks (they are
 * in the text now) and struck ones (they are gone).
 */
export function rebase(state: ReviewState, edited: string): ReviewState {
  const list = changes(state);
  const was = apply(state.text, list);

  const flags: ReviewFlag[] = [];
  let minStart = 0;
  for (const f of state.flags) {
    if (f.status !== "open") continue;
    const near = mapStart(list, f.start);
    if (near === null) continue;
    const word = state.text.slice(f.start, f.end);
    const at = edited.indexOf(word, Math.max(minStart, near - 40));
    if (at >= 0 && at <= near + 400) {
      flags.push({ ...f, start: at, end: at + word.length });
      minStart = at + word.length;
    }
  }

  const outline: OutlineEntry[] = [];
  let from = 0;
  for (const o of reviewOutline(state)) {
    const found = findHeading(edited, o.text, from);
    if (!found) continue;
    outline.push({ ...o, text: found.text, char: found.at });
    from = found.at + 1;
  }

  const marked: MarkedBlock[] = [];
  from = 0;
  for (const m of state.marked) {
    const start = m.struck ? null : mapStart(list, m.offset);
    if (start === null) continue;
    const part = was.slice(start, mapEnd(list, m.offset + m.length));
    const at = findParagraph(edited, part, from);
    if (at < 0) continue;
    marked.push({ ...m, offset: at, length: part.length });
    from = at + part.length;
  }

  const leftOut: ReviewState["leftOut"] = [];
  from = 0;
  for (const b of state.leftOut) {
    const start = b.back ? null : mapStart(list, b.at);
    if (start === null) continue;
    // The paragraph it goes before, or the end of the text.
    const next = paragraphStarts(was).find((p) => p >= start);
    const at =
      next === undefined
        ? edited.length
        : findParagraph(edited, firstWords(was.slice(next, nextStart(was, next))), from);
    if (at < 0) continue;
    leftOut.push({ ...b, at });
    from = at;
  }

  return { text: edited, flags, outline, leftOut, marked };
}

/**
 * Apply edits made on a course page's text (its blocks joined by blank lines) to the blocks.
 * An edit that spans a block break (a split hyphenation joined back) merges those blocks.
 */
export function applyEditsToBlocks<B extends { text: string }>(
  blocks: readonly B[],
  edits: readonly TextEdit[],
): B[] {
  if (edits.length === 0) return [...blocks];
  const ranges: { start: number; end: number }[] = [];
  let at = 0;
  for (const b of blocks) {
    ranges.push({ start: at, end: at + b.text.length });
    at += b.text.length + 2;
  }
  const out = blocks.map((b) => ({ ...b }));
  const removed = new Set<number>();
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    const first = ranges.findIndex((r) => e.start >= r.start && e.start <= r.end);
    const last = ranges.findIndex((r) => e.end >= r.start && e.end <= r.end);
    if (first < 0 || last < 0) continue;
    const fb = out[first];
    const lb = out[last];
    const fr = ranges[first];
    const lr = ranges[last];
    if (!fb || !lb || !fr || !lr) continue;
    const head = fb.text.slice(0, e.start - fr.start);
    const tail = lb.text.slice(e.end - lr.start);
    fb.text = head + e.text + tail;
    for (let k = first + 1; k <= last; k++) removed.add(k);
  }
  return out.filter((_, k) => !removed.has(k));
}
