/**
 * Export: a text's highlights and notes as a Markdown file, under the headings of the text, in
 * the Highlights tab's order. Bookmarks are not exported.
 */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { highlightGroups, LOST_GROUP } from "./highlightGroups.js";

/** A quote as typed, with ">" at the start of each of its lines. */
const quoted = (text: string) =>
  text
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");

/**
 * A note as plain text: a line Markdown would read as a heading, quote or list item gets a
 * backslash before its mark.
 */
const plain = (text: string) =>
  text
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*)([#>])/, "$1\\$2")
        .replace(/^(\s*)([-*+])(?=\s|$)/, "$1\\$2")
        .replace(/^(\s*)(\d+)([.)])(?=\s|$)/, "$1$2\\$3"),
    )
    .join("\n");

/** `# title`, then each heading (`##` or `###`) with its highlights as quotes and their notes. */
export function notesMarkdown(
  title: string,
  outline: readonly OutlineEntry[],
  highlights: Annotation[],
  content: string,
): string {
  const { placed, lost } = highlightGroups(outline, highlights, content);
  const blocks = [`# ${title}`, "Highlights and notes from Vuurtoren."];
  const rows = (list: { a: Annotation }[]) => {
    for (const { a } of list) {
      blocks.push(quoted(a.quote));
      if (a.note) blocks.push(plain(a.note));
    }
  };
  for (const { heading, rows: list } of placed) {
    if (heading) blocks.push(`${heading.level === 3 ? "###" : "##"} ${heading.text}`);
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
