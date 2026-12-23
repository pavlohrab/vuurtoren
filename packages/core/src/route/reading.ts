/** The words read, for the reading goal (spec S35). */
import { FINISH_SHARE } from "../reading/seen.js";
import type { StopLevel } from "../today/types.js";
import { STOPS } from "./types.js";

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

/** The words of a text that count: the share that was seen, and all of them from 90% on. */
export function countedWords(t: Pick<TextRead, "words" | "share">): number {
  return t.share >= FINISH_SHARE ? t.words : Math.round(t.words * t.share);
}

/**
 * Words read in texts at or below the level of `stop`, each text once. A text without a level
 * counts at `place`, the stop where the learner is, and at every stop left behind, so moving on
 * never lowers a goal. It does not count at the stops ahead.
 */
export function wordsRead(texts: readonly TextRead[], stop: StopLevel, place: StopLevel): number {
  const byId = new Map(texts.map((t) => [t.textId, t]));
  const reached = STOPS.indexOf(stop) <= STOPS.indexOf(place);
  return [...byId.values()]
    .filter((t) => (t.level ? STOPS.indexOf(t.level) <= STOPS.indexOf(stop) : reached))
    .reduce((n, t) => n + countedWords(t), 0);
}
