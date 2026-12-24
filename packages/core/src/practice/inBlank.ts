import type { SameWord, WordData } from "./types.js";

/**
 * The small words that can stand for each other in a sentence. The others with the same English
 * cannot: the noun decides between "de" and "het", the word order between "omdat" and "want", and
 * the phrase between "op" and "aan". The first of "jij je" can be the second, and not the other way.
 */
const SMALL: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const out = new Map<string, Set<string>>();
  const add = (a: string, b: string) => out.set(a, (out.get(a) ?? new Set()).add(b));
  for (const group of [
    "elk ieder",
    "elke iedere",
    "niets niks",
    "ze zij",
    "we wij",
    "me mij",
    "mijn m'n",
    "mezelf mijzelf",
    "degene diegene",
    "omdat doordat aangezien",
    "zodat opdat",
    "maar doch",
    "alsook alsmede",
    "tijdens gedurende",
    "inzake omtrent",
  ]) {
    const words = group.split(" ");
    for (const a of words) for (const b of words) if (a !== b) add(a, b);
  }
  for (const [a, b] of [
    ["jij", "je"],
    ["jou", "je"],
    ["indien", "als"],
  ] as const)
    add(a, b);
  return out;
})();

/** "de" and "het" have the same English, and the noun says which one is right. */
const ARTICLES = new Set(["de", "het"]);

/**
 * In the blank of a sentence made for `word`, the other word is a try that does not count: its
 * English is the one shown, and whether it is right there only the sentence says.
 */
export function triesAgain(word: WordData, other: SameWord): boolean {
  const [mine, its] = [word.lemma.toLowerCase(), other.word.toLowerCase()];
  if (ARTICLES.has(mine) && ARTICLES.has(its)) return false;
  // The list says enough: "elk" is a determiner in one source and a pronoun in another.
  if (SMALL.get(mine)?.has(its)) return true;
  return other.pos !== undefined && sortOf(other.pos) === sortOf(word.pos);
}

/** One name for the sorts that the English does not tell apart. */
export const sortOf = (pos: string): string =>
  pos === "AUX" ? "VERB" : pos === "SCONJ" ? "CCONJ" : pos;
