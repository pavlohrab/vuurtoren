/**
 * Headings of a text: the outline stored on it, the Markdown headings of a paste and the guess
 * for a text that has no outline. Offsets are UTF-16 code units (String.slice), like Token.start.
 */

export interface OutlineEntry {
  level: 1 | 2 | 3;
  text: string;
  /** Offset of the heading's paragraph in the content. */
  char: number;
}

/** The Reader's paragraph break (packages/ui Reader.tsx). */
const BREAK = /\n[ \t]*\n\s*/g;
const SENTENCE_END = ".!?…";
/** `_TERMINAL + ",;"` in server/nlp cleanup.py. */
const NO_HEADING_END = ".!?…:\"')]»,;";

/** Python's len(): code points, not UTF-16 units. */
const length = (s: string): number => [...s].length;
const lastChar = (s: string): string => [...s].at(-1) ?? "";

/** `_QUOTES` in server/nlp cleanup.py: typographic quotes to ASCII. */
const QUOTES: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201a": "'",
  "\u201b": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u201e": '"',
  "\u201f": '"',
  "\u00ab": '"',
  "\u00bb": '"',
};

/** What Python's rule sees after `normalize_text`: NFC, no soft hyphens or invisibles, ASCII quotes. */
function normalize(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\u00ad|\u200b|\u200c|\u200d|\u2060|\ufeff/g, "")
    .replace(/[\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f\u00ab\u00bb]/g, (q) => QUOTES[q]!)
    .trim();
}

/**
 * Port of `_is_heading` (server/nlp cleanup.py): short, no sentence end, at the start or after
 * a sentence. `longest` is the length of the longest line around it. Lengths count code points.
 * Both lines are normalized first, as Python only sees text after `normalize_text`.
 */
export function isHeadingLine(rawLine: string, rawPrev: string | null, longest: number): boolean {
  const line = normalize(rawLine);
  const prev = rawPrev === null ? null : normalize(rawPrev);
  if (!line) return false;
  return (
    (!prev || SENTENCE_END.includes(lastChar(prev))) &&
    longest >= 40 &&
    length(line) <= Math.min(80, 0.6 * longest) &&
    !NO_HEADING_END.includes(lastChar(line)) &&
    /^\p{Uppercase}/u.test(line)
  );
}

/** The Reader's paragraphs: start at the first non-space character, text trimmed, empty dropped. */
function paragraphs(content: string): { start: number; text: string }[] {
  const out: { start: number; text: string }[] = [];
  const add = (from: number, to: number) => {
    const chunk = content.slice(from, to);
    const lead = chunk.search(/\S/);
    if (lead >= 0) out.push({ start: from + lead, text: chunk.trim() });
  };
  let from = 0;
  for (const m of content.matchAll(BREAK)) {
    add(from, m.index);
    from = m.index + m[0].length;
  }
  add(from, content.length);
  return out;
}

/** Offsets where the Reader's paragraphs start. */
export function paragraphStarts(content: string): number[] {
  return paragraphs(content).map((p) => p.start);
}

/** Level 2 for a paragraph that reads as a heading of the paragraph after it. */
export function guessOutline(content: string): OutlineEntry[] {
  const p = paragraphs(content);
  const out: OutlineEntry[] = [];
  for (let k = 0; k + 1 < p.length; k++) {
    const cur = p[k]!;
    const next = p[k + 1]!;
    if (isHeadingLine(cur.text, p[k - 1]?.text ?? null, length(normalize(next.text)))) {
      out.push({ level: 2, text: cur.text, char: cur.start });
    }
  }
  return out;
}

const MARKDOWN_HEADING = /^(#{1,3})\s+(.+)$/;

/**
 * A pasted text and its outline: each `#`, `##` or `###` line becomes a paragraph of its own
 * without the marks, the rest is guessed. Markdown wins where both give one paragraph.
 */
export function pasteOutline(raw: string): { content: string; outline: OutlineEntry[] } {
  const parts: { text: string; level?: 1 | 2 | 3 }[] = [];
  let lines: string[] = [];
  const flush = () => {
    const text = lines
      .join("\n")
      .replace(/^(?:[ \t]*\n)+/, "")
      .replace(/(?:\n[ \t]*)+$/, "");
    if (text.trim()) parts.push({ text });
    lines = [];
  };
  for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const m = MARKDOWN_HEADING.exec(line);
    const text = m?.[2]?.trim();
    if (m && text) {
      flush();
      parts.push({ text, level: m[1]!.length as 1 | 2 | 3 });
    } else lines.push(line);
  }
  flush();

  let content = "";
  const marked: OutlineEntry[] = [];
  for (const part of parts) {
    if (content) content += "\n\n";
    if (part.level) marked.push({ level: part.level, text: part.text, char: content.length });
    content += part.text;
  }
  const taken = new Set(marked.map((o) => o.char));
  const outline = [...marked, ...guessOutline(content).filter((o) => !taken.has(o.char))];
  return { content, outline: outline.sort((a, b) => a.char - b.char) };
}

/**
 * The entries that still head a paragraph of `content`: at a paragraph start and the paragraph
 * begins with the trimmed text. Sorted, one per char, levels clamped to 1..3.
 */
export function cleanOutline(content: string, outline: readonly OutlineEntry[]): OutlineEntry[] {
  const starts = new Set(paragraphStarts(content));
  const out = new Map<number, OutlineEntry>();
  for (const o of outline) {
    const text = o.text.trim();
    if (!text || out.has(o.char) || !starts.has(o.char) || !content.startsWith(text, o.char))
      continue;
    const level = Math.min(3, Math.max(1, Math.trunc(o.level) || 1)) as 1 | 2 | 3;
    out.set(o.char, { level, text, char: o.char });
  }
  return [...out.values()].sort((a, b) => a.char - b.char);
}

const GUESSED_KINDS = new Set(["paste", "url", "pdf", "image"]);

/**
 * Whether a stored text gets the guess on open: imported texts without a stored outline that
 * are not a story or news. The guess is never written as an event.
 */
export function shouldGuessOutline(t: {
  outline?: readonly OutlineEntry[] | undefined;
  sourceKind: string;
  sourceRef?: string | null | undefined;
}): boolean {
  if (t.outline !== undefined || !GUESSED_KINDS.has(t.sourceKind)) return false;
  const ref = t.sourceRef ?? "";
  return !ref.startsWith("story:") && !ref.startsWith("news:");
}

/** Heading level by paragraph offset, for the Reader. */
export function headingMap(outline: readonly OutlineEntry[]): Map<number, 1 | 2 | 3> {
  return new Map(outline.map((o) => [o.char, o.level]));
}
