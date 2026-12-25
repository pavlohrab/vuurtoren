/**
 * The line under Minutes a day, at most: how long the next goals take. The texts are
 * kept word for word.
 */
import type { Minutes, StopLevel } from "@app/core";

/** Where an estimate starts from: no Dutch yet, or the level the learner has. */
export type MinutesStart = "zero" | "A2" | "B1" | "B2";

type Months = readonly [goals: StopLevel, from: number, to: number];

/**
 * Months at 5 study days a week, from the simulation of the minutes.
 * A step that is not here has no estimate.
 */
const MONTHS: Record<MinutesStart, Partial<Record<Minutes, readonly Months[]>>> = {
  zero: {
    10: [["A1", 9, 27]],
    15: [
      ["A1", 5, 12],
      ["A2", 13, 33],
    ],
    20: [
      ["A1", 4, 9],
      ["A2", 10, 23],
    ],
    30: [
      ["A1", 3, 5],
      ["A2", 7, 13],
    ],
    45: [
      ["A1", 2, 3],
      ["A2", 5, 9],
    ],
  },
  A2: {
    15: [["A2", 13, 30]],
    20: [["A2", 9, 21]],
    30: [
      ["A2", 6, 12],
      ["B1", 12, 26],
    ],
    45: [
      ["A2", 4, 8],
      ["B1", 8, 15],
    ],
  },
  B1: {
    30: [["B1", 14, 27]],
    45: [["B1", 7, 14]],
  },
  B2: {},
};

const SAVED_WORDS =
  "If you save many words from outside your level, you reach the goals later, because you learn those words in the same minutes.";
const NOT_READING = "Reading is not counted in the minutes.";

const span = (from: number, to: number) => `${from} to ${to} months`;

/** The same months for the map: how long the goals of each stop take. Empty without an estimate. */
export function goalMonths(
  start: MinutesStart,
  minutes: Minutes,
): Partial<Record<StopLevel, string>> {
  return Object.fromEntries(
    (MONTHS[start][minutes] ?? []).map(([goals, from, to]) => [goals, span(from, to)]),
  );
}

export function minutesText(start: MinutesStart, minutes: Minutes): string {
  if (minutes === 5) return `5 minutes a day helps you keep the words you know. ${NOT_READING}`;
  const months = MONTHS[start][minutes];
  if (!months) {
    const goals = start === "zero" ? "A1" : start;
    return `We have no good estimate of how long ${goals} takes at ${minutes} minutes a day. ${NOT_READING}`;
  }
  const reach = months.map(([g, from, to]) => `the ${g} goals in about ${span(from, to)}`);
  return `If you study ${minutes} minutes on 5 days a week, you reach ${reach.join(" and ")}. This is an estimate. ${SAVED_WORDS} ${NOT_READING}`;
}

export function minutesStart(stop: StopLevel): MinutesStart {
  if (stop === "B1" || stop === "B2") return stop;
  return stop === "A2" ? "A2" : "zero";
}
