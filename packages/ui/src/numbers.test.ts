import { describe, expect, it } from "vitest";
import { countText, formatNumber } from "./numbers.js";

describe("countText", () => {
  it("picks one or other with the number formatted", () => {
    expect(countText(1, "lesson", "lessons")).toBe("1 lesson");
    expect(countText(0, "lesson", "lessons")).toBe("0 lessons");
    expect(countText(1234, "word", "words")).toBe("1,234 words");
    expect(countText(1, "{n} card is due", "{n} cards are due")).toBe("1 card is due");
    expect(countText(23, "{n} card is due", "{n} cards are due")).toBe("23 cards are due");
    expect(formatNumber(12000)).toBe("12,000");
    expect(countText(-1, "card", "cards")).toBe("-1 card");
    expect(countText(1234, "{n} word", "{n} of {n} words")).toBe("1,234 of 1,234 words");
  });
});
