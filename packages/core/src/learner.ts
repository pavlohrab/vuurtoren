import { isMeaningKey } from "./meaning.js";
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
  for (const [key, k] of model) if (!isMeaningKey(key)) counts[k.state]++;
  return counts;
}
