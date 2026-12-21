/**
 * Where bookmarks and Contents point in a text: the paragraph that holds a character, the place a
 * new bookmark goes, the heading the reader is under, and the scrub bar's snap to a bookmark.
 */
import type { OutlineEntry } from "@app/core";
import type { FlowAnchor } from "../flowAnchor.js";

/** The start of the paragraph that holds `char`, from `paragraphStarts`. Before the first: the first. */
export function paragraphAt(starts: readonly number[], char: number): number {
  let at = starts[0] ?? 0;
  for (const s of starts) {
    if (s > char) break;
    at = s;
  }
  return at;
}

/**
 * The paragraph a bookmark goes on. Book takes the screen's first word, so a paragraph carried
 * over from the page before counts; Scroll takes the word at the top.
 */
export function bookmarkPlace(
  starts: readonly number[],
  anchor: FlowAnchor,
  mode: "book" | "scroll",
  charOf: (i: number) => number | undefined,
): number {
  const first = mode === "book" && anchor.first !== null ? charOf(anchor.first) : undefined;
  return paragraphAt(starts, first ?? anchor.char);
}

/** The heading the reader is under at `char`: the last one at or before it, or null. */
export function headingAt(outline: readonly OutlineEntry[], char: number): OutlineEntry | null {
  let at: OutlineEntry | null = null;
  for (const h of outline) if (h.char <= char && (!at || h.char >= at.char)) at = h;
  return at;
}

/** The nearest tick within `px` pixels of `value` on a track of `pxPerPage` a page, else `value`. */
export function snapToTick(
  value: number,
  ticks: readonly number[],
  px: number,
  pxPerPage: number,
): number {
  let best = value;
  let gap = px;
  for (const t of ticks) {
    const d = Math.abs(t - value) * pxPerPage;
    if (d <= gap) {
      best = t;
      gap = d;
    }
  }
  return best;
}

/** A remove button's name: the bookmark's first six words, so each one can be told apart. */
export const removeBookmarkLabel = (quote: string): string =>
  `Remove the bookmark at ${quote.trim().split(/\s+/).slice(0, 6).join(" ")}`;

/** A note mark's name: the start of its highlight, as a bookmark's mark names its paragraph. */
export const noteMarkLabel = (quote: string): string =>
  `Open the note at ${quote.trim().split(/\s+/).slice(0, 6).join(" ")}`;
