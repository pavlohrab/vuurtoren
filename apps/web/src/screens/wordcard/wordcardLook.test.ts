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

  it("a row of Forms is as high as its 44 px button", () => {
    expect(card).toMatch(
      /\.k-wc \.card-forms :is\(th, td\) \{\s*padding-top: 0;\s*padding-bottom: 0;/,
    );
  });

  it("the commas between related words are muted, and a word without a card stays ink", () => {
    expect(card).toMatch(/\.k-wc \.card-related dd \{[^}]*color: var\(--ink-muted\);/);
    expect(card).toMatch(/\.card-related \.card-word\[data-plain\] \{\s*color: var\(--ink\);/);
  });

  it("the foot's buttons have the body size", () => {
    expect(card).toMatch(/\.k-wc \.k-wc-foot \.k-btn \{\s*font-size: 15px;/);
  });

  it("a heading of the card has lines of 1.3, as in the mock", () => {
    expect(card).toMatch(/\n\.k-wc h3 \{\s*line-height: 1\.3;/);
  });

  it("a long text without spaces stays inside the card", () => {
    expect(card).toMatch(/\.k-wc \.wc-sentence \.wc-meta \{[^}]*overflow-wrap: anywhere;/);
    expect(card).toMatch(/\.k-wc \.wc-after \{[^}]*overflow-wrap: anywhere;/);
  });

  it("Related words has 8 px between a label and its words", () => {
    expect(card).toMatch(/\.k-wc \.card-related \{[^}]*column-gap: 8px;/);
  });

  it("each meaning has its number in an amber circle, as wide for 12 as for 1", () => {
    const sentence = css("src/screens/reader/styles/cardSentence.css");
    expect(sentence).toMatch(
      /\.card-senses li::before \{[^}]*width: 22px;\s*height: 22px;[^}]*border-radius: 50%;\s*color: var\(--accent\);/,
    );
    const number = /\.k-wc \.card-senses li::before \{([^}]*)\}/.exec(card)![1];
    expect(number).toMatch(/border: 1px solid color-mix\(in srgb, var\(--accent\)/);
    expect(number).not.toMatch(/border: 0|width: auto|color: var\(--ink-muted\)/);
  });

  it("a row of Structure stays on one line, and its box scrolls sideways", () => {
    const sentence = css("src/screens/reader/styles/cardSentence.css");
    for (const part of ["line", "words"])
      expect(new RegExp(`\\.sframe-${part} \\{([^}]*)\\}`).exec(sentence)![1]).not.toMatch(
        /wrap: wrap/,
      );
    expect(sentence).toMatch(/\.sframe-scroll \{[^}]*overflow: auto hidden;/);
    expect(sentence).toMatch(/\.sframe-rows \{[^}]*width: max-content;/);
  });
});
