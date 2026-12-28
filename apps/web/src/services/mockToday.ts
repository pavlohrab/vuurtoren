/**
 * Today in demo mode. The normal day is the mock's, 59 flashcards and one lesson with nothing done
 * yet; the other days are the rows of the spec's table of states.
 */
import {
  type DayMark,
  type DayPlan,
  type Exercise,
  FIRST_DAY_CARD_PACE,
  type GoalPart,
  type ItemRef,
  LESSON_SIZE,
  type LanguageProfile,
  MINUTES_DEFAULT,
  type PlanStep,
  type StopLevel,
  type DoneFacts,
  awayStage,
  dayParts,
  minutesFor,
  nextStudyDayStart,
  openLessons,
  partHolds,
  partSlots,
  planProgress,
  ref,
  stepOfLesson,
  studyDayStart,
  wordsHere,
} from "@app/core";
import { grammarTopic } from "@app/content";
import { MOCK_MEANINGS } from "./mockPractice.js";
import type { MockDayCards } from "./mockNative.js";
import { A1_STORY_FROM } from "./todayShelf.js";
import type { Slips, TodayDataServices, Weather } from "./todayTypes.js";
import type { AppServices, TodayServices, TodayView } from "./types.js";

const DAYS = ["normal", "half", "done", "first", "none", "back", "kinds"] as const;
/**
 * The other ends of a finished day: 23 due words left, none left, the ten new words begun too, and
 * the first day when it is done.
 */
const ENDS = {
  due23: { day: "done", due: 23, moreUsed: false },
  clear: { day: "done", due: 0, moreUsed: false },
  // The normal day with the words in Anki (main.tsx); the plain demo has them in Vuurtoren.
  anki: { day: "normal", due: 0, moreUsed: false },
  added: { day: "done", due: 0, moreUsed: true },
  firstdone: { day: "first", due: 0, moreUsed: false },
  // Days with nothing to do: the common words are offered again, and no new words are left.
  common: { day: "none", due: 0, moreUsed: false },
  spent: { day: "none", due: 0, moreUsed: true },
  // Shorter times away than "back", and the finished day on which the lighthouse is lit again.
  back1: { day: "back", due: 0, moreUsed: false },
  back2: { day: "back", due: 0, moreUsed: false },
  lit: { day: "done", due: 0, moreUsed: false },
  // Lessons of one exercise, for a short way to the end of a lesson: from the first lesson or
  // the last one, on a normal day and after 16 days away.
  walk: { day: "normal", due: 0, moreUsed: false, walk: true },
  walkend: { day: "normal", due: 0, moreUsed: false, walk: true },
  walkback: { day: "back", due: 0, moreUsed: false, walk: true },
  // The days after a week with six days that counted, with a page read in it and without one.
  monday: { day: "normal", due: 0, moreUsed: false },
  mondayplain: { day: "normal", due: 0, moreUsed: false },
  walklit: { day: "back", due: 0, moreUsed: false, walk: true },
  // The normal day with one group of words only, the new ones.
  onlynew: { day: "normal", due: 0, moreUsed: false },
  // A lesson of short and very long words, for the look of a lesson.
  long: { day: "kinds", due: 0, moreUsed: false },
} as const;
type End = keyof typeof ENDS;
export type MockDay = (typeof DAYS)[number] | End;
const isEnd = (day: string): day is End => Object.hasOwn(ENDS, day);

/** The day `?day=` asks for; the normal day without one. */
export function dayFromAddress(): MockDay {
  const asked = new URLSearchParams(globalThis.location?.search).get("day");
  if (asked && isEnd(asked)) return asked;
  return DAYS.find((d) => d === asked) ?? "normal";
}

const kind = (
  kind: Exercise["kind"],
  key: string,
  instruction: string,
  rest: Pick<Exercise, "prompt" | "answer"> & Partial<Exercise>,
): Exercise => ({ id: `kinds-${kind}`, kind, skill: "recognition", key, instruction, ...rest });

/** `?day=kinds`: a lesson with one exercise of each kind, for the browser tests and the shots. */
export const KINDS: readonly Exercise[] = [
  kind("meet", "gracht", "A new word", {
    prompt: {
      text: "de gracht",
      sentence: "Wij wonen aan een gracht.",
      blank: [18, 24],
      translation: "We live on a canal.",
      hint: "canal",
    },
    answer: "canal",
  }),
  kind("meaning-choice", "brug", "Choose the meaning", {
    prompt: { text: "de brug" },
    choices: ["canal", "garden", "bridge", "shed"],
    answer: "bridge",
    pairOf: MOCK_MEANINGS,
  }),
  kind("gender", "schuur", "de or het?", {
    prompt: { text: "schuur" },
    choices: ["de", "het"],
    answer: "de",
  }),
  kind("pairs", "huis", "Match the pairs", {
    prompt: { text: "" },
    pairs: [
      { nl: "het huis", en: "house" },
      { nl: "de tuin", en: "garden" },
      { nl: "de trein", en: "train" },
    ],
    answer: "",
  }),
  kind("scramble", "fiets", "Put the words in order", {
    prompt: { text: "The bike is red.", sentence: "De fiets is rood." },
    pieces: ["rood", "is", "De", "fiets"],
    answer: "De fiets is rood.",
  }),
  kind("cloze-typed", "brug", "Type the missing word", {
    prompt: {
      text: "Wij lopen over de ____ naar het station.",
      sentence: "Wij lopen over de brug naar het station.",
      translation: "We walk across the bridge to the station.",
      hint: "bridge",
    },
    answer: "brug",
  }),
  kind("dictation", "huis", "Write what you hear", {
    prompt: { text: "", speak: "het huis" },
    answer: "het huis",
  }),
  kind("listen-build", "trein", "Put what you hear in order", {
    prompt: { text: "", speak: "De trein komt zo." },
    pieces: ["komt", "De", "zo.", "trein"],
    answer: "De trein komt zo.",
  }),
  kind("use", "reis", "Write your own sentence", {
    prompt: { text: "de reis", starter: "Mijn reis was", blocks: ["lang", "mooi"] },
    answer: "reis",
  }),
  kind("say", "trein", "Say this sentence", {
    prompt: {
      text: "De trein komt zo.",
      sentence: "De trein komt zo.",
      speak: "De trein komt zo.",
      translation: "The train is coming soon.",
    },
    answer: "De trein komt zo.",
  }),
];

const INSURANCE = "de arbeidsongeschiktheidsverzekering";
/** `?day=long`: words and sentences that need little room, and a lot of it. */
const LONG: readonly Exercise[] = [
  {
    ...kind("meet", "ja", "A new word", { prompt: { text: "ja", hint: "yes" }, answer: "ja" }),
    id: "long-short",
  },
  kind("meet", "arbeidsongeschiktheidsverzekering", "A new word", {
    prompt: {
      text: INSURANCE,
      hint: "insurance that pays you a part of your income when you are ill for a long time and cannot do your work, for example after an accident",
      sentence:
        "Zonder de arbeidsongeschiktheidsverzekering loopt een zelfstandige een groot risico.",
      blank: [10, 43],
      translation: "Without disability insurance a self-employed person runs a great risk.",
    },
    answer: INSURANCE,
  }),
  kind("cloze-choice", "broer", "Choose the missing word", {
    prompt: {
      text: "Mijn ____ heeft gisteren de hele dag in de tuin gewerkt met zijn zoon.",
      sentence: "Mijn broer heeft gisteren de hele dag in de tuin gewerkt met zijn zoon.",
      translation: "My brother worked in the garden with his son all day yesterday.",
    },
    choices: ["broer", "zus", "fiets", "trein"],
    answer: "broer",
  }),
  kind("word-choice", "arbeidsongeschiktheidsverzekering", "Choose the Dutch word", {
    prompt: { text: "disability insurance", speak: INSURANCE },
    choices: ["de brug", INSURANCE, "de tuin", "het huis"],
    answer: INSURANCE,
  }),
  {
    ...kind("cloze-choice", "bus", "Choose the missing word", {
      prompt: {
        text: "Wij gaan met de ____ naar Utrecht.",
        sentence: "Wij gaan met de vervangende bus naar Utrecht.",
        translation: "We take the replacement bus to Utrecht.",
      },
      choices: ["vervangende bus", "fiets", "auto", "boot"],
      answer: "vervangende bus",
    }),
    id: "long-bus",
  },
  {
    ...kind("word-choice", "brug", "Choose the Dutch word", {
      prompt: { text: "bridge", speak: "de brug" },
      choices: ["de brug", "de tuin", "het huis", "de gracht"],
      answer: "de brug",
    }),
    id: "long-brug",
  },
];

/** Seconds an exercise and a flashcard, so that the minutes are the mock's. */
const PACE: Partial<Record<Listed, number>> = { back: 28, kinds: 30, walk: 30, walkback: 30 };
const CARD_PACE: Partial<Record<Listed, number>> = { first: FIRST_DAY_CARD_PACE };
const AWAY_DAYS = 16;
const AWAY: Partial<Record<MockDay, number>> = { back1: 6, back2: 9 };

/** The days by what their list holds. A day of the end of a lesson has lessons only, four short ones. */
type Listed = (typeof DAYS)[number] | "walk" | "walkback";
interface Holds {
  due: number;
  fresh: number;
  sentences: number;
  grammar: number;
}
const LESSONS_ONLY: Holds = { due: 0, fresh: 0, sentences: 32, grammar: 8 };
const NORMAL: Holds = { due: 49, fresh: 10, sentences: 7, grammar: 6 };
const HOLDS: Record<Listed, Holds> = {
  normal: NORMAL,
  half: NORMAL,
  done: NORMAL,
  first: { due: 0, fresh: 10, sentences: 0, grammar: 0 },
  none: { due: 0, fresh: 0, sentences: 0, grammar: 0 },
  back: { due: 40, fresh: 4, sentences: 4, grammar: 7 },
  kinds: LESSONS_ONLY,
  walk: LESSONS_ONLY,
  walkback: LESSONS_ONLY,
};
function listedOf(asked: MockDay): Listed {
  if (!isEnd(asked)) return asked;
  const end = ENDS[asked];
  if ("walk" in end) return end.day === "back" ? "walkback" : "walk";
  return end.day;
}

const list = <T>(n: number, item: (i: number) => T) => Array.from({ length: n }, (_, i) => item(i));
const TOPIC = "separable-verbs";

const stepsOf = (h: Holds, freshKeys: readonly string[]): PlanStep[] => {
  const steps: PlanStep[] = [
    {
      kind: "words",
      items: [
        ...list(h.due, (i) => ref.card(i + 1)),
        ...list(h.fresh, (i) => ref.newWord(freshKeys[i] ?? `woord${i + 1}`)),
      ],
    },
    { kind: "sentences", items: list(h.sentences, ref.sentence) },
    { kind: "grammar", topic: TOPIC, items: list(h.grammar, (i) => ref.grammar(TOPIC, i + 1)) },
  ];
  return steps.filter((s) => s.items.length > 0);
};

/** The flashcards that were answered before the page opened, and whether the lesson was. */
function doneBefore(asked: MockDay): { due: number; fresh: number; lesson: boolean } {
  const day = listedOf(asked);
  const { due, fresh } = HOLDS[day];
  if (day === "done" || asked === "firstdone") return { due, fresh, lesson: true };
  return day === "half"
    ? { due: 20, fresh: 4, lesson: false }
    : { due: 0, fresh: 0, lesson: false };
}

/** What `createMockNative` makes the day's cards of: how many, and the words that wait after them. */
export function cardsOfDay(asked: MockDay) {
  const { due, fresh } = HOLDS[listedOf(asked)];
  return {
    due,
    fresh,
    done: doneBefore(asked),
    laterDue: laterDueOf(asked),
    laterFresh: moreUsedOn(asked) ? [] : MORE,
  };
}

/** Word, the word with its article, English. */
export type Word = readonly [key: string, shown: string, gloss: string];
const MET: Word[] = [
  ["zus", "de zus", "sister"],
  ["gracht", "de gracht", "canal"],
  ["trein", "de trein", "train"],
  ["vertrekken", "vertrekken", "to depart"],
  ["boek", "het boek", "book"],
  ["reis", "de reis", "journey"],
  ["duren", "duren", "to last"],
];
const MISTAKES: Word[] = [
  ["opbellen", "opbellen", "to phone someone"],
  ["markt", "de markt", "market"],
  ["kaas", "de kaas", "cheese"],
  ["brood", "het brood", "bread"],
  ["kind", "het kind", "child"],
  ["hond", "de hond", "dog"],
];
const MORE: Word[] = [
  ["buurvrouw", "de buurvrouw", "neighbour (f.)"],
  ["blaffen", "blaffen", "to bark"],
  ["langskomen", "langskomen", "to come by"],
  ["wind", "de wind", "wind"],
  ["grijs", "grijs", "grey"],
  ["weerman", "de weerman", "weatherman"],
  ["grappig", "grappig", "funny"],
  ["regenen", "regenen", "to rain"],
  ["lucht", "de lucht", "sky, air"],
  ["vers", "vers", "fresh"],
];
const KNOWN: Word[] = [
  ["melk", "de melk", "milk"],
  ["straat", "de straat", "street"],
  ["lezen", "lezen", "to read"],
  ["groot", "groot", "big"],
  ["tafel", "de tafel", "table"],
  ["vriend", "de vriend", "friend"],
  ["slapen", "slapen", "to sleep"],
  ["ochtend", "de ochtend", "morning"],
  ["raam", "het raam", "window"],
  ["schoen", "de schoen", "shoe"],
];
/** The words that are due and did not fit in the finished day, for two lessons. */
const DUE = [...MET, ...MISTAKES];
/** Ten more of them, for the day with three lessons. */
const DUE_TOO: Word[] = [
  ["boot", "de boot", "boat"],
  ["huis", "het huis", "house"],
  ["brug", "de brug", "bridge"],
  ["school", "de school", "school"],
  ["tuin", "de tuin", "garden"],
  ["raam", "het raam", "window"],
  ["stoel", "de stoel", "chair"],
  ["water", "het water", "water"],
  ["straat", "de straat", "street"],
  ["winkel", "de winkel", "shop"],
];
const moreUsedOn = (asked: MockDay): boolean => isEnd(asked) && ENDS[asked].moreUsed;
/** The words that are due and wait until the list is done. */
const laterDueOf = (asked: MockDay): Word[] =>
  [...DUE, ...DUE_TOO].slice(0, isEnd(asked) ? ENDS[asked].due : DUE.length);

/** One exercise for each of these words. */
const lessonOf = (of: readonly Word[], name: string): Exercise[] =>
  of.map(([key, shown, gloss], i) => {
    // The word's own meaning among three of the others, not always in the same place.
    const others = of.length > 3 ? of : DUE;
    const at = others.findIndex(([k]) => k === key);
    const choices = [1, 2, 3].map((n) => others[(at + n) % others.length]![2]);
    choices.splice(i % 4, 0, gloss);
    return {
      id: `${name}-${key}`,
      kind: "meaning-choice",
      skill: "recognition",
      key,
      instruction: "Choose the meaning",
      prompt: { text: shown },
      choices,
      answer: gloss,
    };
  });
/**
 * One exercise for each word of "Your mistakes" or "Words you met", so that their page asks as many
 * as the tile counts: `pool`'s exercise of the word, else its meaning. Null for other words.
 */
export function slipExercises(keys: readonly string[], pool: readonly Exercise[]) {
  const words = [...MET, ...MISTAKES].filter(([key]) => keys.includes(key));
  if (keys.length < 2 || words.length !== keys.length) return null;
  return lessonOf(words, "slip").map((e) => pool.find((p) => p.key === e.key) ?? e);
}

/** Each word of Words you know in a sentence: the sentence, its English and three other words. */
const KNOWN_SENTENCES: Record<string, readonly [string, string, readonly string[]]> = {
  melk: [
    "Ik drink elke ochtend een glas melk.",
    "I drink a glass of milk every morning.",
    ["tafel", "straat", "schoen"],
  ],
  straat: [
    "De kinderen spelen op straat.",
    "The children play in the street.",
    ["melk", "raam", "ochtend"],
  ],
  lezen: [
    "Ik wil vanavond een boek lezen.",
    "I want to read a book tonight.",
    ["slapen", "groot", "vriend"],
  ],
  groot: [
    "Zij wonen in een heel groot huis.",
    "They live in a very big house.",
    ["lezen", "straat", "melk"],
  ],
  tafel: [
    "De sleutels liggen op de tafel.",
    "The keys are on the table.",
    ["melk", "ochtend", "vriend"],
  ],
  vriend: [
    "Mijn beste vriend woont in Leiden.",
    "My best friend lives in Leiden.",
    ["tafel", "raam", "schoen"],
  ],
  slapen: [
    "De baby wil nog niet slapen.",
    "The baby does not want to sleep yet.",
    ["groot", "tafel", "straat"],
  ],
  ochtend: [
    "In de ochtend is het nog koud.",
    "In the morning it is still cold.",
    ["schoen", "vriend", "melk"],
  ],
  raam: [
    "Kun je het raam even dichtdoen?",
    "Can you close the window for a moment?",
    ["vriend", "ochtend", "straat"],
  ],
  schoen: [
    "Er zit een steen in mijn schoen.",
    "There is a stone in my shoe.",
    ["ochtend", "vriend", "melk"],
  ],
};

/** Words you know: each word chosen for the gap in its sentence. */
const knownLesson = (): Exercise[] =>
  KNOWN.map(([key], i) => {
    const [sentence, translation, others] = KNOWN_SENTENCES[key]!;
    const choices = [...others];
    choices.splice(i % 4, 0, key);
    return {
      id: `known-${key}`,
      kind: "cloze-choice",
      skill: "recognition",
      key,
      instruction: "Choose the missing word",
      prompt: { text: sentence.replace(key, "____"), sentence, translation },
      choices,
      answer: key,
    };
  });
const slip = (of: readonly Word[]) => ({
  keys: of.map(([key]) => key),
  words: of.slice(0, 3).map(([, shown]) => shown),
});

const idsOf = (of: MockDayCards["laterDue"]) => of.map((c) => c.cardId);

/** As many of the demo's exercises as the card says, some of them twice when it has fewer. */
const fill = (of: readonly Exercise[], n: number): Exercise[] =>
  list(n, (i) => {
    const e = of[i % of.length]!;
    return i < of.length ? e : { ...e, id: `${e.id}-${Math.floor(i / of.length) + 1}` };
  });
/** The demo's exercises that a grammar lesson is made of. */
const GRAMMAR_KINDS = new Set<Exercise["kind"]>([
  "separable",
  "perfect",
  "verb-form",
  "adjective-e",
]);
/** Those with a whole sentence, for the places of the day's list. */
const SENTENCE_KINDS = new Set<Exercise["kind"]>(["cloze-choice", "cloze-typed", "scramble"]);
/** Exercises that need the Dutch voice. */
const isListening = (e: Exercise) => e.kind === "dictation" || e.kind === "listen-build";

/** The topics of the demo's Practice, as right answers out of all: Grammar scores them the same. */
export const DEMO_TOPICS = [
  ["adjective-inflection", 11, 20],
  ["subordinate-clauses", 7, 11],
  ["prepositions", 13, 18],
] as const;

export function createMockToday(
  wait: () => Promise<void>,
  deps: {
    profile: () => LanguageProfile;
    lesson: () => Promise<Exercise[]>;
    answer: AppServices["answerExercise"];
    shelf: () => Awaited<ReturnType<TodayDataServices["todayShelf"]>>;
    daysInARow: () => boolean;
    mixRounds?: () => boolean;
    /** The flashcards of the day, and what was answered of them. */
    cards?: () => MockDayCards;
    /** The new words of the list. */
    freshKeys?: readonly string[] | undefined;
    day?: MockDay;
    now?: () => number;
  },
): TodayServices &
  TodayDataServices &
  Pick<AppServices, "answerExercise"> & {
    /** The flashcards that are open now; none while a lesson is next. */
    openCards(): ItemRef[];
    /** The done flashcards of the part that `openCards` is of. */
    doneCards(): number;
  } {
  const asked = deps.day ?? "normal";
  const end = isEnd(asked) ? ENDS[asked] : null;
  const day = isEnd(asked) ? ENDS[asked].day : asked;
  const awayDays = AWAY[asked] ?? AWAY_DAYS;
  const clock = deps.now ?? Date.now;
  const here = () => wordsHere(deps.profile());
  const stop: StopLevel = day === "first" || asked === "common" ? "A1" : "A2";
  const afterWeek = asked === "monday" || asked === "mondayplain";
  const walk = end !== null && "walk" in end;
  const listed = listedOf(asked);
  const before = doneBefore(asked);
  /** What was answered of the lessons, in this page or before it. */
  const planRefs = new Set<ItemRef>();
  const NO_CARDS: MockDayCards = {
    ...{ answered: [], laterDue: [], laterFresh: [] },
    ...{ known: [], inStep: [] },
  };
  const cards = () => deps.cards?.() ?? NO_CARDS;
  /** The facts of the day as they are now. An answer that is taken back is open again. */
  const facts = (): DoneFacts => {
    const { answered, known, inStep } = cards();
    // A word marked "I know it" is done for the day, without an answer.
    const done = [...answered, ...known];
    return {
      items: new Set(),
      keys: new Set(done.map((c) => c.key)),
      cards: new Set(done.map((c) => c.cardId)),
      planRefs,
      marked: new Set(known.map((c) => c.key)),
      inStep: new Set(inStep.flatMap((c) => [ref.card(c.cardId), ref.newWord(c.key)])),
    };
  };
  let moreUsed = moreUsedOn(asked);
  /** A new word after the list was begun, in a lesson or as a flashcard. */
  const usedMore = () =>
    moreUsed || cards().answered.some((c) => MORE.some(([key]) => key === c.key));
  const due = laterDueOf(asked);
  /** The due words that were answered after the list. */
  const dueDone = new Set<string>();
  const dueNow = () => {
    if (!here() || day === "first" || !(day === "done" || doneHere())) return [];
    const had = new Set(cards().answered.map((c) => c.key));
    return due.filter(([key]) => !dueDone.has(key) && !had.has(key));
  };
  let noteSeen = false;

  const steps = stepsOf(HOLDS[listed], deps.freshKeys ?? []);
  if (before.lesson)
    for (const r of steps.flatMap((s) => s.items)) if (/^[sg]:/.test(r)) planRefs.add(r);
  const plan = (): DayPlan => {
    const now = clock();
    return {
      day: studyDayStart(now),
      dayEnd: nextStudyDayStart(now),
      stop,
      minutes: MINUTES_DEFAULT,
      pace: PACE[listed] ?? 40,
      cardPace: CARD_PACE[listed] ?? 12,
      lessonSize: LESSON_SIZE,
      steps,
      // On the day back, due words are left out of the list.
      spread: day === "back" ? DUE.length : 0,
      grammarSaved: 0,
      ...(day === "back" ? { away: { days: awayDays } } : {}),
    };
  };
  const stepName = (step: PlanStep) =>
    step.kind === "grammar" ? grammarTopic(step.topic!)!.title : "Your words";
  const options = () => ({ mixRounds: deps.mixRounds?.() ?? false });
  const slotsOf = (p: DayPlan) => partSlots(p, LESSON_SIZE, {}, options());
  const progressOf = (p: DayPlan) => planProgress(p, facts(), LESSON_SIZE, {}, slotsOf(p));
  const openOf = (p: DayPlan) => openLessons(p, facts(), LESSON_SIZE, {}, slotsOf(p));
  /** The lesson that is open, also while a flashcard before it is. */
  const lessonOpen = (p: DayPlan) => openOf(p).find((o) => o.step === "lesson");
  /** The new words are all of the level on the first day. */
  const from = day === "first" ? { stop, levelWords: new Set(deps.freshKeys ?? []) } : undefined;
  function lessonsOf(p: DayPlan): Pick<TodayView, "holds" | "lessonSteps" | "next"> {
    const slots = slotsOf(p);
    const next = openOf(p)[0];
    return {
      holds: slots.map((s) => partHolds(s.refs, from)),
      lessonSteps: slots.map((s) => stepOfLesson(p, s)),
      next: !next
        ? null
        : next.step === "cards"
          ? { review: next.refs.length }
          : {
              index: next.index,
              of: next.of,
              left: next.refs.length,
              done: next.planned - next.refs.length,
            },
    };
  }
  /** How many parts of the day are done. */
  const partsDone = (p = plan()) => {
    const { lessons, lessonsLeft } = progressOf(p);
    return lessons - lessonsLeft;
  };

  /** The next lesson is done. */
  function finishLesson() {
    for (const r of lessonOpen(plan())?.refs ?? []) planRefs.add(r);
  }
  if (asked === "walkend" || asked === "walklit") for (let i = 0; i < 3; i++) finishLesson();
  const atOpen = progressOf(plan()).done;
  /** Something of the list was done in this page. A reload starts the demo again. */
  const worked = () => progressOf(plan()).done > atOpen;
  /** The list was finished here. */
  const doneHere = () => worked() && progressOf(plan()).finished;
  /** A day counts with as many answers as a lesson has. */
  const countsNow = () => {
    const { done, finished } = progressOf(plan());
    return done >= LESSON_SIZE || (finished && done > 0);
  };

  /** The days that counted, by how many study days ago each was. */
  function history() {
    const today = studyDayStart(clock());
    const marks: Record<number, DayMark> = {};
    const mark = (ago: number, m: DayMark) => {
      const date = new Date(today);
      date.setDate(date.getDate() - ago);
      marks[date.getTime()] = m;
    };
    if (day === "back") {
      for (let ago = 1; ago <= awayDays; ago++) mark(ago, "missed");
      for (let ago = awayDays + 1; ago <= awayDays + 6; ago++) mark(ago, "counted");
      if (countsNow()) mark(0, "counted");
    } else if (day !== "first") {
      // The postcard's week has its free day on Saturday, as the mock draws it.
      const isFree = (ago: number) => {
        const date = new Date(today);
        date.setDate(date.getDate() - ago);
        return afterWeek ? date.getDay() === 6 : ago === 5;
      };
      for (let ago = 1; ago <= 13; ago++) mark(ago, isFree(ago) ? "free" : "counted");
      if (countsNow()) mark(0, "counted");
    } else if (countsNow()) {
      mark(0, "counted");
    }
    const counted = Object.entries(marks).filter(([, m]) => m === "counted");
    const month = new Date(today).getMonth();
    const thisMonth = counted.filter(([at]) => new Date(Number(at)).getMonth() === month).length;
    // A run that was broken, or not begun, starts with the lesson done here.
    const fresh = day === "back" || day === "first";
    const current = !fresh ? counted.length : countsNow() ? 1 : 0;
    // Switched off, there is no run and no free day.
    const on = deps.daysInARow();
    if (!on)
      for (const at of Object.keys(marks))
        if (marks[Number(at)] === "free") marks[Number(at)] = "missed";
    return {
      ...(on && { current, best: day === "back" ? counted.length : current }),
      marks,
      display:
        on && current > 1
          ? { kind: "run" as const, days: current }
          : { kind: "month" as const, days: thisMonth, month },
    };
  }

  const slips = (place: "today" | "practice"): Slips => {
    if (day === "first")
      // The first day has new words to go on with, and nothing yet to look back on.
      return {
        met: null,
        mistakes: null,
        more: (end || doneHere()) && here() ? { ...slip(MORE), usedToday: usedMore() } : null,
        known: null,
        topics: [],
      };
    // Answered as a flashcard, a word is practiced and leaves the words you met.
    const had = new Set(cards().answered.map((c) => c.key));
    const met = MET.filter(([key]) => !had.has(key));
    return {
      met:
        asked === "onlynew" || met.length === 0
          ? null
          : { ...slip(met), textId: "t-utrecht", title: "Een dag in Utrecht" },
      mistakes: asked === "onlynew" ? null : slip(MISTAKES),
      more: here() ? { ...slip(MORE), usedToday: usedMore() } : null,
      known: place === "practice" ? slip(KNOWN) : null,
      topics: DEMO_TOPICS.map(([id, right, of]) => ({
        id,
        title: grammarTopic(id)!.title,
        percent: Math.round((right / of) * 100),
        state: "progress",
      })),
    };
  };

  const answer = <T>(value: T) => wait().then(() => value);

  return {
    openCards() {
      const next = openOf(plan())[0];
      return next?.step === "cards" ? next.refs : [];
    },
    doneCards() {
      const next = openOf(plan())[0];
      if (next?.step !== "cards") return 0;
      const part = slotsOf(plan()).find((s) => s.refs.includes(next.refs[0]!));
      return (part?.refs.length ?? 0) - next.refs.length;
    },
    async today() {
      await wait();
      if (!here()) return null;
      const p = plan();
      const progress = progressOf(p);
      const parts = dayParts(p, facts(), LESSON_SIZE, {}, from, options());
      const seconds = (of: "seconds" | "secondsLeft") => parts.reduce((n, x) => n + x[of], 0);
      const minutes = (s: number) => (s > 0 ? minutesFor(s, 1) : 0);
      return {
        plan: p,
        progress,
        counting: false,
        size: LESSON_SIZE,
        minutes: minutes(seconds("seconds")),
        minutesLeft: minutes(seconds("secondsLeft")),
        stepNames: p.steps.map(stepName),
        spentMinutes: minutes(seconds("seconds") - seconds("secondsLeft")),
        ...lessonsOf(p),
        parts,
      };
    },
    todayCounted: () => wait(),
    async startToday(opts) {
      await wait();
      if (!here()) return null;
      const p = plan();
      const lesson = lessonOpen(p);
      if (!lesson) return null;
      const said = (e: Exercise) => !opts?.noVoice || !isListening(e);
      const pool = day === "kinds" || walk ? [] : await deps.lesson();
      const { sentences = 0, grammar } = partHolds(lesson.refs);
      const some = (kinds: ReadonlySet<Exercise["kind"]>, n: number) =>
        n > 0
          ? fill(
              pool.filter((e) => kinds.has(e.kind)),
              n,
            )
          : [];
      const had = lesson.planned - lesson.refs.length;
      return {
        lesson,
        stepName: "Lesson",
        // The lesson of kinds is as long as its list; the others as their card says.
        exercises: walk
          ? lessonOf(MET.slice(0, 1), "walk")
          : day === "kinds"
            ? (asked === "long" ? LONG : KINDS).filter(said)
            : [...some(SENTENCE_KINDS, sentences), ...some(GRAMMAR_KINDS, grammar)],
        before: { done: had, right: had },
      };
    },
    async answerExercise(exercise, attempt) {
      if (exercise.id.startsWith("more-")) moreUsed = true;
      if (exercise.id.startsWith("due-")) dueDone.add(exercise.key);
      return deps.answer(exercise, attempt);
    },
    finishDayLesson(index) {
      // Once for each lesson, also when its end is reported again.
      if (lessonOpen(plan())?.index === index) finishLesson();
    },
    textsRead: () => answer([]),
    finishedTexts: () => answer([]),
    todayHistory: () => answer(history()),
    todayCounts: () => {
      const answers = progressOf(plan()).done;
      return answer({ counts: countsNow(), answers, size: LESSON_SIZE });
    },
    weekPostcard: (weekStart) => {
      if (!afterWeek) return answer(null);
      const to = new Date(weekStart);
      to.setDate(to.getDate() + 6);
      const read = asked === "monday";
      return answer({
        from: weekStart,
        to: to.getTime(),
        days: 6,
        words: 212,
        finished: read ? 1 : 0,
        sentence: read
          ? { text: "In het dorp is maar één bakker.", title: "De laatste bakker" }
          : null,
      });
    },
    tomorrowDue: () => answer(here() ? { items: day === "first" ? 8 : 31 } : null),
    wordsGoal: () => {
      if (!here()) return answer(null);
      const parts: GoalPart[] =
        stop === "A1"
          ? [{ level: stop, rung: 1, have: 0, need: 800 }]
          : [
              { level: "A2", rung: 1, have: 652, need: 800 },
              { level: "A1", rung: 2, have: 550, need: 800 },
            ];
      const sum = (of: "have" | "need") => parts.reduce((n, p) => n + p[of], 0);
      return answer({
        stop,
        label: `Words for ${stop}`,
        have: sum("have"),
        need: sum("need"),
        // The first day's ten words are new: started, and none counts yet.
        ...(asked === "firstdone" && { started: 10 }),
        parts,
      });
    },
    // As live at A1: no news, and the story only when enough of it is known (todayShelf.ts).
    todayShelf: () =>
      answer(
        deps
          .shelf()
          .filter((e) => stop !== "A1" || (e.kind === "story" && e.known >= A1_STORY_FROM)),
      ),
    weather: () => {
      const lit = asked === "lit";
      if (day !== "back" && !lit) return answer(null);
      if (walk || partsDone() > 0) {
        const stage = Math.max(0, awayStage(awayDays) - partsDone()) as Weather["stage"];
        return answer({ stage, lit: progressOf(plan()).finished, days: awayDays, note: false });
      }
      const stage = lit ? 0 : awayStage(awayDays);
      return answer({ stage, lit, days: awayDays, note: !lit && !noteSeen });
    },
    async weatherNoteSeen() {
      await wait();
      noteSeen = true;
    },
    minutesNotice: () => answer(null),
    minutesNoticeSeen: () => wait(),
    todayFirst: () => answer("lesson"),
    // A word kept for learning is a learning word in the demo.
    keptForLearning: () => answer([]),
    savedWaiting: () => answer(null),
    lastPart: () => answer({ kind: "exam", part: "Lezen" }),
    commonWordsAgain: () => answer(asked === "common"),
    firstWeek: () => answer(day === "first"),
    storyEnd: () => answer({ knows90: false, levelLine: false }),
    storyEndSeen: () => wait(),
    slips: (place) => answer(slips(place)),
    async startMoreWords() {
      await wait();
      if (!here()) return [];
      return lessonOf(MORE, "more");
    },
    async startKnownWords() {
      await wait();
      return day === "first" ? [] : knownLesson();
    },
    moreDue: () => {
      const left = dueNow();
      const refs = left.slice(0, 10).map(([key]) => ref.item(key, "recognition"));
      return answer(left.length > 0 ? { refs, left: left.length } : null);
    },
    moreDueCards: () => {
      const keys = new Set(
        dueNow()
          .slice(0, 10)
          .map(([key]) => key),
      );
      return answer(idsOf(cards().laterDue.filter((c) => keys.has(c.key))));
    },
    moreNewCards: () => answer(here() && !usedMore() ? idsOf(cards().laterFresh) : []),
    metCards: () => {
      const met = new Set(MET.map(([key]) => key));
      return answer(day === "first" ? [] : idsOf(cards().laterDue.filter((c) => met.has(c.key))));
    },
    firstDayWords: () => {
      if (day !== "first" || !here()) return answer(null);
      const of = new Map(cards().answered.map((c) => [c.key, c]));
      return answer(
        (deps.freshKeys ?? []).flatMap((key) => {
          const c = of.get(key);
          return c ? [{ key, word: c.word, gloss: c.gloss }] : [];
        }),
      );
    },
    lookedUpInLesson: () => answer([]),
    async startMoreDue() {
      await wait();
      return lessonOf(dueNow().slice(0, 10), "due");
    },
  };
}
