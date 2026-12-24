/** The counts of words by their credit rung (spec S61): Check your level, Progress and the route. */
import { splitMeaningKey } from "../meaning.js";
import type { StopLevel } from "../today/types.js";
import type { Rung } from "./choose.js";

/** One word, as every count reads it. */
export interface WordRungRow {
  key: string;
  /** Its rank in the starter list; null for a word outside it. */
  rank: number | null;
  credit: Rung;
  /** It has a right Use answer. */
  use: boolean;
  /** The chance that the learner knows it now, from cards and answers. */
  pKnown?: number;
  /** Marked known with no answer since: a lesson asks its check first. */
  unchecked?: true;
  /** Right at Build or above today: another right answer today brings it no further. */
  builtToday?: true;
}

/** The last starter rank of each band (content/stories/README.md, `starterBand` in `@app/anki`). */
const BAND_END: readonly [StopLevel, number][] = [
  ["A1", 1000],
  ["A2", 2000],
  ["B1", 3500],
  ["B2", Infinity],
];

const bandOf = (rank: number): StopLevel => BAND_END.find(([, end]) => rank <= end)![0];

/** The words of the rows: the meanings of a word are that word once, at the best of them. */
export function byWord(rows: readonly WordRungRow[]) {
  const words = new Map<
    string,
    { lemma: string; level: StopLevel | null; credit: Rung; use: boolean }
  >();
  // By rank, so that a word stands in the level of its lowest one.
  for (const r of [...rows].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))) {
    const { lemma } = splitMeaningKey(r.key);
    const had = words.get(lemma);
    words.set(lemma, {
      lemma,
      level: had ? had.level : r.rank === null ? null : bandOf(r.rank),
      credit: had && had.credit > r.credit ? had.credit : r.credit,
      use: r.use || !!had?.use,
    });
  }
  return [...words.values()];
}

/** The words at least at Understand, Build and Write, and those used right. */
export function rungCounts(rows: readonly WordRungRow[]): [number, number, number, number] {
  const all = byWord(rows);
  const atLeast = (rung: Rung) => all.filter((w) => w.credit >= rung).length;
  return [atLeast(1), atLeast(2), atLeast(3), all.filter((w) => w.use).length];
}

/** The starter words of a band at Understand or above. */
export function levelKnown(rows: readonly WordRungRow[], level: StopLevel): number {
  return byWord(rows).filter((w) => w.level === level && w.credit >= 1).length;
}
