import type {
  AnalyzedToken,
  Attempt,
  DayPart,
  DayPlan,
  Exercise,
  ExerciseKind,
  Grade,
  GoalTimes,
  GrammarHit,
  ItemState,
  LESSON_SIZES,
  LessonHolds,
  Minutes,
  NextLesson,
  PlanProgress,
  ReadingOutcome,
  RouteState,
  Rung,
  SegmentPlan,
  SentencePairs,
  Skill,
  StaircaseState,
  StopGoals,
  StopLevel,
  TopicScore,
  WordRungRow,
  WordState,
} from "@app/core";
import type {
  Annotation,
  HighlightColor,
  SeenRange,
  StoredText,
  SuggestedWord,
  TextSummary,
  WordInfo,
} from "@app/db";
import type { CardSchedule, InspectorEntry } from "@app/core";
import type { EntryResult } from "@app/nlp-client";
import type { CourseServices } from "./courseTypes.js";
import type { CheckedRead, OcrReviewHandler } from "./ocrReview.js";
import type { AIServices, AISentenceReport } from "./aiTypes.js";
import type { AddOptions, ProfileServices } from "./profileTypes.js";
import type { ActivityDay, ActivityWeek, KnownPoint } from "./activity.js";
import type { SkillCounts } from "./progressData.js";
import type { ExamServices } from "./examTypes.js";
import type { LibraryServices } from "./libraryTypes.js";
import type { AutoSync, SyncServices } from "./syncTypes.js";
import type { NativeServices } from "./nativeTypes.js";
import type { Before, TodayDataServices, TodayOptions } from "./todayTypes.js";
import type { NewsCredit, NewsDay } from "./news.js";
import type { StoryCover } from "./stories.js";

/** Defined in @app/core (the word card shows it); re-exported here as part of the contract. */
export type { InspectorEntry };

export interface ReadingView {
  text: StoredText;
  tokens: AnalyzedToken[];
  plans: SegmentPlan[];
  staircase: StaircaseState;
  analysisPending?: boolean;
  /**
   * Each word's English in its sentence, by token index (the text's stored extras, sure enough
   * to trust; a separable verb's from its joined pair). Absent: the text has no extras.
   */
  english?: ReadonlyMap<number, string>;
  /**
   * The pages counted as read since the last Mark as not read, on any device. A page passed
   * unseen is not one until it is read. Absent: the pages before the place count as read.
   */
  readPages?: readonly number[];
}
/** One word of the end-of-text review ("Words from this text"). */
export interface TextWordItem {
  key: string;
  lemma: string;
  /** de / het for nouns. */
  article?: string;
  pos: string;
  /** Meanings, best first: Anki gloss, then the dictionary sense for the part of speech. */
  glosses: string[];
  /** The sentence of the first occurrence in the text. */
  sentence: string;
  /** [start, end) character range of the word inside `sentence`. */
  sentenceHighlight: [number, number];
  /** The same for the other part of a separable verb ("mee" in "Ze neemt een boek mee"). */
  sentenceParticle?: [number, number];
  tokenIndex: number;
  /** Why it stands out: highlighted to learn, looked up while reading, or only translated. */
  source: "introduce" | "lookup" | "gloss";
  /** A common word below the level the learner chose. */
  belowLevel?: true;
  /** Same entry the word inspector uses, so addToAnki / learnNext / markKnown work unchanged. */
  entry: InspectorEntry;
}
export interface TextListItem extends TextSummary {
  /** The tile in the bundled cover artwork, picked from the title and the opening of the text. */
  coverArtwork?: number;
  /** Share of the text's words known (same value as the reader bar); null until analysed. */
  coverage: number | null;
  /** Number of new words: the length of `textWords` for the text. */
  newTypes: number | null;
  /** A rough level ("about B1", `roughTextLevel`); null until analysed. */
  roughLevel?: string | null;
  /** The level of its grammar (`grammarLevel`); null until analyzed or too few hits. */
  grammarLevel?: string | null;
  /** Reader pages (the reading plan's segments); null until analysed. */
  pages: number | null;
  /** Its plan (coverage, pages) is still being made in the background: ask again soon. */
  planning?: boolean;
}
export type LessonSize = (typeof LESSON_SIZES)[number];

/** Today as every screen shows it: the day's plan and how much of it is done. */
export interface TodayView {
  plan: DayPlan;
  progress: PlanProgress;
  /**
   * A grammar lesson of the list is still being made, or the server is still asked what a word means
   * or how many sentences the topics have. The numbers of the day (`progress` and the minutes) are not
   * known yet and are not to be shown. After `todayCounted()` a new look has them.
   */
  counting: boolean;
  /** The lesson size the lessons are cut by. */
  size: number;
  /** About how long the whole list takes, and what is left of it. */
  minutes: number;
  minutesLeft: number;
  /** One name per step of the plan: "Your words" or the grammar topic's title. */
  stepNames: string[];
  /** The minutes the day's answers took. */
  spentMinutes: number;
  /**
   * What each lesson of the list holds: what was asked and what there is still to ask. Null for a
   * lesson whose number is not known yet.
   */
  holds: (LessonHolds | null)[];
  /** The step of each lesson in `holds`, by its place in the plan. A day can have two on grammar. */
  lessonSteps: number[];
  /** The day's flashcards together, then its lessons of sentences and grammar. */
  parts: DayPart[];
  /**
   * The lesson that Start opens, with how many it has left to ask (null when not known yet) and how
   * many are done. When only cards are left that no lesson can ask, `review` is their number: they
   * wait on Review, and the day is done after them. Null when there is nothing to do. The day is then
   * finished, unless the server is still asked about words that are left (`progress.finished`).
   */
  next:
    | {
        index: number;
        of: number;
        left: number | null;
        done: number;
        /** Cards still to ask in a lesson that was begun. */
        cards?: number;
      }
    | { review: number }
    | null;
}

/**
 * The lesson that Start opens.
 *
 * @public
 */
export interface TodayLesson {
  lesson: NextLesson;
  /** The study day of the list this lesson is of. */
  day?: number;
  stepName: string;
  exercises: Exercise[];
  before: Before;
}

export interface TodayServices {
  /**
   * The day's plan, made at the first look of the day and the same on every device. Null when the
   * words are in Anki, before setup is done, and on a device that waits for its first sync. What a
   * lesson holds is what Start then asks. `noVoice` is the same as for Start: the screen found no
   * Dutch voice.
   */
  today(opts?: Pick<TodayOptions, "noVoice">): Promise<TodayView | null>;
  /**
   * The next lesson of the plan that has something to ask on this device; null when there is no plan,
   * when everything is done, and when only cards for Review are left. It asks what the last `today()`
   * said, without what can't be asked any more.
   */
  startToday(opts?: TodayOptions): Promise<TodayLesson | null>;
  /**
   * The day's lesson `index` went to its end. The demo counts it by this; the app with people's own
   * data counts the answers and has none.
   */
  finishDayLesson?(index: number): void;
  /**
   * Waits until the numbers of the day are known, when `today()` says `counting`. A silent server holds
   * them for about 10 seconds, and then for a minute not again.
   */
  todayCounted(): Promise<void>;
}

/** The route with its goals (spec S33 to S38). */
export interface RouteView {
  state: RouteState;
  /** The goals of the stop where the learner is. */
  current: StopGoals;
  /** The stop whose one-time sheet is still to show: its goals are done, and not moved on from. */
  sheet: StopLevel | null;
  /** The next stop is offered: no word of this one is new, or in Anki its goals are done. */
  listUsedUp: boolean;
  /** How long the goals still take; null when not asked for, or as long as nothing can be said. */
  times: GoalTimes | null;
  /** There is study enough for times, so a read that asks for them is expected to have them. */
  timed: boolean;
}

export interface RouteServices {
  /**
   * The route as it is now. It writes down when a stop is seen with its goals done, once. `times`
   * reads more answers, so only Your route asks for it.
   */
  route(o?: { times?: boolean }): Promise<RouteView>;
  /**
   * Whether the sheet of `stop` may show now, asked right before it does: after the sync of the
   * app's start, and not when it was shown in the meantime.
   */
  sheetDue(stop: StopLevel): Promise<boolean>;
  /** The sheet of a reached stop was shown. It shows once, on all devices together. */
  sheetSeen(stop: StopLevel): Promise<void>;
  /**
   * Goes on to the next stop. Rejects when the goals are not done and the list is not used up, and
   * after the last stop. Does nothing when the learner is past `from` already.
   */
  moveOn(from: StopLevel): Promise<void>;
}

export interface Settings {
  ankiUrl: string;
  ankiKey?: string;
  nlpUrl: string;
  /**
   * A computer with its own language server and a Vuurtoren server to sync with: texts are
   * analysed on the server (its SyntaxDot, the same analysis as the phone's), this computer
   * when the server can't be reached. Off: always this computer. Default on.
   */
  analyseOnServer?: boolean;
  lang: "nl";
  /**
   * @deprecated Kept to migrate older users: the language profile's destinations decide where
   * new words go.
   */
  targetDeck: string;
  theme: "system" | "light" | "dark";
  /** Reader help dial in [0, 1]: which words get an inline translation (see core help.ts). */
  help: number;
  /** New words introduced per 150-word page: "auto" follows the adaptive staircase. */
  newWords: number | "auto";
  /** Gloss mode: also show cloze blanks (off by default). */
  glossClozes: boolean;
  /**
   * Reader: quiet margin marks beside sentences with grammar worth noticing (on by default).
   * Replaces `grammarSpotlights` (underline every construction), migrated on load.
   */
  grammarMarks: boolean;
  /**
   * Native mode: how much of the usual review load each weekday takes, Monday first (1 normal,
   * 0.5 reduced, 0 as little as possible). Due dates spread away from lighter days.
   */
  reviewWeek: number[];
  /**
   * New words a day. Only 0.4.x uses it, as its limit. The carry-over reads it once to set
   * `minutesPerDay`.
   */
  newWordsPerDay: number;
  /** The most minutes a day that Today plans, for words in Vuurtoren (spec S12). */
  minutesPerDay: Minutes;
  /** Items in a lesson of Today (spec S25). */
  lessonSize: LessonSize;
  /** Today goes in rounds: some flashcards, a few exercises, and again (off by default). */
  mixRounds: boolean;
  /** Today shows the run of days; off, the days of the month. */
  daysInARow: boolean;
  /** The note about the new minutes: still to show, or seen. */
  minutesNotice?: "open" | "seen";
  /** Native mode: also an English → Dutch card for each word you learn (off by default). */
  reverseCards?: boolean;
  /** Spoken words and sentences (the audio pack): which voice. */
  voice: "female" | "male";
  /** Review: say the word when a card's front shows (on by default). */
  autoplayWord: boolean;
  /** Review: after the word, say the card's sentence (on by default). */
  autoplaySentence: boolean;
  /** Playback speed of spoken words and sentences. */
  audioRate: number;
  /**
   * Where the English of the texts this device prepares comes from, for texts not opened yet:
   * "ai" sends every sentence to the AI provider once. Absent means "offline".
   */
  translationSource?: "offline" | "ai";
  /** When English from AI was turned on (ms): texts added since then get it. */
  translationSourceSince?: number;
}
export interface ImportOptions {
  review?: OcrReviewHandler;
  /** Called once the learner has checked the text, before it is analyzed and saved. */
  onChecked?: (read: CheckedRead) => void;
  /** Called once the text is saved, before its analysis and cover are. */
  onSaved?: (textId: string) => void;
  /** Stops the import while the text is not saved yet (ImportCancelledError). */
  signal?: AbortSignal;
  /**
   * Careful mode (the tick on Add text): each page of a scan or photo goes with its photo to the
   * AI provider, and its changes go to the check screen. Never sent without it.
   */
  careful?: boolean;
}

export type ImportInput =
  | {
      kind: "paste";
      title?: string;
      content: string;
      /** e.g. "course:<id>:<unit>" */ ref?: string;
    }
  | {
      /** A Talk conversation saved to Your texts (ref "talk:<conversation id>"). */
      kind: "talk";
      title: string;
      content: string;
      ref?: string;
    }
  | { kind: "url"; url: string; title?: string }
  /** `checked`: the learner checked its text before, and only adding it is left (Try again). */
  | { kind: "pdf" | "image"; file: File; title?: string; checked?: CheckedRead }
  /**
   * Pages scanned on the phone (Android); stored as an "image" text. `text`: the text checked
   * on the check screen of a saved scan, which then goes straight to the analysis, and
   * `textTitle` the server's title of it.
   */
  | {
      kind: "scan";
      scan: { id: string; pages: number };
      title?: string;
      text?: string;
      textTitle?: string;
      checked?: CheckedRead;
    };
export interface AnkiStatus {
  connected: boolean;
  /** Detailed state: see AnkiConnectionState in @app/anki. */
  state: "connected" | "not-running" | "not-allowed" | "needs-key" | "busy";
  version?: number;
  error?: string;
}
/** Outcome of "Connect to Anki" (asks Anki to allow this site, then re-tests). */
interface AnkiConnectResult {
  /** True if the user answered No in Anki's dialog. */
  denied: boolean;
  status: AnkiStatus;
}
export interface LearnerSummary {
  known: number;
  learning: number;
  unknown: number;
  vocabEstimate: number;
  lastSync: number | null;
  sources: string[];
  /** Native mode: Vuurtoren's own cards are the record (no Anki sync involved). */
  native?: boolean;
}

/** What the Practice start screen and the sidebar badge show. */
export interface PracticeOverview {
  /**
   * Exercises in the lesson of due words that `startPractice({ ...ask, dueOnly: true })` gives
   * now: one for each due (word, skill) that an exercise can be made for, at most `ask.size`.
   */
  due: number;
  dueBySkill?: Partial<Record<Skill, number>>;
  /** More is due than this lesson holds. */
  more?: boolean;
  /** Everything due per skill, also what no exercise can be made for: known before the lesson. */
  waitingBySkill?: Partial<Record<Skill, number>>;
  laterToday?: number;
  /** Exercises in tomorrow's first lesson, once today's are done. */
  tomorrow?: number;
  /** Words you are learning that have not been practised yet. */
  newAvailable: number;
  /** Words with a started card, which Review schedules. None in Anki mode. */
  cardWords?: number;
  /** Items in long-term review, over all skills. */
  learned: number;
  /** Learned items per skill. */
  bySkill: Record<Skill, number>;
  /** When (ms) the last exercise was answered. */
  lastSession: number | null;
  /** The language server was unreachable on the last request (fewer exercise types). */
  degraded?: boolean;
}
/** The counts while the lessons are made: a number that isn't known yet is left out. */
export type CountedOverview = Omit<PracticeOverview, "due"> & {
  due?: number;
  counting?: boolean;
};
/** How the lessons are made while they are counted, in the background. */
export interface CountWatch {
  /** What is known so far, called before each wait for a lesson. */
  onPart?: (part: CountedOverview) => void;
  /** The first lesson waits for this (the screen is drawn). Start never does. */
  when?: () => Promise<void>;
  /** No next lesson is made after this. */
  signal?: AbortSignal;
}
/** The steps of Practice: Understand, Build, Write, Use (core `STAGE_NAMES`). */
export interface PracticeLadder {
  /** 4 with Use (an AI, or a word already there), else 3. */
  stages: number;
  /** The asked word's step: the one it counts at (`creditRung`), and 4 once it was used right. */
  stage?: number;
}
/** The learner's answer; correctness is decided by the engine, not the caller. */
export type AttemptInput = Omit<Attempt, "correct"> & {
  /**
   * "I said it right": the misses of this exercise were misheard. This answer takes their place,
   * and the card review that the first one gave becomes a right one.
   */
  saidRight?: true;
};
export interface AnswerResult {
  grade: Grade;
  correct: boolean;
  /** Extra line from the checker, e.g. an accent reminder. */
  note?: string;
  /** "Use it": the sentence put right, when it wasn't. */
  better?: string;
  /** New scheduling state of the (word, skill) pair; absent for a grammar topic answer. */
  next?: ItemState;
  /** This answer opened the word's next rung; `first` the first time this device says so. */
  movedUp?: { rung: 2 | 3; first: boolean };
}

/** Grammar hits over Your texts (the grammar index). */
export interface GrammarOverview {
  /** Hits per detector topic id, over all analysed texts. */
  counts: Record<string, number>;
  /** Texts per detector topic id (how many texts contain it at least once). */
  textCounts: Record<string, number>;
  /** Analysed texts that were scanned. */
  texts: number;
  /** Analysed texts whose grammar could not be computed (the language server is unreachable). */
  missing: number;
}
/** A sentence from the learner's own texts in which a topic was detected. */
export interface LibraryGrammarExample {
  textId: string;
  title: string;
  /** Detector topic id. */
  topic: string;
  sentence: string;
  /** [start, end) spans of the construction's words in `sentence`. */
  marks: [number, number][];
  note: string;
}
/** A Tatoeba sentence in which a topic was detected (server `/grammar/examples`). */
export interface TatoebaGrammarExample {
  topic: string;
  text: string;
  translation: string;
  marks: [number, number][];
  note: string;
}
export interface TopicExamples {
  library: LibraryGrammarExample[];
  tatoeba: TatoebaGrammarExample[];
  /** Tatoeba examples could not be loaded (server unreachable or sentence DB not built). */
  tatoebaUnavailable: boolean;
}
/** What a topic exercise session trains: the page's detectors and exercise kinds. */
export interface TopicPracticeOptions {
  detects: string[];
  kinds: ExerciseKind[];
  /** Number of exercises (default 10). */
  size?: number;
  /** Grammar topic page id: every exercise carries it, and AI sentences are asked for it. */
  topicId: string;
  /** Ask the AI provider for sentences when the topic has few hits (see docs/ai.md). */
  aiSentences?: boolean;
  onAISentences?: (report: AISentenceReport) => void;
}

/** The length and the skills of a lesson (all skills and the normal length when left out). */
export interface LessonAsk {
  size?: number;
  skills?: Skill[];
  /** The screen left Listening out of `skills` itself: the device has no Dutch voice. */
  noVoice?: boolean;
}

/** Options of a vocabulary practice session. */
export interface PracticeOptions extends LessonAsk {
  dueOnly?: boolean;
  /** Fill words with fewer than 3 good sentences with validated AI sentences (capped). */
  aiSentences?: boolean;
  /** Called once with what the AI fill did (only when `aiSentences` was asked for). */
  onAISentences?: (report: AISentenceReport) => void;
  /**
   * Practise only these words (lemma keys), due or not: "Practise these words" from Words,
   * Words from this text and the Practice summary. Scheduling still uses each item's own state.
   */
  keys?: string[];
  /** Ask the words of `keys` at this rung (2 is Build), each where it has an exercise there. */
  atRung?: 1 | 2 | 3;
  /**
   * A lesson of these kinds only, from the words you have started: due ones first, then the ones
   * answered longest ago. It grades no card. "pairs" alone gives cards of five words, one for every
   * five of `size`. Empty when the device or the words cannot do it. `skills`, `dueOnly` and `keys` are
   * not read with it.
   */
  kinds?: ExerciseKind[];
}

/** What an "I know it" changed, to take it back: the note it added, or the cards' earlier state. */
export type KnownUndo = (
  | { noteId: number }
  | {
      cards: {
        cardId: number;
        schedule: CardSchedule | null;
        suspended: boolean;
        /** The cards merged into this one by then (NativeCardChange.merged). */
        merged?: number[];
      }[];
    }
) & { after?: WrittenCard[] };

/** A card as the app left it: an Undo long after compares it, and leaves a changed one alone. */
export interface WrittenCard {
  cardId: number;
  schedule: CardSchedule | null;
  suspended: boolean;
  position: number;
  /** When it was last made new again: on a new card Learn it again leaves no other trace. */
  again?: number;
  /** The fields of a note that was added. */
  note?: string;
}

/** Where the cards were before they went to the front of the new ones. */
export interface LearnUndo {
  cards: { cardId: number; position: number; suspended: boolean }[];
  after: WrittenCard[];
}

/** A phone paired with its computer: ready to add texts through it, or what stands in the way. */
export type ComputerState = { ready: true } | { ready: false; message: string };

/**
 * The language server the language calls use, resolved at each call. `here`: this computer, or
 * the default address. `server`: the synced server, with this computer behind it. `paired`: the
 * server a phone (or the web app) syncs with, with its token. `own`: an address the learner set.
 * `alone`: the browser app with no server. `none`: a phone without a server (a phone paired
 * with its computer adds texts through the computer, apart from these calls).
 */
export type LanguageConnection = {
  where: "here" | "server" | "paired" | "own" | "alone" | "none";
  url: string;
  fetch: typeof fetch;
  /** `server` only: the same request without the fallback to this computer (for the status). */
  direct?: typeof fetch;
};

/** What a language server's `/health` says (Settings → Your devices → Advanced → Server status). */
export interface NlpHealth {
  version: string;
  analyzerVersion?: string;
  data?: Record<string, boolean>;
  /** SyntaxDot is installed but failed to run last time: why (spaCy's parse is used). */
  syntaxdotError?: string | null;
  /** Data packs: installed in the background after the server starts. */
  packs?: { busy: boolean; items: Record<string, { state: string; activity?: string }> };
}

/** One language server's answer: its health, or why it could not be asked. */
export type HealthAnswer = { health: NlpHealth } | { error: string };

/**
 * The health of the language server the app's calls use. `own` is this computer's own server,
 * asked too when the calls go to a synced server (its calls fall back to it).
 */
export type LanguageHealth = {
  where: LanguageConnection["where"];
  url: string;
  own?: HealthAnswer & { url: string };
} & HealthAnswer;

/**
 * Everything the UI needs from the outside world. The app never talks to the database,
 * AnkiConnect or the NLP server directly; swap the implementation passed to <ServicesProvider>.
 */
export interface AppServices
  extends
    CourseServices,
    AIServices,
    ProfileServices,
    ExamServices,
    LibraryServices,
    NativeServices,
    SyncServices,
    TodayServices,
    TodayDataServices,
    RouteServices {
  /**
   * Do what was asked just before the page went last time, while it was still reading (asked.ts).
   * Before any screen reads; never throws. Absent where nothing is kept. After a moment it lets the
   * start go on, and the rest is done behind the screen: Review, lessons and sync wait for it.
   */
  askAgain?(): Promise<void>;
  /** Until everything that `askAgain` began is in the data; never throws. */
  caughtUp?(): Promise<void>;
  /**
   * Sync by itself when `why` makes it due (sync set up on this device). True when changes came
   * in from another device: the service caches are dropped, and the caller refetches its
   * queries. Absent in demo mode.
   */
  autoSync?(why: AutoSync): Promise<boolean>;
  /**
   * The connected Vuurtoren server's language server (`<server>/nlp`) and this device's sync
   * token: where a phone fetches its data packs first. Null without one; absent in demo mode.
   */
  packSource?(): Promise<{ nlp: string; token: string } | null>;
  /**
   * Everything the word card shows about one word (dictionary v2): its forms, base verb and
   * family, synonyms and opposites, examples. From the device's pack, else the language
   * server; null when neither can answer.
   */
  wordEntry?(word: string, pos?: string): Promise<EntryResult | null>;
  /**
   * The learner's texts. `quick`: without making reading plans, so coverage and levels are
   * null, but the page counts are there for the texts the full list plans first (Today's
   * Continue reading, at once on a fresh start).
   */
  listTexts(opts?: { quick?: boolean }): Promise<TextListItem[]>;
  /** The graded stories that ship with the app, with the learner's coverage (Read). */
  storyShelf(): Promise<StoryCover[]>;
  /**
   * The text in Your texts of a bundled story: added on first open with its bundled analysis, the
   * same text on every later open. Returns the text id.
   */
  openStory(slug: string): Promise<string>;
  /**
   * The cached daily news and stories, newest day first, each day split into its news and its
   * stories; empty unless the learner learns Dutch, and empty (no fetch) with Daily off.
   */
  newsShelf(opts?: { later?: boolean }): Promise<NewsDay[]>;
  /**
   * The text in Your texts of a news item or story: added on first open with its analysis and put on
   * the Daily shelf, the same text on every later open. Returns the text id.
   */
  openNews(date: string, slug: string): Promise<string>;
  /**
   * The kind, date and reports of a news text or story, by its source ref: stored with the text
   * when it was opened, so they stay after its day leaves the cache. Null for any other ref.
   */
  newsItem(ref: string): Promise<NewsCredit | null>;
  getReading(textId: string): Promise<ReadingView | null>;
  /**
   * Import a text. For a photo or a scanned PDF, `opts.review` is shown the recognised text and
   * the words that may be misread; the text it resolves with is imported (null cancels the
   * import with ImportCancelledError). Without words to check the review is not shown.
   */
  importText(
    input: ImportInput,
    onProgress?: (msg: string) => void,
    opts?: ImportOptions,
  ): Promise<string>;
  deleteText(textId: string): Promise<void>;
  inspect(textId: string, tokenIndex: number): Promise<InspectorEntry>;
  /**
   * The inspector entry of a word outside any text (Words): its Anki example sentence as the
   * context (empty when it has none), `textId` "" and `tokenIndex` -1.
   */
  inspectWord(key: string): Promise<InspectorEntry>;
  /**
   * The inspector entry of a word as it appears in a sentence outside Your texts (a Talk message, a
   * practice sentence): the sentence is analyzed to find the word's lemma, and is the
   * entry's context. Without the language server the word is `word`, else the one that the
   * dictionary on the device names, else the form itself.
   */
  inspectForm(form: string, sentence?: string, word?: string): Promise<InspectorEntry>;
  /**
   * The words of a text: its new words (see `pickTextWords`), in text order, the same set that
   * `listTexts` counts as `newTypes`. Each item carries the live card state (one batched lookup;
   * "unavailable" when Anki cannot be reached).
   */
  textWords(textId: string, opts?: { translate?: boolean }): Promise<TextWordItem[]>;
  /**
   * The English of the rows' sentences, asked after the rows show (`textWords` with
   * `translate: false`). Sentence → English; missing ones aren't there.
   */
  textSentenceTranslations?(sentences: string[]): Promise<Record<string, string>>;
  /**
   * Words to decide on (Words' first view): the new words of the learner's texts, newest text
   * first, that have no card yet and are not ignored, each with a meaning when one is known.
   */
  wordsToDecide(opts?: { limit?: number; countOnly?: boolean }): Promise<WordInfo[]>;
  /**
   * Short translations for many tokens at once (missing keys = no translation found). A guess
   * carries a `note`: "from woord + -loos" (built from the word's parts) or "in this sentence"
   * (read off the sentence translation).
   */
  glosses(
    textId: string,
    tokenIndices: number[],
  ): Promise<Record<number, { text: string; note?: string }>>;
  /** Add the word to Anki: the deck from the language profile, or `opts.deck` (the picker). */
  addToAnki(entry: InspectorEntry, opts?: AddOptions): Promise<{ noteId: number; deck: string }>;
  /**
   * Undo right after Add to my words (native mode only): the note just added goes again, with
   * its card. Absent where it can't (connected mode: Vuurtoren doesn't delete in Anki).
   * With `after`, a word changed since stays, and the answer is false.
   */
  removeWord?(noteId: number, after?: WrittenCard[]): Promise<boolean | void>;
  /** Words Claude suggested over MCP, waiting for the learner (newest first). */
  suggestedWords(): Promise<SuggestedWord[]>;
  /**
   * Add a suggested word to Anki (the learner's click) with Claude's gloss and
   * sentence, then take it off the queue.
   */
  addSuggestedToAnki(key: string, opts?: AddOptions): Promise<{ noteId: number; deck: string }>;
  /** Take a suggestion off the queue without adding it. */
  dismissSuggestion(key: string): Promise<void>;
  /** Move the word's new card to the front of its deck, unsuspending it. Undo: native mode only. */
  learnNext(entry: InspectorEntry): Promise<{ deck: string; undo?: LearnUndo }>;
  /** Native mode: the cards back where they were. false: the word was changed since, and stays. */
  undoLearnNext?(undo: LearnUndo): Promise<boolean>;
  /** Mark the word known in Anki (adding the note first if needed), then record it. */
  markKnown(
    entry: InspectorEntry,
    opts?: AddOptions,
  ): Promise<{ addedToDeck?: string; undo?: KnownUndo }>;
  /**
   * `markKnown` for a press that waits for something first: kept from now, saved when the result is
   * called. A word that is given by its key is read then; one marked by you already stays as it is.
   */
  keepKnown?(
    word: InspectorEntry | string,
    opts?: AddOptions,
  ): () => ReturnType<AppServices["markKnown"]>;
  /**
   * Native mode: take an "I know it" back (the word added as known is removed again). With
   * `unlessChanged`, a word changed since stays, and the answer is false.
   */
  undoKnown?(undo: KnownUndo, opts?: { unlessChanged?: boolean }): Promise<boolean | void>;
  /** Drop a manual state so Anki's applies again. */
  resetWordState(key: string): Promise<void>;
  /**
   * Native mode: "Learn it again" on a word marked known: its cards become new again and the
   * known mark goes, so the word comes back with the new words.
   */
  relearnWord?(entry: InspectorEntry): Promise<void>;
  /** App-only state changes (Ignore). Marking known goes through `markKnown`. */
  setWordState(key: string, state: WordState): Promise<void>;
  recordLookup(textId: string, key: string): Promise<void>;
  /** One answered reader cloze (first answer per blank): feeds the word's app evidence. */
  recordClozeAnswer(key: string, correct: boolean, hinted: boolean): Promise<void>;
  /**
   * The reader's place inside a page (book mode): the character offset of the first word on
   * the screen, so another device opens on the same lines.
   */
  savePlace?(textId: string, segment: number, char: number): Promise<void>;
  /** Highlights and bookmarks of a text, by start (query key `["annotations", textId]`). */
  annotations?(textId: string): Promise<Annotation[]>;
  /** A new highlight or bookmark; returns its new id. */
  addAnnotation?(a: Omit<Annotation, "annId" | "createdAt">): Promise<string>;
  /** Undo of a removal: the same annotation back, with its id, color and note. */
  restoreAnnotation?(a: Annotation): Promise<void>;
  /** "" clears the note. */
  setAnnotationNote?(annId: string, note: string): Promise<void>;
  setAnnotationColor?(annId: string, color: HighlightColor): Promise<void>;
  removeAnnotation?(annId: string): Promise<void>;
  /** "Mark as not read": the text's progress and place go back to the start (nothing else). */
  markNotRead?(textId: string): Promise<void>;
  /**
   * A range of the text's characters stayed on screen for 2 s; `at` is when the 2 s were up.
   * Offsets are UTF-16 units into the content. These ranges, from every device, finish a text.
   */
  recordSeen?(textId: string, start: number, end: number, at: number): Promise<void>;
  /** The ranges of a text seen for 2 s, from every device, oldest first. */
  seenRanges?(textId: string): Promise<SeenRange[]>;
  finishSegment(textId: string, segment: number, outcome: ReadingOutcome): Promise<StaircaseState>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<void>;
  ankiStatus(): Promise<AnkiStatus>;
  /** Show Anki's "allow this site?" dialog (user action only), then re-test the connection. */
  connectAnki(): Promise<AnkiConnectResult>;
  /**
   * A spoken starter word or sentence (clip id `word-…`/`sentence-…`) in the chosen voice, from
   * the audio pack on the language server; null when there is none.
   */
  audioClip(id: string): Promise<Blob | null>;
  /**
   * Vuurtoren's own Dutch voice (Piper, the `tts-nl` pack from data.vuurtoren.app), said by the
   * local language server: for a computer without a Dutch system voice. `available` asks its
   * health, `say` returns the WAV. Absent in demo mode.
   */
  ownVoice?: {
    available(): Promise<boolean>;
    say(text: string, rate: number): Promise<Blob>;
  };
  /**
   * Speech to text for the speaking exercise (the `asr-nl` pack on the language server):
   * `available` asks its health, `hear` sends a WAV of one sentence and gets back what was heard.
   * Absent in demo mode.
   */
  listening?: {
    available(): Promise<boolean>;
    hear(wav: Blob): Promise<string>;
  };
  /** Can the language server read photos and scanned pages? (its `/health` says; false when unreachable) */
  ocrAvailable(): Promise<boolean>;
  /**
   * Does the language server read a chosen photo as a scan's page (health `layoutDetector`)?
   * Careful mode needs that. False when it does not answer.
   */
  readsPhotoPages(): Promise<boolean>;
  /**
   * Android: the Photo tab's note when the server or computer that adds texts can't read the
   * photos of scanned pages, so it reads them from the words found on the phone. Null when it
   * reads the photos, or does not answer.
   */
  scanNote(): Promise<string | null>;
  /**
   * A phone paired with its computer: can it add texts through the computer now (an answer
   * within 5 s)? If not, what stands in the way. Null when the phone is not paired with a
   * computer.
   */
  computerState(): Promise<ComputerState | null>;
  /** Where texts are analysed now: the synced server (with this computer behind it) or here. */
  analysisPlace?(): Promise<{ where: "server"; url: string } | { where: "here" }>;
  /** The language server every language call uses now: where it is and its address. */
  languageConnection?(): Promise<Omit<LanguageConnection, "fetch">>;
  /** Asks the language server the calls use (not a guessed address) how it is. */
  languageHealth(): Promise<LanguageHealth>;
  syncAnki(onProgress?: (msg: string) => void): Promise<LearnerSummary>;
  learnerSummary(): Promise<LearnerSummary>;
  /** The last `days` (default 7) local days of pages read, exercises answered and words added. */
  activity(days?: number): Promise<ActivityDay[]>;
  /** Known words at the end of each of the last `weeks` (default 12) weeks, oldest first. */
  knownOverTime(weeks?: number): Promise<KnownPoint[]>;
  /**
   * The last `weeks` (default 12) weeks from Monday to Sunday, oldest first; the last one so far.
   * Unlike in `activity`, a day starts at 4:00.
   */
  activityWeeks(weeks?: number): Promise<ActivityWeek[]>;
  /**
   * Of the cards added in those weeks, the ones known today: 0 on the first Monday, then the number
   * at the end of each week.
   */
  addedOverTime(weeks?: number): Promise<KnownPoint[]>;
  /** The words by skill and what they gained since Monday; null with words in Anki. */
  wordSkills(): Promise<SkillCounts | null>;
  /** Counts for the Practice start screen, the sidebar badge and Progress. */
  practiceOverview(ask?: LessonAsk, watch?: CountWatch): Promise<PracticeOverview>;
  /** How many steps Practice has, and one word's step. */
  practiceLadder(key?: string): Promise<PracticeLadder>;
  /**
   * Every word answered in an exercise or on its card, marked known or with a known card, with the
   * rung it counts at (S61).
   */
  wordRungs(): Promise<WordRungRow[]>;
  /** The rung one word counts at, the same as its row in `wordRungs`. */
  creditRung(key: string): Promise<Rung>;
  /**
   * Build a session: due items first, then new ones, from words you are learning or know.
   * Never writes to Anki.
   */
  startPractice(opts?: PracticeOptions): Promise<Exercise[]>;
  /**
   * The lessons to start from (algorithms.md 5.7.7): the words you tapped in the text you read
   * last, mistakes of the last week, and the grammar point you miss most. `lastText` is the
   * text the reader opened last on this device.
   */
  lessonSources?(): Promise<LessonSources>;
  /**
   * Grade an answer, schedule the (word, skill) pair and record it. `left` aborts when the
   * learner leaves the lesson: an AI check then writes nothing.
   */
  answerExercise(
    exercise: Exercise,
    attempt: AttemptInput,
    left?: AbortSignal,
  ): Promise<AnswerResult>;
  /**
   * A missed word's second go at the end of the lesson: another kind, one step easier
   * (algorithms.md 5.7.8). Null when there is none.
   */
  comeBack?(missed: Exercise): Promise<Exercise | null>;
  /** "Another example": the same word in another sentence at the same level, or null. */
  anotherExample?(shown: Exercise): Promise<Exercise | null>;
  /**
   * Grammar constructions in a text: detected once by the language server, then stored
   * with the analysis. Rejects when they are not stored and the server cannot be reached.
   */
  textGrammar(textId: string): Promise<GrammarHit[]>;
  /**
   * A text's stored hits of any grammar version, or null; never asks the server. The reader
   * shows them while `textGrammar` makes newer ones.
   */
  storedGrammar?(textId: string): Promise<GrammarHit[] | null>;
  /**
   * Side by side: the English of the given sentences (`AnalyzedToken.sent`) of a text, with
   * their word pairs, in the order asked: a bundled story's English, then the English stored
   * with the text (offline or from the AI), then the language server's. Never calls an AI
   * provider. A sentence without English (no model, a rejected translation) has `english` "".
   */
  sentencePairs(textId: string, sentences: number[]): Promise<SentencePairs[]>;
  /** Hit counts per topic over the analyzed texts in Your texts. */
  grammarOverview(): Promise<GrammarOverview>;
  /** Ids of the grammar topics whose practice was finished on any of the learner's devices. */
  practisedTopics(): Promise<string[]>;
  /** A topic's practice was finished: one synced setting per topic, so devices never overwrite each other. */
  markTopicPractised(topicId: string): Promise<void>;
  /** The score of every grammar topic with answers, by topic id; a missing topic is Not met. */
  grammarScores(): Promise<Record<string, TopicScore>>;
  /** A computer: grammar for every analysed text that lacks it, so phones get it with sync. */
  fillGrammar?(): Promise<number>;
  /** Examples for a topic page: the learner's own texts first, then Tatoeba. */
  grammarExamples(detects: string[], opts?: { limit?: number }): Promise<TopicExamples>;
  /**
   * A practice session for one grammar topic, from sentences in which it was detected. Empty
   * because the language server could not be reached, it rejects with a ServerUnreachableError.
   */
  startTopicPractice(opts: TopicPracticeOptions): Promise<Exercise[]>;
  /**
   * True when the topic's session would have its five exercises (stored AI sentences count;
   * the AI provider is never asked). The topic page shows Practice only then. Short of five
   * because the language server could not be reached, it rejects with a ServerUnreachableError;
   * short of five where an AI provider, once set, would fill it, it says "needs-ai".
   */
  topicPracticeReady(opts: {
    detects: string[];
    kinds: ExerciseKind[];
    topicId: string;
  }): Promise<boolean | "needs-ai">;
  words(opts?: {
    state?: WordState;
    /**
     * Only these lemma keys (Words filtered by a text, a course unit or a practice session). For a
     * word merged into another one comes the word that stayed, once, with the names in `asked`.
     */
    keys?: string[];
    /** With `keys`: also the meaning rows (`houden~love`) of those words, states only. */
    withMeanings?: boolean;
    query?: string;
    limit?: number;
    offset?: number;
  }): Promise<(WordInfo & { asked?: string[] })[]>;
  /**
   * Native mode: the words of the cards Due today counts, new ones too, earliest due first
   * (Words → Due).
   */
  dueWords(opts?: { limit?: number }): Promise<DueWord[]>;
  /** Native mode: each word's next review (ms), for the cards already started; {} otherwise. */
  nextReviews(): Promise<Record<string, number>>;
}

/** A word whose card is due, with the time it came due. */
interface DueWord extends WordInfo {
  due: number;
}

/** What Practice offers to start from (services.lessonSources). */
export interface LessonSources {
  /** The grammar point you missed most this week (two misses or more), as a grammar page id. */
  weak: { topic: string; misses: number } | null;
  /** Words whose practice comes back by tomorrow evening (and isn't due yet). */
  tomorrow: string[];
}
