/** Days in a row (spec S30). */
import { studyDayStart } from "../native/text.js";

export type DayMark = "counted" | "free" | "missed";

/** What the screen shows: the run, or the days that counted this month (0 to 11). */
export type RunDisplay =
  { kind: "run"; days: number } | { kind: "month"; days: number; month: number };

/** A study day by its start, and whether it counts. A day without a record is missed. */
export interface DayRecord {
  day: number;
  counts: boolean;
}

export type WeekMark = { day: number; mark: DayMark | "today" };

/** Words read in a day that make it count (decision 180). */
export const READ_WORDS_DAY = 500;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * The date of a study day as a whole number, one more for each next date. Days are counted in
 * dates, since a study day is 23 or 25 hours long at a clock change.
 */
function dateOf(day: number): number {
  const d = new Date(day);
  if (d.getHours() === 4 && d.getMinutes() === 0)
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
  // The day started in another time zone. With 9 hours added, 4:00 falls on its own date in UTC
  // for every zone from UTC-10 to UTC+13.
  return Math.floor((day + 9 * HOUR) / DAY);
}

/** The start of the study day of a date, 4:00 in the time zone of now. */
function startOf(date: number): number {
  const d = new Date(date * DAY);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 4).getTime();
}

/** The start here of a study day that may have begun in another time zone, for the same date. */
export const studyDayHere = (day: number): number => startOf(dateOf(day));

/** The week of a date, Monday to Sunday. Date 0, 1 January 1970, was a Thursday. */
const weekOf = (date: number) => Math.floor((date + 3) / 7);

/** The start of the week that `ms` falls in: Monday at 4:00, local time. */
export const weekStart = (ms: number): number => startOf(weekOf(dateOf(studyDayStart(ms))) * 7 - 3);

/**
 * The run up to `today`, the longest run, and a mark for each day from the first record on. The
 * first missed day of a week while a run is going is free and keeps the run. Today has a mark only
 * once it counts, and days after today (a device with a wrong clock) are left out.
 */
export function daysInRow(
  days: readonly DayRecord[],
  today: number,
): { current: number; best: number; marks: Map<number, DayMark> } {
  const last = dateOf(today);
  const counted = new Set<number>();
  let first = Infinity;
  for (const { day, counts } of days) {
    const date = dateOf(day);
    first = Math.min(first, date);
    if (counts) counted.add(date);
  }
  const marks = new Map<number, DayMark>();
  let current = 0;
  let best = 0;
  let freeWeek: number | null = null;
  for (let date = first; date <= last; date++) {
    if (counted.has(date)) {
      marks.set(startOf(date), "counted");
      current += 1;
      best = Math.max(best, current);
    } else if (date < last) {
      const free = current > 0 && freeWeek !== weekOf(date);
      marks.set(startOf(date), free ? "free" : "missed");
      if (free) freeWeek = weekOf(date);
      else current = 0;
    }
  }
  return { current, best, marks };
}

/**
 * The seven study days that end today, oldest first. On a day back only the days that counted and
 * today (decision 181).
 */
export function weekMarks(
  marks: ReadonlyMap<number, DayMark>,
  today: number,
  dayBack = false,
): WeekMark[] {
  const last = dateOf(today);
  const week = [6, 5, 4, 3, 2, 1, 0].map((ago): WeekMark => {
    const day = startOf(last - ago);
    const mark = marks.get(day) ?? "missed";
    return { day, mark: ago === 0 && mark !== "counted" ? "today" : mark };
  });
  return dayBack ? week.filter((m) => m.mark === "counted" || m.mark === "today") : week;
}

/**
 * Whether a day counts (decision 180): as many answers as one lesson has, a list that is done
 * with at least one answer, a finished text, or 500 words read.
 */
export function dayCounts(o: {
  answers: number;
  size: number;
  plan: { total: number; done: number } | null;
  finishedText: boolean;
  wordsRead: number;
}): boolean {
  const { answers, size, plan } = o;
  const listDone = answers > 0 && plan !== null && plan.total > 0 && plan.done === plan.total;
  return answers >= size || listDone || o.finishedText || o.wordsRead >= READ_WORDS_DAY;
}

/** The run from 2 days on, else the days that counted in the calendar month of today. */
export function runDisplay(
  current: number,
  marks: ReadonlyMap<number, DayMark>,
  today: number,
): RunDisplay {
  if (current >= 2) return { kind: "run", days: current };
  const now = new Date(today);
  const month = now.getMonth();
  const from = new Date(now.getFullYear(), month, 1).getTime();
  const until = new Date(now.getFullYear(), month + 1, 1).getTime();
  const days = [...marks].filter(([day, m]) => m === "counted" && day >= from && day < until);
  return { kind: "month", days: days.length, month };
}
