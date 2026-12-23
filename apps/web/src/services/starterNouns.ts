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

const DAY_MS = 86_400_000;
/** A known noun asked in the last days waits behind the open stop's nouns. */
const WAIT_DAYS = 3;
/** A learner with this many known nouns meets new ones in at most half of a lesson. */
const ENOUGH_KNOWN = 8;

/**
 * The nouns the learner knows (in a random order), and the other nouns of the open stop (most
 * common first).
 */
export function nounsToAsk(
  nouns: readonly StarterNoun[],
  o: {
    known: ReadonlySet<string>;
    ignored: ReadonlySet<string>;
    stop: StopLevel;
    rng: Rng;
  },
): { known: StarterNoun[]; open: StarterNoun[] } {
  const askable = nouns.filter((n) => !o.ignored.has(n.key));
  return {
    known: shuffle(
      askable.filter((n) => o.known.has(n.key)),
      o.rng,
    ),
    open: askable.filter(
      (n) => !o.known.has(n.key) && starterBand(starterLevelOfRank(n.rank)) === o.stop,
    ),
  };
}

/**
 * The nouns of one lesson, from those of `nounsToAsk`: the known ones that waited longest, then
 * the open stop's, then the known ones asked in the last 3 days. `lastDay` is the study day a noun
 * was last asked, 0 when it was not.
 */
export function lessonNouns(
  pool: { known: readonly StarterNoun[]; open: readonly StarterNoun[] },
  o: {
    /** Nouns in the whole lesson, and how many of them are left for starter nouns. */
    size: number;
    places: number;
    /** The study day of the lesson. */
    today: number;
    lastDay: (key: string) => number;
  },
): StarterNoun[] {
  // A stable sort: among equals the known stay shuffled and the open stay by rank.
  const oldestFirst = (xs: readonly StarterNoun[]) =>
    [...xs].sort((a, b) => o.lastDay(a.key) - o.lastDay(b.key));
  // Rounded: a day with a clock change is not 24 hours long.
  const waits = (n: StarterNoun) => Math.round((o.today - o.lastDay(n.key)) / DAY_MS) < WAIT_DAYS;
  const known = oldestFirst(pool.known);
  const open = oldestFirst(pool.open);
  const unmet = known.length >= ENOUGH_KNOWN ? Math.floor(o.size / 2) : open.length;
  return [
    ...known.filter((n) => !waits(n)),
    ...open.slice(0, unmet),
    ...known.filter(waits),
    ...open.slice(unmet),
  ].slice(0, o.places);
}
