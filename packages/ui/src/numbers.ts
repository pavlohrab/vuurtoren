/** Counts and numbers in English, with digit groups: 1234 -> "1,234". */

const NUMBER = new Intl.NumberFormat("en");
const PLURAL = new Intl.PluralRules("en");

/** 12000 -> "12,000". */
export const formatNumber = (n: number): string => NUMBER.format(n);

/**
 * A count with the right form: countText(1234, "word", "words") -> "1,234 words". A form with
 * "{n}" gets the number there: countText(1, "{n} card is due", "{n} cards are due").
 */
export function countText(n: number, one: string, other: string): string {
  const form = PLURAL.select(n) === "one" ? one : other;
  const num = formatNumber(n);
  return form.includes("{n}") ? form.replaceAll("{n}", num) : `${num} ${form}`;
}

/** The share of a text's words that are known, in whole percent: 0.946 -> 94, so it never says a
    goal before it is reached. The nudge keeps a whole percent whole (0.57 * 100 is 56.99…). */
export const knownPercent = (coverage: number): number => Math.floor(coverage * 100 + 1e-9);
