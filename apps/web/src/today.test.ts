import { describe, expect, it } from "vitest";
import { todayLine } from "./today.js";

describe("the Today line", () => {
  it("says cards and exercises in one line", () => {
    expect(todayLine(6, 2)).toBe("Today · 6 cards and 2 exercises");
    expect(todayLine(1, 0)).toBe("Today · 1 card");
    expect(todayLine(null, 3)).toBe("Today · 3 exercises");
    expect(todayLine(0, 0)).toBe("Today · nothing due");
  });
});
