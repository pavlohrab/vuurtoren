/**
 * Practice services on top of the local database: builds sessions from the learner model,
 * Anki sentences, the learner's own texts and the NLP server, grades answers with the engine
 * and records them as ExerciseAnswered events. Nothing here writes to Anki.
 */
import {
  ALL_SKILLS,
  splitMeaningKey,
  type AnalyzedToken,
  type Exercise,
  type ExampleSentence,
  type Grade,
  type ItemState,
  type LearnerModel,
  type Skill,
  type TopicSentence,
  type WordData,
  type WordForms,
  wordKnowledge,
  splitVerbs,
  tokenKey,
  slotReader,
  observedForms,
  withObserved,
  normalizeKey,
  sharesMeaning,
  nextStudyDayStart,
  studyDayStart,
} from "@app/core";
import type {
  GeneratedSentence,
  GeneratedSentenceSet,
  StoredText,
  VuurtorenRepository,
  WordInfo,
} from "@app/db";
import type { GlossEntry } from "@app/nlp-client";
import type { KeyValueStorage } from "@app/ai";
import { markVariety, rememberSentence } from "./sentenceVariety.js";
import { sentencesForMeaning } from "./meaningSentences.js";
import { createStudyDayPlan } from "./studyDayPlan.js";
import {
  STEP_OF,
  stageOf,
  buildLesson,
  missesByPoint,
  comeBack as engineComeBack,
  anotherExample as engineAnotherExample,
  type GrammarPoint,
  type LessonInput,
  aiCanFillTopic,
  buildTopicSession,
  MIN_TOPIC_ITEMS,
  SENTENCE_KINDS,
  score as lessonScore,
  unknownOthers,
} from "@app/core";
import { lessonSignals, toEloAnswers } from "./lessonSignals.js";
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
import { fetchTexts } from "./textBatch.js";
import { unlessStopped } from "./timeLimit.js";
import { AICheckError, ServerUnreachableError } from "./errors.js";
import type {
  AnswerResult,
  AttemptInput,
  CountedOverview,
  CountWatch,
  PracticeOptions,
  LessonAsk,
  LessonSources,
  PracticeLadder,
  PracticeOverview,
  TopicPracticeOptions,
} from "./types.js";

type DictEntries = GlossEntry[];

export interface LivePracticeDeps {
  repo: VuurtorenRepository;
  storage?: KeyValueStorage;
  studyReady?: () => Promise<boolean>;
  lang: () => Promise<string>;
  model: () => Promise<LearnerModel>;
  /** Dictionary entries per lemma (empty when the dictionary is unavailable). */
  dictionary: (lemmas: string[], stop?: AbortSignal) => Promise<Record<string, DictEntries>>;
  /** Meanings (Anki gloss first) and article of a word. */
  composeGlosses: (
    info: WordInfo | null,
    entries: DictEntries | undefined,
    pos: string,
  ) => { glosses: string[]; article: string | undefined };
  data: PracticeData;
  /** The language server can hear speech (the "say" exercise). */
  canListen?: () => Promise<boolean>;
  /** Offline sentence translation (cached); missing entries when it is unavailable. */
  translate?: (sentences: string[]) => Promise<Map<string, string>>;
  /** Hit sentences and words of a grammar topic (topic exercises). */
  topicMaterial?: (detects: string[], examples?: number) => Promise<TopicMaterial>;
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
  now?: () => number;
  /**
   * The bundled stories' analysis: forms seen there fill in where the language server gives none
   * (offline), next to the forms in the learner's own texts.
   */
  storyTokens?: () => Promise<readonly (readonly AnalyzedToken[])[]>;
  /** The FSRS optimizer, for tuning each skill's schedule; absent: the default schedule. */
  optimizer?: RunOptimizer;
  /** Native mode: an answer also answers the word's due card (liveNative `evidence`). */
  evidence?: () => { exercise: (key: string, grade: Grade, ms: number) => Promise<unknown> };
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

const goodSentences = (xs: readonly ExampleSentence[]) =>
  xs.filter((x) => {
    const n = x.text.split(/\s+/).filter(Boolean).length;
    return n >= MIN_SENTENCE_WORDS && n <= MAX_SENTENCE_WORDS;
  }).length;
/** Distinct words a topic session looks up (forms, dictionary). */
const TOPIC_WORDS = 40;
/** Server examples the ready check asks for (the session asks for its full count). */
const READY_EXAMPLES = 10;

const DEFAULT_SIZE = 20;
/** Most sentences translated for one lesson (the translator is local but not instant). */
const MAX_TRANSLATE = 80;
const DAY_MS = 86_400_000;
/** A due lesson prepared while the language server was away is tried again after this long. */
const DEGRADED_MS = 10 * 60_000;
/** How long a lesson of due words waits for the server in all; then it does without. */
const SERVER_MS = 15_000;

/** Stops after SERVER_MS, counted from the first question. */
interface ServerLimit {
  signal: AbortSignal;
  start: () => void;
  end: () => void;
}
function serverLimit(): ServerLimit {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    signal: stop.signal,
    start: () => void (timer ??= setTimeout(() => stop.abort(), SERVER_MS)),
    end: () => clearTimeout(timer),
  };
}
/** An answer of the server, or `none` once the limit is over. */
function within<T>(limit: ServerLimit | undefined, ask: () => Promise<T>, none: T): Promise<T> {
  limit?.start();
  return unlessStopped(limit?.signal, ask, none);
}

/** The skills of a lesson when they are limited, else null (every skill). */
function limited(skills: Skill[] | undefined): Skill[] | null {
  return !skills || ALL_SKILLS.every((sk) => skills.includes(sk)) ? null : skills;
}

function practiceDayLimits(now: number): [number, number] {
  const tomorrow = nextStudyDayStart(now);
  return [tomorrow, nextStudyDayStart(tomorrow)];
}
/** At most this many tapped words make the "this text" lesson. */
const PAGE_WORDS = 15;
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
};
const FORM_POS = new Set(["VERB", "ADJ", "NOUN"]);

/** Words that practice offers as new: those being learned or already known. */
const isPractisable = (w: WordInfo) => w.state === "learning" || w.state === "known";
/**
 * Words whose practice items count as today's and tomorrow's work: every word except an ignored
 * one. A word you practiced comes back on its schedule whatever its state, also a word you only
 * tapped. A word you never practiced has no items, so it is never due (algorithms.md 5.7.2).
 */
const keepsSchedule = (w: WordInfo) => w.state !== "ignored";

/** What the texts tell about a word: lemma, part of speech, frequency, usable sentences. */
interface Occurrence {
  lemma: string;
  pos: string;
  zipf: number;
  sentences: ExampleSentence[];
}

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

/** Usable example sentences of the analysed texts, grouped by the practised keys. */
function sentencesFromTexts(
  tokens: AnalyzedToken[],
  content: string,
  model: LearnerModel,
  wanted: Set<string>,
  into: Map<string, Occurrence>,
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
    const occ = into.get(key) ?? { lemma: t.lemma, pos: t.pos, zipf: t.zipf, sentences: [] };
    into.set(key, occ);
    const s = spans.get(t.sent);
    if (
      !s ||
      occ.sentences.length >= SENTENCES_PER_WORD ||
      s.words < MIN_SENTENCE_WORDS ||
      s.words > MAX_SENTENCE_WORDS
    ) {
      continue;
    }
    const text = content.slice(s.start, s.end);
    if (text.includes("\n") || occ.sentences.some((x) => x.text === text)) continue;
    const sentence: ExampleSentence = {
      text,
      target: [t.start - s.start, t.end - s.start],
      source: "text",
    };
    // Which form the word has here ("jij bakt"), so a blank's options take the same one.
    const slot = slotOf(t.i);
    if (slot) sentence.slot = slot;
    occ.sentences.push(sentence);
  }
}

/** An analysed text for practice, and a version that changes when its text or analysis does. */
interface AnalysedText {
  tokens: AnalyzedToken[];
  content: string;
  version: string;
}

const textVersion = (t: StoredText): string =>
  [t.id, t.analyzerVersion ?? "", t.analyzedAt ?? 0, t.content.length, t.tokens?.length ?? 0].join(
    ":",
  );

/** A lesson and what it was made from. */
interface Built {
  exercises: Exercise[];
  words: WordData[];
  /** For a missed word's second go (not with limited skills). */
  input?: Omit<LessonInput, "size" | "only">;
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

/** Create the practice part of AppServices. */
/** Below this many known words a learner is a beginner: no perfect or past tense yet. */
const BEGINNER_KNOWN = 800;

export function createLivePractice(deps: LivePracticeDeps) {
  /** The running lesson's input, for a missed word's second go. */
  let lastLesson: Omit<LessonInput, "size" | "only"> | null = null;
  const { repo } = deps;
  const clock = deps.now ?? Date.now;
  const tuning = createPracticeTuning({
    repo,
    ...(deps.optimizer ? { optimizer: deps.optimizer } : {}),
    now: clock,
  });
  /** Languages whose skills were checked for tuning in this session. */
  const tuneChecked = new Set<string>();
  /** Tune the skills that are due, once a session, in the background (never awaited). */
  function tuneInBackground(lang: string): void {
    if (!deps.optimizer || tuneChecked.has(lang)) return;
    tuneChecked.add(lang);
    void tuning.autoTune(lang).catch((e: unknown) => console.warn("Practice tuning failed:", e));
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

  async function plannedItems(lang: string, items: ItemState[], now: number) {
    const day = studyDayStart(now);
    const end = nextStudyDayStart(now);
    const unanswered = items.filter((i) => (i.lastReview ?? -Infinity) < day);
    const ids = new Set(
      await dayPlan(lang, day, async () =>
        unanswered.filter((i) => i.due < end).map((i) => itemId(i.key, i.skill)),
      ),
    );
    return unanswered
      .filter((i) => ids.has(itemId(i.key, i.skill)) && i.due < end)
      .map((i) => ({ ...i, due: Math.min(i.due, now) }));
  }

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

  /**
   * The lessons of due words as counted, so the lesson that starts is the one that was announced.
   * One for each use (today, tomorrow, the skills left out), kept until its items change.
   */
  const dueLessons = new Map<string, { of: string; at: number; lesson: DueLesson }>();

  /** The lesson of these due items at `now`; the same one as long as the items are the same. */
  async function dueLesson(
    use: "today" | "tomorrow" | "off",
    ask: LessonAsk,
    lang: string,
    items: ItemState[],
    infos: readonly WordInfo[],
    now: number,
    retry = false,
  ): Promise<DueLesson> {
    const skills = limited(ask.skills);
    if (!items.some((i) => !skills || skills.includes(i.skill))) return NOTHING_DUE;
    const state = new Map(infos.map((w) => [w.key, w.state]));
    const of = JSON.stringify([
      lang,
      studyDayStart(now),
      ask.size ?? null,
      skills,
      // "Say it" and "use it" go when the phone's speech or the AI does.
      (await deps.canListen?.().catch(() => false)) ?? false,
      deps.aiUse?.ready() ?? false,
      items.map((i) => [i.key, i.skill, state.get(i.key)]),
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
      const limit = serverLimit();
      try {
        const built = await buildLessonFor({ ...ask, dueOnly: true }, lang, now, items, limit);
        lesson.degraded = limit.signal.aborted || deps.data.degraded();
        entry.at = clock();
        return (lesson.built = built);
      } catch (e) {
        if (dueLessons.get(use) === entry) dueLessons.delete(use);
        throw e;
      } finally {
        limit.end();
      }
    };
    dueLessons.set(use, entry);
    return lesson;
  }

  /** Lessons waiting to be counted: one is made at a time, today's before the others. */
  const queue: (() => Promise<void>)[] = [];
  let working = false;
  function inBackground(
    lesson: DueLesson,
    first: boolean,
    signal: AbortSignal | undefined,
  ): Promise<Built> {
    return new Promise((resolve, reject) => {
      const job = async () => {
        try {
          signal?.throwIfAborted();
          resolve(await lesson.run());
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
    const [items, infos, log] = await Promise.all([
      loadItems(lang),
      // Keys and states are all the counts need: no notes' text (3.7 MB on 5,000 words).
      repo.words(lang, { statesOnly: true }),
      repo.practiceLog(lang, 1),
    ]);
    tuneInBackground(lang);
    // Ignored words do not count.
    const eligible = new Set(infos.filter(keepsSchedule).map((w) => w.key));
    const live = items.filter((i) => eligible.has(i.key));
    const planned = await plannedItems(lang, live, now);
    const stats = practiceStats(live, now);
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
      newAvailable: infos.filter((w) => w.state === "learning" && !practised.has(w.key)).length,
      lastSession: log[0]?.at ?? null,
      degraded: deps.data.degraded(),
    };
    let drawn = false;
    const made = async (lesson: DueLesson, first = false): Promise<Exercise[]> => {
      if (!lesson.built) {
        watch.onPart?.({ ...part, counting: true });
        if (!drawn && !lesson.running) await watch.when?.();
        drawn = true;
        await inBackground(lesson, first, watch.signal);
        watch.signal?.throwIfAborted();
      }
      return lesson.built!.exercises;
    };

    const skills = limited(ask.skills);
    const inLesson = skills ? planned.filter((i) => skills.includes(i.skill)) : planned;
    const lesson = await dueLesson("today", ask, lang, planned, infos, now, true);
    const today = await made(lesson, true);
    const due = today.length;
    part = {
      ...part,
      due,
      dueBySkill: bySkill(today),
      more: due >= (ask.size ?? LESSON_WORDS) && inLesson.length > due,
      degraded: lesson.degraded || deps.data.degraded(),
    };
    if (skills) {
      const off = planned.filter((i) => !skills.includes(i.skill));
      const rest = {
        size: off.length,
        skills: ALL_SKILLS.filter((sk) => !skills.includes(sk)),
      };
      const others = await made(await dueLesson("off", rest, lang, off, infos, now, true));
      part = { ...part, dueSkillOff: others.length };
    }
    // With nothing left to do today, what has no exercise now is tried again tomorrow.
    const [morning] = practiceDayLimits(now);
    const next = tomorrowItems(live, due ? planned : [], now).map((i) => ({
      ...i,
      due: Math.min(i.due, morning),
    }));
    const then = await made(await dueLesson("tomorrow", ask, lang, next, infos, morning, true));
    return { ...part, due, tomorrow: then.length };
  }

  /**
   * Your words by stage (Understand, Build, Write, Use: `stageOf` over STEP_OF), how many reached
   * each stage in the last 7 days, and one word's stage. Read from the answers, as the lesson's
   * guard rail is (hardestRight); nothing is stored. Use shows with an AI, or once a word got there.
   */
  /** The stages worked out once and kept until the next answer (a word card asks often). */
  let ladderCache: { lang: string; at: number; built: Promise<Map<string, number[]>> } | null =
    null;
  async function practiceLadder(key?: string): Promise<PracticeLadder> {
    const lang = await deps.lang();
    if (!ladderCache || ladderCache.lang !== lang || clock() - ladderCache.at > 10 * 60_000)
      ladderCache = {
        lang,
        at: clock(),
        built: repo.practiceAnswers(lang).then((rows) => {
          // Per word: when it first reached stage 1, 2, …; its stage is the last one set.
          const firstAt = new Map<string, number[]>();
          for (const a of toEloAnswers(rows, KNOWN_KINDS)) {
            // A grammar topic answer moves the topic, not the word's stage.
            if (a.result < 0.5 || a.fromTopic) continue;
            const times = firstAt.get(a.key) ?? [];
            for (let i = 1; i <= stageOf(STEP_OF[a.kind]); i++) times[i] ??= a.at;
            firstAt.set(a.key, times);
          }
          return firstAt;
        }),
      };
    const firstAt = await ladderCache.built;
    const weekAgo = clock() - 7 * 24 * 60 * 60 * 1000;
    const stage = new Map([...firstAt].map(([k, t]) => [k, t.length - 1]));
    const stages = deps.aiUse?.ready() || [...stage.values()].some((s) => s >= 4) ? 4 : 3;
    const at = Array.from(
      { length: stages },
      (_, i) => [...stage.values()].filter((s) => s === i + 1).length,
    );
    const newThisWeek = Array.from(
      { length: stages },
      (_, i) => [...firstAt.values()].filter((t) => (t[i + 1] ?? 0) >= weekAgo).length,
    );
    return {
      stages,
      at,
      newThisWeek,
      ...(key !== undefined ? { stage: stage.get(key) ?? 0 } : {}),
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
    const texts = (await repo.listTexts()).filter((t) => t.analyzed).slice(0, MAX_TEXTS);
    // Batched reads: one call per ~150k words instead of one per text.
    return (await fetchTexts(repo, texts)).flatMap((t) =>
      t.tokens ? [{ tokens: t.tokens, content: t.content, version: textVersion(t) }] : [],
    );
  }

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
  ): Promise<Map<string, Occurrence>> {
    const out = new Map<string, Occurrence>();
    let since = performance.now();
    for (const text of texts) {
      sentencesFromTexts(text.tokens, text.content, model, keys, out);
      // Long texts take a while, and the screen is in use meanwhile: let it draw in between.
      if (performance.now() - since < 12) continue;
      await new Promise((resolve) => setTimeout(resolve, 0));
      since = performance.now();
    }
    return out;
  }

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
    limit?: ServerLimit,
    texts?: readonly AnalysedText[],
  ): Promise<{ words: WordData[] }> {
    const learner = model ?? (await deps.model());
    texts ??= await analysedTexts();
    const occ = await occurrences(new Set(entries.map((e) => e.key)), learner, texts);
    // A meaning key (`bank~bench`) practices its word: the word's forms, dictionary and sentences,
    // with the meaning's own English first (the card's gloss).
    const wordOf = (key: string) => occ.get(key)?.lemma ?? splitMeaningKey(key).lemma;
    limit?.start();
    const dict = await deps.dictionary(
      [...new Set(entries.map((e) => wordOf(e.key)))],
      limit?.signal,
    );
    // The word's other meanings with a card of their own take their sentences.
    const meanings = new Map<string, string[]>();
    for (const k of learner.keys()) {
      const { lemma, sense } = splitMeaningKey(k);
      if (sense) meanings.set(lemma, [...(meanings.get(lemma) ?? []), k]);
    }
    const siblings = (key: string, lemma: string) =>
      (meanings.get(lemma) ?? []).filter((k) => k !== key);

    const base = entries.map(({ key, info }) => {
      const o = occ.get(key);
      const lemma = wordOf(key);
      const dictEntries = dict[lemma];
      const pos = o?.pos ?? UPOS[dictEntries?.[0]?.pos ?? ""] ?? "X";
      const { glosses, article } = deps.composeGlosses(info, dictEntries, pos);
      return { key, info, lemma, pos, glosses, article, o };
    });

    const [serverForms, seen, serverSentences, aiSets] = await Promise.all([
      within(
        limit,
        () =>
          deps.data.forms(
            lang,
            base.filter((b) => FORM_POS.has(b.pos)).map((b) => ({ lemma: b.lemma, pos: b.pos })),
          ),
        {},
      ),
      seenForms(texts),
      within(
        limit,
        () =>
          deps.data.sentences(
            lang,
            base.filter((b) => (b.o?.sentences.length ?? 0) < 2).map((b) => b.lemma),
            { limit: 2, maxWords: 14 },
          ),
        {},
      ),
      repo.generatedSentences(lang),
    ]);
    const aiByKey = new Map<string, GeneratedSentenceSet>(
      aiSets.filter((x) => !x.topic && x.key).map((x) => [x.key, x]),
    );
    const formsOf = (lemma: string) =>
      withObserved(serverForms[lemma], seen.get(lemma.toLowerCase()));

    const words: WordData[] = base.map(({ key, info, lemma, pos, glosses, article, o }) => {
      const sentences: ExampleSentence[] = [];
      if (info?.sentence) {
        const forms = formsOf(lemma);
        const target = locateWord(info.sentence, lemma, { pos, ...(forms ? { forms } : {}) });
        if (target) {
          sentences.push({
            text: info.sentence,
            target,
            source: "anki",
            ...(info.sentenceTranslation ? { translation: info.sentenceTranslation } : {}),
          });
        }
      }
      // Anki, then the learner's texts, then earlier AI sentences, then Tatoeba (server).
      sentences.push(
        ...(o?.sentences ?? []),
        ...(aiByKey.get(key)?.sentences.flatMap(aiExample) ?? []),
        ...(serverSentences[lemma] ?? []),
      );
      const word: WordData = {
        key,
        lemma,
        pos,
        glosses,
        zipf: o?.zipf ?? 0,
        state: info?.state ?? "unknown",
        pKnown: info?.pKnown ?? 0,
        sentences: sentencesForMeaning(key, glosses[0], sentences, siblings(key, lemma)),
      };
      if (article && pos === "NOUN" && (article === "de" || article === "het"))
        word.article = article;
      const f = formsOf(lemma);
      if (f) word.forms = f;
      return word;
    });
    return { words };
  }

  /**
   * A lesson (algorithms.md 5.7): the words with the highest need × use, each at the exercise the
   * Elo model and the guard rail choose. Used unless the learner limited the skills in Options.
   */
  async function wordLesson(
    opts: PracticeOptions,
    lang: string,
    now: number,
    planned?: ItemState[],
    limit?: ServerLimit,
  ): Promise<Built> {
    const size = Math.max(1, opts.size ?? LESSON_WORDS);
    const rng = createRng(now);
    const [infos, items, model, rows, reviewed, stair, tuned] = await Promise.all([
      repo.words(lang),
      loadItems(lang),
      deps.model(),
      repo.practiceAnswers(lang),
      repo.cardReviewedKeys(lang, studyDayStart(now)).catch(() => []),
      repo.staircase(lang).catch(() => null),
      tuning.params(lang),
    ]);
    const today = new Set(reviewed);
    const answers = toEloAnswers(rows, KNOWN_KINDS);
    const focus = opts.keys ? new Set(opts.keys) : null;
    const eligible = new Set(infos.filter(keepsSchedule).map((w) => w.key));
    const live = items.filter((item) => eligible.has(item.key));
    const states = planned ?? (focus ? items : live);
    // A first pass with a neutral frequency picks the pool; word data (with the real frequency)
    // is only built for that pool, because it reads texts and asks the language server.
    const rough = lessonSignals(infos, answers, now, undefined, focus ?? undefined, today).filter(
      (s) => !focus || focus.has(s.key),
    );
    const due = new Map<string, number>();
    for (const item of states) {
      if (item.due <= now) due.set(item.key, Math.min(item.due, due.get(item.key) ?? Infinity));
    }
    const ranked = rough
      .map((s) => ({ s, v: due.has(s.key) ? Infinity : lessonScore(s, now) }))
      .filter((x) => x.v > 0)
      .sort(
        (a, b) =>
          b.v - a.v ||
          (due.get(a.s.key) ?? 0) - (due.get(b.s.key) ?? 0) ||
          (a.s.key < b.s.key ? -1 : 1),
      )
      .map((x) => x.s.key);
    if (ranked.length === 0) return NO_LESSON;
    const byKey = new Map(infos.map((w) => [w.key, w]));
    const texts = await analysedTexts();
    const speaking = (await deps.canListen?.().catch(() => false)) ?? false;
    const writing = deps.aiUse?.ready() ?? false;
    // A beginner gets no perfect or past-tense exercises (fewer than 800 words known). A word
    // counts once, by its strongest meaning.
    let knownCount = 0;
    for (const k of wordKnowledge(model).values()) if (k.state === "known") knownCount++;
    const beginner = knownCount < BEGINNER_KNOWN;
    const words: WordData[] = [];
    const make = async (keys: string[]) => {
      const more = await buildWordData(
        lang,
        keys.map((key) => ({ key, info: byKey.get(key)! })),
        model,
        limit,
        texts,
      );
      await readySentences(more.words);
      words.push(...more.words);
      const zipf = new Map(words.map((w) => [w.key, w.zipf]));
      const signals = lessonSignals(
        infos.filter((w) => zipf.has(w.key)),
        answers,
        now,
        (k) => zipf.get(k) ?? 0,
        focus ?? undefined,
        today,
        items,
        (skill) => tuned.get(skill),
      );
      const input = { words, signals, states, answers, now, speaking, writing, beginner };
      const exercises = buildLesson(
        {
          ...input,
          size,
          ...(opts.dueOnly ? { dueOnly: true } : {}),
          ...(stair ? { coverage: stair.targetCoverage } : {}),
          ...(focus ? { only: focus } : {}),
        },
        rng,
      );
      return { exercises, input };
    };
    const dueWords = planned ? ranked.filter((key) => due.has(key)).length : 0;
    const { exercises, input } = await inSteps(
      ranked,
      dueWords,
      Math.max(30, size * 4),
      make,
      (made) => made.exercises.length >= size,
    );
    return {
      exercises: await padWordChoices(exercises, words, lang, limit),
      words,
      input,
    };

    /** Marks on the sentences, and their English. */
    async function readySentences(fresh: WordData[]): Promise<void> {
      // Which sentence each word shows: fresh after an unaided success, familiar after a miss.
      markVariety(deps.storage, lang, fresh);
      await addTranslations(fresh, limit);
      // How many other words of each sentence you don't know yet (the sentence guard rail, 5.7.4).
      const known = (form: string) => (model.get(form)?.pKnown ?? 0) >= KNOWN_RECALL;
      // A grammar topic answer is not word practice.
      const practisedKeys = new Set(answers.filter((a) => !a.fromTopic).map((a) => a.key));
      for (const w of fresh) {
        // Sentence objects can be reused between lessons: set both marks fresh each time.
        for (const x of w.sentences) {
          x.unknown = unknownOthers(x.text, x.target, known);
          delete x.first;
        }
        // The first time, the sentence from your own reading comes first (5.7.4).
        if (!practisedKeys.has(w.key)) {
          const mine = w.sentences.find((x) => x.source === "text");
          if (mine) mine.first = true;
        }
      }
    }
  }

  /**
   * Makes a lesson from the first `take` words, and goes on to the next ones while it is not
   * full and due words are left. Each step takes twice as many, so a long list asks the
   * server only a few times.
   */
  async function inSteps<W, T>(
    words: readonly W[],
    due: number,
    take: number,
    make: (next: W[]) => Promise<T>,
    full: (made: T) => boolean,
  ): Promise<T> {
    let end = take;
    let made = await make(words.slice(0, end));
    while (end < due && !full(made)) {
      const from = end;
      take *= 2;
      end += take;
      made = await make(words.slice(from, end));
    }
    return made;
  }

  /**
   * The English for sentences that have none (mostly ones from your texts), from the offline
   * translator. A sentence still without English is not used for building (algorithms.md 5.7.4).
   */
  async function addTranslations(words: WordData[], limit?: ServerLimit): Promise<void> {
    const { translate } = deps;
    if (!translate) return;
    const missing = [
      ...new Set(
        words.flatMap((w) => w.sentences.filter((x) => !x.translation).map((x) => x.text)),
      ),
    ].slice(0, MAX_TRANSLATE);
    if (missing.length === 0) return;
    const none = new Map<string, string>();
    const got = await within(limit, () => translate(missing).catch(() => none), none);
    for (const w of words)
      for (const x of w.sentences) {
        const t = !x.translation ? got.get(x.text) : undefined;
        if (t) x.translation = t;
      }
  }

  /** The lessons to start from: this text's words, the week's mistakes, a weak grammar point. */
  async function lessonSources(lastText: string | null): Promise<LessonSources> {
    const lang = await deps.lang();
    const now = clock();
    const week = now - 7 * DAY_MS;
    const [rows, texts, infos, items] = await Promise.all([
      repo.practiceAnswers(lang),
      lastText ? repo.listTexts() : Promise.resolve([]),
      repo.words(lang),
      loadItems(lang),
    ]);
    const ignored = new Set(infos.filter((w) => w.state === "ignored").map((w) => w.key));
    let page: LessonSources["page"] = null;
    const text = texts.find((t) => t.id === lastText);
    if (text) {
      const keys = (await repo.lookedUpKeys(lang, text.id)).filter((k) => !ignored.has(k));
      if (keys.length) page = { textId: text.id, title: text.title, keys: keys.slice(-PAGE_WORDS) };
    }
    // Grammar topic answers count for the topic only: no mistakes pile, no weak point.
    const answers = toEloAnswers(rows, KNOWN_KINDS).filter((a) => !a.fromTopic);
    // Words whose newest answer this week was wrong.
    const newest = new Map<string, number>();
    for (const a of answers) if (a.at >= week) newest.set(a.key, a.result);
    const mistakes = [...newest].filter(([k, r]) => r < 0.5 && !ignored.has(k)).map(([k]) => k);
    const [point, misses] = [...missesByPoint(answers, week)].sort((a, b) => b[1] - a[1])[0] ?? [];
    const weak =
      point && misses !== undefined && misses >= 2
        ? { topic: TOPIC_OF_POINT[point], misses }
        : null;
    const eligible = new Set(infos.filter(keepsSchedule).map((w) => w.key));
    const live = items.filter((i) => eligible.has(i.key));
    const tomorrow = [
      ...new Set(tomorrowItems(live, await plannedItems(lang, live, now), now).map((i) => i.key)),
    ];
    return { page, mistakes, weak, tomorrow };
  }

  /** A missed word's second go, from the lesson that is running. */
  async function comeBack(missed: Exercise): Promise<Exercise | null> {
    // A topic exercise is not a lesson word, even when the lesson has the same key.
    if (!lastLesson || missed.fromTopic) return null;
    const miss = { key: missed.key, kind: missed.kind, result: 0, at: clock() };
    const ex = engineComeBack(
      missed,
      { ...lastLesson, answers: [...lastLesson.answers, miss] },
      createRng(clock()),
    );
    return ex ? { ...ex, id: `${ex.id}-again` } : null;
  }

  async function anotherExample(shown: Exercise): Promise<Exercise | null> {
    if (!lastLesson || shown.fromTopic) return null;
    const ex = engineAnotherExample(shown, lastLesson, createRng(clock()));
    return ex ? { ...ex, id: `${ex.id}-more` } : null;
  }

  async function startPractice(opts: PracticeOptions = {}): Promise<Exercise[]> {
    const lang = await deps.lang();
    const now = clock();
    let built: Built;
    if (opts.dueOnly) {
      const [items, infos] = await Promise.all([
        loadItems(lang),
        repo.words(lang, { statesOnly: true }),
      ]);
      const eligible = new Set(infos.filter(keepsSchedule).map((w) => w.key));
      const live = items.filter((i) => eligible.has(i.key));
      const planned = await plannedItems(lang, live, now);
      const ask = {
        ...(opts.size !== undefined ? { size: opts.size } : {}),
        ...(opts.skills ? { skills: opts.skills } : {}),
      };
      built = opts.keys
        ? await buildLessonFor(opts, lang, now, planned)
        : await (await dueLesson("today", ask, lang, planned, infos, now)).run();
    } else built = await buildLessonFor(opts, lang, now);
    if (built.input) lastLesson = built.input;
    if (opts.aiSentences && built.words.length) {
      const size = Math.max(1, opts.size ?? (built.input ? LESSON_WORDS : DEFAULT_SIZE));
      const report = await fillWithAI(lang, built.words, size);
      opts.onAISentences?.(report);
    }
    return built.exercises;
  }

  /** A lesson at `now`; of `planned` only, when these due items are given. */
  function buildLessonFor(
    opts: PracticeOptions,
    lang: string,
    now: number,
    planned?: ItemState[],
    limit?: ServerLimit,
  ): Promise<Built> {
    const skills = limited(opts.skills);
    return skills
      ? skillLesson(opts, skills, lang, now, planned, limit)
      : wordLesson(opts, lang, now, planned, limit);
  }

  /** A lesson with fewer skills (algorithms.md 5.8). */
  async function skillLesson(
    opts: PracticeOptions,
    skills: Skill[],
    lang: string,
    now: number,
    planned?: ItemState[],
    limit?: ServerLimit,
  ): Promise<Built> {
    const size = Math.max(1, opts.size ?? DEFAULT_SIZE);
    const rng = createRng(now);
    const [infos, items, model] = await Promise.all([
      repo.words(lang),
      loadItems(lang),
      deps.model(),
    ]);
    const sessionStates = planned ?? items;
    if (planned && !planned.some((i) => skills.includes(i.skill))) return NO_LESSON;
    // "Practise these words": only the given words, due or not (scheduling is unchanged: the
    // copies below are only marked due so the session builder offers them).
    const focus = opts.keys ? new Set(opts.keys) : null;
    const cap = Math.min(120, Math.max(60, size * 3));
    const chosen = focus
      ? infos.filter((w) => focus.has(w.key) && w.state !== "ignored")
      : chooseWords(infos, sessionStates, skills, planned ? infos.length : cap, now, rng);
    if (chosen.length === 0) return NO_LESSON;
    const sessionItems =
      focus && !opts.dueOnly
        ? items
            .filter((it) => focus.has(it.key))
            .map((it) => ({ ...it, due: Math.min(it.due, now) }))
        : sessionStates;

    // New items: normally at most 40% of a session, but when few reviews are due (e.g. the first
    // sessions) let new items fill the rest, so the session has the length the learner chose.
    const due = sessionItems.filter((it) => it.due <= now);
    const newItems = focus ? size : Math.max(Math.ceil(size * 0.4), size - due.length);
    const texts = await analysedTexts();
    const words: WordData[] = [];
    const make = async (next: WordInfo[]) => {
      const entries = next.map((info) => ({ key: info.key, info }));
      const more = await buildWordData(lang, entries, model, limit, texts);
      // Which sentence each word shows: fresh after an unaided success, familiar after a miss.
      markVariety(deps.storage, lang, more.words);
      words.push(...more.words);
      return buildSession(
        words,
        sessionItems,
        {
          size,
          newItems,
          now,
          dueOnly: opts.dueOnly ?? false,
          allowUpcoming: !!focus,
          skills,
        },
        rng,
      );
    };
    const dueKeys = new Set(due.filter((i) => skills.includes(i.skill)).map((i) => i.key));
    const dueWords = planned ? chosen.filter((w) => dueKeys.has(w.key)).length : 0;
    const exercises = await inSteps(
      chosen,
      dueWords,
      focus ? chosen.length : cap,
      make,
      (made) => made.length >= size,
    );
    return { exercises: await padWordChoices(exercises, words, lang, limit), words };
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
    limit?: ServerLimit,
  ): Promise<Exercise[]> {
    const thin = exercises.filter((e) => e.kind === "word-choice" && (e.choices?.length ?? 0) < 4);
    if (thin.length === 0) return exercises;
    const byKey = new Map(words.map((w) => [w.key, w]));
    const items = thin.flatMap((e) => {
      const w = byKey.get(e.key);
      return w ? [{ lemma: w.lemma, pos: w.pos }] : [];
    });
    const similar = await within(limit, () => deps.data.similar(lang, items, 4), {});
    const candidates = [...new Set(Object.values(similar).flat())];
    if (candidates.length === 0) return exercises;
    const dict = await deps.dictionary(candidates, limit?.signal);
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

  /**
   * A session for one grammar topic: the topic's exercise kinds, built only from sentences in
   * which the topic was detected (the learner's texts first, then Tatoeba).
   */
  /** Empty because the server's examples could not be reached: a ServerUnreachableError. */
  async function startTopicPractice(opts: TopicPracticeOptions): Promise<Exercise[]> {
    const { session, unreachable } = await topicSession(opts, false);
    if (session.length === 0 && unreachable) throw new ServerUnreachableError();
    return session;
  }

  /**
   * The topic session, and whether it asks the AI provider for sentences. With `check` the
   * provider is never asked: `aiFill` says the session would ask it.
   */
  async function topicSession(
    opts: TopicPracticeOptions,
    check: boolean,
  ): Promise<{ session: Exercise[]; aiFill: boolean; wouldAsk?: boolean; unreachable?: true }> {
    if (!deps.topicMaterial || opts.detects.length === 0) return { session: [], aiFill: false };
    const lang = await deps.lang();
    // The check needs 5 items: 10 server examples decide it (a session builds as much from 40).
    const material = await deps.topicMaterial(opts.detects, check ? READY_EXAMPLES : undefined);
    const { asks: aiFill, wouldAsk } = await addTopicAI(lang, opts, material, check);
    const needWords = opts.kinds.some((k) => !SENTENCE_KINDS.has(k));
    const byKey = new Map<
      string,
      { lemma: string; pos: string; zipf: number; sentences: ExampleSentence[] }
    >();
    if (needWords) {
      for (const w of material.words) {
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
    const words: WordData[] = entries.map(([key, w]) => {
      const info = infoByKey.get(key) ?? null;
      const { glosses, article } = deps.composeGlosses(info, dict[w.lemma], w.pos);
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
      const f = withObserved(forms[w.lemma], seen.get(w.lemma.toLowerCase()));
      if (f) word.forms = f;
      return word;
    });
    const model = await deps.model();
    const session = buildTopicSession(
      {
        topicId: opts.topicId,
        kinds: opts.kinds,
        sentences: material.sentences,
        words,
        size: opts.size ?? 10,
        known: (form) => (model.get(form)?.pKnown ?? 0) >= KNOWN_RECALL,
      },
      createRng(clock()),
    );
    return {
      session: session.length < MIN_TOPIC_ITEMS ? [] : session,
      aiFill,
      wouldAsk,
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

  async function answerExercise(
    exercise: Exercise,
    attempt: AttemptInput,
    left?: AbortSignal,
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
    const now = clock();
    // A grammar topic answer counts for the topic only: no schedule, no card, no sentence memory.
    if (exercise.fromTopic) {
      await repo.append({
        type: "ExerciseAnswered",
        lang,
        key: exercise.key,
        skill: exercise.skill,
        kind: exercise.kind,
        grade,
        correct: checked.correct,
        ms: Math.max(0, Math.round(attempt.ms)),
        at: now,
        ...(exercise.topic ? { topic: exercise.topic } : {}),
        fromTopic: true,
      });
      ladderCache = null;
      return {
        grade,
        correct: checked.correct,
        ...(checked.note ? { note: checked.note } : {}),
      };
    }
    if (!itemCache.has(lang)) await loadItems(lang);
    const prev = itemCache.get(lang)!.get(itemId(exercise.key, exercise.skill));
    const params = (await tuning.params(lang)).get(exercise.skill);
    const next = review(prev, exercise.key, exercise.skill, grade, now, params);
    // "Use it": your other words in the sentence count a little (those you are learning or
    // know); the asked word is the answer itself.
    let extra: { point?: GrammarPoint; used?: string[]; misused?: string[] } = {};
    if (used) {
      const model = await deps.model();
      const mine = (k: string) => {
        const st = model.get(k)?.state;
        return k !== exercise.key && (st === "learning" || st === "known");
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
    rememberSentence(
      deps.storage,
      lang,
      exercise.key,
      exercise.prompt.sentence ?? "",
      checked.correct,
      grade,
    );
    await repo.append({
      type: "ExerciseAnswered",
      lang,
      key: exercise.key,
      skill: exercise.skill,
      kind: exercise.kind,
      grade,
      correct: checked.correct,
      ms: Math.max(0, Math.round(attempt.ms)),
      at: now,
      state: next,
      ...extra,
    });
    itemCache.get(lang)!.set(itemId(exercise.key, exercise.skill), next);
    ladderCache = null;
    // The app's own cards: building and typing also answer the word's due card; the choice
    // exercises don't, because picking the meaning is the card's own job (algorithms.md 5.7.5).
    if (STEP_OF[exercise.kind] >= 3)
      await deps
        .evidence?.()
        .exercise(exercise.key, grade, attempt.ms)
        .catch((e: unknown) => console.warn("Could not update the card:", e));
    return {
      grade,
      correct: checked.correct,
      ...(checked.note ? { note: checked.note } : {}),
      ...(used?.better ? { better: used.better } : {}),
      next,
    };
  }

  return {
    practiceOverview,
    practiceLadder,
    startPractice,
    startTopicPractice,
    topicPracticeReady,
    answerExercise,
    comeBack,
    anotherExample,
    lessonSources,
    buildWordData,
    /** Forget the cached practice items and parameters (another device answered or tuned). */
    invalidate: () => {
      itemCache.clear();
      dueLessons.clear();
      tuning.invalidate();
    },
  };
}
