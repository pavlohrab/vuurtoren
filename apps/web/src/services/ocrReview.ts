/**
 * OCR review state: the recognised text stays as it came from the server, and each flagged word
 * carries the learner's decision (a fix, or "keep as is"). So do the outline, the left-out blocks
 * the learner brings back and the marked blocks they strike. The text with every decision applied
 * is derived, so offsets never shift while reviewing. Offsets are UTF-16 code units.
 */
import { cleanOutline, paragraphStarts, type OutlineEntry } from "@app/core";
import type { CarefulOutcome } from "@app/ai";
import type { LeftOutBlock, OcrBlock, OcrFlag } from "@app/nlp-client";
import {
  alignWords,
  broughtByPlace,
  carefulEdits,
  wordCounts,
  wordKey,
  type ReviewChange,
} from "./carefulEdits.js";

export type { ReviewChange } from "./carefulEdits.js";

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
  /**
   * Careful mode's changes. One not undone is in the text (its `leftOut` is then an index in the
   * state's `leftOut`); words to check and marked blocks inside it are hidden.
   */
  changes: ReviewChange[];
  /**
   * Careful mode: the pages the AI left as we read them, and where each starts in `text`. `failed`:
   * the AI never checked the page (the provider failed, the key was locked, the answer was not
   * JSON or empty, or the page was not sent).
   */
  asRead: { page: number; at: number; failed?: true }[];
}

/** The scan's layout the review starts from (all optional). */
export interface ReviewLayout {
  outline?: readonly OutlineEntry[];
  blocks?: readonly OcrBlock[];
  leftOut?: readonly LeftOutBlock[];
  /** Careful mode: what the AI provider made of each page sent. */
  careful?: readonly { n: number; outcome: CarefulOutcome }[];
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

/** A checked text ready to be added: Try again goes on from it, and nothing is read again. */
export interface CheckedRead {
  text: string;
  /** Absent: the outline is unknown. */
  outline?: OutlineEntry[];
  title: string;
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
  const docLeftOut = layout.leftOut ?? [];
  const leftOut = docLeftOut
    .filter((b) => b.at >= 0 && b.at <= text.length)
    .map((b) => ({ ...b, back: false }));
  const doc = {
    text,
    ...(layout.blocks ? { blocks: [...layout.blocks] } : {}),
    ...(layout.outline ? { outline: [...layout.outline] } : {}),
    ...(layout.leftOut ? { leftOut: [...layout.leftOut] } : {}),
  };
  const changes = (layout.careful ?? []).flatMap(({ n, outcome }) =>
    carefulEdits(doc, n, outcome).flatMap((c) => {
      if (c.leftOut === undefined) return [c];
      // The restored block's place in the state's list; none when that block was not kept.
      const want = docLeftOut[c.leftOut];
      const i = leftOut.findIndex((b) => b.page === n && b.text === want?.text && b.at === want.at);
      const rest = { ...c };
      delete rest.leftOut;
      return i < 0 ? [rest] : [{ ...rest, leftOut: i }];
    }),
  );
  return {
    text,
    flags: clean,
    outline: cleanOutline(text, layout.outline ?? []),
    leftOut,
    marked,
    changes,
    // A page the AI left as read, whose changes could not be placed in the text, or that it
    // could not check.
    asRead: (layout.careful ?? []).flatMap(({ n, outcome }) => {
      const first = layout.blocks?.find((b) => b.page === n);
      if (!first || changes.some((c) => c.page === n)) return [];
      return [
        {
          page: n,
          at: first.offset,
          ...(outcome.status === "unchanged" ? { failed: true as const } : {}),
        },
      ];
    }),
  };
}

/** True when `a` and `b` share text, or one inserts strictly inside the other. */
type Span = { start: number; end: number };
const overlap = (a: Span, b: Span) =>
  a.start < b.end && b.start < a.end
    ? true
    : (a.start === a.end && b.start < a.start && a.start < b.end) ||
      (b.start === b.end && a.start < b.start && b.start < a.end);

const isReading = (c: ReviewChange) => c.op === "reread" && !c.kept;

/**
 * True when change `c` waits under the AI's reading of its page: the reading is still to pick, or
 * picked. The page then shows the reading (or both readings), not `c`.
 */
const masked = (state: ReviewState, c: ReviewChange) =>
  !isReading(c) &&
  !c.kept &&
  state.changes.some((r) => isReading(r) && r.page === c.page && r.state !== "undone");

/** The changes the screen lists one by one: not the readings, those under them or kept ones. */
export const listedChanges = (state: ReviewState) =>
  state.changes.filter((c) => !isReading(c) && !c.kept && !masked(state, c));

/** The changes in the text: not undone, not under a reading, and a reading only once picked. */
export const appliedChanges = (state: ReviewState) =>
  state.changes.filter(
    (c) => c.state !== "undone" && !masked(state, c) && !(isReading(c) && c.state === "pending"),
  );

/** The edits of the changes in the text. */
const changeEdits = (state: ReviewState): TextEdit[] =>
  appliedChanges(state).flatMap((c) => c.edits);

/** The readings still to pick. */
const pendingReadings = (state: ReviewState) =>
  state.changes.filter((c) => isReading(c) && c.state === "pending");

/**
 * What covers the server's text on the screen: the changes in the text, and a page's two
 * readings while one is still to pick. Words to check and marked blocks under it are hidden.
 */
const coverEdits = (state: ReviewState): TextEdit[] => [
  ...changeEdits(state),
  ...pendingReadings(state).flatMap((c) => c.edits),
];

/** True when flag `i` sits under a change or a reading to pick: it is not shown and not applied. */
export function flagHidden(state: ReviewState, i: number): boolean {
  const f = state.flags[i];
  return f ? coverEdits(state).some((e) => overlap(e, f)) : false;
}

/** The changes still to accept or undo, and the readings still to pick (not the changes under them). */
export const pendingCount = (state: ReviewState) =>
  state.changes.filter((c) => c.state === "pending" && !masked(state, c)).length;

/** The pages whose reading is still to pick. */
export const readingsToPick = (state: ReviewState) => pendingReadings(state).map((c) => c.page);

const setChange = (
  state: ReviewState,
  keep: (c: ReviewChange) => boolean,
  to: ReviewChange["state"],
) => ({
  ...state,
  changes: state.changes.map((c) => (keep(c) ? { ...c, state: to } : c)),
});

/** Take change `id` out of the text. */
export const undoChange = (state: ReviewState, id: string) =>
  setChange(state, (c) => c.id === id, "undone");

/** Keep change `id` in the text (also one that was undone). */
export const acceptChange = (state: ReviewState, id: string) =>
  setChange(state, (c) => c.id === id, "accepted");

/** Keep every change still pending; a page's reading is left for the learner to pick. */
export const acceptAll = (state: ReviewState) =>
  setChange(state, (c) => c.state === "pending" && !isReading(c) && !masked(state, c), "accepted");

/**
 * The reading of page `page` the learner picks: "theirs" is the AI's reading over the whole page;
 * "ours" is the server's text with the first pass's changes, each still to check.
 */
export const pickReading = (state: ReviewState, page: number, which: "ours" | "theirs") =>
  setChange(
    state,
    (c) => c.op === "reread" && c.page === page,
    which === "theirs" ? "accepted" : "undone",
  );

/** The flag's word as it now reads (its fix, or the recognised word). */
export const shownWord = (state: ReviewState, f: ReviewFlag) =>
  f.status === "fixed" && f.fix !== undefined ? f.fix : state.text.slice(f.start, f.end);

/**
 * The struck blocks as deletions: each with the whitespace after it, overlapping ones merged; one
 * that reaches the end of the text also takes the whitespace before it.
 */
function struckRanges(state: ReviewState): TextEdit[] {
  const { text } = state;
  const edits = coverEdits(state);
  const raw = state.marked
    .filter((m) => m.struck)
    .map((m) => {
      const end = m.offset + m.length;
      return {
        start: m.offset,
        end: end + (/^\s*/.exec(text.slice(end))?.[0].length ?? 0),
        text: "",
      };
    })
    .filter((r) => !edits.some((e) => overlap(e, r)))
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

/**
 * Careful mode's changes, the struck blocks and the fixes as edits of the original text; a change
 * wins over a struck block, a struck block over a fix.
 */
function replacements(state: ReviewState): TextEdit[] {
  const ranges = [...changeEdits(state), ...struckRanges(state)];
  const overlaps = (c: TextEdit) => ranges.some((r) => overlap(r, c));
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
  const restored = new Set(appliedChanges(state).map((c) => c.leftOut));
  state.leftOut.forEach((b, i) => {
    if (!b.back || restored.has(i)) return;
    const inside = ranges.find((r) => r.start < b.at && b.at < r.end && r.start !== r.end);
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
  const applied = appliedChanges(state);
  const removed = new Set(applied.flatMap((c) => c.outline?.remove ?? []));
  const moved: OutlineEntry[] = [];
  for (const o of state.outline) {
    if (removed.has(o.char)) continue;
    const start = mapStart(list, o.char);
    if (start === null) continue;
    const end = mapEnd(list, o.char + o.text.length);
    moved.push({ level: o.level, text: text.slice(start, end), char: start });
  }
  // The headings careful mode's changes make: in a block they put in, or at a block's start.
  for (const c of applied) {
    for (const a of c.outline?.add ?? []) {
      const edit = a.edit === undefined ? undefined : c.edits[a.edit];
      const start = edit ? editStart(list, edit) + a.char : mapStart(list, a.char);
      if (start === null || start < 0) continue;
      const line = /^[^\n]*/.exec(text.slice(start))?.[0].trim() ?? "";
      if (line) moved.push({ level: a.level, text: line, char: start });
    }
  }
  return cleanOutline(text, moved);
}

/** Where edit `e` (one of `list`) starts in the changed text; -1 when it is not in `list`. */
function editStart(list: readonly TextEdit[], e: TextEdit): number {
  let delta = 0;
  for (const c of list) {
    if (c === e || (c.start === e.start && c.end === e.end && c.text === e.text))
      return c.start + delta;
    delta += c.text.length - (c.end - c.start);
  }
  return -1;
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
    flags: state.flags.map((f, i) =>
      f.status === "open" && f.suggestions[0] !== undefined && !flagHidden(state, i)
        ? { ...f, status: "fixed", fix: f.suggestions[0] }
        : f,
    ),
  };
}

/** The flags shown: those not inside a change in the text. */
const shownFlags = (state: ReviewState) => state.flags.filter((_, i) => !flagHidden(state, i));

export const openCount = (state: ReviewState) =>
  shownFlags(state).filter((f) => f.status === "open").length;

export const suggestionCount = (state: ReviewState) =>
  shownFlags(state).filter((f) => f.status === "open" && f.suggestions.length > 0).length;

export const changedCount = (state: ReviewState) =>
  shownFlags(state).filter((f) => f.status === "fixed").length;

/** Index of the next (dir 1) or previous (dir -1) open flag after `from`, wrapping; -1 if none. */
export function nextOpen(state: ReviewState, from: number, dir: 1 | -1): number {
  const n = state.flags.length;
  for (let step = 1; step <= n; step++) {
    const i = (((from + dir * step) % n) + n) % n;
    if (state.flags[i]?.status === "open" && !flagHidden(state, i)) return i;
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
 * in the text now) and struck ones (they are gone). Careful mode's changes in the text are part of
 * it now and the undone ones go (Edit the whole text waits until none is pending); those that
 * brought words in stay, kept, so the words that survived the edit stay marked (`keptChanges`).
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
  const restored = new Set(appliedChanges(state).map((c) => c.leftOut));
  from = 0;
  for (const [i, b] of state.leftOut.entries()) {
    const start = b.back || restored.has(i) ? null : mapStart(list, b.at);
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

  return {
    text: edited,
    flags,
    outline,
    leftOut,
    marked,
    changes: keptChanges(state, list, was, edited),
    asRead: [],
  };
}

/**
 * The changes in the text that brought words in, with their marks carried from `was` (the text
 * before the learner's edit) to `edited` through a word-by-word alignment of the two. A marked
 * word keeps its mark only where that very word stayed unchanged; a word the learner changed or
 * removed loses it, since the text is theirs then, and a mark never moves to another copy of the
 * word. Each kept mark is an edit that puts back the same word, so the text stays `edited`. A
 * change with no mark left goes.
 */
function keptChanges(
  state: ReviewState,
  list: readonly TextEdit[],
  was: string,
  edited: string,
): ReviewChange[] {
  const words = (t: string) => [...t.matchAll(/\S+/g)].map((m) => ({ s: m[0], at: m.index }));
  const a = words(was);
  const b = words(edited);
  const pair = alignWords(
    a.map((w) => w.s),
    b.map((w) => w.s),
  );
  /** The index of the word of `was` that holds offset `pos`, or -1. */
  const wordAt = (pos: number) => {
    let lo = 0;
    let hi = a.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = a[mid] as { s: string; at: number };
      if (pos < w.at) hi = mid - 1;
      else if (pos >= w.at + w.s.length) lo = mid + 1;
      else return mid;
    }
    return -1;
  };
  const out: ReviewChange[] = [];
  for (const c of appliedChanges(state)) {
    if (c.broughtIn.length === 0) continue;
    const left = wordCounts(c.broughtIn);
    const edits: TextEdit[] = [];
    for (const e of c.edits) {
      if (!e.text.trim()) continue;
      const base = editStart(list, e);
      // By place against the text the edit replaced, so the AI's copy of a word keeps the mark.
      // A mark kept from an earlier edit puts back its own word: all of it is brought in.
      const old = c.kept ? "" : state.text.slice(e.start, e.end);
      for (const sp of broughtByPlace(old, e.text, left)) {
        const k = wordAt(base + sp.start);
        const to = b[pair[k] ?? -1];
        const from = a[k];
        if (!to || !from) continue;
        const start = to.at + (base + sp.start - from.at);
        edits.push({ start, end: start + sp.end - sp.start, text: e.text.slice(sp.start, sp.end) });
      }
    }
    if (edits.length === 0) continue;
    edits.sort((x, y) => x.start - y.start);
    // Marked words that only spaces part are one mark, as on the screen before the edit.
    const runs: TextEdit[] = [];
    for (const e of edits) {
      const last = runs.at(-1);
      if (last && /^[ \t]+$/.test(edited.slice(last.end, e.start)))
        runs[runs.length - 1] = { ...last, end: e.end, text: edited.slice(last.start, e.end) };
      else runs.push(e);
    }
    out.push({
      id: c.id,
      page: c.page,
      op: c.op,
      label: c.label,
      edits: runs,
      broughtIn: edits.map((e) => wordKey(e.text)).sort(),
      state: "accepted",
      kept: true,
    });
  }
  return out;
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
