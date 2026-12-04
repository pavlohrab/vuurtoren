import { describe, expect, it } from "vitest";
import { pageNeedsHelp } from "./pageNeedsHelp.js";

describe("pageNeedsHelp", () => {
  it("is true only when the page has more new words than the learner's setting", () => {
    expect(pageNeedsHelp(7, 4)).toBe(true);
    expect(pageNeedsHelp(4, 4)).toBe(false);
    expect(pageNeedsHelp(2, 4)).toBe(false);
  });

  it("on Auto it compares with the default budget", () => {
    expect(pageNeedsHelp(4, "auto")).toBe(true);
    expect(pageNeedsHelp(3, "auto")).toBe(false);
  });
});
