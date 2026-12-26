/**
 * Starter levels on the Words screen: a word's level comes from its rank in the starter list
 * (`content/starter/nl-5000.json`; ranks 1–500 are level 1), looked up by lemma key, so it works
 * whether or not the starter decks exist. Words outside the list are "Other words".
 */
import {
  type StarterWord,
  starterBand,
  starterKey,
  starterLevelName,
  starterLevelOfRank,
} from "@app/anki";
import { type WordRungRow, type WordState, splitMeaningKey } from "@app/core";

/** Ranks and levels of the starter list, by key. */
export interface StarterIndex {
  rank: ReadonlyMap<string, number>;
  /** Every level, in order, with its first and last rank and its number of words. */
  levels: readonly { level: number; from: number; to: number; size: number }[];
}

/** The `level` search param: a level, or "other" for words outside the list. */
export type LevelFilter = number | "other";

export function starterIndex(words: readonly StarterWord[]): StarterIndex {
  const rank = new Map<string, number>();
  const levels = new Map<number, { level: number; from: number; to: number; size: number }>();
  for (const w of words) {
    const key = starterKey(w);
    // A key listed twice keeps its best rank.
    if (!rank.has(key)) rank.set(key, w.rank);
    const level = starterLevelOfRank(w.rank);
    const l = levels.get(level);
    if (l) {
      l.from = Math.min(l.from, w.rank);
      l.to = Math.max(l.to, w.rank);
      l.size++;
    } else levels.set(level, { level, from: w.rank, to: w.rank, size: 1 });
  }
  return { rank, levels: [...levels.values()].sort((a, b) => a.level - b.level) };
}

const num = new Intl.NumberFormat("en");

/** "A2 1,001 to 1,500": the name of a level on Words. */
export function bandName(index: StarterIndex | undefined, level: number): string {
  const at = index?.levels.find((l) => l.level === level);
  return at
    ? `${starterBand(level)} ${num.format(at.from)} to ${num.format(at.to)}`
    : starterBand(level);
}

/** The level of a word, or null when it is not a starter word. */
export function levelOf(index: StarterIndex, key: string): number | null {
  const r = index.rank.get(key);
  return r === undefined ? null : starterLevelOfRank(r);
}

/** A word as asked for by its key, or by the names that were merged into it (`asked`). */
interface NamedWord {
  key: string;
  asked?: readonly string[];
}

/** The best rank of a word and the names merged into it; undefined outside the list. */
export function rankOf(index: StarterIndex, { key, asked = [] }: NamedWord): number | undefined {
  const ranks = [key, ...asked].flatMap((k) => index.rank.get(splitMeaningKey(k).lemma) ?? []);
  return ranks.length ? Math.min(...ranks) : undefined;
}

/**
 * "A1 · 1–500" (the starter level's CEFR band and its words); null: "Other words". The one
 * name of a level on every screen: the last level ends at the list's last word.
 */
export function levelLabel(index: StarterIndex | undefined, level: number | null): string {
  const l = level === null ? undefined : index?.levels.find((x) => x.level === level);
  if (!l) return level === null ? "Other words" : starterLevelName(level);
  return starterLevelName(l.level, l.to);
}

/** The `level` search param: "1"…"10" or "other"; anything else is no filter. */
export function parseLevel(raw: string | undefined, index?: StarterIndex): LevelFilter | null {
  if (raw === "other") return "other";
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (n < 1 || (index && !index.levels.some((l) => l.level === n))) return null;
  return n;
}

/** Keep the rows of one level (or the words outside the list). */
export function inLevel<T extends { key: string }>(
  rows: readonly T[],
  index: StarterIndex,
  level: LevelFilter,
): T[] {
  return rows.filter((r) => {
    const l = levelOf(index, r.key);
    return level === "other" ? l === null : l === level;
  });
}

export interface LevelGroup<T> {
  /** null: Other words. */
  level: number | null;
  rows: T[];
}

/**
 * Rows grouped by level, levels in order and words by rank within one; Other words last, in
 * the order they came.
 */
export function groupByLevel<T extends { key: string }>(
  rows: readonly T[],
  index: StarterIndex,
): LevelGroup<T>[] {
  const groups = new Map<number | null, T[]>();
  for (const r of rows) {
    const l = levelOf(index, r.key);
    const g = groups.get(l);
    if (g) g.push(r);
    else groups.set(l, [r]);
  }
  const rank = (r: T) => index.rank.get(r.key) ?? 0;
  return [...groups]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a - b))
    .map(([level, list]) => ({
      level,
      rows: level === null ? list : [...list].sort((x, y) => rank(x) - rank(y)),
    }));
}

/** How far the learner is in one level. */
export interface LevelProgress {
  level: number;
  size: number;
  known: number;
  learning: number;
  /** Of the known words, the ones that came from Anki (given `fromAnki`). */
  fromAnki?: number;
}

/** The state that a word takes from its meanings: the strongest. */
const RANK: Record<WordState, number> = { ignored: 0, unknown: 1, seen: 2, learning: 3, known: 4 };

type CountedWord = NamedWord & { state: WordState };

/**
 * The words of the list that `words` has, each once and with one state, at the best rank of its
 * names. A meaning (`houden~love`) is not another word: its word takes the strongest state. A word
 * that is ignored is so with all its meanings.
 */
function oncePerWord(
  index: StarterIndex,
  words: readonly CountedWord[],
): Map<string, { state: WordState; rank: number }> {
  const best = new Map<string, { state: WordState; rank: number }>();
  const ignored = new Set(words.filter((w) => w.state === "ignored").map((w) => w.key));
  for (const w of words) {
    const { lemma } = splitMeaningKey(w.key);
    const rank = rankOf(index, w);
    if (rank === undefined) continue;
    const had = best.get(lemma);
    // An ignored meaning says nothing about its word.
    const own = w.state === "ignored" ? "unknown" : w.state;
    best.set(lemma, {
      state: ignored.has(lemma) ? "ignored" : had && RANK[had.state] >= RANK[own] ? had.state : own,
      rank: Math.min(rank, had?.rank ?? rank),
    });
  }
  return best;
}

/**
 * Known and learning words per level, from the learner's words (other keys are ignored); with
 * `fromAnki`, the keys of the words that came from Anki, how many known ones did.
 */
export function levelProgress(
  index: StarterIndex,
  words: readonly CountedWord[],
  fromAnki?: ReadonlySet<string>,
): LevelProgress[] {
  const out = new Map<number, LevelProgress>(
    index.levels.map((l) => [
      l.level,
      {
        level: l.level,
        size: l.size,
        known: 0,
        learning: 0,
        ...(fromAnki?.size ? { fromAnki: 0 } : {}),
      },
    ]),
  );
  // From Anki: the word's own card did.
  const anki = new Set(words.flatMap((w) => (fromAnki?.has(w.key) ? [w.key] : [])));
  for (const [lemma, { state, rank }] of oncePerWord(index, words)) {
    const p = out.get(starterLevelOfRank(rank));
    if (!p) continue;
    if (state === "known") {
      p.known++;
      if (p.fromAnki !== undefined && anki.has(lemma)) p.fromAnki++;
    } else if (state === "learning") p.learning++;
  }
  return [...out.values()];
}

/** A word of the starter list, as the picture of the 5,000 words shows it. */
export interface FieldWord {
  /** The name the word has now, which another name of the list can have been merged into. */
  key: string;
  /** Its place in the list. */
  rank: number;
  state: WordState;
  /** A merged word at a later one of its names. The levels count it at the first. */
  again?: true;
}

/**
 * Every word of the starter list in the order of the list, with the state that the levels count it
 * by: without the ones that stand there `again`, the known and learning ones are the numbers of
 * `levelProgress`.
 */
export function wordField({
  starter,
  words,
}: {
  starter: StarterIndex;
  words: readonly CountedWord[];
}): FieldWord[] {
  const once = oncePerWord(starter, words);
  const nameNow = new Map<string, string>();
  for (const { key, asked = [] } of words)
    for (const name of asked) nameNow.set(splitMeaningKey(name).lemma, splitMeaningKey(key).lemma);
  return [...starter.rank]
    .sort(([, a], [, b]) => a - b)
    .map(([name, rank]) => {
      const key = nameNow.get(name) ?? name;
      const at = once.get(key);
      const word: FieldWord = { key, rank, state: at?.state ?? "unknown" };
      if (at && at.rank < rank) word.again = true;
      return word;
    });
}

/**
 * The words with the state that the counts of levels go by: known is a word at Understand or above
 * (spec S61), as Progress and the words goal count it. A row for each word or meaning with a rung
 * that `words` lacks is added.
 */
export function byCredit(
  words: readonly CountedWord[],
  rungs: readonly WordRungRow[],
): CountedWord[] {
  const known = new Set(rungs.flatMap((r) => (r.credit >= 1 ? [r.key] : [])));
  const listed = new Set(words.map((w) => w.key));
  return [
    ...words.map((w) => {
      if (w.state === "ignored") return w;
      const state: WordState = known.has(w.key)
        ? "known"
        : w.state === "known"
          ? "learning"
          : w.state;
      return state === w.state ? w : { ...w, state };
    }),
    ...[...known].filter((k) => !listed.has(k)).map((key) => ({ key, state: "known" as const })),
  ];
}

/**
 * The level the learner is working on: the first one with fewer than 80% of its words known,
 * else the last. Null without levels.
 */
export function currentLevel(progress: readonly LevelProgress[]): LevelProgress | null {
  return progress.find((p) => p.known < p.size * 0.8) ?? progress.at(-1) ?? null;
}
