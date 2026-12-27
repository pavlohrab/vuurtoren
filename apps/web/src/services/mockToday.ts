/**
 * Today in demo mode. The normal day is the mock's, 4 lessons and nothing done yet;
 * the other days are the rows of the spec's table of states.
 */
import {
  type DayMark,
  type DayPlan,
  type Exercise,
  type GoalPart,
  LESSON_SIZE,
  type LanguageProfile,
  MINUTES_DEFAULT,
  type PlanStep,
  awayStage,
  dayParts,
  isDone,
  lessonHolds,
  lessonSlots,
  minutesFor,
  nextLesson,
  nextStudyDayStart,
  parseRef,
  planProgress,
  ref,
  stepOfLesson,
  studyDayStart,
  wordsHere,
} from "@app/core";
import { grammarTopic } from "@app/content";
import { MOCK_MEANINGS } from "./mockPractice.js";
import type { Slips, TodayDataServices, Weather } from "./todayTypes.js";
import type { AppServices, TodayServices } from "./types.js";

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

/** Seconds an item, so that 40 items are 20 minutes. */
const PACE = 30;
const AWAY_DAYS = 16;
const AWAY: Partial<Record<MockDay, number>> = { back1: 6, back2: 9 };

const list = <T>(n: number, item: (i: number) => T) => Array.from({ length: n }, (_, i) => item(i));

const words = (cards: number, fresh: number): PlanStep => ({
  kind: "words",
  items: [
    ...list(cards, (i) => ref.card(i + 1)),
    ...list(fresh, (i) => ref.newWord(`woord${i + 1}`)),
  ],
});
const grammar: PlanStep = {
  kind: "grammar",
  topic: "separable-verbs",
  items: list(8, (i) => ref.grammar("separable-verbs", i + 1)),
};

/** What is done of the list: cards and new words by their numbers, and the grammar. */
const facts = (cards: number, fresh: number, grammarDone: boolean) => ({
  items: new Set<string>(),
  keys: new Set(list(fresh, (i) => `woord${i + 1}`)),
  cards: new Set(list(cards, (i) => i + 1)),
  planRefs: new Set(grammarDone ? grammar.items : []),
  marked: new Set<string>(),
});
const DONE: Partial<Record<string, ReturnType<typeof facts>>> = {
  half: facts(14, 0, true),
  done: facts(22, 10, true),
};

/** Word, the word with its article, English. */
type Word = readonly [key: string, shown: string, gloss: string];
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
  ["fiets", "de fiets", "bicycle"],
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
const slip = (of: readonly Word[]) => ({
  keys: of.map(([key]) => key),
  words: of.slice(0, 3).map(([, shown]) => shown),
});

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
    lesson: (kind: "words" | "grammar") => Promise<Exercise[]>;
    answer: AppServices["answerExercise"];
    shelf: () => Awaited<ReturnType<TodayDataServices["todayShelf"]>>;
    daysInARow: () => boolean;
    day?: MockDay;
    now?: () => number;
  },
): TodayServices & TodayDataServices & Pick<AppServices, "answerExercise"> {
  const asked = deps.day ?? "normal";
  const end = isEnd(asked) ? ENDS[asked] : null;
  const day = isEnd(asked) ? ENDS[asked].day : asked;
  const awayDays = AWAY[asked] ?? AWAY_DAYS;
  const clock = deps.now ?? Date.now;
  const here = () => wordsHere(deps.profile());
  const stop = day === "first" || asked === "common" ? "A1" : "A2";
  const afterWeek = asked === "monday" || asked === "mondayplain";
  const walk = end !== null && "walk" in end;
  const done = asked === "firstdone" ? facts(0, 10, false) : (DONE[day] ?? facts(0, 0, false));
  let moreUsed: boolean = end?.moreUsed ?? false;
  const due = [...DUE, ...DUE_TOO].slice(0, end?.due ?? DUE.length);
  /** The due words that were answered after the list. */
  const dueDone = new Set<string>();
  const dueNow = () =>
    here() && (day === "done" || (doneHere() && day !== "first"))
      ? due.filter(([key]) => !dueDone.has(key))
      : [];
  /** Lessons that were finished in this page. A reload starts the demo again. */
  let finished = 0;
  /** The lesson that was done here was the last one. */
  const doneHere = () => finished > 0 && progressOf(plan()).finished;
  let noteSeen = false;

  const plan = (): DayPlan => {
    const now = clock();
    const steps: Record<typeof day, PlanStep[]> = {
      normal: [words(22, 10), grammar],
      half: [words(22, 10), grammar],
      done: [words(22, 10), grammar],
      first: [words(0, 10)],
      none: [],
      back: [words(28, 4), grammar],
      kinds: [words(22, 10), grammar],
    };
    return {
      day: studyDayStart(now),
      dayEnd: nextStudyDayStart(now),
      stop,
      minutes: MINUTES_DEFAULT,
      pace: PACE,
      lessonSize: LESSON_SIZE,
      steps: steps[day],
      spread: 0,
      grammarSaved: 0,
      ...(day === "back" ? { away: { days: awayDays } } : {}),
    };
  };
  const stepName = (step: PlanStep) =>
    step.kind === "words" ? "Your words" : grammarTopic(step.topic!)!.title;
  const progressOf = (p: DayPlan) => planProgress(p, done, LESSON_SIZE);
  function lessonsOf(p: DayPlan) {
    const slots = lessonSlots(p, LESSON_SIZE);
    const next = nextLesson(p, done, LESSON_SIZE);
    const words = slots.flatMap((s) => s.refs).map((r) => r.slice(2));
    const had = next ? slots[next.index - 1]!.refs.filter((r) => isDone(r, done)).length : 0;
    return {
      holds: slots.map((s) => lessonHolds(s.refs, { stop, levelWords: new Set(words) })),
      lessonSteps: slots.map((s) => stepOfLesson(p, s)),
      next: next && {
        index: next.index,
        of: next.of,
        left: next.refs.length,
        done: had,
        ...(had > 0 && { cards: lessonHolds(next.refs).cards }),
      },
    };
  }

  /** The next lesson is done. */
  function finishLesson() {
    const refs = nextLesson(plan(), done, LESSON_SIZE)?.refs;
    if (!refs) return;
    finished += 1;
    for (const r of refs) {
      const p = parseRef(r);
      if (p.type === "c") done.cards.add(p.cardId);
      else if (p.type === "n") done.keys.add(p.key);
      else done.planRefs.add(r);
    }
  }
  if (asked === "walkend" || asked === "walklit") for (let i = 0; i < 3; i++) finishLesson();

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
      if (finished > 0) mark(0, "counted");
    } else if (day !== "first") {
      // The postcard's week has its free day on Saturday, as the mock draws it.
      const isFree = (ago: number) => {
        const date = new Date(today);
        date.setDate(date.getDate() - ago);
        return afterWeek ? date.getDay() === 6 : ago === 5;
      };
      for (let ago = 1; ago <= 13; ago++) mark(ago, isFree(ago) ? "free" : "counted");
      if (DONE[day] || finished > 0) mark(0, "counted");
    } else if (end || finished > 0) {
      mark(0, "counted");
    }
    const counted = Object.entries(marks).filter(([, m]) => m === "counted");
    const month = new Date(today).getMonth();
    const thisMonth = counted.filter(([at]) => new Date(Number(at)).getMonth() === month).length;
    // A run that was broken, or not begun, starts with the lesson done here.
    const fresh = day === "back" || day === "first";
    const current = !fresh ? counted.length : Math.min(finished, 1);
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
        more: (end || doneHere()) && here() ? { ...slip(MORE), usedToday: moreUsed } : null,
        known: null,
        topics: [],
      };
    return {
      met:
        asked === "onlynew"
          ? null
          : { ...slip(MET), textId: "t-utrecht", title: "Een dag in Utrecht" },
      mistakes: asked === "onlynew" ? null : slip(MISTAKES),
      more: here() ? { ...slip(MORE), usedToday: moreUsed } : null,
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
    async today() {
      await wait();
      if (!here()) return null;
      const p = plan();
      const progress = progressOf(p);
      return {
        plan: p,
        progress,
        counting: false,
        size: LESSON_SIZE,
        minutes: minutesFor(progress.total, PACE),
        minutesLeft: minutesFor(progress.left, PACE),
        stepNames: p.steps.map(stepName),
        spentMinutes: progress.done ? minutesFor(progress.done, PACE) : 0,
        ...lessonsOf(p),
        parts: dayParts(p, done, LESSON_SIZE),
      };
    },
    todayCounted: () => wait(),
    async startToday(opts) {
      await wait();
      if (!here()) return null;
      const p = plan();
      const lesson = nextLesson(p, done, LESSON_SIZE);
      if (!lesson) return null;
      const pool =
        day === "kinds" || walk
          ? []
          : await deps.lesson(lesson.step === "grammar" ? "grammar" : "words");
      const ofStep =
        lesson.step === "grammar" ? pool.filter((e) => GRAMMAR_KINDS.has(e.kind)) : pool;
      return {
        lesson,
        stepName: stepName(p.steps[stepOfLesson(p, lesson)]!),
        // The lesson of kinds is as long as its list; the others as their card says.
        exercises: walk
          ? lessonOf(MET.slice(0, 1), "walk")
          : day === "kinds"
            ? (asked === "long" ? LONG : KINDS).filter((e) => !opts?.noVoice || !isListening(e))
            : fill(
                ofStep.filter((e) => !opts?.noVoice || !isListening(e)),
                lesson.refs.length,
              ),
        before: {
          done: lessonsOf(p).next!.done,
          right: lessonsOf(p).next!.done,
        },
      };
    },
    async answerExercise(exercise, attempt) {
      if (exercise.id.startsWith("more-")) moreUsed = true;
      if (exercise.id.startsWith("due-")) dueDone.add(exercise.key);
      return deps.answer(exercise, attempt);
    },
    finishDayLesson(index) {
      // Once for each lesson, also when its end is reported again.
      if (nextLesson(plan(), done, LESSON_SIZE)?.index === index) finishLesson();
    },
    textsRead: () => answer([]),
    finishedTexts: () => answer([]),
    todayHistory: () => answer(history()),
    todayCounts: () => {
      const answers = progressOf(plan()).done;
      return answer({ counts: answers >= LESSON_SIZE, answers, size: LESSON_SIZE });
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
    todayShelf: () => answer(deps.shelf()),
    weather: () => {
      const lit = asked === "lit";
      if (day !== "back" && !lit) return answer(null);
      if (walk || finished > 0) {
        const { lessons, lessonsLeft, finished } = progressOf(plan());
        const stage = Math.max(
          0,
          awayStage(awayDays) - (lessons - lessonsLeft),
        ) as Weather["stage"];
        return answer({ stage, lit: finished, days: awayDays, note: false });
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
      return day === "first" ? [] : lessonOf(KNOWN, "known");
    },
    moreDue: () => {
      const left = dueNow();
      const refs = left.slice(0, 10).map(([key]) => ref.item(key, "recognition"));
      return answer(left.length > 0 ? { refs, left: left.length } : null);
    },
    // The demo's due words are its due cards, which Review has by itself.
    moreDueCards: () => answer([]),
    moreNewCards: () => answer([]),
    metCards: () => answer([]),
    async startMoreDue() {
      await wait();
      return lessonOf(dueNow().slice(0, 10), "due");
    },
  };
}
