/** The rows of the list: read whole, narrowed to the view, and in the order they are shown. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { WordState } from "@app/core";
import { useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "../../services/context.js";
import {
  type LevelProgress,
  type StarterIndex,
  groupByLevel,
  inLevel,
  parseLevel,
} from "./levels.js";
import type { WordsSearch } from "./Words.js";
import { ALL_WORDS, loadStarterIndex, useCredited, useLevelProgress } from "./WordsRoom.js";
import {
  type WordRow,
  type WordsView,
  inView,
  loadRows,
  parseSource,
  parseView,
} from "./wordsList.js";

/** The state that the counts of levels go by (`byCredit`): known is known by its rung. */
function byRung(rows: readonly WordRow[], credited: ReadonlySet<string> | undefined): WordRow[] {
  return rows.map((r) => {
    if (!credited || r.state === "ignored") return r;
    const state: WordState = credited.has(r.key)
      ? "known"
      : r.state === "known"
        ? "learning"
        : r.state;
    return state === r.state ? r : { ...r, state };
  });
}

const EMPTY: WordRow[] = [];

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
  error: unknown;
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
  const read = useQuery({
    queryKey: ["words", "rows", "page", params.source ?? null, own, q ?? ""],
    queryFn: () =>
      loadRows(services, parseSource(params.source), { view: own, query: q, limit: ALL_WORDS }),
    placeholderData: keepPreviousData,
  });
  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  }).data;
  const starter = useQuery({
    queryKey: ["starter-levels"],
    queryFn: () => services.starterLevels(),
    enabled: native,
  });
  const next = useQuery({
    queryKey: ["words", "next-reviews"],
    queryFn: () => services.nextReviews(),
    enabled: native,
    staleTime: 30_000,
  }).data;
  const credited = useCredited();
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
    let out = byRung(read.data, credited.data).filter(
      (r) => inView(view, r) || (own === view && view !== "all"),
    );
    if (index && level !== null) out = inLevel(out, index, level);
    if (index && grouped) out = groupByLevel(out, index).flatMap((g) => g.rows);
    return out;
  }, [read.data, credited.data, view, own, index, level, grouped]);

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
    error: read.isError ? read.error : null,
    retry: () => void read.refetch(),
  };
}
