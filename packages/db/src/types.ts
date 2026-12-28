/**
 * Contracts for local persistence: an append-only event log is the source of
 * truth; tables are rebuildable projections. Implemented by packages/db.
 */
import type {
  AnalyzedToken,
  Block,
  CardRating,
  CardReview,
  CardSchedule,
  DayPlan,
  DeckOptions,
  NativeCard,
  OutlineEntry,
  Rung,
  TopicScore,
  WordSteps,
  NativeDeck,
  NativeNote,
  NativeNoteRevision,
  NativeNotetype,
  BookExercise,
  Course,
  ExerciseItem,
  ExerciseKind,
  GrammarHit,
  GrammarPoint,
  Grade,
  ItemRef,
  ItemState,
  LanguageProfile,
  LearnerModel,
  Skill,
  StaircaseState,
  Unit,
  UnitWord,
  WordState,
  StopLevel,
} from "@app/core";
import type { HoldState } from "./cards-hold.js";

/** Minimal SQL driver so the same schema runs on sqlite-wasm (web), node:sqlite (tests), Tauri (later). */
export interface SqlDriver {
  exec(sql: string, params?: readonly SqlValue[]): Promise<Record<string, SqlValue>[]>;
  /** Run `fn` in a transaction (BEGIN/COMMIT, ROLLBACK on throw). */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /**
   * Several statements in one message, one after the other; the rows of the last one. The first
   * that fails ends it, and those before it stay done. Of a driver that has to send each statement
   * to another process.
   */
  execMany?(list: readonly SqlStatement[]): Promise<Record<string, SqlValue>[]>;
  /**
   * Make the projections again from the log, inside the open transaction (`replayLog`). Of a driver
   * that can do it where the database is.
   */
  replay?(counted: boolean): Promise<Replayed>;
}
export type SqlStatement = readonly [sql: string, params: readonly SqlValue[]];

/** What a replay of the log did. */
export interface Replayed {
  /** Events that a projection could not apply, with the reason. */
  failed: { id: string; error: string }[];
  /** Per event its type and the statements it took, when they were counted. */
  counts: [type: string, statements: number][];
}
export type SqlValue = string | number | bigint | Uint8Array | null;

/** One learner-model entry derived from Anki (one per key, strongest evidence already merged). */
export interface AnkiWordEntry {
  key: string;
  state: WordState;
  pKnown: number;
  noteIds: number[];
  decks: string[];
  /** Gloss/translation from the deck (e.g. English field), cleaned text. */
  gloss?: string;
  /** de/het for nouns when the card shows it. */
  article?: string;
  /** Example sentence from the deck's sentence field (first sentence, cleaned). */
  sentence?: string;
  /** English translation of `sentence`, when the note type has one. */
  sentenceTranslation?: string;
  /** The newest Anki review of its cards at sync time (ms). */
  lastReviewMs?: number;
}

/** Where an imported text came from. */
export type TextSource =
  | {
      /** "talk": a Talk conversation saved to Your texts (ref "talk:<conversation id>"). */
      kind: "paste" | "url" | "pdf" | "image" | "talk";
      ref?: string;
    }
  | {
      /** Written by the learner's AI provider (docs/ai.md). Never contains keys. */
      kind: "ai";
      provider: string;
      model: string;
      /** Target words the story was asked to use. */
      targets: string[];
      topic: string;
      /** Grammar topic page id the story features. */
      grammarTopic?: string;
      ref?: string;
    };

export type TextSourceKind = TextSource["kind"];

/** Editable details of a text (TextMetaUpdated). Absent = unchanged; null or "" = cleared. */
export interface TextMetaPatch {
  title?: string | null;
  author?: string | null;
  /** A free source note ("De Opmaat A2, p. 34", "NOS, 3 May"). */
  note?: string | null;
  /** A level tag, e.g. "A2". */
  level?: string | null;
  /** Where the text came from, as JSON the app reads (a news text's date and reports). */
  credit?: string | null;
}

/** A learner shelf: a named collection of texts (see library.ts). */
export interface Shelf {
  id: string;
  name: string;
  /** Texts on the shelf, newest addition first (may include deleted texts). */
  textIds: string[];
  createdAt: number;
}

/** One AI example sentence that passed validation (see SentencesGenerated). */
export interface GeneratedSentence {
  text: string;
  translation?: string;
  /** [start, end) of the target word in `text`, when there is a target lemma. */
  target?: [number, number];
  /** [start, end) spans of the grammar construction (grammar-topic sentences). */
  marks?: [number, number][];
  /** The grammar detector's note (grammar-topic sentences). */
  note?: string;
}

/** Accepted AI sentences for one (key, topic), folded from SentencesGenerated events. */
export interface GeneratedSentenceSet {
  lang: string;
  /** Practice key of the target lemma; "" for grammar-topic-only requests. */
  key: string;
  /** Grammar topic page id, when the sentences were asked to feature one. */
  topic?: string;
  sentences: GeneratedSentence[];
  /** Sentences the validator rejected (summed over requests). */
  rejected: number;
  provider: string;
  model: string;
}

export type AnnotationKind = "highlight" | "bookmark";
export type HighlightColor = "yellow" | "green" | "blue" | "pink" | "purple";

export type AppEvent =
  | {
      type: "TextImported";
      textId: string;
      title: string;
      lang: string;
      source: TextSource;
      content: string;
      /**
       * Headings of the text. Absent: not recorded (a guess is allowed on open); `[]`: no
       * headings, never guess.
       */
      outline?: OutlineEntry[];
      /** The words and characters of a deleted text whose content `compact` emptied. */
      words?: number;
      chars?: number;
    }
  | {
      /**
       * Not written: analyses live in each device's analysis cache (`saveTextAnalysis`),
       * outside the synced log. A log that holds this event fills the cache from it.
       */
      type: "TextAnalyzed";
      textId: string;
      contentHash: string;
      tokens: AnalyzedToken[];
      /** The language server's `analyzerVersion`. Absent in the oldest events. */
      analyzerVersion?: string;
    }
  | {
      /**
       * Grammar constructions found in a text (server `/grammar`), indices and offsets
       * relative to the whole text and its TextAnalyzed tokens. `version` is the client's
       * GRAMMAR_VERSION: hits of an older version are recomputed. Not written, like TextAnalyzed
       * (`saveTextGrammar`).
       */
      type: "TextGrammarDetected";
      textId: string;
      contentHash: string;
      version: number;
      hits: GrammarHit[];
    }
  | { type: "TextDeleted"; textId: string }
  /**
   * The learner edited a text's details (Your texts, reader). Last write wins per field (HLC); null
   * or "" clears a field (a cleared title shows the imported one again).
   */
  | { type: "TextMetaUpdated"; textId: string; patch: TextMetaPatch }
  /** A cover image (blob id, see library.ts) for a text; null goes back to the typographic one. */
  | { type: "TextCoverSet"; textId: string; blobId: string | null }
  /** A learner shelf ("De Opmaat", "News"): a named collection of texts. */
  | { type: "ShelfCreated"; shelfId: string; name: string }
  | { type: "ShelfRenamed"; shelfId: string; name: string }
  | { type: "ShelfDeleted"; shelfId: string }
  /** Texts put on (or taken off) a shelf; a text may be on several shelves. */
  | { type: "ShelfTextAdded"; shelfId: string; textIds: string[] }
  | { type: "ShelfTextRemoved"; shelfId: string; textIds: string[] }
  | { type: "AnkiSnapshotImported"; lang: string; entries: AnkiWordEntry[]; sources: string[] }
  | { type: "WordStateSet"; lang: string; key: string; state: WordState }
  | {
      /** The user clicked "Learn next": the word's new card(s) went to the front of the queue. */
      type: "CardsPrioritized";
      lang: string;
      key: string;
      noteId: number;
      cardIds: number[];
      /** Cards that were suspended and have been unsuspended by this action. */
      unsuspended: number[];
    }
  | {
      /** The user clicked "Mark known": the cards were rescheduled as known in Anki. */
      type: "MarkedKnownInAnki";
      lang: string;
      key: string;
      noteIds: number[];
      cardIds: number[];
    }
  | { type: "WordStateCleared"; lang: string; key: string }
  | { type: "WordLookedUp"; lang: string; key: string; textId: string }
  | {
      /**
       * One reader cloze blank was answered (first answer per blank and page visit). Feeds the
       * word's app evidence; `hinted` = a letter hint was taken first.
       */
      type: "ClozeAnswered";
      lang: string;
      key: string;
      correct: boolean;
      hinted: boolean;
      /** Answer time, ms since epoch. */
      at: number;
    }
  | { type: "NoteAddedToAnki"; lang: string; key: string; noteId: number; deck: string }
  | {
      type: "ReadingProgress";
      textId: string;
      segment: number;
      clozeAccuracy: number | null;
      lookupsPer100: number;
      /**
       * Written by an app that records seen ranges (TextRangeSeen): this page no longer finishes
       * the text, only the seen ranges do. Pages without it (older apps) finish it as before.
       */
      rangesRecorded?: true;
      /**
       * The page was passed without being seen (a scrub, a jump, a fast scroll, Finish): it moves
       * the place, and counts for no stats and no staircase.
       */
      unseen?: true;
    }
  | {
      /**
       * A range of the text's characters stayed on screen for 2 s (`SEEN_MS`) without the
       * learner moving on. Offsets are UTF-16 code units into the content, like `Token.start`;
       * `at` is when the 2 s were up. The union over every device finishes the text at 90%.
       */
      type: "TextRangeSeen";
      textId: string;
      start: number;
      end: number;
      at: number;
    }
  | {
      /**
       * Where the reader is inside a page: `char` is the character offset of the first word on
       * the screen, so another device opens on the same lines. Only the newest per text counts.
       */
      type: "ReadingPlace";
      textId: string;
      segment: number;
      char: number;
    }
  | {
      /** "Mark as not read": the text's pages and place are unread again. Nothing else
       *  (reviews, words, practice) changes. */
      type: "ReadingReset";
      textId: string;
    }
  | {
      /** A highlight or bookmark in a text. Offsets are UTF-16 code units, like `Token.start`;
       *  a bookmark has `start === end` at its paragraph's first char. */
      type: "AnnotationAdded";
      annId: string;
      textId: string;
      kind: AnnotationKind;
      start: number;
      end: number;
      /** The plan segment of `start`; a selection over several sentences keeps the first one. */
      segment: number;
      quote: string;
      color?: HighlightColor;
      note?: string;
    }
  /** "" clears the note. */
  | { type: "AnnotationNoteSet"; annId: string; note: string }
  | { type: "AnnotationColorSet"; annId: string; color: HighlightColor }
  | { type: "AnnotationRemoved"; annId: string }
  | { type: "StaircaseUpdated"; lang: string; state: StaircaseState }
  | {
      /**
       * One practice exercise was answered (never written to Anki). `state` is the
       * new FSRS state of (key, skill), computed by the engine at answer time and stored here so
       * replays are deterministic without the engine. A grammar-session answer (`fromTopic`) has
       * no `state`: it feeds the topic and the Elo replay only, never a word's schedule.
       */
      type: "ExerciseAnswered";
      lang: string;
      key: string;
      skill: Skill;
      kind: ExerciseKind;
      grade: Grade;
      correct: boolean;
      ms: number;
      /** Answer time, ms since epoch. */
      at: number;
      /** Absent exactly when `fromTopic`. */
      state?: ItemState;
      /** The grammar page the exercise was about. */
      topic?: string;
      /**
       * Answered in a grammar topic session: counts for the topic only (event version 2). The
       * second go of a missed one has no `topic`, so it counts for no score.
       */
      fromTopic?: true;
      /**
       * The refs of the day's plan this answer stands for: a grammar lesson's `g:` refs, or the
       * word's own ref in a lesson of more due words.
       */
      planRefs?: ItemRef[];
      /** "Use it": the grammar point the AI saw missed in the sentence. */
      point?: GrammarPoint;
      /** "Use it": other words of yours the sentence used right, and ones it used wrong. */
      used?: string[];
      misused?: string[];
      /**
       * "I said it right": the ids of the misses this answer stands in for, the first one and those
       * of Try again. They count nowhere any more. `at` is the time of the first one. An older app
       * counts all of them.
       */
      corrects?: string[];
    }
  | {
      /**
       * The list of one study day, made at the first look at Today. Several plans of one `lang`
       * and `day` can be in the log; `choosePlan` says which one holds on every device.
       */
      type: "TodayPlanned";
      lang: string;
      /** Start of the study day, ms. */
      day: number;
      /** Start of the next study day, ms. */
      dayEnd: number;
      plan: DayPlan;
    }
  | {
      /** The learner went on to the next lighthouse of the route (spec S38). It never goes back. */
      type: "RouteMovedOn";
      lang: string;
      from: StopLevel;
      to: StopLevel;
      at: number;
    }
  | {
      /**
       * The goals of a lighthouse were seen done (S37). The earliest of a lighthouse holds, so
       * a goal that drops later does not take it away.
       */
      type: "RouteStopReached";
      lang: string;
      stop: StopLevel;
      at: number;
    }
  | {
      /** The sheet of a lighthouse whose goals are done was shown; it shows once (S38). */
      type: "RouteStopSheetSeen";
      lang: string;
      stop: StopLevel;
      at: number;
    }
  | {
      /** A conversation with the AI partner began. Never contains API keys. */
      type: "ConversationStarted";
      conversationId: string;
      lang: string;
      topic: string;
      targetWords: string[];
    }
  | {
      type: "MessageAdded";
      conversationId: string;
      messageId: string;
      role: "user" | "assistant";
      text: string;
      /** Assistant messages: coverage, corrections, new words (see conversations.ts). */
      meta?: Record<string, unknown>;
    }
  | {
      /**
       * AI example sentences for practice (docs/ai.md). Only validated sentences are stored;
       * an empty list records that generation was tried (so it is not repeated every session).
       */
      type: "SentencesGenerated";
      lang: string;
      key: string;
      topic?: string;
      sentences: GeneratedSentence[];
      rejected?: number;
      provider: string;
      model: string;
    }
  | { type: "SettingChanged"; key: string; value: unknown }
  /**
   * An assistant (Claude Code over MCP) suggested a word for Anki. Nothing is written to Anki:
   * the learner confirms it in the Words hub with the normal AddToAnki.
   */
  | {
      type: "WordSuggested";
      lang: string;
      key: string;
      /** Headword as the assistant wrote it, e.g. "de fiets". */
      word: string;
      gloss?: string;
      sentence?: string;
      /** Who suggested it, e.g. "claude-code". */
      by: string;
      /** Optional note, e.g. "from the cycling story". */
      note?: string;
    }
  /** The learner dismissed a suggested word (or added it to Anki). */
  | { type: "WordSuggestionDismissed"; lang: string; key: string }
  /**
   * The language profile: confirmed source decks and destination decks of one
   * language. Replaces the whole profile; last write wins by HLC.
   */
  | { type: "LanguageProfileSet"; profile: LanguageProfile }
  | { type: "CourseImported"; course: Course }
  | { type: "CourseDeleted"; courseId: string }
  /** The full outline of a course (replaces all its units). */
  | { type: "UnitDefined"; courseId: string; units: Unit[] }
  | {
      type: "UnitEdited";
      courseId: string;
      n: number;
      patch: Partial<Pick<Unit, "title" | "pages" | "ankiDecks">>;
    }
  /** All blocks of a course in page order (replaces them); units own the pages they cover. */
  | { type: "BlocksExtracted"; courseId: string; blocks: Block[] }
  /** Recognised exercises of one unit (replaces that unit's exercises). */
  | { type: "BookExerciseExtracted"; courseId: string; unitN: number; exercises: BookExercise[] }
  /**
   * AI exercises made for one unit ("Generate exercises like this unit", docs/ai.md). Only
   * items that passed the language server's checks are stored; they add to earlier ones and
   * are graded by the book checkers. Numbers start at 1001 so they never meet the book's.
   */
  | {
      type: "UnitExercisesGenerated";
      courseId: string;
      unitN: number;
      exercises: BookExercise[];
      rejected: number;
      grammarTopic?: string;
      provider: string;
      model: string;
    }
  | {
      type: "BookExerciseEdited";
      courseId: string;
      unitN: number;
      number: number;
      patch: Partial<Pick<BookExercise, "type" | "instruction" | "items">>;
    }
  | { type: "UnitWordsSet"; courseId: string; unitN: number; words: UnitWord[] }
  | {
      type: "BookExerciseAnswered";
      courseId: string;
      unitN: number;
      number: number;
      item: number;
      answer: string;
      correct: boolean;
      at: number;
      /** Course language; with `keys`, the answer feeds those words' app evidence. */
      lang?: string;
      /** Learner-model keys of the word(s) the item tests (empty or absent: none). */
      keys?: string[];
    }
  /**
   * Native mode: notes and cards entered Vuurtoren (an .apkg file, a move from Anki, or Add to my
   * words), with the note types and decks they need, their review history and their media
   * (file name → blob id). Notes and cards already present are kept as they are; note types
   * and decks are added when missing. Large imports arrive as several events.
   */
  | {
      type: "NativeNotesAdded";
      lang: string;
      origin: "apkg" | "anki" | "vuurtoren";
      notetypes?: NativeNotetype[];
      decks?: NativeDeck[];
      notes: NativeNote[];
      cards: NativeCard[];
      reviews?: CardReview[];
      media?: Record<string, string>;
    }
  /**
   * Native mode: notes taken back out, with their cards and reviews: Undo right after Add to my
   * words. An older app skips it (canApply).
   *
   * A note that took in others stays, unless `merged` names all of them: an older app does not
   * know of the merge and may remove what it sees as a copy. Those notes are in `noteIds` too, so
   * the word also goes from an app that still shows them.
   */
  | {
      type: "NativeNotesRemoved";
      lang: string;
      noteIds: number[];
      merged?: number[];
      /** An Undo: the cards as its answer left them. Changed since, on any device, they stay. */
      was?: CardWas[];
    }
  /**
   * Native mode: notes of the same word made one, with the answers and the content of all of them.
   * It holds the result worked out on one device. An older app skips it (canApply) and keeps the
   * cards apart.
   */
  | { type: "NativeCardsMerged"; lang: string; merges: WordMerge[] }
  /**
   * Native mode: answers given in Anki since the cards came in, from a second import. It holds only
   * the answers that the importing device did not have. A card that went into another one passes
   * them on, and one that is gone stays gone. An older app skips it (canApply).
   */
  | {
      type: "NativeReviewsAdded";
      lang: string;
      origin: "apkg" | "anki";
      reviews: CardReview[];
      schedules: ImportedSchedule[];
      /** Whether these cards are on hold in Anki. Without it, or for a card not in it, nothing changes. */
      holds?: ImportedHold[];
    }
  /**
   * Native mode: what a note lacked, taken from a copy of the same word before the copy goes
   * (merging words held twice). Only empty parts are filled, as the note is when it applies;
   * aliases are added to the note's own. Its cards and their reviews stay as they are.
   */
  | { type: "NativeNotesFilled"; lang: string; notes: { id: number; fill: NativeNoteFill }[] }
  /**
   * Native mode: starter words corrected after they shipped. A note that still has the old
   * English and sentence takes the new text; `reset` also makes its cards new. An older app
   * skips it (canApply).
   */
  | { type: "NativeNotesRevised"; lang: string; notes: NativeNoteRevision[] }
  /**
   * A word's card never reviewed yet becomes the card of one meaning (`bank~bench`): its key,
   * English and sentence change; the card, its deck and place stay. No longer written
   * (a card keeps its meaning); still applied for the logs that hold it.
   */
  | {
      type: "NativeNoteMeaningSet";
      lang: string;
      noteId: number;
      key: string;
      gloss: string;
      /** The sentence it was met in, its word in <b>…</b>, and that sentence's English. */
      sentence?: string;
      sentenceTranslation?: string;
    }
  /**
   * Native mode: Anki word notes made Vuurtoren word notes (Settings → Cards and new words). Each
   * note keeps its id, so its cards and their reviews stay; the note's type and fields are
   * replaced, and its cards move to `deck` (a level, or Rarer words) at `position` in the new queue
   * (the word's rank, so new words come in order of how common they are).
   */
  | {
      type: "NativeNotesConverted";
      lang: string;
      notetypes: NativeNotetype[];
      decks: NativeDeck[];
      notes: NativeNote[];
      cards: { id: number; deck: string; position: number }[];
    }
  /** Native mode: a deck's scheduling options. Last write wins per deck (HLC). */
  | { type: "NativeDeckOptionsSet"; lang: string; deck: string; options: DeckOptions }
  /**
   * Native mode: one card was answered on the review screen. `schedule` is the card after the
   * answer and `previous` the card before it (absent: it was new), so replays and undo need no
   * scheduler.
   */
  | {
      type: "CardReviewed";
      lang: string;
      cardId: number;
      rating: CardRating;
      at: number;
      durationMs: number;
      schedule: CardSchedule;
      previous?: CardSchedule;
      /**
       * Where the answer was given: absent on the review screen; "practice" or "cloze" when a
       * Practice exercise or a reader blank answered the word's due card.
       */
      via?: "practice" | "cloze";
      /**
       * When the next study day starts on the device that answered: the card is not due before
       * it. A replay on another device uses this time, not its own. Absent before 0.5.0.
       */
      notBefore?: number;
      /**
       * "I said it right": the id of the lesson's review this one replaces, in its place and at its
       * time. Answers given to the card since then count after it. Only a review with `via`
       * "practice" is replaced. An older app counts both.
       */
      corrects?: string;
    }
  /**
   * Native mode: the answer recorded by CardReviewed `reviewId` was taken back. When the card
   * was answered again after it (on another device), the card is replayed from its other
   * answers, so those still count.
   */
  | { type: "CardReviewUndone"; lang: string; cardId: number; reviewId: string }
  /**
   * Native mode: cards changed outside a review: marked known, studied first, their memory
   * recomputed with new FSRS parameters, or a due date moved by reading (a word met without a
   * lookup, or looked up) or by a missed check of "I know it" (reason "reading" too). These two say
   * what to do (`memory`, `due`) and are applied to the card as it is then, so they never undo an
   * answer from another device.
   */
  | {
      type: "NativeCardsChanged";
      lang: string;
      /** "undo": an "I know it" taken back (the earlier schedules restored). */
      /** "reverse": English → Dutch cards suspended or back (Settings → Cards and new words). */
      reason: "known" | "first" | "memory" | "reading" | "undo" | "reverse";
      changes: NativeCardChange[];
      /**
       * Reason "undo": "Learn it again". Its answers up to now say nothing about the card any more,
       * also those that an import brings later. An older app ignores it.
       */
      again?: true;
      /** Reason "memory": the FSRS parameters the memory was replayed with. */
      params?: number[];
      /**
       * Reason "known": the mark is applied to the card as it is then and never brings it back
       * sooner. Events without it (0.4.9) are applied as written.
       */
      notSooner?: true;
    }
  /**
   * Native mode: FSRS parameters trained on the learner's reviews (or the defaults). Log loss
   * and RMSE compare the new parameters with the ones they replace, on the same reviews.
   */
  | {
      type: "FsrsParamsSet";
      lang: string;
      params: number[];
      /** Reviews the optimizer trained on. */
      reviews: number;
      /** Answers in the whole history at the time (for "500 new reviews since"). */
      historySize?: number;
      logLoss?: number;
      rmse?: number;
      previousLogLoss?: number;
      previousRmse?: number;
    }
  | {
      /**
       * One finished exam-preparation session: a practice round or a timed mock
       * exam of one part. Scores only; spoken audio is never stored.
       */
      type: "ExamAttempt";
      lang: string;
      /** Exam bank id, e.g. "nl-a2". */
      exam: string;
      /** "lezen" | "luisteren" | "schrijven" | "spreken" | "knm". */
      part: string;
      mode: "exam" | "practice";
      /** What was taken: "set:1", "theme:wonen", "task:sc-1-02", "ai". */
      setId: string;
      correct: number;
      total: number;
      /** Estimated pass mark (points) for `total`. */
      passMark: number;
      durationMs: number;
      at: number;
      /** Ids of the items answered wrongly or not ticked. */
      missed?: string[];
      /** Words worth learning from what went wrong (lemma keys). */
      words?: string[];
    };

/** Native mode: one change to a card outside a review (see NativeCardsChanged). */
export interface NativeCardChange {
  cardId: number;
  /** New schedule; null makes the card new again. Absent = unchanged. */
  schedule?: CardSchedule | null;
  suspended?: boolean;
  /** New place in the new queue. */
  position?: number;
  /**
   * Reading or a missed check moves a review card's due date, judged on the card as it is when
   * applied, and only while its last answer is still `lastReview` (an answer given since wins):
   * "later" moves a card due before `dayEnd` to `at` + `days`; "now" makes a card due after `dayEnd`
   * due at `at`.
   */
  due?: { to: "later" | "now"; at: number; days: number; dayEnd: number; lastReview: number };
  /**
   * New stability and difficulty (the card's answers replayed with the event's `params`). Only
   * the memory changes, never the due date, and only while the card's last answer is still
   * `lastReview` and those parameters are in use.
   */
  memory?: { stability: number; difficulty: number; lastReview: number };
  /**
   * The cards merged into this one that `memory` or an undo's `schedule` counts in. On a card that
   * took in others too (or without this, from an older app), such a change is from before the
   * merge and does not replace what the merge made.
   */
  merged?: number[];
  /** An Undo: the card as its answer left it. Changed since, on any device, it stays. */
  was?: CardWas;
}

/** What an Undo compares, on the device that writes it and on each one that reads it. */
export interface CardWas {
  cardId: number;
  schedule: CardSchedule | null;
  suspended: boolean;
  /** Compared only on a card without a schedule. */
  position: number;
}

/** An open word suggestion (see `suggestedWords`). */
export interface SuggestedWord {
  lang: string;
  key: string;
  word: string;
  gloss?: string;
  sentence?: string;
  by: string;
  note?: string;
  /** Event id of the latest suggestion (ULID, time-sortable). */
  id: string;
}

/**
 * Every event type this app version understands, with the version of its payload (checked
 * against `AppEvent` at compile time). Raise a type's version when its payload changes in a way
 * an older app would misread: older apps then keep such events without applying them, until
 * they are updated.
 */
export const EVENT_VERSIONS = {
  TextImported: 1,
  TextAnalyzed: 1,
  TextGrammarDetected: 1,
  TextDeleted: 1,
  TextMetaUpdated: 1,
  TextCoverSet: 1,
  ShelfCreated: 1,
  ShelfRenamed: 1,
  ShelfDeleted: 1,
  ShelfTextAdded: 1,
  ShelfTextRemoved: 1,
  AnkiSnapshotImported: 1,
  WordStateSet: 1,
  CardsPrioritized: 1,
  MarkedKnownInAnki: 1,
  WordStateCleared: 1,
  WordLookedUp: 1,
  ClozeAnswered: 1,
  NoteAddedToAnki: 1,
  ReadingProgress: 1,
  ReadingPlace: 1,
  ReadingReset: 1,
  TextRangeSeen: 1,
  AnnotationAdded: 1,
  AnnotationNoteSet: 1,
  AnnotationColorSet: 1,
  AnnotationRemoved: 1,
  NativeNoteMeaningSet: 1,
  StaircaseUpdated: 1,
  // 2: a grammar-session answer (`fromTopic`) has no `state`; an older app keeps it unapplied.
  ExerciseAnswered: 2,
  ConversationStarted: 1,
  MessageAdded: 1,
  SentencesGenerated: 1,
  SettingChanged: 1,
  WordSuggested: 1,
  WordSuggestionDismissed: 1,
  LanguageProfileSet: 1,
  TodayPlanned: 1,
  RouteMovedOn: 1,
  RouteStopReached: 1,
  RouteStopSheetSeen: 1,
  CourseImported: 1,
  CourseDeleted: 1,
  UnitDefined: 1,
  UnitEdited: 1,
  BlocksExtracted: 1,
  BookExerciseExtracted: 1,
  UnitExercisesGenerated: 1,
  BookExerciseEdited: 1,
  UnitWordsSet: 1,
  BookExerciseAnswered: 1,
  ExamAttempt: 1,
  NativeNotesAdded: 1,
  NativeNotesRemoved: 1,
  NativeNotesFilled: 1,
  NativeNotesRevised: 1,
  NativeNotesConverted: 1,
  NativeCardsMerged: 1,
  NativeReviewsAdded: 1,
  NativeDeckOptionsSet: 1,
  CardReviewed: 1,
  CardReviewUndone: 1,
  // 2: memory and reading changes carry `memory` / `due` instead of a whole schedule.
  NativeCardsChanged: 2,
  FsrsParamsSet: 1,
} as const satisfies Record<AppEvent["type"], number>;

export const EVENT_TYPES: ReadonlySet<string> = new Set(Object.keys(EVENT_VERSIONS));

/**
 * The payload version an event is written at: an `ExerciseAnswered` is 2 only for a topic
 * answer, so older apps still apply plain word answers.
 */
export function eventVersion(event: AppEvent): number {
  if (event.type === "ExerciseAnswered") return event.fromTopic ? 2 : 1;
  return EVENT_VERSIONS[event.type];
}

/** True when this app version can apply an event of `type` at payload version `v`. */
export function canApply(type: string, v: number): boolean {
  const known = (EVENT_VERSIONS as Record<string, number>)[type];
  return known !== undefined && v <= known;
}

/** Stored course with its outline. */
export interface CourseRecord extends Course {
  units: Unit[];
}

/** The latest answer to one item of a book exercise. */
export interface BookAnswerRecord {
  unitN: number;
  number: number;
  item: number;
  answer: string;
  correct: boolean;
  at: number;
}

/** Item-level helper type re-exported for consumers that edit items. */
export type { ExerciseItem as BookExerciseItem };

/** An event as it travels between devices: the log row with its payload. */
export interface SyncEvent {
  id: string;
  deviceId: string;
  hlc: string;
  /** Wall-clock ms the event was appended on its device. */
  createdAt: number;
  /** Payload version (see `EVENT_VERSIONS`). */
  v: number;
  event: AppEvent;
}

export interface StoredEvent {
  /** ULID: time-sortable, unique across devices. */
  id: string;
  deviceId: string;
  /** Hybrid logical clock "<ms>-<counter>-<deviceId>" for cross-device ordering. */
  hlc: string;
  event: AppEvent;
}

export interface TextSummary {
  id: string;
  title: string;
  lang: string;
  sourceKind: TextSourceKind;
  /** Where the text came from: URL, file name, "course:<id>:<unit>", "talk:<id>"… */
  sourceRef?: string;
  createdAt: number;
  wordCount: number;
  analyzed: boolean;
  lastSegment: number;
  /**
   * The place inside a page (ReadingPlace): the page and the character offset of the first word
   * on the screen. Absent when its page, or a later one, was finished after the place was saved.
   */
  place?: { segment: number; char: number };
  /** When it was last read on any device (its newest page or place, synced). */
  readAt?: number;
  /** When its seen ranges first covered 90% of its characters (`finishedAt`), on any device. */
  finishedAt?: number;
  /** The share of its characters seen (TextRangeSeen, every device); absent before any. */
  seenShare?: number;
  /** Pages were recorded by an app that records seen ranges: those tell how much was read. */
  rangesRecorded?: true;
  /**
   * The next page to read by the pages of apps without seen ranges: a text read to its end
   * before them stays finished. Absent when there are none.
   */
  legacySegment?: number;
  /** The title as imported, when the learner renamed the text (`title` is the edited one). */
  importedTitle?: string;
  author?: string;
  /** Source note set by the learner. */
  note?: string;
  /** Level tag set by the learner, e.g. "A2". */
  level?: string;
  /** Where the text came from, as JSON (TextMetaPatch.credit). */
  credit?: string;
  /** Blob id of the saved cover image (TextCoverSet). */
  coverId?: string;
}

/** A range of a text's characters seen for 2 s (TextRangeSeen), from any device. */
export interface SeenRange {
  textId: string;
  start: number;
  end: number;
  /** When the 2 s were up, ms since epoch. */
  at: number;
}

/** A range that was read, with the words and characters its text had. */
export interface ReadRange extends SeenRange {
  words: number;
  chars: number;
}

/** A text with seen ranges, from every device. It can be deleted since. */
export interface TextSeen {
  textId: string;
  level: string | null;
  sourceRef: string | null;
  words: number;
  /** UTF-16 units, as the ranges count them. */
  chars: number;
  /** The share of its characters that was seen, since the last Mark as not read. */
  share: number;
  /** When its ranges first covered 90% of its characters. */
  finishedAt: number | null;
}

/** A highlight or bookmark, as projected from the Annotation events. */
export interface Annotation {
  annId: string;
  textId: string;
  kind: AnnotationKind;
  start: number;
  end: number;
  segment: number;
  quote: string;
  color?: HighlightColor;
  note?: string;
  createdAt: number;
}

export interface StoredText extends TextSummary {
  content: string;
  /** Headings from the import; undefined when none were recorded (TextImported.outline). */
  outline?: OutlineEntry[];
  tokens: AnalyzedToken[] | null;
  /** Analyzer version of `tokens` (null/absent: unknown, analysed before versions existed). */
  analyzerVersion?: string | null;
  /** When `tokens` were made (ms; 0: unknown), see `analyzerSeen`. */
  analyzedAt?: number;
}

/** The parts of a note a merge can fill in (NativeNotesFilled). */
export interface NativeNoteFill {
  article?: string;
  gloss?: string;
  sentence?: string;
  sentenceTranslation?: string;
  audio?: string;
  sentenceAudio?: string;
  aliases?: string[];
}

/** Cards of one direction that become one (NativeCardsMerged). */
export interface CardMerge {
  card: number;
  /** The cards whose answers go to `card`. */
  from: number[];
  /**
   * `card` and then each of `from` as they were when this was worked out; null for a new card. When
   * one of them is different by the time the event applies (an answer, an Undo, a mark, a tuning),
   * `schedule` is worked out again.
   */
  before: ({ lastReview: number; due: number; stability: number } | null)[];
  /** The schedule of `card` after it; null when it is new. */
  schedule: CardSchedule | null;
  /** On hold after it: only when all of the studied cards were, or all when none was studied. */
  suspended: boolean;
}

/** What Anki has for a card with new answers (NativeReviewsAdded). */
export interface ImportedSchedule {
  card: number;
  /** The memory from its answers in Anki, and the due date that Anki gave it. */
  schedule: CardSchedule;
  /**
   * Set when Anki has every answer that the card here had: the card as it was, null for a new one,
   * and its number of answers. While it is still so, `schedule` holds as it is. Otherwise the
   * schedule is worked out from the answers of both.
   */
  before?: { lastReview: number; due: number; stability: number; answers: number } | null;
}

/** The hold of a card in Anki (NativeReviewsAdded). */
export interface ImportedHold {
  card: number;
  suspended: boolean;
  /** Its newest answer in Anki; absent for a new card. What an older file says is not applied. */
  last?: number;
}

/** A card that goes to the note that stays, which has no card of that direction. */
export interface CardMove {
  card: number;
  note: number;
}

/** One word held by two or more notes: the note that stays, and what it gets. */
export interface WordMerge {
  keep: number;
  from: number[];
  fill: NativeNoteFill;
  /** What the others say differently and `keep` does not have yet, to add to its own `more`. */
  more: NonNullable<NativeNote["more"]>;
  /** Tags of the others that `keep` does not have. */
  tags?: string[];
  cards: CardMerge[];
  moves: CardMove[];
}

/** The notes and cards that took in others: which ones went into each. */
export interface NativeMerged {
  notes: Map<number, number[]>;
  cards: Map<number, number[]>;
}

/** English → Dutch cards: the words that could get one, and the ones there are. */
export interface NativeReverse {
  /** A learned word of Vuurtoren's own type without its English → Dutch card, and its first card. */
  missing: { note: NativeNote; cardId: number; deck: string; position: number }[];
  /** `held`: the setting put it on hold, not the learner in Anki. */
  cards: { id: number; suspended: boolean; held?: true }[];
}

/** A word's note with how it came in and its answers (nativeWordNotes, for merging). */
export interface NativeWordNote {
  note: NativeNote;
  /** "vuurtoren" (starter words, Add to my words), "apkg" or "anki". */
  origin: string;
  /** Answers on its cards. */
  reviews: number;
}

export interface WordInfo {
  key: string;
  state: WordState;
  pKnown: number;
  source: "anki" | "app";
  gloss?: string;
  article?: string;
  /** The sentence on its card, in Vuurtoren or in Anki (and its English translation). */
  sentence?: string;
  sentenceTranslation?: string;
  /**
   * Where the word stands in `sentence`, [start, end): of a meaning met while reading, and of a card
   * in Vuurtoren that marks it. Starter cards leave it out, because the starter list has it.
   */
  sentenceHighlight?: [number, number];
  decks: string[];
  lookups: number;
  /** When the word was last tapped (ms); absent if never, or before this was recorded. */
  lastLookupAt?: number;
  /** The newest Anki review of its cards as of the last sync (ms). */
  ankiLastReview?: number;
  addedNoteId?: number;
  /** Anki notes behind this word (snapshot notes, plus a note the app added). */
  noteIds: number[];
  /** "Learn next" was used on this word. */
  prioritized?: boolean;
  /** The word was marked known in Anki from the app (a manual override). */
  markedKnownInAnki?: boolean;
  /** A manual state (set in the app) currently overrides Anki's. */
  overridden?: boolean;
  /** Answers given in Vuurtoren (practice, reader clozes, book exercises). */
  evidence?: { correct: number; wrong: number; lastAt: number };
  /** App evidence alone made this word "learning": shown as "Learning (in Vuurtoren)". */
  appLearning?: boolean;
}

/** Grammar hits stored for one text (TextGrammarDetected). */
export interface TextGrammar {
  textId: string;
  version: number;
  hits: GrammarHit[];
}

/** One sentence of a text, as a language server sees it (`TextExtras`). */
export interface TextExtraSentence {
  /** The sentence's index (`AnalyzedToken.sent`). */
  sent: number;
  /** Its English (see `source`). */
  english: string;
  /** Who made the English; absent in extras made before 0.4.8, which are offline. */
  source?: { kind: "offline" | "ai"; model: string };
  /** Word pairs: `nl` = word indices within the sentence, `en` = English token indices. */
  pairs: { nl: number[]; en: number[]; confidence: number }[];
  /**
   * A word's English in this sentence: [token index, English, confidence 0–1]. English null:
   * the server was asked and had none (bundle format 2), so a phone doesn't ask again.
   */
  align: [number, string | null, number][];
  /**
   * `contentHash` of the sentence's Dutch, for AI English stored without words (an older
   * server): a newer analysis keeps that English only for the same Dutch.
   */
  nlHash?: string;
}

/**
 * What a language server says about each sentence of a text: made once on a device that has
 * one, kept in the analysis cache, and sent to the other devices in the text's bundle. Valid
 * for the text's content and the analysis (`analyzerVersion`) it indexes.
 */
export interface TextExtras {
  textId: string;
  contentHash: string;
  analyzerVersion: string | null;
  madeAt: number;
  sentences: TextExtraSentence[];
  /** The translation model that made the English ("opus-mt-nl-en"); absent in older extras. */
  mtModel?: string;
  /** Who made the sentences' English; absent in extras made before 0.4.8. */
  englishBy?: "offline" | "offline+ai";
  /**
   * Meanings the language server built from a word's parts (compounds, derivations), by lemma:
   * a phone's dictionary pack has none of these. The server's `/gloss` entries, as they came.
   */
  glosses?: Record<string, ExtrasGloss[]>;
}

/** A `/gloss` entry built from a word's parts (mirrors the NLP client's GlossEntry). */
export interface ExtrasGloss {
  pos: string;
  article: string | null;
  glosses: string[];
  compound?: boolean;
  origin?: "derivation" | "compound";
  formed?: string;
  parts?: { part: string; gloss: string | null }[];
}

/** A text's analysis as it stands on this device, for its bundle (sync/engine.ts). */
export interface TextAnalysisState {
  textId: string;
  contentHash: string;
  analyzerVersion: string | null;
  analyzedAt: number;
  /** Grammar version of the stored hits, or null. */
  grammar: number | null;
  /** When the extras were made, or null. */
  extrasAt: number | null;
}

/** A text's analysis, grammar hits and extras together, as they travel between devices. */
export interface TextBundle {
  textId: string;
  contentHash: string;
  analyzerVersion: string | null;
  analyzedAt: number;
  tokens: AnalyzedToken[];
  grammar: { version: number; hits: GrammarHit[] } | null;
  extras: Omit<TextExtras, "textId" | "contentHash" | "analyzerVersion"> | null;
}

/** One learning event, as listed by `activity` (Progress). */
export interface ActivityEntry {
  /**
   * Pages read, exercises answered (in Practice or as a reader cloze), words added to Anki and
   * native cards reviewed in Vuurtoren.
   */
  kind: "page" | "exercise" | "added" | "review";
  at: number;
}

/** One answered exercise, as listed by `practiceLog`. */
export interface PracticeLogEntry {
  key: string;
  skill: Skill;
  kind: ExerciseKind;
  grade: Grade;
  correct: boolean;
  ms: number;
  at: number;
  /** Answered in a grammar topic session (no schedule). */
  fromTopic?: true;
}

/** One ExamAttempt as stored (see exam.ts). */
export interface ExamAttemptRecord {
  id: string;
  exam: string;
  part: string;
  mode: "exam" | "practice";
  setId: string;
  correct: number;
  total: number;
  passMark: number;
  durationMs: number;
  at: number;
  missed: string[];
  words: string[];
}

/** Native mode: a deck with its options and card counts. */
export interface NativeDeckSummary extends NativeDeck {
  total: number;
  /** Cards never answered. */
  fresh: number;
  /** Reviewed cards (learning and review) due now. */
  due: number;
  suspended: number;
}

/** Native mode: a card with everything the review screen needs. */
export interface NativeCardView {
  card: NativeCard;
  note: NativeNote;
  notetype: NativeNotetype;
  /** Where the note came from: "vuurtoren" (made here), "apkg" or "anki". */
  origin: string;
  options: DeckOptions;
  /** When the card was last made new again (`nativeCard` only). */
  again?: number;
}

/** Native mode: a card of a word (`nativeKeyCards`). */
export interface NativeKeyCard {
  key: string;
  card: NativeCard;
  options: DeckOptions;
  /** Answered since the start of the study day. */
  answeredToday: boolean;
}

/** Native mode: everything of some decks, for an export (`nativeCollection`). */
export interface NativeCollection {
  notetypes: NativeNotetype[];
  decks: { name: string; options: DeckOptions }[];
  notes: NativeNote[];
  cards: NativeCard[];
  /** The review history of these cards, oldest first. */
  reviews: CardReview[];
  /** Media files held (name → blob id); the export keeps the ones its notes use. */
  media: Record<string, string>;
}

/** Native mode: the cards of one review session, in order, and what is left today. */
/**
 * More than today's cards, as Anki's custom study does: `new` new cards beyond the decks' daily
 * limits (in deck order), or `learning` cards already learned, reviewed ahead of their date.
 */
export interface QueueExtra {
  kind: "new" | "learning" | "due";
  count: number;
  /**
   * `due`: the cards of the words that are due after Today's list. `new`: these new cards, and not
   * the next ones by position.
   */
  ids?: readonly number[];
}

export interface NativeQueue {
  /** Due (re)learning and review cards first, then today's new cards. */
  cards: NativeCardView[];
  /** All available cards in the current pass, including those beyond the loaded batch. */
  remaining?: number;
  /** Near-term learning steps that wait until the current pass clears. */
  waiting?: number;
  /** Reviewed cards due now. */
  due: number;
  /** New cards still allowed today. */
  fresh: number;
  /** When the next card not due yet becomes due (a learning step, tomorrow's reviews). */
  nextDue: number | null;
}

/** The queue of a Review run, from the day's list. */
export interface NativePlannedQueue extends NativeQueue {
  /**
   * Cards of this run in a step that ends within 20 minutes: the ready ones and those that came
   * early, which are in `cards` too, and `waiting`.
   */
  steps: number;
}

/** An answer to a card, with the card before it. */
export interface PastReview extends CardReview {
  /** Only for an answer given in Vuurtoren, and not for one from before a merge. */
  before?: CardSchedule;
}

/** Native mode: the queue's counts without its cards (the Words badge). */
export type NativeQueueCounts = Omit<NativeQueue, "cards" | "remaining">;

/** A plan that holds, and what came in after it was made. */
export interface HeldPlan {
  plan: DayPlan;
  /** Which plan it is: another one when it was made again. */
  id: string;
  /**
   * The place in this device's log of the newest event from before the plan's day that arrived
   * after the plan, or null: the plan was made without it.
   */
  late: number | null;
}

/** An answer given to a card in Vuurtoren. */
export interface CardAnswer {
  cardId: number;
  at: number;
  rating: number;
  ms: number;
  via?: "practice" | "cloze";
}

/** An answer to an exercise, with what it is about. */
export interface GivenAnswer {
  key: string;
  skill: Skill;
  at: number;
  ms: number;
  /** The answer was wrong. */
  wrong?: true;
  fromTopic?: true;
  topic?: string;
  planRefs?: ItemRef[];
}

/**
 * How a word was answered on its flashcards: on Review, in a text's blanks and, by an app before
 * 0.5.3, in a lesson. A word was remembered on a study day that has a right answer and no Again.
 * Right are Hard, Good and Easy on a flashcard, and Good and Easy in a blank or a lesson. A day that
 * began with a miss in a lesson or an answer with a hint does not count either. "I know it", a
 * review taken back and the answers before "Learn it again" are no answers.
 */
export interface Remembered {
  /** The study days it was remembered on. */
  rightDays: number;
  /** The time of the first answer on the second of them; null before that. */
  reachedAt: number | null;
  /** The first and the last answer, also Again. */
  firstAt: number;
  lastAt: number;
  /** The last Again; null when there is none. */
  again: number | null;
}

/** The text id of a `WordLookedUp` in a lesson. */
export const LESSON_LOOKUP = "lesson";

/** What one study day held. A day with only other activity (a Talk message) has zeros. */
export interface StudyDay {
  /** Start of the study day (4:00 local), ms. */
  day: number;
  /** Graded answers: exercises, grammar, exam questions and course exercises. */
  answers: number;
  /** Answers on the Review screen, without the ones taken back. */
  reviews: number;
  /** Pages read. */
  pages: number;
}

/** When something is due, and its last answer. */
export interface Due {
  due: number;
  lastReview: number;
}

/** What was practiced of some cards and words, oldest first. */
export interface PracticeHistory {
  /**
   * `own`: given in Vuurtoren. `before`: the schedule the answer found, absent for a new card, an
   * answer from Anki and one from before a merge.
   */
  reviews: { cardId: number; at: number; own: boolean; before?: Due }[];
  /** Exercise answers, not those of grammar topics. `after`: the schedule the answer left. */
  answers: { key: string; skill: Skill; at: number; after?: Due }[];
  /** The plan refs that answers carried. */
  planRefs: { at: number; refs: ItemRef[] }[];
  /**
   * When each word was marked "I know it" (`known`), and when that mark went: by Undo, a missed
   * check or another state. The newest mark a word still has comes before all of these, as the one
   * entry of a word added as known.
   */
  marks: { key: string; at: number; known: boolean }[];
}

/** The newest use of each part that the learner opens by choice, on any device. */
export interface LastUsed {
  /** `part` as in `ExamAttempt`: "lezen" and so on. */
  exam: { part: string; at: number } | null;
  /** When the last conversation began. */
  talk: number | null;
  /** The last answer in a topic session that was not the day's own grammar. */
  topic: { topic: string; at: number } | null;
}

/** A card without its text. No `schedule`: never answered. */
export interface NativeCardFacts {
  id: number;
  key: string | null;
  deck: string;
  suspended: boolean;
  schedule?: CardSchedule;
}

export interface NativeDayPlan {
  /** Today's card ids, in study order. */
  ids: number[];
}

/** Native mode: the live state of a note's cards, shaped like @app/anki NoteCardStatus. */
export interface NativeNoteStatus {
  noteId: number;
  deck: string;
  cards: {
    cardId: number;
    type: "new" | "learning" | "review" | "relearning";
    suspended: boolean;
    buried: boolean;
    /** A new card that stands before the others: put first with Learn, or of a saved word. */
    front?: boolean;
    intervalDays: number;
    dueText?: string;
  }[];
}

/** Native mode: the FSRS parameters in use (FsrsParamsSet), or null for the defaults. */
export interface FsrsParamsRecord {
  params: number[];
  reviews: number;
  historySize?: number;
  /** When they were set (ms). */
  at: number;
  logLoss?: number;
  rmse?: number;
  previousLogLoss?: number;
  previousRmse?: number;
}

/** When something was asked for: the clock of the log then, and the time in ms. */
export interface Press {
  hlc: string;
  at: number;
}

/** Repository API used by apps (web/desktop/extension). */
export interface Repository {
  /**
   * A newer app sent events this version keeps but cannot apply. Gone at the first start that
   * understands every event.
   */
  hasNewerEvents(): Promise<boolean>;
  /**
   * With `press`, the event has the time of a press on an earlier page. When the log has later ones,
   * a replay is noted: `importEvents([])` does it, once for all of them.
   */
  append(event: AppEvent, press?: Press): Promise<StoredEvent>;
  /** Append the events in order, in one transaction: all of them go in, or none. */
  appendAll(events: readonly AppEvent[]): Promise<StoredEvent[]>;
  listTexts(options?: {
    includeCoverSample?: boolean;
  }): Promise<(TextSummary & { coverSample?: string })[]>;
  getText(id: string): Promise<StoredText | null>;
  /**
   * Merged learner model for a language: Anki snapshot overlaid with app word-state events. With
   * `own`, from Vuurtoren's own cards whatever the profile says, for words that are moving in.
   */
  learnerModel(lang: string, opts?: { own?: boolean }): Promise<LearnerModel>;
  word(lang: string, key: string): Promise<WordInfo | null>;
  words(
    lang: string,
    opts?: {
      state?: WordState;
      limit?: number;
      offset?: number;
      /** case-insensitive key prefix */ query?: string;
      /** Keys, states and pKnown only, without reading the notes' text (no gloss or decks). */
      statesOnly?: boolean;
    },
  ): Promise<WordInfo[]>;
  staircase(lang: string): Promise<StaircaseState | null>;
  /** FSRS state of every practised (key, skill) pair of a language. */
  /**
   * Words whose own card (the app's cards) was reviewed since `since` (ms) on the Review screen;
   * answers that came from practice or a reader blank don't count. Practice leaves these out
   * until the next day (algorithms.md 5.7.2).
   */
  cardReviewedKeys(lang: string, since: number): Promise<string[]>;
  /**
   * Every practice answer, oldest first (the Elo replay, algorithms.md 5.7.3); with `key`, those
   * of that word only.
   */
  practiceAnswers(
    lang: string,
    key?: string,
  ): Promise<
    {
      key: string;
      kind: string;
      result: number;
      at: number;
      point?: string;
      topic?: string;
      fromTopic?: true;
    }[]
  >;
  /** When each word and skill comes back, for the day's plan: `practiceItems` with less to read. */
  practiceDue(
    lang: string,
  ): Promise<Pick<ItemState, "key" | "skill" | "due" | "lastReview" | "stability">[]>;
  /** The practice schedule of every word and skill, or of `keys` only. */
  practiceItems(lang: string, keys?: readonly string[]): Promise<ItemState[]>;
  /**
   * The plan that holds for the study day starting at `day`, or null. In every plan read here,
   * refs this app cannot read are left out.
   */
  todayPlan(lang: string, day: number): Promise<DayPlan | null>;
  /** The plan whose window holds `now`; of two, the one with an answer, then the latest day. */
  planAt(lang: string, now: number): Promise<HeldPlan | null>;
  /**
   * The plans that hold for the days from `sinceDay` on, oldest first. With `days`, only those of
   * these days, also when the day began in another time zone (at most 12 hours apart).
   */
  todayPlans(lang: string, sinceDay: number, days?: readonly number[]): Promise<DayPlan[]>;
  /** The moves on along the route, oldest first, in the same order on every device. */
  routeMoves(lang: string): Promise<{ from: StopLevel; to: StopLevel; at: number }[]>;
  /** The lighthouses reached, each with the first time its goals were seen done. */
  routeReached(lang: string): Promise<Partial<Record<StopLevel, number>>>;
  /** The lighthouses whose sheet was shown, on any device. */
  routeSheetsSeen(lang: string): Promise<Set<StopLevel>>;
  /** How cards and words were practiced, to tell how they stood on a day that is over. */
  practiceHistory(
    lang: string,
    of: {
      cards: readonly number[];
      keys: readonly string[];
      /** For `planRefs`; the reviews and answers are all there. */
      since: number;
    },
  ): Promise<PracticeHistory>;
  /** The plans of the `n` newest planned days before `day`, oldest first. */
  lastPlansBefore(lang: string, day: number, n: number): Promise<DayPlan[]>;
  /**
   * The study day the learner started on 0.5.0, the earliest one any device wrote, or null.
   * Rules about what came before go by it, with a day plan or without one.
   */
  startDay(lang: string): Promise<number | null>;
  /**
   * Answers with a grammar topic, by time and then event id: topic session answers, and word
   * answers whose exercise is about a grammar page. A right answer with a hint is right. With
   * `after`, only those later than it, and with `before` those earlier.
   */
  topicAnswers(
    lang: string,
    after?: number,
    before?: number,
  ): Promise<{ topic: string; correct: boolean; at: number }[]>;
  /**
   * The last exam attempt, conversation and grammar topic, each with its time. With `until`, the
   * last by that time.
   */
  lastUsed(lang: string, until?: number): Promise<LastUsed>;
  /** Words marked "I know it" and not taken back, with the time of the newest mark, oldest first. */
  knownMarks(lang: string): Promise<{ key: string; at: number }[]>;
  /**
   * Words whose mark or card was moved from `since` up to `until`: "I know it" and what takes it
   * back, ignored or not any more, and a card that got another date without an answer.
   */
  wordsMoved(lang: string, since: number, until: number): Promise<Set<string>>;
  /** Words that are ignored, with the time they were. */
  ignoredMarks(lang: string): Promise<{ key: string; at: number }[]>;
  /**
   * The days whose list was seen finished on any device (SettingChanged `done:<lang>:<day>`), by
   * the start each had there, oldest first.
   */
  doneDays(lang: string): Promise<number[]>;
  /** Cards reviewed from `since` up to `until`, on the Review screen or in a lesson. */
  reviewedCardIds(lang: string, since: number, until: number): Promise<number[]>;
  /**
   * The answers given to cards in Vuurtoren from `since` up to `until`, oldest first. `via` says
   * that a lesson or a reader blank gave it, not the Review screen.
   */
  cardAnswers(lang: string, since: number, until: number): Promise<CardAnswer[]>;
  /** The plan refs carried by answers given from `since` up to `until`. */
  planRefsAnswered(lang: string, since: number, until: number): Promise<Set<ItemRef>>;
  /**
   * When the learner was last active in Vuurtoren on any device (before `before`, when given): a
   * graded answer, a card review, reading (a seen range or page), an exam attempt, a course
   * exercise or their own Talk message.
   */
  lastActiveAt(lang: string, before?: number): Promise<number | null>;
  /** The answers given from `since` up to `until`, by time and then event id. */
  answersBetween(lang: string, since: number, until: number): Promise<GivenAnswer[]>;
  /**
   * The words with a graded answer or a card review in Vuurtoren from `since` up to `until`, in
   * order. A meaning (`bank~bench`) is its word, and answers in grammar topics are left out.
   */
  wordsPracticed(lang: string, since: number, until: number): Promise<string[]>;
  /** The time of the last exercise answered; null when there is none. */
  lastAnswerAt(lang: string): Promise<number | null>;
  /** The study days with an answer before `before`, newest first, at most `n`. */
  answerDays(lang: string, before: number, n: number): Promise<number[]>;
  /**
   * The highest rung each word has passed (`passedRung`), of `keys` when given; a word that passed
   * none is left out. Two days in `remembered` count as Understand. Here and in `rungsBefore`, a
   * word has the answers of the words merged into it, and is asked by the name it has now.
   */
  passedRungs(lang: string, keys?: readonly string[]): Promise<Map<string, Rung>>;
  /**
   * Each word with an answer in an exercise or on its card, by key: when it was first answered,
   * right or wrong, and when it passed each rung, counted as in `passedRungs`.
   */
  wordSteps(lang: string): Promise<WordSteps[]>;
  /**
   * How each word was answered on its cards, of `keys` when given (the names they have now). A word
   * without an answer is left out, and with words in Anki every word is.
   */
  remembered(lang: string, keys?: readonly string[]): Promise<Map<string, Remembered>>;
  /**
   * For the pace of the flashcards: the different cards answered on the Review screen and the time
   * of all their answers (each at most 60 s), on the study days with any before `before`, newest
   * first, at most `days`.
   */
  cardPaceDays(
    lang: string,
    before: number,
    days: number,
  ): Promise<{ cards: number; ms: number }[]>;
  /**
   * On how many study days each of `keys` was right in an exercise of each rung, and the last of
   * them, lowest rung first. The answers on cards are in `remembered`.
   */
  rungDays(
    lang: string,
    keys: readonly string[],
  ): Promise<Map<string, { rung: Rung; rightDays: number; lastDay: number }[]>>;
  /**
   * The rung of the hardest right answer of each of `keys` before `before` (null: of all), as a learner
   * keeps from before the start day. Answers with a hint count, grammar topic answers do not.
   */
  rungsBefore(
    lang: string,
    before: number | null,
    keys: readonly string[],
  ): Promise<Map<string, Rung>>;
  /** The score of each topic with an answer, as `topicScore` gives it at `now`. */
  topicScores(lang: string, now: number): Promise<Record<string, TopicScore>>;
  /** The study days with any activity from `sinceDay` on, oldest first. */
  studyDays(lang: string, sinceDay: number): Promise<StudyDay[]>;
  /**
   * For `paceOf`: the answer times (each at most 60 s) and the items done on the study days with
   * lesson items before `before`, newest first, at most `n`.
   */
  paceDays(lang: string, before: number, n: number): Promise<{ ms: number; items: number }[]>;
  /** How many answers each skill has, without those of grammar topics. */
  skillAnswers(lang: string): Promise<Map<Skill, number>>;
  /** Newest-first answers (ExerciseAnswered events), at most `limit`. */
  practiceLog(lang: string, limit: number): Promise<PracticeLogEntry[]>;
  /** Pages read, exercises answered and words added since `sinceMs` (any language), oldest first. */
  activity(sinceMs: number): Promise<ActivityEntry[]>;
  /** Stored grammar hits of a text (null when none are stored for its current content). */
  textGrammar(textId: string): Promise<TextGrammar | null>;
  /** Where the grammar found in the analyzed texts is: the start of each hit. */
  grammarPlaces(): Promise<{ textId: string; topic: string; start: number }[]>;
  /** The topic of each stored grammar hit, for every text that has them, newest text first. */
  allTextGrammarTopics(): Promise<{ textId: string; topics: string[] }[]>;
  /**
   * Store a language-server analysis of a text in this device's analysis cache. Analyses are
   * derived data: not events, never synced; each device (or the server, for its clients) keeps
   * its own and analyses again when one is missing. Ignored (false) when the text is gone or
   * its content changed. A different analyzer version drops the text's grammar hits.
   */
  saveTextAnalysis(analysis: {
    textId: string;
    contentHash: string;
    tokens: AnalyzedToken[];
    analyzerVersion?: string | null | undefined;
  }): Promise<boolean>;
  /** Store grammar hits for the cached analysis of a text (false: content or tokens changed). */
  saveTextGrammar(grammar: {
    textId: string;
    contentHash: string;
    version: number;
    hits: GrammarHit[];
  }): Promise<boolean>;
  /** The stored extras of a text (null when none, or made for other content). */
  textExtras(textId: string): Promise<TextExtras | null>;
  /** Store a text's extras (false: the text is gone or its content changed). */
  saveTextExtras(extras: TextExtras): Promise<boolean>;
  /** Texts with an analysis on this device, with what is stored for them. */
  analysisStates(): Promise<TextAnalysisState[]>;
  /** Texts with no analysis on this device: their id and content hash, newest first. */
  unanalysedTexts(): Promise<{ textId: string; contentHash: string }[]>;
  /** A text's analysis, grammar and extras as one bundle (null when it has no analysis). */
  textBundle(textId: string): Promise<TextBundle | null>;
  /**
   * Store a bundle another device made: its analysis (unless this device's is newer), grammar
   * hits and extras. False when the text is gone, its content changed, or nothing was newer.
   */
  saveTextBundle(bundle: TextBundle): Promise<boolean>;
  /**
   * When this device's language server first reported analyzer `version` (ms; recorded now
   * when new). An analysis made before that time is older than the analyzer.
   */
  analyzerSeen(version: string): Promise<number>;
  setting<T>(key: string): Promise<T | undefined>;
  /** The language profile of `lang`, or null if none was saved. */
  languageProfile(lang: string): Promise<LanguageProfile | null>;
  /** Courses with their outlines, newest first. */
  courses(): Promise<CourseRecord[]>;
  /** All blocks of a course in page order. */
  courseBlocks(courseId: string): Promise<Block[]>;
  /** Exercises of a unit in book order, with user edits applied. */
  unitExercises(courseId: string, unitN: number): Promise<BookExercise[]>;
  unitWords(courseId: string, unitN: number): Promise<UnitWord[]>;
  /** AI exercises made for a unit (UnitExercisesGenerated events, oldest first). */
  generatedUnitExercises(courseId: string, unitN: number): Promise<BookExercise[]>;
  /** Latest answers of the exercises of a unit (all units when `unitN` is omitted). */
  bookAnswers(courseId: string, unitN?: number): Promise<BookAnswerRecord[]>;
  /** The learner's shelves in creation order (Shelf* events). */
  shelves(): Promise<Shelf[]>;
  /** Store an image (content-addressed); returns its id. Rejects over 2 MB or a non-image type. */
  putBlob(bytes: Uint8Array, type: string): Promise<string>;
  /** A stored image, or null. */
  getBlob(id: string): Promise<{ type: string; bytes: Uint8Array } | null>;
  /** Native mode: decks with their options and card counts at `now`. */
  nativeDecks(lang: string, now: number): Promise<NativeDeckSummary[]>;
  /**
   * Native mode: the cards to review at `now`: learning cards whose step is due, then today's
   * reviews with every new card mixed in (`dayStart` is the start of the learner's study day),
   * at most `limit`.
   */
  nativeQueue(
    lang: string,
    now: number,
    dayStart: number,
    limit: number,
    extra?: QueueExtra,
  ): Promise<NativeQueue>;
  /** Native mode: the counts of `nativeQueue` (same rules), without reading the cards. */
  nativeQueueCounts(lang: string, now: number, dayStart: number): Promise<NativeQueueCounts>;
  /** Native mode: the due cards of the day, related cards apart. */
  nativeDayPlan(lang: string, now: number, dayStart: number): Promise<NativeDayPlan>;
  /** Native mode: every card never answered and not suspended, by position. */
  nativeFresh(
    lang: string,
  ): Promise<{ id: number; key: string | null; deck: string; position: number }[]>;
  /** Native mode: the words that went in a merge, each with the word that stayed. */
  nativeWordsNow(lang: string): Promise<ReadonlyMap<string, string>>;
  /** Native mode: the card itself, or the one it was merged into. */
  nativeCardNow(lang: string, cardId: number): Promise<number>;
  /** Native mode: the cards `ids` that are still there, or every card that was answered. */
  nativeCardFacts(lang: string, ids?: readonly number[]): Promise<NativeCardFacts[]>;
  /**
   * Native mode: the cards of a Review run. First the cards in a step of today that has ended, then
   * the cards of `plan` and `extra` not answered today, and the waiting cards when nothing else is
   * left. `retries` are cards whose answer was taken back, which no list has.
   */
  nativePlannedQueue(
    lang: string,
    now: number,
    dayStart: number,
    plan: NativeDayPlan,
    limit: number,
    retries?: readonly number[],
    extra?: QueueExtra,
    /**
     * `hold`: a card whose step has not ended stays away, also when nothing else is left.
     * `ownSteps`: only cards of `extra` and `retries` come back, for a run of named words.
     */
    o?: { hold?: boolean; ownSteps?: boolean },
  ): Promise<NativePlannedQueue>;
  /**
   * Native mode: review cards due on each of `days` study days from `from` (the start of a
   * study day), for spreading new due dates. Learning cards count from the second day on.
   */
  nativeDueCounts(lang: string, from: number, days: number): Promise<number[]>;
  /** How many cards the study day after the one of `now` has, with those in a step of today. */
  nativeDueTomorrow(lang: string, now: number): Promise<number>;
  /**
   * Native mode: words with a card due at `now` (reviewed cards, not suspended), each with its
   * earliest due time, earliest first.
   */
  nativeDueKeys(lang: string, now: number, limit: number): Promise<{ key: string; due: number }[]>;
  /** Native mode: the review history of some cards, oldest first. */
  nativeCardReviews(lang: string, cardIds: number[]): Promise<PastReview[]>;
  /** Native mode: the latest answer given in Vuurtoren (the one Undo takes back), or null. */
  nativeLastReview(lang: string): Promise<{ cardId: number; reviewId: string; at: number } | null>;
  /** The id of the answer that a card got at `at`, also under the card it was merged into. */
  nativeReviewAt(lang: string, cardId: number, at: number): Promise<string | null>;
  /** Native mode: one card with its note, note type and deck options. */
  nativeCard(lang: string, cardId: number): Promise<NativeCardView | null>;
  /** Native mode: the whole review history (imported and answered in Vuurtoren), oldest first. */
  nativeReviews(lang: string): Promise<CardReview[]>;
  /**
   * Native mode: the note types, notes, cards, review history and media of some decks (and
   * their subdecks); every deck when `decks` is empty. `reviews: false` leaves the history out.
   */
  nativeCollection(
    lang: string,
    decks: string[],
    opts?: { reviews?: boolean },
  ): Promise<NativeCollection>;
  /** Native mode: the word notes of an Anki note type that can still become Vuurtoren words. */
  nativeUnconverted(lang: string): Promise<{ id: number; key: string }[]>;
  /** Native mode: the notes whose key another note has too. `ordinary`: of Vuurtoren's own type. */
  nativeSameKey(lang: string): Promise<{ id: number; key: string; ordinary: boolean }[]>;
  /** Native mode: notes, cards and answers held, for Settings. */
  nativeStats(lang: string): Promise<{ notes: number; cards: number; reviews: number }>;
  /** Native mode: which notes and cards were merged into the ones there are. */
  nativeMerged(lang: string): Promise<NativeMerged>;
  /** Native mode: which cards are on hold, and what the last import and the learner did to that. */
  nativeHolds(lang: string): Promise<ReadonlyMap<number, HoldState>>;
  /** How many notes the language has and the highest note id: changes when notes come or go. */
  nativeNotesMark(lang: string): Promise<{ count: number; maxId: number }>;
  /** Native mode: English → Dutch cards there are, and learned words that could get one. */
  nativeReverse(lang: string): Promise<NativeReverse>;
  /** Native mode: every note of a word (it has a key), with its origin and answers. */
  nativeWordNotes(lang: string): Promise<NativeWordNote[]>;
  /** Native mode: the FSRS parameters in use, or null for the defaults. */
  fsrsParams(lang: string): Promise<FsrsParamsRecord | null>;
  /**
   * Native mode: the cards of the notes whose headword key is one of `keys`, earliest due
   * first, each with its deck options and whether it was answered since `dayStart`.
   */
  nativeKeyCards(lang: string, keys: string[], dayStart: number): Promise<NativeKeyCard[]>;
  /** Native mode: blob ids of media files by name (names without a blob are left out). */
  nativeMedia(lang: string, names: string[]): Promise<Record<string, string>>;
  /** Native mode: the cards of some notes, for the word inspector. */
  nativeNoteStatus(lang: string, noteIds: number[], now: number): Promise<NativeNoteStatus[]>;
  /** Drop projections and rebuild them from the event log. */
  rebuild(): Promise<void>;
}
