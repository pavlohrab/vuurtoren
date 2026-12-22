import { describe, expect, it } from "vitest";
import {
  isDone,
  lessonCount,
  lessonSlots,
  minutesFor,
  nextLesson,
  planProgress,
} from "./progress.js";
import { parseRef, ref } from "./refs.js";
import type { DayPlan, DoneFacts, ItemRef } from "./types.js";

const DAY = new Date(2026, 11, 22, 4).getTime();
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

const normalDay: DayPlan = {
  day: DAY,
  dayEnd: DAY + 86_400_000,
  stop: "A2",
  steps: [
    {
      kind: "words",
      items: [
        ...range(30).map((i) => ref.card(100 + i)),
        ...range(10).map((i) => ref.newWord(`new${i}`)),
      ],
    },
    {
      kind: "extra",
      items: range(8).map((i) => ref.grammar("separable-verbs", i)),
      extra: { kind: "grammar", topic: "separable-verbs" },
    },
  ],
  spread: 0,
  newWordsPaused: false,
};

const ankiDay: DayPlan = {
  ...normalDay,
  steps: [
    { kind: "words", items: range(10).map((i) => ref.newWord(`anki${i}`)) },
    { kind: "exercises", items: range(14).map((i) => ref.item(`word${i}`, "recall")) },
  ],
};

const none: DoneFacts = {
  items: new Set(),
  keys: new Set(),
  cards: new Set(),
  planRefs: new Set(),
};

function factsWith(...refs: ItemRef[]): DoneFacts {
  const items = new Set<string>();
  const keys = new Set<string>();
  const cards = new Set<number>();
  const planRefs = new Set<ItemRef>();
  for (const r of refs) {
    const p = parseRef(r);
    if (p.type === "x") items.add(`${p.key}\u0000${p.skill}`);
    else if (p.type === "c") cards.add(p.cardId);
    else if (p.type === "g") planRefs.add(r);
    else keys.add(p.key);
  }
  return { items, keys, cards, planRefs };
}

describe("today's progress", () => {
  it("normal day is 48 items in 5 lessons", () => {
    const p = planProgress(normalDay, none, 10);
    expect([p.total, p.lessons, p.left]).toEqual([48, 5, 48]);
    expect([minutesFor(48), minutesFor(10), minutesFor(80), minutesFor(43)]).toEqual([
      24, 5, 40, 22,
    ]);
  });
  it("lessonCount follows the slot rule", () => {
    expect([0, 9, 14, 15, 21, 36, 80].map((n) => lessonCount(n, 10))).toEqual([
      0, 1, 1, 2, 2, 4, 8,
    ]);
    expect(lessonCount(8, 5)).toBe(2);
  });
  it("the extra is lesson 2", () => {
    const slots = lessonSlots(normalDay, 10);
    expect(slots.map((s) => [s.step, s.refs.length])).toEqual([
      ["words", 10],
      ["extra", 8],
      ["words", 10],
      ["words", 10],
      ["words", 10],
    ]);
    const n = nextLesson(normalDay, factsWith(...slots[0]!.refs), 10)!;
    expect([n.step, n.index, n.of]).toEqual(["extra", 2, 5]);
  });
  it("only an extra is lesson 1", () => {
    const onlyExtra = { ...normalDay, steps: [normalDay.steps[1]!] };
    expect(nextLesson(onlyExtra, none, 10)).toMatchObject({ step: "extra", index: 1, of: 1 });
  });
  it("halfway: 32 of 48, 2 lessons left, lesson 4 with 6 refs", () => {
    const s = lessonSlots(normalDay, 10);
    const f = factsWith(...s[0]!.refs, ...s[1]!.refs, ...s[2]!.refs, ...s[3]!.refs.slice(0, 4));
    expect(planProgress(normalDay, f, 10)).toMatchObject({ done: 32, lessonsLeft: 2 });
    expect(nextLesson(normalDay, f, 10)).toMatchObject({ index: 4, planned: 10 });
    expect(nextLesson(normalDay, f, 10)!.refs).toHaveLength(6);
  });
  it("anki day is 2 lessons, the 14 exercises one lesson of 14", () => {
    expect(lessonSlots(ankiDay, 10).map((s) => [s.step, s.refs.length])).toEqual([
      ["words", 10],
      ["exercises", 14],
    ]);
  });
  it("lesson size 20 makes the normal day 3 lessons", () => {
    expect(planProgress(normalDay, none, 20).lessons).toBe(3);
  });
  it("g: refs are done by planRefs, not by a count", () => {
    const f = {
      ...none,
      planRefs: new Set([ref.grammar("separable-verbs", 0), ref.grammar("separable-verbs", 5)]),
    };
    expect([0, 1, 5].map((i) => isDone(ref.grammar("separable-verbs", i), f))).toEqual([
      true,
      false,
      true,
    ]);
  });
  it("answers out of order still find the first open slot", () => {
    const s = lessonSlots(normalDay, 10);
    const f = factsWith(...s[0]!.refs, ...s[3]!.refs);
    expect(nextLesson(normalDay, f, 10)).toMatchObject({ step: "extra", index: 2 });
    expect(planProgress(normalDay, f, 10).lessonsLeft).toBe(3);
  });
  it("finished when every item is done, null next lesson", () => {
    const all = factsWith(...normalDay.steps.flatMap((x) => x.items));
    expect(planProgress(normalDay, all, 10)).toMatchObject({ finished: true, left: 0 });
    expect(nextLesson(normalDay, all, 10)).toBeNull();
  });
});
