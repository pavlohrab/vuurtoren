/**
 * The services behind Today over a database in memory, for tests: practice, the cards and the
 * day's plan with a fake dictionary and a fixed count of grammar sentences.
 */
import {
  VUURTOREN_NOTETYPE,
  type StarterWord,
  addStarterWords,
  starterLevelOfRank,
} from "@app/anki";
import {
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  DEFAULT_PLANNER,
  type DayPlan,
  type Exercise,
  type ItemRef,
  type ItemState,
  type LanguageProfile,
  type NativeCard,
  type Skill,
  UNGRADED,
  defaultProfile,
  nextStudyDayStart,
  openLessons,
  parseRef,
  planText,
  profileMode,
  studyDayStart,
} from "@app/core";
import {
  type AppEvent,
  type SqlDriver,
  type VuurtorenRepository,
  contentHash,
  createRepository,
} from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { grammarTopic } from "@app/content";
import type { NlpClient, PracticeData } from "@app/nlp-client";
import { vi } from "vitest";
import { type LiveDictionary, composeGlosses, createLiveDictionary } from "./liveDictionary.js";
import { createAsked } from "./asked.js";
import { createLearnerCache } from "./liveLearner.js";
import { type LiveNativeDeps, createLiveNative } from "./liveNative.js";
import { type LivePracticeDeps, createLivePractice } from "./livePractice.js";
import { DEFAULT_SETTINGS } from "./liveSettings.js";
import type { LiveTexts } from "./liveTexts.js";
import { type LiveTodayDeps, createLiveToday } from "./liveToday.js";
import { createLiveRoute } from "./liveRoute.js";
import { createLiveWords } from "./liveWords.js";
import { mergeGroup, mergedEvents } from "./mergeWords.js";
import { createTodayCards } from "./todayCards.js";
import { createTodayServices } from "./todayServices.js";
import { type WordCardsDeps, createWordCards } from "./wordCards.js";
import { watchWrites } from "./studyWrites.js";
import type { TodayOptions } from "./todayTypes.js";
import type { AppServices, Settings, TodayLesson } from "./types.js";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** The start of a study day, a Thursday in summer, local time. */
export const DAY0 = studyDayStart(new Date(2026, 5, 18, 12).getTime());
export const AT_9 = DAY0 + 5 * HOUR;

/** Storage in memory; `seed` holds what is there already. */
export function memoryStorage(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** Starter words `from` to `to` by rank: "w1", "w2" and so on, with names for some ranks. */
export const starterList = (
  from: number,
  to: number,
  names: Record<number, string> = {},
): StarterWord[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    rank: from + i,
    word: names[from + i] ?? `w${from + i}`,
    pos: "noun",
    gloss: `english ${from + i}`,
  }));

/** An answer to a word exercise, with the schedule it leaves. */
export const answered = (
  key: string,
  at: number,
  o: { skill?: Skill; due?: number; correct?: boolean; kind?: string; ms?: number } = {},
): AppEvent => {
  const skill = o.skill ?? "recall";
  return {
    type: "ExerciseAnswered",
    lang: "nl",
    key,
    skill,
    kind: (o.kind ?? "cloze-typed") as never,
    grade: o.correct === false ? "again" : "good",
    correct: o.correct ?? true,
    ms: o.ms ?? 3000,
    at,
    state: {
      key,
      skill,
      due: o.due ?? at + DAY,
      stability: 3,
      difficulty: 5,
      state: 2,
      reps: 1,
      lapses: 0,
      scheduledDays: 3,
      learningSteps: 0,
      lastReview: at,
    } as ItemState,
  };
};
/** An answer in a grammar lesson, with the plan refs it does. */
export const topicAnswered = (topic: string, at: number, planRefs?: ItemRef[]): AppEvent => ({
  type: "ExerciseAnswered",
  lang: "nl",
  key: "k",
  skill: "recognition",
  kind: "scramble",
  grade: "good",
  correct: true,
  ms: 3000,
  at,
  topic,
  fromTopic: true,
  ...(planRefs ? { planRefs } : {}),
});

const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
/** Practice items of words without a card, last answered 2 days before they came due. */
export const dueItems = (n: number, due: number, keys = names("item", n)): AppEvent[] =>
  keys.map((key, i) => answered(key, due - 2 * DAY + i, { due: due + i }));

/** The schedule `cards` gives a card that is due at `due`. */
export const scheduleDue = (
  due: number,
  lastReview = due - 10 * DAY,
  stability = 10,
): CardSchedule => ({
  due,
  stability,
  difficulty: 5,
  scheduledDays: 10,
  learningSteps: 0,
  reps: 3,
  lapses: 0,
  state: 2,
  lastReview,
});

/** An answer on a flashcard. */
export const reviewed = (cardId: number, at: number, rating: 1 | 2 | 3 | 4 = 3): AppEvent => ({
  type: "CardReviewed",
  lang: "nl",
  cardId,
  rating,
  at,
  durationMs: 1000,
  schedule: scheduleDue(at + 4 * DAY, at, 4),
});

/** Words with a card. No `due`: never answered. */
export function cards(
  words: readonly {
    key: string | null;
    id: number;
    due?: number;
    lastReview?: number;
    stability?: number;
    position?: number;
    deck?: string;
    suspended?: boolean;
    noteId?: number;
  }[],
  o: { origin?: "vuurtoren" | "apkg"; newPerDay?: number } = {},
): AppEvent {
  return {
    type: "NativeNotesAdded",
    lang: "nl",
    origin: o.origin ?? "vuurtoren",
    notetypes: [VUURTOREN_NOTETYPE],
    notes: words.map((w) => ({
      id: w.noteId ?? w.id * 1000,
      notetypeId: VUURTOREN_NOTETYPE.id,
      fields: [w.key ?? "x", `english ${w.key}`, "", "", ""],
      tags: [],
      ...(w.key ? { key: w.key, gloss: `english ${w.key}` } : {}),
    })),
    cards: words.map((w): NativeCard => ({
      id: w.id,
      noteId: w.noteId ?? w.id * 1000,
      ord: w.noteId ? 1 : 0,
      deck: w.deck ?? "Vuurtoren::Reading",
      position: w.position ?? w.id,
      ...(w.suspended ? { suspended: true } : {}),
      ...(w.due === undefined ? {} : { schedule: scheduleDue(w.due, w.lastReview, w.stability) }),
    })),
  };
}
/** Review cards due from the day before DAY0 on, one a minute; ids from 100. */
export const dueCards = (n: number, from = 100, due = DAY0 - DAY): AppEvent =>
  cards(names("card", n).map((key, i) => ({ key, id: from + i, due: due + i * MIN })));
/** Due cards of words that no one gave English, with `sentence` on them when there is one. */
export function withoutEnglish(keys: readonly string[], from: number, sentence = ""): AppEvent {
  const added = cards(keys.map((key, i) => ({ key, id: from + i, due: DAY0 - DAY })));
  if (added.type !== "NativeNotesAdded") return added;
  const notes = added.notes.map((n) => {
    const note = {
      ...n,
      fields: [n.fields[0]!, "", sentence, "", ""],
      ...(sentence ? { sentence } : {}),
    };
    delete note.gloss;
    return note;
  });
  return { ...added, notes };
}
/** Words saved while reading, the last one newest. */
export const saved = (keys: readonly string[], from = 5000): AppEvent =>
  cards(keys.map((key, i) => ({ key, id: from + i, position: -(DAY0 - DAY + i) })));

/** One answer the day before, so that DAY0 is no first day and no day back. */
export const usedApp = (at = DAY0 - DAY): AppEvent[] => [
  answered("ooit", at, { due: at + 90 * DAY }),
];

export const stateSet = (key: string, state: "learning" | "known" | "ignored"): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state,
});

/** An analyzed text of these sentences; each word is its own lemma, `pos` for those it names. */
export function storyText(id: string, text: string, pos: Record<string, string> = {}): AppEvent[] {
  const starts = [...text.matchAll(/[^.]+\.?\s*/g)].map((m) => m.index);
  const tokens = [...text.matchAll(/\p{L}+/gu)].map((m, i) => {
    const lemma = m[0].toLowerCase();
    return {
      i,
      text: m[0],
      lemma,
      alt_lemmas: [],
      pos: pos[lemma] ?? "X",
      morph: "",
      dep: "",
      head: i,
      sent: starts.filter((s) => s <= m.index).length,
      start: m.index,
      end: m.index + m[0].length,
      is_word: true,
      particle_of: null,
      zipf: 4,
    };
  });
  return [
    {
      type: "TextImported",
      textId: id,
      title: id,
      lang: "nl",
      content: text,
      source: { kind: "paste" },
    },
    { type: "TextAnalyzed", textId: id, contentHash: contentHash(text), tokens },
  ] as unknown as AppEvent[];
}

/** Four words tapped in the text "t1". */
export const FOUR = ["gracht", "brug", "fiets", "haven"];
export const tappedFour = (at = AT_9 - HOUR): AppEvent[] => [
  ...usedApp(),
  ...storyText("t1", "Hier is een gracht. Daar is een brug. Een fiets. De haven."),
  ...FOUR.map((key) => ({ type: "WordLookedUp", lang: "nl", key, textId: "t1", at }) as AppEvent),
];

/** Practice data of a server that is away. */
export function neverAsked(): PracticeData {
  const asked = () => Promise.reject(new Error("asked"));
  return {
    degraded: () => true,
    forms: asked,
    similar: asked,
    sentences: asked,
  } as unknown as PracticeData;
}

/** No dictionary entry and no sentence for these words, and no Dutch voice. */
export function bare(keys: readonly string[]): Partial<LivePracticeDeps> {
  const dictionary: LivePracticeDeps["dictionary"] = async (lemmas) =>
    Object.fromEntries(
      lemmas
        .filter((l) => !keys.includes(l))
        .map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: null }]]),
    );
  return {
    dictionary,
    dictionaryHere: async (lemmas) => ({ found: await dictionary(lemmas), pack: true }),
    data: {
      degraded: () => false,
      forms: async () => ({}),
      similar: async () => ({}),
      sentences: async () => ({}),
    } as unknown as PracticeData,
    canHear: async () => false,
  };
}

export interface Kit {
  /** Default: AT_9. */
  now?: number;
  deviceId?: string;
  profile?: Partial<LanguageProfile>;
  /** The learner's list of starter words, added as cards. Default: 1 to 500. */
  starter?: StarterWord[];
  events?: AppEvent[];
  settings?: Partial<Settings>;
  /** Fresh sentences per topic. */
  topicCounts?: Record<string, number>;
  storage?: ReturnType<typeof memoryStorage>;
  driver?: (d: SqlDriver) => SqlDriver;
  deps?: Partial<LiveTodayDeps>;
  practice?: Partial<LivePracticeDeps>;
  /** The server's dictionary, on a device without a pack: the app's own code asks and keeps it. */
  gloss?: LivePracticeDeps["dictionary"];
  /** What Review reads the list with. Default: `reviewPlan` of these services. */
  reviewPlan?: LiveNativeDeps["plan"];
  wordCards?: Partial<WordCardsDeps>;
  /** Keeps the answers on Review in `storage` until they are saved. */
  asked?: boolean;
  /** The limit for Review's wait on the server. Default: that of the practice services. */
  serverLimit?: LiveNativeDeps["serverLimit"];
  /** The lesson that Practice makes for its count. Default: that of these services. */
  counting?: () => Promise<void>;
  /** Sentences per grammar topic, one scramble each; without it no topic has any. */
  topicSentences?: Record<string, number>;
  /** The language server is away: no topic has a sentence. */
  offline?: boolean;
  /** What the server says at the count of topics after the first look of a day. */
  serverCounts?: Record<string, number>;
}

const open: VuurtorenRepository[] = [];
export async function closeAll(): Promise<void> {
  for (const r of open.splice(0)) await r.close();
}

export async function todaySetup(o: Kit = {}) {
  const start = o.now ?? AT_9;
  let t = DAY0 - 30 * DAY;
  const clock = { now: () => t, set: (to: number) => void (t = to) };
  const base = await createNodeDriver();
  const repo = watchWrites(
    await createRepository(o.driver ? o.driver(base) : base, {
      deviceId: o.deviceId ?? "d",
      now: () => t,
    }),
  );
  open.push(repo);
  let profile: LanguageProfile = { ...defaultProfile("nl", [], "native"), ...o.profile };
  let settings: Settings = { ...DEFAULT_SETTINGS, ...o.settings };
  await repo.append({ type: "LanguageProfileSet", profile });
  const starter = o.starter ?? starterList(1, 500);
  if (starter.length)
    await addStarterWords((e) => repo.append(e), {
      lang: "nl",
      words: starter,
      levels: [...new Set(starter.map((w) => starterLevelOfRank(w.rank)))],
      held: new Map(),
    });
  // An event with a time of its own (`tapped`, `jumpedAndFinished`) is appended at that time.
  const timed = (e: AppEvent) =>
    ["WordLookedUp", "ReadingPlace", "ReadingProgress"].includes(e.type)
      ? (e as { at?: number }).at
      : undefined;
  if (o.events) {
    await repo.appendAll(o.events.filter((e) => timed(e) === undefined));
    for (const e of o.events) {
      const at = timed(e);
      if (at === undefined) continue;
      t = at;
      await repo.append(e);
    }
  }
  t = start;
  const counts = { ...o.topicCounts };
  const sentences = { ...o.topicSentences };
  const server = { offline: o.offline ?? false };
  const storage = o.storage ?? memoryStorage();
  const pack: LivePracticeDeps["dictionary"] = async (lemmas) =>
    Object.fromEntries(
      lemmas.map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: null }]]),
    );
  const { gloss } = o;
  const dictionary = createLiveDictionary({
    repo,
    lang: async () => "nl",
    nlp: async () =>
      ({ gloss: async (_l: string, w: string[]) => (gloss ?? pack)(w) }) as unknown as NlpClient,
    alone: async () => true,
  });
  const practice = createLivePractice({
    repo,
    storage,
    now: clock.now,
    lang: async () => "nl",
    model: () => repo.learnerModel("nl"),
    dictionary: pack,
    // A test with a dictionary of its own says what of it is on the device.
    ...(o.practice?.dictionary
      ? {}
      : { dictionaryHere: async (lemmas) => ({ found: await pack(lemmas), pack: true }) }),
    composeGlosses,
    data: {
      degraded: () => false,
      forms: async () => ({}),
      similar: async () => ({}),
      sentences: async (_l: string, lemmas: string[]) =>
        Object.fromEntries(
          lemmas.map((l) => [
            l,
            [
              {
                text: `Wij zien ${l} niet.`,
                translation: `We do not see ${l}.`,
                target: [9, 9 + l.length],
                source: "tatoeba",
              },
            ],
          ]),
        ),
    } as unknown as PracticeData,
    evidence: () => native.evidence,
    nativeMode: async () => profileMode(profile) === "native",
    topicMaterial: async (detects) => {
      if (server.offline) return { words: [], sentences: [], unreachable: true };
      const topic = Object.keys(sentences).find(
        (id) => grammarTopic(id)?.detects[0] === detects[0],
      );
      return {
        words: [],
        sentences: Array.from({ length: topic ? sentences[topic]! : 0 }, (_, i) => ({
          text: `Wij zien ${topic} nummer ${i} niet.`,
          translation: `no ${i}`,
          marks: [[0, 3]] as [number, number][],
          source: "tatoeba" as const,
          key: "wij",
        })),
      };
    },
    ...(gloss
      ? {
          dictionary: dictionary.dictionaryFor,
          searchDictionary: (lemmas) => dictionary.dictionaryOnDevice(lemmas, { orServer: true }),
          dictionaryHere: dictionary.dictionaryHere,
        }
      : {}),
    dayCounted: () => today.dayCounted(),
    dayListed: (o) => today.dayListed(o),
    ...o.practice,
  });
  const saveProfile = async (p: LanguageProfile) => {
    profile = p;
    await repo.append({ type: "LanguageProfileSet", profile: p });
  };
  /** Exercises built for grammar topics; the first look makes none. */
  let built = 0;
  const todayDeps: LiveTodayDeps = {
    repo,
    storage,
    now: clock.now,
    lang: async () => "nl",
    settings: async () => settings,
    profile: async () => profile,
    practice: {
      lessonFromRefs: (refs, plan, opts) => {
        built++;
        return practice.lessonFromRefs(refs, plan, opts);
      },
      sentenceLesson: practice.sentenceLesson,
      freshCount: async (id) => counts[id] ?? 0,
      grammarAhead: practice.grammarAhead,
      grammarShown: practice.grammarShown,
      topicCounted: practice.topicCounted,
      askableKeys: practice.askableKeys,
      wordNames: practice.wordNames,
      askableRefs: practice.askableRefs,
      englishAsked: practice.englishAsked,
      englishOpen: practice.englishOpen,
      serverLimit: practice.serverLimit,
      counting: o.counting ?? practice.counting,
      ...(o.serverCounts
        ? {
            // As on a device: a topic is counted once it has a number.
            topicCounted: (id) => id in counts,
            countTopics: async () => {
              await new Promise((done) => setTimeout(done, 5));
              if (server.offline) return false;
              Object.assign(counts, o.serverCounts);
              return true;
            },
          }
        : {}),
    },
    wordCards: { make: (...a) => wordCards.make(...a), ensure: (keys) => wordCards.ensure(keys) },
    starterWords: async () => starter,
    ...o.deps,
  };
  const today = createLiveToday(todayDeps);
  const wordCards = createWordCards({
    repo,
    now: clock.now,
    lang: async () => "nl",
    profile: async () => profile,
    starterWords: async () => starter,
    dictionaryHere:
      o.practice?.dictionaryHere ??
      (gloss
        ? dictionary.dictionaryHere
        : async (lemmas) => ({ found: await pack(lemmas), pack: true })),
    ...(o.practice?.searchDictionary ? { searchDictionary: o.practice.searchDictionary } : {}),
    ...(gloss
      ? { searchDictionary: (l: string[]) => dictionary.dictionaryOnDevice(l, { orServer: true }) }
      : {}),
    ...o.wordCards,
  });
  const native = createLiveNative({
    repo,
    wordCards,
    ...(o.asked ? { asked: createAsked(storage, repo.deviceId) } : {}),
    notAsked: { on: today.notAskedOn, note: today.noteNotAsked },
    serverLimit: o.serverLimit ?? practice.serverLimit,
    storage,
    now: clock.now,
    lang: async () => "nl",
    profile: async () => profile,
    saveProfile,
    plan: o.reviewPlan ?? today.reviewPlan,
    anki: () => Promise.reject(new Error("no Anki")),
    nlp: () => Promise.reject(new Error("no server")),
    reviewWeek: async () => settings.reviewWeek,
    changed: () => undefined,
    optimizer: () => Promise.reject(new Error("no optimizer")),
    sqlite: () => {
      throw new Error("no files");
    },
  });
  const learner = createLearnerCache(repo, async () => "nl");
  /** What a sync that brought something drops (`dropCaches` in live.ts). */
  const dropCaches = () => {
    learner.invalidate();
    dictionary.clearGlosses();
    native.invalidate();
    practice.invalidate();
    today.invalidate();
  };
  const { inspectWord, markKnown, undoKnown } = createLiveWords({
    repo,
    lang: async () => "nl",
    learner,
    dictionary: { dictionaryFor: async () => ({}) } as unknown as LiveDictionary,
    texts: { view: async () => null } as unknown as LiveTexts,
    profile: async () => profile,
    starterWords: async () => starter,
    todayWords: async () => [],
    anki: () => Promise.reject(new Error("no Anki")),
    ankiSnapshot: () => Promise.reject(new Error("no Anki")),
    nlp: () => Promise.reject(new Error("no server")),
    synced: () => undefined,
  }).services;
  /** `services` below, for the files that ask for all of them. */
  const all: { services?: AppServices } = {};
  const services = {
    ...practice,
    ...native.services,
    ...createTodayServices({
      ...todayDeps,
      storage,
      list: today,
      services: () => all.services!,
      coverageOf: async () => 0,
    }),
    ...createTodayCards({
      ...todayDeps,
      storage,
      list: today,
      services: () => all.services!,
      coverageOf: async () => 0,
      wordCards,
    }),
    ...createLiveRoute({ ...todayDeps, services: () => all.services! }),
    inspectWord,
    markKnown,
    undoKnown,
    getReading: async (textId: string) => {
      const text = await repo.getText(textId);
      if (!text) return null;
      const tokens = text.tokens ?? [];
      return {
        text,
        tokens,
        plans: planText(tokens, await repo.learnerModel("nl"), DEFAULT_PLANNER),
      };
    },
    today: today.today,
    startToday: today.startToday,
    todayCounted: today.todayCounted,
    newsShelf: async () => [],
    saveSettings: async (p: Partial<Settings>) => void (settings = { ...settings, ...p }),
  };
  all.services = services as unknown as AppServices;
  return {
    repo,
    services,
    practice,
    today,
    wordCards,
    clock,
    storage,
    counts,
    sentences,
    server,
    saveProfile,
    dropCaches,
    profile: () => profile,
    lessonsBuilt: () => built,
    todayWords: native.todayWords,
    /** A blank answered while reading. */
    cloze: native.evidence.cloze,
    reviewAgain: native.reviewAgain,
  };
}
export type TodayKit = Awaited<ReturnType<typeof todaySetup>>;

export const itemsOf = (plan: DayPlan): ItemRef[] => plan.steps.flatMap((s) => s.items);
/** The keys or ids of the plan's refs of one type, in order. */
export const refsOf = (plan: DayPlan, type: string): string[] =>
  itemsOf(plan)
    .filter((r) => r.startsWith(`${type}:`))
    .map((r) => r.slice(2).split("\u0000")[0]!);
export const plansMade = async (repo: VuurtorenRepository) =>
  (await repo.events()).filter((e) => e.event.type === "TodayPlanned");

/** Answers one exercise, right or wrong. */
export async function answer(
  kit: Pick<TodayKit, "services">,
  ex: Exercise,
  correct = true,
  ms = 3000,
) {
  return kit.services.answerExercise(ex, {
    exerciseId: ex.id,
    answer: correct ? ex.answer : "fout",
    hintsUsed: 0,
    ms,
  });
}
/**
 * A lesson of the list's open words, as the lessons of 0.5.2 asked them (`lessonFromRefs`). The day
 * asks them as flashcards now (300); more due words by an old link and the answers of a device with
 * 0.5.2 still go this way. Null when no word is open.
 */
async function wordsLesson(kit: TodayKit, opts?: TodayOptions): Promise<TodayLesson | null> {
  const now = await kit.today.reviewPlan();
  if (!now) return null;
  const { plan } = now;
  const done = await kit.today.doneFacts("nl", plan);
  const out = kit.today.notAskedOn(plan.day);
  for (const lesson of openLessons(plan, done, plan.lessonSize ?? 10, { out })) {
    if (lesson.step !== "words") continue;
    const exercises = await kit.practice.lessonFromRefs(lesson.refs, plan, opts);
    if (exercises.length > 0)
      return { lesson, stepName: "Your words", exercises, before: { done: 0, right: 0 } };
  }
  return null;
}
/** The next lesson of the day, or while a flashcard is open a lesson of the list's words. */
export const startAny = async (kit: TodayKit, opts?: TodayOptions): Promise<TodayLesson | null> =>
  (await kit.services.startToday(opts)) ?? wordsLesson(kit, opts);

/** Answers a flashcard with Good or Again, and then with Good until its steps are done (307). */
export async function finishCard(
  kit: Pick<TodayKit, "services" | "repo" | "clock">,
  id: number,
  right = true,
  ms = 2000,
): Promise<void> {
  await kit.services.answerReview(id, right ? 3 : 1, ms);
  for (let steps = 0; ; steps++) {
    if (steps > 9) throw new Error(`Card ${id} never leaves its steps`);
    const s = (await kit.repo.nativeCard("nl", id))?.card.schedule;
    if (!s || s.state === 2 || s.due >= nextStudyDayStart(kit.clock.now())) return;
    // A merged card takes two answers of the same second for one.
    kit.clock.set(kit.clock.now() + 1000);
    await kit.services.answerReview(id, 3, ms);
  }
}
/** The keys of the flashcards that Continue opens now, each answered on Review in its order. */
export async function playCards(kit: TodayKit, right = () => true): Promise<string[]> {
  const { open } = (await kit.today.reviewPlan({ part: true })) ?? { open: [] };
  const asked: string[] = [];
  for (const r of open) {
    const card = await cardOf(kit, r);
    if (!card) continue;
    await finishCard(kit, card.id, right());
    asked.push(card.key);
  }
  return asked;
}
/** The word of a flashcard's ref and its card, also one that its first answer writes. */
export async function cardOf(
  kit: TodayKit,
  r: ItemRef,
): Promise<{ key: string; id: number } | null> {
  const p = parseRef(r);
  if (p.type === "c") {
    const [card] = await kit.repo.nativeCardFacts("nl", [p.cardId]);
    return { key: card?.key ?? "", id: p.cardId };
  }
  if (!("key" in p)) return null;
  const id = (await kit.wordCards.ensure([p.key])).made.get(p.key);
  return id === undefined ? null : { key: p.key, id };
}
/** A speed of 30 seconds a flashcard, measured some days before: as many as exercises. */
export const slowCards = (ago = 2): AppEvent[] => [
  cards([{ key: "traag", id: 9999, due: DAY0 + 90 * DAY, lastReview: DAY0 - 30 * DAY }]),
  {
    ...(reviewed(9999, DAY0 - ago * DAY) as Extract<AppEvent, { type: "CardReviewed" }>),
    durationMs: 30_000,
    schedule: scheduleDue(DAY0 + 90 * DAY, DAY0 - ago * DAY),
    previous: scheduleDue(DAY0 + 90 * DAY, DAY0 - 30 * DAY),
  },
];

/** Does one ref of the plan: a word through its lesson, a card or a new word on Review. */
export async function answerRef(kit: TodayKit, r: ItemRef, correct = true): Promise<void> {
  const p = parseRef(r);
  if (p.type === "x" || p.type === "k") {
    const ex = (await wordsLesson(kit))!.exercises.find(
      (e) =>
        !UNGRADED.has(e.kind) &&
        e.key === p.key &&
        (p.type === "x" ? e.skill === p.skill : e.knownCheck),
    );
    if (!ex) throw new Error(`No exercise for ${r}`);
    await answer(kit, ex, correct);
  } else if (p.type === "g") {
    await kit.repo.append(topicAnswered(p.topic, kit.clock.now(), [r]));
  } else if (p.type === "s") {
    const ex = (await kit.services.startToday())?.exercises.find((e) => e.planRefs?.includes(r));
    if (!ex) throw new Error(`No exercise for ${r}`);
    await answer(kit, ex, correct);
  } else {
    const id =
      p.type === "c"
        ? p.cardId
        : (await kit.repo.nativeKeyCards("nl", [p.key], DAY0)).find((c) => !c.card.schedule)!.card
            .id;
    await finishCard(kit, id, correct);
  }
}
/** Runs `work` on fake time (vi.useFakeTimers) and says how long it waited for its timers. */
export async function waited<T>(work: () => Promise<T>): Promise<{ ms: number; result: T }> {
  const from = performance.now();
  let end: { ms: number } | null = null;
  const running = work().finally(() => (end = { ms: performance.now() - from }));
  running.catch(() => undefined);
  while (!end) {
    // The database is not on fake time: let it finish before the time moves on.
    for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
    if (!end) await vi.advanceTimersToNextTimerAsync();
  }
  return { ms: (end as { ms: number }).ms, result: await running };
}

/** Both devices get each other's events. */
export async function sync(a: TodayKit, b: TodayKit): Promise<void> {
  const from = async (k: TodayKit) =>
    (
      await Promise.all(
        (await k.repo.eventDevices()).map((d) => k.repo.exportEvents(undefined, 9999, d)),
      )
    ).flat();
  const [ofA, ofB] = [await from(a), await from(b)];
  for (const [k, events] of [
    [a, ofB],
    [b, ofA],
  ] as const) {
    await k.repo.importEvents(events.filter((e) => e.deviceId !== k.repo.deviceId));
    k.dropCaches();
  }
}

/** The notes of these words as one, worked out from what `repo` holds. */
export async function joinWords(repo: VuurtorenRepository, ...keys: string[]) {
  const col = await repo.nativeCollection("nl", []);
  const notes = (await repo.nativeWordNotes("nl")).filter((n) => keys.includes(n.note.key!));
  const reviews = new Map(
    col.cards.map((c) => [c.id, col.reviews.filter((r) => r.cardId === c.id)]),
  );
  const ids = new Set(notes.map((n) => n.note.id));
  const m = mergeGroup(notes, {
    cards: col.cards.filter((c) => ids.has(c.noteId)),
    reviews,
    options: () => DEFAULT_DECK_OPTIONS,
    params: [...DEFAULT_FSRS_PARAMS],
  });
  for (const e of mergedEvents("nl", [m])) await repo.append(e);
  return m;
}
