/**
 * The piles of words: which words a pile holds, in which order, and how many. A number of words to
 * sort is the length of the pile that it opens, so a page and its cards say the same.
 */
import { useQuery } from "@tanstack/react-query";
import { type StarterWord, starterBand, starterKey, starterLevelOfRank } from "@app/anki";
import { type StopLevel, isMeaningKey, splitMeaningKey } from "@app/core";
import { useNativeMode } from "@app/ui";
import { useServices } from "../../services/context.js";
import { loadStarterWords } from "../../services/starterWords.js";
import type { AppServices } from "../../services/types.js";
import { levelOf, rankOf } from "./levels.js";
import type { WordsView } from "./wordsList.js";
import { ALL_WORDS, loadStarterIndex } from "./WordsRoom.js";

/**
 * `level:3` is one band of 500 words with its new and learning ones; `stop:A2` is the whole level
 * and only its words without a state.
 */
export type Pile = "reading" | "learning" | "new" | `level:${number}` | `stop:${StopLevel}`;

/** One card of a pile. */
export interface StackCard {
  key: string;
  article?: string | undefined;
  gloss?: string | undefined;
  /** A meaning met while reading: the sentence it was met in. */
  sentence?: string | undefined;
  sentenceHighlight?: [number, number] | undefined;
}

const PILE = /^(reading|learning|new|level:([1-9]|10)|stop:(A1|A2|B1|B2))$/;

/** The pile of an address (`/words/sort?pile=`), or undefined for none or one that is not known. */
export const parsePile = (raw: string | undefined): Pile | undefined =>
  raw && PILE.test(raw) ? (raw as Pile) : undefined;

/** The set of cards for a view of the list: its level, else its words. */
export function pileOfView({ state, level }: { state?: string; level?: string }): Pile | undefined {
  if (level && /^\d+$/.test(level)) return `level:${Number(level)}`;
  if (state === "decide") return "reading";
  return state === "learning" || state === "new" ? state : undefined;
}

interface Page {
  from: number;
  size: number;
}

const LIVE_STATES = new Set(["unknown", "seen", "learning"]);

const cardOf = ({ key, article, gloss }: StackCard): StackCard => ({ key, article, gloss });

/** Words met while reading: a meaning comes with the sentence it was met in. */
const metCardOf = (w: StackCard): StackCard => ({
  ...cardOf(w),
  ...(w.sentence && isMeaningKey(w.key)
    ? {
        sentence: w.sentence,
        ...(w.sentenceHighlight ? { sentenceHighlight: w.sentenceHighlight } : {}),
      }
    : {}),
});

/**
 * The cards of a page of a pile: words met while reading as they come, the learning ones by name,
 * the others most common first (words outside the starter list after them).
 */
export async function loadPile(
  services: AppServices,
  pile: Pile,
  { from, size }: Page,
): Promise<StackCard[]> {
  const to = from + size;
  if (pile === "reading")
    return (await services.wordsToDecide({ limit: to })).slice(from, to).map(metCardOf);
  if (pile === "learning")
    return (await services.words({ state: "learning", limit: size, offset: from })).map(cardOf);
  if (pile.startsWith("stop:"))
    return (await stopCards(services, pile.slice("stop:".length) as StopLevel)).slice(from, to);
  const index = await loadStarterIndex();
  if (pile === "new") {
    const rank = (k: string) => index.rank.get(k) ?? Number.MAX_SAFE_INTEGER;
    const [seen, fresh] = await Promise.all([
      services.words({ state: "seen", limit: ALL_WORDS }),
      services.words({ state: "unknown", limit: ALL_WORDS }),
    ]);
    return [...seen, ...fresh]
      .sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key))
      .slice(from, to)
      .map(cardOf);
  }
  const level = Number(pile.slice("level:".length));
  const keys = [...index.rank.keys()].filter((k) => levelOf(index, k) === level);
  return (await services.words({ keys, limit: ALL_WORDS }))
    .filter((w) => LIVE_STATES.has(w.state))
    .sort((a, b) => rankOf(index, a)! - rankOf(index, b)!)
    .slice(from, to)
    .map(cardOf);
}

/** The starter words of a level without a state, also those that the app has no card of. */
async function stopCards(services: AppServices, stop: StopLevel): Promise<StackCard[]> {
  const level = new Map<string, StarterWord>();
  for (const w of [...(await loadStarterWords())].sort((a, b) => a.rank - b.rank)) {
    const key = starterKey(w);
    if (starterBand(starterLevelOfRank(w.rank)) === stop && !level.has(key)) level.set(key, w);
  }
  const [rows, kept] = await Promise.all([
    services.words({ keys: [...level.keys()], withMeanings: true, limit: ALL_WORDS }),
    services.keptForLearning(),
  ]);
  const own = new Map(rows.map((w) => [w.key, w]));
  // A word kept for learning has no state before its first answer, but it was sorted.
  const sorted = new Set(kept);
  /** The words with a state: their own, that of a meaning, or that of the word they are now. */
  const placed = new Set(
    rows
      .filter((w) => w.state !== "unknown" || sorted.has(w.key))
      .flatMap((w) => [splitMeaningKey(w.key).lemma, ...(w.asked ?? [])]),
  );
  return [...level]
    .filter(([key]) => !placed.has(key))
    .map(([key, w]) =>
      cardOf({
        key,
        article: own.get(key)?.article ?? w.article,
        gloss: own.get(key)?.gloss ?? w.gloss,
      }),
    );
}

/**
 * The pile that "Sort new words" opens and counts: the starter words of the learner's stop level
 * that have no state yet, the most common first. null with words in Anki.
 */
export async function toSort(services: AppServices): Promise<{ pile: Pile; count: number } | null> {
  const goal = await services.wordsGoal();
  if (!goal) return null;
  const pile: Pile = `stop:${goal.stop}`;
  return { pile, count: (await loadPile(services, pile, { from: 0, size: ALL_WORDS })).length };
}

/** `toSort` for a page: undefined until it is read. */
export function useToSort(): { pile: Pile; count: number } | null | undefined {
  const services = useServices();
  return useQuery({ queryKey: ["words", "to-sort"], queryFn: () => toSort(services) }).data;
}

export type WordCounts = Record<WordsView, number>;

/** How many words each view holds: undefined until they are counted. */
export function useWordCounts(): WordCounts | undefined {
  const services = useServices();
  const native = useNativeMode();
  return useQuery({
    queryKey: ["words", "desk-counts", native],
    queryFn: async (): Promise<WordCounts> => {
      const [all, decide, due] = await Promise.all([
        services.words({ limit: ALL_WORDS }),
        services.wordsToDecide({ limit: ALL_WORDS, countOnly: true }),
        native ? services.dueWords({ limit: ALL_WORDS }) : Promise.resolve([]),
      ]);
      const by = (s: string) => all.filter((w) => w.state === s).length;
      return {
        decide: decide.length,
        due: due.length,
        new: by("unknown") + by("seen"),
        learning: by("learning"),
        known: by("known"),
        ignored: by("ignored"),
        all: all.length,
      };
    },
    staleTime: 15_000,
  }).data;
}
