/**
 * Practice services on top of the local database: builds sessions from the learner model,
 * Anki sentences, the learner's own texts and the NLP server, grades answers with the engine
 * and records them as ExerciseAnswered events. Nothing here writes to Anki.
 */
import { type Asked, type Kept, keepsNothing } from "./asked.js";
import {
  ALL_SKILLS,
  sameAgain,
  isMeaningKey,
  splitMeaningKey,
  type AnalyzedToken,
  type DayPlan,
  type EloAnswer,
  type Exercise,
  type ExerciseKind,
  type ExampleSentence,
  type Grade,
  type ItemRef,
  type ItemState,
  type LearnerModel,
  type Skill,
  type StopLevel,
  generate,
  type TopicSentence,
  type WordData,
  type WordForms,
  wordKnowledge,
  splitVerbs,
  tokenKey,
  slotReader,
  observedForms,
  pairCardsIn,
  withObserved,
  normalizeKey,
  distractors,
  askedEnglish,
  sameAnswers,
  sharesMeaning,
  nextStudyDayStart,
  notBefore,
  parseRef,
  studyDayStart,
} from "@app/core";
import {
  type StarterWord,
  starterBand,
  starterKey,
  starterKeys,
  starterLevelOf,
  withListedArticle,
} from "@app/anki";
import { DatabaseTerminatedError } from "@app/db";
import type {
  AppEvent,
  GeneratedSentence,
  GeneratedSentenceSet,
  HeldPlan,
  NativeCardFacts,
  NativeKeyCard,
  StoredText,
  VuurtorenRepository,
  WordInfo,
} from "@app/db";
import type { GlossEntry } from "@app/nlp-client";
import type { KeyValueStorage } from "@app/ai";
import { grammarTopic } from "@app/content";
import { entryOfMeaning, serverAnswered } from "./liveDictionary.js";
import { withoutMerged } from "./liveLearner.js";
import type { LessonReview } from "./liveNative.js";
import { missedCheck } from "./liveToday.js";
import {
  TOPIC_MEMORY_MS,
  countedAt,
  neverCounted,
  rememberServerExamples,
  rememberUsed,
  serverExamples,
  usedDays,
  usedSentences,
} from "./topicSentences.js";
import { startedWords } from "./startedWords.js";
import { markVariety, rememberSentence } from "./sentenceVariety.js";
import { sentencesForMeaning } from "./meaningSentences.js";
import { createStudyDayPlan } from "./studyDayPlan.js";
import { SILENT_MS, type TimeLimit, serverLimits, timeLimit } from "./timeLimit.js";
import { topicOrder } from "./topicOrder.js";
import { type PlanRead, checkWaits, lastAnswers } from "./todayInput.js";
import {
  type StarterNoun,
  lessonNouns,
  starterNouns,
  startersToAsk,
  waits,
} from "./starterNouns.js";
import {
  type StarterVerb,
  askVerbForms,
  askableForms,
  saidLately,
  starterVerbs,
  verbForms,
  verbsWithForms,
} from "./starterVerbs.js";
import {
  STEP_OF,
  stageOf,
  buildLesson,
  canAsk,
  UNGRADED,
  cardGrade,
  openRung,
  passedRung,
  creditRung,
  type WordRungRow,
  type Rung,
  missesByPoint,
  comeBack as engineComeBack,
  anotherExample as engineAnotherExample,
  type GrammarPoint,
  type LessonInput,
  aiCanFillTopic,
  buildTopicSession,
  topicComeBack,
  type TopicSessionInput,
  MIN_TOPIC_ITEMS,
  SENTENCE_KINDS,
  score as lessonScore,
  unknownOthers,
  withArticle,
  withoutArticle,
} from "@app/core";
import { lessonCandidate, lessonSignals, toEloAnswers } from "./lessonSignals.js";
import { createPracticeTuning } from "./practiceTuning.js";
import type { RunOptimizer } from "../native/optimizer.js";
import {
  buildSession,
  checkAnswer,
  createRng,
  gradeAttempt,
  practiceStats,
  review,
} from "../practice/engine.js";
import type { AISentenceReport } from "./aiTypes.js";
import type { SentenceFill, SentenceNeed, UseResult } from "./liveAI.js";
import type { TopicMaterial } from "./liveGrammar.js";
import type { PracticeData } from "@app/nlp-client";
import { firstNewCard } from "./firstNewCard.js";
import { fetchTexts } from "./textBatch.js";
import { AICheckError, NO_DAY_LIST, ServerUnreachableError } from "./errors.js";
import { studyChanged } from "./studyWrites.js";
import type { TodayOptions } from "./todayTypes.js";
import type {
  CountedOverview,
  CountWatch,
  LessonAsk,
  AnswerResult,
  AttemptInput,
  PracticeOptions,
  LessonSources,
  PracticeLadder,
  PracticeOverview,
  TopicPracticeOptions,
} from "./types.js";

type DictEntries = GlossEntry[];

export interface LivePracticeDeps {
  repo: VuurtorenRepository;
  storage?: KeyValueStorage;
  /** Keeps an answer while its word is read, and until its card has it too (asked.ts). */
  asked?: Asked;
  studyReady?: () => Promise<boolean>;
  lang: () => Promise<string>;
  /** The learner's cards are the app's own, not Anki's; absent: they are Anki's. */
  nativeMode?: () => Promise<boolean>;
  model: () => Promise<LearnerModel>;
  /** Dictionary entries per lemma (empty when the dictionary is unavailable). */
  dictionary: (lemmas: string[]) => Promise<Record<string, DictEntries>>;
  /**
   * The same for words that only give wrong choices, which can be many: kept for the session, and
   * from the pack on the device where there is one. Absent: `dictionary`.
   */
  searchDictionary?: (lemmas: string[]) => Promise<Record<string, DictEntries>>;
  /**
   * The entries that are on the device, and whether it has a pack; the server is never asked. Absent:
   * nothing is known to be there.
   */
  dictionaryHere?: (
    lemmas: string[],
  ) => Promise<{ found: Record<string, DictEntries>; pack: boolean }>;
  /** Meanings (Anki gloss first) and article of a word. */
  composeGlosses: (
    info: WordInfo | null,
    entries: DictEntries | undefined,
    pos: string,
    /** The word's key, when `info` is not there to say it: a meaning has its own article. */
    key?: string,
  ) => { glosses: string[]; article: string | undefined };
  data: PracticeData;
  /** The language server can hear speech (the "say" exercise). */
  canListen?: () => Promise<boolean>;
  /** The device has a Dutch voice for the listening exercises; absent: it has. */
  canHear?: () => Promise<boolean>;
  /** Offline sentence translation (cached); missing entries when it is unavailable. */
  translate?: (sentences: string[]) => Promise<Map<string, string>>;
  /** Hit sentences and words of a grammar topic (topic exercises). */
  topicMaterial?: (
    detects: string[],
    examples?: number,
    used?: (sentence: string) => boolean,
  ) => Promise<TopicMaterial>;
  /** "Use it": the AI checks the learner's own sentence; absent or not ready = no such step. */
  aiUse?: {
    ready: () => boolean;
    check: (
      ask: { word: string; meaning?: string; sentence: string },
      left?: AbortSignal,
    ) => Promise<UseResult>;
  };
  /** AI example sentences (docs/ai.md); absent or not ready = no generation. */
  aiSentences?: {
    ready: () => boolean;
    fill: (lang: string, needs: SentenceNeed[], avoid: string[]) => Promise<SentenceFill>;
  };
  /** The starter list and the open stop, for the topics that ask starter words; absent: texts only. */
  starter?: {
    words: () => Promise<readonly StarterWord[]>;
    stop: () => Promise<StopLevel>;
  };
  /** Resolves when nothing of the day's list is being counted. */
  dayCounted?: () => Promise<void>;
  /**
   * Makes the day's list when there is none. Waits for no count, and for a sync only a moment. With
   * `again` also when a sync brought something since, as a look at Today does.
   */
  dayListed?: (o?: { again?: boolean }) => Promise<void>;
  now?: () => number;
  /**
   * The bundled stories' analysis: forms seen there fill in where the language server gives none
   * (offline), next to the forms in the learner's own texts.
   */
  storyTokens?: () => Promise<readonly (readonly AnalyzedToken[])[]>;
  /** The FSRS optimizer, for tuning each skill's schedule; absent: the default schedule. */
  optimizer?: RunOptimizer;
  /** Native mode: the first answer to a word of the day's plan grades its card (liveNative). */
  evidence?: () => {
    exercise: (
      key: string,
      grade: Grade,
      ms: number,
      card: { id: number; since: number },
      saved: (review: LessonReview) => void,
    ) => Promise<unknown>;
    introduce: (
      key: string,
      grade: "good" | "hard",
      card: { id: number; since: number } | undefined,
      saved: (review: LessonReview) => void,
    ) => Promise<unknown>;
    /** Saves `answer` with a right review in the place of `review`. */
    correct: (lang: string, review: LessonReview, answer: AppEvent) => Promise<void>;
  };
}
/** What a miss wrote, for "I said it right". */
interface Missed {
  lang: string;
  key: string;
  at: number;
  ms: number;
  /** The ids of its answers: the first, then those of Try again. */
  answers: string[];
  /** The word's practice item before it. */
  before: ItemState | undefined;
  /** The review it gave the word's card. */
  review?: LessonReview;
  /** That review could not be saved, so the card still waits for its answer. */
  unsaved?: true;
  /** The correction, once asked for. */
  corrected?: Promise<AnswerResult> | undefined;
}

/** Most words per session that get AI sentences. */
export const AI_WORDS_PER_SESSION = 8;
/** A word with fewer good sentences than this gets AI sentences. */
const AI_GOOD_SENTENCES = 3;
/** A grammar topic with fewer hit sentences than this gets AI sentences. */
const AI_TOPIC_FEW = 6;

/** A stored AI sentence as an example sentence (needs its target span). */
function aiExample(g: GeneratedSentence): ExampleSentence[] {
  if (!g.target) return [];
  const e: ExampleSentence = { text: g.text, target: g.target, source: "ai" };
  if (g.translation) e.translation = g.translation;
  return [e];
}

/** A stored AI grammar sentence as a topic sentence (needs its marks). */
function aiTopicSentence(g: GeneratedSentence): TopicSentence[] {
  const marks = g.marks?.filter(([a, b]) => a >= 0 && a < b && b <= g.text.length);
  if (!marks?.length) return [];
  const [a, b] = marks[0]!;
  const t: TopicSentence = {
    text: g.text,
    marks,
    source: "ai",
    key: normalizeKey(g.text.slice(a, b)),
  };
  // The AI's English is machine-made too: no topic cloze on it.
  if (g.translation) {
    t.translation = g.translation;
    t.machineEnglish = true;
  }
  if (g.note) t.note = g.note;
  return [t];
}

/** Kinds the app skips without a Dutch voice, and the one it skips when you can't talk now. */
const HEARD: ReadonlySet<ExerciseKind> = new Set(["dictation", "listen-build"]);
const SPOKEN: ReadonlySet<ExerciseKind> = new Set(["say"]);
const STOPS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];

type PlanItem = NonNullable<LessonInput["scheduled"]>[number];

/** The words of one lesson of the day's plan. */
interface PlanWords {
  items: readonly PlanItem[];
  /** Words marked known that are checked. */
  checks: ReadonlySet<string>;
  /** Planned as new words: met with their card before the first answer. */
  fresh: ReadonlySet<string>;
  /** Words of the levels below the stop. */
  below: ReadonlySet<string>;
  /** The learner's start day. */
  startDay: number | null;
  /** Skills that are switched off. */
  avoid?: ReadonlySet<Skill>;
  /** The screen found no Dutch voice. */
  noVoice?: boolean;
}

/** What a lesson of due words is made from, and what it gives besides its exercises. */
interface Ahead {
  /** The due items, for today or for tomorrow. */
  items: ItemState[];
  /** The plan whose rules it goes by. */
  plan: DayPlan | null;
  /** The words it was made for, and the input for a second go (not with some skills only). */
  words: WordData[];
  input?: LessonAgain;
  /** The time limits of its questions to the server. */
  limits: TimeLimit[];
}
type LessonAgain = Omit<LessonInput, "size" | "only">;

/** What a lesson holds to besides the learner's options. */
interface LessonRules {
  /** It is made before it is opened, so it does not become the running lesson yet. */
  ahead?: Ahead;
  plan?: PlanWords;
  named?: NamedWords;
  /** Words that were found to have nothing to ask: the ones after them get their place. */
  skip?: ReadonlySet<string>;
  /** Of all the looks after the first together: what the server did not say by then is left out. */
  later?: TimeLimit;
  /** Gets the time limit of the first look. */
  limits?: TimeLimit[];
}
/** The words that a lesson by choice names. */
interface NamedWords {
  /** Skills that are switched off. */
  avoid: ReadonlySet<Skill>;
  /** The screen found no Dutch voice. */
  noVoice: boolean;
  /** The rung they are asked at. */
  atRung?: 1 | 2 | 3 | undefined;
}

/** A question to the server that has no answer yet. */
export interface OpenQuestion {
  /** Resolves with its answer, or shortly after it was asked. */
  soon: Promise<void>;
  /** It has a word in it that was not asked about before. */
  isFirst: boolean;
}

/** What is known about the words and cards of a list. */
export interface RefFacts {
  cards: readonly NativeCardFacts[];
  /** The words of the refs and cards, and maybe more. */
  words: readonly WordInfo[];
  /** The merged names, with the word each is now. */
  moved: ReadonlyMap<string, string>;
}

/** What the texts say about the words that were looked for in them. */
interface TextWords {
  version: string;
  looked: Set<string>;
  occ: Map<string, Occurrence>;
  seen: ReadonlyMap<string, WordForms>;
}

const goodSentences = (xs: readonly ExampleSentence[]) =>
  xs.filter((x) => {
    const n = x.text.split(/\s+/).filter(Boolean).length;
    return n >= MIN_SENTENCE_WORDS && n <= MAX_SENTENCE_WORDS;
  }).length;
/** Distinct words a topic session looks up (forms, dictionary). */
const TOPIC_WORDS = 40;
/** Topics whose examples are counted in the background, and how long a count is good for. */
const COUNT_TOPICS = 4;
const COUNT_AGAIN_MS = 30 * 86_400_000;
/** Server examples the ready check asks for (the session asks for its full count). */
const READY_EXAMPLES = 10;

const DEFAULT_SIZE = 20;
/** Most sentences translated for one lesson (the translator is local but not instant). */
const MAX_TRANSLATE = 80;
const DAY_MS = 86_400_000;

function practiceDayLimits(now: number): [number, number] {
  const tomorrow = nextStudyDayStart(now);
  return [tomorrow, nextStudyDayStart(tomorrow)];
}
/** Kinds that need a short sentence, and the most words that fits them all (generate.ts). */
const SHORT: ReadonlySet<ExerciseKind> = new Set(["scramble", "listen-build", "dictation", "say"]);
const SHORT_WORDS = 8;
/** Words whose English is asked for at a time in a lesson of chosen kinds. */
const TRANSLATE_WORDS = 20;
/** The grammar topic that also asks the starter nouns. */
const GENDER_TOPIC = "de-het";
/** The grammar topics that also ask the starter verbs, both with the kind `perfect`. */
const VERB_TOPICS: ReadonlySet<string> = new Set(["perfect-tense", "hebben-or-zijn"]);
/** Topics that ask a word on its own, so the word is remembered as shown. */
const asksWords = (topicId: string) => topicId === GENDER_TOPIC || VERB_TOPICS.has(topicId);
/** A starter verb with its forms. */
type AskedVerb = ReturnType<typeof verbsWithForms>[number];
/** Verbs of the open stop, and of those the learner knows, whose forms are asked for at a time. */
const VERBS_ASKED = 40;
/** The grammar page of each grammar point (for "practise the one you miss most"). */
const TOPIC_OF_POINT: Record<GrammarPoint, string> = {
  gender: "de-het",
  "adjective-e": "adjective-inflection",
  perfect: "perfect-tense",
  separable: "separable-verbs",
  "verb-form": "imperfect-tense",
  "word-order": "word-order-v2",
};
/** Recall at which another word in a sentence counts as known (algorithms.md 5.7.4). */
const KNOWN_RECALL = 0.8;
/** Words in a lesson (algorithms.md 5.7.8). */
const LESSON_WORDS = 10;
/** Exercise kinds the engine knows (older answers of a removed kind are skipped). */
export const KNOWN_KINDS: ReadonlySet<string> = new Set(Object.keys(STEP_OF));
/** Texts scanned for example sentences (most recent first). */
const MAX_TEXTS = 15;
const MIN_SENTENCE_WORDS = 4;
const MAX_SENTENCE_WORDS = 16;
const SENTENCES_PER_WORD = 3;
/** Wiktionary part of speech -> spaCy universal POS, for words absent from the texts. */
const UPOS: Record<string, string> = {
  noun: "NOUN",
  name: "PROPN",
  verb: "VERB",
  adj: "ADJ",
  adv: "ADV",
  pron: "PRON",
  prep: "ADP",
  postp: "ADP",
  num: "NUM",
  conj: "CCONJ",
  intj: "INTJ",
  // The names in the starter list.
  adjective: "ADJ",
  adverb: "ADV",
  pronoun: "PRON",
  preposition: "ADP",
  numeral: "NUM",
  conjunction: "CCONJ",
  interjection: "INTJ",
  determiner: "DET",
  particle: "PART",
  "proper noun": "PROPN",
};
const FORM_POS = new Set(["VERB", "ADJ", "NOUN"]);

/** Words that practice offers as new: those being learned or already known. */
const isPractisable = (w: WordInfo) => w.state === "learning" || w.state === "known";
const NO_WORDS: ReadonlySet<string> = new Set();
const NO_KINDS: ReadonlySet<ExerciseKind> = new Set();
/** The words a lesson by choice leaves out, by why; `out` has them all. */
interface KeptOut {
  carded: ReadonlySet<string>;
  waiting: ReadonlySet<string>;
  out: ReadonlySet<string>;
}
const NOTHING_OUT: KeptOut = { carded: NO_WORDS, waiting: NO_WORDS, out: NO_WORDS };
/** Wrong choices without which there is no choice exercise, and how many a named word gets. */
const LEAST_CHOICES = 2;
const ENOUGH_CHOICES = 6;
/** Words per dictionary call when looking for them (the device drops all after 2,000). */
const LOOKUP_BATCH = 500;
/**
 * How long a lesson of named words waits for the other words' data, which only give wrong choices, and
 * how long a lesson of chosen kinds waits for the server in all. Every other lesson looks for more
 * words, when the first ones do not fill it, within the same time.
 */
const CHOICES_MS = 5000;
/** How long the server is not asked again for the English of a word it gave none for. */
const ENGLISH_AGAIN_MS = 60_000;
/** A server that is away says so within this time. */
const AT_ONCE_MS = 1000;
/** How long the first look for the words of a lesson waits for the server in all. */
const FIRST_LOOK_MS = 15_000;

/**
 * Words whose practice items count as today's and tomorrow's work: every word except an ignored
 * one. A word you practiced comes back on its schedule whatever its state, also a word you only
 * tapped. A word you never practiced has no items, so it is never due (algorithms.md 5.7.2).
 */
const keepsSchedule = (w: WordInfo) => w.state !== "ignored";
/** A word with a started card has that card as its one schedule (S9): its items are left out. */
const withoutCards = (items: readonly ItemState[], carded: ReadonlySet<string>): ItemState[] =>
  items.filter((i) => !carded.has(i.key));
/** The items that count: not of an ignored word, and not of a word in `carded`. */
function scheduledItems(
  items: readonly ItemState[],
  infos: readonly WordInfo[],
  carded: ReadonlySet<string>,
): ItemState[] {
  const eligible = new Set(infos.filter(keepsSchedule).map((w) => w.key));
  return withoutCards(items, carded).filter((i) => eligible.has(i.key));
}

/** The words a lesson names, each once: a word that was merged into another one is that one. */
function namedWords(keys: readonly string[], moved: ReadonlyMap<string, string>): Set<string>;
function namedWords(
  keys: readonly string[] | undefined,
  moved: ReadonlyMap<string, string>,
): Set<string> | null;
function namedWords(keys: readonly string[] | undefined, moved: ReadonlyMap<string, string>) {
  return keys ? new Set(keys.map((k) => moved.get(k) ?? k)) : null;
}

/** What the texts tell about a word: lemma, part of speech, frequency, usable sentences. */
interface Occurrence {
  lemma: string;
  pos: string;
  zipf: number;
  /** The sentences where it is a noun or a name, and those where it is another sort of word. */
  sentences: { noun: ExampleSentence[]; other: ExampleSentence[] };
  /** The title of the text that the sentence on the word's card is from. */
  cardTitle?: string;
}

const isNounSort = (pos: string): boolean => pos === "NOUN" || pos === "PROPN";

/** The sentences where the word is of the sort it is asked as; both when its sort is not known. */
const sentencesAs = (o: Occurrence | undefined, pos: string): ExampleSentence[] => {
  if (!o) return [];
  const { noun, other } = o.sentences;
  return pos === "X" ? [...noun, ...other] : isNounSort(pos) ? noun : other;
};
/** The texts may have too few sentences of the sort that the word is asked as. */
const needsSentences = (o: Occurrence | undefined): boolean => {
  if (!o) return true;
  const counts = [o.sentences.noun.length, o.sentences.other.length].filter((n) => n > 0);
  return !counts.length || Math.min(...counts) < 2;
};

/** A sentence as a card has it: its spaces and line ends are single spaces. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Surface forms a word is known to take: lemma, server forms and regular suffixes. */
function surfaceForms(lemma: string, pos: string, forms: WordForms | undefined): Set<string> {
  const out = new Set<string>([lemma]);
  const add = (x: string | undefined) => x && out.add(x.toLowerCase());
  if (forms) {
    add(forms.participle);
    forms.past?.forEach(add);
    Object.values(forms.present ?? {}).forEach(add);
    add(forms.plural);
    add(forms.diminutive);
    add(forms.inflected);
    add(forms.comparative);
    add(forms.superlative);
  }
  if (pos === "NOUN") for (const suf of ["s", "en", "je", "tje"]) out.add(lemma + suf);
  if (pos === "ADJ") out.add(lemma + "e");
  if (pos === "VERB" && lemma.endsWith("en") && lemma.length > 4) {
    // Regular conjugation only; the bare stem is left out on purpose ("werken" vs the noun "werk").
    const stem = lemma.slice(0, -2);
    for (const suf of ["t", "te", "ten", "de", "den", "end"]) out.add(stem + suf);
    out.add(`ge${stem}d`).add(`ge${stem}t`);
  }
  return out;
}

/**
 * Find [start, end) of `lemma` or one of its known surface forms in `sentence`: whole-word,
 * case-insensitive, no prefix guessing ("Zij" is not "zijn", "manier" is not "man"). Returns
 * null when the word does not occur, so the caller can drop the sentence.
 *
 * TODO: prefer the note's bold/cloze-marked target (`extractMarked` in @app/anki) once
 * packages/db can carry a `sentenceTarget` for Anki sentences.
 */
export function locateWord(
  sentence: string,
  lemma: string,
  opts: { forms?: WordForms; pos?: string } = {},
): [number, number] | null {
  const known = surfaceForms(lemma.toLowerCase(), opts.pos ?? "", opts.forms);
  for (const m of sentence.matchAll(/\p{L}+/gu)) {
    if (known.has(m[0].toLowerCase())) return [m.index, m.index + m[0].length];
  }
  return null;
}

/** At most `short` words long, and always so without a limit. */
const isShort = (text: string, short: number | undefined): boolean =>
  short === undefined || text.split(/\s+/).filter(Boolean).length <= short;

/**
 * Usable example sentences of the analysed texts, grouped by the practised keys: three for a word as
 * a noun and three as another sort.
 * With `short`, three of at most that many words and three longer ones.
 */
function sentencesFromTexts(
  { tokens, content, title }: AnalysedText,
  model: LearnerModel,
  wanted: Set<string>,
  into: Map<string, Occurrence>,
  short?: number,
  /** The sentence on a word's card, by key. */
  onCards?: ReadonlyMap<string, string>,
): void {
  const spans = new Map<number, { start: number; end: number; words: number }>();
  for (const t of tokens) {
    const s = spans.get(t.sent) ?? { start: t.start, end: t.end, words: 0 };
    s.end = t.end;
    if (t.is_word) s.words++;
    spans.set(t.sent, s);
  }
  const split = splitVerbs(tokens);
  const slotOf = slotReader(tokens);
  for (const t of tokens) {
    if (!t.is_word || t.particle_of !== null) continue;
    const key = tokenKey(t, model, split.has(t.i));
    if (!wanted.has(key)) continue;
    const occ = into.get(key) ?? {
      lemma: t.lemma,
      pos: t.pos,
      zipf: t.zipf,
      sentences: { noun: [], other: [] },
    };
    into.set(key, occ);
    const s = spans.get(t.sent);
    const onCard = occ.cardTitle === undefined ? onCards?.get(key) : undefined;
    if (s && onCard && oneLine(content.slice(s.start, s.end)) === onCard) occ.cardTitle = title;
    if (!s || s.words < MIN_SENTENCE_WORDS || s.words > MAX_SENTENCE_WORDS) continue;
    const text = content.slice(s.start, s.end);
    const { noun, other } = occ.sentences;
    if (text.includes("\n") || [...noun, ...other].some((x) => x.text === text)) continue;
    const same = isNounSort(t.pos) ? noun : other;
    const alike = same.filter((x) => isShort(x.text, short) === isShort(text, short));
    if (alike.length >= SENTENCES_PER_WORD) continue;
    const sentence: ExampleSentence = {
      text,
      target: [t.start - s.start, t.end - s.start],
      source: "text",
      title,
    };
    // Which form the word has here ("jij bakt"), so a blank's options take the same one.
    const slot = slotOf(t.i);
    if (slot) sentence.slot = slot;
    same.push(sentence);
  }
}

/** An analysed text for practice, and a version that changes when its text or analysis does. */
interface AnalysedText {
  tokens: AnalyzedToken[];
  content: string;
  title: string;
  version: string;
}

const textVersion = (t: StoredText): string =>
  [t.id, t.analyzerVersion ?? "", t.analyzedAt ?? 0, t.content.length, t.tokens?.length ?? 0].join(
    ":",
  );

/** This device said in full once that a word moves up. */
const MOVED_UP_KEY = "vuurtoren.movedUp";
/** The result of an answer waits this long to know whether its word moves up. */
const MOVED_UP_MS = 200;

/** The practice skills are tuned this long after the start, or when a lesson opens. */
const TUNE_AFTER_MS = 20_000;

/** Below this many known words a learner is a beginner: no perfect or past tense yet. */
const BEGINNER_KNOWN = 800;

/** A grammar lesson of the day's plan that is not opened yet. */
export interface GrammarAhead {
  exercises: Exercise[];
  /** The language server did not answer: with it the lesson may be another one. */
  unreachable: boolean;
  /** Called when the learner gets the lesson: only then are its sentences shown ones. */
  opened: () => void;
}

/** A lesson and what it was made from. */
interface Built {
  exercises: Exercise[];
  words: WordData[];
  input?: LessonAgain;
}
const NO_LESSON: Built = { exercises: [], words: [] };

/** A lesson of due words, made once: when it is first run. */
interface DueLesson {
  run: () => Promise<Built>;
  /** Set when it is made. */
  built?: Built;
  running?: Promise<Built>;
  /** Made without the server's answers. */
  degraded: boolean;
}
const NOTHING_DUE: DueLesson = {
  run: () => Promise.resolve(NO_LESSON),
  built: NO_LESSON,
  degraded: false,
};
/** A due lesson prepared while the language server was away is tried again after this long. */
const DEGRADED_MS = 10 * 60_000;

/** The skills of a lesson when the learner limited them, else null. */
function limited({ skills, noVoice }: LessonAsk): Skill[] | null {
  if (!skills) return null;
  // Without a Dutch voice the screen leaves Listening out by itself: not the learner's choice.
  const off = ALL_SKILLS.filter((sk) => !skills.includes(sk));
  return off.some((sk) => sk !== "listening" || !noVoice) ? skills : null;
}
const isGraded = (e: Exercise) => !UNGRADED.has(e.kind);

/** Create the practice part of AppServices. */
export function createLivePractice(deps: LivePracticeDeps) {
  /** The running lesson's input, for a missed word's second go. */
  let lastLesson: LessonAgain | null = null;
  /**
   * The running topic session: what it was made of, its exercises, and the English of its starter
   * nouns (they have no sentence to say what they mean).
   */
  let lastTopic: {
    input: Omit<TopicSessionInput, "size">;
    shown: Exercise[];
    meanings: ReadonlyMap<string, string>;
  } | null = null;
  const { repo } = deps;
  const clock = deps.now ?? Date.now;
  const serverLimit = serverLimits(clock);
  /** Without the server its data is empty, which is no answer. */
  const dataCame = () => !deps.data.degraded();
  const tuning = createPracticeTuning({
    repo,
    ...(deps.optimizer ? { optimizer: deps.optimizer } : {}),
    now: clock,
  });
  /**
   * Languages whose skills wait to be checked for tuning, or were in this session. The check counts
   * every answer, so it waits until the app has started, or until a lesson has opened.
   */
  const tuneAt = performance.now() + TUNE_AFTER_MS;
  const tuneChecked = new Map<string, "waits" | "done">();
  /** Tune the skills that are due, once a session, in the background (never awaited). */
  function tuneNow(lang: string): void {
    if (!deps.optimizer || tuneChecked.get(lang) === "done") return;
    tuneChecked.set(lang, "done");
    void tuning.autoTune(lang).catch((e: unknown) => console.warn("Practice tuning failed:", e));
  }
  function tuneLater(lang: string): void {
    if (!deps.optimizer || tuneChecked.has(lang)) return;
    tuneChecked.set(lang, "waits");
    setTimeout(() => tuneNow(lang), Math.max(0, tuneAt - performance.now()));
  }

  /**
   * The parameters the running lesson began with. They stay for its answers when a tuning ends
   * during it, here or on another device. A read that failed is not kept: the next answer reads
   * them again.
   */
  let lessonParams: {
    lang: string;
    params: Promise<ReadonlyMap<Skill, readonly number[]>> | null;
  } | null = null;
  function paramsInUse(lang: string) {
    const lesson = lessonParams;
    if (lesson?.lang !== lang) return tuning.params(lang);
    if (lesson.params) return lesson.params;
    const params = tuning.params(lang);
    lesson.params = params;
    params.catch(() => (lesson.params = null));
    return params;
  }
  /** Open a lesson: what `build` makes, and the tuning after it, so the lesson does not wait. */
  async function openLesson(build: () => Promise<Exercise[]>): Promise<Exercise[]> {
    const lang = await deps.lang();
    lessonParams = { lang, params: null };
    void paramsInUse(lang);
    const lesson = await build();
    tuneNow(lang);
    return lesson;
  }

  /** In-memory copy of practice_items per language (avoids re-reading every answer). */
  const itemCache = new Map<string, Map<string, ItemState>>();
  const itemId = (key: string, skill: Skill) => `${key}\u0000${skill}`;
  const dayPlan = createStudyDayPlan<string[]>(
    "practice",
    deps.storage,
    deps.studyReady,
    () => repo.deviceId,
  );

  /**
   * The words a lesson by choice leaves out: those with a started card, which have no practice items,
   * and those whose check of "I know it" still waits (S20). An answer by choice would take the place
   * of the check. In Anki mode none.
   */
  async function keptOut(lang: string, items: Promise<ItemState[]>): Promise<KeptOut> {
    if (!(await deps.nativeMode?.())) return NOTHING_OUT;
    const [cards, marks, startDay, practised] = await Promise.all([
      repo.nativeCardFacts(lang),
      repo.knownMarks(lang),
      repo.startDay(lang),
      items,
    ]);
    const carded: ReadonlySet<string> = new Set(cards.flatMap((c) => (c.key ? [c.key] : [])));
    const answered = lastAnswers(practised, cards);
    const waiting: ReadonlySet<string> = new Set(
      startDay === null
        ? []
        : marks.filter((m) => checkWaits(m, startDay, answered)).map((m) => m.key),
    );
    return { carded, waiting, out: new Set([...carded, ...waiting]) };
  }

  /** The words to practice: a word that was merged into another one is asked as that one. */
  async function practiceWords(
    lang: string,
    o?: { statesOnly: true },
  ): Promise<{ infos: WordInfo[]; moved: ReadonlyMap<string, string> }> {
    const [all, moved] = await Promise.all([repo.words(lang, o), repo.nativeWordsNow(lang)]);
    return { infos: moved.size ? all.filter((w) => !moved.has(w.key)) : all, moved };
  }

  /** The day's list is still to be made. */
  const listComes = async (held: HeldPlan | null): Promise<boolean> =>
    !held && deps.dayListed !== undefined && ((await deps.nativeMode?.()) ?? false);

  /** The items due today and not answered. They stay for the day, or until its list is made again. */
  async function plannedItems(
    lang: string,
    items: ItemState[],
    now: number,
    held: HeldPlan | null,
  ) {
    const day = studyDayStart(now);
    const end = nextStudyDayStart(now);
    const open = items.filter((i) => (i.lastReview ?? -Infinity) < day && i.due < end);
    const kept = await dayPlan(
      lang,
      day,
      async () => open.map((i) => itemId(i.key, i.skill)),
      (await listComes(held)) ? null : held?.id,
    );
    // A merge since then: the word that stayed has the items.
    const moved = await repo.nativeWordsNow(lang);
    const ids = new Set(
      kept.map((id) => {
        const [key, skill] = id.split("\u0000") as [string, Skill];
        return itemId(moved.get(key) ?? key, skill);
      }),
    );
    const planned = open
      .filter((i) => ids.has(itemId(i.key, i.skill)))
      .map((i) => ({ ...i, due: Math.min(i.due, now) }));
    // The others came with a sync since then.
    return { planned, late: open.length > planned.length };
  }

  const dueNow = async (lang: string, items: ItemState[], now: number) =>
    (await plannedItems(lang, items, now, await repo.planAt(lang, now))).planned;

  const noList = () => new Error(NO_DAY_LIST);

  function tomorrowItems(items: ItemState[], planned: ItemState[], now: number) {
    const [, afterTomorrow] = practiceDayLimits(now);
    const remaining = new Set(planned.map((i) => itemId(i.key, i.skill)));
    return items.filter((i) => i.due < afterTomorrow && !remaining.has(itemId(i.key, i.skill)));
  }

  /** Re-read the items from the database and refresh the cache. */
  async function loadItems(lang: string): Promise<ItemState[]> {
    const items = await repo.practiceItems(lang);
    itemCache.set(lang, new Map(items.map((i) => [itemId(i.key, i.skill), i])));
    return items;
  }

  /** The items of now, and those due in the lessons of today. */
  async function readDue(lang: string, now: number) {
    const loaded = loadItems(lang);
    const [items, { infos }, { carded, out }] = await Promise.all([
      loaded,
      // Keys and states are all the counts need: no notes' text (3.7 MB on 5,000 words).
      practiceWords(lang, { statesOnly: true }),
      keptOut(lang, loaded),
    ]);
    const live = scheduledItems(items, infos, out);
    const held = await repo.planAt(lang, now);
    const { planned, late } = await plannedItems(lang, live, now, held);
    return { items, infos, carded, live, planned, late, held, plan: held?.plan ?? null };
  }
  type Due = Pick<Awaited<ReturnType<typeof readDue>>, "infos" | "planned" | "plan">;

  /**
   * The lessons of due words as counted, so the lesson that starts is the one that was announced.
   * One for each use (today, tomorrow), kept until its items change.
   */
  const dueLessons = new Map<string, { of: string; at: number; lesson: DueLesson }>();

  /** The lesson of these due items at `now`; the same one as long as the items are the same. */
  async function dueLesson(
    use: "today" | "tomorrow",
    ask: LessonAsk,
    lang: string,
    { planned, infos, plan }: Due,
    now: number,
    retry = false,
  ): Promise<DueLesson> {
    const skills = limited(ask);
    if (!planned.some((i) => (ask.skills ?? ALL_SKILLS).includes(i.skill))) return NOTHING_DUE;
    const state = new Map(infos.map((w) => [w.key, w.state]));
    const of = JSON.stringify([
      lang,
      studyDayStart(now),
      ask.size ?? null,
      ALL_SKILLS.filter((sk) => (ask.skills ?? ALL_SKILLS).includes(sk)),
      skills !== null,
      // Its rules: the day's list can be there since the last count.
      plan && [plan.day, plan.stop],
      // "Say it" and "use it" go when the phone's speech or the AI does.
      await canSpeak(),
      deps.aiUse?.ready() ?? false,
      planned.map((i) => [i.key, i.skill, state.get(i.key)]),
    ]);
    const had = dueLessons.get(use);
    if (had?.of === of && !(retry && had.lesson.degraded && clock() - had.at > DEGRADED_MS))
      return had.lesson;
    const lesson: DueLesson = {
      degraded: false,
      run: () => (lesson.running ??= make()),
    };
    const entry = { of, at: clock(), lesson };
    const make = async () => {
      const ahead: Ahead = { items: planned, plan, words: [], limits: [] };
      const opts = { ...ask, dueOnly: true };
      try {
        const exercises = await (skills
          ? lessonOfSkills(opts, skills, lang, now, { ahead })
          : startLesson(opts, lang, now, { ahead }));
        lesson.degraded = ahead.limits.some((l) => l.over()) || deps.data.degraded();
        entry.at = clock();
        const { words, input } = ahead;
        return (lesson.built = { exercises, words, ...(input ? { input } : {}) });
      } catch (e) {
        if (dueLessons.get(use) === entry) dueLessons.delete(use);
        throw e;
      }
    };
    dueLessons.set(use, entry);
    return lesson;
  }

  /** Lessons waiting to be counted: one is made at a time, today's before the others. */
  const queue: (() => Promise<void>)[] = [];
  let working = false;
  /** The lesson being made for a count now. */
  let making: Promise<unknown> | null = null;
  function inBackground(
    lesson: DueLesson,
    first: boolean,
    signal: AbortSignal | undefined,
  ): Promise<Built> {
    return new Promise((resolve, reject) => {
      const job = async () => {
        try {
          signal?.throwIfAborted();
          // The day's own count goes first: never two at the same time.
          await deps.dayCounted?.().catch(() => undefined);
          signal?.throwIfAborted();
          const run = lesson.run();
          making = run.catch(() => undefined).then(() => (making = null));
          resolve(await run);
        } catch (e) {
          reject(e as Error);
        }
      };
      if (first) queue.unshift(job);
      else queue.push(job);
      void work();
    });
  }
  async function work(): Promise<void> {
    if (working) return;
    working = true;
    for (let job = queue.shift(); job; job = queue.shift()) await job();
    working = false;
  }

  /**
   * The counts. The numbers of exercises come from the lessons themselves, which are made in the
   * background; `watch.onPart` gets what is known before each of them.
   */
  async function practiceOverview(
    ask: LessonAsk = {},
    watch: CountWatch = {},
  ): Promise<PracticeOverview> {
    const lang = await deps.lang();
    const now = clock();
    const [first, lastAnswer] = await Promise.all([readDue(lang, now), repo.lastAnswerAt(lang)]);
    let read = first;
    /** The day's list was made, or made again, since the due words were read. */
    const isOther = async () => (await repo.planAt(lang, now))?.id !== read.held?.id;
    if (read.held && read.late && deps.dayListed) {
      await deps.dayListed({ again: true }).catch(() => undefined);
      watch.signal?.throwIfAborted();
      if (await isOther()) read = await readDue(lang, now);
    }
    const { items, carded } = read;
    let { infos, live, planned, plan } = read;
    tuneLater(lang);
    // What was learned in practice stays learned when the word has a card.
    const stats = practiceStats(scheduledItems(items, infos, NO_WORDS), now);
    const practised = new Set(items.map((i) => i.key));
    const bySkill = (xs: readonly { skill: Skill }[]) => {
      const out: Partial<Record<Skill, number>> = {};
      for (const { skill } of xs) out[skill] = (out[skill] ?? 0) + 1;
      return out;
    };
    let part: CountedOverview = {
      waitingBySkill: bySkill(planned),
      learned: stats.learned,
      bySkill: stats.bySkill,
      newAvailable: infos.filter(
        (w) => w.state === "learning" && !practised.has(w.key) && !carded.has(w.key),
      ).length,
      cardWords: carded.size,
      lastSession: lastAnswer,
      degraded: deps.data.degraded(),
    };
    let drawn = false;
    // The day's list may still be made, after a sync that runs. The lesson goes by its rules.
    if (!plan && deps.dayCounted && (planned.length > 0 || (await listComes(null)))) {
      watch.onPart?.({ ...part, counting: true });
      await watch.when?.();
      drawn = true;
      await deps.dayCounted().catch(() => undefined);
      watch.signal?.throwIfAborted();
      read = await readDue(lang, now);
      ({ infos, live, planned, plan } = read);
    }
    const made = async (lesson: DueLesson, first = false): Promise<Exercise[]> => {
      if (!lesson.built) {
        watch.onPart?.({ ...part, counting: true });
        if (!drawn && !lesson.running) await watch.when?.();
        drawn = true;
        await inBackground(lesson, first, watch.signal);
        watch.signal?.throwIfAborted();
      }
      return lesson.built!.exercises.filter(isGraded);
    };

    const skills = limited(ask);
    const inLesson = skills ? planned.filter((i) => skills.includes(i.skill)) : planned;
    const lesson = await dueLesson("today", ask, lang, read, now, true);
    const today = await made(lesson, true);
    if (await isOther()) return practiceOverview(ask, watch);
    const due = today.length;
    // Without the list a lesson can be empty that is not with it: the number is not known.
    if (due === 0 && inLesson.length > 0 && (await listComes(read.held))) throw noList();
    part = {
      ...part,
      due,
      dueBySkill: bySkill(today),
      more: due >= (ask.size ?? LESSON_WORDS) && inLesson.length > due,
      degraded: lesson.degraded || deps.data.degraded(),
    };
    // With nothing left to do today, what has no exercise now is tried again tomorrow.
    const [morning, dayEnd] = practiceDayLimits(now);
    const next = {
      infos,
      planned: tomorrowItems(live, due ? planned : [], now).map((i) => ({
        ...i,
        due: Math.min(i.due, morning),
      })),
      plan: plan && { ...plan, day: morning, dayEnd },
    };
    const then = await made(await dueLesson("tomorrow", ask, lang, next, morning, true));
    if (await isOther()) return practiceOverview(ask, watch);
    return { ...part, due, tomorrow: then.length };
  }

  /** Whether a word was used right, kept until the next answer (a word card asks often). */
  let usedCache: { lang: string; at: number; any: Promise<boolean> } | null = null;

  /** The words among `keys` that were remembered on two days on their flashcards: at Understand. */
  async function rememberedWords(
    lang: string,
    keys: readonly string[],
    before = Infinity,
  ): Promise<Set<string>> {
    const words = await repo.remembered(lang, keys);
    return new Set(
      [...words].flatMap(([key, w]) => ((w.reachedAt ?? before) < before ? [key] : [])),
    );
  }

  const isUse = (a: EloAnswer) => !a.fromTopic && a.result >= 0.5 && stageOf(STEP_OF[a.kind]) === 4;

  /** The words that have something to count, or only `only`, with the rung each counts at. */
  async function rungRows(only?: readonly string[]): Promise<WordRungRow[]> {
    const lang = await deps.lang();
    const moved = await repo.nativeWordsNow(lang);
    /** The word of a key, by the name it has now: `bank` of `bank~bench`. */
    const wordOf = (key: string): string => {
      const { lemma } = splitMeaningKey(key);
      return moved.get(lemma) ?? lemma;
    };
    const [rows, infos, marks, startDay, starter, remembered] = await Promise.all([
      only === undefined
        ? repo.practiceAnswers(lang)
        : Promise.all(only.map((key) => repo.practiceAnswers(lang, key))).then((of) => of.flat()),
      only === undefined
        ? repo.words(lang, { statesOnly: true })
        : repo.wordsByKeys(lang, [...new Set(only.flatMap((key) => [key, wordOf(key)]))]),
      repo.knownMarks(lang),
      repo.startDay(lang),
      deps.starter?.words() ?? [],
      repo.remembered(lang, only),
    ]);
    const marked = new Map(marks.map((m) => [m.key, m.at]));
    const today = studyDayStart(clock());
    // A word of the learner model that is known has a known card, or is marked. A merged name reads
    // as the word that stayed, which has its own entry.
    const known = new Set(
      infos.flatMap((w) => (w.state === "known" && !moved.has(w.key) ? [w.key] : [])),
    );
    const pKnown = new Map(infos.map((w) => [w.key, w.pKnown]));
    const answers = new Map<string, EloAnswer[]>();
    for (const a of toEloAnswers(rows, KNOWN_KINDS)) {
      if (a.fromTopic) continue;
      const of = answers.get(a.key);
      if (of) of.push(a);
      else answers.set(a.key, [a]);
    }
    const ranks = new Map<string, number>();
    for (const w of starter) {
      const key = starterKey(w);
      ranks.set(key, Math.min(w.rank, ranks.get(key) ?? Infinity));
    }
    // A merged word has the best rank of its names.
    const own = new Map(ranks);
    for (const [from, to] of moved) {
      const went = own.get(splitMeaningKey(from).lemma);
      const word = splitMeaningKey(to).lemma;
      if (went !== undefined) ranks.set(word, Math.min(went, ranks.get(word) ?? Infinity));
    }
    // An ignored word is in no count and no goal, and neither are its meanings.
    const ignored = new Set(infos.flatMap((w) => (w.state === "ignored" ? [w.key] : [])));
    const keys =
      only ?? new Set([...answers.keys(), ...marked.keys(), ...known, ...remembered.keys()]);
    return [...keys]
      .filter((key) => !ignored.has(key) && !ignored.has(wordOf(key)))
      .map((key) => {
        const of = answers.get(key) ?? [];
        const markedAt = marked.get(key);
        return {
          key,
          rank: ranks.get(splitMeaningKey(key).lemma) ?? null,
          credit: creditRung(of, key, startDay, {
            marked: marked.has(key),
            cardKnown: known.has(key),
            remembered: (remembered.get(key)?.reachedAt ?? null) !== null,
          }),
          use: of.some(isUse),
          pKnown: pKnown.get(key) ?? 0,
          ...(markedAt !== undefined &&
          startDay !== null &&
          markedAt >= startDay &&
          !of.some((a) => a.at > markedAt)
            ? { unchecked: true as const }
            : {}),
          ...(of.some((a) => a.at >= today && a.result >= 0.5 && stageOf(STEP_OF[a.kind]) >= 2)
            ? { builtToday: true as const }
            : {}),
        };
      });
  }

  /** The rows of one meaning, or of a word and its meanings. */
  async function readRowsOf(key: string): Promise<WordRungRow[]> {
    const lang = await deps.lang();
    const word = (await repo.nativeWordsNow(lang)).get(key) ?? key;
    const meanings = word.includes("~") ? [] : await repo.meaningWords(lang, [word]);
    return rungRows([word, ...meanings.map((w) => w.key)]);
  }

  /**
   * The word card asks its step and its ladder at the same moment: one read. A later question reads
   * again, since an answer can have come in between.
   */
  const rowsRead = new Map<string, Promise<WordRungRow[]>>();
  function rowsOf(key: string): Promise<WordRungRow[]> {
    let read = rowsRead.get(key);
    if (!read) {
      rowsRead.set(key, (read = readRowsOf(key)));
      queueMicrotask(() => rowsRead.delete(key));
    }
    return read;
  }

  const bestOf = (rows: readonly WordRungRow[]) =>
    Math.max(0, ...rows.map((r) => r.credit)) as Rung;

  /** The rung of one meaning, or of a word: the best one of the word and its meanings. */
  const wordRung = async (key: string): Promise<Rung> => bestOf(await rowsOf(key));

  async function anyUsed(): Promise<boolean> {
    const lang = await deps.lang();
    if (!usedCache || usedCache.lang !== lang || clock() - usedCache.at > 10 * 60_000) {
      const any = repo
        .practiceAnswers(lang)
        .then((rows) => toEloAnswers(rows, KNOWN_KINDS).some(isUse));
      usedCache = { lang, at: clock(), any };
    }
    return usedCache.any;
  }

  /**
   * The steps there are, and the one a word is at by the counts. Use shows with an AI, or once a
   * word got there.
   */
  async function practiceLadder(key?: string): Promise<PracticeLadder> {
    const [any, rows] = await Promise.all([anyUsed(), key === undefined ? [] : rowsOf(key)]);
    return {
      stages: deps.aiUse?.ready() || any ? 4 : 3,
      ...(key !== undefined ? { stage: rows.some((r) => r.use) ? 4 : bestOf(rows) } : {}),
    };
  }

  /** Words worth practising now: due first, then new learning words, then known ones. */
  function chooseWords(
    infos: WordInfo[],
    items: ItemState[],
    skills: Skill[] | undefined,
    cap: number,
    now: number,
    rng: () => number,
  ): WordInfo[] {
    const eligible = new Map(infos.filter(isPractisable).map((w) => [w.key, w]));
    const scheduled = new Map(infos.filter(keepsSchedule).map((w) => [w.key, w]));
    const due = new Set(
      items.filter((i) => i.due <= now && (!skills || skills.includes(i.skill))).map((i) => i.key),
    );
    const practised = new Set(items.map((i) => i.key));
    const learning = [...eligible.values()].filter((w) => w.state === "learning");
    const shuffled = (xs: WordInfo[]) =>
      xs
        .map((w) => [rng(), w] as const)
        .sort((a, b) => a[0] - b[0])
        .map(([, w]) => w);
    const ordered = [
      ...[...due].flatMap((k) => scheduled.get(k) ?? []),
      // never practised: shakiest first (recall in 0.1 bands), random within a band — the
      // database order is alphabetical and would always start at "a…"
      ...shuffled(learning.filter((w) => !practised.has(w.key))).sort(
        (a, b) => Math.floor(a.pKnown * 10) - Math.floor(b.pKnown * 10),
      ),
      ...shuffled(learning.filter((w) => practised.has(w.key))),
      ...shuffled([...eligible.values()].filter((w) => w.state === "known")),
    ];
    return [...new Map(ordered.map((w) => [w.key, w])).values()].slice(0, cap);
  }

  /** The analysed texts on the device, most recent first (MAX_TEXTS). */
  async function analysedTexts(): Promise<AnalysedText[]> {
    return readTexts((await repo.listTexts()).filter((t) => t.analyzed).slice(0, MAX_TEXTS));
  }
  // Batched reads: one call per ~150k words instead of one per text.
  const readTexts = async (texts: Parameters<typeof fetchTexts>[1]): Promise<AnalysedText[]> =>
    (await fetchTexts(repo, texts)).flatMap((t) =>
      t.tokens
        ? [{ tokens: t.tokens, content: t.content, title: t.title, version: textVersion(t) }]
        : [],
    );

  /** The seen forms of the last set of texts: kept while the texts and their analysis stay. */
  let seenCache: { key: string; forms: Promise<Map<string, WordForms>> } | null = null;

  /**
   * Forms seen on the device, by lemma: in the learner's texts and the bundled stories. Real
   * words from real pages, used where the language server has no forms (see withObserved).
   * Worked out once per set of texts (the stories do not change in a session).
   */
  function seenForms(texts: readonly AnalysedText[]): Promise<Map<string, WordForms>> {
    const key = texts.map((t) => t.version).join("\n");
    if (seenCache?.key !== key) {
      const forms = (async () => {
        const stories = (await deps.storyTokens?.().catch(() => [])) ?? [];
        return observedForms([...texts.map((t) => t.tokens), ...stories]);
      })();
      seenCache = { key, forms };
    }
    return seenCache.forms;
  }

  async function occurrences(
    keys: Set<string>,
    model: LearnerModel,
    texts: readonly AnalysedText[],
    short?: number,
    onCards?: ReadonlyMap<string, string>,
  ): Promise<Map<string, Occurrence>> {
    const out = new Map<string, Occurrence>();
    let since = performance.now();
    for (const text of texts) {
      sentencesFromTexts(text, model, keys, out, short, onCards);
      // Long texts take a while, and the screen is in use meanwhile: let it draw in between.
      if (performance.now() - since < 12) continue;
      await new Promise((resolve) => setTimeout(resolve, 0));
      since = performance.now();
    }
    return out;
  }

  /** The word of a key, as its texts or the dictionary have it. */
  const wordOf = (key: string, occ: ReadonlyMap<string, Occurrence>) =>
    occ.get(key)?.lemma ?? splitMeaningKey(key).lemma;

  /**
   * The words of the starter list by key, with their second meanings. A second meaning without an
   * article is no noun; of which sort it is, the list does not say.
   */
  type Listed = Pick<StarterWord, "word" | "gloss" | "article"> & { pos: string };
  let wordsInList: { of: readonly StarterWord[]; byKey: Map<string, Listed> } | undefined;
  function listedWords(of: readonly StarterWord[]): ReadonlyMap<string, Listed> {
    if (wordsInList?.of !== of)
      wordsInList = {
        of,
        byKey: new Map(
          of.flatMap((w) => {
            const words: [string, Listed][] = [[starterKey(w), { ...w, pos: UPOS[w.pos] ?? "X" }]];
            if (w.second)
              words.push([
                starterKeys(w)[1]!,
                { ...w.second, word: w.word, pos: w.second.article ? "NOUN" : "X" },
              ]);
            return words;
          }),
        ),
      };
    return wordsInList.byKey;
  }
  const secondsOf = new WeakMap<readonly StarterWord[], ReadonlyMap<string, string[]>>();
  /** The key of each word's second meaning in the list, by the word's own key. */
  function secondKeys(list: readonly StarterWord[]): ReadonlyMap<string, string[]> {
    let keys = secondsOf.get(list);
    if (!keys) {
      keys = new Map(
        list.flatMap((w) => (w.second ? [[starterKey(w), [starterKeys(w)[1]!]]] : [])),
      );
      secondsOf.set(list, keys);
    }
    return keys;
  }
  /** Another word that is written the same ("arm", poor) has another meaning on its card. */
  const isListed = (w: Listed, info: WordInfo | null) =>
    !info?.gloss ||
    withoutArticle(info.gloss) === withoutArticle(w.gloss) ||
    (!!info.article && info.article === w.article);

  /**
   * The sort of word that a card of the learner's own is for, by its English: that of the only
   * dictionary entries with it, a verb for "to walk", a noun for a card with an article.
   */
  function sortOnCard(info: WordInfo | null, entries: DictEntries | undefined): string | undefined {
    const parts = (g: string) => g.split(/[,;]/).map((p) => p.trim().toLowerCase());
    const card = info?.gloss ? parts(info.gloss) : [];
    if (card.length) {
      const saying = (entries ?? []).filter((e) =>
        e.glosses.some((g) => parts(g).includes(card[0]!)),
      );
      const sorts = [...new Set(saying.map((e) => UPOS[e.pos] ?? "X"))];
      if (sorts.length && new Set(sorts.map(isNounSort)).size === 1) return sorts[0];
      if (/^to \p{L}/u.test(card[0]!)) return "VERB";
    }
    return info?.article ? "NOUN" : undefined;
  }

  /**
   * Words with their lemma, part of speech, meanings and article: from the texts, then the
   * dictionary, then the starter list, which knows its nouns when there is no server.
   */
  async function describeWords(
    entries: readonly { key: string; info: WordInfo | null }[],
    occ: ReadonlyMap<string, Occurrence>,
    look = deps.dictionary,
  ) {
    // A meaning key (`bank~bench`) practices its word: the word's forms, dictionary and sentences,
    // with the meaning's own English first (the card's gloss).
    const [dict, list] = await Promise.all([
      look([...new Set(entries.map((e) => wordOf(e.key, occ)))]),
      deps.starter?.words() ?? [],
    ]);
    const listed = listedWords(list);
    return entries.map(({ key, info: stored }) => {
      const info = stored && withListedArticle(list, stored);
      const o = occ.get(key);
      const lemma = wordOf(key, occ);
      const dictEntries = dict[lemma];
      // Another meaning of a noun can be of another gender ("het blik") or no noun ("stuk"), so the
      // word's own article and part of speech are not said of it.
      const meaning = isMeaningKey(key);
      const inList = listed.get(meaning ? key : normalizeKey(lemma));
      const ofList = inList && (meaning || isListed(inList, info)) ? inList : undefined;
      const noun = ofList && isNounSort(ofList.pos) ? ofList : undefined;
      const ownEntry = entryOfMeaning(key, dictEntries);
      const found =
        UPOS[ownEntry?.pos ?? ""] ??
        (meaning ? noun?.pos : undefined) ??
        o?.pos ??
        noun?.pos ??
        UPOS[dictEntries?.[0]?.pos ?? ""] ??
        "X";
      const said = deps.composeGlosses(info, dictEntries, found, key);
      // A text can have the word as another sort ("Het lopen gaat goed"), and the dictionary can have
      // another sort first. The word stays what its English says it is: that of its card, by the
      // list or else by the card alone, or the first English when it has no card.
      const english = info?.gloss ?? said.glosses[0];
      const itsSort =
        inList &&
        (meaning || (!!english && withoutArticle(english) === withoutArticle(inList.gloss)))
          ? inList.pos
          : meaning
            ? undefined
            : sortOnCard(info, dictEntries);
      const moves =
        itsSort !== undefined && itsSort !== found && (isNounSort(itsSort) || isNounSort(found));
      const pos = moves ? itsSort : found;
      const { glosses, article } = moves ? deps.composeGlosses(info, dictEntries, pos, key) : said;
      // The list says it of its own nouns, also that one has none (Halloween) or both (soort).
      const nounEntry = meaning ? ownEntry : dictEntries?.find((e) => e.pos === "noun");
      const itsArticle = noun
        ? (info?.article ?? noun.article)
        : pos === "PROPN"
          ? info?.article
          : (article ?? nounEntry?.article ?? undefined);
      return {
        key,
        info,
        lemma,
        /** As the list writes it: a key has no capitals ("Pasen", "de Nederlander"). */
        spelled: inList?.word ?? lemma,
        pos,
        // The meaning that says which sort it is comes first.
        glosses: moves && english ? [...new Set([withoutArticle(english), ...glosses])] : glosses,
        ...articlesOf(pos, itsArticle),
        o,
      };
    });
  }

  /** What an exercise needs of the article of a noun or a name (de Maas): the one it has, or that it takes both. */
  function articlesOf(
    pos: string,
    article: string | undefined,
  ): Pick<WordData, "article" | "bothArticles"> {
    if (!isNounSort(pos)) return {};
    if (article === "de" || article === "het") return { article };
    return article?.includes("/") ? { bothArticles: true } : {};
  }

  /** The dictionary within `limit`. When it is over, only what is on the device. */
  const lookWithin = (limit: TimeLimit) => async (lemmas: string[]) =>
    (await limit.wait<Record<string, DictEntries> | null>(
      () => deps.dictionary(lemmas),
      null,
      serverAnswered,
    )) ??
    (await deps.dictionaryHere?.(lemmas))?.found ??
    {};

  /** A described word without sentences and forms. */
  const wordAlone = ({
    key,
    info,
    spelled,
    pos,
    glosses,
    o,
  }: Awaited<ReturnType<typeof describeWords>>[number]): WordData => ({
    key,
    lemma: spelled,
    pos,
    glosses,
    zipf: o?.zipf ?? 0,
    state: info?.state ?? "unknown",
    pKnown: info?.pKnown ?? 0,
    sentences: [],
  });

  /** The same with what is known of a noun's article. */
  const wordNamed = (d: Awaited<ReturnType<typeof describeWords>>[number]): WordData => ({
    ...wordAlone(d),
    ...(d.article ? { article: d.article } : {}),
    ...(d.bothArticles ? { bothArticles: d.bothArticles } : {}),
  });

  /**
   * The engine's WordData for some words, the one assembly used by practice and courses:
   * lemma, part of speech and frequency (zipf) from the learner's texts,
   * dictionary glosses and article, server forms, and example sentences in the order Anki, the
   * learner's texts, earlier AI sentences, Tatoeba. A word absent from every text gets zipf 0
   * (unknown frequency) and its dictionary part of speech.
   */
  async function buildWordData(
    lang: string,
    entries: readonly { key: string; info: WordInfo | null }[],
    model?: LearnerModel,
    read?: readonly AnalysedText[],
    {
      short,
      limit,
      bare = false,
      here,
    }: {
      /** Look for sentences up to this length too, in the texts and on the server. */
      short?: number | undefined;
      /** The server is asked within it, and what it did not say by then is left out. */
      limit?: TimeLimit;
      /** The server is not asked for forms and sentences. */
      bare?: boolean;
      /** The server is not waited for, and what the texts say is known already. */
      here?: Pick<TextWords, "occ" | "seen">;
    } = {},
  ): Promise<{ words: WordData[] }> {
    const learner = model ?? (await deps.model());
    const texts = here ? [] : (read ?? (await analysedTexts()));
    const onCards = new Map(
      entries.flatMap(({ key, info }) =>
        info?.sentence ? [[key, oneLine(info.sentence)] as const] : [],
      ),
    );
    const keys = new Set(entries.map((e) => e.key));
    const occ = here?.occ ?? (await occurrences(keys, learner, texts, short, onCards));
    // The list's second meaning has its own sentences, also before it has a card.
    const secondOf = secondKeys((await deps.starter?.words()) ?? []);
    // The word's other meanings with a card of their own take their sentences.
    const meanings = new Map<string, string[]>();
    for (const k of learner.keys()) {
      const { lemma, sense } = splitMeaningKey(k);
      if (sense) meanings.set(lemma, [...(meanings.get(lemma) ?? []), k]);
    }
    const siblings = (key: string, lemma: string) =>
      [...new Set([...(meanings.get(lemma) ?? []), ...(secondOf.get(lemma) ?? [])])].filter(
        (k) => k !== key,
      );

    const look = here ? englishHere : limit ? lookWithin(limit) : undefined;
    const ask = async <T extends object>(request: () => Promise<T>): Promise<T> => {
      if (bare || here) return {} as T;
      return limit ? limit.wait(request, {} as T, dataCame) : request();
    };
    // Only the forms need the dictionary, for a word's sort. The rest is asked at the same time.
    const described = describeWords(entries, occ, look);
    const [base, serverForms, seen, serverSentences, aiSets] = await Promise.all([
      described,
      described.then((words) =>
        ask(() =>
          deps.data.forms(
            lang,
            words.filter((b) => FORM_POS.has(b.pos)).map((b) => ({ lemma: b.lemma, pos: b.pos })),
          ),
        ),
      ),
      here?.seen ?? seenForms(texts),
      // A short sentence of a text may have no English, so with `short` every word is asked for.
      ask(() =>
        deps.data.sentences(
          lang,
          entries
            .filter(({ key }) => short !== undefined || needsSentences(occ.get(key)))
            .map(({ key }) => wordOf(key, occ)),
          { limit: 2, maxWords: short ?? 14 },
        ),
      ),
      repo.generatedSentences(lang),
    ]);
    const aiByKey = new Map<string, GeneratedSentenceSet>(
      aiSets.filter((x) => !x.topic && x.key).map((x) => [x.key, x]),
    );
    const formsOf = (lemma: string) =>
      askableForms(lemma, withObserved(serverForms[lemma], seen.get(lemma.toLowerCase())));

    const words: WordData[] = base.map((d) => {
      const { key, info, lemma, pos, glosses, o } = d;
      const sentences: ExampleSentence[] = [];
      if (info?.sentence) {
        const forms = formsOf(lemma);
        const target = locateWord(info.sentence, lemma, { pos, ...(forms ? { forms } : {}) });
        if (target) {
          sentences.push({
            text: info.sentence,
            target,
            source: "anki",
            ...(o?.cardTitle ? { title: o.cardTitle } : {}),
            ...(info.sentenceTranslation ? { translation: info.sentenceTranslation } : {}),
          });
        }
      }
      // Anki, then the learner's texts, then earlier AI sentences, then Tatoeba (server).
      sentences.push(
        ...sentencesAs(o, pos),
        ...(aiByKey.get(key)?.sentences.flatMap(aiExample) ?? []),
        ...(serverSentences[lemma] ?? []),
      );
      const word: WordData = {
        ...wordNamed(d),
        sentences: sentencesForMeaning(key, glosses[0], sentences, siblings(key, lemma)),
      };
      const f = formsOf(lemma);
      if (f) word.forms = f;
      return word;
    });
    return { words };
  }

  /** A question to the server that no screen waits for: one at a time. */
  let askingEnglish: OpenQuestion | null = null;
  /** When the server was last asked for the English of a word. */
  const englishAskedAt = new Map<string, number>();
  /** The question that has a word in it for the first time, for as long as the numbers wait for it. */
  let firstEnglish: Promise<void> | null = null;
  /**
   * The dictionary entries on the device. Without a pack the server is asked for the others, and no
   * lesson waits for it: what it says is there at the next look.
   */
  async function englishHere(lemmas: string[]): Promise<Record<string, DictEntries>> {
    if (!deps.dictionaryHere) return {};
    const { found, pack } = await deps.dictionaryHere(lemmas);
    if (pack || askingEnglish || !deps.searchDictionary) return found;
    const now = clock();
    const missing = lemmas.filter(
      (l) => !found[l] && now - (englishAskedAt.get(l) ?? -Infinity) >= ENGLISH_AGAIN_MS,
    );
    if (missing.length === 0) return found;
    const isFirst = missing.some((l) => !englishAskedAt.has(l));
    for (const l of missing) englishAskedAt.set(l, now);
    const end = () => void (askingEnglish = null);
    const question = deps.searchDictionary(missing);
    const asked = question.then(end, end);
    askingEnglish = { soon: timeLimit(AT_ONCE_MS).wait(() => asked, undefined), isFirst };
    if (isFirst)
      firstEnglish = serverLimit(SILENT_MS)
        .wait<Record<string, DictEntries> | null>(() => question, null, serverAnswered)
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => (firstEnglish = null));
    return found;
  }

  /**
   * Words that were asked, or could be, with more than what every look finds: a sentence of an older
   * text, or something of the server. They can be asked with it again.
   */
  const keptWords = new Map<string, WordData>();
  /** By text id, or "" for the texts that a lesson reads. */
  const textWords = new Map<string, TextWords>();

  const versionOf = (texts: readonly { id: string; wordCount: number }[]) =>
    texts.map((t) => `${t.id}:${t.wordCount}`).join("\n");

  /**
   * Whether the device is known to have no sentence and no forms for these words, which have nothing
   * to ask without: the texts were looked through before and are the same. It saves reading all the
   * learner's words at each look.
   */
  async function nothingMoreFor(
    lang: string,
    words: readonly WordData[],
    infos: readonly WordInfo[],
  ): Promise<boolean> {
    const had = textWords.get("");
    if (!had || infos.some((w) => w.sentence || keptWords.has(w.key))) return false;
    const hasMore = (w: WordData) =>
      !had.looked.has(w.key) || had.occ.has(w.key) || had.seen.has(w.lemma.toLowerCase());
    if (words.some(hasMore)) return false;
    const analysed = (await repo.listTexts()).filter((t) => t.analyzed).slice(0, MAX_TEXTS);
    if (versionOf(analysed) !== had.version) return false;
    const keys = new Set(words.map((w) => w.key));
    return !(await repo.generatedSentences(lang)).some((x) => x.key && keys.has(x.key));
  }

  /** The words with what the device has about them: card, dictionary, AI sentences and texts. */
  async function wordsFromTexts(
    lang: string,
    entries: readonly { key: string; info: WordInfo }[],
    model: LearnerModel,
    textId?: string,
  ): Promise<WordData[]> {
    const analysed = (await repo.listTexts()).filter((t) => t.analyzed);
    const texts = textId ? analysed.filter((t) => t.id === textId) : analysed.slice(0, MAX_TEXTS);
    const version = versionOf(texts);
    let had = textWords.get(textId ?? "");
    if (had?.version !== version)
      had = { version, looked: new Set(), occ: new Map(), seen: new Map() };
    const fresh = entries.map((e) => e.key).filter((key) => !had.looked.has(key));
    if (fresh.length > 0) {
      const read = await readTexts(texts);
      for (const [key, o] of await occurrences(new Set(fresh), model, read)) had.occ.set(key, o);
      // One text says too little about forms, and the others follow.
      if (!textId) had.seen = await seenForms(read);
      for (const key of fresh) had.looked.add(key);
      textWords.set(textId ?? "", had);
    }
    return (await buildWordData(lang, entries, model, [], { here: had })).words;
  }

  /**
   * The words among `infos` that can be asked with what is on this device, as a lesson can ask them.
   * The server and the translator are never waited for. The texts are read only for a word that has
   * no English and cannot be heard.
   */
  async function askableHere(
    lang: string,
    infos: readonly WordInfo[],
    o: {
      /** There is a Dutch voice now. */
      hears: () => Promise<boolean>;
      /** Kinds that a word cannot get. */
      cannot?: ((key: string) => ReadonlySet<ExerciseKind>) | undefined;
      /** The text the words were tapped in. With null only what needs no text and no voice counts. */
      textId?: string | null | undefined;
      /** The merged names, when they were read already. */
      moved?: ReadonlyMap<string, string>;
    },
  ): Promise<Map<string, WordData>> {
    const cannot = o.cannot ?? (() => NO_KINDS);
    const silent = (key: string) => new Set([...HEARD, ...cannot(key)]);
    const found = new Map<string, WordData>();
    let left = infos.filter(keepsSchedule);
    const entries = () => left.map((info) => ({ key: info.key, info }));
    /** Keeps the words that can be asked; true when that is all of them. */
    const take = (words: readonly WordData[], ask: Parameters<typeof canAsk>[2]): boolean => {
      for (const w of words) if (canAsk(w, [], ask)) found.set(w.key, w);
      left = left.filter((w) => !found.has(w.key));
      return left.length === 0;
    };
    const described = async (look: LivePracticeDeps["dictionary"]) =>
      (await describeWords(entries(), new Map(), look)).map(wordNamed);

    if (take(await described(async () => ({})), { cannot: silent })) return found;
    const words = await described(englishHere);
    if (take(words, { cannot: silent }) || o.textId === null) return found;
    const heard = await o.hears();
    if (heard && take(words, { cannot })) return found;
    if (
      o.textId === undefined &&
      (await nothingMoreFor(
        lang,
        words.filter((w) => !found.has(w.key)),
        left,
      ))
    )
      return found;

    const [model, stair, speaking] = await Promise.all([
      deps.model(),
      repo.staircase(lang).catch(() => null),
      canSpeak(),
    ]);
    const ask = {
      cannot: heard ? cannot : silent,
      speaking,
      beginner: await isBeginner(lang, model, o.moved),
      ...(stair ? { coverage: stair.targetCoverage } : {}),
    };
    /** Copies, as the marks are of this look and the words are kept. */
    const marked = (from: readonly WordData[]) => {
      const copies = from.map((w) => ({ ...w, sentences: w.sentences.map((x) => ({ ...x })) }));
      markSentences(copies, model, NO_WORDS);
      return copies;
    };
    if (take(marked(left.flatMap((w) => keptWords.get(w.key) ?? [])), ask)) return found;
    if (o.textId !== undefined) {
      const before = new Set(found.keys());
      const all = take(marked(await wordsFromTexts(lang, entries(), model, o.textId)), ask);
      for (const [key, w] of found) if (!before.has(key)) keptWords.set(key, w);
      if (all) return found;
    }
    take(marked(await wordsFromTexts(lang, entries(), model)), ask);
    return found;
  }

  /**
   * The words of `keys` that this device can ask now; a lesson that names them has an exercise for
   * each. `textId` is the text they were tapped in; with null no text is read, and a word that can
   * only be heard is left out. The switches do not count, as a named word is asked whatever is off.
   */
  async function askableKeys(
    keys: readonly string[],
    textId?: string | null,
    { noVoice = false }: Pick<TodayOptions, "noVoice"> = {},
  ): Promise<Set<string>> {
    const lang = await deps.lang();
    const moved = await repo.nativeWordsNow(lang);
    const infos = await repo.wordsByKeys(lang, [...namedWords(keys, moved)]);
    const hears = async () => !noVoice && (await canHear());
    const can = await askableHere(lang, infos, { hears, textId });
    return new Set(keys.filter((key) => can.has(moved.get(key) ?? key)));
  }

  /** The words of `keys` as a slip shows them: a noun with its article, as far as this device knows. */
  async function wordNames(keys: readonly string[]): Promise<string[]> {
    const infos = await repo.wordsByKeys(await deps.lang(), [...keys]);
    const infoOf = new Map(infos.map((w) => [w.key, w]));
    const described = await describeWords(
      keys.map((key) => ({ key, info: infoOf.get(key) ?? null })),
      new Map(),
      async (lemmas) => (await deps.dictionaryHere?.(lemmas))?.found ?? {},
    );
    return described.map((d) => withArticle(wordNamed(d)));
  }

  /**
   * The words and cards among `refs` that a lesson of the day would ask on this device now. A grammar
   * ref is never in it, and neither is a card without a word, which is answered on Review. What the
   * day's lessons handed out changes nothing: a word with no other kind gets the same one again.
   * `read` is what the caller has read about them already.
   */
  async function askableRefs(
    refs: readonly ItemRef[],
    { noVoice = false, read }: Pick<TodayOptions, "noVoice"> & { read?: RefFacts } = {},
  ): Promise<Set<ItemRef>> {
    const lang = await deps.lang();
    const parsed = refs.map((r) => ({ r, p: parseRef(r) }));
    const ids = parsed.flatMap(({ p }) => (p.type === "c" ? [p.cardId] : []));
    const cards = new Map(
      (read?.cards ?? (ids.length > 0 ? await repo.nativeCardFacts(lang, ids) : [])).map((c) => [
        c.id,
        c,
      ]),
    );
    const keyOf = new Map<ItemRef, string>();
    for (const { r, p } of parsed) {
      if (p.type === "c") {
        const card = cards.get(p.cardId);
        if (card?.key && !card.suspended) keyOf.set(r, card.key);
      } else if (p.type !== "g" && p.type !== "s") keyOf.set(r, p.key);
    }
    if (keyOf.size === 0) return new Set();
    const moved = read?.moved ?? (await repo.nativeWordsNow(lang));
    const keys = new Set([...keyOf.values()].filter((key) => !moved.has(key)));
    const infos = read
      ? read.words.filter((w) => keys.has(w.key))
      : await repo.wordsByKeys(lang, [...keys]);
    const can = await askableHere(lang, infos, {
      hears: async () => !noVoice && (await canHear()),
      moved,
    });
    return new Set([...keyOf].flatMap(([r, key]) => (can.has(key) ? [r] : [])));
  }

  /**
   * The words that give the wrong choices in a lesson of `named` ones, never asked themselves:
   * those that come `along`, and more when a named word has fewer than two usable ones there. The
   * pool of a lesson is cut without a look at the part of speech, so a pronoun can have too few
   * although the learner has many. Only then the rest of the learner's words are looked up.
   *
   * All of it stays within `limit`, so a server that does not answer cannot hold up the lesson. A
   * word looked up too late keeps the meaning on its card and the part of speech of its text.
   */
  async function moreChoices(
    lang: string,
    limit: TimeLimit,
    named: ReadonlySet<string>,
    words: readonly WordData[],
    along: readonly WordInfo[],
    infos: readonly WordInfo[],
    model: LearnerModel,
    now: number,
    texts: readonly AnalysedText[],
  ): Promise<WordData[]> {
    const rng = createRng(now);
    const look = deps.searchDictionary ?? deps.dictionary;
    const describe = async (from: readonly WordInfo[], occ: ReadonlyMap<string, Occurrence>) => {
      const entries = from.map((info) => ({ key: info.key, info }));
      const described = await describeWords(entries, occ, (lemmas) =>
        limit.wait(() => look(lemmas), {}, serverAnswered),
      );
      return described.map(wordAlone);
    };
    const keysOf = (xs: readonly WordInfo[]) => new Set(xs.map((w) => w.key));
    const added = along.length
      ? await describe(along, await occurrences(keysOf(along), model, texts))
      : [];

    const asked = words.filter((w) => named.has(w.key));
    const pool = [...words, ...added];
    /** How many choices a word still needs. */
    const needs = new Map<WordData, number>();
    for (const w of asked) {
      if (!w.glosses[0]) continue;
      const has = distractors(w, pool, LEAST_CHOICES, rng).length;
      if (has < LEAST_CHOICES) needs.set(w, ENOUGH_CHOICES - has);
    }
    if (needs.size > 0 && !limit.over()) {
      const inPool = new Set(pool.map((w) => w.key));
      const rest = infos.filter((w) => keepsSchedule(w) && !inPool.has(w.key));
      // Words you have begun come first.
      const others = [...rest.filter(isPractisable), ...rest.filter((w) => !isPractisable(w))];
      const occ = await occurrences(keysOf(others), model, texts);
      const picked = new Map<string, WordData>();
      for (let from = 0; from < others.length; from += LOOKUP_BATCH) {
        if (needs.size === 0 || limit.over()) break;
        const candidates = await describe(others.slice(from, from + LOOKUP_BATCH), occ);
        const byKey = new Map(candidates.map((c) => [c.key, c]));
        for (const [w, n] of needs) {
          const got = distractors(w, candidates, n, rng, (x) => x.key);
          for (const key of got) picked.set(key, byKey.get(key)!);
          if (got.length < n) needs.set(w, n - got.length);
          else needs.delete(w);
        }
      }
      added.push(...picked.values());
    }

    // A blank needs its wrong choices in the same form, so only words of an asked sort have use
    // for theirs. No example sentences: these words are not asked.
    const sorts = new Set(asked.map((w) => w.pos).filter((pos) => FORM_POS.has(pos)));
    const inflected = added.filter((w) => sorts.has(w.pos));
    if (inflected.length > 0) {
      const items = inflected.map((w) => ({ lemma: w.lemma, pos: w.pos }));
      const serverForms = await limit.wait(() => deps.data.forms(lang, items), {}, dataCame);
      const seen = await seenForms(texts);
      for (const w of inflected) {
        const forms = withObserved(serverForms[w.lemma], seen.get(w.lemma.toLowerCase()));
        if (forms) w.forms = forms;
      }
    }
    return added;
  }

  /**
   * A lesson (algorithms.md 5.7): the words with the highest need × use, each at the exercise the
   * Elo model and the guard rail choose. Used unless the learner limited the skills in Options.
   * `skills` without Listening here means that the device has no Dutch voice.
   */
  async function startLesson(
    opts: PracticeOptions,
    lang: string,
    now: number,
    { plan, named: byName, skip = NO_WORDS, later, ahead, limits }: LessonRules = {},
  ): Promise<Exercise[]> {
    const size = Math.max(1, opts.size ?? LESSON_WORDS);
    const rng = createRng(now);
    const loaded = loadItems(lang);
    const [{ infos, moved }, items, model, rows, reviewed, stair, tuned, { waiting, out }] =
      await Promise.all([
        practiceWords(lang),
        loaded,
        deps.model(),
        repo.practiceAnswers(lang),
        repo.cardReviewedKeys(lang, studyDayStart(now)).catch(() => []),
        repo.staircase(lang).catch(() => null),
        tuning.params(lang),
        // The plan's own refs say what it asks.
        plan ? NOTHING_OUT : keptOut(lang, loaded),
      ]);
    const today = new Set(reviewed);
    const answers = toEloAnswers(rows, KNOWN_KINDS);
    const focus = namedWords(opts.keys, moved);
    const eligible = new Set(infos.filter(keepsSchedule).map((w) => w.key));
    // Words that are only wrong choices. In a lesson of named words these are all the other words,
    // so that one word alone still has choices; else the words with a card or a waiting check. A named
    // word is asked, whatever its card; its old items stay out. When its check waits it is the check.
    const others = plan
      ? NO_WORDS
      : focus
        ? new Set([...eligible].filter((k) => !focus.has(k)))
        : out;
    const checks = plan?.checks ?? new Set([...(focus ?? [])].filter((k) => waiting.has(k)));
    const live = scheduledItems(items, infos, out);
    const planned = ahead?.items ?? (await dueNow(lang, live, now));
    const heard = byName
      ? !byName.noVoice && (await canHear())
      : !opts.skills || opts.skills.includes("listening");
    const all = focus ? withoutCards(items, out) : live;
    const states = (opts.dueOnly ? planned : all).filter(
      (i) => (heard || i.skill !== "listening") && !(opts.dueOnly && focus && !focus.has(i.key)),
    );
    if (opts.dueOnly && states.length === 0) return [];
    const held = plan ? null : ahead ? ahead.plan : ((await repo.planAt(lang, now))?.plan ?? null);
    // On a day with a plan due words go by its rules, so every one the screen counts is asked. In
    // its own skill alone a word can have no exercise at its open rung.
    if (opts.dueOnly && held) {
      if (!ahead) forgetOtherDays(held.day);
      // A pool, not the size: a word with no exercise here must not hold up the ones after it. When
      // the pool does not fill the lesson, the next words come in too.
      const waiting = states.sort((a, b) => a.due - b.due);
      const poolSize = Math.max(30, size * 4);
      const startDay = await repo.startDay(lang);
      let more: TimeLimit | undefined;
      for (let left = waiting, pool = poolSize; ; pool *= 2) {
        const first = left.slice(0, pool);
        const keys = first.map((i) => i.key);
        const below = await wordsBelow(lang, keys, held);
        const words = { items: first, checks: NO_WORDS, fresh: NO_WORDS, below, startDay };
        const lesson = await startLesson({ ...opts, dueOnly: false, keys, size }, lang, now, {
          plan: words,
          ...(more ? { later: more } : {}),
          ...(ahead ? { ahead } : {}),
        });
        const asked = lesson.filter(isGraded);
        if (asked.length >= size || left.length <= pool) return lesson;
        more ??= serverLimit(CHOICES_MS);
        // The others of this pool have nothing to ask.
        const had = new Set(asked.map((e) => itemId(e.key, e.skill)));
        left = left.filter((i, at) => at >= pool || had.has(itemId(i.key, i.skill)));
      }
    }
    // A first pass with a neutral frequency picks the pool; word data (with the real frequency)
    // is only built for that pool, because it reads texts and asks the language server.
    // A planned or named lesson can be one word long: others come along as wrong choices, for a
    // new learner also words not begun yet.
    const named = plan || focus ? eligible : undefined;
    // A due word is asked whatever its state, as it is counted.
    const asks = named ?? (opts.dueOnly ? new Set(states.map((i) => i.key)) : undefined);
    const rough = lessonSignals(infos, answers, now, undefined, asks, today);
    const begun = new Set(infos.filter(lessonCandidate).map((w) => w.key));
    const planKeys = new Set(plan ? [...plan.items.map((i) => i.key), ...plan.checks] : []);
    const due = new Map<string, number>();
    for (const item of states) {
      if (item.due <= now) due.set(item.key, Math.min(item.due, due.get(item.key) ?? Infinity));
    }
    const rank = (key: string) => (planKeys.has(key) ? 2 : Number(begun.has(key)));
    const ranked = rough
      .filter((s) => !skip.has(s.key))
      .map((s) => ({
        s,
        v: due.has(s.key) || planKeys.has(s.key) ? Infinity : lessonScore(s, now),
      }))
      // Card words not named stay as wrong choices, also those answered today.
      .filter(
        (x) => x.v > 0 || ((plan !== undefined || others.has(x.s.key)) && x.s.state !== "ignored"),
      )
      .sort(
        (a, b) =>
          Number(others.has(a.s.key)) - Number(others.has(b.s.key)) ||
          (named ? rank(b.s.key) - rank(a.s.key) : 0) ||
          b.v - a.v ||
          (due.get(a.s.key) ?? 0) - (due.get(b.s.key) ?? 0) ||
          (a.s.key < b.s.key ? -1 : 1),
      )
      .map((x) => x.s.key);
    const pool = ranked.slice(0, Math.max(30, size * 4, planKeys.size) + skip.size);
    if (pool.every((key) => others.has(key))) return [];
    const byKey = new Map(infos.map((w) => [w.key, w]));
    const texts = await analysedTexts();
    const look = later ?? serverLimit(FIRST_LOOK_MS);
    ahead?.limits.push(look);
    limits?.push(look);
    // After named words the others come later, within a time limit (moreChoices).
    const isAlong = (key: string) => focus !== null && others.has(key);
    const { words } = await buildWordData(
      lang,
      pool.filter((key) => !isAlong(key)).map((key) => ({ key, info: byKey.get(key)! })),
      model,
      texts,
      // A lesson at Build looks for sentences short enough to build.
      { limit: look, ...(byName?.atRung === 2 ? { short: SHORT_WORDS } : {}) },
    );
    if (opts.aiSentences) {
      const own = words.filter((w) => !others.has(w.key));
      const report = await fillWithAI(lang, own, size);
      opts.onAISentences?.(report);
    }
    // Which sentence each word shows: fresh after an unaided success, familiar after a miss.
    markVariety(deps.storage, lang, words);
    await addTranslations(words, { limit: look });
    // A grammar topic answer is not word practice.
    const practisedKeys = new Set(answers.filter((a) => !a.fromTopic).map((a) => a.key));
    markSentences(words, model, practisedKeys);
    const zipf = new Map(words.map((w) => [w.key, w.zipf]));
    const inPool = new Set(pool);
    const allSignals = lessonSignals(
      infos.filter((w) => inPool.has(w.key)),
      answers,
      now,
      (k) => zipf.get(k) ?? 0,
      asks,
      today,
      items,
      (skill) => tuned.get(skill),
    );
    // A saved word counts as one with a card from the start; before its first answer it is new. A
    // word asked for its card has one, whatever its state.
    const withCard = new Set(
      plan?.items.flatMap((i) => (i.cardId === undefined && !i.inSentence ? [] : [i.key])) ?? [],
    );
    const signals = allSignals
      .filter((s) => !others.has(s.key))
      .map((s) => {
        if (withCard.has(s.key)) return { ...s, hasCard: true };
        return plan?.fresh.has(s.key) && !practisedKeys.has(s.key) ? { ...s, hasCard: false } : s;
      });
    const speaking = await canSpeak();
    // The plan asks at most Write.
    const writing = !plan && (deps.aiUse?.ready() ?? false);
    const beginner = await isBeginner(lang, model);
    // On a day with a plan the open rung and the rotation (S22, S23) hold for every lesson.
    const planDay = plan !== undefined || held !== null;
    const handed = plan ? await kindsNotToAsk(heard && !plan.noVoice) : null;
    const meaningFirst = (await deps.starter?.stop()) === "A1";
    const rules = {
      ...(meaningFirst ? { meaningFirst } : {}),
      ...(planDay ? { startDay: plan ? plan.startDay : await repo.startDay(lang) } : {}),
      ...((plan ?? byName)?.avoid ? { avoid: (plan ?? byName)!.avoid } : {}),
      ...(handed ? { cannot: handed.cannot } : heard ? {} : { cannot: () => HEARD }),
    };
    const ask = {
      speaking,
      writing,
      beginner,
      ...(stair ? { coverage: stair.targetCoverage } : {}),
      ...rules,
    };
    const nothing = () => words.filter((w) => focus?.has(w.key) && !canAsk(w, words, ask));
    // What the app said can be asked is asked, also when it knew more then: a sentence of the text
    // the word was tapped in, or something of a server that is away now.
    const lookAgain = async (left: readonly WordData[]) => {
      if (left.length === 0) return;
      const infosOf = left.map((w) => byKey.get(w.key)!);
      const can = await askableHere(lang, infosOf, {
        hears: async () => true,
        cannot: rules.cannot,
      });
      words.forEach((w, i) => (words[i] = can.get(w.key) ?? w));
    };
    await lookAgain(nothing());
    // Words with no other kind than what today's lessons handed out get that again.
    const again = new Set(nothing().flatMap((w) => (handed?.allowAgain(w.key) ? [w.key] : [])));
    if (again.size > 0) await lookAgain(nothing().filter((w) => again.has(w.key)));
    const own = words.filter((w) => !others.has(w.key));
    const limit = later ?? (focus ? serverLimit(CHOICES_MS) : look);
    if (focus) {
      const along = pool.filter(isAlong).map((key) => byKey.get(key)!);
      // They have no signals, so the lesson does not ask them.
      words.push(
        ...(await moreChoices(lang, limit, focus, words, along, infos, model, now, texts)),
      );
    }
    await markFromList(words, infos);
    const input = { words, signals, states, answers, now, speaking, writing, beginner, ...rules };
    if (ahead) Object.assign(ahead, { words: own, input });
    else lastLesson = input;
    // As the rows of the counts: such a word has passed Understand.
    const remembered = await rememberedWords(lang, [...inPool]);
    const exercises = buildLesson(
      {
        words,
        signals,
        states,
        answers,
        size,
        now,
        speaking,
        writing,
        beginner,
        ...(opts.dueOnly ? { dueOnly: true } : {}),
        ...(stair ? { coverage: stair.targetCoverage } : {}),
        ...(focus ? { only: focus } : {}),
        ...(byName?.atRung ? { atRung: byName.atRung } : {}),
        ...rules,
        knownChecks: checks,
        ...(plan
          ? {
              scheduled: plan.items,
              startAtBuild: new Set([
                ...remembered,
                ...begunAtBuild(plan.below, answers),
                ...plan.items.flatMap((i) => (i.inSentence ? [i.key] : [])),
              ]),
            }
          : { startAtBuild: remembered }),
      },
      rng,
    );
    const gradedOnes = exercises.filter(isGraded);
    const asked = new Set(gradedOnes.map((e) => e.key));
    if (!plan && gradedOnes.length < size) {
      // Too short: words without an exercise took the places of others that may have one.
      const total = ranked.filter((key) => !others.has(key));
      const dueKeys = total.filter((key) => due.has(key));
      const dueOwn = own.filter((w) => due.has(w.key));
      const more = opts.dueOnly ? dueKeys.length > dueOwn.length : total.length > own.length;
      // A word can have only an exercise that this lesson does not give, as one in a skill that is
      // not due yet.
      const none = focus
        ? own.filter((w) => !canAsk(w, words, ask))
        : (opts.dueOnly ? dueOwn : own).filter((w) => !asked.has(w.key));
      if (more && none.length > 0) {
        const past = new Set([...skip, ...none.map((w) => w.key)]);
        return startLesson(opts, lang, now, {
          ...(byName ? { named: byName } : {}),
          skip: past,
          later: later ?? serverLimit(CHOICES_MS),
          ...(ahead ? { ahead } : {}),
        });
      }
    }
    // Asked with what a later look may not find: the server's English or sentences.
    if (focus)
      for (const w of words)
        if (asked.has(w.key) && !byKey.get(w.key)?.gloss) {
          if (!keptWords.has(w.key)) studyChanged();
          keptWords.set(w.key, w);
        }
    const padded = () => padWordChoices(exercises, words, lang);
    return limit.wait(padded, exercises);
  }

  /**
   * A beginner gets no perfect or past-tense exercises (fewer than 800 words known). A word counts
   * once, by its strongest meaning.
   */
  async function isBeginner(
    lang: string,
    model: LearnerModel,
    moved?: ReadonlyMap<string, string>,
  ): Promise<boolean> {
    let known = 0;
    const names = moved ?? (await repo.nativeWordsNow(lang));
    for (const k of wordKnowledge(withoutMerged(model, names)).values())
      if (k.state === "known") known++;
    return known < BEGINNER_KNOWN;
  }

  /**
   * The starter words and the learner's own that a word's first meaning is right for too, and what
   * the starter list says that it means.
   */
  async function markFromList(words: WordData[], infos: readonly WordInfo[]): Promise<void> {
    const list = (await deps.starter?.words()) ?? [];
    const starters = list.map((w) => ({
      word: w.article && !w.article.includes("/") ? `${w.article} ${w.word}` : w.word,
      ...(UPOS[w.pos] ? { pos: UPOS[w.pos] } : {}),
      glosses: [w.gloss, ...(w.second ? [w.second.gloss] : [])],
    }));
    const nameIn = (word: string) => normalizeKey(word.replace(/^(de|het) /, ""));
    const sorts = new Map(starters.map((s) => [nameIn(s.word), s.pos]));
    const sortIn = (lemma: string, known?: string) =>
      known && known !== "X" ? known : sorts.get(normalizeKey(lemma));
    const meansIn = new Map(starters.map((s) => [nameIn(s.word), s.glosses]));
    // Apart, with its own article: "stuk" is broken, "het stuk" is not.
    const meanings = list.flatMap((w) => {
      if (!w.second) return [];
      const { article, gloss } = w.second;
      const pos = article || w.pos !== "noun" ? UPOS[article ? "noun" : w.pos] : undefined;
      return [
        {
          word: withArticle({
            key: starterKeys(w)[1]!,
            lemma: w.word,
            pos: article ? "NOUN" : "X",
            ...(article === "de" || article === "het" ? { article } : {}),
          }),
          ...(pos ? { pos } : {}),
          glosses: [gloss],
          key: starterKeys(w)[1]!,
        },
      ];
    });
    // The list's sort is the word's own: "stuk" as broken is not a noun as "het stuk" is.
    const meaningSorts = new Map(meanings.map((m) => [m.key, m.pos]));
    const sortOf = (w: WordData) => {
      if (!isMeaningKey(w.key)) return sortIn(w.lemma, w.pos);
      return w.pos === "X" ? meaningSorts.get(w.key) : w.pos;
    };
    const own = infos.flatMap((stored) => {
      const w = withListedArticle(list, stored);
      if (!w.gloss) return [];
      const { lemma, sense } = splitMeaningKey(w.key);
      const article = w.article === "de" || w.article === "het" ? w.article : null;
      const pos = (sense === null ? sortIn(lemma) : undefined) ?? (article ? "NOUN" : undefined);
      return [
        {
          word: withArticle({
            key: w.key,
            lemma,
            pos: pos ?? "X",
            ...(article ? { article } : {}),
          }),
          ...(pos ? { pos } : {}),
          glosses: [w.gloss],
        },
      ];
    });
    const others = sameAnswers([
      ...starters.map((s) => ({ ...s, glosses: s.glosses.slice(0, 1) })),
      ...meanings,
      ...own,
    ]);
    words.forEach((w, i) => {
      const shown = askedEnglish(w);
      const same = shown ? others({ word: w.lemma, pos: sortOf(w) }, shown) : [];
      const alsoMeans = meansIn.get(normalizeKey(w.lemma));
      if (same.length > 0 || alsoMeans)
        words[i] = {
          ...w,
          ...(same.length > 0 ? { sameAnswers: same } : {}),
          ...(alsoMeans ? { alsoMeans } : {}),
        };
    });
  }

  /** Marks each word's sentences for the ranking (the sentence guard rail, 5.7.4). */
  function markSentences(
    words: readonly WordData[],
    model: LearnerModel,
    practised: ReadonlySet<string>,
  ): void {
    // How many other words of each sentence you don't know yet.
    const known = (form: string) => (model.get(form)?.pKnown ?? 0) >= KNOWN_RECALL;
    for (const w of words) {
      // Sentence objects can be reused between lessons: set both marks fresh each time.
      for (const x of w.sentences) {
        x.unknown = unknownOthers(x.text, x.target, known);
        delete x.first;
      }
      // The first time, the sentence from your own reading comes first.
      if (!practised.has(w.key)) {
        const mine = w.sentences.find((x) => x.source === "text");
        if (mine) mine.first = true;
      }
    }
  }

  /**
   * The words of lower levels that the plan asks at Build from the first exercise on (S13): not
   * answered yet, or first answered there. A word begun at Understand passes it first.
   */
  function begunAtBuild(below: ReadonlySet<string>, answers: readonly EloAnswer[]): Set<string> {
    const first = new Map<string, EloAnswer>();
    for (const a of answers) if (!a.fromTopic && !first.has(a.key)) first.set(a.key, a);
    return new Set(
      [...below].filter((k) => {
        const a = first.get(k);
        return !a || stageOf(STEP_OF[a.kind]) >= 2;
      }),
    );
  }

  /**
   * Listening and speaking kinds that a word got in today's lessons. A word that is planned again got
   * no answer, maybe since the app skipped it (the voice failed, or "I can't talk now"), so it
   * is asked in another way.
   */
  let handedOut: { day: number; kinds: Map<string, Set<ExerciseKind>> } = {
    day: 0,
    kinds: new Map(),
  };

  function forgetOtherDays(day: number): void {
    if (handedOut.day !== day) handedOut = { day, kinds: new Map() };
  }

  /** The device has a Dutch voice. */
  const canHear = async () => (await deps.canHear?.().catch(() => false)) ?? true;
  /** The app can listen here (androidListen.ts). */
  const canSpeak = async () => (await deps.canListen?.().catch(() => false)) ?? false;

  /**
   * Per word, the kinds a plan lesson leaves out on this device now. After `allowAgain` only the
   * device counts for that word; it says whether that adds a kind.
   */
  async function kindsNotToAsk(listening = true): Promise<{
    cannot: (key: string) => ReadonlySet<ExerciseKind>;
    allowAgain: (key: string) => boolean;
  }> {
    // With Listening out there is nothing to ask the device.
    const hears = listening && (await canHear());
    // A copy: what this lesson hands out must not change the lesson itself.
    const had = new Map([...handedOut.kinds].map(([key, xs]) => [key, new Set(xs)]));
    return {
      cannot: (key) => new Set([...(hears ? [] : HEARD), ...(had.get(key) ?? [])]),
      allowAgain: (key) => had.delete(key),
    };
  }

  function rememberHandedOut(exercises: readonly Exercise[]): void {
    for (const e of exercises) {
      const group = [HEARD, SPOKEN].find((g) => g.has(e.kind));
      if (group)
        handedOut.kinds.set(e.key, new Set([...(handedOut.kinds.get(e.key) ?? []), ...group]));
    }
  }

  /**
   * The exercises of one lesson of words of the day's plan, by the plan's rules. An item without an
   * exercise here cannot be asked on this device now. A `c:` ref is asked as its card's word; a
   * card without a word has no exercise and is answered on Review. The skills in `off` hold.
   */
  async function lessonFromRefs(
    refs: readonly ItemRef[],
    plan: DayPlan,
    opts: TodayOptions = {},
  ): Promise<Exercise[]> {
    forgetOtherDays(plan.day);
    return wordLesson(await deps.lang(), refs, plan, opts);
  }

  /** The new card that the first answer to a word starts, as it was when its lesson was made. */
  const starting = new Map<string, number>();

  async function wordLesson(
    lang: string,
    refs: readonly ItemRef[],
    plan: DayPlan,
    { off, noVoice, ...opts }: TodayOptions,
  ): Promise<Exercise[]> {
    const parsed = refs.map(parseRef);
    const cardIds = parsed.flatMap((p) => (p.type === "c" ? [p.cardId] : []));
    const cards = new Map(
      cardIds.length > 0 ? (await repo.nativeCardFacts(lang, cardIds)).map((c) => [c.id, c]) : [],
    );
    const words = parsed.flatMap((p) => (p.type === "x" || p.type === "n" ? [p.key] : []));
    const wordCards = new Map<string, NativeKeyCard[]>();
    for (const c of await repo.nativeKeyCards(lang, words, plan.day))
      wordCards.set(c.key, [...(wordCards.get(c.key) ?? []), c]);
    for (const [key, list] of wordCards) {
      const card = firstNewCard(list);
      if (card) starting.set(key, card.card.id);
    }
    const items = parsed.flatMap((p): PlanItem[] => {
      if (p.type === "x") {
        // The word got a started card since the list was made (an import, a merge): when that is
        // due, the exercise is its answer of the day (S9).
        const due = wordCards
          .get(p.key)
          ?.find(({ card: c }) => c.schedule && !c.suspended && c.schedule.due < plan.dayEnd);
        if (due) return [{ key: p.key, skill: p.skill, cardId: due.card.id }];
        // A word with no started card gets it with its first answer (introduce does no other one).
        return [{ key: p.key, skill: p.skill, startsCard: true }];
      }
      // A new word has one schedule, whatever kind its first exercise is, and so has a card word.
      if (p.type === "n") return [{ key: p.key, skill: "recognition", startsCard: true }];
      if (p.type !== "c") return [];
      const card = cards.get(p.cardId);
      if (!card?.key || card.suspended) return [];
      return [{ key: card.key, skill: "recognition", cardId: card.id }];
    });
    const checks = parsed.flatMap((p) => (p.type === "k" ? [p.key] : []));
    if (items.length + checks.length === 0) return [];
    const fresh = new Set(parsed.flatMap((p) => (p.type === "n" ? [p.key] : [])));
    const [startDay, below] = await Promise.all([
      repo.startDay(lang),
      wordsBelow(
        lang,
        items.map((i) => i.key),
        plan,
      ),
    ]);
    const lesson = await startLesson(
      {
        keys: [...items.map((i) => i.key), ...checks],
        size: items.length + checks.length,
        ...opts,
      },
      lang,
      clock(),
      {
        plan: {
          items,
          checks: new Set(checks),
          fresh,
          below,
          startDay,
          ...(off ? { avoid: new Set(off) } : {}),
          ...(noVoice ? { noVoice } : {}),
        },
      },
    );
    rememberHandedOut(lesson);
    // The checks at the start of the day's words come first in the lesson too (S7).
    const from = parsed.findIndex((p) => p.type !== "k");
    const ahead = new Set(from < 0 ? checks : checks.slice(0, from));
    const isAhead = (e: Exercise) => e.knownCheck === true && ahead.has(e.key);
    return [...lesson.filter(isAhead), ...lesson.filter((e) => !isAhead(e))];
  }

  /**
   * The sentences of the day's lesson: the first of `words` that can be asked in a sentence get the
   * `places` in their order, from Build on. Their answers grade no card and start none. Places are
   * left over when the words run out.
   */
  async function sentenceLesson(
    {
      places,
      words,
      plan,
      onAway,
    }: {
      places: readonly ItemRef[];
      words: readonly string[];
      plan: DayPlan;
      /** The server did not answer, so a word without a sentence may still have one. */
      onAway?: () => void;
    },
    { off, noVoice, ...opts }: TodayOptions = {},
  ): Promise<Exercise[]> {
    const size = places.length;
    if (size === 0 || words.length === 0) return [];
    forgetOtherDays(plan.day);
    const lang = await deps.lang();
    const startDay = await repo.startDay(lang);
    const rules = {
      checks: NO_WORDS,
      fresh: NO_WORDS,
      below: NO_WORDS,
      startDay,
      ...(off ? { avoid: new Set(off) } : {}),
      ...(noVoice ? { noVoice } : {}),
    };
    let later: TimeLimit | undefined;
    const limits: TimeLimit[] = [];
    // As with due words: when the first ones do not fill the places, the next ones come in too.
    for (let left = [...new Set(words)], pool = Math.max(30, size * 4); ; pool *= 2) {
      const keys = left.slice(0, pool);
      const items = keys.map((key): PlanItem => ({ key, skill: "form", inSentence: true }));
      const made = await startLesson({ ...opts, keys, size }, lang, clock(), {
        plan: { ...rules, items },
        limits,
        ...(later ? { later } : {}),
      });
      const lesson = made.filter(isGraded);
      if (lesson.length >= size || left.length <= pool) {
        rememberHandedOut(lesson);
        if (deps.data.degraded() || limits.some((l) => l.over())) onAway?.();
        return lesson.map((e, i) => ({ ...e, planRefs: [places[i]!] }));
      }
      later ??= serverLimit(CHOICES_MS);
      const had = new Set(lesson.map((e) => e.key));
      left = left.filter((key, at) => at >= pool || had.has(key));
    }
  }

  /** The words among `keys` that have only cards of starter levels below the plan's stop. */
  async function wordsBelow(
    lang: string,
    keys: readonly string[],
    plan: DayPlan,
  ): Promise<Set<string>> {
    const stop = STOPS.indexOf(plan.stop);
    if (stop === 0) return new Set();
    const below = new Map<string, boolean>();
    for (const { key, card } of await repo.nativeKeyCards(lang, [...new Set(keys)], plan.day)) {
      const level = starterLevelOf(card.deck);
      const lower = level !== null && STOPS.indexOf(starterBand(level)) < stop;
      below.set(key, lower && below.get(key) !== false);
    }
    return new Set([...below].flatMap(([key, lower]) => (lower ? [key] : [])));
  }

  /**
   * A grammar lesson of the plan, made before it is opened, so that its number can be said: its
   * topic, or when that builds nothing the next one that does (S14), never a topic another lesson of
   * the day has (`avoid` too). A lesson left halfway goes on with the topic it began. Each exercise
   * stands for one ref. The AI is not asked for sentences.
   */
  async function grammarAhead(
    refs: readonly ItemRef[],
    plan: DayPlan,
    avoid: ReadonlySet<string>,
  ): Promise<GrammarAhead> {
    const lang = await deps.lang();
    const topicOfRef = (r: ItemRef) => {
      const p = parseRef(r);
      return p.type === "g" ? p.topic : null;
    };
    const own = topicOfRef(refs[0]!)!;
    const others = new Set([
      ...avoid,
      ...plan.steps.flatMap((s) => (s.topic && s.topic !== own ? s.topic : [])),
    ]);
    let begun: string | undefined;
    for (const a of await repo.answersBetween(lang, plan.day, plan.dayEnd)) {
      // A word of a more-due lesson asked as a grammar kind has both, and is no grammar lesson.
      if (!a.fromTopic || !a.topic || !a.planRefs?.length) continue;
      if (a.planRefs.some((r) => topicOfRef(r) === own)) begun ??= a.topic;
      else others.add(a.topic);
    }
    // What is left of a lesson can be shorter than a lesson.
    const least = Math.min(MIN_TOPIC_ITEMS, refs.length);
    let hits: Map<string, Set<string>> | null = null;
    const build = async (topicId: string): Promise<GrammarAhead | null> => {
      const topic = grammarTopic(topicId);
      // The server does not answer: only what is on the device can still give a lesson, the
      // learner's own texts and the starter words of a topic that asks them.
      const offline = hits && !asksStarters(topicId) && ownSentences(topicId, hits).size < least;
      if (!topic || offline) return null;
      const { session, unreachable, opened } = await topicSession(
        {
          topicId,
          detects: topic.detects,
          kinds: topic.practice as ExerciseKind[],
          size: refs.length,
        },
        false,
        least,
      );
      if (unreachable) hits ??= (await countFacts()).hits;
      if (!opened) return null;
      const exercises = session.map((e, i) => ({ ...e, planRefs: [refs[i]!] }));
      return { exercises, unreachable: hits !== null, opened };
    };
    const first = [...new Set(begun ? [begun, own] : [own])];
    for (const topicId of first) {
      const lesson = await build(topicId);
      if (lesson) return lesson;
    }
    for (const topicId of (await topicOrder(repo, lang, plan.stop, plan.day)).order) {
      if (first.includes(topicId) || others.has(topicId)) continue;
      const lesson = await build(topicId);
      if (lesson) return lesson;
    }
    return { exercises: [], unreachable: hits !== null, opened: () => undefined };
  }

  /**
   * The English for sentences that have none (mostly ones from your texts), from the offline
   * translator. A sentence still without English is not used for building (algorithms.md 5.7.4).
   */
  async function addTranslations(
    words: WordData[],
    { most = MAX_TRANSLATE, limit }: { most?: number; limit?: TimeLimit } = {},
  ): Promise<void> {
    const { translate } = deps;
    if (!translate) return;
    const missing = [
      ...new Set(
        words.flatMap((w) => w.sentences.filter((x) => !x.translation).map((x) => x.text)),
      ),
    ].slice(0, most);
    if (missing.length === 0) return;
    const none = new Map<string, string>();
    const ask = () => translate(missing).catch(() => none);
    const got = await (limit ? limit.wait(ask, none) : ask());
    for (const w of words)
      for (const x of w.sentences) {
        const t = !x.translation ? got.get(x.text) : undefined;
        if (t) x.translation = t;
      }
  }

  /** What Practice shows besides its lessons: a weak grammar point, and tomorrow's words. */
  async function lessonSources(): Promise<LessonSources> {
    const lang = await deps.lang();
    const now = clock();
    const week = now - 7 * DAY_MS;
    const loaded = loadItems(lang);
    const [rows, { infos }, items, { out }] = await Promise.all([
      repo.practiceAnswers(lang),
      practiceWords(lang),
      loaded,
      keptOut(lang, loaded),
    ]);
    // Grammar topic answers count for the topic only: no mistakes pile, no weak point.
    const answers = toEloAnswers(rows, KNOWN_KINDS).filter((a) => !a.fromTopic);
    const [point, misses] = [...missesByPoint(answers, week)].sort((a, b) => b[1] - a[1])[0] ?? [];
    const weak =
      point && misses !== undefined && misses >= 2
        ? { topic: TOPIC_OF_POINT[point], misses }
        : null;
    const live = scheduledItems(items, infos, out);
    const tomorrow = [
      ...new Set(tomorrowItems(live, await dueNow(lang, live, now), now).map((i) => i.key)),
    ];
    return { weak, tomorrow };
  }

  /** A missed exercise's second go, from the lesson or the topic session that is running. */
  async function comeBack(missed: Exercise): Promise<Exercise> {
    // A topic exercise is not a lesson word, even when the lesson has the same key.
    if (missed.fromTopic) return topicSecondGo(missed);
    // A lesson of chosen kinds has no other kind, so the same exercise is asked again.
    // The same goes for a lesson that is not known any more, after the app started again.
    if (ofKinds.has(missed.id) || !lastLesson)
      return { ...sameAgain(missed), id: `${missed.id}-again` };
    const miss = { key: missed.key, kind: missed.kind, result: 0, at: clock() };
    const ex = engineComeBack(
      missed,
      { ...lastLesson, answers: [...lastLesson.answers, miss] },
      createRng(clock()),
    );
    return { ...ex, ...sameItem(missed), id: `${ex.id}-again` };
  }

  /**
   * Another exercise of the topic, or the same one when there is no other or the session is not
   * known any more. It stands for no item of the plan.
   */
  function topicSecondGo(missed: Exercise): Exercise {
    const running = lastTopic?.input.topicId === missed.topic ? lastTopic : null;
    const other =
      running && topicComeBack(missed, running.shown, running.input, createRng(clock()));
    if (other) {
      running.shown.push(other);
      rememberShown(running.input, [other]);
    }
    const next = other && running ? withMeaning(other, running.meanings) : missed;
    const again: Exercise = { ...next, repeat: true };
    delete again.planRefs;
    return { ...again, id: `${again.id}-again` };
  }

  /** The sentences of these exercises are left out of the topic's next sessions. */
  function rememberShown(
    { topicId, sentences }: { topicId: string; sentences: readonly { text: string }[] },
    exercises: readonly Exercise[],
  ): void {
    const texts = new Set(sentences.map((s) => s.text.trim().replace(/\s+/g, " ")));
    const had = exercises
      .flatMap((x) => [x.prompt.sentence, x.answer, x.prompt.speak])
      .filter((s): s is string => !!s && texts.has(s.trim().replace(/\s+/g, " ")));
    // A word on its own has no sentence: the word stands for it.
    const alone = asksWords(topicId) ? exercises.map((x) => x.key) : [];
    rememberUsed(deps.storage, topicId, [...had, ...alone], clock());
  }

  /** The sentences of a grammar lesson made before the app started again are shown ones now. */
  function grammarShown(exercises: readonly Exercise[]): void {
    const topicId = exercises[0]?.topic;
    if (!topicId) return;
    const sentences = exercises.map((x) => ({ text: x.prompt.sentence ?? x.answer }));
    rememberShown({ topicId, sentences }, exercises);
  }

  async function anotherExample(shown: Exercise): Promise<Exercise | null> {
    if (!lastLesson || shown.fromTopic || ofKinds.has(shown.id)) return null;
    const ex = engineAnotherExample(shown, lastLesson, createRng(clock()));
    return ex ? { ...ex, ...sameItem(shown), id: `${ex.id}-more` } : null;
  }

  /** On a day with a plan, what follows an item is about that item: it does and makes no other one. */
  const sameItem = (of: Exercise): Partial<Exercise> =>
    lastLesson?.startDay !== undefined || of.repeat ? { skill: of.skill, repeat: true } : {};

  /** The exercises of lessons of chosen kinds since the app started, by id. */
  const ofKinds = new Set<string>();

  /** The kinds among `kinds` that this device can ask now. */
  async function kindsHere(
    kinds: readonly ExerciseKind[],
    noVoice = false,
  ): Promise<ExerciseKind[]> {
    const has = (group: ReadonlySet<ExerciseKind>) => kinds.some((k) => group.has(k));
    const hears = !noVoice && (!has(HEARD) || (await canHear()));
    const speaks = !has(SPOKEN) || (await canSpeak());
    const writes = deps.aiUse?.ready() ?? false;
    return kinds.filter(
      (k) => (hears || !HEARD.has(k)) && (speaks || !SPOKEN.has(k)) && (writes || k !== "use"),
    );
  }

  /**
   * The words you have started, in the order of a lesson by choice, those among them whose check
   * waits, and those with an answer.
   */
  async function wordsStarted(
    lang: string,
    now: number,
  ): Promise<{ order: WordInfo[]; waiting: ReadonlySet<string>; practised: Set<string> }> {
    const native = (await deps.nativeMode?.()) ?? false;
    const loaded = loadItems(lang);
    const [{ infos, moved }, items, { waiting }, rows, cards, marks] = await Promise.all([
      practiceWords(lang),
      loaded,
      keptOut(lang, loaded),
      repo.practiceAnswers(lang),
      native ? repo.nativeCardFacts(lang) : null,
      repo.knownMarks(lang),
    ]);
    const answers = toEloAnswers(rows, KNOWN_KINDS);
    return {
      order: startedWords({ infos, moved, items, answers, cards, marks, now }),
      waiting,
      practised: new Set(answers.filter((a) => !a.fromTopic).map((a) => a.key)),
    };
  }

  /** Words to look up for a lesson, in batches that double: most lessons are full after the first. */
  function* wordBatches(order: readonly WordInfo[], size: number) {
    let from = 0;
    for (let n = Math.max(30, size * 4); from < order.length; n *= 2) {
      yield order.slice(from, from + n).map((info) => ({ key: info.key, info }));
      from += n;
    }
  }

  /** Cards of five pairs. They need no sentences and no forms. */
  async function pairsLesson(
    limit: TimeLimit,
    batches: ReturnType<typeof wordBatches>,
    size: number,
    model: LearnerModel,
    texts: readonly AnalysedText[],
    now: number,
  ): Promise<Exercise[]> {
    const words: WordData[] = [];
    let cards: Exercise[] = [];
    for (const batch of batches) {
      const occ = await occurrences(new Set(batch.map((b) => b.key)), model, texts);
      for (const d of await describeWords(batch, occ, lookWithin(limit))) {
        words.push(wordNamed(d));
      }
      cards = buildSession(words, [], { size, kinds: ["pairs"], newItems: 0, now }, createRng(now));
      if (cards.length === pairCardsIn(size)) break;
    }
    return cards;
  }

  /**
   * A lesson by choice of these kinds (PracticeOptions.kinds). It follows no rung (S22) and its
   * exercises name no card and no plan item. A word that fits no exercise gives its place to the next
   * one, until the lesson is full or every started word was tried. Among the words looked up, those with
   * a sentence that fits the learner come first. All that it asks the server stays
   * within one time limit; after it the lesson is made from what is on the device. It is empty only
   * when these words have no such exercise: with the server away nobody knows, and it throws.
   */
  async function lessonOfKinds(
    asked: readonly ExerciseKind[],
    opts: PracticeOptions,
    lang: string,
    now: number,
  ): Promise<Exercise[]> {
    const size = Math.max(1, opts.size ?? LESSON_WORDS);
    const kinds = await kindsHere(asked, opts.noVoice);
    if (kinds.length === 0) return [];
    const [{ order, waiting, practised }, model, texts, stair] = await Promise.all([
      wordsStarted(lang, now),
      deps.model(),
      analysedTexts(),
      repo.staircase(lang).catch(() => null),
    ]);
    const rng = createRng(now);
    const limit = serverLimit(CHOICES_MS);
    /** Whether something can be missing here that the server has. */
    const away = () => order.length > 0 && (limit.over() || deps.data.degraded());
    const session = { size, kinds, newItems: 0, now };
    // Pairs grade nothing, so a word whose check waits may be on a card.
    if (kinds.every((k) => k === "pairs")) {
      const pairs = await pairsLesson(limit, wordBatches(order, size), size, model, texts, now);
      if (pairs.length === 0 && away()) throw new ServerUnreachableError();
      return pairs;
    }
    const batches = wordBatches(
      order.filter((w) => !waiting.has(w.key)),
      size,
    );

    const short = kinds.some((k) => SHORT.has(k)) ? SHORT_WORDS : undefined;
    // "de or het?" needs the article only.
    const bare = kinds.every((k) => k === "gender");
    const words: WordData[] = [];
    const exercises: Exercise[] = [];
    /** Exercises for the places still open, from `from` only; the others there are wrong choices. */
    const more = (from: readonly WordData[], coverage?: number) => {
      const taken = new Set(exercises.map((e) => splitMeaningKey(e.key).lemma));
      const open = new Set(from.filter((w) => !taken.has(splitMeaningKey(w.key).lemma)));
      const othersOnly = new Set(words.filter((w) => !open.has(w)).map((w) => w.key));
      const left = { ...session, size: size - exercises.length, othersOnly };
      if (coverage !== undefined) return buildSession(words, [], { ...left, coverage }, rng);
      // Copies: a session marks the sentences it shows, and this one may be made again.
      const copies = words.map((w) => ({ ...w, sentences: w.sentences.map((x) => ({ ...x })) }));
      return buildSession(copies, [], left, rng);
    };
    /** What the words with only hard sentences give for the places that are left. */
    let rest: Exercise[] = [];
    for (const batch of batches) {
      const built = await buildWordData(lang, batch, model, texts, { short, limit, bare });
      if (opts.aiSentences && words.length === 0 && !bare)
        opts.onAISentences?.(await fillWithAI(lang, built.words, size));
      markVariety(deps.storage, lang, built.words);
      markSentences(built.words, model, practised);
      if (kinds.some((k) => k === "write" || k === "cloze-typed"))
        await markFromList(built.words, order);
      words.push(...built.words);
      for (let i = 0; i < built.words.length && exercises.length < size; i += TRANSLATE_WORDS) {
        const next = built.words.slice(i, i + TRANSLATE_WORDS);
        // All of them: a word is passed over for good when its sentence has no English here.
        if (!bare) await addTranslations(next, { most: Infinity, limit });
        exercises.push(...more(next, stair?.targetCoverage ?? 0.95));
      }
      // The words whose sentences are all hard only fill the lesson, once they are enough for it.
      rest = exercises.length < size ? more(words) : [];
      if (exercises.length + rest.length === size) break;
    }
    exercises.push(...rest);
    if (exercises.length === 0 && away()) throw new ServerUnreachableError();
    for (const e of exercises) ofKinds.add(e.id);
    return limit.wait(() => padWordChoices(exercises, words, lang), exercises);
  }

  async function startPractice(opts: PracticeOptions = {}): Promise<Exercise[]> {
    const lang = await deps.lang();
    const now = clock();
    if (opts.kinds) return lessonOfKinds(opts.kinds, opts, lang, now);
    if (opts.dueOnly && !opts.keys) return openDueLesson(opts, lang);
    if (opts.keys && !opts.dueOnly) {
      const { skills } = opts;
      const left = skills ? ALL_SKILLS.filter((sk) => !skills.includes(sk)) : [];
      // A named word is asked when it has any exercise here, in a kind that is on when it has one.
      const noVoice = opts.noVoice ?? false;
      const size = opts.size ?? Math.max(LESSON_WORDS, new Set(opts.keys).size);
      const rest = { ...opts, size };
      delete rest.skills;
      return startLesson(rest, lang, now, {
        named: { avoid: new Set(left), noVoice, atRung: opts.atRung },
      });
    }
    const some = limited(opts);
    return some ? lessonOfSkills(opts, some, lang, now) : startLesson(opts, lang, now);
  }

  /** The lesson of due words that was counted, or a new one when they changed since. */
  async function openDueLesson(opts: PracticeOptions, lang: string): Promise<Exercise[]> {
    // The lesson goes by the rules of the day's list. Without them it can be empty.
    let failed: unknown;
    if (deps.dayListed && !(await repo.planAt(lang, clock())))
      await deps.dayListed().catch((e: unknown) => {
        console.warn("The lesson starts without the day's list:", e);
        failed = e ?? noList();
      });
    const now = clock();
    const ask: LessonAsk = {
      ...(opts.size !== undefined ? { size: opts.size } : {}),
      ...(opts.skills ? { skills: opts.skills } : {}),
      ...(opts.noVoice ? { noVoice: true } : {}),
    };
    const read = await readDue(lang, now);
    const lesson = await dueLesson("today", ask, lang, read, now);
    const { exercises, words, input } = await lesson.run();
    if (!exercises.some(isGraded) && (await listComes(read.held))) throw failed ?? noList();
    if (input) lastLesson = input;
    if (opts.aiSentences && words.length > 0) {
      const size = Math.max(1, opts.size ?? (input ? LESSON_WORDS : DEFAULT_SIZE));
      const report = await fillWithAI(lang, words, size);
      opts.onAISentences?.(report);
    }
    return exercises;
  }

  /** A lesson in some skills only: the due words in them, or any. `skip`, `later` as in startLesson. */
  async function lessonOfSkills(
    opts: PracticeOptions,
    skills: Skill[],
    lang: string,
    now: number,
    { skip = NO_WORDS, later, ahead }: Pick<LessonRules, "skip" | "later" | "ahead"> = {},
  ): Promise<Exercise[]> {
    const size = Math.max(1, opts.size ?? DEFAULT_SIZE);
    const rng = createRng(now);
    const loaded = loadItems(lang);
    const [{ infos, moved }, items, model, { out }] = await Promise.all([
      practiceWords(lang),
      loaded,
      deps.model(),
      keptOut(lang, loaded),
    ]);
    const kept = withoutCards(items, out);
    const planned = ahead?.items ?? (await dueNow(lang, scheduledItems(items, infos, out), now));
    const sessionStates = opts.dueOnly ? planned : kept;
    if (opts.dueOnly && !sessionStates.some((i) => skills.includes(i.skill))) return [];
    // "Practise these words": only the given words, due or not (scheduling is unchanged: the
    // copies below are only marked due so the session builder offers them).
    const focus = namedWords(opts.keys, moved);
    const cap = Math.min(120, Math.max(60, size * 3)) + skip.size;
    const choose = (from: WordInfo[], states: ItemState[], n: number) =>
      chooseWords(from, states, skills, n, now, rng);
    // Words that are only wrong choices, as in a lesson (startLesson).
    const others = focus
      ? new Set(infos.filter((w) => !focus.has(w.key) && keepsSchedule(w)).map((w) => w.key))
      : out;
    const own = infos.filter((w) => !others.has(w.key) && !skip.has(w.key));
    const chosen = focus
      ? own.filter((w) => focus.has(w.key) && w.state !== "ignored")
      : choose(own, sessionStates, cap);
    // The others fill the rest; after named words also words not begun yet.
    const rest = infos.filter((w) => others.has(w.key));
    const begun = choose(rest, [], cap);
    const unbegun = focus ? rest.filter((w) => !isPractisable(w)) : [];
    chosen.push(...[...begun, ...unbegun].slice(0, Math.max(0, cap - chosen.length)));
    if (chosen.length === 0) return [];
    const sessionItems =
      focus && !opts.dueOnly
        ? kept
            .filter((it) => focus.has(it.key))
            .map((it) => ({ ...it, due: Math.min(it.due, now) }))
        : sessionStates;

    const texts = await analysedTexts();
    const look = later ?? serverLimit(FIRST_LOOK_MS);
    ahead?.limits.push(look);
    // As in a lesson: after named words the others come later, within a time limit.
    const isAlong = (w: WordInfo) => focus !== null && others.has(w.key);
    const { words } = await buildWordData(
      lang,
      chosen.filter((w) => !isAlong(w)).map((info) => ({ key: info.key, info })),
      model,
      texts,
      { limit: look },
    );

    if (opts.aiSentences) {
      const asked = words.filter((w) => !others.has(w.key));
      const report = await fillWithAI(lang, asked, size);
      opts.onAISentences?.(report);
    }
    if (ahead) ahead.words = words.filter((w) => !others.has(w.key));
    // Which sentence each word shows: fresh after an unaided success, familiar after a miss.
    markVariety(deps.storage, lang, words);
    const limit = later ?? (focus ? serverLimit(CHOICES_MS) : look);
    if (focus) {
      const along = chosen.filter(isAlong);
      words.push(
        ...(await moreChoices(lang, limit, focus, words, along, infos, model, now, texts)),
      );
    }

    // New items: normally at most 40% of a session, but when few reviews are due (e.g. the first
    // sessions) let new items fill the rest, so the session has the length the learner chose.
    const due = sessionItems.filter((it) => it.due <= now).length;
    const newItems = focus ? size : Math.max(Math.ceil(size * 0.4), size - due);
    const exercises = buildSession(
      words,
      sessionItems,
      {
        size,
        newItems,
        now,
        dueOnly: opts.dueOnly ?? false,
        skills,
        othersOnly: others,
      },
      rng,
    );
    if (opts.dueOnly && !focus && exercises.length < size) {
      // Due words without an exercise in these skills took the places of others that may have one.
      const isDue = new Set(sessionItems.filter((i) => skills.includes(i.skill)).map((i) => i.key));
      const asked = new Set(exercises.map((e) => e.key));
      const tried = new Set(chosen.map((w) => w.key));
      const none = [...tried].filter((key) => isDue.has(key) && !asked.has(key));
      if (none.length > 0 && own.some((w) => isDue.has(w.key) && !tried.has(w.key)))
        return lessonOfSkills(opts, skills, lang, now, {
          skip: new Set([...skip, ...none]),
          later: later ?? serverLimit(CHOICES_MS),
          ...(ahead ? { ahead } : {}),
        });
    }
    const padded = () => padWordChoices(exercises, words, lang);
    return limit.wait(padded, exercises);
  }

  /** Words the AI is making sentences for now. */
  const aiAsking = new Set<string>();

  /**
   * "Fill gaps with AI sentences": words near the front of the session with fewer than
   * AI_GOOD_SENTENCES usable sentences and no earlier AI attempt get validated AI sentences
   * (at most AI_WORDS_PER_SESSION words). They go after Anki and text sentences, before Tatoeba.
   */
  async function fillWithAI(
    lang: string,
    words: WordData[],
    size: number,
  ): Promise<AISentenceReport> {
    const reused = words.filter((w) => w.sentences.some((x) => x.source === "ai")).length;
    const report: AISentenceReport = { requested: 0, accepted: 0, rejected: 0, reused };
    if (!deps.aiSentences?.ready()) return report;
    // Read again: the lesson was made when it was counted, and the AI may have answered since.
    const asked = new Set(
      (await repo.generatedSentences(lang)).flatMap((x) => (x.topic ? [] : [x.key])),
    );
    const needy = words
      .slice(0, Math.max(size, 20))
      .filter(
        (w) =>
          !asked.has(w.key) &&
          !aiAsking.has(w.key) &&
          !/\s/.test(w.key) &&
          goodSentences(w.sentences) < AI_GOOD_SENTENCES,
      )
      .slice(0, AI_WORDS_PER_SESSION);
    if (needy.length === 0) return report;
    const keys = needy.map((w) => w.key);
    for (const key of keys) aiAsking.add(key);
    const answer = deps.aiSentences.fill(
      lang,
      needy.map((w) => ({ key: w.key, lemma: w.lemma, existing: w.sentences.map((x) => x.text) })),
      keys,
    );
    // The lesson doesn't wait (it once waited 21 s, then 3): it starts with the sentences on the
    // device, and the AI goes on and saves its sentences (SentencesGenerated), so the
    // next lesson has them.
    void answer
      .catch(() => undefined)
      .finally(() => {
        for (const key of keys) aiAsking.delete(key);
      });
    return { ...report, requested: needy.length };
  }

  /**
   * Give word-choice exercises with few options extra distractors from the server's similar
   * words. A similar word is only used when its dictionary meanings are known and share nothing
   * with the answer's (otherwise "woning" next to "huis" would be a second correct answer).
   */
  async function padWordChoices(
    exercises: Exercise[],
    words: WordData[],
    lang: string,
  ): Promise<Exercise[]> {
    const thin = exercises.filter((e) => e.kind === "word-choice" && (e.choices?.length ?? 0) < 4);
    if (thin.length === 0) return exercises;
    const byKey = new Map(words.map((w) => [w.key, w]));
    const items = thin.flatMap((e) => {
      const w = byKey.get(e.key);
      return w ? [{ lemma: w.lemma, pos: w.pos }] : [];
    });
    const similar = await deps.data.similar(lang, items, 4);
    const candidates = [...new Set(Object.values(similar).flat())];
    if (candidates.length === 0) return exercises;
    const dict = await deps.dictionary(candidates);
    const glossesOf = (lemma: string, pos: string): string[] => {
      const entries = dict[lemma];
      return entries?.length ? deps.composeGlosses(null, entries, pos).glosses : [];
    };
    return exercises.map((e) => {
      if (!thin.includes(e)) return e;
      const target = byKey.get(e.key);
      if (!target) return e;
      const extra = (similar[target.lemma] ?? []).filter((s) => {
        if (s === e.answer || e.choices?.includes(s)) return false;
        const glosses = glossesOf(s, target.pos);
        return glosses.length > 0 && !sharesMeaning(target.glosses, glosses);
      });
      const choices = [...(e.choices ?? []), ...extra].slice(0, 4);
      return choices.length > (e.choices?.length ?? 0) ? { ...e, choices } : e;
    });
  }

  /** What `freshCount` reads, shared by the calls that are on their way together. */
  let counting: Promise<{
    hits: Map<string, Set<string>>;
    answered: Map<string, number>;
  }> | null = null;

  /** Hit sentences of the learner's texts per detector, and recent answers per topic. */
  async function countFacts(from = repo) {
    const hits = new Map<string, Set<string>>();
    // Stored hits only: nothing is asked of the server.
    for (const h of await from.grammarPlaces()) {
      let at = hits.get(h.topic);
      if (!at) hits.set(h.topic, (at = new Set()));
      at.add(`${h.textId}\u0000${h.start}`);
    }
    const answered = new Map<string, number>();
    for (const a of await from.topicAnswers("nl", clock() - TOPIC_MEMORY_MS))
      answered.set(a.topic, (answered.get(a.topic) ?? 0) + 1);
    return { hits, answered };
  }

  /** The hit sentences of a topic in the learner's texts. */
  const ownSentences = (topicId: string, hits: ReadonlyMap<string, ReadonlySet<string>>) =>
    new Set((grammarTopic(topicId)?.detects ?? []).flatMap((d) => [...(hits.get(d) ?? [])]));

  /** The study day a word was last asked; the two verb topics ask the same, so either counts. */
  function lastDays(topicId: string): (key: string) => number {
    const topics = VERB_TOPICS.has(topicId) ? [...VERB_TOPICS] : [topicId];
    const days = topics.map((id) => usedDays(deps.storage, id, clock()));
    return (key) => Math.max(...days.map((day) => day(key)));
  }

  const asksStarters = (topicId: string) => asksWords(topicId) && deps.starter !== undefined;

  /** What the starter words are picked from. A day's plan has read it already. */
  async function starterRead(lang: string): Promise<PlanRead> {
    const [stop, cards, words] = await Promise.all([
      deps.starter!.stop(),
      repo.nativeCardFacts(lang),
      repo.words(lang, { statesOnly: true }),
    ]);
    return { stop, cards, words };
  }

  /** The words the learner knows and those they ignore, for each `PlanRead` read once. */
  const statesRead = new WeakMap<
    PlanRead,
    Promise<{ known: ReadonlySet<string>; ignored: ReadonlySet<string> }>
  >();
  function starterStates(read: PlanRead) {
    let states = statesRead.get(read);
    if (!states) statesRead.set(read, (states = readStates(read)));
    return states;
  }
  async function readStates(read: PlanRead) {
    const { cards, words: infos } = read;
    const moved = [...(await (read.repo ?? repo).nativeWordsNow(await deps.lang()))];
    /** With the words that went into one of them. */
    const all = (keys: ReadonlySet<string>) =>
      new Set([...keys, ...moved.flatMap(([from, to]) => (keys.has(to) ? [from] : []))]);
    const of = (state: WordInfo["state"]) =>
      infos.filter((w) => w.state === state).map((w) => w.key);
    const known = all(new Set([...cards.flatMap((c) => c.key ?? []), ...of("known")]));
    return {
      // A card of one meaning is a card of the word.
      known: new Set([...known].flatMap((k) => [k, splitMeaningKey(k).lemma])),
      ignored: all(new Set(of("ignored"))),
    };
  }

  /**
   * The starter words a topic can ask: those the learner knows (a started card, or marked known),
   * then the open stop's. Nouns for "de or het?", and verbs whose forms are on the device.
   */
  async function starterPool(topicId: string, read: PlanRead, rng: () => number) {
    if (!deps.starter) return { known: [], open: [] };
    const list = await deps.starter.words();
    const words: (StarterNoun | AskedVerb)[] = VERB_TOPICS.has(topicId)
      ? verbsWithForms(starterVerbs(list), verbForms(deps.storage))
      : starterNouns(list);
    return startersToAsk(words, { ...(await starterStates(read)), stop: read.stop, rng });
  }

  /**
   * Asks the server for the forms of the first verbs of the open stop and of those the learner
   * knows, once for each verb and again after 30 days. True when any came; never fails.
   */
  async function askStarterVerbs(lang: string): Promise<boolean> {
    if (!deps.starter) return false;
    try {
      const read = await starterRead(lang);
      const said = verbForms(deps.storage);
      const { known, open } = startersToAsk<StarterVerb>(starterVerbs(await deps.starter.words()), {
        ...(await starterStates(read)),
        stop: read.stop,
        rng: createRng(clock()),
      });
      const next = known.filter((v) => !saidLately(said, v.lemma, clock())).slice(0, VERBS_ASKED);
      // Those the server has no forms for, or separable ones, give their places to the next.
      const first = open.filter((v) => said[v.lemma] !== 0).slice(0, VERBS_ASKED);
      return await askVerbForms(
        deps.storage,
        [...next, ...first],
        (items) => deps.data.forms(lang, items),
        clock(),
      );
    } catch {
      return false;
    }
  }

  const starterData = (n: StarterNoun | AskedVerb): WordData => ({
    key: n.key,
    lemma: n.lemma,
    ...("forms" in n ? { pos: "VERB", forms: n.forms } : { pos: "NOUN", article: n.article }),
    glosses: [n.gloss],
    zipf: 0,
    state: "learning",
    pKnown: 0,
    sentences: [],
  });

  /** A starter noun's exercise with its English, which no sentence gives. */
  function withMeaning(ex: Exercise, meanings: ReadonlyMap<string, string>): Exercise {
    const hint = ex.kind === "gender" ? meanings.get(ex.key) : undefined;
    return hint ? { ...ex, prompt: { ...ex.prompt, hint } } : ex;
  }

  /**
   * The lesson of the learner's own exercises and the topic's starter words: the own rested ones
   * first, then as `lessonNouns` says. Also the starter words a second go may take: the asked
   * ones and those the learner knows.
   */
  async function starterExercises(
    topicId: string,
    lang: string,
    size: number,
    own: readonly Exercise[],
    lastDay: (key: string) => number,
  ) {
    const rng = createRng(clock());
    const pool = await starterPool(topicId, await starterRead(lang), rng);
    const kind = topicId === GENDER_TOPIC ? "gender" : "perfect";
    const taken = new Set(own.map((x) => splitMeaningKey(x.key).lemma));
    const free = (n: { key: string }) => !taken.has(n.key);
    const known = pool.known.filter(free);
    const today = studyDayStart(clock());
    const resting = (x: Exercise) => waits(lastDay(x.key), today);
    const rested = own.filter((x) => !resting(x));
    const next = lessonNouns(
      { own: own.filter(resting), known, open: pool.open.filter(free) },
      { size, places: Math.max(0, size - rested.length), today, lastDay },
    );
    const asked = next.flatMap((n) => ("kind" in n ? [] : [n]));
    const meanings = new Map([...asked, ...known].map((n) => [n.key, n.gloss]));
    const exercises = next.flatMap((n) => {
      if ("kind" in n) return [n];
      const ex = generate(kind, starterData(n), [], rng);
      if (!ex) return [];
      return [withMeaning({ ...ex, topic: topicId, fromTopic: true }, meanings)];
    });
    const words = [...new Set([...asked, ...known])].map(starterData);
    return { exercises: [...rested, ...exercises], words, meanings };
  }

  /**
   * `starterExercises`, and with a server but fewer than five exercises from what is on the device,
   * again after asking for the verbs' forms, which the lesson waits for only so long. `away` when
   * the server failed or was too slow.
   */
  async function starterLesson(
    topicId: string,
    lang: string,
    size: number,
    own: readonly Exercise[],
    lastDay: (key: string) => number,
    online: boolean,
  ) {
    const here = await starterExercises(topicId, lang, size, own, lastDay);
    const enough = Math.min(size, MIN_TOPIC_ITEMS);
    if (!online || !VERB_TOPICS.has(topicId) || here.exercises.length >= enough) return here;
    const came = await serverLimit(SILENT_MS).wait(() => askStarterVerbs(lang), null);
    if (came) return starterExercises(topicId, lang, size, own, lastDay);
    return came === null || deps.data.degraded() ? { ...here, away: true as const } : here;
  }

  /**
   * About how many sentences a topic has that the learner did not have in the last 60 days: the
   * hit sentences in their texts and the server examples of the last look, less the answers.
   */
  async function freshCount(topicId: string, read?: PlanRead): Promise<number> {
    counting ??= countFacts(read?.repo).finally(() => (counting = null));
    const { hits, answered } = await counting;
    let there = ownSentences(topicId, hits).size + serverExamples(deps.storage, topicId);
    if (asksStarters(topicId)) {
      const had = read ?? (await starterRead(await deps.lang()));
      const words = await starterPool(topicId, had, createRng(clock()));
      there += words.known.length + words.open.length;
    }
    return Math.max(0, there - (answered.get(topicId) ?? 0));
  }

  /**
   * Whether there is nothing left to ask the server for the count of a topic. A device that never
   * had a count of any topic has no server to ask.
   */
  function topicCounted(topicId: string): boolean {
    const kinds = (grammarTopic(topicId)?.practice ?? []) as ExerciseKind[];
    return (
      !kinds.some((k) => SENTENCE_KINDS.has(k)) ||
      countedAt(deps.storage, topicId) !== null ||
      neverCounted(deps.storage)
    );
  }

  /**
   * Asks the server how many example sentences the first few of `topics` have, for the day's
   * grammar. A topic without a sentence kind cannot use them and is passed over, and so is one
   * counted lately. Stops at the first topic without an answer. Beside it the forms of the starter
   * verbs are asked for, where a topic asks them. True when any was counted or came.
   */
  async function countTopics(topics: readonly string[]): Promise<boolean> {
    const now = clock();
    const open = topics
      .flatMap((id) => grammarTopic(id) ?? [])
      .filter((t) => (t.practice as ExerciseKind[]).some((k) => SENTENCE_KINDS.has(k)))
      .filter((t) => now - (countedAt(deps.storage, t.id) ?? -Infinity) > COUNT_AGAIN_MS)
      .slice(0, COUNT_TOPICS);
    const verbs = topics.some((id) => VERB_TOPICS.has(id))
      ? askStarterVerbs(await deps.lang())
      : Promise.resolve(false);
    let any = false;
    for (const t of open) {
      await topicPracticeReady({
        topicId: t.id,
        detects: t.detects,
        kinds: t.practice as ExerciseKind[],
      });
      if ((countedAt(deps.storage, t.id) ?? -Infinity) < now) break;
      any = true;
    }
    return (await verbs) || any;
  }

  /**
   * A session for one grammar topic: the topic's exercise kinds, built only from sentences in
   * which the topic was detected (the learner's texts first, then Tatoeba). Sentences this
   * device showed in the last 60 days are left out, unless too few others are left.
   */
  /** Empty because the server's examples could not be reached: a ServerUnreachableError. */
  async function startTopicPractice(opts: TopicPracticeOptions): Promise<Exercise[]> {
    const { session, unreachable, opened } = await topicSession(opts, false);
    opened?.();
    if (session.length === 0 && unreachable) throw new ServerUnreachableError();
    return session;
  }

  /**
   * The topic session, and whether it asks the AI provider for sentences. With `check` the
   * provider is never asked: `aiFill` says the session would ask it. Fewer than `least` exercises
   * make no session. `opened` is called when the session is given to the learner: from then on its
   * sentences are shown ones, and a second go comes from its topic.
   */
  async function topicSession(
    opts: TopicPracticeOptions,
    check: boolean,
    least = MIN_TOPIC_ITEMS,
  ): Promise<{
    session: Exercise[];
    aiFill: boolean;
    wouldAsk?: boolean;
    unreachable?: true;
    opened?: () => void;
  }> {
    if (!deps.topicMaterial || opts.detects.length === 0) return { session: [], aiFill: false };
    const lang = await deps.lang();
    // The check needs 5 items: 10 server examples decide it (a session builds as much from 40).
    const used = check ? undefined : usedSentences(deps.storage, opts.topicId, clock());
    const material = await deps.topicMaterial(
      opts.detects,
      check ? READY_EXAMPLES : undefined,
      used,
    );
    // Word exercises are made only from the learner's texts: for a topic without a sentence kind
    // the server's examples count as none.
    if (material.server)
      rememberServerExamples(
        deps.storage,
        opts.topicId,
        opts.kinds.some((k) => SENTENCE_KINDS.has(k))
          ? material.server
          : { count: 0, capped: false },
        clock(),
      );
    const { asks: aiFill, wouldAsk } = await addTopicAI(lang, opts, material, check);
    const needWords = opts.kinds.some((k) => !SENTENCE_KINDS.has(k));
    const byKey = new Map<
      string,
      { lemma: string; pos: string; zipf: number; sentences: ExampleSentence[] }
    >();
    // Where a word is asked on its own, those that waited longest come first, also into the words
    // kept.
    const lastAsked = asksWords(opts.topicId) && !check ? lastDays(opts.topicId) : undefined;
    if (needWords) {
      const found = lastAsked
        ? [...material.words].sort((a, b) => lastAsked(a.key) - lastAsked(b.key))
        : material.words;
      for (const w of found) {
        const cur = byKey.get(w.key);
        if (cur) {
          if (!cur.sentences.some((s) => s.text === w.sentence.text))
            cur.sentences.push(w.sentence);
        } else if (byKey.size < TOPIC_WORDS) {
          byKey.set(w.key, { lemma: w.lemma, pos: w.pos, zipf: w.zipf, sentences: [w.sentence] });
        }
      }
    }
    const entries = [...byKey.entries()];
    const none = <T>(): Record<string, T> => ({});
    const [dict, forms, seen, infos] = await Promise.all([
      entries.length
        ? deps.dictionary([...new Set(entries.map(([, w]) => w.lemma))])
        : none<DictEntries>(),
      entries.length
        ? deps.data.forms(
            lang,
            entries
              .filter(([, w]) => FORM_POS.has(w.pos))
              .map(([, w]) => ({ lemma: w.lemma, pos: w.pos })),
          )
        : none<WordForms>(),
      entries.length ? analysedTexts().then(seenForms) : new Map<string, WordForms>(),
      repo.wordsByKeys(
        lang,
        entries.map(([key]) => key),
      ),
    ]);
    const infoByKey = new Map(infos.map((w) => [w.key, w]));
    const list = (await deps.starter?.words()) ?? [];
    const words: WordData[] = entries.map(([key, w]) => {
      const stored = infoByKey.get(key) ?? null;
      const info = stored && withListedArticle(list, stored);
      const { glosses, article } = deps.composeGlosses(info, dict[w.lemma], w.pos, key);
      const word: WordData = {
        key,
        lemma: w.lemma,
        pos: w.pos,
        glosses,
        zipf: w.zipf,
        state: info?.state ?? "unknown",
        pKnown: info?.pKnown ?? 0,
        sentences: w.sentences,
      };
      if (w.pos === "NOUN" && (article === "de" || article === "het")) word.article = article;
      const observed = withObserved(forms[w.lemma], seen.get(w.lemma.toLowerCase()));
      const f = askableForms(w.lemma, observed);
      if (f) word.forms = f;
      return word;
    });
    const model = await deps.model();
    const input: Omit<TopicSessionInput, "size"> = {
      topicId: opts.topicId,
      kinds: opts.kinds,
      sentences: material.sentences,
      words,
      known: (form) => (model.get(form)?.pKnown ?? 0) >= KNOWN_RECALL,
      ...(lastAsked ? { lastAsked } : {}),
    };
    const build = (sentences: readonly TopicSentence[]) =>
      buildTopicSession({ ...input, sentences, size: opts.size ?? 10 }, createRng(clock()));
    let session = build(
      used ? material.sentences.filter((s) => !used(s.text)) : material.sentences,
    );
    // Too few unused ones for a lesson the learner chose: old ones again.
    if (used && session.length < least) session = build(material.sentences);
    let meanings: ReadonlyMap<string, string> = new Map<string, string>();
    const size = opts.size ?? 10;
    const lastDay = lastAsked ?? (() => 0);
    const today = studyDayStart(clock());
    // The learner's own words asked lately give their places to starter words.
    const rested = session.filter((x) => !waits(lastDay(x.key), today));
    if (asksStarters(opts.topicId) && rested.length < size) {
      const more = await starterLesson(
        opts.topicId,
        lang,
        size,
        session,
        lastDay,
        !material.unreachable,
      );
      if ("away" in more) material.unreachable = true;
      session = more.exercises;
      const had = new Set(words.map((w) => w.key));
      input.words = [...words, ...more.words.filter((w) => !had.has(w.key))];
      meanings = more.meanings;
    }
    let opened: (() => void) | undefined;
    if (session.length < least) session = [];
    else if (!check && session.length > 0) {
      // A second go takes no sentence of an earlier session.
      const fresh = used ? material.sentences.filter((s) => !used(s.text)) : material.sentences;
      const shown = session;
      const topic = { input: { ...input, sentences: fresh }, shown: [...shown], meanings };
      opened = () => {
        rememberShown(input, shown);
        lastTopic = topic;
      };
    }
    return {
      session,
      aiFill,
      wouldAsk,
      ...(opened ? { opened } : {}),
      ...(material.unreachable ? { unreachable: material.unreachable } : {}),
    };
  }

  /**
   * True when a topic session would have its five items: the same build as the session, with
   * the stored AI sentences, or when the session would ask the AI provider to fill it (the
   * page starts it with AI sentences when a provider is set). The check never asks the provider.
   * Short of five while the server's examples could not be reached: a ServerUnreachableError.
   * Short of five where an AI provider, once set, would fill it: "needs-ai".
   */
  async function topicPracticeReady(
    opts: Pick<TopicPracticeOptions, "detects" | "kinds" | "topicId">,
  ): Promise<boolean | "needs-ai"> {
    const { session, aiFill, wouldAsk, unreachable } = await topicSession(
      { detects: opts.detects, kinds: opts.kinds, topicId: opts.topicId, size: 10 },
      true,
    );
    if (session.length >= MIN_TOPIC_ITEMS || aiFill) return true;
    if (unreachable) throw new ServerUnreachableError();
    return wouldAsk ? "needs-ai" : false;
  }

  /**
   * Earlier AI sentences of the topic, and new ones when the topic has few hits (scramble kinds).
   * `asks`: it asks (with `check`: would ask) the AI provider for sentences. `wouldAsk`: it would
   * with a provider set.
   */
  async function addTopicAI(
    lang: string,
    opts: TopicPracticeOptions,
    material: TopicMaterial,
    check = false,
  ): Promise<{ asks: boolean; wouldAsk: boolean }> {
    const sets = (await repo.generatedSentences(lang)).filter((x) => x.topic === opts.topicId);
    const have = new Set(material.sentences.map((x) => x.text));
    const add = (gs: GeneratedSentence[]) => {
      for (const t of gs.flatMap(aiTopicSentence)) {
        if (!have.has(t.text)) {
          have.add(t.text);
          material.sentences.push(t);
        }
      }
    };
    for (const set of sets) add(set.sentences);
    // Only a sentence kind other than the topic cloze can use an AI sentence (its English is
    // machine-made): don't spend the learner's AI on a page without one.
    const usesAI = aiCanFillTopic(opts.kinds);
    // Would ask with a provider set: Vuurtoren can ask one, the topic has none stored, few hits.
    const wouldAsk =
      usesAI &&
      sets.length === 0 &&
      material.sentences.length < AI_TOPIC_FEW &&
      deps.aiSentences !== undefined;
    const asks = wouldAsk && deps.aiSentences?.ready() === true;
    if (check) return { asks, wouldAsk };
    if (!opts.aiSentences) return { asks: false, wouldAsk };
    const report: AISentenceReport = {
      requested: 0,
      accepted: 0,
      rejected: 0,
      reused: sets.reduce((n, x) => n + x.sentences.length, 0),
    };
    if (asks && deps.aiSentences) {
      const fill = await deps.aiSentences.fill(
        lang,
        [{ key: "", topicId: opts.topicId!, existing: [...have] }],
        [],
      );
      add(fill.sentences[0] ?? []);
      Object.assign(report, {
        requested: fill.requested,
        accepted: fill.accepted,
        rejected: fill.rejected,
        ...(fill.error ? { error: fill.error } : {}),
      });
    }
    opts.onAISentences?.(report);
    return { asks, wouldAsk };
  }

  /**
   * The floor the lesson has for a word: a known one, one remembered on two days on its flashcards
   * (`before` this time), or one asked at Build from the start.
   */
  async function floorOf(
    lang: string,
    key: string,
    answers: readonly EloAnswer[],
    before?: number,
  ): Promise<0 | 1> {
    const [infos, held, remembered] = await Promise.all([
      repo.wordsByKeys(lang, [key]),
      repo.planAt(lang, clock()),
      rememberedWords(lang, [key], before),
    ]);
    if (remembered.has(key)) return 1;
    const below = held ? await wordsBelow(lang, [key], held.plan) : new Set<string>();
    return infos[0]?.state === "known" || begunAtBuild(below, answers).has(key) ? 1 : 0;
  }

  /**
   * The rung that the right answer of `at`, saved already, opened for its word. Null when it opened
   * none, or when the word or another meaning of it has that rung: the screen names the word, so it
   * would say the same twice.
   */
  async function rungOpened(
    lang: string,
    key: string,
    kind: ExerciseKind,
    at: number,
  ): Promise<2 | 3 | null> {
    const [rows, startDay] = await Promise.all([
      repo.practiceAnswers(lang, key),
      repo.startDay(lang),
    ]);
    const after = toEloAnswers(rows, KNOWN_KINDS);
    const mine = after.findLastIndex((a) => a.at === at && a.kind === kind && !a.fromTopic);
    if (mine < 0) return null;
    const before = after.filter((_, i) => i !== mine);
    const opened = (floor: 0 | 1) => {
      const rung = openRung(after, key, startDay, floor);
      return rung > 1 && rung > openRung(before, key, startDay, floor) ? (rung as 2 | 3) : null;
    };
    // Most answers open nothing, and need no more reads.
    if (!opened(0) && !opened(1)) return null;
    // The answer can have graded its card, and that must not hide what it opened.
    const rung = opened(await floorOf(lang, key, before, at));
    if (!rung) return null;
    const { lemma } = splitMeaningKey(key);
    const meanings = await repo.meaningWords(lang, [lemma]);
    for (const other of [lemma, ...meanings.map((w) => w.key)]) {
      if (other === key) continue;
      const of = toEloAnswers(await repo.practiceAnswers(lang, other), KNOWN_KINDS);
      if (openRung(of, other, startDay, await floorOf(lang, other, of)) >= rung) return null;
    }
    return rung;
  }

  /** What an answer says of its word moving up. All is saved by now, so it waits a moment only. */
  async function movedUp(
    lang: string,
    key: string,
    { id, kind, repeat, knownCheck }: Exercise,
    at: number,
  ): Promise<Pick<AnswerResult, "movedUp">> {
    // On a day without a plan a second go and another example are told by their id only.
    if (repeat || knownCheck || /-(?:again|more)$/.test(id)) return {};
    const rung = await timeLimit(MOVED_UP_MS)
      .wait(() => rungOpened(lang, key, kind, at), null)
      .catch(() => null);
    if (!rung) return {};
    let first = true;
    try {
      first = !deps.storage?.getItem(MOVED_UP_KEY);
      if (first) deps.storage?.setItem(MOVED_UP_KEY, "1");
    } catch {
      // Full storage: the next word says it in full again.
    }
    return { movedUp: { rung, first } };
  }

  /**
   * The rung a word has passed, for the grade of its card: every rung below the open one counts
   * (S9). With the floor the lesson had for a known word and for one asked at Build from the start.
   */
  async function passedForCard(lang: string, key: string): Promise<Rung> {
    const [rows, startDay] = await Promise.all([
      repo.practiceAnswers(lang, key),
      repo.startDay(lang),
    ]);
    const answers = toEloAnswers(rows, KNOWN_KINDS);
    const floor = await floorOf(lang, key, answers);
    return Math.max(
      passedRung(answers, key, floor),
      openRung(answers, key, startDay, floor) - 1,
    ) as Rung;
  }

  /** What an answer's card is found by. */
  type CardOf = Pick<Exercise, "key" | "cardId" | "startsCard" | "askedRung" | "repeat">;

  const cardOf = ({ key, cardId, startsCard, askedRung, repeat }: CardOf): CardOf => ({
    key,
    ...(cardId === undefined ? {} : { cardId }),
    ...(startsCard ? { startsCard } : {}),
    ...(askedRung === undefined ? {} : { askedRung }),
    ...(repeat ? { repeat } : {}),
  });

  /**
   * What the first answer to an item of the plan does to its card, to be run after the answer is
   * saved. An item that starts a card (`n:`, `x:`) does so whatever kind its exercise is. Null for
   * every other exercise: by choice, a second go, another example (S9).
   */
  async function cardAnswer(
    lang: string,
    { key, cardId, startsCard, askedRung, repeat }: CardOf,
    /** The new card its answer starts, when the word had one. */
    starts: number | undefined,
    correct: boolean,
    { ms, at }: { ms: number; at: number },
    saved: (review: LessonReview) => void = () => undefined,
  ): Promise<(() => Promise<unknown>) | null> {
    const evidence = deps.evidence?.();
    if (!evidence || repeat) return null;
    // The lesson can be of the day before: an answer on that day has done the card already.
    const since = Math.min(handedOut.day || Infinity, studyDayStart(at));
    if (startsCard) {
      const card = starts === undefined ? undefined : { id: starts, since };
      return () => evidence.introduce(key, correct ? "good" : "hard", card, saved);
    }
    if (cardId === undefined || askedRung === undefined) return null;
    // A right answer needs no look at the word's history.
    const passed = correct ? 0 : await passedForCard(lang, key);
    const grade = cardGrade({ correct, asked: askedRung, passed });
    return () => evidence.exercise(key, grade, ms, { id: cardId, since }, saved);
  }

  /** The misses of the lessons since the app started, by exercise. */
  const misses = new Map<string, Missed>();

  /**
   * Keeps what an answer wrote when it was wrong. Try again adds to the first miss. Another example
   * is a second go too, and has a first miss of its own.
   */
  function noteMiss(exercise: Exercise, correct: boolean, miss: Missed): Missed | undefined {
    const first = exercise.repeat ? misses.get(exercise.id) : undefined;
    if (first && !first.corrected) {
      if (!correct) first.answers.push(...miss.answers);
      return undefined;
    }
    if (correct) misses.delete(exercise.id);
    else misses.set(exercise.id, miss);
    return miss;
  }

  /**
   * "I said it right": a right answer in the place of the misses, at the time of the first one, so
   * all that reads answers and reviews is as after a right first answer (S9). It is for the word of
   * the miss, also when that went into another one since.
   */
  async function correctMiss(
    exercise: Exercise,
    attempt: AttemptInput,
    miss: Missed,
  ): Promise<AnswerResult> {
    const { lang, key, at, ms, before } = miss;
    const grade = gradeAttempt(exercise, { ...attempt, ms, correct: true });
    const right = {
      type: "ExerciseAnswered" as const,
      lang,
      key,
      skill: exercise.skill,
      kind: exercise.kind,
      grade,
      correct: true,
      ms,
      at,
      corrects: miss.answers,
    };
    if (exercise.fromTopic) {
      await repo.append({
        ...right,
        ...(exercise.topic && !exercise.repeat ? { topic: exercise.topic } : {}),
        ...(exercise.planRefs && !exercise.repeat ? { planRefs: exercise.planRefs } : {}),
        fromTopic: true,
      });
      usedCache = null;
      return { grade, correct: true };
    }
    const params = (await paramsInUse(lang)).get(exercise.skill);
    const next =
      exercise.repeat && before
        ? before
        : notBefore(review(before, key, exercise.skill, grade, at, params), nextStudyDayStart(at));
    const answered = { ...right, state: next };
    const evidence = deps.evidence?.();
    if (miss.review && evidence) await evidence.correct(lang, miss.review, answered);
    else {
      const now = miss.unsaved && ((await repo.nativeWordsNow(lang)).get(key) ?? key);
      const gradeCard = now
        ? await cardAnswer(lang, { ...exercise, key: now }, starting.get(exercise.key), true, miss)
        : null;
      await repo.append(answered);
      await gradeCard?.().catch((e: unknown) => console.warn("Could not update the card:", e));
    }
    // Read again before the next answer: another device can have given the word a newer one.
    itemCache.delete(lang);
    rememberSentence(deps.storage, lang, key, exercise.prompt.sentence ?? "", true, grade);
    usedCache = null;
    return { grade, correct: true, next };
  }

  /** The answers that are being saved, by exercise. */
  const saving = new Map<string, Promise<AnswerResult>>();

  async function answerExercise(
    exercise: Exercise,
    attempt: AttemptInput,
    left?: AbortSignal,
  ): Promise<AnswerResult> {
    const { id } = exercise;
    if (attempt.saidRight) {
      // The miss may still be on its way to the log, or its review.
      await saving.get(id)?.catch(() => undefined);
      const miss = misses.get(id);
      // A second press gets the first one's answer. After a failed save it tries again.
      if (miss)
        return (miss.corrected ??= correctMiss(exercise, attempt, miss).catch((e: unknown) => {
          miss.corrected = undefined;
          throw e;
        }));
    }
    const at = clock();
    const starts = starting.get(exercise.key);
    // A sentence that the AI judges is asked again by the lesson itself.
    const mine =
      exercise.kind === "use"
        ? saveAnswer(exercise, attempt, { at, starts, left })
        : (deps.asked ?? keepsNothing).keep(
            "answer",
            [exercise, attempt, at, starts ?? null],
            (kept) => saveAnswer(exercise, attempt, { at, starts, left, kept }),
          );
    saving.set(id, mine);
    try {
      return await mine;
    } finally {
      if (saving.get(id) === mine) saving.delete(id);
    }
  }

  async function saveAnswer(
    exercise: Exercise,
    attempt: AttemptInput,
    {
      at: now,
      starts,
      left,
      kept,
    }: {
      at: number;
      /** The new card this answer starts, when the word had one. */
      starts: number | undefined;
      left?: AbortSignal | undefined;
      kept?: Kept;
    },
  ): Promise<AnswerResult> {
    const lang = await deps.lang();
    // "Use it": the AI judges the sentence. Right or almost: the word was used well.
    const used =
      exercise.kind === "use" && deps.aiUse
        ? await deps.aiUse
            .check(
              {
                word: exercise.prompt.text,
                ...(exercise.prompt.hint ? { meaning: exercise.prompt.hint } : {}),
                sentence: attempt.answer,
              },
              left,
            )
            // A verdict for a learner who has left is not graded: the lesson offers it again.
            .then((verdict) => {
              left?.throwIfAborted();
              return verdict;
            })
            // Nothing is written yet, so the lesson may go on without this sentence.
            .catch((e: unknown) => {
              throw new AICheckError(e);
            })
        : null;
    const checked: { correct: boolean; note?: string } = used
      ? { correct: used.verdict !== "wrong", ...(used.why ? { note: used.why } : {}) }
      : checkAnswer(exercise, attempt.answer);
    const full = { ...attempt, correct: checked.correct };
    const grade = gradeAttempt(exercise, full);
    // A grammar topic answer counts for the topic only: no schedule, no card, no sentence memory.
    const ms = Math.max(0, Math.round(attempt.ms));
    if (exercise.fromTopic) {
      const saving = repo.append({
        type: "ExerciseAnswered",
        lang,
        key: exercise.key,
        skill: exercise.skill,
        kind: exercise.kind,
        grade,
        correct: checked.correct,
        ms,
        at: now,
        // A second go counts for no score and no item, so it names neither.
        ...(exercise.topic && !exercise.repeat ? { topic: exercise.topic } : {}),
        ...(exercise.planRefs && !exercise.repeat ? { planRefs: exercise.planRefs } : {}),
        fromTopic: true,
      });
      kept?.done();
      const { id } = await saving;
      noteMiss(exercise, checked.correct, {
        lang,
        key: exercise.key,
        at: now,
        ms,
        answers: [id],
        before: undefined,
      });
      usedCache = null;
      return {
        grade,
        correct: checked.correct,
        ...(checked.note ? { note: checked.note } : {}),
      };
    }
    // A merge can come in while the lesson is open: the answer is for the word that stayed.
    const key = (await repo.nativeWordsNow(lang)).get(exercise.key) ?? exercise.key;
    if (!itemCache.has(lang) || key !== exercise.key) await loadItems(lang);
    const prev = itemCache.get(lang)!.get(itemId(key, exercise.skill));
    const params = (await paramsInUse(lang)).get(exercise.skill);
    const next =
      exercise.repeat && prev
        ? prev
        : notBefore(review(prev, key, exercise.skill, grade, now, params), nextStudyDayStart(now));
    // "Use it": your other words in the sentence count a little (those you are learning or
    // know); the asked word is the answer itself.
    let extra: { point?: GrammarPoint; used?: string[]; misused?: string[] } = {};
    if (used) {
      const model = await deps.model();
      const mine = (k: string) => {
        const st = model.get(k)?.state;
        return k !== key && (st === "learning" || st === "known");
      };
      const right = [...new Set(used.keys.filter(mine))];
      const wrong = [...new Set(used.wrongKeys.filter(mine))];
      extra = {
        ...(used.point ? { point: used.point } : {}),
        ...(right.length ? { used: right } : {}),
        ...(wrong.length ? { misused: wrong } : {}),
      };
    }
    // Left while the words were read: still nothing written.
    if (used) left?.throwIfAborted();
    const card = cardOf({ ...exercise, key });
    const when = { ms: attempt.ms, at: now };
    // An answer of an earlier study day, made again at the next start: the day asks its card again.
    const gradeCard =
      nextStudyDayStart(now) > clock()
        ? await cardAnswer(lang, card, starts, checked.correct, when, (saved) => {
            if (written) written.review = saved;
          })
        : null;
    const missed =
      exercise.knownCheck && !exercise.repeat && !checked.correct
        ? await missedCheck(repo, lang, key, now)
        : [];
    const answered = {
      type: "ExerciseAnswered" as const,
      lang,
      key,
      skill: exercise.skill,
      kind: exercise.kind,
      grade,
      correct: checked.correct,
      ms,
      at: now,
      state: next,
      ...extra,
      // The refs of a lesson of more due words. A second go names none.
      ...(exercise.planRefs && !exercise.repeat ? { planRefs: exercise.planRefs } : {}),
    };
    // A missed check and its answer in one write: the app may close between two.
    const saving = missed.length
      ? repo.appendAll([answered, ...missed]).then((all) => all[0]!)
      : repo.append(answered);
    // Its card is a write of its own, after this one.
    if (gradeCard) kept?.next("lessonCard", [lang, card, starts ?? null, checked.correct, when]);
    else kept?.done();
    const { id } = await saving;
    // After the save: a sentence sent again after a failed one was shown once.
    rememberSentence(
      deps.storage,
      lang,
      key,
      exercise.prompt.sentence ?? "",
      checked.correct,
      grade,
    );
    const written = noteMiss(exercise, checked.correct, {
      lang,
      key,
      at: now,
      ms,
      answers: [id],
      before: prev,
    });
    itemCache.get(lang)?.set(itemId(key, exercise.skill), next);
    usedCache = null;
    // When this fails a due card stays due, so the day asks it again. A new word's card is then not
    // started; the next answer to a practice item of the word in the plan starts it.
    await gradeCard?.().catch((e: unknown) => {
      // The page is going: the card stays kept for the next start.
      if (e instanceof DatabaseTerminatedError) throw e;
      if (written) written.unsaved = true;
      console.warn("Could not update the card:", e);
    });
    return {
      grade,
      correct: checked.correct,
      ...(checked.note ? { note: checked.note } : {}),
      ...(used?.better ? { better: used.better } : {}),
      next,
      ...(checked.correct ? await movedUp(lang, key, exercise, now) : {}),
    };
  }

  /**
   * What an earlier page could not finish, at the time it was given. The card only gets an answer of
   * this study day: after it the day asks the card again, as when the card could not be written.
   */
  const again = {
    answer: (exercise: Exercise, attempt: AttemptInput, at: number, starts: number | null) =>
      (deps.asked ?? keepsNothing).keep("answer", [exercise, attempt, at, starts], (kept) =>
        saveAnswer(exercise, attempt, { at, starts: starts ?? undefined, kept }),
      ),
    lessonCard: (
      lang: string,
      card: CardOf,
      starts: number | null,
      correct: boolean,
      when: { ms: number; at: number },
    ) =>
      (deps.asked ?? keepsNothing).keep(
        "lessonCard",
        [lang, card, starts, correct, when],
        async () => {
          if (nextStudyDayStart(when.at) > clock())
            await (
              await cardAnswer(lang, card, starts ?? undefined, correct, when)
            )?.();
        },
      ),
  };

  return {
    /** Asked by name at the start (asked.ts). */
    again,
    practiceOverview,
    /** Until the lesson that is being made for a count is there. */
    counting: async (): Promise<void> => void (await making),
    practiceLadder,
    wordRungs: () => rungRows(),
    creditRung: wordRung,
    startPractice: (opts?: PracticeOptions) => openLesson(() => startPractice(opts)),
    startTopicPractice: (opts: TopicPracticeOptions) => openLesson(() => startTopicPractice(opts)),
    topicPracticeReady,
    freshCount,
    countTopics,
    topicCounted,
    askableKeys,
    wordNames,
    askableRefs,
    /** Until the server said, or did not say in time, what words it is asked about for the first time mean. */
    englishAsked: () => firstEnglish,
    /** A limit for a wait on the server, short after a silence. */
    serverLimit,
    /**
     * The question to the server that has no answer yet, also when nothing waits for it any more. One
     * that only asks again is not given: it is sent at most looks, and the day would never end.
     */
    englishOpen: () => (askingEnglish?.isFirst ? askingEnglish : null),
    grammarAhead,
    grammarShown,
    lessonFromRefs: (...a: Parameters<typeof lessonFromRefs>) =>
      openLesson(() => lessonFromRefs(...a)),
    sentenceLesson: (...a: Parameters<typeof sentenceLesson>) =>
      openLesson(() => sentenceLesson(...a)),
    answerExercise,
    comeBack,
    anotherExample,
    lessonSources,
    buildWordData,
    /** Forget the cached practice items and parameters (another device answered or tuned). */
    invalidate: () => {
      itemCache.clear();
      dueLessons.clear();
      usedCache = null;
      keptWords.clear();
      textWords.clear();
      tuning.invalidate();
    },
  };
}
