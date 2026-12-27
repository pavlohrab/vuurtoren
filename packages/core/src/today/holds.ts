/** What a lesson of Today holds, and the lines that say it. */
import { parseRef } from "./refs.js";
import type { ItemRef, StopLevel } from "./types.js";

export interface LessonHolds {
  cards: number;
  newWords: number;
  exercises: number;
  checks: number;
  grammar: number;
  /** Absent when it holds none. */
  sentences?: number;
  /** The stop the new words come from. */
  from: StopLevel | null;
}

const COUNTED = {
  c: "cards",
  n: "newWords",
  x: "exercises",
  k: "checks",
  g: "grammar",
  s: "sentences",
} as const;

/** `from` is the stop when there is a new word and every new word is in `levelWords`. */
export function lessonHolds(
  refs: readonly ItemRef[],
  from?: { stop: StopLevel; levelWords: ReadonlySet<string> },
): LessonHolds {
  const holds: LessonHolds = {
    cards: 0,
    newWords: 0,
    exercises: 0,
    checks: 0,
    grammar: 0,
    from: null,
  };
  let ofLevel = true;
  for (const r of refs) {
    const p = parseRef(r);
    const what = COUNTED[p.type];
    holds[what] = (holds[what] ?? 0) + 1;
    if (p.type === "n") ofLevel &&= from?.levelWords.has(p.key) ?? false;
  }
  if (from && holds.newWords > 0 && ofLevel) holds.from = from.stop;
  return holds;
}

/** What a part of the day holds: its due words and checks are all flashcards. */
export function partHolds(...of: Parameters<typeof lessonHolds>): LessonHolds {
  const holds = lessonHolds(...of);
  const cards = holds.cards + holds.exercises + holds.checks;
  return { ...holds, cards, exercises: 0, checks: 0 };
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const listed = (parts: readonly string[]) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;

/** The parts of a lesson's line; `card` says what the cards are. */
function partsOf(h: LessonHolds, card: (n: number) => string): string {
  return listed(
    [
      h.cards ? card(h.cards) : "",
      h.newWords ? count(h.newWords, "new word") + (h.from ? ` from ${h.from}` : "") : "",
      h.exercises ? count(h.exercises, "exercise") : "",
      h.checks ? count(h.checks, "check") : "",
      h.sentences ? count(h.sentences, "sentence") : "",
      h.grammar ? count(h.grammar, "grammar exercise") : "",
    ].filter(Boolean),
  );
}

/** "2 cards that are due and 10 new words from A2". */
export const holdsLine = (h: LessonHolds): string =>
  partsOf(h, (n) => `${count(n, "card")} that ${n === 1 ? "is" : "are"} due`);

/** "49 cards and 10 new words", "7 sentences and 6 grammar exercises". */
export const partLine = (h: LessonHolds): string =>
  partsOf({ ...h, from: null }, (n) => count(n, "card"));

/** The row of a step in the opened list. `total` also has its cards that only Review can ask. */
export function stepLine(
  h: LessonHolds,
  p: { total?: number; done: number; lessons: number; lessonsLeft: number },
): string {
  const inLessons = h.cards + h.newWords + h.exercises + h.checks + h.grammar;
  const total = p.total ?? inLessons;
  const grammar = total > 0 && total === h.grammar;
  if (p.done >= total) return grammar ? `${total} of ${total} exercises done` : `All ${total} done`;
  if (p.done > 0) {
    const lessons = p.lessonsLeft ? `, ${count(p.lessonsLeft, "lesson")}` : "";
    return `${p.done} of ${total} done${lessons}`;
  }
  const cards = h.cards + total - inLessons;
  const holds = grammar ? count(total, "exercise") : partLine({ ...h, cards });
  return p.lessons ? `${holds}, ${count(p.lessons, "lesson")}` : holds;
}
