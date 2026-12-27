import type { SameWord, WordData } from "./types.js";

/** Sorts with a closed list of words. The English of these says too little on its own. */
const CLOSED = new Set(["DET", "ADP", "CCONJ", "SCONJ", "PRON", "NUM", "PART"]);

/**
 * The small words that can stand for each other when only the English is shown, read from the starter
 * list. "voort", "voorop", "toenmalig", "zowel", "geen", "men" and "namelijk" share an English word
 * with one of these and are used in another way.
 */
const SMALL: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const out = new Map<string, Set<string>>();
  for (const group of [
    "de het",
    "dezelfde hetzelfde eenzelfde",
    "datzelfde diezelfde",
    "dit deze",
    "dat die",
    "elk ieder",
    "elke iedere",
    "beide allebei",
    "iedereen allemaal",
    "sommig enkel",
    "meerdere divers verscheiden",
    "zulk dergelijk",
    "niets niks",
    "wat welk",
    "degene diegene",
    "hij ie",
    "ze zij",
    "ze hen hun",
    "we wij",
    "je jij jou u jullie",
    "je jouw",
    "me mij",
    "mijn m'n",
    "zich zichzelf",
    "mezelf mijzelf zelf",
    "jezelf uzelf",
    "omdat want doordat aangezien",
    "sinds aangezien",
    "zodat opdat",
    "maar doch",
    "of ofwel",
    "indien als of",
    "wanneer als",
    "naarmate als",
    "dan toen daarop",
    "voordat alvorens voor",
    "na nadat achterna",
    "waarna nadat",
    "tot totdat",
    "alsook alsmede evenals",
    "op aan",
    "voor want wegens",
    "met bij",
    "om bij",
    "door via doorheen",
    "naar heen naartoe",
    "toe heen naartoe tegemoet jegens",
    "uit van vanaf vanuit vandaan",
    "over ongeveer circa",
    "over overheen",
    "mee langs",
    "tijdens gedurende",
    "volgens aldus",
    "achter achteren achterna",
    "achteraan achterin",
    "rond rondom omheen omstreeks",
    "buiten daarbuiten",
    "boven hierboven",
    "tegenover tegenovergesteld",
    "waaronder inclusief",
    "inzake omtrent qua",
  ]) {
    const words = group.split(" ");
    for (const a of words) out.set(a, new Set([...(out.get(a) ?? []), ...words]));
  }
  return out;
})();

/** Write takes the other word: a small one only from the list, any other by its English. */
export function countsInWrite(word: WordData, other: SameWord): boolean {
  if (!other.pos || !(CLOSED.has(word.pos) || CLOSED.has(other.pos))) return true;
  return SMALL.get(word.lemma.toLowerCase())?.has(other.word.toLowerCase()) ?? false;
}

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

/** One name for the sorts that the English does not tell apart: "Christmas" is Kerstmis and de kerst. */
export const sortOf = (pos: string): string =>
  pos === "AUX" ? "VERB" : pos === "SCONJ" ? "CCONJ" : pos === "PROPN" ? "NOUN" : pos;
