import { describe, expect, it } from "vitest";
import { coverLine, shelfLine, storyHue } from "./coverLine.js";

describe("coverLine", () => {
  it("says the level and the new words, or what there is of them", () => {
    expect(coverLine("A2", 12)).toBe("about A2 · 12 new words");
    expect(coverLine("A2", 0)).toBe("about A2");
    expect(coverLine(null, 1)).toBe("1 new word");
    expect(coverLine(undefined, null)).toBeNull();
  });
  it("a shelf's line is one fact", () => {
    const t = { waiting: false, finished: false, newWords: 2, started: true, minutes: 3 };
    expect(shelfLine(t)).toBe("2 new words");
    expect(shelfLine({ ...t, newWords: 0 })).toBe("3 minutes left");
    expect(shelfLine({ ...t, newWords: null, started: false, minutes: 1 })).toBe("1 minute");
    expect(shelfLine({ ...t, finished: true })).toBe("Finished");
    expect(shelfLine({ ...t, finished: true, waiting: true })).toBe("Waiting for your computer");
  });
  it("gives a story the same colour every time", () => {
    expect(storyHue("de-koe-op-de-toren")).toBe(storyHue("de-koe-op-de-toren"));
    expect(storyHue("x")).toMatch(/^var\(--pair-hue-[1-8]\)$/);
  });
});
