import { describe, expect, it } from "vitest";
import { DEFAULT_FSRS_PARAMS, answerCard, cardNotBefore, retryDue } from "./schedule.js";
import { nextStudyDayStart } from "./text.js";
import { DEFAULT_DECK_OPTIONS } from "./types.js";

const MIN = 60_000;
const NOW = Date.UTC(2026, 5, 1, 12);
const tomorrow = nextStudyDayStart(NOW);
const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };

describe("cardNotBefore", () => {
  it("moves a due time of today to the next study day start and leaves a later one", () => {
    const step = answerCard(undefined, 1, NOW, ctx);
    expect(cardNotBefore(step, tomorrow)).toEqual({ ...step, due: tomorrow });
    const days = answerCard(undefined, 4, NOW, ctx);
    expect(cardNotBefore(days, tomorrow)).toBe(days);
  });

  it("changes nothing for an answer that holds no day", () => {
    const step = answerCard(undefined, 1, NOW, ctx);
    expect(cardNotBefore(step, undefined)).toBe(step);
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
