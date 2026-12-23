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
}

/** The last starter rank of each band (content/stories/README.md, `starterBand` in `@app/anki`). */
const BAND_END: readonly [StopLevel, number][] = [
  ["A1", 1000],
  ["A2", 2000],
  ["B1", 3500],
  ["B2", Infinity],
];

/** The words at least at Understand, Build and Write, and those used right. */
export function rungCounts(rows: readonly WordRungRow[]): [number, number, number, number] {
  const atLeast = (rung: Rung) => rows.filter((r) => r.credit >= rung).length;
  return [atLeast(1), atLeast(2), atLeast(3), rows.filter((r) => r.use).length];
}

/** The starter words of a band at Understand or above; the meanings of a word are that word once. */
export function levelKnown(rows: readonly WordRungRow[], level: StopLevel): number {
  const words = rows.flatMap((r) => {
    if (r.credit < 1 || r.rank === null) return [];
    const band = BAND_END.find(([, end]) => r.rank! <= end)![0];
    return band === level ? [splitMeaningKey(r.key).lemma] : [];
  });
  return new Set(words).size;
}
