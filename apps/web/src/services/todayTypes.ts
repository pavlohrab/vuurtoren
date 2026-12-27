/** The types of Today's data and the services that answer with it. */
import type { KeyValueStorage } from "@app/ai";
import type {
  DayMark,
  Exercise,
  GoalPart,
  ItemRef,
  LessonHolds,
  Minutes,
  RunDisplay,
  Skill,
  StopLevel,
  TextRead,
} from "@app/core";
import type { LiveTodayDeps, createLiveToday } from "./liveToday.js";
import type { AppServices } from "./types.js";

/** @public */
export type { DayMark, GoalPart, LessonHolds, RunDisplay, TextRead };

/** The planned items of the day answered before a lesson, and how many were right. */
export interface Before {
  done: number;
  right: number;
}

export interface TodayOptions {
  aiSentences?: boolean;
  noVoice?: boolean;
  off?: Skill[];
}

/** @public */
export interface WordsGoal {
  stop: StopLevel;
  label: string;
  have: number;
  need: number;
  parts: GoalPart[];
  /** The words started, while none of them counts yet. */
  started?: number;
}

export interface ShelfEntry {
  kind: "story" | "news";
  date: string;
  slug: string;
  title: string;
  level: StopLevel | null;
  words: number;
  minutes: number;
  known: number;
  sources: string[];
  opened: boolean;
  /** Its cover artwork, the same Your texts gives its text once opened. */
  coverArtwork?: number;
}

/** @public */
export interface Slip {
  keys: string[];
  /** The first three words, with their article. */
  words: string[];
}

/** @public */
export interface GrammarSlip {
  id: string;
  title: string;
  percent: number | null;
  state: "new" | "progress" | "mastered";
}

export interface Slips {
  met: (Slip & { textId: string; title: string }) | null;
  mistakes: Slip | null;
  /** The next new words after the day's list. `usedToday`: such words were begun today already. */
  more: (Slip & { usedToday: boolean }) | null;
  /** On Practice: up to ten remembered words, the ones answered longest ago first. */
  known?: Slip | null;
  /**
   * A row leads to the topic's page, which checks its sentences and says when it has none. It never
   * starts a lesson directly: on Practice nothing asks whether the topic has any.
   */
  topics: GrammarSlip[];
}

/** A word as the end of the first day shows it. */
export interface DayWord {
  key: string;
  /** With its article. */
  word: string;
  /** Its English. */
  gloss: string;
}

/** @public */
export interface Weather {
  stage: 0 | 1 | 2 | 3;
  lit: boolean;
  days: number;
  note: boolean;
}

/** @public */
export interface Postcard {
  from: number;
  to: number;
  days: number;
  words: number;
  finished: number;
  sentence: { text: string; title: string } | null;
}

/** @public */
export type LastPart =
  { kind: "exam"; part: string | null } | { kind: "talk" } | { kind: "grammar"; topic: string };

/** @public */
export interface History {
  current?: number;
  best?: number;
  marks: Record<number, DayMark>;
  display: RunDisplay;
}

export interface TodayDataServices {
  /** The texts with seen ranges, by id. */
  textsRead(): Promise<TextRead[]>;
  /** The texts of which 90% was seen, the first finished first. */
  finishedTexts(): Promise<
    { textId: string; level: StopLevel | null; words: number; at: number }[]
  >;
  /** The marks of the last `days` days, 42 by default. The run is the whole run. */
  todayHistory(days?: number): Promise<History>;
  /** Whether today counts as a day already, the graded answers so far and how many it needs. */
  todayCounts(): Promise<{ counts: boolean; answers: number; size: number }>;
  weekPostcard(weekStart: number): Promise<Postcard | null>;
  tomorrowDue(): Promise<{ items: number } | null>;
  wordsGoal(): Promise<WordsGoal | null>;
  todayShelf(): Promise<ShelfEntry[]>;
  weather(): Promise<Weather | null>;
  weatherNoteSeen(): Promise<void>;
  minutesNotice(): Promise<Minutes | null>;
  minutesNoticeSeen(): Promise<void>;
  todayFirst(): Promise<"lesson" | "reading">;
  /** The words whose new card stands in front: saved while reading, or kept for learning. */
  keptForLearning(): Promise<string[]>;
  savedWaiting(): Promise<{ waiting: number; aDay: number } | null>;
  lastPart(): Promise<LastPart | null>;
  commonWordsAgain(): Promise<boolean>;
  firstWeek(): Promise<boolean>;
  storyEnd(textId: string): Promise<{ knows90: boolean; levelLine: boolean }>;
  storyEndSeen(): Promise<void>;
  /**
   * `noVoice` is what the page knows about a Dutch voice, so that the words named are those that
   * the lesson asks. With `only` the other slips are left empty and nothing is read for them:
   * `more` is Today's one, `words` the two that Words shows, `more` and `met`. With `asCards` the
   * words you met are those that open as flashcards, the same ones that `metCards` gives.
   */
  slips(
    place: "today" | "practice",
    opts?: Pick<TodayOptions, "noVoice"> & { only?: "more" | "words"; asCards?: boolean },
  ): Promise<Slips>;
  /**
   * A lesson of the words that `more` names, with one exercise for each. A call while it is being
   * made gets the same lesson.
   */
  startMoreWords(opts?: TodayOptions): Promise<Exercise[]>;
  /**
   * A lesson of the words that `known` names. No card and no date changes; a right answer counts for
   * the skill, as in every lesson on Practice. A call while it is being made gets the same lesson.
   */
  startKnownWords(opts?: TodayOptions): Promise<Exercise[]>;
  /**
   * The next ten words that are due and did not fit in the day's list, the earliest due first, of
   * those that this device can ask. `left` is all that is due, also what can't be asked here; no
   * screen shows it. Null before the list is done, with words in Anki and when there is none.
   */
  moreDue(): Promise<{ refs: ItemRef[]; left: number } | null>;
  /**
   * A lesson of the words that `moreDue` named, with one exercise for each. The answers count as
   * those of the list do. A call while it is being made gets the same lesson. `noVoice` is what
   * `today` was told.
   */
  startMoreDue(opts?: TodayOptions): Promise<Exercise[]>;
  /**
   * The cards of the next ten words of `moreDue` that have one, for Review. Empty where `moreDue`
   * is null.
   */
  moreDueCards(): Promise<number[]>;
  /** The cards of the next ten new words after the day's list, those looked up in a lesson first. */
  moreNewCards(): Promise<number[]>;
  /** The cards of the words that the slip of words met while reading names on that page. */
  metCards(place?: "today" | "practice"): Promise<number[]>;
  /**
   * The words of the learner's first day whose flashcard was answered, in the order of the list.
   * Null on every other day, and for someone who studied before Vuurtoren had a day of theirs.
   */
  firstDayWords(): Promise<DayWord[] | null>;
  /** The words looked up in the day's lesson of these places since its first answer. */
  lookedUpInLesson(refs: readonly ItemRef[]): Promise<string[]>;
}

/** What each of the files behind Today's data gets. */
export type TodayDataDeps = LiveTodayDeps & {
  services: () => AppServices;
  /** The list as Today sees it. */
  list: Pick<
    ReturnType<typeof createLiveToday>,
    | "listNow"
    | "doneDays"
    | "noteDone"
    | "reviewPlan"
    | "openFacts"
    | "notAskedOn"
    | "noteNotAsked"
    | "voiceOff"
  >;
  storage: KeyValueStorage;
  /** The share of the words known in a stored news item or story of the day. */
  coverageOf: (date: string, slug: string) => Promise<number>;
};
