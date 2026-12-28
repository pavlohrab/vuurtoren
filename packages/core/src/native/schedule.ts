/**
 * The native scheduler, with the rules of Anki (`rslib/src/scheduler/states`). The memory and the
 * days come from FSRS-6 through ts-fsrs, with the deck's target retention and longest interval. The
 * learning steps, the order of the buttons and the count of the days are ours, as ts-fsrs does them
 * differently. The learner model reads a card's memory with the same rules as an Anki card
 * (`classifyCard`).
 */
import {
  type Card,
  type Grade,
  createEmptyCard,
  default_w,
  fsrs,
  generatorParameters,
  get_fuzz_range,
} from "ts-fsrs";
import { toFsrsCard } from "../fsrsCard.js";
import type { CardMemory } from "../memory.js";
import { nextStudyDayStart } from "./text.js";
import type { CardRating, CardReview, CardSchedule, DeckOptions } from "./types.js";
import { intervalAt } from "./workload.js";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const DAY_MINUTES = 1440;

/** FSRS-6 default parameters (21 weights). */
export const DEFAULT_FSRS_PARAMS: readonly number[] = default_w;

/** The forgetting-curve decay of a parameter set (FSRS-6 keeps it in the last weight). */
export function paramsDecay(params: readonly number[]): number {
  return params.length >= 21 ? (params[20] ?? 0.5) : 0.5;
}

/** FSRS alone: every answer gives days, as the steps are laid over it (`stepAfter`). */
function schedulerFor(options: DeckOptions, params: readonly number[], fuzz: boolean) {
  return fsrs(
    generatorParameters({
      w: params.length === 21 ? [...params] : [...DEFAULT_FSRS_PARAMS],
      request_retention: Math.min(0.99, Math.max(0.7, options.desiredRetention)),
      maximum_interval: longestInterval(options),
      enable_fuzz: fuzz,
      enable_short_term: true,
      learning_steps: [],
      relearning_steps: [],
    }),
  );
}

const longestInterval = (options: DeckOptions) => Math.max(1, Math.round(options.maxInterval));

/**
 * Study days from the last answer to the day that ends at `dayEnd`. Counted back from that moment,
 * as Anki does, so it needs no time zone and every device counts the same.
 */
const daysSince = (lastReview: number, dayEnd: number) =>
  Math.max(0, Math.ceil((dayEnd - lastReview) / DAY_MS) - 1);

function toCard(s: CardSchedule | undefined, now: number, dayEnd: number): Card {
  if (!s) return createEmptyCard(new Date(now));
  // ts-fsrs counts UTC dates, so the last answer is put exactly that many days back.
  const lastReview = now - daysSince(s.lastReview, dayEnd) * DAY_MS;
  return toFsrsCard({ ...s, lastReview });
}

function fromCard(c: Card, now: number): CardSchedule {
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    scheduledDays: c.scheduled_days,
    learningSteps: c.learning_steps,
    reps: c.reps,
    lapses: c.lapses,
    state: (c.state === 0 ? 1 : c.state) as 1 | 2 | 3,
    lastReview: c.last_review?.getTime() ?? now,
  };
}

export interface ScheduleContext {
  options: DeckOptions;
  params: readonly number[];
  /** Random spread of review intervals (on for real reviews, off for replays and tests). */
  fuzz?: boolean;
}

/** The deck's steps for this card, in minutes, and the one it is on. */
function stepsOf(schedule: CardSchedule | undefined, options: DeckOptions) {
  const list = !schedule || schedule.state === 1 ? options.learningSteps : options.relearningSteps;
  const steps = list.map((m) => Math.max(1, Math.round(m)));
  // A deck can have fewer steps than when the card was answered: it is on the last one then.
  const current = Math.max(0, Math.min(schedule?.learningSteps ?? 0, steps.length - 1));
  return { steps, current };
}

/**
 * Hard repeats the step. On the first one it waits halfway to the second, or half as long again
 * when there is no second one, at most a day more. Over a day it is whole days.
 */
function hardMinutes(steps: readonly number[], current: number): number {
  const [first = 1, second] = steps;
  if (current > 0) return steps[current] ?? first;
  const wait =
    second === undefined ? Math.min(first * 1.5, first + DAY_MINUTES) : (first + second) / 2;
  return wait > DAY_MINUTES ? Math.round(wait / DAY_MINUTES) * DAY_MINUTES : wait;
}

/**
 * The step an answer puts the card on, or undefined when it gives days. Without steps in the deck
 * an interval under half a day (`shortDays`) is one, so the card comes back within the day.
 */
function stepAfter(
  schedule: CardSchedule | undefined,
  rating: CardRating,
  options: DeckOptions,
  shortDays: number | undefined,
): { step: number; minutes: number } | undefined {
  if (rating === 4 || (schedule?.state === 2 && rating !== 1)) return undefined;
  const { steps, current } = stepsOf(schedule, options);
  const [first] = steps;
  if (first === undefined)
    // Anki counts it in whole seconds.
    return shortDays === undefined
      ? undefined
      : { step: 0, minutes: Math.floor(shortDays * DAY_MINUTES * 60) / 60 };
  if (rating === 1) return { step: 0, minutes: first };
  if (rating === 2) return { step: current, minutes: hardMinutes(steps, current) };
  const next = steps[current + 1];
  return next === undefined ? undefined : { step: current + 1, minutes: next };
}

/**
 * When a step ends. One that passes the end of the study day is due from the start of the day it
 * ends on, so a step of 3 days is due 3 study days later.
 */
function stepDue(now: number, minutes: number, dayEnd: number): number {
  const due = now + Math.round(minutes * MINUTE_MS);
  return due < dayEnd ? due : dayEnd + Math.floor((due - dayEnd) / DAY_MS) * DAY_MS;
}

/**
 * Before 0.5.4 a step of minutes waited until the next study day, and Hard repeated it day after
 * day while the memory grew. Such a card is due later than its step can be. It has waited long
 * enough, so its next Hard, Good or Easy gives days.
 */
function waitedInStep(schedule: CardSchedule, options: DeckOptions): boolean {
  if (schedule.state === 2) return false;
  const { steps, current } = stepsOf(schedule, options);
  // Without steps a card waits less than half a day (`stepAfter`).
  const longest = steps.length
    ? Math.max(steps[current] ?? 0, hardMinutes(steps, current))
    : DAY_MINUTES / 2;
  return schedule.due > schedule.lastReview + longest * MINUTE_MS;
}

/**
 * The least days a passed review gives: those it had, unless the memory is too weak for them. As in
 * Anki, that is decided by the FSRS interval before it is rounded.
 */
function daysKept(interval: number, had: number, longest: number): number {
  const most = interval < 2.5 ? Math.round(interval) : get_fuzz_range(interval, 0, longest).max_ivl;
  return had <= most ? had : 0;
}

/** What each answer makes of the card. FSRS is asked once, so the four buttons share it. */
function answersFor(
  schedule: CardSchedule | undefined,
  now: number,
  ctx: ScheduleContext,
  dayEnd: number,
): (rating: CardRating) => CardSchedule {
  const { options } = ctx;
  const f = schedulerFor(options, ctx.params, ctx.fuzz ?? true);
  const answers = f.repeat(toCard(schedule, now, dayEnd), new Date(now));
  const { w, request_retention } = f.parameters;
  /** The FSRS interval in days, before it is rounded. */
  const intervalOf = (r: CardRating) =>
    intervalAt(answers[r as Grade].card.stability, request_retention, paramsDecay(w));
  const sameDay = (w[17] ?? 0) > 0 && (w[18] ?? 0) > 0;
  const waited = schedule !== undefined && waitedInStep(schedule, options);

  return (rating) => {
    const s: CardSchedule | undefined =
      waited && rating !== 1 ? { ...schedule, state: 2, learningSteps: 0 } : schedule;
    const next = fromCard(answers[rating as Grade].card, now);

    const interval = intervalOf(rating);
    const step = stepAfter(s, rating, options, sameDay && interval < 0.5 ? interval : undefined);
    if (step)
      return {
        ...next,
        state: !s || s.state === 1 ? 1 : 3,
        learningSteps: step.step,
        scheduledDays: 0,
        due: stepDue(now, step.minutes, dayEnd),
      };

    // Hard, Good and Easy of a review are a day apart, and Easy is always a day later than Good.
    const review = s?.state === 2;
    const longest = longestInterval(options);
    const had = review && rating !== 1 ? Math.round(s.scheduledDays) : 0;
    let days = 0;
    for (let r = Math.min(rating, review ? 2 : 3) as CardRating; r <= rating; r++) {
      const own = answers[r as Grade].card.scheduled_days;
      days = Math.min(longest, Math.max(own, daysKept(intervalOf(r), had, longest), days + 1));
    }
    return { ...next, scheduledDays: days, due: now + days * DAY_MS };
  };
}

/**
 * The card after one answer. `schedule` undefined is a new card.
 *
 * @param dayEnd when the next study day starts where the answer was given. A saved answer keeps it
 *   (`notBefore`), and a replay passes that one, so it counts the same days in every time zone.
 */
export function answerCard(
  schedule: CardSchedule | undefined,
  rating: CardRating,
  now: number,
  ctx: ScheduleContext,
  dayEnd: number = nextStudyDayStart(now),
): CardSchedule {
  return answersFor(schedule, now, ctx, dayEnd)(rating);
}

/**
 * A card that left its steps is due at the earliest when the next study day starts (`earliest`).
 * The answer keeps that time, as the day starts at another moment in another time zone. Without one
 * the due stays as it is. A card in its steps comes back when its step ends, within the day.
 */
export function cardNotBefore(schedule: CardSchedule, earliest: number | undefined): CardSchedule {
  return earliest === undefined || schedule.state !== 2 || schedule.due >= earliest
    ? schedule
    : { ...schedule, due: earliest };
}

/**
 * When the learning or relearning step of a missed card ends, for its one return in the same
 * Review run. Undefined for a card with no step to wait for.
 */
export function retryDue(schedule: CardSchedule, options: DeckOptions): number | undefined {
  if (schedule.state === 2) return undefined;
  const steps = schedule.state === 3 ? options.relearningSteps : options.learningSteps;
  const step = steps[schedule.learningSteps];
  if (step === undefined) return undefined;
  return schedule.lastReview + Math.max(1, Math.round(step)) * 60_000;
}

/** What each button would do now: the next schedule per rating (`answerCard`). */
export function previewCard(
  schedule: CardSchedule | undefined,
  now: number,
  ctx: ScheduleContext,
  dayEnd: number = nextStudyDayStart(now),
): Record<CardRating, CardSchedule> {
  const after = answersFor(schedule, now, ctx, dayEnd);
  return { 1: after(1), 2: after(2), 3: after(3), 4: after(4) };
}

/** "1m", "10m", "3h", "4d", "2mo", "1.5y": the gap between now and a due time. */
export function formatInterval(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = ms / DAY_MS;
  if (d < 30.5) return `${Math.round(d)}d`;
  if (d < 365) return `${Math.round(d / 30.4)}mo`;
  const y = d / 365;
  return `${y < 10 ? Math.round(y * 10) / 10 : Math.round(y)}y`;
}

/**
 * The wait an answer gives, for a button or a list: the time to `due` within the study day, and
 * whole study days after it. So a card due when the next day starts says 1d.
 */
export function formatWait(
  due: number,
  at: number,
  dayEnd: number = nextStudyDayStart(at),
): string {
  const days = due < dayEnd ? 0 : Math.floor((due - dayEnd) / DAY_MS) + 1;
  return formatInterval(Math.max(due - at, days * DAY_MS));
}

/**
 * Replay a card's review history (oldest first) to its memory state. Manual changes are not
 * answers and are skipped, except a reset (a manual entry after which the card was new again),
 * which starts the card over. Returns undefined when nothing was answered.
 */
export function replayReviews(
  reviews: readonly CardReview[],
  ctx: ScheduleContext,
): CardSchedule | undefined {
  let s: CardSchedule | undefined;
  const sorted = [...reviews].sort((a, b) => a.at - b.at);
  for (const r of sorted) {
    if (r.rating === 0) {
      if (r.kind === "manual" && s && isReset(r, sorted)) s = undefined;
      continue;
    }
    s = answerCard(s, r.rating, r.at, { ...ctx, fuzz: false }, r.notBefore);
  }
  return s;
}

/** A manual entry followed only by learning answers (or nothing) is a reset to new. */
function isReset(entry: CardReview, sorted: readonly CardReview[]): boolean {
  const next = sorted.find((r) => r.at > entry.at && r.rating !== 0);
  return next !== undefined && next.kind === "learn";
}

/**
 * A card's memory for the learner model, read like an Anki card with FSRS on: stability, the
 * time of the last answer and the parameter set's decay.
 */
export function scheduleMemory(
  schedule:
    Pick<CardSchedule, "state" | "scheduledDays" | "due" | "lastReview" | "stability"> | undefined,
  decay: number,
  suspended = false,
): CardMemory {
  if (!schedule) return { intervalDays: 0, isNew: true };
  const intervalDays =
    schedule.state === 2
      ? Math.max(0.01, schedule.scheduledDays)
      : Math.max(0.01, (schedule.due - schedule.lastReview) / DAY_MS);
  const memory: CardMemory = {
    intervalDays,
    stabilityDays: schedule.stability,
    lastReviewMs: schedule.lastReview,
    decay,
  };
  if (suspended) memory.suspended = true;
  return memory;
}

/**
 * A schedule for a card reviewed in Anki whose history is missing (for example a card whose
 * due date was set by hand): stability from its interval, middling difficulty.
 */
export function scheduleFromInterval(
  intervalDays: number,
  due: number,
  lastReview: number,
): CardSchedule {
  const days = Math.max(1, intervalDays);
  return {
    due,
    stability: days,
    difficulty: 5,
    scheduledDays: Math.round(days),
    learningSteps: 0,
    reps: 1,
    lapses: 0,
    state: 2,
    lastReview,
  };
}

/**
 * The rule of "I know it": the mark beside the card as it is never brings the card back sooner
 * than it was due, and never weakens its memory.
 */
export function neverSooner(prev: CardSchedule | undefined, mark: CardSchedule): CardSchedule {
  if (!prev) return mark;
  const due = Math.max(prev.due, mark.due);
  const lastReview = Math.max(prev.lastReview, mark.lastReview);
  return {
    ...mark,
    due,
    lastReview,
    scheduledDays: Math.round((due - lastReview) / DAY_MS),
    stability: Math.max(prev.stability, mark.stability),
    difficulty: prev.difficulty,
    reps: prev.reps + 1,
    lapses: prev.lapses,
  };
}

/**
 * Give a card a mature interval (Mark known): due in 21–35 days, stability to match, as if it
 * had been answered Good now. A card due later than that keeps its date (`neverSooner`).
 */
export function knownSchedule(
  prev: CardSchedule | undefined,
  now: number,
  random: () => number = Math.random,
): CardSchedule {
  const days = 21 + Math.floor(random() * 15);
  return neverSooner(prev, {
    due: now + days * DAY_MS,
    stability: days,
    difficulty: 5,
    scheduledDays: days,
    learningSteps: 0,
    reps: 1,
    lapses: 0,
    state: 2,
    lastReview: now,
  });
}
