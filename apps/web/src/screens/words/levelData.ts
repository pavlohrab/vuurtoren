/** What Words counts by starter level: known and learning words, and the rarer words. */
import { useQuery } from "@tanstack/react-query";
import { RARER_GROUPS, rarerGroupOf } from "@app/anki";
import { type WordRungRow, splitMeaningKey } from "@app/core";
import { useServices } from "../../services/context.js";
import { loadStarterWords } from "../../services/starterWords.js";
import type { AppServices } from "../../services/types.js";
import { rungsQuery } from "../wordcard/useCredited.js";
import {
  type FieldWord,
  type LevelProgress,
  type StarterIndex,
  byCredit,
  levelProgress,
  rankOf,
  starterIndex,
  wordField,
} from "./levels.js";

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
  /** The starter list as it is, and the learner's words of it with the state they count by. */
  starter: StarterIndex;
  words: ReturnType<typeof byCredit>;
}

/** What the levels are counted from, beside the rungs. */
async function readLevels(services: AppServices) {
  const idx = await loadStarterIndex();
  const keys = [...idx.rank.keys()];
  const [words, sources] = await Promise.all([
    services.words({ keys, withMeanings: true, limit: ALL_WORDS }),
    services.wordSources().catch(() => null),
  ]);
  return { idx, words: ownNames(words), fromAnki: sources?.fromAnki };
}

/**
 * A word with a row of its own, also for a meaning only, keeps its name: the row that another of
 * its meanings went into does not ask for it.
 */
function ownNames(words: Awaited<ReturnType<AppServices["words"]>>) {
  const lemma = (key: string) => splitMeaningKey(key).lemma;
  const own = new Set(words.map((w) => lemma(w.key)));
  return words.map((w) =>
    w.asked ? { ...w, asked: w.asked.filter((name) => !own.has(lemma(name))) } : w,
  );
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
    const words = byCredit(read.words, rungs);
    l = {
      levels: levelProgress(read.idx, words, new Set(read.fromAnki)),
      known: new Set(rungs.flatMap((r) => (r.credit >= 1 ? [splitMeaningKey(r.key).lemma] : []))),
      credited: new Set(rungs.flatMap((r) => (r.credit >= 1 ? [r.key] : []))),
      index: withMerged(read.idx, read.words),
      starter: read.idx,
      words,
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
    /** Reads both again. What they say then, or undefined when one can't be read. */
    refetch: async () => {
      const [r, g] = await Promise.all([read.refetch(), rungs.refetch()]);
      return r.data && g.data ? select(levelsFrom(r.data, g.data)) : undefined;
    },
  };
}

const levelsOf = (l: Levels) => l.levels;
const knownOf = (l: Levels) => l.known;
const creditedOf = (l: Levels) => l.credited;
const indexOf = (l: Levels) => l.index;

/** Known and learning words per starter level (shared by Words, Sort new words and the first start). */
export const useLevelProgress = (enabled = true) => useLevels(levelsOf, enabled);

/** The index that puts each row in the level that counts it: undefined until it is read. */
export const useRowIndex = () => useLevels(indexOf).data;

/** The words that the levels count as known: undefined until they are read. */
export const useKnownWords = () => useLevels(knownOf).data;

/** Made once for all who ask, as the counts are: the same levels give the same list. */
const fields = new WeakMap<Levels, FieldWord[]>();
function fieldOf(l: Levels): FieldWord[] {
  const field = fields.get(l) ?? wordField(l);
  fields.set(l, field);
  return field;
}

/** The words of the starter list with their states, from the read that the levels are counted from. */
export const useWordField = (enabled = true) => useLevels(fieldOf, enabled);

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
