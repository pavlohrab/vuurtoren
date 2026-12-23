/** The lines about the day: how much there is, its lessons and the next one. */
import { minutesFor } from "@app/core";
import { plural } from "./format.js";
import type { TodayView } from "./services/types.js";

export function countLine({ progress: { done, total } }: TodayView): string {
  return done === 0 ? `${total} to practice today` : `${done} of ${total} done`;
}

/** A finished day: its lessons and the minutes they took. */
export function doneLine({ progress, spentMinutes }: TodayView): string {
  return `${plural(progress.lessons, "lesson")}, ${plural(Math.max(1, spentMinutes), "minute")}`;
}

/** Null on an empty day. */
export function lessonsLine(v: TodayView): string | null {
  const { total, done, finished, lessons, lessonsLeft } = v.progress;
  if (total === 0) return null;
  if (finished) return doneLine(v);
  if (done === 0) return `${plural(lessons, "lesson")}, about ${plural(v.minutes, "minute")}`;
  return `${plural(lessonsLeft, "lesson")} left`;
}

/** Null when no lesson has anything to ask. */
export function nextLine({ next, plan }: TodayView): string | null {
  if (!next) return null;
  const about = plural(minutesFor(next.left, plan.pace), "minute");
  return `Lesson ${next.index} of ${next.of}, about ${about}${next.done > 0 ? " left" : ""}`;
}
