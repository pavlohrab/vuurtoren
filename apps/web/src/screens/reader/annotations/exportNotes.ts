/**
 * Export: a text's highlights and notes as a Markdown file, under the headings of the text, in
 * the Highlights tab's order. Bookmarks are not exported.
 */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { highlightGroups, LOST_GROUP } from "./highlightGroups.js";

/**
 * A line as plain text in Markdown: `<` and `&` get a backslash (no HTML), an indent is kept with
 * no-break spaces (no code block), and a mark at the start that would make a heading, a quote, a
 * list item, a rule, a heading underline or a fence gets a backslash.
 */
const plainLine = (line: string) =>
  line
    .replace(/[<&]/g, "\\$&")
    .replace(/^[ \t]+/, (indent) => "\u00a0".repeat(indent.length))
    .replace(/^(\s*)([-=*_])(?=(?:\s*\2)*\s*$)/, "$1\\$2")
    .replace(
      /^(\s*)(`{3,}|~{3,})/,
      (_, pre: string, fence: string) => `${pre}${fence.replace(/./g, "\\$&")}`,
    )
    .replace(/^(\s*)([#>])/, "$1\\$2")
    .replace(/^(\s*)([-*+])(?=\s|$)/, "$1\\$2")
    .replace(/^(\s*)(\d+)([.)])(?=\s|$)/, "$1$2\\$3");

/** A quote as typed, each line plain, with ">" at its start. */
const quoted = (text: string) =>
  text
    .split("\n")
    .map((line) => (line ? `> ${plainLine(line)}` : ">"))
    .join("\n");

/**
 * A note as typed, each line plain. A line followed by another ends in a backslash (a line break
 * in Markdown), so the note keeps its lines; an empty line still starts a new paragraph.
 */
const plain = (text: string) => {
  // A line of spaces is an empty line.
  const lines = text.split("\n").map((line) => (line.trim() ? plainLine(line) : ""));
  const blank = (line: string | undefined) => !line;
  return lines
    .map((line, i) => (blank(line) || blank(lines[i + 1]) ? line : `${line}\\`))
    .join("\n");
};

/** A title or heading as plain text on one line, like a quote's lines. */
const headingLine = (text: string) => plainLine(text.replace(/\s+/g, " ").trim());

/** `# title`, then each heading (`##` or `###`) with its highlights as quotes and their notes. */
export function notesMarkdown(
  title: string,
  outline: readonly OutlineEntry[],
  highlights: Annotation[],
  content: string,
): string {
  const { placed, lost } = highlightGroups(outline, highlights, content);
  const blocks = [`# ${headingLine(title)}`, "These are your highlights and notes from Vuurtoren."];
  const rows = (list: { a: Annotation }[]) => {
    for (const { a } of list) {
      blocks.push(quoted(a.quote));
      if (a.note) blocks.push(plain(a.note));
    }
  };
  for (const { heading, rows: list } of placed) {
    if (heading) blocks.push(`${heading.level === 3 ? "###" : "##"} ${headingLine(heading.text)}`);
    rows(list);
  }
  if (lost.length > 0) {
    blocks.push(`## ${LOST_GROUP}`);
    rows(lost);
  }
  return `${blocks.join("\n\n")}\n`;
}

/** A title as a file name: no characters a computer or phone refuses in one. */
export function safeName(title: string): string {
  const name = title
    // eslint-disable-next-line no-control-regex -- control characters are what is taken out
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  // At most 120 characters and 180 bytes in UTF-8 (with " - notes.md" under 200: a file name
  // holds 255 bytes), cut between characters, never inside one.
  const bytes = new TextEncoder();
  let cut = "";
  for (const ch of Array.from(name).slice(0, 120)) {
    if (bytes.encode(cut + ch).length > 180) break;
    cut += ch;
  }
  return cut.trim().replace(/[. ]+$/, "") || "Text";
}
