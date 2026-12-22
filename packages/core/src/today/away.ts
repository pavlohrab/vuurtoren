/** The first day back after a break (spec S13b). */
import { studyDayStart } from "../native/text.js";
import { AWAY_DAYS, NORMAL_CAP, USUAL_MIN, USUAL_PLANS } from "./refs.js";
import type { DayPlan } from "./types.js";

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
 * Items in steps 1 and 2 of a usual day: the mean over the last 14 of `plans`, 10 to 50, and 50
 * with no plan. The caller passes the plans from before the break, oldest first.
 */
export function usualSize(plans: readonly DayPlan[]): number {
  const last = plans.slice(-USUAL_PLANS);
  if (last.length === 0) return NORMAL_CAP;
  const items = last
    .flatMap((p) => p.steps)
    .filter((s) => s.kind !== "extra")
    .reduce((n, s) => n + s.items.length, 0);
  return Math.min(NORMAL_CAP, Math.max(USUAL_MIN, Math.round(items / last.length)));
}
