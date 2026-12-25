import type { TextListItem } from "./services/types.js";
import { DEFAULT_WPM, minutesFor } from "./screens/reader/bookMath.js";
import { readLocal } from "./storage/local.js";

/** Words per reader page (the reader's segment target, packages/core reading/segment.ts). */
const WORDS_PER_PAGE = 150;

type PageFields = Pick<TextListItem, "wordCount" | "lastSegment"> & {
  /** When its seen ranges first covered 90% of its characters, on any device. */
  finishedAt?: number | undefined;
  /** The next page to read by the pages of apps without seen ranges. */
  legacySegment?: number | undefined;
  /** The share of its characters seen for 2 s, on any device. */
  seenShare?: number | undefined;
  /** Its pages were recorded by an app that records seen ranges. */
  rangesRecorded?: true | undefined;
  pages?: number | null | undefined;
  /** The reader's saved place: set once the learner moved on inside the text. */
  place?: { segment: number; char: number } | undefined;
};

/**
 * Reader pages of a text and the page to continue on. The page count is the reading plan's
 * (`TextListItem.pages`, what the reader shows); only an unanalysed text is estimated from its
 * length.
 */
export function pagesOf(t: PageFields) {
  const pages = t.pages ?? Math.max(1, Math.ceil(t.wordCount / WORDS_PER_PAGE));
  const page = Math.min(t.lastSegment + 1, pages);
  return { pages, page, done: Math.min(1, t.lastSegment / pages) };
}

/** The reader's own speed on this device, words a minute (the reader keeps it up to date). */
export function readingWpm(): number {
  return Number(readLocal("vuurtoren-reading-wpm")) || DEFAULT_WPM;
}

/**
 * Minutes of reading left: the words after the pages read, at `wpm`. The progress Read shows,
 * because the book reader's "min left" is the same count; its page numbers are screens, which
 * change with the device and the text size, so Read does not show plan pages.
 */
export function minutesLeft(t: PageFields, wpm: number): number {
  return minutesFor(Math.round(t.wordCount * (1 - readShare(t))), wpm);
}

/**
 * The share of the text read. A text read with seen ranges counts the characters seen (and the
 * pages read before them), so a jump to the end and Finish leaves the rest to read. A text read
 * the old way counts its pages.
 */
export function readShare(t: PageFields): number {
  if (!t.rangesRecorded && t.seenShare === undefined) return pagesOf(t).done;
  const { pages } = pagesOf(t);
  return Math.min(1, Math.max(t.seenShare ?? 0, (t.legacySegment ?? 0) / pages));
}

/**
 * Read to the end: its seen ranges, from every device, cover 90% of its characters. A text read
 * to its last page before the app recorded seen ranges stays finished.
 */
export function isFinished(t: PageFields): boolean {
  if (t.finishedAt !== undefined) return true;
  const legacy = t.legacySegment ?? 0;
  return legacy > 0 && legacy >= pagesOf(t).pages;
}

/** Where a text stands: not started, in progress (page to continue on) or finished. */
export function readingState(
  t: PageFields,
): { kind: "new" } | { kind: "reading"; page: number; pages: number } | { kind: "done" } {
  const { page, pages } = pagesOf(t);
  // A place saved on the first page, or some of it read, is reading too: a book is one flow, its
  // first page long.
  if (isFinished(t)) return { kind: "done" };
  if (t.lastSegment <= 0 && !t.place && !t.seenShare) return { kind: "new" };
  return { kind: "reading", page, pages };
}

/**
 * The texts in progress (the Also reading shelf, Continue reading on Today): the one opened last
 * first, then the others in the given order. Finished texts are never in it.
 */
export function readingNow<T extends TextListItem>(
  texts: readonly T[],
  lastId: string | null,
): T[] {
  const reading = texts.filter((t) => readingState(t).kind === "reading");
  const last = reading.find((t) => t.id === lastId);
  return last ? [last, ...reading.filter((t) => t !== last)] : reading;
}

/**
 * The text to continue: the one opened last while it is unfinished (even still on its first
 * page); else the first text in progress; else the unstarted text with the highest coverage (the
 * gentlest start). Null when every text is finished.
 */
export function pickContinue(
  texts: readonly TextListItem[],
  lastId: string | null,
  lastAt = 0,
): { text: TextListItem; started: boolean } | null {
  return pickOpened(texts, lastId, lastAt) ?? pickBestKnown(texts);
}

/**
 * The text to continue as far as reading tells it (`pickContinue` without the coverage
 * ranking): needs no reading plans, only the page counts. Null when it would be the ranking.
 */
export function pickOpened(
  texts: readonly TextListItem[],
  lastId: string | null,
  lastAt = 0,
): { text: TextListItem; started: boolean } | null {
  // Read on another device since this one opened its text: that one is next (synced).
  const newest = texts
    .filter((t) => t.readAt && readingState(t).kind !== "done")
    .sort((a, b) => (b.readAt ?? 0) - (a.readAt ?? 0))[0];
  if (newest && newest.id !== lastId && (newest.readAt ?? 0) > lastAt)
    return { text: newest, started: readingState(newest).kind === "reading" };
  const opened = texts.find((t) => t.id === lastId);
  const state = opened ? readingState(opened).kind : "done";
  if (opened && state !== "done") return { text: opened, started: state === "reading" };
  const now = readingNow(texts, lastId)[0];
  if (now) return { text: now, started: true };
  const fresh = texts.filter((t) => readingState(t).kind === "new");
  const last = fresh.find((t) => t.id === lastId);
  return last ? { text: last, started: false } : null;
}

/** The unstarted text with the highest coverage (the gentlest start), or null. */
function pickBestKnown(
  texts: readonly TextListItem[],
): { text: TextListItem; started: boolean } | null {
  const fresh = texts.filter((t) => readingState(t).kind === "new");
  const ranked = [...fresh].sort((a, b) => (b.coverage ?? -1) - (a.coverage ?? -1));
  return ranked[0] ? { text: ranked[0], started: false } : null;
}
