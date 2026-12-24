/// <reference types="node" />
/** Rules of the word card's look that a page without layout can only read from the stylesheets. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const card = css("src/screens/wordcard/wordcard.css");
const foot = css("../../packages/ui/src/wordCard.css");
const aa = css("src/screens/reader/styles/aa.css");

describe("the look of the word card and of Aa", () => {
  it("has no empty band over Grammar or for a word without grammar lines", () => {
    expect(card).toMatch(
      /\.wc-word > \.wc-section:first-child \{\s*margin-top: 0;\s*padding-top: 0;\s*border-top: 0;/,
    );
    expect(card).toMatch(/\.wc-section:empty \{\s*display: none;/);
  });

  it("Dutch in a grammar note is italic in the reading font", () => {
    expect(card).toMatch(
      /\.note-nl \{\s*font-family: var\(--font-reading\);\s*font-style: italic;/,
    );
  });

  it("Learning has the learn tone, and only Known is green", () => {
    expect(foot).toMatch(/\[data-state="Learning"\] \{\s*color: var\(--learn-ink\);/);
    expect(foot).toMatch(/\.k-card-word\[data-state="Known"\] \{\s*color: var\(--known-ink\);/);
    expect(foot).not.toMatch(/"Added"/);
  });

  it("A− and A+ have a frame on a computer", () => {
    expect(aa).toMatch(
      /@media \(min-width: 900px\) \{\s*\.aa-size \.aa-opt \{\s*border: 1px solid var\(--line-strong\);/,
    );
  });
});
