import { describe, expect, it } from "vitest";
import CASES from "../../../../server/nlp/tests/fixtures/heading-cases.json";
import {
  cleanOutline,
  guessOutline,
  headingMap,
  isHeadingLine,
  pasteOutline,
  paragraphStarts,
  shouldGuessOutline,
} from "./outline.js";

/** A sentence of 57 characters: long enough for a short line above it to be a heading. */
const LONG = "Een lange zin over de trein naar Amsterdam die laat was.";

describe("isHeadingLine", () => {
  /** The same cases server/nlp/tests/test_cleanup.py checks against `_is_heading`. */
  it.each(CASES as { line: string; prev: string | null; longest: number; heading: boolean; why: string }[])(
    "$why",
    (c) => expect(isHeadingLine(c.line, c.prev, c.longest)).toBe(c.heading),
  );

  it("is false for an empty line", () => {
    expect(isHeadingLine("", null, 40)).toBe(false);
  });

  it("treats an empty prev as none", () => {
    expect(isHeadingLine("De trein naar Amsterdam", "", 40)).toBe(true);
  });
});

describe("paragraphStarts", () => {
  it("splits like the Reader and starts at the first non-space character", () => {
    const content = `Kop\n\n\n\n ${LONG}\n \t\n${LONG}`;
    const second = content.indexOf("Een");
    const third = content.lastIndexOf("Een");
    expect(paragraphStarts(content)).toEqual([0, second, third]);
  });

  it("drops empty paragraphs", () => {
    expect(paragraphStarts("\n\n  \n\nZin.\n\n \n\n")).toEqual([6]);
  });
});

describe("pasteOutline", () => {
  it("pastes Markdown headings without their marks", () => {
    const { content, outline } = pasteOutline(
      `# Deel een\r\n\r\n${LONG}\r\n\r\n## De trein\r\nNog een lange zin over de trein naar Amsterdam die laat was.`,
    );
    expect(content).not.toMatch(/[#\r]/);
    expect(outline.map((o) => [o.level, o.text])).toEqual([
      [1, "Deel een"],
      [2, "De trein"],
    ]);
    for (const o of outline) expect(content.slice(o.char).startsWith(o.text)).toBe(true);
  });

  it("keeps ### and treats #### as text", () => {
    const { content, outline } = pasteOutline(`### Klein kopje\n${LONG}\n\n#### Geen kopje\n\n${LONG}`);
    expect(outline).toEqual([{ level: 3, text: "Klein kopje", char: 0 }]);
    expect(content).toContain("#### Geen kopje");
  });

  it("adds the guess and keeps text order", () => {
    const { content, outline } = pasteOutline(`${LONG}\n\nDe trein\n\n${LONG}\n\n# Einde\n\n${LONG}`);
    expect(outline.map((o) => [o.level, o.text])).toEqual([
      [2, "De trein"],
      [1, "Einde"],
    ]);
    for (const o of outline) expect(content.slice(o.char).startsWith(o.text)).toBe(true);
  });

  it("normalizes a lone carriage return", () => {
    expect(pasteOutline("Zin een.\r\rZin twee.").content).toBe("Zin een.\n\nZin twee.");
  });
});

describe("guessOutline", () => {
  it("guesses a short line above a paragraph", () => {
    const content = `${LONG}\n\nDe trein\n\n${LONG}`;
    expect(guessOutline(content)).toEqual([
      { level: 2, text: "De trein", char: content.indexOf("De trein") },
    ]);
  });

  it("does not guess a sentence or the last paragraph", () => {
    expect(guessOutline("Hij kwam.\n\nDag.")).toEqual([]);
    expect(guessOutline(`${LONG}\n\nDe trein`)).toEqual([]);
  });

  it("guesses nothing in a text of one paragraph", () => {
    expect(guessOutline("De trein")).toEqual([]);
    expect(guessOutline(LONG)).toEqual([]);
  });

  it("uses the Reader's paragraphs with extra blank lines and a leading space", () => {
    const content = `${LONG}\n\n\n\n De trein\n\n\n\n${LONG}`;
    expect(guessOutline(content)).toEqual([
      { level: 2, text: "De trein", char: content.indexOf("De trein") },
    ]);
  });
});

describe("cleanOutline", () => {
  const content = `Kop\n\n${LONG}\n\nDe trein\n\n${LONG}`;
  const trein = content.indexOf("De trein");

  it("keeps entries that start a paragraph", () => {
    expect(
      cleanOutline(content, [
        { level: 1, text: "Kop", char: 0 },
        { level: 2, text: "De trein", char: trein },
      ]),
    ).toEqual([
      { level: 1, text: "Kop", char: 0 },
      { level: 2, text: "De trein", char: trein },
    ]);
  });

  it("drops an entry that does not start a paragraph", () => {
    expect(
      cleanOutline(content, [
        { level: 2, text: "lange", char: content.indexOf("lange") },
        { level: 2, text: "Kop", char: content.length + 5 },
        { level: 2, text: "De boot", char: trein },
        { level: 2, text: "de trein", char: trein },
      ]),
    ).toEqual([]);
  });

  it("sorts, keeps one entry per char and clamps levels", () => {
    expect(
      cleanOutline(content, [
        { level: 7 as 3, text: "De trein", char: trein },
        { level: 0 as 1, text: " Kop ", char: 0 },
        { level: 1, text: "De trein", char: trein },
      ]),
    ).toEqual([
      { level: 1, text: "Kop", char: 0 },
      { level: 3, text: "De trein", char: trein },
    ]);
  });

  it("counts UTF-16 units", () => {
    const emoji = `😀 Kop\n\n${LONG}\n\nDe trein\n\n${LONG}`;
    const at = emoji.indexOf("De trein");
    expect(at).toBe(8 + LONG.length + 2);
    expect(
      cleanOutline(emoji, [
        { level: 1, text: "😀 Kop", char: 0 },
        { level: 2, text: "De trein", char: at },
        { level: 2, text: "De trein", char: at - 1 },
      ]),
    ).toEqual([
      { level: 1, text: "😀 Kop", char: 0 },
      { level: 2, text: "De trein", char: at },
    ]);
  });

  it("uses the Reader's paragraphs with extra blank lines and a leading space", () => {
    const spaced = `Kop\n\n\n\n ${LONG}\n\n\n\n De trein\n\n${LONG}`;
    const at = spaced.indexOf("De trein");
    expect(
      cleanOutline(spaced, [
        { level: 2, text: "De trein", char: at },
        { level: 2, text: "De trein", char: at - 1 },
      ]),
    ).toEqual([{ level: 2, text: "De trein", char: at }]);
  });
});

describe("shouldGuessOutline", () => {
  it("never guesses for stories, news, AI, Talk or a stored empty outline", () => {
    expect(shouldGuessOutline({ sourceKind: "paste", sourceRef: "story:x" })).toBe(false);
    expect(shouldGuessOutline({ sourceKind: "url", sourceRef: "news:x" })).toBe(false);
    expect(shouldGuessOutline({ sourceKind: "ai" })).toBe(false);
    expect(shouldGuessOutline({ sourceKind: "talk" })).toBe(false);
    expect(shouldGuessOutline({ sourceKind: "paste", outline: [] })).toBe(false);
    expect(shouldGuessOutline({ sourceKind: "paste" })).toBe(true);
  });

  it("guesses for url, pdf and image texts without an outline", () => {
    expect(shouldGuessOutline({ sourceKind: "url", sourceRef: "https://example.org" })).toBe(true);
    expect(shouldGuessOutline({ sourceKind: "pdf", sourceRef: "boek.pdf" })).toBe(true);
    expect(shouldGuessOutline({ sourceKind: "image", sourceRef: null })).toBe(true);
  });
});

describe("headingMap", () => {
  it("maps each char to its level", () => {
    const map = headingMap([
      { level: 1, text: "Kop", char: 0 },
      { level: 3, text: "De trein", char: 12 },
    ]);
    expect([...map]).toEqual([
      [0, 1],
      [12, 3],
    ]);
  });
});
