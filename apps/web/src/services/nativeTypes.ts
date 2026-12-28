/** Contract of native mode: reviews, decks, imports and FSRS tuning. */
import type { NearPair } from "./mergeWords.js";
import type { CardRating, DeckOptions } from "@app/core";
import type { PackageDeck } from "@app/anki";
import type { NativeDeckSummary, QueueExtra } from "@app/db";

export type { CardRating, NativeDeckSummary };

/** One card ready for the review screen. */
export interface ReviewCard {
  cardId: number;
  /** When the card was last answered, as this reading found it; absent for a new card. */
  lastReview?: number;
  deck: string;
  /** The card came from Anki (an imported deck or a move from Anki), not made by the app. */
  fromAnki?: boolean;
  /** Never answered before. */
  isNew: boolean;
  /** A new word on its first flashcard, by its key: it can be marked "I know it" (`markKnown`). */
  newWord?: string;
  /**
   * vocab: Vuurtoren's own layout from the note's word, meaning and sentence; cloze: the cloze
   * text with its blank; template: the note type's own template, shown sanitised.
   */
  layout: "vocab" | "cloze" | "template";
  /** Vocabulary notes. */
  word?: string;
  article?: string;
  gloss?: string;
  sentence?: string;
  /** Where the word starts and ends in `sentence`, when the card marks it. */
  sentenceHighlight?: [number, number];
  sentenceTranslation?: string;
  /**
   * What the word's clip says ("het huis"), for the system voice too: vocabulary notes, and
   * cards of imported decks with a word key and no sound of their own (said with the answer).
   */
  spoken?: string;
  /** Clip ids of the audio pack (`word-…`, `sentence-…`); the clip itself may not exist. */
  wordAudio?: string;
  sentenceAudio?: string;
  /** Rendered sides (HTML, not yet sanitised): clozes and templates; vocab notes' extra fields. */
  front: string;
  back: string;
  /** Sound files of each side, by name. */
  audioFront: string[];
  audioBack: string[];
  /** Media file name → blob id (images and sounds the card uses). */
  media: Record<string, string>;
  /** A sentence with this word from the learner's own texts. */
  ownSentence?: { text: string; title: string; highlight: [number, number] };
  /**
   * What each button does, e.g. { 1: "1m", 2: "6m", 3: "10m", 4: "8d" }. Days are those FSRS
   * gives; `reviewIntervals` has the ones the answer gives.
   */
  intervals: Record<CardRating, string>;
  /** Whether each button keeps the card in its steps today, so that it comes back. */
  returns?: Record<CardRating, boolean>;
}

interface ReviewSession {
  cards: ReviewCard[];
  remaining?: number;
  waiting?: number;
  /** Cards of this run in a learning step: the ready ones, which are in `cards` too, and `waiting`. */
  steps?: number;
  deferred?: number;
  /**
   * Words of the list whose English only the server can give, and it has not. They are not among
   * `cards`. With no card left it means that the server was away or silent.
   */
  waits?: number;
  /** With `today`: the flashcards of the open part of the day that are done already. */
  done?: number | undefined;
  /** Reviewed cards due now. */
  due: number;
  /** New cards still allowed today. */
  fresh: number;
  /** When the next card not due yet becomes due (a learning step), or null: refresh then. */
  nextDue: number | null;
}

/** One card as it shows, for the before and after of Make my Anki words Vuurtoren words. */
export interface ConvertExample {
  before: { word: string; gloss: string; picture: boolean; deck: string; reviews: number };
  after: { headword: string; gloss: string; sentence: string; picture: boolean; deck: string };
}

/** What Make my Anki words Vuurtoren words would do (Settings → Cards and new words). */
export interface AnkiConversion {
  /** Anki word notes Vuurtoren knows: they convert. */
  words: number;
  /** Of those, the words that go into the levels, and the rarer ones. */
  levels: number;
  rarer: number;
  /** Other Anki notes: sentences, grammar, cloze, and words Vuurtoren doesn't know. */
  stay: number;
  /** One of the learner's own words, preferably one with a picture. */
  example?: ConvertExample;
}

/** What an import brought. */
export interface ImportSummary {
  notes: number;
  cards: number;
  reviews: number;
  vocabNotes: number;
  media: number;
  skippedMedia: number;
  /** Cards of the file this collection already had (they stay as they were). */
  alreadyHad?: number;
  /** Reviews from Anki that were new, for cards that were here. */
  newReviews?: number;
  /** Cards that were here and are on hold now, because Anki suspended them. */
  onHold?: number;
  /** Cards that came back, because Anki no longer suspends them. */
  back?: number;
  /** Words that were held twice or more, and are one card now. */
  merged?: number;
  /** The file saved before words were joined, for this result to name. */
  backup?: string;
  /** Cards or words changed, or the words live here since the import. */
  changed?: boolean;
  /** Words of the import that are ordinary Vuurtoren words now. */
  words: number;
  /** Its other notes, which stay as they were: sentences, clozes, words no one knows (yet). */
  other: number;
  /** Cards due on a day of the next two weeks, on average, late ones included. */
  dueADay: number;
}

/** A deck, with about how many reviews a day each target recall would mean. */
export interface DeckWithLoad extends NativeDeckSummary {
  load: { retention: number; perDay: number }[];
}

/** What Move to Anki did. */
interface MoveToAnkiSummary {
  added: number;
  existing: number;
  skipped: number;
  scheduled: number;
  reviews: number;
  /** Pictures and sounds that could not be sent to Anki; absent when all went. */
  mediaLeft?: number;
}

/** What an export holds. */
interface ExportSummary {
  notes: number;
  cards: number;
  reviews: number;
  media: number;
}

/** The FSRS parameters in use and how they were tuned. */
export interface TuningInfo {
  /** Trained on the learner's reviews (false: the FSRS-6 defaults). */
  tuned: boolean;
  /** When they were last tuned (ms), or null. */
  at: number | null;
  /** Reviews used by the last tuning. */
  reviewsUsed: number;
  /** Answers held now (imported and in Vuurtoren). */
  history: number;
  logLoss?: number;
  rmse?: number;
  previousLogLoss?: number;
  previousRmse?: number;
}

export interface TuningResult extends TuningInfo {
  /** False when the trained parameters fit no better and the old ones were kept. */
  improved: boolean;
}

/** Starter word levels of 500 (1 = words 1–500). */
interface StarterLevels {
  /** Levels the learner has a deck for, lowest first. */
  held: number[];
  all: number;
  /** The level new words start from; the levels below it get no new cards. */
  from: number;
}

/** What adding starter words did. */
interface StarterAdded {
  /** New cards. */
  added: number;
  /** Words already in the learner's cards. */
  skipped: number;
}

export interface NativeServices {
  /**
   * Native mode and today's counts (the sidebar badge, Words and Practice); `native` false:
   * connected. `later`: the open screen does not show them, so its own reads go first.
   */
  reviewOverview(opts?: { later?: boolean }): Promise<{
    native: boolean;
    due: number;
    fresh: number;
    waiting?: number;
    deferred?: number;
    /** Review cards due tomorrow (not counting today's), as Practice says it. */
    tomorrow?: number;
  }>;
  /**
   * The next cards to review, due first, then today's new cards; with `extra`, also up to
   * `extra.count` new cards past the daily limit or learned cards ahead of their date. Reading the
   * queue writes nothing: a word without a card gets it with its first answer. `today`: opened from
   * Today, which with rounds has the cards of the open round only. `pressed`: after Try again, so
   * the server is asked at once for the English of words that wait for it.
   */
  reviewQueue(
    extra?: QueueExtra,
    retries?: { day: number; ids: readonly number[] },
    o?: { today?: boolean; pressed?: boolean },
  ): Promise<ReviewSession>;
  /**
   * `intervals` of the card on screen as an answer now gives them, moved to a quiet day too. Null
   * when the card is gone. Without this service the card's own are right.
   */
  reviewIntervals?(cardId: number): Promise<Record<CardRating, string> | null>;
  /**
   * Answer a card; returns the id that `undoReview` takes back. `answeredAt` is when the answer
   * was given, which can be before it is saved; now when left out. `seen` is the card's
   * `lastReview` as it was shown (0 for none): when the card has a later answer by now, from
   * another device, nothing is stored and `elsewhere` says so.
   */
  answerReview(
    cardId: number,
    rating: CardRating,
    durationMs: number,
    answeredAt?: number,
    seen?: number,
  ): Promise<{ reviewId: string; elsewhere?: true }>;
  /** `answerReview` for a press that waits its turn: kept from now, saved when the result is called. */
  keepReview?(
    ...answer: Parameters<NativeServices["answerReview"]>
  ): () => ReturnType<NativeServices["answerReview"]>;
  undoReview(cardId: number, reviewId: string): Promise<void>;
  /**
   * `undoReview`, kept from now as `keepReview`. An answer that is not saved yet has no id: it is
   * named by the time it was given, and nothing is written when it was never saved.
   */
  keepUndo?(cardId: number, answer: string | number): () => Promise<void>;
  /** An image or sound of a card. */
  mediaFile(blobId: string): Promise<Blob | null>;
  /** Decks with their options, counts and the reviews a day each target recall would mean. */
  nativeDecks(): Promise<DeckWithLoad[]>;
  setDeckOptions(deck: string, options: DeckOptions): Promise<void>;
  /** Open an .apkg or .colpkg file and list its decks; `token` names it for `importPackage`. */
  openPackage(file: File): Promise<{ token: string; decks: PackageDeck[] }>;
  /**
   * One card per word: merge the words held twice by themselves, and list the near matches for
   * the learner.
   */
  mergeWords(): Promise<{ merged: number; pairs: NearPair[]; backup?: string }>;
  /** Merge one near match: the note with more answers stays, with everything both had. */
  mergePair(pair: NearPair): Promise<void>;
  /** Keep a near match as two words; it is not asked again on this device. */
  keepPairApart(pair: NearPair): void;
  /** What converting the Anki words would do, with one example. */
  ankiConversion(): Promise<AnkiConversion>;
  /**
   * Make the Anki word notes Vuurtoren words: Vuurtoren's meaning, article, sentence and
   * recordings, with what the note said kept beside it; the same cards, so reviews and schedule
   * stay, moved into the levels (or Rarer words). A word held twice becomes one card. For words that
   * moved in with 0.4.x: a move does this itself. Returns how many converted.
   */
  convertAnkiWords(onProgress?: (done: number, total: number) => void): Promise<number>;
  /**
   * At the start: go on with a move that stopped and with words that waited for the language server,
   * and merge words that are there twice since a sync.
   * `waiting`: some still do.
   * `backup`: a file was saved before words were joined, and this has not been said yet: its name
   * and how many words were joined. It is returned once.
   */
  finishWords(): Promise<{
    done: number;
    merged: number;
    waiting: boolean;
    backup?: { file: string; words: number };
  }>;
  /** Words that came from Anki, and the rarer words with their Zipf frequency (Words' levels). */
  wordSources(): Promise<{ fromAnki: string[]; rarer: { key: string; zipf: number }[] }>;
  /**
   * Import the chosen decks of an opened package: their words become Vuurtoren words with one card
   * each. With words in Anki this moves them here, as `moveFromAnki` does.
   */
  importPackage(
    token: string,
    decks: string[],
    onProgress?: (msg: string) => void,
  ): Promise<ImportSummary>;
  /**
   * Move from Anki to Vuurtoren in one step: import the confirmed decks from Anki (notes, cards,
   * review history), make their words Vuurtoren words with one card each, find the start level, and
   * switch the profile to native last. Nothing is written to Anki.
   * `stop` is asked before anything is stored and again before the profile: on true it throws
   * `MoveStopped`. What was copied by then shows nowhere while the words live in Anki.
   */
  moveFromAnki(
    onProgress?: (msg: string) => void,
    stop?: () => Promise<boolean>,
  ): Promise<ImportSummary>;
  /**
   * Export decks and their subdecks (every deck when `decks` is empty) as an Anki package:
   * notes, cards with their schedule and memory, deck options, the review history and media.
   */
  exportPackage(
    decks: string[],
    /** "300 of 1,240": a server gives the recordings one by one. */
    onProgress?: (msg: string) => void,
    stop?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; fileName: string; summary: ExportSummary }>;
  /**
   * Move to Anki, once: words become notes of Vuurtoren's type in Anki (cards that came from Anki
   * stay as they are there), reviewed cards get their due date, and with `withHistory`
   * (experimental) the review history and exact intervals too. The profile then switches to
   * Keep using Anki and reads the moved decks. Vuurtoren's own cards are kept, unused.
   */
  moveToAnki(withHistory: boolean, onProgress?: (msg: string) => void): Promise<MoveToAnkiSummary>;
  tuning(): Promise<TuningInfo>;
  /** Train the FSRS parameters on the review history now. */
  optimiseNow(onProgress?: (msg: string) => void): Promise<TuningResult>;
  /** Tune by itself when 30 days or 500 answers have passed; null when nothing was due. */
  autoTune(): Promise<TuningResult | null>;
  /**
   * The latest answer given in Vuurtoren, which Undo takes back when the review screen has none
   * of its own (after a reload or on another day); null when there is none.
   */
  lastReview(): Promise<{ cardId: number; reviewId: string; at: number } | null>;
  /** The starter word levels held. */
  starterLevels(): Promise<StarterLevels>;
  /**
   * Add starter levels as new cards, in order of rank; with `from`, new words start from that
   * level (see `setStarterFrom`). Words already held are skipped. Nothing is marked known.
   */
  /** `onProgress` hears how many words are added so far, of how many. */
  addStarterLevels(
    req: { levels: number[]; from?: number },
    onProgress?: (done: number, total: number) => void,
  ): Promise<StarterAdded>;
  /** New words start from this level: it opens now, and the levels below get no new cards. */
  setStarterFrom(level: number): Promise<void>;
}
