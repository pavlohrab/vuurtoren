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
 * Add `r` (clipped to `[0, length)`) to `merged`, a sorted list of disjoint ranges, in place.
 * Returns the number of characters it added to the union.
 */
export function addRange(merged: [number, number][], r: CharRange, length: number): number {
  let start = Math.max(0, r.start);
  let end = Math.min(length, r.end);
  if (end <= start) return 0;
  // The first range that ends at or after `start`, by binary search.
  let lo = 0;
  let hi = merged.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (merged[mid]![1] < start) lo = mid + 1;
    else hi = mid;
  }
  let k = lo;
  let had = 0;
  while (k < merged.length && merged[k]![0] <= end) {
    const [s, e] = merged[k]!;
    had += e - s;
    start = Math.min(start, s);
    end = Math.max(end, e);
    k++;
  }
  merged.splice(lo, k - lo, [start, end]);
  return end - start - had;
}

/**
 * When the text was finished: the `at` of the range that first brought the union of the ranges
 * seen up to then to `FINISH_SHARE` of its `length` characters, or null. Ranges are taken in
 * order of `at`, so the answer is the same whatever order they arrived in. One sweep.
 */
export function finishedAt(
  ranges: readonly (CharRange & { at: number })[],
  length: number,
): number | null {
  if (length <= 0) return null;
  const byTime = [...ranges].sort((a, b) => a.at - b.at || a.start - b.start || a.end - b.end);
  const merged: [number, number][] = [];
  let covered = 0;
  for (const r of byTime) {
    covered += addRange(merged, r, length);
    if (covered / length >= FINISH_SHARE) return r.at;
  }
  return null;
}

/** What was seen of a text, range by range from the oldest on. */
export interface SeenParts {
  /** Adds a range of the text when it had `length` characters; the share of the text it is new. */
  add(r: CharRange, length: number): number;
  /** The share seen so far. */
  share(): number;
}

/**
 * The union of ranges of one text that can have had another length, as a built-in story has in a
 * newer app. The length of the first range is the measure, so a text that was finished stays so.
 */
export function seenParts(): SeenParts {
  const merged: [number, number][] = [];
  let whole = 0;
  let covered = 0;
  return {
    add(r, length) {
      if (length <= 0) return 0;
      whole ||= length;
      const own =
        length === whole ? r : { start: (r.start * whole) / length, end: (r.end * whole) / length };
      const added = addRange(merged, own, whole);
      covered += added;
      return added / whole;
    },
    share: () => (whole > 0 ? covered / whole : 0),
  };
}

/**
 * The share seen and the finish of a text whose first `prefixEnd` characters were read on an app
 * from before seen ranges (its pages count as seen from the start, before any range). Null
 * `finishedAt`: not finished.
 */
export function withReadPrefix(
  ranges: readonly (CharRange & { at: number })[],
  prefixEnd: number,
  length: number,
): { share: number; finishedAt: number | null } {
  const all = prefixEnd > 0 ? [{ start: 0, end: prefixEnd, at: -Infinity }, ...ranges] : ranges;
  const at = finishedAt(all, length);
  return {
    share: seenShare(all, length),
    // Finished by the old pages alone: the moment is not known; the earliest range stands in.
    finishedAt: at === -Infinity ? (ranges.length ? Math.min(...ranges.map((r) => r.at)) : 0) : at,
  };
}
