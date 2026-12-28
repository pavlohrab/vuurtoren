import { type LessonHolds, partHolds } from "./holds.js";
import { CARD_PACE_START } from "./minutes.js";
import { parseRef } from "./refs.js";
import type { DayPlan, DoneFacts, ItemRef, StepKind, StopLevel } from "./types.js";

/** When an item is done, read against the facts of the plan's window. */
export function isDone(r: ItemRef, facts: DoneFacts): boolean {
  if (facts.inStep?.has(r)) return false;
  const p = parseRef(r);
  switch (p.type) {
    case "x":
      return facts.items.has(`${p.key}\u0000${p.skill}`);
    case "c":
      return facts.cards.has(p.cardId);
    case "g":
    case "s":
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

/** A run of flashcards, or one lesson of sentences and grammar. */
export interface PartSlot {
  step: "cards" | "lesson";
  refs: ItemRef[];
  /** The round it is in, from 1. Absent on a day without rounds. */
  round?: number;
}

/** How the day is cut into parts. It never changes what the list holds. */
export interface PartOptions {
  /** The setting: rounds of about 20 flashcards with a few exercises, instead of one run and then the rest. */
  mixRounds?: boolean;
}

/** Flashcards in a round, about. */
const ROUND_CARDS = 20;

/** `list` in `n` runs of the same length, in its order; the first ones are one longer when needed. */
function evenly<T>(list: readonly T[], n: number): T[][] {
  const at = (i: number) => i * Math.floor(list.length / n) + Math.min(i, list.length % n);
  return Array.from({ length: n }, (_, i) => list.slice(at(i), at(i + 1)));
}

/**
 * The parts of the day in their order: the flashcards, then up to `size` sentences with a grammar
 * lesson after them, as often as the list has them. A list of 0.5.2 has its words as flashcards.
 * Cards that only Review can ask are flashcards like the others.
 */
export function partSlots(
  plan: DayPlan,
  size: number,
  not: NotInLessons = {},
  { mixRounds = false }: PartOptions = {},
): PartSlot[] {
  const steps = eachOnce(plan);
  const of = (kind: StepKind) => steps.filter((s) => s.kind === kind).map((s) => s.items);
  const asked = (items: readonly (ItemRef | null)[]) =>
    items.flatMap((r) => (r === null || not.out?.has(r) ? [] : [r]));
  const words = of("words").flat();
  const sentences = of("sentences").flat();
  const grammar = of("grammar");
  const rounds = mixRounds ? Math.round(words.length / ROUND_CARDS) : 1;
  // Cut before anything is left out, so that no item moves to another part.
  const parts: PartSlot[] =
    rounds > 1
      ? inRounds(words, sentences, grammar, { rounds, size }).flatMap(({ cards, lesson }, i) => [
          { step: "cards", refs: asked(cards), round: i + 1 },
          { step: "lesson", refs: asked(lesson), round: i + 1 },
        ])
      : [
          { step: "cards", refs: asked(words) },
          ...Array.from(
            { length: Math.max(Math.ceil(sentences.length / size), grammar.length) },
            (_, i): PartSlot => ({
              step: "lesson",
              refs: asked([...sentences.slice(i * size, (i + 1) * size), ...(grammar[i] ?? [])]),
            }),
          ),
        ];
  return parts.filter((p) => p.refs.length > 0);
}

/**
 * The cards in even runs, and the sentences and then the grammar topics spread over them. A round
 * has at most `size` sentences and one topic. What needs more rounds than the cards have comes in
 * rounds without cards at the end.
 */
function inRounds<T>(
  words: readonly T[],
  sentences: readonly T[],
  grammar: readonly (readonly T[])[],
  o: { rounds: number; size: number },
): { cards: T[]; lesson: T[] }[] {
  const least = Math.ceil(sentences.length / o.size);
  const all = Math.max(o.rounds, least, grammar.length);
  // The topics have the rounds after the sentences, for as far as there are rounds enough.
  const free = all - grammar.length;
  const runs = Math.min(sentences.length, Math.max(least, free > 0 ? free : all));
  const topicsFrom = Math.min(runs, free);
  const cards = evenly(words, o.rounds);
  const places = runs > 0 ? evenly(sentences, runs) : [];
  return Array.from({ length: all }, (_, i) => ({
    cards: cards[i] ?? [],
    lesson: [...(places[i] ?? []), ...(grammar[i - topicsFrom] ?? [])],
  }));
}

export interface DayPart {
  kind: PartSlot["step"];
  total: number;
  done: number;
  /** About how long the whole part takes, and what is left of it. */
  seconds: number;
  secondsLeft: number;
  holds: LessonHolds;
  /** What is still open of it. */
  left: LessonHolds;
  /** As in `PartSlot`. */
  round?: number;
}

/** The parts of the day as Today shows them. `from` tells whether the new words are of the stop. */
export function dayParts(
  plan: DayPlan,
  facts: DoneFacts,
  size: number,
  not: NotInLessons = {},
  from?: { stop: StopLevel; levelWords: ReadonlySet<string> },
  opts?: PartOptions,
): DayPart[] {
  return partSlots(plan, size, not, opts).map(({ step, refs, round }) => {
    const open = refs.filter((r) => !isDone(r, facts));
    const done = refs.length - open.length;
    const pace = step === "cards" ? (plan.cardPace ?? CARD_PACE_START) : plan.pace;
    return {
      kind: step,
      total: refs.length,
      done,
      seconds: refs.length * pace,
      secondsLeft: open.length * pace,
      holds: partHolds(refs, from),
      left: partHolds(open, from),
      ...(round !== undefined && { round }),
    };
  });
}

/** The place in the plan of a lesson's step. A day can have more than one step of a kind. */
export const stepOfLesson = (plan: DayPlan, { refs }: Pick<LessonSlot, "refs">): number =>
  plan.steps.findIndex((s) => s.items.includes(refs[0]!));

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

/** `slots` are what `lessons` and `lessonsLeft` count: the lessons of 0.5.2, or the day's parts. */
export function planProgress(
  plan: DayPlan,
  facts: DoneFacts,
  size: number,
  not: NotInLessons = {},
  slots: readonly (LessonSlot | PartSlot)[] = lessonSlots(plan, size, not),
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
  step: StepKind | PartSlot["step"];
  /** The slot's undone refs. */
  refs: ItemRef[];
  /** 1-based, in lesson order. */
  index: number;
  of: number;
  /** The slot's size, for "{k} of {n}". */
  planned: number;
}

/** The lessons with an undone item, in lesson order; none when the day is done. `slots` as above. */
export function openLessons(
  plan: DayPlan,
  facts: DoneFacts,
  size: number,
  not: NotInLessons = {},
  slots: readonly (LessonSlot | PartSlot)[] = lessonSlots(plan, size, not),
): NextLesson[] {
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
