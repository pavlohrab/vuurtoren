/** The first day back after a break (spec S13b). */
import { studyDayStart } from "../native/text.js";
import { AWAY_DAYS } from "./refs.js";

const DAY = 86_400_000;

/**
 * Study days with no activity between the day of `lastActive` and `day`, the start of a study
 * day; 0 for a learner with no activity yet.
 */
export function awayDays(lastActive: number | null, day: number): number {
  if (lastActive === null) return 0;
  // Rounded, since a study day is 23 or 25 hours long at a clock change.
  return Math.max(0, Math.round((day - studyDayStart(lastActive)) / DAY) - 1);
}

/** How weathered the way is: 1 from 3 days away, 2 from 7, 3 from 14. */
export function awayStage(days: number): 0 | 1 | 2 | 3 {
  if (days < AWAY_DAYS) return 0;
  if (days < 7) return 1;
  return days < 14 ? 2 : 3;
}

/**
 * The days of `active`, and `today`, that come after 3 or more days without activity, newest first.
 * All are starts of study days, in any order. A day after `today`, from a clock that ran ahead, is
 * left out.
 */
export function daysBack(
  active: readonly number[],
  today: number,
): { day: number; days: number }[] {
  const days = [...new Set([...active.filter((d) => d < today), today])].sort((a, b) => a - b);
  return days
    .map((day, i) => ({ day, days: awayDays(days[i - 1] ?? null, day) }))
    .filter((b) => b.days >= AWAY_DAYS)
    .reverse();
}

/** The newest of `daysBack`; `first` when there is no earlier one. */
export function dayBack(
  active: readonly number[],
  today: number,
): { day: number; days: number; first: boolean } | null {
  const backs = daysBack(active, today);
  return backs[0] ? { ...backs[0], first: backs.length === 1 } : null;
}

/** What a lighthouse that weathered for `days` days takes to be lit again: 2, 3 or 4 layers. */
export const weatherLayers = (days: number): number => awayStage(days) + 1;

/** The lighthouse after `days` days away, with `cleared` layers taken away since. */
export function weatherState(
  days: number,
  cleared: number,
): { stage: 0 | 1 | 2 | 3; lit: boolean } {
  return {
    stage: Math.max(0, awayStage(days) - cleared) as 0 | 1 | 2 | 3,
    lit: cleared >= weatherLayers(days),
  };
}
