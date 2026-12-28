/**
 * Workload: where a review's due date lands within its random spread, lighter days of the week,
 * and how many reviews a day a target recall means.
 */
import { get_fuzz_range } from "ts-fsrs";

/**
 * How much of the usual load each weekday takes, Monday first: 1 normal, 0.5 reduced, 0 as
 * little as possible.
 */
export type WeekLoad = readonly [number, number, number, number, number, number, number];
export const NORMAL_WEEK: WeekLoad = [1, 1, 1, 1, 1, 1, 1];

/** Monday-first index (0–6) of a weekday from `Date.getDay()` (Sunday 0). */
export const mondayFirst = (jsDay: number) => (jsDay + 6) % 7;

/**
 * The interval (days) to give a review answer: within the range the random spread allows
 * (`get_fuzz_range` for `interval`), the day with the lightest load, weighed by the weekday's
 * share; ties go to the day nearest the planned interval. Intervals under 3 days are kept.
 *
 * @param dueOn reviews already due on the day `d` days from now
 * @param weekdayOf Monday-first weekday of the day `d` days from now
 * @param bounds the first and the last day that the other answers leave (`balanceAnswers`)
 */
export function balanceInterval(
  interval: number,
  elapsedDays: number,
  maxInterval: number,
  dueOn: (d: number) => number,
  weekdayOf: (d: number) => number,
  week: WeekLoad = NORMAL_WEEK,
  bounds: { from: number; to: number } = { from: 1, to: maxInterval },
): number {
  const planned = Math.max(1, Math.round(interval));
  if (planned < 3) return planned;
  const { min_ivl, max_ivl } = get_fuzz_range(planned, Math.max(0, elapsedDays), maxInterval);
  const within = (d: number) => Math.max(bounds.from, Math.min(bounds.to, d));
  let best = planned;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let d = within(min_ivl); d <= within(max_ivl); d++) {
    const share = week[weekdayOf(d)] ?? 1;
    // An "as little as possible" day takes a card only when every day in the range is one.
    const cost = share > 0 ? (dueOn(d) + 1) / share : 1e9 + dueOn(d);
    if (
      cost < bestCost ||
      (cost === bestCost && Math.abs(d - planned) < Math.abs(best - planned))
    ) {
      best = d;
      bestCost = cost;
    }
  }
  return best;
}

/** The days of Hard, Good and Easy. An answer that gives a step has none. */
export type AnswerDays = Partial<Record<2 | 3 | 4, number>>;

/**
 * `balanceInterval` for the answers of one card, in their order as in Anki: Good is not before Hard,
 * and Easy is at least a day after Good. Hard and Good leave the longest interval to Easy. Where
 * the longest interval is under 3 days nothing moves, so they can share a day.
 */
export function balanceAnswers(
  days: AnswerDays,
  elapsedDays: number,
  maxInterval: number,
  dueOn: (d: number) => number,
  weekdayOf: (d: number) => number,
  week: WeekLoad = NORMAL_WEEK,
): AnswerDays {
  const longest = Math.max(1, Math.round(maxInterval));
  const out: AnswerDays = {};
  let from = 1;
  for (const r of [2, 3, 4] as const) {
    const planned = days[r];
    if (planned === undefined) continue;
    const bounds = { from, to: r === 4 ? longest : longest - 1 };
    const d = balanceInterval(planned, elapsedDays, longest, dueOn, weekdayOf, week, bounds);
    out[r] = d;
    from = r === 3 ? d + 1 : d;
  }
  return out;
}

/**
 * The FSRS-6 interval (days) at which recall falls to `retention`, for a memory of
 * `stability` days and the parameter set's `decay`: R(t) = (1 + F·t/S)^(−decay), with F chosen
 * so that R(S) = 0.9.
 */
export function intervalAt(stability: number, retention: number, decay: number): number {
  const d = Math.max(0.01, decay);
  const factor = Math.pow(0.9, -1 / d) - 1;
  return (stability / factor) * (Math.pow(retention, -1 / d) - 1);
}

/**
 * About how many reviews a day a deck needs at a target recall: each reviewed card comes back
 * once per interval.
 */
export function dailyLoad(
  stabilities: readonly number[],
  retention: number,
  decay: number,
  maxInterval: number,
): number {
  let load = 0;
  for (const s of stabilities) {
    load += 1 / Math.min(maxInterval, Math.max(1, intervalAt(s, retention, decay)));
  }
  return load;
}
