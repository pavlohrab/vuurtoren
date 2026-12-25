import { parseRef } from "./refs.js";
import type { DayPlan, DoneFacts, ItemRef, StepKind } from "./types.js";

/** When an item is done, read against the facts of the plan's window. */
export function isDone(r: ItemRef, facts: DoneFacts): boolean {
  const p = parseRef(r);
  switch (p.type) {
    case "x":
      return facts.items.has(`${p.key}\u0000${p.skill}`);
    case "c":
      return facts.cards.has(p.cardId);
    case "g":
      return facts.planRefs.has(r);
    case "n":
      return facts.keys.has(p.key) || facts.marked.has(p.key);
    default:
      return facts.keys.has(p.key);
  }
}

/**
 * Lessons in a step of n items at lesson size s (S26): q slots of s, and a remainder of at
 * least half a lesson is a slot of its own, else it joins the last slot.
 */
export function lessonCount(n: number, size: number): number {
  if (n === 0) return 0;
  if (n < size) return 1;
  return Math.floor(n / size) + (2 * (n % size) >= size ? 1 : 0);
}

/** Items in the first lesson of a step of n items. */
export function firstLessonSize(n: number, size: number): number {
  return lessonCount(n, size) > 1 ? size : n;
}

export interface LessonSlot {
  step: StepKind;
  refs: ItemRef[];
}

/** Items of the plan that no lesson asks. */
export interface NotInLessons {
  /** No exercise stands for them, so they are in no number. */
  out?: ReadonlySet<ItemRef>;
  /** Cards that only Review can ask: in the day's count. */
  review?: ReadonlySet<ItemRef>;
}

/** A step with null in the places of refs that stand earlier in the plan. */
interface OnceStep {
  kind: StepKind;
  items: (ItemRef | null)[];
}

/**
 * The steps with each ref once. A merge of two words can leave a ref twice, which is one item. Its
 * second place stays empty, so that no other item moves to another lesson.
 */
function eachOnce(plan: DayPlan): OnceStep[] {
  const seen = new Set<ItemRef>();
  const once = (r: ItemRef) => (seen.has(r) ? null : (seen.add(r), r));
  return plan.steps.map(({ kind, items }) => ({ kind, items: items.map(once) }));
}

/** A grammar topic is one lesson at every lesson size. A lesson with nothing to ask is none. */
function stepSlots(step: OnceStep, size: number, not: NotInLessons): LessonSlot[] {
  const { kind, items } = step;
  const count = kind === "grammar" ? 1 : lessonCount(items.length, size);
  // Cut before anything is left out, so that no item moves to another lesson.
  return Array.from({ length: count }, (_, i) => ({
    step: kind,
    refs: items
      .slice(i * size, i === count - 1 ? items.length : (i + 1) * size)
      .flatMap((r) => (r === null || not.out?.has(r) || not.review?.has(r) ? [] : [r])),
  })).filter((s) => s.refs.length > 0);
}

/** The day's lessons in lesson order: one of words and one of grammar in turn, words first. */
export function lessonSlots(plan: DayPlan, size: number, not: NotInLessons = {}): LessonSlot[] {
  const steps = eachOnce(plan);
  const slotsOf = (some: OnceStep[]) => some.flatMap((s) => stepSlots(s, size, not));
  const words = slotsOf(steps.filter((s) => s.kind !== "grammar"));
  const grammar = slotsOf(steps.filter((s) => s.kind === "grammar"));
  const turns = Array.from({ length: Math.max(words.length, grammar.length) }, (_, i) => i);
  return turns.flatMap((i) => [...words.slice(i, i + 1), ...grammar.slice(i, i + 1)]);
}

/** The place in the plan of a lesson's step. A day can have more than one step of a kind. */
export const stepOfLesson = (plan: DayPlan, { step, refs }: LessonSlot): number =>
  plan.steps.findIndex((s) => s.kind === step && s.items.includes(refs[0]!));

/** The minutes answers took, each counted as at most a minute. */
export function measuredMinutes(ms: readonly number[]): number {
  return Math.round(ms.reduce((sum, m) => sum + Math.min(m, 60_000), 0) / 60_000);
}

/** Minutes for `items` at `pace` seconds an item, at least 1 when there are any. */
export function minutesFor(items: number, pace: number): number {
  return items ? Math.max(1, Math.round((items * pace) / 60)) : 0;
}

export interface StepProgress {
  kind: StepKind;
  total: number;
  done: number;
  lessons: number;
}

export interface PlanProgress {
  total: number;
  done: number;
  left: number;
  finished: boolean;
  lessons: number;
  /** Slots with an undone item. */
  lessonsLeft: number;
  /** In step order. */
  steps: StepProgress[];
}

export function planProgress(
  plan: DayPlan,
  facts: DoneFacts,
  size: number,
  not: NotInLessons = {},
): PlanProgress {
  const steps = eachOnce(plan).map((s) => {
    const items = s.items.flatMap((r) => (r === null || not.out?.has(r) ? [] : [r]));
    return {
      kind: s.kind,
      total: items.length,
      done: items.filter((r) => isDone(r, facts)).length,
      lessons: stepSlots(s, size, not).length,
    };
  });
  const total = steps.reduce((a, s) => a + s.total, 0);
  const done = steps.reduce((a, s) => a + s.done, 0);
  const slots = lessonSlots(plan, size, not);
  return {
    total,
    done,
    left: total - done,
    finished: done === total,
    lessons: slots.length,
    lessonsLeft: slots.filter((s) => s.refs.some((r) => !isDone(r, facts))).length,
    steps,
  };
}

export interface NextLesson {
  step: StepKind;
  /** The slot's undone refs. */
  refs: ItemRef[];
  /** 1-based, in lesson order. */
  index: number;
  of: number;
  /** The slot's size, for "{k} of {n}". */
  planned: number;
}

/** The lessons with an undone item, in lesson order; none when the day is done. */
export function openLessons(
  plan: DayPlan,
  facts: DoneFacts,
  size: number,
  not: NotInLessons = {},
): NextLesson[] {
  const slots = lessonSlots(plan, size, not);
  return slots.flatMap((slot, i) => {
    const refs = slot.refs.filter((r) => !isDone(r, facts));
    if (refs.length === 0) return [];
    return [{ step: slot.step, refs, index: i + 1, of: slots.length, planned: slot.refs.length }];
  });
}

/** The first slot in lesson order with an undone item, or null when the day is done. */
export function nextLesson(plan: DayPlan, facts: DoneFacts, size: number): NextLesson | null {
  return openLessons(plan, facts, size)[0] ?? null;
}
