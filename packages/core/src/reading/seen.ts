/**
 * What counts as read: ranges of a text's characters that stayed on screen long enough, and the
 * moment a text is finished. Offsets are UTF-16 code units into the text's content, like
 * `Token.start`, so every device counts the same characters whatever its screen.
 */

/** A range counts as seen once it stayed on screen this long without the learner moving on. */
export const SEEN_MS = 2000;

/** A text is finished once its seen ranges cover this share of its characters. */
export const FINISH_SHARE = 0.9;

export interface CharRange {
  start: number;
  end: number;
}

/** The union of `ranges` in text order; ranges that overlap or touch become one. */
export function mergeRanges(ranges: readonly CharRange[]): [number, number][] {
  const out: [number, number][] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (r.end <= r.start) continue;
    const last = out.at(-1);
    if (last && r.start <= last[1]) last[1] = Math.max(last[1], r.end);
    else out.push([r.start, r.end]);
  }
  return out;
}

/** The share of a text of `length` characters that `ranges` cover, each character once. */
export function seenShare(ranges: readonly CharRange[], length: number): number {
  if (length <= 0) return 0;
  const inside = ranges.map((r) => ({
    start: Math.max(0, r.start),
    end: Math.min(length, r.end),
  }));
  const covered = mergeRanges(inside).reduce((n, [s, e]) => n + e - s, 0);
  return covered / length;
}

/**
 * When the text was finished: the `at` of the range that first brought the union of the ranges
 * seen up to then to `FINISH_SHARE` of its `length` characters, or null. Ranges are taken in
 * order of `at`, so the answer is the same whatever order they arrived in.
 */
export function finishedAt(
  ranges: readonly (CharRange & { at: number })[],
  length: number,
): number | null {
  if (length <= 0) return null;
  const byTime = [...ranges].sort((a, b) => a.at - b.at || a.start - b.start || a.end - b.end);
  const upTo: CharRange[] = [];
  for (const r of byTime) {
    upTo.push(r);
    if (seenShare(upTo, length) >= FINISH_SHARE) return r.at;
  }
  return null;
}
