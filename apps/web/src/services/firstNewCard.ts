import type { NativeKeyCard } from "@app/db";

/** The new card that a word's first answer starts; none when one of its cards was answered. */
export function firstNewCard(cards: readonly NativeKeyCard[]): NativeKeyCard | undefined {
  if (cards.some((c) => c.card.schedule)) return undefined;
  return cards
    .filter((c) => !c.card.suspended)
    .sort((a, b) => a.card.position - b.card.position || a.card.id - b.card.id)[0];
}
