/**
 * Where the reader is in a flowing text: the first word on screen (found by walking the words
 * in order, so ask once per settle, not per frame), and the hidden page (segment) that holds a
 * character offset. Scroll uses both; Book uses the page lookup.
 */

/** The first word whose line is at least partly between `viewTop` and `viewBottom`. */
export function firstVisibleWord(
  root: HTMLElement,
  viewTop: number,
  viewBottom: number,
  /** The character offset of word `i`. Words in the DOM carry only their index. */
  charOf: (i: number) => number | undefined,
): { i: number; char: number } | null {
  const words = root.querySelectorAll<HTMLElement>(".k-tok[data-i]");
  for (const el of words) {
    const r = el.getBoundingClientRect();
    // Words run top to bottom, so once one starts below the view, none after it is visible.
    if (r.top >= viewBottom) return null;
    if (r.bottom <= viewTop) continue;
    const i = Number(el.dataset["i"]);
    return { i, char: charOf(i) ?? 0 };
  }
  return null;
}

/** The page that holds character `char`, or -1 when none does. */
export function segmentAtChar(
  plans: readonly { segment: { charStart: number; charEnd: number } }[],
  char: number,
): number {
  return plans.findIndex((p) => char >= p.segment.charStart && char < p.segment.charEnd);
}
