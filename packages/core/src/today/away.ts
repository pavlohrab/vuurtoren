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
