/**
 * Which exercise a word gets (docs/dev/algorithms.md 5.7.3): among the kinds the word supports,
 * the one the learner gets right about 85% of the time by the Elo model, inside a guard rail:
 * never more than one step above the hardest kind this word was answered right in. A word with a
 * card skips the step-1 kinds (its meaning is the card's job); a word marked known starts at
 * building. On a day with a plan every lesson also has the rung gate: a word is asked one rung above the one it
 * passed with right answers on 2 study days.
 * Also here: the rung a word counts at, the grade it gives a card, and the misses per grammar point.
 * Pure.
 */
import { chance, difficultyOf, gripOf, guessOf, type EloAnswer, type EloState } from "./elo.js";
import type { GripStart } from "./elo.js";
import type { WordState } from "../memory.js";
import { studyDayStart } from "../native/text.js";
import type { Exercise, ExerciseKind } from "./types.js";

/**
 * The ladder: 1 pick it, 2 in a sentence, 3 build it, 4 hear it and build it, 5 type it (in a
 * sentence, or from the English alone), 6 use it in your own sentence (only with an AI).
 */
export const STEP_OF: Readonly<Record<ExerciseKind, 1 | 2 | 3 | 4 | 5 | 6>> = {
  "meaning-choice": 1,
  "word-choice": 1,
  "cloze-choice": 2,
  gender: 2,
  "adjective-e": 2,
  separable: 2,
  scramble: 3,
  perfect: 5,
  "cloze-typed": 5,
  dictation: 5,
  "verb-form": 5,
  say: 3,
  "listen-build": 4,
  meet: 1,
  pairs: 1,
  write: 5,
  use: 6,
  "topic-cloze": 2,
};

/**
 * What the learner sees: four stages named by what you can do with a word, each a group of
 * steps. 1–2 Understand (recognise it), 3–4 Build (put it in a sentence), 5 Write (write it
 * yourself), 6 Use (your own sentence, only with an AI).
 */
export const STAGE_NAMES = ["Understand", "Build", "Write", "Use"] as const;

/** The stage (1–4) of a step (1–6); 0 for none. */
export function stageOf(step: number): number {
  return step >= 6 ? 4 : step >= 5 ? 3 : step >= 3 ? 2 : step >= 1 ? 1 : 0;
}

/** How much closer to the target a weak grammar point's kind counts as. */
const FAVOUR = 0.05;

/** The share of right answers to aim at (Wilson et al. 2019). */
export const TARGET = 0.85;

/** The grammar point a kind trains, for counting misses across words. */
export const POINT_OF: Readonly<Partial<Record<ExerciseKind, GrammarPoint>>> = {
  gender: "gender",
  "adjective-e": "adjective-e",
  perfect: "perfect",
  separable: "separable",
  "verb-form": "verb-form",
  scramble: "word-order",
};
export type GrammarPoint =
  "gender" | "adjective-e" | "perfect" | "separable" | "verb-form" | "word-order";

/**
 * The hardest step this word was answered right in (0 when never). Half credit counts; a grammar
 * topic answer does not.
 */
export function hardestRight(answers: readonly EloAnswer[], key: string): number {
  let best = 0;
  for (const a of answers)
    if (a.key === key && !a.fromTopic && a.result >= 0.5) best = Math.max(best, STEP_OF[a.kind]);
  return best;
}

/** A rung is passed after right answers on this many study days. */
export const OPEN_DAYS = 2;

/** A rung of the ladder: 0 none, 1 Understand, 2 Build, 3 Write. Use is never passed or counted. */
export type Rung = 0 | 1 | 2 | 3;

const asRung = (step: number) => Math.min(3, stageOf(step)) as Rung;

/** The rung a right answer of each kind reaches; Use counts as Write. */
export const RUNG_OF_KIND = Object.fromEntries(
  Object.entries(STEP_OF).map(([kind, step]) => [kind, asRung(step)]),
) as Readonly<Record<ExerciseKind, Rung>>;

/**
 * The highest rung with right answers on 2 study days, whatever the rungs below. Half credit and
 * grammar topic answers do not count. With floor 1 (a word marked known, with a known card or
 * remembered on two days on its flashcards), the rung is at least Understand.
 */
export function passedRung(answers: readonly EloAnswer[], key: string, floor: 0 | 1 = 0): Rung {
  const right = answers.filter((a) => a.key === key && !a.fromTopic && a.result === 1);
  const passed = rungsReached(right).filter((r) => r.reachedAt !== null);
  return Math.max(floor, ...passed.map((r) => r.rung)) as Rung;
}

/** The study days a word was answered right on at one rung. */
export interface RungDays {
  rung: 1 | 2 | 3;
  rightDays: number;
  /** The newest of them. */
  lastDay: number;
  /** The time of the answer that brought it to `OPEN_DAYS` days; null before that. */
  reachedAt: number | null;
}

/**
 * The right answers of one word (`result` 1, no grammar topic answers) by rung, lowest first, in
 * whatever order they are given. A kind this app does not know counts for no rung.
 */
export function rungsReached(right: readonly Pick<EloAnswer, "kind" | "at">[]): RungDays[] {
  const byRung = new Map<
    number,
    { days: Set<number>; lastDay: number; reachedAt: number | null }
  >();
  for (const a of [...right].sort((x, y) => x.at - y.at)) {
    const rung = stageOf(STEP_OF[a.kind] ?? 0);
    const day = studyDayStart(a.at);
    if (rung < 1 || rung > 3 || !Number.isFinite(day)) continue;
    let r = byRung.get(rung);
    if (!r) byRung.set(rung, (r = { days: new Set(), lastDay: day, reachedAt: null }));
    r.days.add(day);
    r.lastDay = day;
    if (r.days.size >= OPEN_DAYS) r.reachedAt ??= a.at;
  }
  return [...byRung]
    .sort(([a], [b]) => a - b)
    .map(([rung, { days, lastDay, reachedAt }]) => ({
      rung: rung as RungDays["rung"],
      rightDays: days.size,
      lastDay,
      reachedAt,
    }));
}

/**
 * The rung reached before the start day: that of the hardest right answer then, so a learner keeps
 * what they had. With no start day yet (null), every answer is from before it.
 */
function rungBeforeStart(
  answers: readonly EloAnswer[],
  key: string,
  startDay: number | null,
): Rung {
  const before = startDay === null ? answers : answers.filter((a) => a.at < startDay);
  return asRung(hardestRight(before, key));
}

/** The rung a word is asked at: one above the passed one, or the one reached before the start day. */
export function openRung(
  answers: readonly EloAnswer[],
  key: string,
  startDay: number | null,
  floor: 0 | 1 = 0,
): 1 | 2 | 3 {
  return Math.max(
    Math.min(3, passedRung(answers, key, floor) + 1),
    rungBeforeStart(answers, key, startDay),
  ) as 1 | 2 | 3;
}

/**
 * The rung a word counts at, everywhere it is counted: the passed one (at least Understand for
 * a word marked known, with a known card or remembered on `OPEN_DAYS` days on its flashcards), or
 * the one reached before the start day.
 */
export function creditRung(
  answers: readonly EloAnswer[],
  key: string,
  startDay: number | null,
  floor: { marked: boolean; cardKnown: boolean; remembered?: boolean },
): Rung {
  return creditOf({
    passed: passedRung(answers, key, floor.remembered ? 1 : 0),
    before: rungBeforeStart(answers, key, startDay),
    marked: floor.marked,
    cardKnown: floor.cardKnown,
  });
}

/** `creditRung` when the passed rung and the one reached before the start day are known. */
export const creditOf = (o: {
  passed: Rung;
  before: Rung;
  marked: boolean;
  cardKnown: boolean;
}): Rung => Math.max(o.marked || o.cardKnown ? 1 : 0, o.passed, o.before) as Rung;

/**
 * The grade an answer gives the word's card: a miss on a rung not passed yet is Hard, so the card
 * is not reset for something new.
 */
export function cardGrade(o: {
  correct: boolean;
  asked: 1 | 2 | 3;
  passed: Rung;
}): "good" | "hard" | "again" {
  if (o.correct) return "good";
  return o.asked > o.passed ? "hard" : "again";
}

/**
 * The highest step a word may get now: one above its hardest right answer, with the floors, and
 * no higher than the open rung. A known word may always build.
 */
export function maxStep(info: {
  hardest: number;
  hasCard: boolean;
  state: WordState;
  open?: 1 | 2 | 3 | undefined;
}): number {
  const floor = info.state === "known" ? 3 : info.hasCard ? 2 : 1;
  const top = Math.min(6, Math.max(floor, info.hardest + 1));
  if (info.open === undefined) return top;
  return Math.min(top, Math.max(info.open * 2, info.state === "known" ? 3 : 0));
}

/**
 * The kinds to leave out for a word, the widest set first (S23): all it had on the newest study
 * day with an answer before the one starting at `today`, and today; then only the last one. From
 * any device. Topic answers do not count.
 */
export function recentKinds(
  answers: readonly EloAnswer[],
  key: string,
  today: number,
): [Set<ExerciseKind>, Set<ExerciseKind>] {
  const mine = answers.filter((a) => a.key === key && !a.fromTopic);
  const before = mine.reduce((at, a) => (a.at < today && a.at > at ? a.at : at), 0);
  const from = before ? studyDayStart(before) : today;
  let last: EloAnswer | undefined;
  for (const a of mine) if (a.at >= (last?.at ?? 0)) last = a;
  return [
    new Set(mine.filter((a) => a.at >= from).map((a) => a.kind)),
    new Set(last ? [last.kind] : []),
  ];
}

export interface ChooseInput {
  key: string;
  state: WordState;
  hasCard: boolean;
  start: GripStart;
  /** The exercises the generators could make for this word, one per kind. */
  candidates: readonly Exercise[];
  elo: EloState;
  answers: readonly EloAnswer[];
  /** For a word coming back after a miss: at most this step (one below the missed one). */
  cap?: number;
  /** Kinds not to use (the one just missed, when a word comes back). */
  avoid?: ReadonlySet<ExerciseKind>;
  /** The word's open rung: no step above it. */
  open?: 1 | 2 | 3;
  /**
   * Ask at this rung, or the next one down when no kind fits, whatever the word was answered
   * before. A card word with only step 1 kinds gives null here; `askAt` (lesson.ts) takes one.
   */
  atRung?: 1 | 2 | 3;
  /** Grammar points the learner often misses: their kinds win close calls (5.7.3). */
  favour?: ReadonlySet<GrammarPoint>;
}

/** The chance of a right answer for this word on this exercise. */
export function chanceFor(input: Pick<ChooseInput, "elo" | "key" | "start">, ex: Exercise): number {
  return chance(
    gripOf(input.elo, input.key, input.start),
    difficultyOf(input.elo, ex.kind),
    guessOf(ex.choices?.length),
  );
}

/** The candidates up to the step the word may get now. */
function stepPool(input: ChooseInput): readonly Exercise[] {
  let top = maxStep({
    hardest: hardestRight(input.answers, input.key),
    hasCard: input.hasCard,
    state: input.state,
    open: input.open,
  });
  if (input.cap !== undefined) top = Math.min(top, Math.max(1, input.cap));
  const fit = input.candidates.filter(
    (ex) =>
      STEP_OF[ex.kind] <= top &&
      !(input.hasCard && STEP_OF[ex.kind] === 1) &&
      !input.avoid?.has(ex.kind),
  );
  // A card word capped below 2 (a miss at step 2) stays at step 2 with another kind.
  return fit.length
    ? fit
    : input.candidates.filter(
        (ex) => STEP_OF[ex.kind] <= Math.max(top, 2) && !input.avoid?.has(ex.kind),
      );
}

/** The candidates of one rung, else of the next one down that has any. */
function rungPool(input: ChooseInput, atRung: 1 | 2 | 3): readonly Exercise[] {
  const cap = input.cap === undefined ? 6 : Math.max(1, input.cap);
  for (let rung = atRung; rung >= 1; rung--) {
    const pool = input.candidates.filter(
      (ex) =>
        stageOf(STEP_OF[ex.kind]) === rung &&
        STEP_OF[ex.kind] <= cap &&
        !(input.hasCard && STEP_OF[ex.kind] === 1) &&
        !input.avoid?.has(ex.kind),
    );
    if (pool.length) return pool;
  }
  return [];
}

/**
 * The exercise for a word, or null when no candidate fits. Ties go to the harder step (more
 * learning for the same chance), then the kind name, so the choice is stable.
 */
export function chooseExercise(input: ChooseInput): Exercise | null {
  const pool = input.atRung ? rungPool(input, input.atRung) : stepPool(input);
  let best: Exercise | null = null;
  let bestGap = Infinity;
  for (const ex of pool) {
    const point = POINT_OF[ex.kind];
    const gap =
      Math.abs(chanceFor(input, ex) - TARGET) - (point && input.favour?.has(point) ? FAVOUR : 0);
    const better =
      gap < bestGap - 1e-9 ||
      (Math.abs(gap - bestGap) <= 1e-9 &&
        best !== null &&
        (STEP_OF[ex.kind] > STEP_OF[best.kind] ||
          (STEP_OF[ex.kind] === STEP_OF[best.kind] && ex.kind < best.kind)));
    if (better) {
      best = ex;
      bestGap = gap;
    }
  }
  return best;
}

/** Misses per grammar point since `since` (ms), across all words; topic answers do not count. */
export function missesByPoint(
  answers: readonly EloAnswer[],
  since: number,
): Map<GrammarPoint, number> {
  const out = new Map<GrammarPoint, number>();
  for (const a of answers) {
    if (a.at < since || a.fromTopic) continue;
    // A point the AI named in your own sentence is a miss there, even when the word was right.
    if (a.point) out.set(a.point, (out.get(a.point) ?? 0) + 1);
    const point = POINT_OF[a.kind];
    if (point && a.result < 0.5) out.set(point, (out.get(point) ?? 0) + 1);
  }
  return out;
}
