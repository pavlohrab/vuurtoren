import { describe, expect, it } from "vitest";
import {
  dayParts,
  isDone,
  lessonCount,
  lessonSlots,
  minutesFor,
  nextLesson,
  openLessons,
  partSlots,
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
    else if (p.type === "g" || p.type === "s") planRefs.add(r);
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

  it("a card in a step is not done, whatever its answers, until its steps are", () => {
    const plan = planOf({ words: 3, grammar: [] });
    const facts = factsWith(...range(3).map((i) => ref.card(i)));
    expect(planProgress(plan, facts, 10)).toMatchObject({ done: 3, left: 0, finished: true });
    const inStep = new Set([ref.card(1)]);
    expect(planProgress(plan, { ...facts, inStep }, 10)).toMatchObject({
      ...{ total: 3, done: 2, left: 1, finished: false, lessonsLeft: 1 },
    });
    expect(nextLesson(plan, { ...facts, inStep }, 10)?.refs).toEqual([ref.card(1)]);
    const [part] = dayParts(plan, { ...facts, inStep }, 10);
    expect([part!.total, part!.done]).toEqual([3, 2]);
  });

  it("a new word marked as known is not done while its card is in a step", () => {
    const [kat, huis] = [ref.newWord("kat"), ref.newWord("huis")];
    const facts = { ...factsWith(huis), marked: new Set(["kat"]), inStep: new Set([kat, huis]) };
    expect([isDone(kat, facts), isDone(huis, facts)]).toEqual([false, false]);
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

describe("the flashcards and the lessons of a day", () => {
  const sentences = (n: number) => ({
    kind: "sentences" as const,
    items: range(n).map(ref.sentence),
  });
  /** 20 words, `n` sentences and the grammar. */
  const dayOf = (n: number, grammar: number[]): DayPlan => {
    const p = planOf({ words: 20, grammar });
    return { ...p, cardPace: 12, steps: [p.steps[0]!, sentences(n), ...p.steps.slice(1)] };
  };
  const long = dayOf(12, [6, 6]);
  const shown = (p: DayPlan, size: number, not = {}) =>
    partSlots(p, size, not).map((s) => [
      s.step,
      ...["c", "s", "g"].map((k) => s.refs.filter((r) => r.startsWith(`${k}:`)).length),
    ]);

  it("are all flashcards together, then up to a lesson of sentences with each grammar lesson", () => {
    expect(shown(long, 10)).toEqual([
      ["cards", 20, 0, 0],
      ["lesson", 0, 10, 6],
      ["lesson", 0, 2, 6],
    ]);
    expect(shown(long, 5)).toEqual([
      ["cards", 20, 0, 0],
      ["lesson", 0, 5, 6],
      ["lesson", 0, 5, 6],
      ["lesson", 0, 2, 0],
    ]);
  });
  it("sentences stand before the grammar of their lesson", () => {
    const { refs } = partSlots(long, 10)[1]!;
    expect([refs[0], refs[9], refs[10]]).toEqual(["s:0", "s:9", ref.grammar("topic0", 0)]);
  });
  it("a day without words has no flashcards", () => {
    const only = { ...long, steps: long.steps.slice(1, 3) };
    expect(shown(only, 10).map((s) => s[0])).toEqual(["lesson", "lesson"]);
  });
  it("a list of 0.5.2 has its words as flashcards and a lesson for each grammar step", () => {
    expect(shown(planOf({ words: 32, grammar: [8, 6] }), 10)).toEqual([
      ["cards", 32, 0, 0],
      ["lesson", 0, 0, 8],
      ["lesson", 0, 0, 6],
    ]);
  });
  it("what can't be asked is in no part, moves nothing, and a card for Review is a flashcard", () => {
    const out = new Set([...range(10).map(ref.sentence), ref.card(0)]);
    const not = { out, review: new Set([ref.card(1)]) };
    expect(shown(long, 10, not)).toEqual([
      ["cards", 19, 0, 0],
      ["lesson", 0, 0, 6],
      ["lesson", 0, 2, 6],
    ]);
    const all = { out: new Set(range(12).map(ref.sentence)) };
    expect(shown(dayOf(12, []), 10, all)).toEqual([["cards", 20, 0, 0]]);
  });
  it("a sentence is done by the place that its answer carries, and by no word", () => {
    const facts = factsWith(ref.newWord("huis"), ref.item("huis", "recall"));
    expect(isDone("s:0", facts)).toBe(false);
    expect(isDone("s:0", { ...facts, planRefs: new Set(["s:0"]) })).toBe(true);
    expect(isDone("s:1", { ...facts, planRefs: new Set(["s:0"]) })).toBe(false);
  });
  it("each part has its count, its seconds by its own speed, and what it holds", () => {
    const facts = { ...none, cards: new Set([0, 1, 2, 3, 4]), planRefs: new Set(["s:0"]) };
    expect(dayParts(long, facts, 10)).toEqual([
      expect.objectContaining({
        kind: "cards",
        total: 20,
        done: 5,
        seconds: 240,
        secondsLeft: 180,
      }),
      expect.objectContaining({
        kind: "lesson",
        total: 16,
        done: 1,
        seconds: 480,
        secondsLeft: 450,
      }),
      expect.objectContaining({
        kind: "lesson",
        total: 8,
        done: 0,
        seconds: 240,
        secondsLeft: 240,
      }),
    ]);
    expect(dayParts(long, facts, 10).map((p) => p.holds)).toMatchObject([
      { cards: 20 },
      { sentences: 10, grammar: 6 },
      { sentences: 2, grammar: 6 },
    ]);
    expect(dayParts(long, facts, 10).map((p) => p.left)).toMatchObject([
      { cards: 15 },
      { sentences: 9, grammar: 6 },
      { sentences: 2, grammar: 6 },
    ]);
    // A list of 0.5.2 has no speed for flashcards.
    expect(dayParts(planOf({ words: 10, grammar: [] }), none, 10)[0]!.seconds).toBe(90);
  });
  it("the new words' level is named", () => {
    const p = { ...long, steps: [{ kind: "words" as const, items: [ref.newWord("kat")] }] };
    const from = { stop: "A2" as const, levelWords: new Set(["kat"]) };
    expect(dayParts(p, none, 10, {}, from)[0]!.holds.from).toBe("A2");
  });
  it("the counts and the open lessons can go by the parts", () => {
    const slots = partSlots(long, 10);
    const cards = { ...none, cards: new Set(range(20)) };
    expect(planProgress(long, cards, 10, {}, slots)).toMatchObject({
      total: 44,
      left: 24,
      lessons: 3,
      lessonsLeft: 2,
    });
    expect(openLessons(long, cards, 10, {}, slots)[0]).toMatchObject({
      step: "lesson",
      index: 2,
      of: 3,
      planned: 16,
    });
  });
});

describe("the day in rounds (mixRounds)", () => {
  const on = { mixRounds: true };
  const dayOf = (words: number, sentences: number, grammar: number[]): DayPlan => {
    const p = planOf({ words, grammar });
    const places = { kind: "sentences" as const, items: range(sentences).map(ref.sentence) };
    return {
      ...p,
      cardPace: 9,
      steps: [
        ...p.steps.filter((s) => s.kind === "words"),
        ...(sentences > 0 ? [places] : []),
        ...p.steps.filter((s) => s.kind === "grammar"),
      ],
    };
  };
  /** The runs in order: "20c", "4s", "6g" or "3s6g", each with its round. */
  const runs = (p: DayPlan, size = 10, not = {}, opts: { mixRounds?: boolean } = on) =>
    partSlots(p, size, not, opts).map((slot) => {
      const n = (k: string) => slot.refs.filter((r) => r.startsWith(`${k}:`)).length;
      const what = ["c", "s", "g"].map((k) => (n(k) ? `${n(k)}${k}` : "")).join("");
      return slot.round === undefined ? what : `${slot.round}: ${what}`;
    });
  const normal = dayOf(59, 7, [6]);

  it("59 cards, 7 sentences and a grammar lesson are 3 rounds", () => {
    expect(runs(normal)).toEqual(["1: 20c", "1: 4s", "2: 20c", "2: 3s", "3: 19c", "3: 6g"]);
  });
  it("off, or without the option, the day is as it was", () => {
    const off = ["59c", "7s6g"];
    expect(runs(normal, 10, {}, {})).toEqual(off);
    expect(runs(normal, 10, {}, { mixRounds: false })).toEqual(off);
  });
  it("a day of one round is the same as without rounds", () => {
    expect(runs(dayOf(20, 6, [6]))).toEqual(["20c", "6s6g"]);
    expect(runs(dayOf(12, 0, []))).toEqual(["12c"]);
    expect(runs(dayOf(0, 12, [6]))).toEqual(["10s6g", "2s"]);
  });
  it("130 cards are 7 even rounds, and the last ones have only cards", () => {
    expect(runs(dayOf(130, 2, []))).toEqual([
      ...["1: 19c", "1: 1s", "2: 19c", "2: 1s", "3: 19c", "4: 19c"],
      ...["5: 18c", "6: 18c", "7: 18c"],
    ]);
  });
  it("each grammar topic is whole, and at most one is in a run", () => {
    expect(runs(dayOf(40, 7, [8, 6]))).toEqual(["1: 20c", "1: 4s8g", "2: 20c", "2: 3s6g"]);
    expect(runs(dayOf(60, 0, [8]))).toEqual(["1: 20c", "1: 8g", "2: 20c", "3: 20c"]);
    expect(runs(dayOf(40, 0, [8, 8, 5]))).toEqual([
      ...["1: 20c", "1: 8g", "2: 20c", "2: 8g", "3: 5g"],
    ]);
  });
  it("no run has more sentences than a lesson, also when the cards are few", () => {
    expect(runs(normal, 5)).toEqual(runs(normal));
    expect(runs(dayOf(40, 23, [6]))).toEqual([
      ...["1: 20c", "1: 8s", "2: 20c", "2: 8s", "3: 7s6g"],
    ]);
    for (const size of [5, 10, 15, 20])
      for (const words of [30, 59, 130])
        for (const sentences of [0, 1, 9, 40])
          for (const grammar of [[], [8], [8, 6], [8, 8, 8, 8]]) {
            const p = dayOf(words, sentences, grammar);
            const slots = partSlots(p, size, {}, on);
            // The same items as without rounds, each once.
            expect(slots.flatMap((s) => s.refs).sort()).toEqual(
              partSlots(p, size)
                .flatMap((s) => s.refs)
                .sort(),
            );
            for (const { refs } of slots.filter((s) => s.step === "lesson")) {
              expect(refs.filter((r) => r.startsWith("s:")).length).toBeLessThanOrEqual(size);
              const topics = refs.filter((r) => r.startsWith("g:")).map((r) => r.split(":")[1]);
              expect(new Set(topics).size).toBeLessThanOrEqual(1);
            }
          }
  });
  it("cards and sentences keep their order", () => {
    const slots = partSlots(normal, 10, {}, on);
    const refs = (step: string) => slots.filter((s) => s.step === step).flatMap((s) => s.refs);
    expect(refs("cards")).toEqual(normal.steps[0]!.items);
    expect(refs("lesson")).toEqual([...normal.steps[1]!.items, ...normal.steps[2]!.items]);
  });
  it("what can't be asked moves nothing to another round", () => {
    const out = new Set([ref.card(0), "s:0", "s:1", "s:2", "s:3"]);
    expect(runs(normal, 10, { out })).toEqual(["1: 19c", "2: 20c", "2: 3s", "3: 19c", "3: 6g"]);
  });
  it("switched in the middle of the day, what is done stays done", () => {
    // 25 flashcards of the one run, then the rounds.
    const facts = { ...none, cards: new Set(range(25)), planRefs: new Set(["s:0"]) };
    const sum = (parts: { total: number; done: number; secondsLeft: number }[]) =>
      ["total", "done", "secondsLeft"].map((k) =>
        parts.reduce((n, p) => n + p[k as "total" | "done" | "secondsLeft"], 0),
      );
    const off = dayParts(normal, facts, 10);
    const rounds = dayParts(normal, facts, 10, {}, undefined, on);
    expect(sum(rounds)).toEqual(sum(off));
    expect(rounds.map((p) => [p.round, p.kind, p.done, p.total])).toEqual([
      [1, "cards", 20, 20],
      [1, "lesson", 1, 4],
      [2, "cards", 5, 20],
      [2, "lesson", 0, 3],
      [3, "cards", 0, 19],
      [3, "lesson", 0, 6],
    ]);
    expect(off.every((p) => !("round" in p))).toBe(true);
    const slots = partSlots(normal, 10, {}, on);
    expect(openLessons(normal, facts, 10, {}, slots)[0]).toMatchObject({
      step: "lesson",
      index: 2,
    });
  });
});
