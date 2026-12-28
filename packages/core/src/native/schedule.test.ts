import { describe, expect, it } from "vitest";
import {
  DEFAULT_FSRS_PARAMS,
  answerCard,
  cardNotBefore,
  knownSchedule,
  retryDue,
} from "./schedule.js";
import { nextStudyDayStart } from "./text.js";
import { DEFAULT_DECK_OPTIONS } from "./types.js";

const MIN = 60_000;
const NOW = Date.UTC(2026, 5, 1, 12);
const tomorrow = nextStudyDayStart(NOW);
const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };

describe("cardNotBefore", () => {
  it("moves a due time of today to the next study day start and leaves a later one", () => {
    const days = answerCard(undefined, 4, NOW, ctx);
    const today = { ...days, due: NOW + MIN };
    expect(cardNotBefore(today, tomorrow)).toEqual({ ...today, due: tomorrow });
    expect(cardNotBefore(days, tomorrow)).toBe(days);
  });

  it("leaves a card in its steps, which comes back within the day", () => {
    const step = answerCard(undefined, 1, NOW, ctx);
    expect(cardNotBefore(step, tomorrow)).toBe(step);
    const missed = answerCard(answerCard(undefined, 4, NOW - 8 * 86_400_000, ctx), 1, NOW, ctx);
    expect(cardNotBefore(missed, tomorrow)).toBe(missed);
  });

  it("changes nothing for an answer that holds no day", () => {
    const today = { ...answerCard(undefined, 4, NOW, ctx), due: NOW + MIN };
    expect(cardNotBefore(today, undefined)).toBe(today);
  });
});

describe("retryDue", () => {
  it("is the end of the learning or relearning step, which a review card has not", () => {
    const fresh = cardNotBefore(answerCard(undefined, 1, NOW, ctx), tomorrow);
    expect(retryDue(fresh, DEFAULT_DECK_OPTIONS)).toBe(NOW + MIN);
    const mature = answerCard(undefined, 4, NOW - 30 * 86_400_000, ctx);
    expect(retryDue(mature, DEFAULT_DECK_OPTIONS)).toBeUndefined();
    const lapsed = cardNotBefore(answerCard(mature, 1, NOW, ctx), tomorrow);
    expect(retryDue(lapsed, DEFAULT_DECK_OPTIONS)).toBe(NOW + 10 * MIN);
  });
});

describe("knownSchedule (I know it)", () => {
  const day = 86_400_000;
  const mark = () => 0.5;
  const card = (inDays: number, stability: number) => ({
    ...answerCard(undefined, 4, NOW - 30 * day, ctx),
    due: NOW + inDays * day,
    stability,
    difficulty: 7,
  });

  it("keeps the date and the memory of a word due in a year", () => {
    expect(knownSchedule(card(365, 400), NOW, mark)).toMatchObject({
      due: NOW + 365 * day,
      stability: 400,
      difficulty: 7,
      scheduledDays: 365,
      lastReview: NOW,
      state: 2,
    });
  });

  it("moves a word due in three days to 21 to 35 days", () => {
    for (const [random, days] of [
      [0, 21],
      [0.999, 35],
    ] as const)
      expect(knownSchedule(card(3, 4), NOW, () => random)).toMatchObject({
        due: NOW + days * day,
        stability: days,
        scheduledDays: days,
      });
  });

  it("gives a new word 21 to 35 days", () => {
    expect(knownSchedule(undefined, NOW, mark)).toMatchObject({
      due: NOW + 28 * day,
      stability: 28,
      scheduledDays: 28,
      reps: 1,
    });
  });
});
