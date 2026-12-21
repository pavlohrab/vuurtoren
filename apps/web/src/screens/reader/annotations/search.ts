import type { OutlineEntry } from "@app/core";

/** Chars of context each side of a hit, before cutting at a word edge. */
const CONTEXT = 40;
const MARK = /\p{M}/gu;
const SPACE = /\s/;
const LONE_SURROGATE = /\p{Cs}/u;

/**
 * Text folded for search: NFD, no combining marks, lower case, `ĳ` to `ij`. `map[k]` is the
 * UTF-16 offset in `s` of folded char `k`; one extra entry at the end holds `s.length`.
 */
export function fold(s: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let at = 0;
  for (const c of s) {
    const code = c.charCodeAt(0);
    if (code < 0x80) {
      // ASCII: only A-Z changes.
      text += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : c;
      map.push(at++);
      continue;
    }
    const out = c
      .normalize("NFD")
      .replace(MARK, "")
      .toLowerCase()
      .replace(MARK, "")
      .replace(/ĳ/g, "ij");
    // An unchanged emoji keeps one offset per UTF-16 unit; anything else maps to its start.
    for (let i = 0; i < out.length; i++) map.push(out === c ? at + i : at);
    text += out;
    at += c.length;
  }
  map.push(s.length);
  return { text, map };
}

export type Folder = (content: string) => ReturnType<typeof fold>;

/**
 * `fold`, kept for the last content folded: each keystroke searches the same text. The fold goes
 * with the folder (the reader's search keeps one), so nothing stays once the reader is left.
 */
export function folder(): Folder {
  let last: { content: string; folded: ReturnType<typeof fold> } | null = null;
  return (content) => {
    if (last?.content !== content) last = { content, folded: fold(content) };
    return last.folded;
  };
}

export interface SearchHit {
  start: number;
  end: number;
  before: string;
  match: string;
  after: string;
}

export interface SearchGroup {
  heading: OutlineEntry | null;
  hits: SearchHit[];
}

/** The context before `start`, from about CONTEXT chars back, starting at a word. */
function before(content: string, start: number): string {
  let from = Math.max(0, start - CONTEXT);
  if (from > 0 && !SPACE.test(content[from - 1]!)) {
    let i = from;
    while (i < start && !SPACE.test(content[i]!)) i++;
    if (i < start) from = i;
  }
  return content.slice(from, start).trimStart();
}

/** The context after `end`, to about CONTEXT chars on, ending at a word. */
function after(content: string, end: number): string {
  let to = Math.min(content.length, end + CONTEXT);
  if (to < content.length && !SPACE.test(content[to]!)) {
    let i = to;
    while (i > end && !SPACE.test(content[i - 1]!)) i--;
    if (i > end) to = i;
  }
  return content.slice(end, to).trimEnd();
}

/**
 * Each match of `query` in `content`, in order, as UTF-16 offsets: plain substring search of the
 * folded text. Queries under 2 chars find nothing.
 */
function* matches(
  content: string,
  query: string,
  foldOf: Folder,
): Generator<{ start: number; end: number }> {
  if (LONE_SURROGATE.test(query)) return;
  const q = fold(query).text;
  if (q.trim().length < 2) return;
  const { text, map } = foldOf(content);
  for (let k = text.indexOf(q); k !== -1; k = text.indexOf(q, k + q.length)) {
    // A query that ends inside a char folded to two (ĳ) takes the whole char.
    let e = k + q.length;
    while (e < text.length && map[e] === map[e - 1]) e++;
    yield { start: map[k]!, end: map[e]! };
  }
}

/** Every match of `query` in `content`, with no limit. */
export function matchSpans(
  content: string,
  query: string,
  foldOf: Folder = fold,
): { start: number; end: number }[] {
  return [...matches(content, query, foldOf)];
}

/**
 * Plain substring search of the folded text, grouped by the heading each hit falls under.
 * Offsets are UTF-16 code units in `content`. Queries under 2 chars find nothing.
 */
export function searchText(
  content: string,
  outline: readonly OutlineEntry[],
  query: string,
  limit = 200,
  foldOf: Folder = fold,
): SearchGroup[] {
  const headings = [...outline].sort((a, b) => a.char - b.char);
  const groups: SearchGroup[] = [];
  let found = 0;
  let h = -1;
  for (const { start, end } of matches(content, query, foldOf)) {
    if (found >= limit) break;
    while (h + 1 < headings.length && headings[h + 1]!.char <= start) h++;
    const heading = h < 0 ? null : headings[h]!;
    let group = groups.at(-1);
    if (!group || group.heading !== heading) {
      group = { heading, hits: [] };
      groups.push(group);
    }
    group.hits.push({
      start,
      end,
      before: before(content, start),
      match: content.slice(start, end),
      after: after(content, end),
    });
    found++;
  }
  return groups;
}
