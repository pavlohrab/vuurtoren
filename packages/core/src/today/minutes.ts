/** Minutes a day, at most (spec S12): the pace, the day's size and what it holds. */

export const MINUTES = [5, 10, 15, 20, 30, 45] as const;
export type Minutes = (typeof MINUTES)[number];
export const MINUTES_DEFAULT: Minutes = 20;

export const FIRST_DAY_NEW_WORDS = 10;
/** Seconds an item until there are enough study days to measure them. */
export const PACE_DEFAULT = 30;
export const PACE_DAYS = 14;
export const PACE_FROM_DAYS = 3;

/**
 * Seconds per finished item. `days` are study days with lesson answers, newest first; `ms` is the
 * sum of their answer times, each already capped at 60 s.
 */
export function paceOf(days: readonly { ms: number; items: number }[]): number {
  const seconds = days
    .filter((d) => d.items > 0)
    .slice(0, PACE_DAYS)
    .map((d) => d.ms / 1000 / d.items)
    .sort((a, b) => a - b);
  if (seconds.length < PACE_FROM_DAYS) return PACE_DEFAULT;
  const mid = Math.floor(seconds.length / 2);
  const median = seconds.length % 2 ? seconds[mid]! : (seconds[mid - 1]! + seconds[mid]!) / 2;
  return Math.min(60, Math.max(15, Math.round(median)));
}

export function daySize(minutes: Minutes, pace: number): number {
  return Math.max(5, Math.round((minutes * 60) / pace));
}

/** New words of a day: at least `few` when old ones fill it, never more than `most`. */
export function newWordRange(minutes: Minutes, size: number): { few: number; most: number } {
  return { few: Math.max(1, Math.round(size / 10)), most: Math.round(minutes / 2) };
}

export function grammarShare(minutes: Minutes, size: number, allMastered: boolean): number {
  return Math.round(allMastered ? size / 12 : size * (minutes === 5 ? 0.1 : 0.25));
}

/** How many of `n` new words are the stop's, and how many the learner saved (S13). */
export function newWordPlaces(n: number): { level: number; saved: number } {
  const level = Math.round(0.3 * n);
  return { level, saved: n - level };
}

/** The minutes that stand for a stored New words a day from 0.4.x. */
export function minutesFromNewWords(n: number): Minutes {
  if (n <= 3) return 5;
  if (n <= 6) return 10;
  if (n <= 8) return 15;
  if (n <= 12) return 20;
  if (n <= 17) return 30;
  return 45;
}
