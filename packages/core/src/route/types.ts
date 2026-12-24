/** The stops of the route and how far the learner is with them (spec 3.10). */
import type { GoalPart } from "../today/goal.js";
import type { StopLevel } from "../today/types.js";

/** The stops, from the first to the last. */
export const STOPS = ["A1", "A2", "B1", "B2"] as const satisfies readonly StopLevel[];

/** How far a goal is. `have` is never more than `need`. */
export interface GoalCount {
  have: number;
  need: number;
}

export interface StopGoals {
  stop: StopLevel;
  /** Null with words in Anki: then there is no words goal. */
  words: (GoalCount & { parts: GoalPart[]; started?: number }) | null;
  /** Topics Mastered. */
  grammar: GoalCount;
  /** Words read. */
  reading: GoalCount;
  /** Every goal there is, is full. */
  done: boolean;
}

/**
 * - `skipped`: below the stop where the learner started, never reached and never moved on from.
 * - `reached`: not where the learner is, with its goals done at some time. It is behind them, or
 *   ahead after a lower start level.
 * - `left`: behind the learner, and its goals were never seen done. They stay open.
 * - `current`: where the learner is.
 * - `open`: the goals of the stop before it are done, and the learner has not moved on.
 * - `later`: not open yet.
 */
export type StopStatus = "skipped" | "reached" | "left" | "current" | "open" | "later";

export interface RouteState {
  /** The stop where the learner is. */
  place: StopLevel;
  /** The stop where the learner started. */
  start: StopLevel;
  /** Every stop, in the order of `STOPS`. */
  stops: {
    stop: StopLevel;
    status: StopStatus;
    /** The first time its goals were seen done. */
    reachedAt: number | null;
    goals: StopGoals;
  }[];
}

/** The fewest and the most months a goal may still take. */
export type MonthRange = [from: number, to: number];

/** How long each goal still takes at the learner's own pace; null where that cannot be said (S38b). */
export interface GoalTimes {
  words: MonthRange | null;
  grammar: MonthRange | null;
  reading: MonthRange | null;
  /**
   * From the latest start to the latest end of the goals' ranges; null when a goal has none, and
   * when the level was reached.
   */
  level: MonthRange | null;
}
