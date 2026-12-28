/**
 * A word's review history for the inspector: each answer with the interval it gave.
 */
import type { InspectorReview } from "../inspector.js";
import { answerCard, cardNotBefore, formatInterval, formatWait } from "./schedule.js";
import type { CardReview, CardSchedule, DeckOptions } from "./types.js";

/** An answer, with the card before it when the answer kept it (`previous`). */
type PastReview = CardReview & { before?: CardSchedule | undefined };

/** One card's answers, its current schedule and its deck options. */
export interface CardHistory {
  reviews: readonly PastReview[];
  schedule?: CardSchedule | undefined;
  options: DeckOptions;
}

/**
 * The latest `limit` answers over a word's cards, newest first, each with the interval it gave. The
 * next answer kept the card as this one left it, and the card itself says it for the last answer.
 * Where neither is known (a card from Anki, or one that was merged), the answers are replayed with
 * the rules of today. Manual changes are not answers and are left out.
 */
export function reviewHistory(
  cards: readonly CardHistory[],
  params: readonly number[],
  limit = 8,
): InspectorReview[] {
  const out: InspectorReview[] = [];
  for (const card of cards) {
    const answers = [...card.reviews].sort((a, b) => a.at - b.at).filter((r) => r.rating !== 0);
    const ctx = { options: card.options, params, fuzz: false };
    let s: CardSchedule | undefined;
    answers.forEach((r, i) => {
      if (r.rating === 0) return;
      s = cardNotBefore(answerCard(r.before ?? s, r.rating, r.at, ctx, r.notBefore), r.notBefore);
      const next = answers[i + 1];
      // A mark made in between changes the card too, but it also moves the last answer's time.
      const kept = next ? next.before?.lastReview === r.at && next.before : card.schedule;
      const { due } = kept || s;
      const interval =
        r.notBefore === undefined ? formatInterval(due - r.at) : formatWait(due, r.at, r.notBefore);
      out.push({ at: r.at, rating: r.rating, interval });
    });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}
