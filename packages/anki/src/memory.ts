import type { CardMemory } from "@app/core";
import type { CardInfo, FsrsMemory } from "./client.js";

/** Extra per-card data fetched separately from cardsInfo. */
export interface CardExtras {
  lastReviewMs?: Map<number, number>;
  fsrs?: Map<number, FsrsMemory | null>;
  /** FSRS-6 decay of each deck's preset, by deck name (see presetDecay). */
  decayByDeck?: Map<string, number>;
}

/**
 * The forgetting-curve decay of a preset, from AnkiConnect getDeckConfig (Anki's legacy preset
 * JSON). FSRS-6 (Anki 25.07+) keeps it in w[20] of `fsrsParams6`; a preset with only FSRS-4.5/5
 * parameters (`fsrsWeights`, `fsrsParams5`) has none, and its cards keep the default 0.5.
 */
export function presetDecay(config: unknown): number | undefined {
  if (!config || typeof config !== "object") return undefined;
  const params = (config as { fsrsParams6?: unknown }).fsrsParams6;
  if (!Array.isArray(params) || params.length !== 21) return undefined;
  const decay = Number(params[20]);
  return decay > 0 ? decay : undefined;
}

/** Convert an AnkiConnect card into the platform-neutral CardMemory. */
export function cardMemory(card: CardInfo, extras: CardExtras = {}): CardMemory {
  if (card.type === 0) return { intervalDays: 0, isNew: true };
  // Negative interval = seconds in (re)learning steps. Cards in learning (type 1/3) often have
  // interval 0: they are reviewed, but well below a day — never "new".
  const intervalDays =
    card.interval < 0
      ? Math.max(0.01, -card.interval / 86_400)
      : card.interval === 0
        ? 0.01
        : card.interval;
  const memory: CardMemory = { intervalDays };
  if (card.queue === -1) memory.suspended = true;
  const last = extras.lastReviewMs?.get(card.cardId);
  if (last !== undefined) memory.lastReviewMs = last;
  const fsrs = extras.fsrs?.get(card.cardId);
  if (fsrs) {
    memory.stabilityDays = fsrs.stabilityDays;
    const decay = extras.decayByDeck?.get(card.deckName);
    if (decay !== undefined) memory.decay = decay;
  }
  return memory;
}

/** Strongest memory across a note's cards (forward/reverse): max interval, AnkiMorphs-style. */
export function noteMemory(cards: CardInfo[], extras: CardExtras = {}): CardMemory {
  let best: CardMemory = { intervalDays: 0, isNew: true };
  for (const c of cards) {
    const m = cardMemory(c, extras);
    if (best.isNew || (!m.isNew && m.intervalDays > best.intervalDays)) best = m;
  }
  return best;
}
