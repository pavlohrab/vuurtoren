/** The counts of a running lesson, for its screen and its end. */
import { type Exercise, UNGRADED } from "@app/core";
import { plural } from "../format.js";
import { type SessionState, isAgain, withoutMarked } from "./practiceSession.js";

/** An exercise of the lesson itself: not a new word's card, the pairs or an extra one. */
export const isPlanned = (x: Exercise) =>
  !UNGRADED.has(x.kind) && !isAgain(x) && !x.id.endsWith("-more");

export function lessonCounts(state: SessionState): {
  answered: number;
  toRetry: number;
  toGo: number;
  total: number;
  share: number;
} {
  // A word marked "I know it" is out of every count, also before Continue.
  const s = withoutMarked(state);
  const answeredIds = new Set(s.answered.map((a) => a.exercise.id));
  // What is behind without an answer was passed over: it is in no count.
  const over = s.ended !== null;
  const open = s.exercises.filter((x, i) => !over && i >= s.index && !answeredIds.has(x.id));
  const planned = s.exercises.filter(isPlanned);
  const answered = s.before.done + planned.filter((x) => answeredIds.has(x.id)).length;
  const toGo = open.filter(isPlanned).length;
  const total = answered + toGo;
  const toRetry = open.filter(isAgain).length;
  return {
    answered,
    toRetry,
    toGo,
    total,
    share: total ? answered / (total + toRetry) : 0,
  };
}

/** How many of the lesson were right at the first answer, also before this Start. */
export function rightFirst(s: SessionState): number {
  const right = s.answered.filter((a) => isPlanned(a.exercise) && !s.missed.has(a.exercise.id));
  return s.before.right + right.length;
}

/** The end of a lesson without a mistake, with sentences that the AI could not check. */
export const uncheckedLine = (unchecked: number, checked: boolean): string =>
  `${checked ? "You made no mistakes, but the" : "The"} AI could not check ${plural(unchecked, "sentence")}.`;
