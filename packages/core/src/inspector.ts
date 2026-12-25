import type { TokenLabel } from "./reading/types.js";
import type { WordState } from "./memory.js";
import { splitMeaningKey } from "./meaning.js";

/*
 * What the word inspector shows about one word: built by the app's services layer, rendered by
 * @app/ui (the contract lives here, not in the UI package).
 */

/** Live state of a word in Anki, read when the word is opened. */
export interface InspectorAnki {
  /**
   * absent: not in Anki; new / suspended: the matched card has never been studied;
   * learning / review: in progress; unavailable: Anki could not be asked (see `detail`).
   */
  status: "absent" | "new" | "suspended" | "learning" | "review" | "unavailable";
  /** Status line, e.g. "In review · due in 6 days", or the reason when unavailable. */
  detail?: string;
  /** Deck of the matched note (for "Moves its card to the front of ‘<deck>’"). */
  deck?: string;
  noteIds: number[];
  cardIds: number[];
  /** "Learn next" was already used on this word, or its own new card stands in front anyway. */
  prioritized: boolean;
  /** The word was marked known in Anki from the app. */
  markedKnown: boolean;
  /** A manual state overrides Anki's (offer "Follow your Anki card"). */
  overridden: boolean;
  /** Native mode: the cards are Vuurtoren's own, not Anki's (the inspector words it that way). */
  native?: boolean;
  /**
   * Native mode: the word is known and "I know it" is newer than its last answer. The word card
   * then offers Learn it again.
   */
  knownByYou?: boolean;
  /** Native mode: the word's latest answers, newest first, with the interval each gave. */
  reviews?: InspectorReview[];
  /**
   * Native mode: what the word's cards keep beside their own meaning and sentence, mostly of a card
   * that moved in: sentences to stand before and after the card's own, and other texts.
   */
  further?: { before: FurtherSentence[]; after: FurtherSentence[]; texts: string[] };
  /** Native mode: when the first answer was given; `reviews` keeps only the latest. */
  since?: number;
}

export interface FurtherSentence {
  text: string;
  translation?: string;
}

/** One answer from a word's review history (native mode). */
export interface InspectorReview {
  at: number;
  /** 1 Again, 2 Hard, 3 Good, 4 Easy. */
  rating: 1 | 2 | 3 | 4;
  /** The interval the answer gave, e.g. "10m", "4d", "2mo". */
  interval: string;
}

/** Everything the word inspector shows about one token. Built by the app's services layer. */
export interface InspectorEntry {
  textId: string;
  tokenIndex: number;
  surface: string;
  lemma: string;
  key: string;
  label: TokenLabel;
  state: WordState;
  /** "learning" only because of answers in Vuurtoren. */
  appLearning?: boolean;
  pKnown: number;
  pos: string;
  /** de / het for nouns. */
  article?: string;
  glosses: string[];
  /**
   * Where `glosses[0]` came from when it is a guess: "from woord + -loos" (built from the
   * word's parts) or "in this sentence" (read off the sentence translation).
   */
  glossNote?: string;
  /**
   * What the word became in the translation of its sentence, when that differs from a guessed
   * `glosses[0]`.
   */
  sentenceGloss?: string;
  /**
   * The entry is one meaning of the word (`key` is its meaning key, `bank~bench`): the English of
   * that meaning, and the word's own key. Studying it studies that meaning.
   */
  meaning?: {
    gloss: string;
    wordKey: string;
  };
  /**
   * Set with `meaning`, only for your own cards: the meaning this sentence uses, which the card
   * marks and Study saves. Absent in Anki mode, for a word already studied, for a word
   * with one meaning and when none fits.
   */
  senseHere?: string;
  /**
   * Your own cards: the English of the card the main button studies (the sentence's meaning
   * when the entry is a meaning, else the word card's own), so the button can name it.
   */
  studyGloss?: string;
  /** The word as a whole, with no card of its own: the meanings that have one. */
  studiedMeanings?: { key: string; gloss: string; state: WordState }[];
  /**
   * Your own cards only, a word with two or more meanings: each meaning's key and card, for a Study
   * on its row. The meaning the word's card is for has the word's key.
   */
  senseCards?: SenseCard[];
  /** Anki decks this word comes from. */
  decks: string[];
  inAnki: boolean;
  anki: InspectorAnki;
  /** The sentence containing the token. */
  sentence: string;
  /** [start, end) character range of the token inside `sentence`. */
  sentenceHighlight: [number, number];
  /** Machine translation of `sentence` (offline model on the NLP server), when available. */
  sentenceTranslation?: string;
  /** How common the word is (Zipf, wordfreq), from the text's analysis; for `frequencyLabel`. */
  zipf?: number;
}

/** One meaning of a word on its card: its English, its key, and its card. */
export interface SenseCard {
  gloss: string;
  key: string;
  state: WordState;
  anki: InspectorAnki;
}

/**
 * The entry Study acts on for one meaning row of the card: that meaning's key and card, its
 * English first (a new card takes it). The word's own row is the word's card, not a meaning.
 */
export function senseEntry(entry: InspectorEntry, row: SenseCard): InspectorEntry {
  const { lemma, sense } = splitMeaningKey(row.key);
  const out: InspectorEntry = {
    ...entry,
    key: row.key,
    state: row.state,
    anki: row.anki,
    glosses: [row.gloss, ...entry.glosses.filter((g) => g !== row.gloss)],
    inAnki: row.anki.noteIds.length > 0,
    studyGloss: row.gloss,
  };
  // The sentence being read uses the sentence's meaning: any other meaning's card gets no
  // sentence (the service has no per-meaning example).
  if (entry.senseHere !== row.gloss) {
    out.sentence = "";
    out.sentenceHighlight = [0, 0];
    delete out.sentenceTranslation;
  }
  delete out.senseHere;
  delete out.studiedMeanings;
  delete out.senseCards;
  if (sense) out.meaning = { gloss: row.gloss, wordKey: lemma };
  else delete out.meaning;
  return out;
}

/**
 * A meaning row of "Met while reading" (`bank~bench`) opened as a card: its English first, as a
 * meaning of its word, with the sentence it was met in (the row has its own, unlike a meaning
 * listed on the word's card). The highlight is where the row says the word stands, else the lemma in the sentence, or none.
 */
export function metMeaningEntry(
  entry: InspectorEntry,
  gloss: string,
  sentence: string,
  highlight?: readonly [number, number],
): InspectorEntry {
  const { lemma } = splitMeaningKey(entry.key);
  const at = sentence.toLocaleLowerCase().indexOf(lemma.toLocaleLowerCase());
  const out: InspectorEntry = {
    ...entry,
    glosses: [gloss, ...entry.glosses.filter((g) => g !== gloss)],
    meaning: { gloss, wordKey: lemma },
    senseHere: gloss,
    studyGloss: gloss,
    sentence,
    sentenceHighlight: highlight
      ? [highlight[0], highlight[1]]
      : at >= 0
        ? [at, at + lemma.length]
        : [0, 0],
  };
  delete out.sentenceTranslation;
  return out;
}
