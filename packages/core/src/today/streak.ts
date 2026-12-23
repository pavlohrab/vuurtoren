/** Days in a row (spec S30). */

export type DayMark = "counted" | "free" | "missed";

/** What the screen shows: the run, or the days that counted this month (0 to 11). */
export type RunDisplay =
  { kind: "run"; days: number } | { kind: "month"; days: number; month: number };
