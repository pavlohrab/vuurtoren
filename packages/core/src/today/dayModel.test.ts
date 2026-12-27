/**
 * The day's plan played over hundreds of days (spec S62). A made-up learner answers what
 * `buildDayPlan` gives, and the real rules decide the grades, the rungs, the schedule, the pace and
 * the grammar topics. The learner is made here. So is what core has no function for: the reading of
 * the day's words and their early limits (14 and 5 days, as in `todayInput.ts`), the words and
 * grammar goals (80% of a level's words, S33 and S34) and the due counts of each day (as in
 * `nativeDueCounts`).
 */
import { describe, expect, it } from "vitest";
import { nextStudyDayStart } from "../native/text.js";
import { DEFAULT_DECK_OPTIONS } from "../native/types.js";
import { balanceInterval, mondayFirst } from "../native/workload.js";
import { cardGrade, creditRung, openRung, passedRung, type Rung } from "../practice/choose.js";
import type { EloAnswer } from "../practice/elo.js";
import { type TopicAnswer, type TopicScore, topicScore } from "../practice/grammarScore.js";
import { topicOfKind } from "../practice/lesson.js";
import { createRng } from "../practice/rng.js";
import { notBefore, recallAt, review } from "../practice/schedule.js";
import type { ExerciseKind, ItemState } from "../practice/types.js";
import { awayDays } from "./away.js";
import { grammarTopicOrder } from "./grammar.js";
import { type Minutes, MINUTES, daySize, newWordRange, paceOf } from "./minutes.js";
import { buildDayPlan, type DueEntry } from "./plan.js";
import { lessonSlots } from "./progress.js";
import { AWAY_DAYS, parseRef, ref } from "./refs.js";
import { STAGGER } from "./stagger.js";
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

function named(prefix: string, n: number) {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
}

interface Learner {
  seed: number;
  minutes: Minutes;
  days: number;
  /** The share of right answers to words that are due on time. */
  right: number;
  /** Seconds an answer. */
  seconds: number;
  /** Study days a week, from Monday. */
  week: number;
  /** The share of the minutes that is done; without it the whole list is. */
  effort?: number;
  /** Days away, from the first up to the second. */
  breaks?: readonly (readonly [number, number])[];
  /** Seconds an item; without it the learner's own pace. */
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
  /** Asked at Build from the start (S13). */
  fromBuild: boolean;
  answers: EloAnswer[];
  state?: ItemState;
  credit: Rung;
}

/** A study day. */
interface PlayedDay {
  d: number;
  size: number;
  /** Items on the list, and how many of them are grammar and new. */
  items: number;
  grammar: number;
  fresh: number;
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

function play(o: Learner): { days: PlayedDay[]; reached: (number | null)[] } {
  const luck = createRng(o.seed * 104_729);
  const skill = logit(o.right) - logit(0.9);

  const words: Word[] = WORDS.flatMap((n, level) => Array.from({ length: n }, () => level)).map(
    (level, id) => ({
      id,
      key: `w${id}`,
      level,
      fromBuild: false,
      answers: [],
      credit: 0,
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
    const credit = creditRung(w.answers, w.key, firstDay, { marked: false, cardKnown: false });
    for (let r = 1; r <= 3; r++)
      counted[w.level]![r]! += Number(credit >= r) - Number(w.credit >= r);
    w.credit = credit;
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
  let stop = 0;
  let lastActive: number | null = null;
  let grammarSaved = 0;

  for (let d = 0; d < o.days; d++) {
    if (d % 7 >= o.week || o.breaks?.some(([from, to]) => d >= from && d < to)) continue;
    const day = dayAt(d);
    const dayEnd = dayAt(d + 1);

    /** The stop's words never practiced, those of lower levels, and scheduled ones that come early. */
    const sources = () => {
      for (let l = 0; l <= stop; l++)
        untouched[l] = untouched[l]!.filter((w) => !w.state && !savedWords.includes(w));
      const level = [...untouched[stop]!, ...untouched.slice(0, stop).flat()];
      const goal = new Map(STAGGER[LEVELS[stop]!].slice(1).map((s) => [s.level, s.rung]));
      const early =
        level.length >= daySize(o.minutes, o.pace ?? paceOf(times))
          ? []
          : active
              .filter(
                ({ level: l, credit, state }) =>
                  l < stop &&
                  credit < (goal.get(LEVELS[l]!) ?? 0) &&
                  state!.due - day > 14 * DAY &&
                  day - state!.lastReview! > 5 * DAY,
              )
              .sort((a, b) => b.state!.due - a.state!.due || a.id - b.id);
      return { level, early };
    };
    for (let i = 0; o.saves && i < o.saves.aDay; i++) {
      const open = untouched[stop]!.filter((w) => !w.state && !savedWords.includes(w));
      let word = open[Math.floor(met() * open.length)];
      if (!word || met() >= o.saves.ofLevel) {
        word = { ...words[0]!, id: words.length, key: `w${words.length}`, level: OUTSIDE };
        word = { ...word, fromBuild: false, answers: [], credit: 0 };
        delete word.state;
        words.push(word);
        byKey.set(word.key, word);
      }
      savedWords = [word, ...savedWords];
    }
    savedWords = savedWords.filter((w) => !w.state);
    let from = sources();
    // The learner goes on when the goals are done, or when the stop has no word left to give.
    while (stop < 3 && (reached[stop] !== null || from.level.length + from.early.length === 0)) {
      stop++;
      from = sources();
    }

    /** The due date within its random spread, as `balanced` in the app's `liveNative.ts` gives it. */
    const balanced = (next: ItemState, prev: ItemState | undefined, at: number): ItemState => {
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
    const plan = buildDayPlan({
      day,
      dayEnd,
      stop: LEVELS[stop]!,
      first: lastActive === null,
      minutes: o.minutes,
      pace,
      lessonSize: LESSON,
      cardKeys: new Set(),
      cards: due.map(entry),
      items: [],
      knownChecks: [],
      savedLevel: savedWords.filter((w) => w.level === stop).map((w) => w.key),
      saved: savedWords.filter((w) => w.level !== stop).map((w) => w.key),
      level: from.level.slice(0, NEW_LISTED).map((w) => w.key),
      early: from.early.slice(0, NEW_LISTED).map(entry),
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
    const answer = (r: ItemRef) => {
      const item = parseRef(r);
      now += 20_000;
      let right: boolean;
      if (item.type === "g") {
        const answers = topicAnswers.get(item.topic)!;
        const gap = answers.length > 0 ? (now - answers.at(-1)!.at) / DAY : 0;
        // A topic is learned over some 45 answers, and a part fades in the weeks without it.
        const p =
          0.55 + 0.37 * (1 - Math.exp(-answers.length / 15)) - 0.15 * (1 - Math.exp(-gap / 45));
        right = luck() < chance(logit(within(p, 0.05, 0.99)) + skill);
        answers.push({ correct: right, at: now });
      } else if (item.type === "s") {
        throw new Error("The day of 0.5.2 has no sentences.");
      } else {
        const w = item.type === "c" ? words[item.cardId]! : byKey.get(item.key)!;
        if (!w.state) w.fromBuild = w.level < stop;
        const floor = w.fromBuild ? 1 : 0;
        const open = openRung(w.answers, w.key, firstDay, floor);
        const recall = w.state ? recallAt(w.state, now) : 0.95;
        right = luck() < Math.max(0.3, chance(logit(within(recall, 0.02, 0.995)) + skill));
        const kinds = kindsOf(w, open);
        const kind = kinds.find((k) => k !== w.answers.at(-1)?.kind) ?? kinds[0]!;
        const missed = () => {
          const passed = Math.max(passedRung(w.answers, w.key, floor), open - 1) as Rung;
          return w.state ? cardGrade({ correct: false, asked: open, passed }) : "hard";
        };
        const grade = right ? "good" : missed();
        if (!w.state) active.push(w);
        const next = balanced(review(w.state, w.key, "recognition", grade, now), w.state, now);
        if (w.state) addDue(w.state.due, -1);
        w.state = notBefore(next, dayEnd);
        addDue(w.state.due, 1);
        w.answers.push({ key: w.key, kind, result: right ? 1 : 0, at: now });
        const topic = topicOfKind(kind);
        if (topic) topicAnswers.get(topic)!.push({ correct: right, at: now });
        count(w);
      }
      // A miss comes back once at the end of its lesson.
      ms += o.seconds * 1000 * (right ? 1 : 2);
      done++;
    };
    const most = o.effort === undefined ? Infinity : o.minutes * 60_000 * o.effort;
    const refs = lessonSlots(plan, LESSON).flatMap((s) => s.refs);
    for (const r of refs) if (ms < most) answer(r);
    if (o.effort !== undefined && o.effort > 1) {
      const waiting = due.filter((w) => w.state!.due < dayEnd).map((w) => ref.card(w.id));
      const more = from.level.filter((w) => !w.state).map((w) => ref.newWord(w.key));
      for (const r of [...waiting, ...more.slice(0, 10)]) if (ms < most) answer(r);
    }
    lastActive = now;
    times.unshift({ ms, items: done });

    const early = new Set(from.early.map((w) => ref.card(w.id)));
    played.push({
      d,
      size: daySize(o.minutes, pace),
      items: refs.length,
      grammar: refs.filter((r) => parseRef(r).type === "g").length,
      fresh: refs.filter((r) => parseRef(r).type === "n" || early.has(r)).length,
      due: due.length,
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
    "no list is longer than its size at $minutes minutes",
    { timeout: 60_000 },
    ({ minutes, seed }) => {
      const { days } = play({ ...steady, seed, minutes, days: 600, pace: 30 });
      expect(days).toHaveLength(600);
      expect(days.slice(1).filter((p) => p.items > p.size)).toEqual([]);
    },
  );

  it.each([10, 20, 45] as const)(
    "the pile is gone within 180 days of a break, with new words every day, at %i minutes",
    { timeout: 60_000 },
    (minutes) => {
      for (const seed of [1, 2]) {
        for (const away of [7, 30, 90]) {
          const back = 120 + away;
          const run = play({ ...steady, seed, minutes, days: back + 181, breaks: [[120, back]] });
          const after = run.days.filter((p) => p.d >= back);
          expect(after).toHaveLength(181);
          expect(after[0]!.spread).toBeGreaterThan(0);
          // The learner does whole lists, so a day that leaves nothing for later has asked every
          // word that waited since the break.
          const clear = after.findIndex((p) => p.spread === 0);
          expect(clear).toBeGreaterThanOrEqual(0);
          // From then on no pile comes back: what waits for later never fills a day.
          expect(after.slice(clear).filter((p) => p.spread > p.size)).toEqual([]);
          expect(after.filter((p) => p.fresh === 0)).toEqual([]);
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
    "the first weeks give no more new words than the minutes, and no pile that stays a week",
    { timeout: 60_000 },
    () => {
      for (const [minutes, due] of [
        [20, 29],
        [45, 71],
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
          const full = days.map((p) => (p.spread > 0 ? "x" : ".")).join("");
          expect(full).not.toContain("xxxxx");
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
    expect(run(0.8)).toEqual({ ofLevel: 243, saved: 274, fresh: 275 });
    expect(run(0.5)).toEqual({ ofLevel: 166, saved: 273, fresh: 278 });
    // Nothing of the level is saved: 3 places in 10 stay for it.
    expect(run(0)).toEqual({ ofLevel: 89, saved: 186, fresh: 275 });
  });

  it("the A1 goals take 4 to 9 months at 20 minutes on 5 days a week", { timeout: 60_000 }, () => {
    const reached = Array.from(
      { length: 24 },
      (_, i) => play({ ...mixed(i), minutes: 20, week: 5, days: 400, until: 0 }).reached[0]!,
    );
    const months = (share: number) => Math.round(quantile(reached, share) / 30.4);
    expect([months(0.25), months(0.75)]).toEqual([4, 9]);
    // Measured on 22 December 2026: half of the learners are there on day 170. The pin is day 177,
    // from the run without the app's spread of due dates.
    expect(Math.abs(quantile(reached, 0.5) - 177)).toBeLessThanOrEqual(17.7);
  });
});
