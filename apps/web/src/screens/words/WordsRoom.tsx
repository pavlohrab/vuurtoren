/**
 * The Words room: everything about vocabulary. Its home (WordsHome) shows what is due today;
 * its sub-pages (the lists, Practice, Progress) share one strip on top with the way back and
 * where the learner stands (the current starter level). Shared level helpers live here.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { RARER_GROUPS, rarerGroupOf, starterBand } from "@app/anki";
import { type WordRungRow, splitMeaningKey } from "@app/core";
import { Skeleton } from "@app/ui";
import { useServices } from "../../services/context.js";
import { loadStarterWords } from "../../services/starterWords.js";
import type { AppServices } from "../../services/types.js";
import { rungsQuery } from "../wordcard/useCredited.js";
import {
  type LevelProgress,
  type StarterIndex,
  byCredit,
  currentLevel,
  levelProgress,
  progressText,
  rankOf,
  starterIndex,
} from "./levels.js";
import "./wordsRoom.css";
import { UpLink } from "../../shell/UpLink.js";

/** With a level filter or grouping, every word is read and then narrowed. */
export const ALL_WORDS = 100_000;

let starterIndexCache: Promise<StarterIndex> | null = null;
/** The starter list's ranks by key (loaded on first use). */
export function loadStarterIndex(): Promise<StarterIndex> {
  starterIndexCache ??= loadStarterWords().then(starterIndex);
  return starterIndexCache;
}

export interface Levels {
  levels: LevelProgress[];
  /** Every word that counts as known, also outside the starter list. */
  known: ReadonlySet<string>;
  /** The same by key: a word and each of its meanings for itself. */
  credited: ReadonlySet<string>;
  /** The starter index, with a merged word under the name it has now too. */
  index: StarterIndex;
}

/** What the levels are counted from, beside the rungs. */
async function readLevels(services: AppServices) {
  const idx = await loadStarterIndex();
  const keys = [...idx.rank.keys()];
  const [words, sources] = await Promise.all([
    services.words({ keys, withMeanings: true, limit: ALL_WORDS }),
    services.wordSources().catch(() => null),
  ]);
  return { idx, words, fromAnki: sources?.fromAnki };
}
type LevelsRead = Awaited<ReturnType<typeof readLevels>>;

/** The counts put a merged word at the best rank of its names, so the rows must too. */
function withMerged(idx: StarterIndex, words: LevelsRead["words"]): StarterIndex {
  const rank = new Map(idx.rank);
  for (const w of words) {
    const at = w.asked ? rankOf(idx, w) : undefined;
    if (at !== undefined) rank.set(splitMeaningKey(w.key).lemma, at);
  }
  return { ...idx, rank };
}

/** Counted once for all who ask: the same read and rungs give the same object. */
const counted = new WeakMap<LevelsRead, WeakMap<WordRungRow[], Levels>>();
function levelsFrom(read: LevelsRead, rungs: WordRungRow[]): Levels {
  const of = counted.get(read) ?? new WeakMap<WordRungRow[], Levels>();
  counted.set(read, of);
  let l = of.get(rungs);
  if (!l) {
    l = {
      levels: levelProgress(read.idx, byCredit(read.words, rungs), new Set(read.fromAnki)),
      known: new Set(rungs.flatMap((r) => (r.credit >= 1 ? [splitMeaningKey(r.key).lemma] : []))),
      credited: new Set(rungs.flatMap((r) => (r.credit >= 1 ? [r.key] : []))),
      index: withMerged(read.idx, read.words),
    };
    of.set(rungs, l);
  }
  return l;
}

/**
 * Known and learning words per starter level. A word is known from the rung it counts at, so
 * Words, Today and Progress say one number.
 */
export async function loadLevels(services: AppServices): Promise<Levels> {
  const [read, rungs] = await Promise.all([readLevels(services), services.wordRungs()]);
  return levelsFrom(read, rungs);
}

function useLevels<T>(select: (l: Levels) => T, enabled = true) {
  const services = useServices();
  const read = useQuery({
    queryKey: ["words", "level-progress"],
    queryFn: () => readLevels(services),
    enabled,
    staleTime: 60_000,
    // The list of words waits for it, so it is kept as long as the list is.
    gcTime: 60 * 60_000,
    retry: false,
  });
  const rungs = useQuery({ ...rungsQuery(services), enabled, staleTime: 60_000, retry: false });
  return {
    data: read.data && rungs.data ? select(levelsFrom(read.data, rungs.data)) : undefined,
    isPending: read.isPending || rungs.isPending,
    isFetching: read.isFetching || rungs.isFetching,
    isError: read.isError || rungs.isError,
    error: read.error ?? rungs.error,
    refetch: () => Promise.all([read.refetch(), rungs.refetch()]),
  };
}

const levelsOf = (l: Levels) => l.levels;
const knownOf = (l: Levels) => l.known;
const creditedOf = (l: Levels) => l.credited;
const indexOf = (l: Levels) => l.index;

/** Known and learning words per starter level (shared by Words, the room strip and Read). */
export const useLevelProgress = (enabled = true) => useLevels(levelsOf, enabled);

/** The index that puts each row in the level that counts it: undefined until it is read. */
export const useRowIndex = () => useLevels(indexOf).data;

/** The words that the levels count as known: undefined until they are read. */
export const useKnownWords = () => useLevels(knownOf).data;

/** The words and meanings that count as known, for the states of the list. */
export const useCredited = () => useLevels(creditedOf);

/**
 * Rarer words (beyond the starter list, converted from Anki): how many in each group of how
 * common they are. Empty without any.
 */
export function useRarerWords() {
  const services = useServices();
  return useQuery({
    queryKey: ["words", "rarer"],
    queryFn: async () => {
      const { rarer } = await services.wordSources();
      const count = new Map<string, number>();
      for (const w of rarer)
        count.set(rarerGroupOf(w.zipf), (count.get(rarerGroupOf(w.zipf)) ?? 0) + 1);
      return RARER_GROUPS.map((g) => ({ label: g.label, count: count.get(g.label) ?? 0 })).filter(
        (g) => g.count > 0,
      );
    },
    staleTime: 60_000,
    retry: false,
  });
}

/** "Level 2 · 312 of 500 known": the level the learner is working on, or null while loading. */
export function useCurrentLevel(): LevelProgress | null {
  const q = useLevelProgress();
  return q.data ? currentLevel(q.data) : null;
}

/**
 * The strip on top of the Words sub-pages (the lists, Practice, Progress): the way back to the
 * Words home, and where the learner stands.
 */
export function WordsRoom({
  origin,
}: {
  origin?: "today" | "practice" | "more" | undefined;
} = {}) {
  const level = useCurrentLevel();
  const router = useRouter();
  return (
    <div className="words-room">
      {origin === "more" && router.history.length > 1 ? (
        // More is a sheet, not a page: back returns to the page it was opened over.
        <button type="button" className="words-room-back" onClick={() => router.history.back()}>
          <ChevronLeft size={16} aria-hidden /> Back
        </button>
      ) : origin === "today" ? (
        <UpLink to="/" className="words-room-back">
          <ChevronLeft size={16} aria-hidden /> Today
        </UpLink>
      ) : origin ? (
        <UpLink to="/practice" className="words-room-back">
          <ChevronLeft size={16} aria-hidden /> Practice
        </UpLink>
      ) : (
        <UpLink to="/words" className="words-room-back">
          <ChevronLeft size={16} aria-hidden /> Words
        </UpLink>
      )}
      <p className="words-room-summary" aria-label="Where you are">
        {level ? (
          <Link to="/words/all" search={{ group: "level" }} className="words-room-level">
            {starterBand(level.level)}
            {/* The learning part too: a word is "known" only three weeks on, like in Anki, so
                early on "0 of 500 known" alone looked like nothing was happening. */}
            <span className="words-room-quiet"> · {progressText(level)}</span>
          </Link>
        ) : (
          <Skeleton style={{ height: 16, width: 140 }} />
        )}
      </p>
    </div>
  );
}
