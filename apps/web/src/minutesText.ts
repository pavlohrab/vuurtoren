/**
 * The line under Minutes a day, at most: how long the next goals take. The texts are
 * kept word for word.
 */
import type { Minutes, StopLevel } from "@app/core";

/** Where an estimate starts from: no Dutch yet, or the level the learner has. */
export type MinutesStart = "zero" | "A2" | "B1" | "B2";

type Months = readonly [goals: StopLevel, from: number, to: number];

/**
 * Months from the start of the level to its goals, at 5 study days a week with the whole day done,
 * for the middle half of made-up learners (28 December 2026, the day of 0.5.4). A step that is not
 * here has no estimate: fewer than three in four get there within 4 years.
 */
const MONTHS: Record<MinutesStart, Partial<Record<Minutes, readonly Months[]>>> = {
  zero: {
    10: [["A1", 11, 32]],
    15: [
      ["A1", 6, 18],
      ["A2", 16, 42],
    ],
    20: [
      ["A1", 4, 12],
      ["A2", 12, 29],
    ],
    30: [
      ["A1", 3, 8],
      ["A2", 7, 17],
    ],
    45: [
      ["A1", 1, 5],
      ["A2", 4, 11],
    ],
  },
  A2: {
    15: [["A2", 16, 33]],
    20: [["A2", 11, 23]],
    30: [
      ["A2", 7, 15],
      ["B1", 15, 32],
    ],
    45: [
      ["A2", 4, 9],
      ["B1", 9, 21],
    ],
  },
  B1: {
    30: [["B1", 16, 36]],
    45: [["B1", 10, 22]],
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
