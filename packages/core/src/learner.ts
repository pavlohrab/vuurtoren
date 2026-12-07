import { splitMeaningKey } from "./meaning.js";
import {
  type CardMemory,
  type WordKnowledge,
  type WordState,
  classifyCard,
  mergeKnowledge,
} from "./memory.js";

/** One Anki-derived observation: a normalised lemma key and the memory of a card teaching it. */
export interface KnowledgeEvidence {
  key: string;
  memory: CardMemory;
}

export type LearnerModel = Map<string, WordKnowledge>;

/** Build lemma -> knowledge, keeping the strongest evidence per lemma (AnkiMorphs-style max). */
export function buildLearnerModel(
  evidence: Iterable<KnowledgeEvidence>,
  nowMs: number = Date.now(),
): LearnerModel {
  const model: LearnerModel = new Map();
  for (const { key, memory } of evidence) {
    if (!key) continue;
    model.set(key, mergeKnowledge(model.get(key), classifyCard(memory, nowMs)));
  }
  return model;
}

const STRENGTH: Record<WordState, number> = {
  unknown: 0,
  ignored: 0,
  seen: 1,
  learning: 2,
  known: 3,
};

/**
 * One entry per word. A meaning (`houden~love`) is not another word: it speaks for its word, and
 * the strongest of the word's rows stands (known over learning). A word the learner ignored
 * stays ignored.
 */
export function wordKnowledge(model: LearnerModel): Map<string, WordKnowledge> {
  const out = new Map<string, WordKnowledge>();
  for (const [key, k] of model) {
    const lemma = splitMeaningKey(key).lemma;
    if (model.get(lemma)?.state === "ignored") {
      out.set(lemma, model.get(lemma)!);
      continue;
    }
    const had = out.get(lemma);
    const better =
      STRENGTH[k.state] - STRENGTH[had?.state ?? "unknown"] || k.pKnown - (had?.pKnown ?? -1);
    if (!had || better > 0) out.set(lemma, k);
  }
  return out;
}

/**
 * Words per state. A meaning (`houden~love`) is not another word: its key is skipped, and a word
 * known only through a meaning already has its own entry in the model (`fromMeaning`).
 */
export function summarizeModel(model: LearnerModel): Record<WordState, number> {
  const counts: Record<WordState, number> = {
    unknown: 0,
    seen: 0,
    learning: 0,
    known: 0,
    ignored: 0,
  };
  for (const k of wordKnowledge(model).values()) counts[k.state]++;
  return counts;
}
