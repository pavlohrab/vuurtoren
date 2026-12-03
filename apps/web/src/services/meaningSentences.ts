/**
 * MEANING-1: which example sentences practise which meaning. A meaning key (`bank~bench`) keeps
 * the card's own sentence and others whose English has the meaning's word ("bench"); none found:
 * the card's. A word's own card leaves out sentences of another meaning that has a card of its
 * own (`zijn` keeps "We are tired." and leaves "his keys" to `zijn~his`).
 */
import { senseSlug, splitMeaningKey, type ExampleSentence } from "@app/core";

/** The words of an English meaning a translation is matched on (short ones say too little). */
const senseWords = (slugOrGloss: string): string[] =>
  senseSlug(slugOrGloss)
    .split("-")
    .filter((w) => w.length > 2);

const says = (s: ExampleSentence, words: string[]): boolean =>
  !!s.translation && words.some((w) => new RegExp(`\\b${w}`, "i").test(s.translation!));

export function sentencesForMeaning(
  key: string,
  gloss: string | undefined,
  sentences: ExampleSentence[],
  /** The word's other meaning keys that have a card (`zijn~his`). */
  otherMeanings: string[],
): ExampleSentence[] {
  const own = gloss ? senseWords(gloss) : [];
  if (splitMeaningKey(key).sense) {
    if (!own.length) return sentences;
    const kept = sentences.filter((s) => s.source === "anki" || says(s, own));
    return kept.length ? kept : sentences.slice(0, 1);
  }
  const others = otherMeanings
    .map((k) => splitMeaningKey(k).sense)
    .filter((x): x is string => !!x)
    .flatMap(senseWords);
  if (!others.length) return sentences;
  return sentences.filter((s) => s.source === "anki" || says(s, own) || !says(s, others));
}
