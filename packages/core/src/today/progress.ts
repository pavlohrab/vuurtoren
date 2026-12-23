import { parseRef } from "./refs.js";
import type { DayPlan, DoneFacts, ItemRef, PlanStep, StepKind } from "./types.js";

/** Done rules of spec 5.5, read against the facts of the plan's window. */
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

/** A grammar topic is one lesson at every lesson size. */
function stepLessons(step: PlanStep, size: number): number {
  return step.kind === "grammar" ? 1 : lessonCount(step.items.length, size);
}

function stepSlots(step: PlanStep, size: number): LessonSlot[] {
  const { kind, items } = step;
  const count = stepLessons(step, size);
  return Array.from({ length: count }, (_, i) => ({
    step: kind,
    refs: items.slice(i * size, i === count - 1 ? items.length : (i + 1) * size),
  }));
}

/** The day's lessons in lesson order: one of words and one of grammar in turn, words first. */
export function lessonSlots(plan: DayPlan, size: number): LessonSlot[] {
  const slotsOf = (steps: PlanStep[]) => steps.flatMap((s) => stepSlots(s, size));
  const words = slotsOf(plan.steps.filter((s) => s.kind !== "grammar"));
  const grammar = slotsOf(plan.steps.filter((s) => s.kind === "grammar"));
  const turns = Array.from({ length: Math.max(words.length, grammar.length) }, (_, i) => i);
  return turns.flatMap((i) => [...words.slice(i, i + 1), ...grammar.slice(i, i + 1)]);
}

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

export function planProgress(plan: DayPlan, facts: DoneFacts, size: number): PlanProgress {
  const steps = plan.steps.map((s) => ({
    kind: s.kind,
    total: s.items.length,
    done: s.items.filter((r) => isDone(r, facts)).length,
    lessons: stepLessons(s, size),
  }));
  const total = steps.reduce((a, s) => a + s.total, 0);
  const done = steps.reduce((a, s) => a + s.done, 0);
  const slots = lessonSlots(plan, size);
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
  /** The slot's undone refs, each once (a merge of two words can leave a ref twice). */
  refs: ItemRef[];
  /** 1-based, in lesson order. */
  index: number;
  of: number;
  /** The slot's size, for "{k} of {n}". */
  planned: number;
}

/** The lessons with an undone item, in lesson order; none when the day is done. */
export function openLessons(plan: DayPlan, facts: DoneFacts, size: number): NextLesson[] {
  const slots = lessonSlots(plan, size);
  return slots.flatMap((slot, i) => {
    const refs = [...new Set(slot.refs)].filter((r) => !isDone(r, facts));
    if (refs.length === 0) return [];
    return [{ step: slot.step, refs, index: i + 1, of: slots.length, planned: slot.refs.length }];
  });
}

/** The first slot in lesson order with an undone item, or null when the day is done. */
export function nextLesson(plan: DayPlan, facts: DoneFacts, size: number): NextLesson | null {
  return openLessons(plan, facts, size)[0] ?? null;
}
