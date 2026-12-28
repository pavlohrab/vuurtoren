/**
 * The day's plan played over hundreds of days (spec S62). A made-up learner answers what
 * `buildDayPlan` gives: first the flashcards, which alone set the dates, then the sentences and the
 * grammar (decision 300). The real rules decide the rungs, the schedule, both paces and the grammar
 * topics. The learner is made here. So is what core has no function for: the reading of the day's
 * words and which can have a sentence (`spareWords` in `todayInput.ts`, ruling 3 of the plan of
 * 0.5.3), the words and grammar goals (80% of a level's words, S33 and S34) and the due counts of
 * each day (as in `nativeDueCounts`).
 */
import { describe, expect, it } from "vitest";
import { nextStudyDayStart } from "../native/text.js";
import { answerCard, cardNotBefore, DEFAULT_FSRS_PARAMS } from "../native/schedule.js";
import { type CardRating, type CardSchedule, DEFAULT_DECK_OPTIONS } from "../native/types.js";
import { balanceInterval, mondayFirst } from "../native/workload.js";
import {
  creditRung,
  OPEN_DAYS,
  openRung,
  passedRung,
  type Rung,
  rungsReached,
} from "../practice/choose.js";
import type { EloAnswer } from "../practice/elo.js";
import { type TopicAnswer, type TopicScore, topicScore } from "../practice/grammarScore.js";
import { topicOfKind } from "../practice/lesson.js";
import { createRng } from "../practice/rng.js";
import { recallAt } from "../practice/schedule.js";
import type { ExerciseKind } from "../practice/types.js";
import { awayDays } from "./away.js";
import { grammarTopicOrder } from "./grammar.js";
import {
  CARD_PACE_START,
  type Minutes,
  MINUTES,
  NEW_WORDS_MIN,
  cardPaceOf,
  daySize,
  newWordRange,
  paceOf,
} from "./minutes.js";
import { buildDayPlan, type DueEntry } from "./plan.js";
import { partSlots } from "./progress.js";
import { AWAY_DAYS, parseRef, ref } from "./refs.js";
import { goalAsks, STAGGER } from "./stagger.js";
import type { ItemRef, StopLevel } from "./types.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const LEVELS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];
/** The level of a word that is on no list. */
const OUTSIDE = LEVELS.length;
/** Words of each level in the starter list, and its topics with Practice (S34). */
const WORDS = [1000, 1000, 1500, 1430];
const TOPICS = [
  ["de-het", "word-order-v2", ...named("A1", 11)],
  ["adjective-inflection", "perfect-tense", "separable-verbs", ...named("A2", 14)],
  named("B1", 18),
  named("B2", 5),
];
/** Sentences the server keeps for a topic (S14). */
const SENTENCES = 400;
const LESSON = 10;
const NEW_LISTED = 200;
/** A look at a flashcard takes a third of the time of an exercise, as 9 and 27 seconds. */
const CARD_TIME = 1 / 3;
/** A flashcard is asked this often in a day at most. */
const MOST_LOOKS = 20;
const CARDS = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };

function named(prefix: string, n: number) {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
}

interface Learner {
  seed: number;
  minutes: Minutes;
  days: number;
  /** The share of right answers to words that are due on time. */
  right: number;
  /** Seconds an answer in an exercise. */
  seconds: number;
  /** Study days a week, from Monday. */
  week: number;
  /** The share of the minutes that is done; without it the whole list is. */
  effort?: number;
  /** Days away, from the first up to the second. */
  breaks?: readonly (readonly [number, number])[];
  /** Seconds an exercise, with 9 for a flashcard; without it the learner's own speeds. */
  pace?: number;
  /** Words saved while reading each study day, and the share of them on the stop's list. */
  saves?: { aDay: number; ofLevel: number };
  /** The run ends when this stop's words and grammar goals are done. */
  until?: number;
}

interface Word {
  id: number;
  key: string;
  level: number;
  answers: EloAnswer[];
  state?: CardSchedule;
  /** The study days its flashcard was remembered on, and the last days it was seen and missed. */
  rightDays: number;
  seenOn: number;
  missedOn: number;
  credit: Rung;
  /** The rung passed in sentences, and whether the next one has a right day already. */
  passed: Rung;
  begun: boolean;
}

/** A study day. */
interface PlayedDay {
  d: number;
  /** What the minutes hold in exercises. */
  size: number;
  /** The seconds of the list by the speeds it was made with. */
  seconds: number;
  /** Items on the list, and how many of them are grammar, new, and places for sentences. */
  items: number;
  grammar: number;
  fresh: number;
  places: number;
  /** The words that got a place, for a learner who does the whole list. */
  sentences: number;
  /** New words there are, today's with them. */
  unused: number;
  /** The day the oldest word came due that waits after this one; null when none waits. */
  oldest: number | null;
  due: number;
  spread: number;
  /** New words that are on the stop's list, and new words that were saved. */
  ofLevel: number;
  saved: number;
}

const logit = (p: number) => Math.log(p / (1 - p));
const chance = (x: number) => 1 / (1 + Math.exp(-x));
const within = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

/** The kinds a word can get at a rung. */
function kindsOf(w: Word, rung: 1 | 2 | 3): readonly ExerciseKind[] {
  const sort = w.id % 20; // of 20 words 10 are nouns, 5 verbs and 3 adjectives
  if (rung === 2) return ["scramble", "listen-build"];
  if (rung === 3) return sort >= 10 && sort < 15 ? ["cloze-typed", "perfect"] : ["cloze-typed"];
  if (sort < 10) return ["cloze-choice", "gender"];
  return sort >= 15 && sort < 18 ? ["cloze-choice", "adjective-e"] : ["cloze-choice"];
}

/** Study days from Monday 4 January 2027, kept for every learner. */
const DAYS = [new Date(2027, 0, 4, 4).getTime()];
const dayAt = (d: number): number => {
  while (DAYS.length <= d) DAYS.push(nextStudyDayStart(DAYS.at(-1)!));
  return DAYS[d]!;
};

const NEVER_SEEN = (): Omit<Word, "id" | "key" | "level" | "state"> => ({
  answers: [],
  rightDays: 0,
  seenOn: -1,
  missedOn: -1,
  credit: 0,
  passed: 0,
  begun: false,
});

function play(o: Learner): { days: PlayedDay[]; reached: (number | null)[] } {
  const luck = createRng(o.seed * 104_729);
  const skill = logit(o.right) - logit(0.9);

  const words: Word[] = WORDS.flatMap((n, level) => Array.from({ length: n }, () => level)).map(
    (level, id) => ({
      id,
      key: `w${id}`,
      level,
      ...NEVER_SEEN(),
    }),
  );
  const byKey = new Map(words.map((w) => [w.key, w]));
  /** The words of each level never practiced. */
  const untouched = LEVELS.map((_, l) => words.filter((w) => w.level === l));
  const active: Word[] = [];
  /** Words of a level that count at a rung or above. */
  const counted = [...LEVELS, OUTSIDE].map(() => [0, 0, 0, 0]);
  /** The words saved while reading, newest first. */
  let savedWords: Word[] = [];
  /** The words to save are drawn apart, so a learner who saves none stays the same. */
  const met = createRng(o.seed * 15_485_863);
  const firstDay = dayAt(0);
  /** Words due on each day of the run. The 2 hours keep 4:00 in its day in summer time. */
  const dueOn = new Map<number, number>();
  const addDue = (due: number, n: number) => {
    const d = Math.floor((due - firstDay + 2 * HOUR) / DAY);
    dueOn.set(d, (dueOn.get(d) ?? 0) + n);
  };

  /** Counts the word again after an answer. */
  const count = (w: Word) => {
    const cardKnown = w.rightDays >= OPEN_DAYS;
    const credit = creditRung(w.answers, w.key, firstDay, { marked: false, cardKnown });
    for (let r = 1; r <= 3; r++)
      counted[w.level]![r]! += Number(credit >= r) - Number(w.credit >= r);
    w.credit = credit;
  };
  /** Counts it again after a sentence. */
  const countSentence = (w: Word) => {
    w.passed = passedRung(w.answers, w.key);
    const open = openRung(w.answers, w.key, firstDay, 1);
    // A word that passed Write has no next step.
    w.begun =
      w.passed < 3 &&
      rungsReached(w.answers.filter((a) => a.result === 1)).some((x) => x.rung === open);
    count(w);
  };

  const topicAnswers = new Map<string, TopicAnswer[]>(TOPICS.flat().map((t) => [t, []]));
  const scores = new Map<string, { n: number; score: TopicScore }>();
  /** The score changes with an answer, and on the day a refresh is due. */
  const scoreOf = (topic: string, now: number): TopicScore => {
    const answers = topicAnswers.get(topic)!;
    const had = scores.get(topic);
    const due = had?.score.refreshOn ?? Infinity;
    if (had?.n === answers.length && (now < due || had.score.refreshDue)) return had.score;
    const score = topicScore(answers, now);
    scores.set(topic, { n: answers.length, score });
    return score;
  };
  const mastered = (topic: string, now: number) => scoreOf(topic, now).state === "mastered";
  /** The words and grammar goals of a stop (S33, S34). Reading is not in the minutes. */
  const goalsDone = (stop: number, now: number) =>
    STAGGER[LEVELS[stop]!].every(({ level, rung }) => {
      const l = LEVELS.indexOf(level);
      return counted[l]![rung]! >= Math.ceil(0.8 * WORDS[l]!);
    }) && TOPICS[stop]!.every((t) => mastered(t, now));

  const played: PlayedDay[] = [];
  const reached: (number | null)[] = LEVELS.map(() => null);
  const times: { ms: number; items: number }[] = [];
  const cardTimes: { ms: number; cards: number }[] = [];
  let stop = 0;
  let lastActive: number | null = null;
  let grammarSaved = 0;

  for (let d = 0; d < o.days; d++) {
    if (d % 7 >= o.week || o.breaks?.some(([from, to]) => d >= from && d < to)) continue;
    const day = dayAt(d);
    const dayEnd = dayAt(d + 1);

    /** The stop's words never practiced, and those of lower levels. */
    const sources = () => {
      for (let l = 0; l <= stop; l++)
        untouched[l] = untouched[l]!.filter((w) => !w.state && !savedWords.includes(w));
      return [...untouched[stop]!, ...untouched.slice(0, stop).flat()];
    };
    /** The goal asks the word a step further (179). */
    const further = (w: Word) =>
      goalAsks({ stop: LEVELS[stop]!, level: LEVELS[w.level] ?? null, rung: w.credit });
    for (let i = 0; o.saves && i < o.saves.aDay; i++) {
      const open = untouched[stop]!.filter((w) => !w.state && !savedWords.includes(w));
      let word = open[Math.floor(met() * open.length)];
      if (!word || met() >= o.saves.ofLevel) {
        word = { ...words[0]!, id: words.length, key: `w${words.length}`, level: OUTSIDE };
        word = { ...word, ...NEVER_SEEN() };
        delete word.state;
        words.push(word);
        byKey.set(word.key, word);
      }
      savedWords = [word, ...savedWords];
    }
    savedWords = savedWords.filter((w) => !w.state);
    let from = sources();
    // The learner goes on when the goals are done, or when the stop has no word left to give.
    const nothingLeft = () =>
      from.length === 0 && !active.some((w) => w.level < stop && further(w));
    while (stop < 3 && (reached[stop] !== null || nothingLeft())) {
      stop++;
      from = sources();
    }

    /** The due date within its random spread, as `balanced` in the app's `liveNative.ts` gives it. */
    const balanced = (
      next: CardSchedule,
      prev: CardSchedule | undefined,
      at: number,
    ): CardSchedule => {
      if (next.scheduledDays < 3) return next;
      const days = balanceInterval(
        next.scheduledDays,
        prev ? Math.max(0, Math.round((at - prev.lastReview!) / DAY)) : 0,
        DEFAULT_DECK_OPTIONS.maxInterval,
        (ahead) => dueOn.get(d + ahead) ?? 0,
        (ahead) => mondayFirst(new Date(day + ahead * DAY + 12 * HOUR).getDay()),
      );
      return { ...next, scheduledDays: days, due: at + days * DAY };
    };

    const away = awayDays(lastActive, day);
    const entry = (w: Word): DueEntry => ({
      ref: ref.card(w.id),
      key: w.key,
      due: w.state!.due,
      ...(away >= AWAY_DAYS && { recall: recallAt(w.state!, day) }),
    });
    const due = active.filter((w) => w.state!.due < dayEnd);
    const topicsOf = (l: number) =>
      TOPICS[l]!.map((id) => ({ id, practicable: true, score: scoreOf(id, day) }));
    const left = LEVELS.slice(0, stop).flatMap((_, l) =>
      reached[l] !== null ? [] : topicsOf(l).filter((t) => t.score.state !== "mastered"),
    );
    const own = topicsOf(stop);
    const pace = o.pace ?? paceOf(times);
    const cardPace = o.pace === undefined ? cardPaceOf(cardTimes) : CARD_PACE_START;

    /** Remembered on two days and not forgotten today: ready for a sentence (300). */
    const ready = (w: Word) => w.rightDays >= OPEN_DAYS && w.missedOn !== d;
    /** Ready, not due, and the last sentence was right and more than 2 days ago (ruling 3). */
    const spareWords = () =>
      active.filter((w) => {
        if (!ready(w) || w.seenOn === d || w.state!.due < dayEnd) return false;
        const last = w.answers.at(-1);
        if (last && day - last.at <= 2 * DAY) return false;
        const fine = w.passed < 3 && (last?.result ?? 1) === 1;
        return fine || further(w);
      });
    const plan = buildDayPlan({
      day,
      dayEnd,
      stop: LEVELS[stop]!,
      first: lastActive === null,
      minutes: o.minutes,
      pace,
      cardPace,
      able: {
        due: new Set(due.filter((w) => w.rightDays > 0).map((w) => w.key)),
        spare: spareWords().length,
      },
      looked: [],
      lessonSize: LESSON,
      cardKeys: new Set(),
      cards: due.map(entry),
      items: [],
      knownChecks: [],
      savedLevel: savedWords.filter((w) => w.level === stop).map((w) => w.key),
      saved: savedWords.filter((w) => w.level !== stop).map((w) => w.key),
      level: from.slice(0, NEW_LISTED).map((w) => w.key),
      tapped: [],
      grammar: {
        topics: [...grammarTopicOrder(left, day), ...grammarTopicOrder(own, day)].map((topic) => ({
          topic,
          fresh: SENTENCES - topicAnswers.get(topic)!.filter((a) => day - a.at < 60 * DAY).length,
        })),
        allMastered: own.every((t) => t.score.state === "mastered"),
        saved: grammarSaved,
      },
      away: away >= AWAY_DAYS ? { days: away } : null,
    });
    grammarSaved = plan.grammarSaved;

    const taught = plan.steps.flatMap((s) =>
      s.items.flatMap((r) => {
        const p = parseRef(r);
        return p.type === "n" ? [byKey.get(p.key)!] : [];
      }),
    );
    const fresh = {
      ofLevel: taught.filter((w) => w.level === stop).length,
      saved: taught.filter((w) => savedWords.includes(w)).length,
    };

    let now = day + 5 * HOUR;
    let ms = 0;
    let done = 0;
    let cardMs = 0;
    const seen = new Set<Word>();
    const right = (w: Word) =>
      luck() < Math.max(0.3, chance(logit(within(recallAt(w.state!, now), 0.02, 0.995)) + skill));
    /** One answer on a flashcard. Only this sets the word's date. */
    const grade = (w: Word, rating: CardRating) => {
      const next = balanced(answerCard(w.state, rating, now, CARDS, dayEnd), w.state, now);
      if (w.state) addDue(w.state.due, -1);
      else active.push(w);
      w.state = cardNotBefore(next, dayEnd);
      addDue(w.state.due, 1);
      cardMs += o.seconds * CARD_TIME * 1000;
    };
    const flashcard = (w: Word) => {
      now += 9_000;
      // A new word is not known yet.
      const known = w.state !== undefined && right(w);
      grade(w, known ? 3 : 1);
      let good = known;
      // The card comes back until its steps are done (307).
      for (let looks = 1; w.state!.state !== 2 && looks < MOST_LOOKS; looks++) {
        now += 1000;
        const remembered = luck() < 0.95;
        grade(w, remembered ? 3 : 1);
        good &&= remembered;
      }
      // A miss takes the day, also after a right answer (303).
      if (!good) w.missedOn = d;
      else if (w.seenOn !== d) w.rightDays++;
      w.seenOn = d;
      seen.add(w);
      if (good && w.rightDays === OPEN_DAYS) count(w);
    };
    /** An exercise takes its time once more when it was missed: it comes back at the end. */
    const exercise = (correct: boolean) => {
      ms += o.seconds * 1000 * (correct ? 1 : 2);
      done++;
    };
    const grammar = (topic: string) => {
      now += 20_000;
      const answers = topicAnswers.get(topic)!;
      const gap = answers.length > 0 ? (now - answers.at(-1)!.at) / DAY : 0;
      // A topic is learned over some 45 answers, and a part fades in the weeks without it.
      const p =
        0.55 + 0.37 * (1 - Math.exp(-answers.length / 15)) - 0.15 * (1 - Math.exp(-gap / 45));
      const correct = luck() < chance(logit(within(p, 0.05, 0.99)) + skill);
      answers.push({ correct, at: now });
      exercise(correct);
    };
    const sentence = (w: Word) => {
      now += 20_000;
      // A sentence starts at Build.
      const kinds = kindsOf(w, openRung(w.answers, w.key, firstDay, 1));
      const kind = kinds.find((k) => k !== w.answers.at(-1)?.kind) ?? kinds[0]!;
      const correct = right(w);
      w.answers.push({ key: w.key, kind, result: correct ? 1 : 0, at: now });
      const topic = topicOfKind(kind);
      if (topic) topicAnswers.get(topic)!.push({ correct, at: now });
      countSentence(w);
      exercise(correct);
    };
    /** Who gets a place: today's words, then the others, and what the goal asks first (ruling 3). */
    const inOrder = (list: readonly Word[]) => {
      return list
        .map((w) => ({ w, asked: Number(!further(w)), begun: Number(!w.begun) }))
        .sort(
          (a, b) =>
            a.asked - b.asked ||
            a.begun - b.begun ||
            a.w.state!.due - b.w.state!.due ||
            a.w.id - b.w.id,
        )
        .map((x) => x.w);
    };
    const most = o.effort === undefined ? Infinity : o.minutes * 60_000 * o.effort;
    const open = () => ms + cardMs < most;
    const refs = partSlots(plan, LESSON).flatMap((s) => s.refs);
    const wordOf = (r: ItemRef) => {
      const p = parseRef(r);
      return p.type === "c" ? words[p.cardId]! : p.type === "n" ? byKey.get(p.key)! : null;
    };
    let forSentences: Word[] | null = null;
    let sentences = 0;
    for (const r of refs) {
      if (!open()) continue;
      const p = parseRef(r);
      const w = wordOf(r);
      if (w) flashcard(w);
      else if (p.type === "g") grammar(p.topic);
      else {
        forSentences ??= [...inOrder([...seen].filter(ready)), ...inOrder(spareWords())];
        const next = forSentences.shift();
        if (!next) continue;
        sentence(next);
        sentences++;
      }
    }
    if (o.effort !== undefined && o.effort > 1) {
      const waiting = due.filter((w) => w.state!.due < dayEnd);
      const more = from.filter((w) => !w.state).slice(0, 10);
      for (const w of [...waiting, ...more]) if (open()) flashcard(w);
    }
    lastActive = now;
    if (done > 0) times.unshift({ ms, items: done });
    if (seen.size > 0) cardTimes.unshift({ ms: cardMs, cards: seen.size });

    const typeOf = (type: string) => refs.filter((r) => parseRef(r).type === type).length;
    const [cards, inLesson] = [typeOf("c") + typeOf("n"), typeOf("s") + typeOf("g")];
    played.push({
      d,
      size: daySize(o.minutes, pace),
      seconds: cards * cardPace + inLesson * pace,
      items: refs.length,
      grammar: typeOf("g"),
      fresh: typeOf("n"),
      places: typeOf("s"),
      sentences,
      unused: from.length + savedWords.length,
      due: due.length,
      oldest: due.reduce<number | null>((old, w) => {
        const came = Math.floor((w.state!.due - firstDay + 2 * HOUR) / DAY);
        return seen.has(w) ? old : Math.min(old ?? came, came);
      }, null),
      spread: plan.spread,
      ...fresh,
    });
    for (let l = 0; l <= stop; l++) if (reached[l] === null && goalsDone(l, dayEnd)) reached[l] = d;
    if (o.until !== undefined && reached[o.until] !== null) break;
  }
  return { days: played, reached };
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
/** The value a share of the learners stays under; a goal that is never reached is the latest. */
const quantile = (xs: readonly (number | null)[], share: number) =>
  xs.map((x) => x ?? Infinity).sort((a, b) => a - b)[Math.floor(share * xs.length)]!;

/** The i-th of an evenly spread row of numbers between 0 and 1 (van der Corput, base b). */
function drawn(i: number, b: number): number {
  let x = 0;
  for (let n = i + 1, f = 1 / b; n > 0; n = Math.floor(n / b), f /= b) x += f * (n % b);
  return x;
}

/** The learners of the times under the slider: how sure, how fast, how faithful and how often away. */
function mixed(i: number): Pick<Learner, "seed" | "right" | "seconds" | "effort" | "breaks"> {
  const effort = drawn(i, 13);
  const away = drawn(i, 17);
  const years = [0, 365, 730, 1095];
  return {
    seed: 500 + i,
    right: 0.7 + 0.27 * drawn(i, 2),
    seconds: Math.round(14 * (48 / 14) ** drawn(i, 3)),
    effort: effort < 0.5 ? 1 : effort < 0.75 ? 0.5 : 1.5,
    breaks:
      away < 0.6
        ? []
        : years.flatMap((y) =>
            away < 0.8
              ? [50, 120, 190, 260].map((d) => [y + d, y + d + 10] as const)
              : [[y + 100, y + 130] as const],
          ),
  };
}

const steady = { right: 0.9, seconds: 27, week: 7 };

describe("the day's plan over many days", () => {
  // Another learner at each step.
  it.each(MINUTES.map((minutes, i) => ({ minutes, seed: i + 1 })))(
    "no list is longer than its $minutes minutes",
    { timeout: 60_000 },
    ({ minutes, seed }) => {
      const { days } = play({ ...steady, seed, minutes, days: 600, pace: 30 });
      expect(days).toHaveLength(600);
      // The number of sentences is rounded, so half of one can be over.
      expect(days.filter((p) => p.seconds > minutes * 60 + 15)).toEqual([]);
    },
  );

  it.each([10, 20, 45] as const)(
    "what waited since a break is asked within 3 weeks, with new words every day, at %i minutes",
    { timeout: 60_000 },
    (minutes) => {
      for (const seed of [1, 2]) {
        for (const away of [7, 30, 90]) {
          const back = 120 + away;
          const run = play({ ...steady, seed, minutes, days: back + 181, breaks: [[120, back]] });
          const after = run.days.filter((p) => p.d >= back);
          expect(after).toHaveLength(181);
          expect(after[0]!.spread).toBeGreaterThan(0);
          // The earliest due go first, so then every word that came due in the break was asked.
          // The 21 days are measured, not decided.
          const clear = after.findIndex((p) => p.oldest === null || p.oldest >= back);
          expect(clear).toBeGreaterThan(0);
          expect(clear).toBeLessThanOrEqual(21);
          // A pile may stay (301), and no word in it waits longer than 19 days. Measured, not
          // decided: 18 in Amsterdam, 16 in UTC and New York. It was 16 before a missed card came
          // back until its steps are done (307).
          const waits = after.slice(clear).map((p) => (p.oldest === null ? 0 : p.d - p.oldest));
          expect(Math.max(...waits)).toBeLessThanOrEqual(19);
          const few = after.filter((p) => p.fresh < Math.min(NEW_WORDS_MIN, p.unused));
          expect(few).toEqual([]);
          // Each place for a sentence found a word that was ready for it.
          expect(after.filter((p) => p.sentences < p.places)).toEqual([]);
        }
      }
    },
  );

  it.each(MINUTES)(
    "grammar is a quarter of the day over 4 weeks, a tenth at 5 minutes: %i minutes",
    (minutes) => {
      // Topics stay In progress for this learner, so there is always one left.
      const { days } = play({ ...steady, seed: 1, right: 0.55, minutes, days: 29, pace: 30 });
      const weeks = days.slice(1);
      const share = sum(weeks.map((p) => p.grammar)) / sum(weeks.map((p) => p.size));
      expect(Math.abs(share - (minutes === 5 ? 0.1 : 0.25))).toBeLessThanOrEqual(0.02);
    },
  );

  it(
    "the first weeks give no more new words than the minutes, and no pile that stays a week for who remembers 85%",
    { timeout: 60_000 },
    () => {
      for (const [minutes, due] of [
        [20, 68],
        [45, 143],
      ] as const) {
        const later: number[] = [];
        for (let i = 0; i < 24; i++) {
          const whole = mixed(i);
          delete whole.effort;
          const { days } = play({ ...whole, minutes, week: 5, days: 43 });
          const weeks = days.filter((p) => p.d > 0 && p.d < 28);
          const top = Math.max(...weeks.map((p) => p.fresh));
          expect(top).toBe(newWordRange(minutes, daySize(minutes, 30)).most);
          const tops = new Set(weeks.filter((p) => p.fresh === top).map((p) => p.d + 14));
          later.push(Math.max(...days.filter((p) => tops.has(p.d)).map((p) => p.due)));
          // No 5 study days in a row, a week for this learner, leave words for later.
          // Who forgets more keeps a pile (301), and gets new words all the same.
          const full = days.map((p) => (p.spread > 0 ? "x" : ".")).join("");
          if (whole.right >= 0.85) expect(full).not.toContain("xxxxx");
          expect(Math.min(...days.map((p) => p.fresh))).toBeGreaterThanOrEqual(NEW_WORDS_MIN);
        }
        expect(Math.abs(quantile(later, 0.5) - due)).toBeLessThanOrEqual(0.1 * due);
      }
    },
  );

  it("saved words of the level come first: 30 days, 10 saved a day", () => {
    const run = (ofLevel: number) => {
      const saves = { aDay: 10, ofLevel };
      const { days } = play({ ...steady, seed: 1, minutes: 20, days: 30, pace: 30, saves });
      return {
        ofLevel: sum(days.map((p) => p.ofLevel)),
        saved: sum(days.map((p) => p.saved)),
        fresh: sum(days.map((p) => p.fresh)),
      };
    };
    expect(run(0.8)).toEqual({ ofLevel: 243, saved: 299, fresh: 300 });
    expect(run(0.5)).toEqual({ ofLevel: 166, saved: 295, fresh: 300 });
    // Nothing of the level is saved: 3 places in 10 stay for it.
    expect(run(0)).toEqual({ ofLevel: 97, saved: 203, fresh: 300 });
  });

  it(
    "measured, not decided: the A1 goals take about 5 months for one in four and 9 for half, at 20 minutes on 5 days a week, and who does half of each day does not reach them in 400 days",
    { timeout: 120_000 },
    () => {
      const learners = Array.from({ length: 24 }, (_, i) => mixed(i));
      const reached = learners.map(
        (o) => play({ ...o, minutes: 20, week: 5, days: 400, until: 0 }).reached[0]!,
      );
      // Measured on 28 December 2026: one in four is there on day 161, half on day 284. It was 147
      // and 252 before the steps of 307. The clock changes of a time zone move the days of these 24
      // (156 and 282 in UTC, 158 and 290 in New York).
      expect(Math.abs(quantile(reached, 0.25) - 161)).toBeLessThanOrEqual(16.1);
      expect(Math.abs(quantile(reached, 0.5) - 284)).toBeLessThanOrEqual(28.4);
      const late = learners.filter((_, i) => reached[i] === null);
      // All 6 who do half of each day, since the grammar comes after the flashcards. A fact about
      // the day as it is, no aim: when fewer are late, the day got better and the 6 goes down.
      expect(learners.filter((o) => o.effort === 0.5)).toHaveLength(6);
      expect(late.filter((o) => o.effort === 0.5)).toHaveLength(6);
      // And three who forget much, with one who remembers 84%.
      expect(late.filter((o) => o.effort !== 0.5 && o.right < 0.83)).toHaveLength(3);
      expect(late).toHaveLength(10);
      // The day of 0.5.2 took 4 to 9 months. Who remembers 88% and does the whole list is as fast:
      // measured, on day 183 at the latest (165 before 307).
      const sure = reached.filter(
        (_, i) => learners[i]!.right >= 0.88 && learners[i]!.effort !== 0.5,
      );
      expect(Math.max(...sure.map((d) => d ?? Infinity))).toBeLessThanOrEqual(6.1 * 30.4);
    },
  );
});
