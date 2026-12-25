/**
 * The starter nouns that "de or het?" asks when the learner's own texts give too few (S14), in the
 * order it asks them.
 */
import { type StarterWord, starterBand, starterKey, starterLevelOfRank } from "@app/anki";
import { NOT_ASKED, type Rng, type StopLevel, shuffle } from "@app/core";

export interface StarterNoun {
  key: string;
  lemma: string;
  article: "de" | "het";
  gloss: string;
  rank: number;
}

/** The starter words that can be asked, most common first. Names are no "noun" in the list. */
export function starterNouns(words: readonly StarterWord[]): StarterNoun[] {
  return words
    .flatMap((w): StarterNoun[] => {
      const { article } = w;
      if (w.pos !== "noun" || (article !== "de" && article !== "het")) return [];
      if (NOT_ASKED.has(w.word.toLowerCase())) return [];
      return [{ key: starterKey(w), lemma: w.word, article, gloss: w.gloss, rank: w.rank }];
    })
    .sort((a, b) => a.rank - b.rank);
}

const DAY_MS = 86_400_000;
/** A noun asked in the last days waits behind others. */
const WAIT_DAYS = 3;
/** A learner with this many known nouns meets new ones in at most half of a lesson. */
const ENOUGH_KNOWN = 8;

/** A starter word that can be asked: a noun here, or a verb (starterVerbs.ts). */
type Starter = { key: string; rank: number };

/**
 * The words the learner knows (in a random order), and the other words of the open stop (most
 * common first).
 */
export function startersToAsk<S extends Starter>(
  words: readonly S[],
  o: {
    known: ReadonlySet<string>;
    ignored: ReadonlySet<string>;
    stop: StopLevel;
    rng: Rng;
  },
): { known: S[]; open: S[] } {
  const askable = words.filter((n) => !o.ignored.has(n.key));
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

/** Asked in the last 3 study days. Rounded: a day with a clock change is not 24 hours long. */
export const waits = (lastDay: number, today: number): boolean =>
  Math.round((today - lastDay) / DAY_MS) < WAIT_DAYS;

/**
 * The words that follow the learner's own rested ones in a lesson of nouns or of verbs. First the
 * known starter words that waited longest, then the open stop's, then those asked in the last 3
 * days, of the learner's own (`own`) and the known ones, and then the rest of the open stop's.
 * `lastDay` is the study day a word was last asked, 0 when it was not.
 */
export function lessonNouns<S extends Starter, Own extends { key: string }>(
  pool: {
    own: readonly Own[];
    known: readonly S[];
    open: readonly S[];
  },
  o: {
    /** Words in the whole lesson, and how many of them are left after the rested own ones. */
    size: number;
    places: number;
    /** The study day of the lesson. */
    today: number;
    lastDay: (key: string) => number;
  },
): (S | Own)[] {
  // A stable sort: among equals the known stay shuffled and the open stay by rank.
  const oldestFirst = <T extends { key: string }>(xs: readonly T[]) =>
    [...xs].sort((a, b) => o.lastDay(a.key) - o.lastDay(b.key));
  const resting = (n: S) => waits(o.lastDay(n.key), o.today);
  const known = oldestFirst(pool.known);
  const open = oldestFirst(pool.open);
  const unmet = known.length >= ENOUGH_KNOWN ? Math.floor(o.size / 2) : open.length;
  return [
    ...known.filter((n) => !resting(n)),
    ...open.slice(0, unmet),
    ...oldestFirst<S | Own>([...pool.own, ...known.filter(resting)]),
    ...open.slice(unmet),
  ].slice(0, o.places);
}
