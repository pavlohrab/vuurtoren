import { describe, expect, it } from "vitest";
import { DEFAULT_FSRS_PARAMS } from "../native/schedule.js";
import { nextStudyDayStart } from "../native/text.js";
import { notBefore, recallAt, review } from "./schedule.js";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

describe("practice recall (FSRS-6)", () => {
  it("is 1 at the answer and falls with time, to 0.9 at the stability", () => {
    const s = review(undefined, "huis", "recall", "good", NOW);
    expect(recallAt(s, NOW)).toBe(1);
    expect(recallAt(s, NOW - DAY)).toBe(1);
    expect(recallAt(s, NOW + s.stability * DAY)).toBeCloseTo(0.9, 6);
    expect(recallAt(s, NOW + 30 * DAY)).toBeLessThan(recallAt(s, NOW + DAY));
  });
});

describe("practice schedule with a skill's own parameters", () => {
  const tuned = [...DEFAULT_FSRS_PARAMS];
  tuned[2] = 9; // a Good first answer is remembered for 9 days
  tuned[20] = 0.4;

  it("is the default schedule when no parameters are given", () => {
    const a = review(undefined, "huis", "recall", "good", NOW);
    const b = review(undefined, "huis", "recall", "good", NOW, DEFAULT_FSRS_PARAMS);
    expect(b).toEqual(a);
  });

  it("uses the given parameters for the next step and for recall", () => {
    const s = review(undefined, "huis", "recall", "good", NOW, tuned);
    expect(s.stability).toBeCloseTo(9, 6);
    expect(review(undefined, "huis", "recall", "good", NOW).stability).not.toBeCloseTo(9, 1);
    const later = NOW + 30 * DAY;
    expect(recallAt(s, later, tuned)).not.toBeCloseTo(recallAt(s, later), 3);
    expect(recallAt(s, NOW + 9 * DAY, tuned)).toBeCloseTo(0.9, 6);
  });
});

describe("earliest tomorrow", () => {
  it("a miss is due no earlier than the next day start", () => {
    const s = review(undefined, "kat", "recall", "again", NOW);
    const tomorrow = nextStudyDayStart(NOW);
    expect(notBefore(s, tomorrow)).toEqual({ ...s, due: tomorrow });
  });
  it("a later due date stays", () => {
    const s = review(undefined, "kat", "recall", "good", NOW);
    expect(notBefore(s, NOW)).toEqual(s);
  });
});
