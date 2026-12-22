import { parseRef, SECONDS_PER_ITEM } from "./refs.js";
import type { DayPlan, DoneFacts, ItemRef, StepKind } from "./types.js";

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

export interface LessonSlot {
  step: StepKind;
  refs: ItemRef[];
}

function stepSlots(step: StepKind, items: ItemRef[], size: number): LessonSlot[] {
  const count = lessonCount(items.length, size);
  return Array.from({ length: count }, (_, i) => ({
    step,
    refs: items.slice(i * size, i === count - 1 ? items.length : (i + 1) * size),
  }));
}

/** The day's lessons in lesson order: the extra's slots come right after the first slot. */
export function lessonSlots(plan: DayPlan, size: number): LessonSlot[] {
  const main: LessonSlot[] = [];
  const extra: LessonSlot[] = [];
  for (const s of plan.steps) {
    (s.kind === "extra" ? extra : main).push(...stepSlots(s.kind, s.items, size));
  }
  return [...main.slice(0, 1), ...extra, ...main.slice(1)];
}

export function minutesFor(items: number): number {
  return Math.round((items * SECONDS_PER_ITEM) / 60);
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
    lessons: lessonCount(s.items.length, size),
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
  /** The slot's undone refs. */
  refs: ItemRef[];
  /** 1-based, in lesson order. */
  index: number;
  of: number;
  /** The slot's size, for "{k} of {n}". */
  planned: number;
}

/** The first slot in lesson order with an undone item, or null when the day is done. */
export function nextLesson(plan: DayPlan, facts: DoneFacts, size: number): NextLesson | null {
  const slots = lessonSlots(plan, size);
  for (const [i, slot] of slots.entries()) {
    const refs = slot.refs.filter((r) => !isDone(r, facts));
    if (refs.length > 0) {
      return { step: slot.step, refs, index: i + 1, of: slots.length, planned: slot.refs.length };
    }
  }
  return null;
}
