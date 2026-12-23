import { createEmptyCard, fsrs, generatorParameters, Rating } from "ts-fsrs";
import { toFsrsCard } from "../fsrsCard.js";
import { retrievability } from "../memory.js";
import { ALL_SKILLS, type Grade, type ItemState, type Skill } from "./types.js";

const DAY_MS = 86_400_000;

/** Default parameters, fuzz off so schedules are deterministic. */
const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));
/** Schedulers for a skill's own trained parameters (a few sets at most, one per skill). */
const tunedSchedulers = new Map<string, typeof scheduler>();

/** The scheduler for `params` (FSRS-6, 21 weights), or the default one. */
function schedulerFor(params: readonly number[] | undefined): typeof scheduler {
  if (!params || params.length !== 21) return scheduler;
  const id = params.join(",");
  let s = tunedSchedulers.get(id);
  if (!s) {
    s = fsrs(generatorParameters({ enable_fuzz: false, w: [...params] }));
    tunedSchedulers.set(id, s);
  }
  return s;
}

const RATING = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;

/**
 * One FSRS step. `state` undefined means the pair was never practised (new card).
 * @param now review time, ms since epoch.
 * @param params the skill's own FSRS-6 parameters once it is tuned; the defaults otherwise.
 */
export function review(
  state: ItemState | undefined,
  key: string,
  skill: Skill,
  grade: Grade,
  now: number,
  params?: readonly number[],
): ItemState {
  const card = state ? toFsrsCard(state) : createEmptyCard(new Date(now));
  const next = schedulerFor(params).next(card, new Date(now), RATING[grade]).card;
  return {
    key,
    skill,
    due: next.due.getTime(),
    stability: next.stability,
    difficulty: next.difficulty,
    elapsedDays:
      state?.lastReview !== undefined ? Math.max(0, (now - state.lastReview) / DAY_MS) : 0,
    scheduledDays: next.scheduled_days,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state as 0 | 1 | 2 | 3,
    lastReview: now,
    learningSteps: next.learning_steps,
  };
}

/** The same state, due no earlier than `at` (a miss waits for the next day). */
export function notBefore(state: ItemState, at: number): ItemState {
  return { ...state, due: Math.max(state.due, at) };
}

/**
 * FSRS recall of a practised pair at time `at` (ms), with the skill's parameters (the defaults
 * when not given). 1 at or before its last review, which is when this state was made.
 */
export function recallAt(
  state: Pick<ItemState, "lastReview" | "stability">,
  at: number,
  params?: readonly number[],
): number {
  if (state.lastReview === undefined || at <= state.lastReview) return 1;
  // FSRS-6: the decay is the scheduler's w[20] (0.1542 by default in ts-fsrs 6).
  return retrievability(
    (at - state.lastReview) / DAY_MS,
    state.stability,
    schedulerFor(params).parameters.w[20],
  );
}

/**
 * Summary for the practice home screen.
 * - due: pairs with due <= now
 * - learned: pairs in ts-fsrs state Review (2)
 * - bySkill: number of practised (key, skill) pairs per skill
 */
export function practiceStats(
  states: readonly ItemState[],
  now: number,
): { due: number; learned: number; bySkill: Record<Skill, number> } {
  const bySkill = Object.fromEntries(ALL_SKILLS.map((s) => [s, 0])) as Record<Skill, number>;
  let due = 0;
  let learned = 0;
  for (const s of states) {
    if (s.due <= now) due++;
    if (s.state === 2) learned++;
    bySkill[s.skill]++;
  }
  return { due, learned, bySkill };
}
