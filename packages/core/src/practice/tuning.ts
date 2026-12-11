/**
 * Training data for tuning one practice skill's FSRS schedule (algorithms.md 9.3). Each word's
 * answers in that skill become one sequence, as a card's answers do; the practice log holds a
 * word's whole history from its first answer, so every word counts.
 */
import { type TrainingSequence, trainingSequences } from "../native/training.js";
import type { CardReview } from "../native/types.js";
import type { Grade, Skill } from "./types.js";

const RATING: Record<Grade, 1 | 2 | 3 | 4> = { again: 1, hard: 2, good: 3, easy: 4 };

/**
 * Where a skill's parameters are kept: an FsrsParamsSet event and fsrs_params row under this key
 * in place of the language, next to the cards' own (keyed by the language alone).
 */
export const practiceParamsKey = (lang: string, skill: Skill): string =>
  `${lang}:practice:${skill}`;

/**
 * Sequences for training the skill's parameters, in study days as for cards.
 * @param utcOffsetMinutes the learner's offset from UTC (e.g. 60 for CET), for study days
 */
export function practiceTrainingSequences(
  answers: readonly { key: string; skill: Skill; grade: Grade; at: number }[],
  skill: Skill,
  utcOffsetMinutes: number,
): TrainingSequence[] {
  const ids = new Map<string, number>();
  const first = new Map<string, number>();
  for (const a of answers) {
    if (a.skill !== skill) continue;
    if (!ids.has(a.key)) ids.set(a.key, ids.size);
    first.set(a.key, Math.min(a.at, first.get(a.key) ?? Infinity));
  }
  const reviews: CardReview[] = answers
    .filter((a) => a.skill === skill)
    .map((a) => ({
      cardId: ids.get(a.key)!,
      at: a.at,
      rating: RATING[a.grade],
      // A word's first answer in a skill is its first step, as a new card's first answer is.
      kind: a.at === first.get(a.key) ? "learn" : "review",
      durationMs: 0,
    }));
  return trainingSequences(reviews, utcOffsetMinutes);
}
