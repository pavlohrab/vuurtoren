import { describe, expect, it } from "vitest";
import {
  isDone,
  lessonCount,
  lessonSlots,
  minutesFor,
  nextLesson,
  openLessons,
  planProgress,
  measuredMinutes,
} from "./progress.js";
import { parseRef, ref } from "./refs.js";
import type { DayPlan, DoneFacts, ItemRef } from "./types.js";

const DAY = new Date(2026, 11, 22, 4).getTime();
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** A plan with `words` cards and one grammar step per entry of `grammar`, each on its own topic. */
const planOf = (o: { words: number; grammar: number[] }): DayPlan => ({
  day: DAY,
  dayEnd: DAY + 86_400_000,
  stop: "A2",
  minutes: 20,
  pace: 30,
  steps: [
    ...(o.words > 0
      ? [{ kind: "words" as const, items: range(o.words).map((i) => ref.card(i)) }]
      : []),
    ...o.grammar.map((n, t) => ({
      kind: "grammar" as const,
      topic: `topic${t}`,
      items: range(n).map((i) => ref.grammar(`topic${t}`, i)),
    })),
  ],
  spread: 0,
  grammarSaved: 0,
});
/** 32 words and 8 grammar exercises. */
const normalDay = planOf({ words: 32, grammar: [8] });
const sizes = (p: DayPlan, size: number) =>
  lessonSlots(p, size).map((s) => [s.step, s.refs.length]);

const none: DoneFacts = {
  items: new Set(),
  keys: new Set(),
  cards: new Set(),
  planRefs: new Set(),
  marked: new Set(),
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
  return { items, keys, cards, planRefs, marked: new Set() };
}

describe("today's progress", () => {
  it("a mark does a new word, and nothing else", () => {
    const facts: DoneFacts = { ...none, marked: new Set(["kat"]) };
    const refs = [
      ref.newWord("kat"),
      ref.newWord("huis"),
      ref.item("kat", "recall"),
      ref.known("kat"),
    ];
    expect(refs.map((r) => isDone(r, facts))).toEqual([true, false, false, false]);
  });

  it("normal day is 40 items in 4 lessons", () => {
    const p = planProgress(normalDay, none, 10);
    expect([p.total, p.lessons, p.left]).toEqual([40, 4, 40]);
    expect(p.steps.map((s) => [s.kind, s.total, s.lessons])).toEqual([
      ["words", 32, 3],
      ["grammar", 8, 1],
    ]);
  });
  it("minutes follow the pace, and are at least 1 for any item", () => {
    expect([minutesFor(40, 30), minutesFor(40, 24), minutesFor(1, 15), minutesFor(0, 30)]).toEqual([
      20, 16, 1, 0,
    ]);
  });
  it("lessonCount follows the slot rule", () => {
    expect([0, 9, 14, 15, 21, 36, 80].map((n) => lessonCount(n, 10))).toEqual([
      0, 1, 1, 2, 2, 4, 8,
    ]);
    expect(lessonCount(8, 5)).toBe(2);
  });
  it("grammar is lesson 2, a second topic lesson 4", () => {
    expect(sizes(planOf({ words: 32, grammar: [8, 6] }), 10)).toEqual([
      ["words", 10],
      ["grammar", 8],
      ["words", 10],
      ["grammar", 6],
      ["words", 12],
    ]);
    const first = lessonSlots(normalDay, 10)[0]!.refs;
    expect(nextLesson(normalDay, factsWith(...first), 10)).toMatchObject({
      step: "grammar",
      index: 2,
      of: 4,
    });
  });
  it("grammar lessons past the last words lesson come at the end", () => {
    expect(sizes(planOf({ words: 9, grammar: [8, 8, 7] }), 10)).toEqual([
      ["words", 9],
      ["grammar", 8],
      ["grammar", 8],
      ["grammar", 7],
    ]);
  });
  it("only grammar: grammar is lesson 1", () => {
    const only = planOf({ words: 0, grammar: [8] });
    expect(nextLesson(only, none, 10)).toMatchObject({ step: "grammar", index: 1, of: 1 });
  });
  it("a grammar topic is one lesson at every lesson size", () => {
    const p = planOf({ words: 5, grammar: [8] });
    for (const size of [5, 10, 15, 20]) {
      expect(sizes(p, size)).toEqual([
        ["words", 5],
        ["grammar", 8],
      ]);
      expect(planProgress(p, none, size)).toMatchObject({ lessons: 2, lessonsLeft: 2 });
      expect(planProgress(p, none, size).steps[1]!.lessons).toBe(1);
    }
  });
  it("halfway: 22 of 40, 2 lessons left, lesson 3 with 6 refs", () => {
    const s = lessonSlots(normalDay, 10);
    const f = factsWith(...s[0]!.refs, ...s[1]!.refs, ...s[2]!.refs.slice(0, 4));
    expect(planProgress(normalDay, f, 10)).toMatchObject({ done: 22, lessonsLeft: 2 });
    expect(nextLesson(normalDay, f, 10)).toMatchObject({ index: 3, planned: 10 });
    expect(nextLesson(normalDay, f, 10)!.refs).toHaveLength(6);
  });
  it("a ref that stands twice, after a merge of two words, is one item", () => {
    const p = planOf({ words: 0, grammar: [] });
    const twice = { ...p, steps: [{ kind: "words" as const, items: ["c:1", "c:2", "c:1"] }] };
    expect(nextLesson(twice, none, 10)).toMatchObject({ refs: ["c:1", "c:2"], planned: 2 });
    expect(planProgress(twice, factsWith("c:1"), 10)).toMatchObject({ total: 2, done: 1 });
    expect(planProgress(twice, factsWith("c:1"), 10).steps).toMatchObject([{ total: 2, done: 1 }]);
  });
  it("a ref that stands again in a later lesson counts in the first, and no other ref moves", () => {
    const items = ["c:1", "c:2", "c:3", "c:1", "c:4", "c:5"];
    const twice = {
      ...planOf({ words: 0, grammar: [] }),
      steps: [{ kind: "words" as const, items }],
    };
    expect(lessonSlots(twice, 3).map((s) => s.refs)).toEqual([
      ["c:1", "c:2", "c:3"],
      ["c:4", "c:5"],
    ]);
    expect(planProgress(twice, none, 3)).toMatchObject({ total: 5, lessons: 2 });
  });
  it("a step of 14 is one lesson of 14", () => {
    expect(sizes(planOf({ words: 14, grammar: [] }), 10)).toEqual([["words", 14]]);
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
    expect(nextLesson(normalDay, f, 10)).toMatchObject({ step: "grammar", index: 2 });
    expect(planProgress(normalDay, f, 10).lessonsLeft).toBe(2);
  });
  it("finished when every item is done, null next lesson", () => {
    const all = factsWith(...normalDay.steps.flatMap((x) => x.items));
    expect(planProgress(normalDay, all, 10)).toMatchObject({ finished: true, left: 0 });
    expect(nextLesson(normalDay, all, 10)).toBeNull();
  });
  it("the open lessons are those with an undone item, each with its own place in the day", () => {
    const [first, second] = lessonSlots(normalDay, 10);
    const f = factsWith(...first!.refs, ...second!.refs.slice(0, 3));
    const open = openLessons(normalDay, f, 10);
    expect(open.map((l) => [l.index, l.step, l.refs.length, l.of])).toEqual([
      [2, "grammar", 5, 4],
      [3, "words", 10, 4],
      [4, "words", 12, 4],
    ]);
    expect(open[0]).toEqual(nextLesson(normalDay, f, 10));
  });
});

it("measured minutes cap each answer at 60 s", () => {
  expect(measuredMinutes([30_000, 30_000, 600_000])).toBe(2);
  expect(measuredMinutes(Array<number>(40).fill(30_000))).toBe(20);
  expect(measuredMinutes([])).toBe(0);
});

describe("items that no lesson asks", () => {
  it("what no exercise stands for is in no number, and the other lessons keep their words", () => {
    const p = planOf({ words: 20, grammar: [8] });
    const refs = p.steps[1]!.items;
    const five = { out: new Set(refs.slice(5)) };
    expect(planProgress(p, none, 10, five)).toMatchObject({ total: 25, left: 25, lessons: 3 });
    expect(lessonSlots(p, 10, five).map((s) => s.refs.length)).toEqual([10, 5, 10]);
    // The last answer does the refs past the end too, and they still count for nothing.
    expect(planProgress(p, factsWith(...refs), 10, five)).toMatchObject({ total: 25, done: 5 });
    const no = { out: new Set(refs) };
    expect(planProgress(p, none, 10, no)).toMatchObject({ total: 20, lessons: 2, lessonsLeft: 2 });
    expect(openLessons(p, none, 10, no).map((l) => [l.index, l.of, l.refs[0]])).toEqual([
      [1, 2, ref.card(0)],
      [2, 2, ref.card(10)],
    ]);
  });

  it("a card for Review is in the day's count and in no lesson", () => {
    const p = planOf({ words: 14, grammar: [] });
    const review = { review: new Set([ref.card(3), ref.card(4), ref.card(13)]) };
    expect(planProgress(p, none, 5, review)).toMatchObject({ total: 14, lessons: 3 });
    expect(openLessons(p, none, 5, review).map((l) => [l.planned, l.refs.length])).toEqual([
      [3, 3],
      [5, 5],
      [3, 3],
    ]);
    const only = { review: new Set(p.steps[0]!.items) };
    expect(planProgress(p, none, 5, only)).toMatchObject({
      total: 14,
      left: 14,
      finished: false,
      lessons: 0,
      lessonsLeft: 0,
    });
    expect(openLessons(p, none, 5, only)).toEqual([]);
  });
});
