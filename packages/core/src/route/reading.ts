/** The words read, for the reading goal (spec S35). */
import { FINISH_SHARE } from "../reading/seen.js";
import type { StopLevel } from "../today/types.js";

/** A text with seen ranges, of every device together. */
export interface TextRead {
  textId: string;
  /** Null for a text without a level. */
  level: StopLevel | null;
  words: number;
  /** The share of its characters that was seen, 0 to 1. */
  share: number;
  /** When 90% of its characters had been seen. */
  finishedAt: number | null;
}

const STOPS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];

/** The words of a text that count: the share that was seen, and all of them from 90% on. */
export function countedWords(t: Pick<TextRead, "words" | "share">): number {
  return t.share >= FINISH_SHARE ? t.words : Math.round(t.words * t.share);
}

/**
 * Words read in texts at or below the level of `stop`, each text once. A text without a level
 * counts at `place`, the stop where the learner is.
 */
export function wordsRead(texts: readonly TextRead[], stop: StopLevel, place: StopLevel): number {
  const byId = new Map(texts.map((t) => [t.textId, t]));
  return [...byId.values()]
    .filter((t) => STOPS.indexOf(t.level ?? place) <= STOPS.indexOf(stop))
    .reduce((n, t) => n + countedWords(t), 0);
}
