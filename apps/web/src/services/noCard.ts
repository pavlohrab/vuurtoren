/**
 * Which words of a list no flashcard can ask on this device. A word with a card has one, unless all
 * its cards are on hold. The others get a card with their first answer, for which they need English
 * (wordCards.ts).
 */
import type { MadeCards, WordCards } from "./wordCards.js";

export interface NoCard {
  none: Set<string>;
  /** Part of `none`: only the server can say what these mean. `soon` is the question to it. */
  later: string[];
  soon: MadeCards["soon"];
}

/** `held` tells of each word with a card whether all of its cards are on hold. */
export async function wordsWithoutCard(
  keys: readonly string[],
  held: ReadonlyMap<string, boolean>,
  wordCards: Pick<WordCards, "make">,
  opts?: Parameters<WordCards["make"]>[1],
): Promise<NoCard> {
  const none = new Set(keys.filter((key) => held.get(key)));
  const open = [...new Set(keys)].filter((key) => !held.has(key));
  if (open.length === 0) return { none, later: [], soon: null };
  const { without, later, soon } = await wordCards.make(open, opts);
  for (const key of [...without, ...later]) none.add(key);
  return { none, later, soon };
}

/** Of each word with a card whether all of its cards are on hold. */
export function onHold(
  cards: readonly { key: string; card: { suspended?: boolean } }[],
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const { key, card } of cards)
    out.set(key, (out.get(key) ?? true) && card.suspended === true);
  return out;
}
