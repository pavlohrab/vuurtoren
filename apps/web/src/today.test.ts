import { describe, expect, it } from "vitest";
import { limitNote, todayLine } from "./today.js";

describe("the Today line", () => {
  it("says cards and exercises in one line, and what the daily limit keeps for tomorrow", () => {
    expect(todayLine(6, 2)).toBe("Today · 6 cards and 2 exercises");
    expect(todayLine(1, 0)).toBe("Today · 1 card");
    expect(todayLine(null, 3)).toBe("Today · 3 exercises");
    expect(todayLine(0, 0)).toBe("Today · nothing due");
    expect(limitNote(4)).toBe("4 reviews wait for tomorrow (today’s limit)");
    expect(limitNote(1)).toBe("1 review waits for tomorrow (today’s limit)");
    expect(limitNote(0)).toBeNull();
  });
});
