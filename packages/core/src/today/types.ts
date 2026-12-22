/**
 * The day plan of Today (spec 5.5). Built in packages/core/src/today, stored by packages/db
 * (TodayPlanned), shown by apps/web.
 */

/** A planned item, stable across devices. Formats in refs.ts. */
export type ItemRef = string;

export type StepKind = "words" | "exercises" | "extra";

export type ExtraKind = "grammar" | "met" | "mistakes";

export type StopLevel = "A1" | "A2" | "B1" | "B2";

export interface PlanStep {
  kind: StepKind;
  items: ItemRef[];
  extra?: { kind: ExtraKind; topic?: string; textId?: string };
}

/** The first day back after a break: days away, the stage of the way back, items waiting. */
export interface DayAway {
  days: number;
  stage: 1 | 2 | 3;
  waiting: number;
}

export interface DayPlan {
  /** Start of the study day (4:00 local), ms. */
  day: number;
  /** Start of the next study day, ms. */
  dayEnd: number;
  stop: StopLevel;
  /** In order words, exercises, extra; an empty step is left out. */
  steps: PlanStep[];
  spread: number;
  newWordsPaused: boolean;
  away?: DayAway;
}

/** What was done in the window [day, dayEnd), read by the plan's done rules. */
export interface DoneFacts {
  /** "key\0skill" answered in the window. */
  items: ReadonlySet<string>;
  /** Keys with a graded answer in the window. */
  keys: ReadonlySet<string>;
  /** Cards reviewed in the window. */
  cards: ReadonlySet<number>;
  /** Refs carried by answers in the window. */
  planRefs: ReadonlySet<ItemRef>;
}
