/** Learning has one tone on Words, and only Known is green: read from the stylesheets. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("the learn tone on Words", () => {
  it("frames every Learning chip of the page, also the card's", () => {
    expect(css("src/screens/words/wordList.css")).toMatch(
      /:root:has\(\.wp\) \.k-chip\.k-state--learning \{[^}]*border-color: var\(--learn\);/,
    );
  });

  it("fills the learning part of a level's bar", () => {
    expect(css("src/screens/words/wordLevels.css")).toMatch(
      /\.lv-learning \{\s*background: var\(--learn\);/,
    );
  });
});
