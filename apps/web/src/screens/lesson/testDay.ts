/** A day as the services give it, for tests of the ends: parts, the one that is next, and the rest. */
import type { TodayView } from "../../services/types.js";

type Part = TodayView["parts"][number];
const HOLDS = {
  cards: 0,
  newWords: 0,
  exercises: 0,
  checks: 0,
  grammar: 0,
  sentences: 0,
  from: null,
};

/** A part of `total` items, `done` of them done. An item takes 12 seconds as a card, else 40. */
function part(kind: Part["kind"], holds: Partial<Part["holds"]>, done = 0, round?: number): Part {
  const all = { ...HOLDS, ...holds };
  const total = all.cards + all.newWords + all.sentences + all.grammar;
  const pace = kind === "cards" ? 12 : 40;
  return {
    kind,
    total,
    done,
    seconds: total * pace,
    secondsLeft: (total - done) * pace,
    holds: all,
    left: done === 0 ? all : { ...HOLDS, ...(kind === "cards" ? { cards: total - done } : {}) },
    ...(round === undefined ? {} : { round }),
  };
}

export const cards = (n: number, done = 0, round?: number) =>
  part("cards", { cards: n }, done, round);
export const lesson = (sentences: number, grammar = 0, done = 0, round?: number) =>
  part("lesson", { sentences, grammar }, done, round);

/** The day of these parts. The first open one is next. */
export function dayOf(parts: Part[], more: Partial<TodayView> = {}): TodayView {
  const at = parts.findIndex((p) => p.done < p.total);
  const open = parts[at];
  const total = parts.reduce((n, p) => n + p.total, 0);
  const done = parts.reduce((n, p) => n + p.done, 0);
  return {
    plan: { day: 0, dayEnd: 0, steps: [], minutes: 20, pace: 40 } as never,
    progress: {
      total,
      done,
      left: total - done,
      finished: !open,
      lessons: parts.length,
      lessonsLeft: parts.filter((p) => p.done < p.total).length,
      steps: [],
    },
    counting: false,
    size: 10,
    minutes: 20,
    minutesLeft: open ? 5 : 0,
    stepNames: [],
    spentMinutes: 20,
    holds: parts.map((p) => p.holds),
    lessonSteps: parts.map(() => 0),
    parts,
    next: !open
      ? null
      : open.kind === "cards"
        ? { review: open.total - open.done }
        : { index: at + 1, of: parts.length, left: open.total - open.done, done: open.done },
    ...more,
  };
}
