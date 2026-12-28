/** How long the goals of a stop still take at the learner's own pace (spec S38b). */
import { splitMeaningKey } from "../meaning.js";
import { type WordRungRow, byWord } from "../practice/ladder.js";
import type { GoalPart } from "../today/goal.js";
import type { StopLevel } from "../today/types.js";
import type { GoalTimes, MonthRange } from "./types.js";

const DAY = 86_400_000;
const MONTH_DAYS = 30.4;
/** In days: words and reading go by the last 8 weeks, and no time is told before them. */
export const EIGHT_WEEKS = 56;
/** Nor before this many days that counted. */
const FEWEST_DAYS = 20;
/** The range is the estimate times these. Grammar ends later, since its pace says less. */
const SHORTEST = 0.8;
const LONGEST = 1.5;
const GRAMMAR_LONGEST = 2;
/** A goal whose range ends after this many months has no time. */
const MOST_MONTHS = 48;

/** A part of a words goal: the words it still needs, and how many got to its rung in 8 weeks. */
export interface WordsPace {
  left: number;
  last8Weeks: number;
}

const months = (days: number, longest: number): MonthRange => [
  Math.max(1, Math.floor((days * SHORTEST) / MONTH_DAYS)),
  Math.max(1, Math.ceil((days * longest) / MONTH_DAYS)),
];

/** `days` as whole months, rounded outward. */
export function monthRange(days: number): MonthRange {
  return months(days, LONGEST);
}

/** The months of a goal that takes `days`; null when that cannot be said, or is too far off. */
function goalRange(days: number | null, longest = LONGEST): MonthRange | null {
  if (days === null) return null;
  if (days === 0) return [0, 0];
  const range = months(days, longest);
  return range[1] > MOST_MONTHS ? null : range;
}

/** The level is there when its last goal is; null when one goal has no range. */
function levelRange(goals: readonly (MonthRange | null)[]): MonthRange | null {
  return goals.reduce<MonthRange | null>(
    (a, b) => a && b && [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
    [0, 0],
  );
}

/** The days that `left` takes when `done` took `days`; null when nothing was done. */
const atPace = (left: number, done: number, days: number): number | null =>
  left === 0 ? 0 : done > 0 ? (left * days) / done : null;

/** The parts are practiced side by side, so the goal is there when its slowest part is. */
function wordDays(parts: readonly WordsPace[]): number | null {
  const days = parts.map((p) => atPace(p.left, p.last8Weeks, EIGHT_WEEKS));
  return days.reduce((a, b) => (a === null || b === null ? null : Math.max(a, b)), 0);
}

interface Study {
  now: number;
  startDay: number;
  /** The days that counted since the start day. */
  daysCounted: number;
}

const daysOf = ({ now, startDay }: Study): number => Math.round((now - startDay) / DAY);

/** Whether there were 8 weeks of study: before that no time is told. */
export const studiedEnough = (o: Study): boolean =>
  daysOf(o) >= EIGHT_WEEKS && o.daysCounted >= FEWEST_DAYS;

/**
 * How long each goal still takes, or null before 8 weeks of study. `words` is null with words in
 * Anki, where the level has no words goal. A goal that is done takes `[0, 0]`.
 */
export function goalTimes(
  o: Study & {
    words: readonly WordsPace[] | null;
    /** Topics; `mastered` since the start day. */
    grammar: { left: number; mastered: number };
    /** Words to read. */
    reading: { left: number; last8Weeks: number };
  },
): GoalTimes | null {
  if (!studiedEnough(o)) return null;
  const age = daysOf(o);
  const words = o.words && goalRange(wordDays(o.words));
  const grammar = goalRange(atPace(o.grammar.left, o.grammar.mastered, age), GRAMMAR_LONGEST);
  const reading = goalRange(atPace(o.reading.left, o.reading.last8Weeks, EIGHT_WEEKS));
  const level = levelRange([...(o.words ? [words] : []), grammar, reading]);
  return { words, grammar, reading, level };
}

/** The line under the goals of a stop that are not done yet. */
export function routeTimeText(stop: StopLevel, [from, to]: MonthRange): string {
  const months = to === 1 ? "1 month" : `${from} to ${to} months`;
  return `At your pace so far, you reach the ${stop} goals in about ${months}. This is an estimate.`;
}

/**
 * The day the pace counts from: the start day, or the day back after more than 8 weeks without a
 * day that counted. The time away would make the pace too low for years.
 */
export function paceStart(startDay: number, counted: readonly number[], today: number): number {
  let start = startDay;
  let last = startDay;
  for (const day of [...counted.filter((d) => d < today), today].sort((a, b) => a - b)) {
    // Whole days: the change of the clock adds an hour.
    if (Math.round((day - last) / DAY) > EIGHT_WEEKS) start = day;
    last = Math.max(last, day);
  }
  return start;
}

/** When a word was first answered, and when it was right on enough days at each rung. */
export interface WordSteps {
  key: string;
  firstAt: number;
  /** At Understand, Build and Write. */
  reachedAt: readonly [number | null, number | null, number | null];
}

const earliest = (times: readonly (number | null)[]): number | null => {
  const there = times.filter((t) => t !== null);
  return there.length ? Math.min(...there) : null;
};

/** The steps of each word: its meanings are that word once, at the first of them. */
export function stepsByWord(steps: readonly WordSteps[]): Map<string, WordSteps> {
  const words = new Map<string, WordSteps>();
  for (const s of steps) {
    const { lemma } = splitMeaningKey(s.key);
    const had = words.get(lemma) ?? s;
    const at = (i: 0 | 1 | 2) => earliest([had.reachedAt[i], s.reachedAt[i]]);
    words.set(lemma, {
      key: lemma,
      firstAt: Math.min(had.firstAt, s.firstAt),
      reachedAt: [at(0), at(1), at(2)],
    });
  }
  return words;
}

/** When a word got to `rung`: a right answer at a higher rung counts for the lower ones too. */
export const reachedRung = (s: WordSteps, rung: 1 | 2 | 3): number | null =>
  earliest(s.reachedAt.slice(rung - 1));

/**
 * What each part of a words goal still asks, and how many words of the starter list got to its rung
 * since `recent`. Words begun are no pace: in a day with few places for sentences they wait for
 * their next steps (300), and the time would come out far too short. A word marked "I know it"
 * before its first answer does not count.
 */
export function wordsPace(o: {
  goal: { parts: readonly GoalPart[] };
  rows: readonly WordRungRow[];
  steps: readonly WordSteps[];
  /** The words marked "I know it", with the time. */
  marks: readonly { key: string; at: number }[];
  recent: number;
}): WordsPace[] {
  const marked = new Map(o.marks.map((m) => [splitMeaningKey(m.key).lemma, m.at]));
  const listed = new Set(byWord(o.rows).flatMap((w) => (w.level ? [w.lemma] : [])));
  const learned = [...stepsByWord(o.steps).values()].filter(
    (s) => listed.has(s.key) && !((marked.get(s.key) ?? Infinity) <= s.firstAt),
  );
  return o.goal.parts.map(({ rung, have, need }) => ({
    left: need - have,
    last8Weeks: learned.filter((s) => (reachedRung(s, rung) ?? -Infinity) >= o.recent).length,
  }));
}
