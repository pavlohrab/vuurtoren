import { describe, expect, it } from "vitest";
import { pageNeedsHelp } from "./pageNeedsHelp.js";

describe("pageNeedsHelp", () => {
  it("is true only when the page has more new words than the learner's setting", () => {
    expect(pageNeedsHelp(7, 4, 3, 150)).toBe(true);
    expect(pageNeedsHelp(4, 4, 3, 150)).toBe(false);
    expect(pageNeedsHelp(2, 4, 3, 150)).toBe(false);
  });

  it("on Auto it compares with the learner's own staircase budget", () => {
    expect(pageNeedsHelp(4, "auto", 3, 150)).toBe(true);
    expect(pageNeedsHelp(4, "auto", 5, 150)).toBe(false);
    expect(pageNeedsHelp(6, "auto", 5, 150)).toBe(true);
  });

  it("scales the budget to the page length like the planner", () => {
    expect(pageNeedsHelp(3, 4, 3, 75)).toBe(true);
    expect(pageNeedsHelp(2, 4, 3, 75)).toBe(false);
    expect(pageNeedsHelp(2, 1, 3, 30)).toBe(true);
    expect(pageNeedsHelp(1, 1, 3, 30)).toBe(false);
  });
});
