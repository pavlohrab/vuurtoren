/** The lines about the day: how much there is, its lessons and the next one. */
import { isItemRef, minutesFor, parseRef } from "@app/core";
import { plural } from "./format.js";
import type { TodayView } from "./services/types.js";

/** Null while the number is not known. */
export function countLine({ counting, progress: { done, total } }: TodayView): string | null {
  if (counting) return null;
  return done === 0 ? `${total} to practice today` : `${done} of ${total} done`;
}

/** A finished day: its lessons and the minutes they took. */
export function doneLine({ progress, spentMinutes }: TodayView): string {
  return `${plural(progress.lessons, "lesson")}, ${plural(Math.max(1, spentMinutes), "minute")}`;
}

/** Null without lessons, or when only cards for Review are left, and while nothing is known. */
export function lessonsLine(v: TodayView): string | null {
  const { total, done, finished, lessons, lessonsLeft } = v.progress;
  if (total === 0 || lessons === 0 || v.counting) return null;
  if (finished) return doneLine(v);
  if (done === 0) return `${plural(lessons, "lesson")}, about ${plural(v.minutes, "minute")}`;
  return lessonsLeft === 0 ? null : `${plural(lessonsLeft, "lesson")} left`;
}

/** Null when no lesson has anything to ask, and while the lessons are not known. */
export function nextLine({ next, plan, counting }: TodayView): string | null {
  if (!next || "review" in next || next.left === null || counting) return null;
  const about = plural(minutesFor(next.left, plan.pace), "minute");
  return `Lesson ${next.index} of ${next.of}, about ${about}${next.done > 0 ? " left" : ""}`;
}

/**
 * The card's line on a day back (TX-back). The second sentence speaks of the words that are due,
 * so it stays out when the day's list has none. Null on other days.
 */
export function awayLine({ plan }: TodayView): string | null {
  if (!plan.away) return null;
  const first = `You were away for ${plural(plan.away.days, "day")}.`;
  const due = plan.steps.some((s) =>
    s.items.some((i) => isItemRef(i) && ["c", "x"].includes(parseRef(i).type)),
  );
  return due
    ? `${first} Your words come back little by little, with only a few new ones at first.`
    : first;
}
