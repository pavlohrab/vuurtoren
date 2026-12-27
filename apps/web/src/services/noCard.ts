/**
 * Which words of a list no flashcard can ask on this device. A word with a card has one, unless all
 * its cards are on hold. The others get a card with their first answer, for which they need English.
 */

/** The cards that Review makes of words without one (Task 6 of the plan for 0.5.3). It writes nothing. */
export interface CardMaker {
  /** `without` have no English. Of `later` only the server can say it; `soon` is the question to it. */
  make(keys: readonly string[]): Promise<{
    made: ReadonlyMap<string, unknown>;
    without: readonly string[];
    later: readonly string[];
    soon: Promise<void> | null;
  }>;
  /** The id of the card that Review asks for each word; one on hold is in `without`. */
  ensure(
    keys: readonly string[],
  ): Promise<{ made: ReadonlyMap<string, number>; without: readonly string[] }>;
}

export interface NoCard {
  none: Set<string>;
  /** Part of `none`: the server may still give their English. */
  later: string[];
  soon: Promise<void> | null;
}

/** `suspended` tells of each word with a card whether all of its cards are on hold. */
export async function wordsWithoutCard(
  keys: readonly string[],
  suspended: ReadonlyMap<string, boolean>,
  maker: Pick<CardMaker, "make"> | undefined,
): Promise<NoCard> {
  const none = new Set(keys.filter((key) => suspended.get(key)));
  const open = [...new Set(keys)].filter((key) => !suspended.has(key));
  // Without a maker nothing is known of them: they stay in the list.
  if (!maker || open.length === 0) return { none, later: [], soon: null };
  const { without, later, soon } = await maker.make(open);
  for (const key of [...without, ...later]) none.add(key);
  return { none, later: [...later], soon };
}

/** What `wordsWithoutCard` asks of the cards there are. */
export function onHold(
  cards: readonly { key: string; card: { suspended?: boolean } }[],
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const { key, card } of cards)
    out.set(key, (out.get(key) ?? true) && card.suspended === true);
  return out;
}
