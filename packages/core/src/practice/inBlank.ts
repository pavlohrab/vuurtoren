import type { SameWord, WordData } from "./types.js";

/** Sorts with an open list of words, where the meaning says enough. */
const OPEN = new Set(["NOUN", "VERB", "ADJ", "ADV", "INTJ"]);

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

/**
 * Pairs with the same English of which one is wrong in the other's sentences, read in the starter
 * sentences of the first 1,000 words: "alles in orde" takes no "bestelling".
 */
const NOT_THERE: ReadonlySet<string> = new Set(
  [
    "orde bestelling",
    "orde order",
    "aantal nummer",
    "aantal getal",
    "nummer getal",
    "kijken eruitzien",
    "vangen betrappen",
    "afspraak benoeming",
    "bedrijf gezelschap",
    "controle bestrijding",
    "beeld imago",
    "richting regie",
    "eens eenmaal",
    "openen opengaan",
    "missen vermissen",
    "link schakel",
    "erbij erin",
    "eraan erover",
    "ervoor erom",
    "aanval aanslag",
    "breken verbreken",
    "brief letter",
    "wel inderdaad",
    "waarin waarbij",
    "blijkbaar schijnbaar",
    "samen bijeen",
    "dienen serveren",
    "dienen bedienen",
    "dienst service",
    "achten beschouwen",
    "doorbrengen besteden",
    "hoog high",
    "dus daarom",
    "informatie inlichting",
  ].flatMap((pair) => [pair, pair.split(" ").reverse().join(" ")]),
);

const ALWAYS_SPLITS =
  /^(aan|af|bij|binnen|deel|dicht|in|langs|los|mee|na|neer|op|open|plaats|samen|tegen|terug|toe|uit|vast|voort|weg|adem|bloot|dood|eruit|flauw|goed|hard|heen|kennis|klaar|kwijt|les|rond|schoon|stil|teleur|terecht|thuis|vol|vrij|waar)\p{L}{4,}$/u;
const MAY_SPLIT = /^(achter|door|mis|om|onder|over|voor|weer)\p{L}{4,}$/u;

/**
 * The other word can fill the blank of a sentence made for `word`, whose basic form stands there: a
 * noun with the same article, and no verb that splits ("wij bellen op") for one that does not.
 */
export function fitsBlank(word: WordData, other: SameWord): boolean {
  const [, article, name] = /^(?:(de|het)\s+)?(.*)$/i.exec(other.word)!;
  const [mine, its] = [word.lemma.toLowerCase(), name!.toLowerCase()];
  // The list says enough: "elk" is a determiner in one source and a pronoun in another.
  if (SMALL.get(mine)?.has(its)) return true;
  if (other.more || NOT_THERE.has(`${mine} ${its}`)) return false;
  if (!other.pos || sortOf(other.pos) !== sortOf(word.pos)) return false;
  switch (sortOf(word.pos)) {
    case "NOUN":
      return word.article !== undefined && article?.toLowerCase() === word.article;
    case "VERB": {
      if (its.includes(" ")) return false;
      const splits = word.forms?.separable !== undefined || ALWAYS_SPLITS.test(mine);
      return splits || !(ALWAYS_SPLITS.test(its) || MAY_SPLIT.test(its));
    }
    default:
      return OPEN.has(sortOf(word.pos));
  }
}

/** One name for the sorts that the English does not tell apart. */
export const sortOf = (pos: string): string =>
  pos === "AUX" ? "VERB" : pos === "SCONJ" ? "CCONJ" : pos;
