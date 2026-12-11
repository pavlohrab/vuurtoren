import { describe, expect, it } from "vitest";
import { recallAt, review } from "./schedule.js";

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
