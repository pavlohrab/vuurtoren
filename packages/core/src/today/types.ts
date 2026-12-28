import type { Minutes } from "./minutes.js";

/**
 * The day plan of Today. Built in packages/core/src/today, stored by packages/db
 * (TodayPlanned), shown by apps/web.
 */

/** A planned item, stable across devices. Formats in refs.ts. */
export type ItemRef = string;

/**
 * `words` are the flashcards of the day: due cards, new words and checks. `sentences` holds places
 * (`s:0`), whose words are chosen when the lesson opens.
 */
export type StepKind = "words" | "sentences" | "grammar";

export type StopLevel = "A1" | "A2" | "B1" | "B2";

export interface PlanStep {
  kind: StepKind;
  items: ItemRef[];
  /** The grammar page id of a grammar step. */
  topic?: string;
}

/** The first day back after a break. `awayStage(days)` is not stored. */
export interface DayAway {
  days: number;
}

export interface DayPlan {
  /** Start of the study day (4:00 local), ms. */
  day: number;
  /** Start of the next study day, ms. */
  dayEnd: number;
  stop: StopLevel;
  minutes: Minutes;
  /** Seconds an exercise, the same on every device. In a list of 0.5.2 seconds an item. */
  pace: number;
  /** Seconds a flashcard. A list without it was made by 0.5.2 and has no sentences. */
  cardPace?: number;
  /** The lesson size it was made with. The slots go by the setting; a new size makes a new plan. */
  lessonSize?: number;
  /** The words, the sentences, then a step per grammar topic; an empty step is left out. */
  steps: PlanStep[];
  /** Due items that wait for later days. */
  spread: number;
  /** Grammar exercises left over for the next plan, fewer than a lesson. */
  grammarSaved: number;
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
  /** Keys of the words marked "I know it" in the window. */
  marked: ReadonlySet<string>;
  /** Refs whose card is in a learning step of the day (`refsInStep`): not done, whatever else says so. */
  inStep?: ReadonlySet<ItemRef>;
}
