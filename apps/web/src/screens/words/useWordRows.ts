/** The rows of the list: read whole, narrowed to the view, and in the order they are shown. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { type WordState, isMeaningKey } from "@app/core";
import { useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "../../services/context.js";
import {
  type LevelProgress,
  type StarterIndex,
  groupByLevel,
  inLevel,
  parseLevel,
} from "./levels.js";
import type { WordCounts } from "./wordPiles.js";
import {
  ALL_WORDS,
  loadStarterIndex,
  useCredited,
  useKnownWords,
  useLevelProgress,
  useRowIndex,
} from "./levelData.js";
import {
  type WordRow,
  type WordsSearch,
  type WordsView,
  VIEWS,
  bestFirst,
  groupMeanings,
  inView,
  loadRows,
  parseSource,
  parseView,
  searchRows,
} from "./wordsList.js";

/**
 * The state that the counts of levels go by: known is known by its rung. A word counts once, so
 * one known meaning makes its word known.
 */
function byRung(
  rows: readonly WordRow[],
  credited: ReadonlySet<string> | undefined,
  words: ReadonlySet<string> | undefined,
): WordRow[] {
  return rows.map((r) => {
    if (!credited || !words || r.state === "ignored") return r;
    const state: WordState = (isMeaningKey(r.key) ? credited : words).has(r.key)
      ? "known"
      : r.state === "known"
        ? "learning"
        : r.state;
    if (state === r.state) return r;
    return { ...r, state, comesBack: r.state === "learning" };
  });
}

/** The rows, and a row for each known word that has none of its own: the levels count it. */
function withKnown(rows: WordRow[], words: ReadonlySet<string>): WordRow[] {
  const listed = new Set(rows.map((r) => r.key));
  const added = [...words]
    .filter((key) => !listed.has(key))
    .map((key): WordRow => ({ key, lemma: key, state: "known", pKnown: null, decks: [] }));
  return added.length ? groupMeanings([...rows, ...added]) : rows;
}

const EMPTY: WordRow[] = [];
/** A long lesson is shorter: after it the list is still there. */
const KEPT_MS = 60 * 60_000;

export interface WordRows {
  view: WordsView;
  /** What is shown, as one string: another one is another list. */
  asked: string;
  rows: WordRow[];
  /** With the heads of the levels between the rows. */
  grouped: boolean;
  index: StarterIndex | undefined;
  progress: LevelProgress[] | undefined;
  /** When each started card comes back, by word. */
  next: Record<string, number> | undefined;
  /** A level or a source narrows the view. */
  narrowed: boolean;
  pending: boolean;
  /** Part of the data is being read again, so the rest may not fit it. */
  reading: boolean;
  /** The rows are still those of the list before. */
  stale: boolean;
  /** Nothing can be shown. */
  error: unknown;
  /** The last read failed, and what was read before it is shown. */
  old: boolean;
  retry(): void;
}

export function useWordRows(params: WordsSearch): WordRows {
  const services = useServices();
  const native = useNativeMode();
  const known = useNativeModeKnown();
  const view = parseView(params.state);
  const q = params.q;
  // Due and Met while reading are lists of their own. The other views are parts of one list, so
  // going from one to the other reads nothing.
  const own = view === "due" || (view === "decide" && !params.source) ? view : "all";
  // Read without the search: a letter typed reads nothing.
  const read = useQuery({
    queryKey: ["words", "rows", "page", params.source ?? null, own],
    queryFn: () => loadRows(services, parseSource(params.source), { view: own, limit: ALL_WORDS }),
    placeholderData: keepPreviousData,
    gcTime: KEPT_MS,
  });
  const listed = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
  const merged = useRowIndex();
  const index = merged ?? listed;
  const starter = useQuery({
    queryKey: ["starter-levels"],
    queryFn: () => services.starterLevels(),
    gcTime: KEPT_MS,
    enabled: native,
  });
  const next = useQuery({
    queryKey: ["words", "next-reviews"],
    queryFn: () => services.nextReviews(),
    enabled: native,
    staleTime: 30_000,
    gcTime: KEPT_MS,
  }).data;
  const credited = useCredited();
  const knownWords = useKnownWords();
  const progress = useLevelProgress().data;

  const level = parseLevel(params.level, index);
  const wanted =
    params.group === undefined
      ? native && (starter.data?.held.length ?? 0) > 0
      : params.group === "level";
  // Due has an order of its own, the earliest first.
  const grouped = wanted && view !== "due" && !!index;
  const rows = useMemo(() => {
    if (!read.data) return EMPTY;
    const every = own === "all" && !params.source && (view === "all" || view === "known");
    const all = every && knownWords ? withKnown(read.data, knownWords) : read.data;
    let out = byRung(all, credited.data, knownWords).filter(
      (r) => inView(view, r) || (own === view && view !== "all"),
    );
    if (index && level !== null) out = inLevel(out, index, level);
    if (q) out = searchRows(out, q);
    // Under the heads of levels the best matches stand first in each level.
    if (index && grouped)
      out = groupByLevel(out, index).flatMap((g) => (q ? bestFirst(g.rows, q) : g.rows));
    return out;
  }, [read.data, credited.data, knownWords, view, own, params.source, q, index, level, grouped]);

  return {
    view,
    asked: JSON.stringify([view, params.source, params.level, params.group, q]),
    rows,
    grouped,
    index,
    progress,
    next,
    narrowed: level !== null || !!params.source,
    // Where the words are says whether they are shown by level.
    pending:
      !known ||
      read.isPending ||
      credited.isPending ||
      (native && starter.isPending) ||
      ((wanted || !!params.level) && !index),
    reading: read.isFetching || credited.isFetching,
    stale: read.isPlaceholderData,
    // Without the rungs the states of the words are not known.
    error: read.isError && !read.data ? read.error : credited.data ? null : credited.error,
    old: read.isError || credited.isError,
    retry: () => {
      if (read.isError) void read.refetch();
      if (credited.isError) void credited.refetch();
    },
  };
}

/** The views whose words are part of the list All. */
type ListCounts = Omit<WordCounts, "decide" | "due">;

/** How many words are known, learning and so on, counted from the rows that Words lists. */
export const useListCounts = (on = true): ListCounts | undefined => useListCountsRead(on).counts;

/** `useListCounts`, and whether they are missing because the words can't be read. */
export function useListCountsRead(on = true): { counts: ListCounts | undefined; failed: boolean } {
  const services = useServices();
  const list = useQuery({
    // The list's own read of All, so the two say one number.
    queryKey: ["words", "rows", "page", null, "all"],
    queryFn: () => loadRows(services, null, { view: "all", limit: ALL_WORDS }),
    gcTime: KEPT_MS,
    enabled: on,
  });
  const levels = useCredited();
  const all = list.data;
  const credited = levels.data;
  const words = useKnownWords();
  const counts = useMemo(() => {
    if (!all || !credited || !words) return undefined;
    const rows = byRung(withKnown(all, words), credited, words);
    const counts = {} as ListCounts;
    for (const { id } of VIEWS)
      if (id !== "decide" && id !== "due") counts[id] = rows.filter((r) => inView(id, r)).length;
    return counts;
  }, [all, credited, words]);
  return { counts, failed: !counts && (list.isError || levels.isError) };
}

/** How many words each view of Words holds. */
export function useViewCounts(on: boolean): WordCounts | undefined {
  const services = useServices();
  const native = useNativeMode();
  const list = useListCounts(on);
  const own = useQuery({
    queryKey: ["words", "own-counts", native],
    queryFn: async () => {
      const [decide, due] = await Promise.all([
        services.wordsToDecide({ limit: ALL_WORDS, countOnly: true }),
        native ? services.dueWords({ limit: ALL_WORDS }) : [],
      ]);
      return { decide: decide.length, due: due.length };
    },
    placeholderData: keepPreviousData,
    enabled: on,
  }).data;
  return useMemo(() => (list && own ? { ...own, ...list } : undefined), [list, own]);
}
