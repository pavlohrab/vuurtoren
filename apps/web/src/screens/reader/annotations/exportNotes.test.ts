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
        "These are your highlights and notes from Vuurtoren.",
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
      "# T\n\nThese are your highlights and notes from Vuurtoren.\n\n> Begin\n\n### Kop twee\n\n> De hond\n",
    );
  });

  it("a quote over more than one line gets > on each line", () => {
    const content = "Een.\nTwee.\n\nDrie.";
    const md = notesMarkdown("T", [], [hl(content, { content })], content);
    expect(md).toBe(
      "# T\n\nThese are your highlights and notes from Vuurtoren.\n\n> Een.\n> Twee.\n>\n> Drie.\n",
    );
  });

  it("keeps Markdown characters in a quote as typed", () => {
    const content = "Zie *dit* en # dat_ [hier](x).";
    const md = notesMarkdown("T", [], [hl(content, { content })], content);
    expect(md).toContain(`\n> ${content}\n`);
  });

  it("highlights the text no longer holds go last, under «These words are no longer in the text.»", () => {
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
        "These are your highlights and notes from Vuurtoren.",
        "",
        "## Kop een",
        "",
        "> kat",
        "",
        "## These words are no longer in the text.",
        "",
        "> De muis piept",
        "",
        "Weg.",
        "",
      ].join("\n"),
    );
  });

  it("a note line that Markdown would read as a heading, quote or list stays plain text", () => {
    const note = "# kop\n> citaat\n- punt\n* ster\n12. lijst\n-geen lijst\n2024 was goed.";
    const md = notesMarkdown("T", [], [hl("kat", { note })], CONTENT);
    expect(md).toContain(
      "\n> kat\n\n\\# kop\\\n\\> citaat\\\n\\- punt\\\n\\* ster\\\n12\\. lijst\\\n-geen lijst\\\n2024 was goed.\n",
    );
  });

  it("a line break inside a note stays a line break; an empty line still starts a new paragraph", () => {
    const note = "Eerste regel\nTweede regel\n\nNieuwe alinea\nslot";
    const md = notesMarkdown("T", [], [hl("kat", { note })], CONTENT);
    expect(md).toContain("\n> kat\n\nEerste regel\\\nTweede regel\n\nNieuwe alinea\\\nslot\n");
  });

  it("a line that Markdown would read as a rule, a heading underline, a code block or a fence stays plain text", () => {
    const lines = ["De trein", "---", "===", "***", "___", "```js", "~~~", "    code", "\tcode"];
    const md = notesMarkdown("T", [], [hl("kat", { note: lines.join("\n") })], CONTENT);
    const nb = "\u00a0";
    expect(md).toContain(
      [
        "De trein",
        "\\---",
        "\\===",
        "\\***",
        "\\___",
        "\\`\\`\\`js",
        "\\~\\~\\~",
        `${nb.repeat(4)}code`,
        `${nb}code`,
      ].join("\\\n"),
    );
  });

  it("a quote's lines are kept plain the same way", () => {
    const content = "Kop\n---\n# een\n    twee";
    const md = notesMarkdown("T", [], [hl(content, { content })], content);
    expect(md).toContain("\n> Kop\n> \\---\n> \\# een\n> \u00a0\u00a0\u00a0\u00a0twee\n");
  });

  it("HTML in a note or a quote shows as text", () => {
    const content = "Een <b>vet</b> woord & meer.";
    const md = notesMarkdown(
      "T",
      [],
      [hl(content, { content, note: "<i>schuin</i> &amp;" })],
      content,
    );
    expect(md).toContain("\n> Een \\<b>vet\\</b> woord \\& meer.\n\n\\<i>schuin\\</i> \\&amp;\n");
  });

  it("HTML in the title or a heading shows as text, and each stays on one line", () => {
    const content = "Begin.\n\nKop <b>een</b> & meer\n\nDe kat slaapt.";
    const outline: OutlineEntry[] = [
      { level: 2, text: "Kop <b>een</b> & meer", char: content.indexOf("Kop") },
    ];
    const md = notesMarkdown(
      "<img src=x onerror=alert(1)>\nTwee",
      outline,
      [hl("kat", { content })],
      content,
    );
    expect(md.startsWith("# \\<img src=x onerror=alert(1)> Twee\n\n")).toBe(true);
    expect(md).toContain("\n## Kop \\<b>een\\</b> \\& meer\n");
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

  it("a long title is cut by characters, never in half of one, and the file name stays under 200 bytes", () => {
    const utf8 = (x: string) => new TextEncoder().encode(x).length;
    // An emoji is two UTF-16 units: the cut keeps it whole or leaves it out.
    const emoji = safeName(`${"a".repeat(119)}😀b`);
    expect(emoji).toBe(`${"a".repeat(119)}😀`);
    expect(emoji).not.toMatch(/[\ud800-\udfff](?![\udc00-\udfff])/u);
    // 120 CJK characters are 360 bytes in UTF-8.
    const cjk = safeName("日".repeat(120));
    expect(cjk).toMatch(/^日+$/);
    expect(utf8(`${cjk} - notes.md`)).toBeLessThan(200);
    const emojis = safeName("😀".repeat(100));
    expect(emojis).toMatch(/^(😀)+$/u);
    expect(utf8(`${emojis} - notes.md`)).toBeLessThan(200);
  });

  it("an empty or dots-only title still gives a name", () => {
    expect(safeName("  ")).toBe("Text");
    expect(safeName("...")).toBe("Text");
  });
});
