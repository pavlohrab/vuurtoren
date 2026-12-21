/** The Markdown file of a text's highlights and notes, and its file name. */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { describe, expect, it } from "vitest";
import { notesMarkdown, safeName } from "./exportNotes.js";

// «Kop een» (level 2) and «Kop twee» (level 3); the words are where `content` has them.
const CONTENT =
  "Begin hier.\n\nKop een\n\nDe kat slaapt.\n\n" + "Kop twee\n\nDe hond rent. De vogel zingt.";
const OUTLINE: OutlineEntry[] = [
  { level: 2, text: "Kop een", char: CONTENT.indexOf("Kop een") },
  { level: 3, text: "Kop twee", char: CONTENT.indexOf("Kop twee") },
];

let n = 0;
function hl(
  quote: string,
  opts: { note?: string; start?: number; content?: string } = {},
): Annotation {
  const start = opts.start ?? (opts.content ?? CONTENT).indexOf(quote);
  return {
    annId: `h${n++}`,
    textId: "t",
    kind: "highlight",
    start,
    end: start + quote.length,
    segment: 0,
    quote,
    color: "yellow",
    ...(opts.note ? { note: opts.note } : {}),
    createdAt: n,
  };
}

describe("notesMarkdown", () => {
  it("puts each highlight as a quote under its heading, in text order, a note after its quote", () => {
    const md = notesMarkdown(
      "Een weekend",
      OUTLINE,
      [hl("De vogel zingt"), hl("kat", { note: "Een dier." }), hl("De hond")],
      CONTENT,
    );
    expect(md).toBe(
      [
        "# Een weekend",
        "",
        "Highlights and notes from Vuurtoren.",
        "",
        "## Kop een",
        "",
        "> kat",
        "",
        "Een dier.",
        "",
        "### Kop twee",
        "",
        "> De hond",
        "",
        "> De vogel zingt",
        "",
      ].join("\n"),
    );
  });

  it("highlights before the first heading come right after the title", () => {
    const md = notesMarkdown("T", OUTLINE, [hl("De hond"), hl("Begin")], CONTENT);
    expect(md).toBe(
      "# T\n\nHighlights and notes from Vuurtoren.\n\n> Begin\n\n### Kop twee\n\n> De hond\n",
    );
  });

  it("a quote over more than one line gets > on each line", () => {
    const content = "Een.\nTwee.\n\nDrie.";
    const md = notesMarkdown("T", [], [hl(content, { content })], content);
    expect(md).toBe(
      "# T\n\nHighlights and notes from Vuurtoren.\n\n> Een.\n> Twee.\n>\n> Drie.\n",
    );
  });

  it("keeps Markdown characters in a quote as typed", () => {
    const content = "Zie *dit* en # dat_ [hier](x).";
    const md = notesMarkdown("T", [], [hl(content, { content })], content);
    expect(md).toContain(`\n> ${content}\n`);
  });

  it("highlights the text no longer holds go last, under «not found in the text»", () => {
    const md = notesMarkdown(
      "T",
      OUTLINE,
      [hl("De muis piept", { start: 3, note: "Weg." }), hl("kat")],
      CONTENT,
    );
    expect(md).toBe(
      [
        "# T",
        "",
        "Highlights and notes from Vuurtoren.",
        "",
        "## Kop een",
        "",
        "> kat",
        "",
        "## not found in the text",
        "",
        "> De muis piept",
        "",
        "Weg.",
        "",
      ].join("\n"),
    );
  });

  it("leaves bookmarks out", () => {
    const bookmark: Annotation = { ...hl("De hond"), kind: "bookmark" };
    delete bookmark.color;
    const md = notesMarkdown("T", OUTLINE, [bookmark, hl("kat")], CONTENT);
    expect(md).not.toContain("De hond");
    expect(md).toContain("> kat");
  });
});

describe("safeName", () => {
  it("takes out the characters a file name cannot hold", () => {
    expect(safeName("Zeeland: dag 1/2")).toBe("Zeeland- dag 1-2");
    expect(`${safeName('a\\b*c?d"e<f>g|h')} - notes.md`).toBe("a-b-c-d-e-f-g-h - notes.md");
  });

  it("an empty or dots-only title still gives a name", () => {
    expect(safeName("  ")).toBe("Text");
    expect(safeName("...")).toBe("Text");
  });
});
