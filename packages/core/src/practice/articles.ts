/**
 * A word with its article, and what Write takes before it. This is the only place with the rule:
 *
 * | The word that is asked                       | Counts in Write                                 |
 * | -------------------------------------------- | ----------------------------------------------- |
 * | a noun or a name with a known article        | alone, with it, with the other one or with "een" |
 * | a noun with both (de/het soort)              | the same, and both articles are right           |
 * | a noun without a known article, or a name    | alone or with any article                       |
 * | "een paar" (a few)                           | "een paar" and "paar"                           |
 * | any other sort of word                       | alone                                           |
 */
import { meaningKey } from "../meaning.js";
import type { WordData } from "./types.js";

type Named = Pick<WordData, "key" | "lemma" | "pos" | "article" | "bothArticles">;

/** "een paar" (a few) is said with "een" and never with "het", which the dictionary gives it. */
const A_FEW = meaningKey("paar", "a few, a couple, some");
export const isAFew = (w: Pick<WordData, "key">): boolean => w.key === A_FEW;

const isNounOrName = (w: Pick<WordData, "pos">) => w.pos === "NOUN" || w.pos === "PROPN";

/** The word as it is named: a noun or a name (de Maas) with its article, when it is known. */
export function withArticle(w: Named): string {
  if (isAFew(w)) return `een ${w.lemma}`;
  return isNounOrName(w) && w.article ? `${w.article} ${w.lemma}` : w.lemma;
}

/**
 * Nouns that take both articles: nl.wiktionary gives blog m/n, figuur and tablet m/f/n, omslag m/n,
 * schilderij n/f, eigendom and label m/n and personage f/n. icoon is the sign on a screen, and
 * weblog is as blog. They were not checked in the Woordenlijst, whose service gave no gender. Of
 * pony and sloop only one meaning does (fringe, pillowcase), by the English Wiktionary.
 */
const BOTH_ARTICLES: ReadonlySet<string> = new Set([
  "blog",
  "figuur",
  "tablet",
  "omslag",
  "icoon",
  "weblog",
  "soort",
  "commentaar",
  "schilderij",
  "eigendom",
  "personage",
  "label",
  meaningKey("pony", "a hairstyle with a fringe/bangs"),
  meaningKey("sloop", "pillowcase, pillowslip"),
]);

/**
 * Nouns "de or het?" is not asked for: those with both articles, opzet ("de" for a design and "het"
 * for an intention, by the English Wiktionary alone), and those with a plural only.
 */
export const NOT_ASKED: ReadonlySet<string> = new Set([
  ...BOTH_ARTICLES,
  "pony",
  "sloop",
  "opzet",
  "data",
  "financiën",
  "hersenen",
  "inkomsten",
  "kleren",
  "manschappen",
  "middeleeuwen",
  "strijdkrachten",
]);

/**
 * The articles that are right before a noun or a name in Write, where its answer does not say it
 * all: both, or an empty list when nobody knows. Undefined for every other word.
 */
export function rightArticles(w: Named): ("de" | "het")[] | undefined {
  if (isAFew(w) || !isNounOrName(w)) return undefined;
  if (w.bothArticles || BOTH_ARTICLES.has(w.key.toLowerCase())) return ["de", "het"];
  return w.article ? undefined : [];
}
