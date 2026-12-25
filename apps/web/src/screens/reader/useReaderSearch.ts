import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { OutlineEntry, SegmentPlan } from "@app/core";
import type { ReadingView } from "../../services/types.js";
import type { useReadingSession } from "../readingSession.js";
import { wordScreens } from "./annotations/bookPlace.js";
import { wordSpan } from "./annotations/HighlightLayer.js";
import { useTextSearch } from "./annotations/SearchBox.js";
import { wordEl } from "./annotations/wordIndex.js";
import { phoneWide } from "./useBars.js";
import type { useReaderContents } from "./useReaderContents.js";

/** No search spans: one array, so the layer is not drawn again for an empty one. */
const NO_SPANS: readonly { first: number; last: number }[] = [];

/** The search in the text: its matches, their marks and pages, and the jump to one. */
export function useReaderSearch({
  data,
  outline,
  blanks,
  flowPlans,
  session: { credits, revealed },
  book,
  bookAt,
  contents: { bookLayout, bookLayoutKey, jumpFromContents },
  contentsOpen,
  pageRef,
}: {
  data: ReadingView | null | undefined;
  outline: readonly OutlineEntry[];
  /** The text has blanks now. */
  blanks: boolean;
  flowPlans: readonly SegmentPlan[];
  /** The blanks answered and the ones shown. */
  session: Pick<ReturnType<typeof useReadingSession>, "credits" | "revealed">;
  book: boolean;
  bookAt: { screen: number; screens: number };
  contents: Pick<
    ReturnType<typeof useReaderContents>,
    "bookLayout" | "bookLayoutKey" | "jumpFromContents"
  >;
  contentsOpen: boolean;
  pageRef: RefObject<HTMLDivElement | null>;
}) {
  const tokens = data?.tokens;
  // Search in this text, on top of Contents. A result's jump goes to the screen that holds the
  // match's first word, as a highlight's does, and marks the match there until the next tap.
  const [searchQuery, setSearchQuery] = useState("");
  /**
   * The text searched. In Cloze an open blank's word is hidden in it (underscores, as long as the
   * word), so the search neither finds it nor shows it in a snippet.
   */
  const searchContent = useMemo(() => {
    const content = data?.text.content ?? "";
    if (!blanks || !data) return content;
    const open = flowPlans
      .flatMap((p) => p.clozes)
      .filter((i) => !credits.has(i) && !revealed.has(i))
      .map((i) => data.tokens[i]!)
      .sort((a, b) => a.start - b.start);
    let out = "";
    let at = 0;
    for (const t of open) {
      out += content.slice(at, t.start) + "_".repeat(t.end - t.start);
      at = t.end;
    }
    return out + content.slice(at);
  }, [data, blanks, flowPlans, credits, revealed]);
  const { search, flush: flushSearch } = useTextSearch(searchContent, outline, searchQuery);
  /** The result jumped to last (its start), marked in the list. */
  const [searchAt, setSearchAt] = useState<number | null>(null);
  /** Its words, marked in the text until the next tap. Never saved. */
  const [searchMark, setSearchMark] = useState<{ first: number; last: number } | null>(null);
  /** Every match's words, while the search is on. */
  const searchSpans = useMemo(() => {
    if (!search || !tokens) return [];
    const out: { first: number; last: number }[] = [];
    for (const hit of search.all) {
      const span = wordSpan(tokens, hit.start, hit.end);
      if (span) out.push(span);
    }
    return out;
  }, [search, tokens]);
  /** On a computer the tints go while Contents is closed; the phone's stay after its sheet. */
  const tinting = contentsOpen || phoneWide();
  /** Tinted: every match's words but the one marked. Never saved. */
  const searchTint = useMemo(
    () =>
      !tinting
        ? NO_SPANS
        : searchMark
          ? searchSpans.filter((f) => f.first !== searchMark.first || f.last !== searchMark.last)
          : searchSpans,
    [searchSpans, searchMark, tinting],
  );
  /** Where a hit's jump goes: its first word's start (the start of a match inside a word). */
  const hitChar = useCallback(
    (hit: { start: number; end: number }) => {
      const span = tokens ? wordSpan(tokens, hit.start, hit.end) : null;
      return span ? tokens![span.first]!.start : hit.start;
    },
    [tokens],
  );
  /** A hit's first word on the live text, from the words' index. */
  const hitWord = useCallback(
    (root: HTMLElement, hit: { start: number; end: number }) => {
      const span = tokens ? wordSpan(tokens, hit.start, hit.end) : null;
      return span ? wordEl(root, span.first) : null;
    },
    [tokens],
  );
  const jumpToHit = (hit: { start: number; end: number }) => {
    setSearchAt(hit.start);
    setSearchMark(tokens ? wordSpan(tokens, hit.start, hit.end) : null);
    jumpFromContents(hitChar(hit), { word: true });
  };
  useEffect(() => {
    const page = pageRef.current;
    if (!searchMark || !page) return;
    const off = () => setSearchMark(null);
    page.addEventListener("pointerdown", off, true);
    page.addEventListener("click", off, true);
    return () => {
      page.removeEventListener("pointerdown", off, true);
      page.removeEventListener("click", off, true);
    };
  }, [searchMark, pageRef]);
  /** Book: the page (from 1) of each result, by its start, while Contents shows them. */
  const pagedHits = useMemo(
    () => (book && contentsOpen && search ? search.groups.flatMap((g) => g.hits) : []),
    [book, contentsOpen, search],
  );
  const [hitPages, setHitPages] = useState<ReadonlyMap<number, number>>(new Map());
  useLayoutEffect(() => {
    const stage =
      pagedHits.length > 0 ? pageRef.current?.querySelector<HTMLElement>(".book") : null;
    // Each hit's first word, from the words' index (the one the highlight layer keeps on the
    // live text): no sweep over every word of the text.
    const root = stage?.querySelector<HTMLElement>(":scope > .book-inner .book-flow .reader-turn");
    const words = root ? pagedHits.map((h) => hitWord(root, h)) : [];
    const screens = stage ? wordScreens(stage, words, bookAt.screens) : [];
    const pages = new Map(
      screens.flatMap((screen, k) =>
        screen === null ? [] : [[pagedHits[k]!.start, screen + 1] as const],
      ),
    );
    setHitPages((was) =>
      was.size === pages.size && [...pages].every(([c, p]) => was.get(c) === p) ? was : pages,
    );
    // The layout (bookLayout, bookLayoutKey) moves the words: measured again.
  }, [pagedHits, hitWord, bookAt.screens, bookLayout, bookLayoutKey, pageRef]);
  return {
    searchQuery,
    setSearchQuery,
    search,
    flushSearch,
    searchAt,
    setSearchAt,
    searchMark,
    setSearchMark,
    searchTint,
    jumpToHit,
    hitPages,
  };
}
