/**
 * The starter nouns that "de or het?" asks when the learner's own texts give too few (S14), in the
 * order it asks them.
 */
import { type StarterWord, starterBand, starterKey, starterLevelOfRank } from "@app/anki";
import { type Rng, type StopLevel, shuffle } from "@app/core";

export interface StarterNoun {
  key: string;
  lemma: string;
  article: "de" | "het";
  gloss: string;
  rank: number;
}

/** Nouns of the starter list that have a plural only, so there is no "de or het?" to ask. */
const PLURAL_ONLY: ReadonlySet<string> = new Set([
  "financiën",
  "hersenen",
  "inkomsten",
  "kleren",
  "manschappen",
  "middeleeuwen",
  "strijdkrachten",
]);

/** The starter words with one article, most common first. Names are no "noun" in the list. */
export function starterNouns(words: readonly StarterWord[]): StarterNoun[] {
  return words
    .flatMap((w): StarterNoun[] => {
      const { article } = w;
      if (w.pos !== "noun" || (article !== "de" && article !== "het")) return [];
      if (PLURAL_ONLY.has(w.word)) return [];
      return [{ key: starterKey(w), lemma: w.word, article, gloss: w.gloss, rank: w.rank }];
    })
    .sort((a, b) => a.rank - b.rank);
}

/**
 * The nouns the learner knows (in a random order), and after them the other nouns of the open stop
 * (most common first). In each group those shown lately go last.
 */
export function nounsToAsk(
  nouns: readonly StarterNoun[],
  o: {
    known: ReadonlySet<string>;
    ignored: ReadonlySet<string>;
    stop: StopLevel;
    shown?: ((key: string) => boolean) | undefined;
    rng: Rng;
  },
): { known: StarterNoun[]; open: StarterNoun[] } {
  const askable = nouns.filter((n) => !o.ignored.has(n.key));
  const shownLast = (xs: StarterNoun[]) =>
    xs.sort((a, b) => Number(o.shown?.(a.key) ?? false) - Number(o.shown?.(b.key) ?? false));
  return {
    known: shownLast(
      shuffle(
        askable.filter((n) => o.known.has(n.key)),
        o.rng,
      ),
    ),
    open: shownLast(
      askable.filter(
        (n) => !o.known.has(n.key) && starterBand(starterLevelOfRank(n.rank)) === o.stop,
      ),
    ),
  };
}
