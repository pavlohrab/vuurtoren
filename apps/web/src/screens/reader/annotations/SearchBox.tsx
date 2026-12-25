/**
 * Search in this text: the field on top of Contents and the results that take the tabs' place
 * while it holds two characters or more. Results are grouped under their headings, each a snippet
 * of its paragraph with the match marked, and its page in Book. A tap jumps to the match.
 */
import type { OutlineEntry } from "@app/core";
import { Search, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useDebounced } from "../../../useDebounced.js";
import {
  fold,
  type Folder,
  folder,
  matchSpans,
  type SearchGroup,
  type SearchHit,
  searchText,
} from "./search.js";

/** The most results listed. */
const LIMIT = 200;
/** How long the typing has to stop before the text is searched, in ms. */
const WAIT_MS = 150;

export interface TextSearch {
  /** The words searched, as typed (trimmed). */
  query: string;
  /** The text searched. */
  content: string;
  groups: SearchGroup[];
  total: number;
  /** There are more than LIMIT results; the first LIMIT are in `groups`. */
  more: boolean;
  /** Every match, past LIMIT too: the text marks them all. */
  all: { start: number; end: number }[];
}

/** Two characters or more once folded, as `searchText` asks. */
const enough = (q: string) => fold(q).text.trim().length >= 2;

/** The search for `q` (enough characters), its list cut to LIMIT results. */
function run(
  content: string,
  outline: readonly OutlineEntry[],
  q: string,
  foldOf: Folder,
): TextSearch {
  const groups = searchText(content, outline, q, LIMIT + 1, foldOf);
  let total = groups.reduce((n, g) => n + g.hits.length, 0);
  const more = total > LIMIT;
  if (more) {
    const last = groups.at(-1)!;
    last.hits.pop();
    if (last.hits.length === 0) groups.pop();
    total = LIMIT;
  }
  return { query: q, content, groups, total, more, all: matchSpans(content, q, foldOf) };
}

/**
 * The search for `query`, once the typing has stopped for `wait` ms. Null under two characters,
 * at once, so the tabs come back as soon as the field is cleared. `flush` searches what is typed
 * now, without the wait (Enter), shows it, and returns it.
 */
export function useTextSearch(
  content: string,
  outline: readonly OutlineEntry[],
  query: string,
  wait = WAIT_MS,
): { search: TextSearch | null; flush: () => TextSearch | null } {
  const typed = query.trim();
  /** The folded text, kept while the search is in use and let go with it. */
  const [foldOf] = useState(folder);
  const settled = useDebounced(typed, wait);
  /** What a flush searched, and where: shown at once while it is still what is typed. */
  const [flushed, setFlushed] = useState<{
    outline: readonly OutlineEntry[];
    r: TextSearch;
  } | null>(null);
  const held =
    flushed &&
    flushed.r.query === typed &&
    flushed.r.content === content &&
    flushed.outline === outline
      ? flushed.r
      : null;
  const q = wait === 0 || held ? typed : settled;
  // A flush's results are shown as they are, not searched again.
  const found = useMemo(
    () => (!enough(q) ? null : held?.query === q ? held : run(content, outline, q, foldOf)),
    [content, outline, q, held, foldOf],
  );
  const flush = () => {
    if (!enough(typed)) return null;
    if (q === typed && found) return found;
    const r = run(content, outline, typed, foldOf);
    setFlushed({ outline, r });
    return r;
  };
  return { search: enough(typed) ? found : null, flush };
}

export function SearchField({
  value,
  onChange,
  onEnter,
}: {
  value: string;
  onChange(value: string): void;
  /** Enter: go to the first result. */
  onEnter?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label className="contents-search">
      <Search className="contents-search-icon" size={18} aria-hidden />
      <input
        ref={input}
        className="k-input"
        type="search"
        value={value}
        placeholder="Search this text"
        aria-label="Search this text"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          // Escape empties a filled field first; Contents closes on the next one.
          if (e.key === "Escape" && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange("");
            return;
          }
          if (e.key !== "Enter") return;
          e.preventDefault();
          onEnter?.();
        }}
      />
      {value ? (
        <button
          type="button"
          className="contents-search-clear"
          aria-label="Clear the search"
          onClick={(e) => {
            e.preventDefault();
            onChange("");
            input.current?.focus();
          }}
        >
          <X size={16} aria-hidden />
        </button>
      ) : null}
    </label>
  );
}

const PARAGRAPH = /\n[^\S\n]*\n/;
/** A sentence's end, with any closing quote or bracket: no "…" after it. */
const ENDS = /[.!?…]["'”’»)\]]*$/u;
const SPACES = /\s+/g;

/** The paragraph has words in `s` (its part beyond the snippet): the snippet cuts it there. */
const runsOn = (s: string) => s.trim() !== "";

/**
 * The hit's snippet in its own paragraph, on one line: a cut at a paragraph break shows nothing,
 * a cut inside the paragraph shows as "…".
 */
function snippet(content: string, hit: SearchHit): { before: string; after: string } {
  let before = hit.before;
  let after = hit.after;
  const b = before.split(PARAGRAPH);
  const a = after.split(PARAGRAPH);
  let lead = false;
  let tail = false;
  if (b.length > 1) before = b.at(-1)!.trimStart();
  else {
    const from = hit.start - before.length;
    // The words before the snippet, up to the last paragraph break.
    lead =
      from > 0 &&
      runsOn(
        content
          .slice(Math.max(0, from - 200), from)
          .split(PARAGRAPH)
          .at(-1)!,
      );
  }
  if (a.length > 1) after = a[0]!.trimEnd();
  else {
    const to = hit.end + after.length;
    tail = to < content.length && runsOn(content.slice(to, to + 200).split(PARAGRAPH)[0]!);
  }
  const line = (s: string) => s.replace(SPACES, " ");
  return {
    before: (lead ? "…" : "") + line(before),
    after: line(after) + (tail && !ENDS.test(after) ? "…" : ""),
  };
}

const count = (s: TextSearch) =>
  s.more
    ? `“${s.query}” is in this text more than ${LIMIT} times. Here are the first ${LIMIT}.`
    : `“${s.query}” is in this text ${s.total} time${s.total === 1 ? "" : "s"}.`;
const none = (s: TextSearch) => `“${s.query}” is not in this text.`;

/** What the panel's one status says: the count, that nothing was found, or nothing. */
export const searchStatus = (s: TextSearch | null) =>
  !s ? "" : s.total === 0 ? none(s) : count(s);

export function SearchResults({
  search,
  lang,
  pageOf,
  current,
  onJump,
}: {
  search: TextSearch;
  /** The text's language, for its headings and snippets. */
  lang: string;
  /** Book: the page (from 1) of the hit that starts at `char`. */
  pageOf?: (char: number) => number | null;
  /** The start of the hit jumped to last. */
  current?: number | null;
  onJump(hit: { start: number; end: number }): void;
}) {
  if (search.total === 0)
    return (
      <div className="search-results">
        <p className="contents-empty">{none(search)}</p>
      </div>
    );
  return (
    <div className="search-results">
      <div className="hl-tools">
        <span className="hl-count">{count(search)}</span>
      </div>
      {search.groups.map(({ heading, hits }) => (
        <section key={`${heading?.char ?? "top"}-${hits[0]!.start}`} className="hl-section">
          {heading ? (
            <h3 className="hl-group search-group" lang={lang} dir="auto">
              {heading.text}
            </h3>
          ) : null}
          {hits.map((hit) => {
            const { before, after } = snippet(search.content, hit);
            const page = pageOf?.(hit.start) ?? null;
            return (
              <button
                key={hit.start}
                type="button"
                className="hl-item search-hit"
                {...(current === hit.start ? { "aria-current": "true" as const } : {})}
                onClick={() => onJump({ start: hit.start, end: hit.end })}
              >
                <span className="search-snippet" lang={lang} dir="auto">
                  {before}
                  <mark>{hit.match}</mark>
                  {after}
                </span>
                {page === null ? null : <span className="search-page">Page {page}</span>}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
