import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { createRng } from "../practice/rng.js";
import { ALL_SKILLS } from "../practice/types.js";
import { awayStage, usualSize } from "./away.js";
import type { Tap } from "./extra.js";
import {
  answerRefs,
  buildDayPlan,
  choosePlan,
  readablePlan,
  reviewRefs,
  type DayPlanInput,
  type DueEntry,
} from "./plan.js";
import { ref } from "./refs.js";
import type { DayPlan, ItemRef } from "./types.js";

const HOUR = 3_600_000;
const DAY = 86_400_000;
// A Thursday; local time.
const DAY0 = studyDayStart(new Date(2026, 5, 18, 12).getTime());
const MONDAY = studyDayStart(new Date(2026, 5, 15, 12).getTime());

/** n entries due one after another, all before DAY0. */
const due = (n: number, kind: "c" | "x", prefix: string = kind): DueEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    ref: kind === "c" ? ref.card(i) : ref.item(`${prefix}${i}`, "recall"),
    key: `${prefix}${i}`,
    due: DAY0 - DAY + i,
  }));
const keysOf = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`);
const starter = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const tapsOf = (textId: string, n: number): Tap[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `${textId}-${i}`,
    textId,
    at: DAY0 - (i + 1) * HOUR,
  }));

const empty: DayPlanInput = {
  day: DAY0,
  dayEnd: DAY0 + DAY,
  stop: "A2",
  native: true,
  cardKeys: new Set(),
  cards: [],
  items: [],
  knownChecks: [],
  newWords: [],
  newWordsPerDay: 10,
  grammar: null,
  taps: [],
  practiced: new Set(),
  misses: [],
  weekStart: MONDAY,
  recent: [],
  stopHasTopicsLeft: false,
  away: null,
};
const grammar8 = { kind: "grammar", pile: 8, score: 1, topic: "separable-verbs" } as const;

describe("buildDayPlan", () => {
  it("first day: 10 new words, nothing else", () => {
    const p = buildDayPlan({ ...empty, newWords: starter(500) }, createRng(1));
    expect(p.steps).toEqual([{ kind: "words", items: starter(10).map(ref.newWord) }]);
    expect(p).toEqual({
      day: DAY0,
      dayEnd: DAY0 + DAY,
      stop: "A2",
      steps: p.steps,
      spread: 0,
      newWordsPaused: false,
    });
  });
  it("native normal day: 30 cards, 10 new words and a grammar extra of 8 is 48", () => {
    const p = buildDayPlan(
      {
        ...empty,
        cards: due(30, "c"),
        newWords: starter(500),
        grammar: grammar8,
        stopHasTopicsLeft: true,
      },
      createRng(1),
    );
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([
      ["words", 40],
      ["extra", 8],
    ]);
    expect(p.steps[1]!.extra).toStrictEqual({ kind: "grammar", topic: "separable-verbs" });
  });
  it("items of card words are retired", () => {
    const p = buildDayPlan(
      {
        ...empty,
        cardKeys: new Set(["fiets"]),
        items: [{ ref: ref.item("fiets", "recall"), key: "fiets", due: DAY0 - 9 * DAY }],
      },
      createRng(1),
    );
    expect(p.steps.flatMap((s) => s.items)).toEqual([]);
    expect(p.spread).toBe(0);
  });
  it("anki keeps the items of card words", () => {
    const p = buildDayPlan(
      {
        ...empty,
        native: false,
        cardKeys: new Set(["fiets"]),
        items: [{ ref: ref.item("fiets", "recall"), key: "fiets", due: DAY0 - 9 * DAY }],
      },
      createRng(1),
    );
    expect(p.steps).toEqual([{ kind: "exercises", items: [ref.item("fiets", "recall")] }]);
  });
  it("a native item of a word without a card joins Your words", () => {
    const p = buildDayPlan({ ...empty, cards: due(2, "c"), items: due(1, "x") }, createRng(1));
    expect(p.steps.map((s) => s.kind)).toEqual(["words"]);
    expect(p.steps[0]!.items).toContain(ref.item("x0", "recall"));
  });
  it("orders cards and items by due date, then by ref", () => {
    const at = (r: string, key: string, days: number) => ({ ref: r, key, due: DAY0 - days * DAY });
    const p = buildDayPlan(
      {
        ...empty,
        cards: [at(ref.card(2), "b", 1), at(ref.card(1), "a", 1)],
        items: [at(ref.item("oud", "recall"), "oud", 3)],
      },
      createRng(1),
    );
    expect(p.steps[0]!.items).toEqual([ref.item("oud", "recall"), ref.card(1), ref.card(2)]);
  });
  it("new words fill only up to 50", () => {
    const p = buildDayPlan({ ...empty, cards: due(45, "c"), newWords: starter(500) }, createRng(1));
    expect(p.steps[0]!.items.filter((r) => r.startsWith("n:"))).toHaveLength(5);
  });
  it("50 due is not yet a heavy day, but new words wait", () => {
    const p = buildDayPlan(
      {
        ...empty,
        cards: due(50, "c"),
        newWords: starter(500),
        grammar: grammar8,
        stopHasTopicsLeft: true,
      },
      createRng(1),
    );
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([
      ["words", 50],
      ["extra", 8],
    ]);
    expect(p.newWordsPaused).toBe(true);
  });
  it("60 due: all of them, no new words, no extra", () => {
    const p = buildDayPlan(
      { ...empty, cards: due(60, "c"), newWords: starter(500), grammar: grammar8 },
      createRng(1),
    );
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([["words", 60]]);
    expect(p).toMatchObject({ spread: 0, newWordsPaused: true });
  });
  it("99 due without a day back: 80 today and 19 spread, the most urgent first", () => {
    const p = buildDayPlan({ ...empty, cards: due(99, "c") }, createRng(1));
    expect(p.steps.flatMap((s) => s.items)).toHaveLength(80);
    expect(p.spread).toBe(19);
    expect(p.steps[0]!.items).not.toContain(ref.card(98));
  });
  it("a day back after a week: the usual size, 10 new words, the extra, the rest waiting", () => {
    const p = buildDayPlan(
      {
        ...empty,
        cards: due(99, "c"),
        newWords: starter(500),
        grammar: grammar8,
        stopHasTopicsLeft: true,
        away: { days: 7, usual: 40 },
      },
      createRng(1),
    );
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([
      ["words", 40],
      ["extra", 8],
    ]);
    expect(p.steps[0]!.items.filter((r) => r.startsWith("n:"))).toHaveLength(10);
    expect(p.spread).toBe(0);
    expect(p.away).toEqual({ days: 7, waiting: 69 });
    expect(awayStage(p.away!.days)).toBe(2);
  });
  it("a day back with little due keeps what is due", () => {
    const p = buildDayPlan(
      { ...empty, cards: due(12, "c"), newWords: starter(500), away: { days: 3, usual: 40 } },
      createRng(1),
    );
    expect(p.steps[0]!.items).toHaveLength(22);
    expect(p.away).toEqual({ days: 3, waiting: 0 });
    expect(awayStage(p.away!.days)).toBe(1);
  });
  it("a day back with 5 new words a day adds 5", () => {
    const p = buildDayPlan(
      {
        ...empty,
        cards: due(99, "c"),
        newWords: starter(500),
        newWordsPerDay: 5,
        away: { days: 7, usual: 40 },
      },
      createRng(1),
    );
    expect(p.steps[0]!.items.filter((r) => r.startsWith("n:"))).toHaveLength(5);
    expect(p.away!.waiting).toBe(64);
  });
  it("a day back with a small usual size splits it between due and new words", () => {
    const p = buildDayPlan(
      { ...empty, cards: due(10, "c"), newWords: starter(500), away: { days: 7, usual: 10 } },
      createRng(1),
    );
    expect(p.steps[0]!.items).toEqual([
      ...due(5, "c").map((e) => e.ref),
      ...starter(5).map(ref.newWord),
    ]);
    expect(p.away!.waiting).toBe(5);
  });
  it("a day back with a small usual size gives new words the room due words leave", () => {
    const p = buildDayPlan(
      { ...empty, cards: due(2, "c"), newWords: starter(500), away: { days: 7, usual: 10 } },
      createRng(1),
    );
    expect(p.steps[0]!.items).toEqual([
      ...due(2, "c").map((e) => e.ref),
      ...starter(8).map(ref.newWord),
    ]);
    expect(p.away!.waiting).toBe(0);
  });
  it("a day back with no earlier plan holds 50", () => {
    const p = buildDayPlan(
      {
        ...empty,
        cards: due(300, "c"),
        newWords: starter(500),
        away: { days: 20, usual: usualSize([]) },
      },
      createRng(1),
    );
    expect(p.steps[0]!.items).toHaveLength(50);
    expect(p.away).toEqual({ days: 20, waiting: 260 });
    expect(awayStage(p.away!.days)).toBe(3);
  });
  it("a day back after empty plans still brings 10 of the saved words", () => {
    const before: DayPlan[] = Array.from({ length: 3 }, () => ({
      day: DAY0 - 9 * DAY,
      dayEnd: DAY0 - 8 * DAY,
      stop: "A2",
      steps: [],
      spread: 0,
      newWordsPaused: false,
    }));
    const p = buildDayPlan(
      { ...empty, newWords: keysOf(30), away: { days: 7, usual: usualSize(before) } },
      createRng(1),
    );
    expect(p.steps).toEqual([{ kind: "words", items: keysOf(10).map(ref.newWord) }]);
  });
  it("away 2 days follows the normal rules", () => {
    const p = buildDayPlan(
      { ...empty, cards: due(99, "c"), away: { days: 2, usual: 40 } },
      createRng(1),
    );
    expect([p.spread, p.away]).toEqual([19, undefined]);
  });
  it("30 known checks give 10 today, oldest first, and do not stop new words", () => {
    const p = buildDayPlan(
      { ...empty, cards: due(45, "c"), knownChecks: keysOf(30), newWords: starter(500) },
      createRng(1),
    );
    const words = p.steps[0]!.items;
    expect(words.filter((r) => r.startsWith("k:"))).toEqual(keysOf(10).map(ref.known));
    expect(words.filter((r) => r.startsWith("n:"))).toHaveLength(5);
  });
  it("anki plan keeps Your exercises, and 0 new words a day gives none", () => {
    const p = buildDayPlan(
      {
        ...empty,
        native: false,
        items: due(14, "x"),
        newWords: starter(500),
        newWordsPerDay: 0,
      },
      createRng(1),
    );
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([["exercises", 14]]);
  });
  it("anki: checks and new words are Your words, ahead of Your exercises", () => {
    const p = buildDayPlan(
      {
        ...empty,
        native: false,
        items: due(2, "x"),
        knownChecks: keysOf(1),
        newWords: starter(2),
      },
      createRng(1),
    );
    expect(p.steps).toEqual([
      { kind: "words", items: [ref.known("w0"), ref.newWord("s0"), ref.newWord("s1")] },
      { kind: "exercises", items: [ref.item("x0", "recall"), ref.item("x1", "recall")] },
    ]);
  });
  it("the extra's piles are counted after steps 1 and 2", () => {
    const taps = tapsOf("t1", 7);
    const p = buildDayPlan(
      {
        ...empty,
        native: false,
        items: taps
          .slice(0, 3)
          .map((t) => ({ ref: ref.item(t.key, "recall"), key: t.key, due: DAY0 })),
        taps,
      },
      createRng(1),
    );
    expect(p.steps.some((s) => s.kind === "extra")).toBe(false);
  });
  it("a known check and a new word are in the plan for the extra too", () => {
    const misses = keysOf(3)
      .concat(starter(3))
      .map((key) => ({ key, at: DAY0 - HOUR }));
    const all = buildDayPlan({ ...empty, misses }, createRng(1));
    expect(all.steps.map((s) => s.extra)).toStrictEqual([{ kind: "mistakes" }]);
    const planned = buildDayPlan(
      { ...empty, misses, knownChecks: keysOf(1), newWords: starter(1) },
      createRng(1),
    );
    expect(planned.steps.map((s) => s.kind)).toEqual(["words"]);
  });
  it("a met extra names its text", () => {
    const p = buildDayPlan({ ...empty, taps: tapsOf("t1", 5) }, createRng(1));
    expect(p.steps).toEqual([
      {
        kind: "extra",
        items: tapsOf("t1", 5).map((t) => ref.met(t.key)),
        extra: { kind: "met", textId: "t1" },
      },
    ]);
  });
});

describe("choosePlan", () => {
  const plan = (hlc: string, items: ItemRef[], day = DAY0) => ({
    hlc,
    plan: {
      day,
      dayEnd: day + DAY,
      stop: "A2",
      steps: [{ kind: "words", items }],
      spread: 0,
      newWordsPaused: false,
    } as DayPlan,
  });
  const answer = (hlc: string, refs: ItemRef[], at = DAY0 + HOUR) => ({ hlc, at, refs });
  const [k1, k2, k3] = [ref.card(1), ref.card(2), ref.card(3)];
  const A = plan("1", [k1]);
  const B = plan("3", [k1, k2]);

  const orders = <T>(list: readonly T[]): T[][] =>
    list.length < 2
      ? [[...list]]
      : list.flatMap((x, i) =>
          orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]),
        );
  type Plan = ReturnType<typeof plan>;
  /** The hlc of the plan chosen, the same for every order of the plans and answers. */
  const chosen = (plans: Plan[], answers: ReturnType<typeof answer>[] = []) => {
    const all = orders(plans).flatMap((p) => orders(answers).map((a) => choosePlan(p, a)?.hlc));
    expect(new Set(all).size).toBe(1);
    return all[0];
  };

  it("the newest plan wins while nothing is answered", () => {
    expect(chosen([A, B])).toBe("3");
  });
  it("a late plan that holds a word answered before the day's plan was made changes nothing", () => {
    const late = plan("5", [k3]);
    expect(chosen([B, late], [answer("2", [k3]), answer("4", [k2])])).toBe("3");
    expect(chosen([A, B, late], [answer("2", [k3]), answer("4", [k2])])).toBe("3");
  });
  it("a plan without the answer's ref does not replace the plan the answer belongs to", () => {
    expect(chosen([A, plan("2", [k3])], [answer("4", [k1])])).toBe("1");
  });
  it("of two plans that hold the answer's ref, the newer one older than the answer wins", () => {
    expect(chosen([A, B], [answer("4", [k1])])).toBe("3");
    expect(chosen([A, B, plan("5", [k1])], [answer("4", [k1])])).toBe("3");
  });
  it("an answer older than every plan leaves the newest plan", () => {
    expect(chosen([A, B], [answer("0", [k1, k2])])).toBe("3");
  });
  it("of two answers to two plans, the earlier one decides", () => {
    const other = plan("2", [k3]);
    expect(chosen([A, other], [answer("4", [k1]), answer("5", [k3])])).toBe("1");
    expect(chosen([A, other], [answer("5", [k1]), answer("4", [k3])])).toBe("2");
  });
  it("an answer to nothing planned, or outside the plan's day, changes nothing", () => {
    expect(chosen([A, B], [answer("2", [k3])])).toBe("3");
    expect(chosen([A, B], [answer("2", [k1], DAY0 - 1)])).toBe("3");
    expect(chosen([A, B], [answer("2", [k1], DAY0 + DAY)])).toBe("3");
  });
  it("no plan stored gives none", () => expect(choosePlan([], [])).toBeNull());
});

describe("readablePlan", () => {
  it("leaves out refs this app cannot read, and a step with none left", () => {
    const p: DayPlan = {
      day: DAY0,
      dayEnd: DAY0 + DAY,
      stop: "A2",
      steps: [
        { kind: "words", items: [ref.card(1), "q:new-kind", "c:x"] },
        { kind: "extra", items: ["q:1"], extra: { kind: "grammar", topic: "prepositions" } },
      ],
      spread: 0,
      newWordsPaused: false,
    };
    expect(readablePlan(p)).toEqual({ ...p, steps: [{ kind: "words", items: [ref.card(1)] }] });
  });
});

describe("refs an answer or a review does", () => {
  it("an answer does its item, its word's refs and the refs it carries", () => {
    expect(answerRefs({ key: "kat", skill: "recall", planRefs: ["g:prepositions:0"] })).toEqual([
      ref.item("kat", "recall"),
      ref.newWord("kat"),
      ref.known("kat"),
      ref.met("kat"),
      ref.mistake("kat"),
      "g:prepositions:0",
    ]);
  });
  it("a grammar topic answer does only the refs it carries", () => {
    const topic = { key: "kat", skill: "recall", fromTopic: true } as const;
    expect(answerRefs({ ...topic, planRefs: ["g:prepositions:0"] })).toEqual(["g:prepositions:0"]);
    expect(answerRefs(topic)).toEqual([]);
  });
  it("a review does its card and its word's items, and the new word when it was new", () => {
    const items = ALL_SKILLS.map((s) => ref.item("kat", s));
    expect(reviewRefs({ cardId: 1, key: "kat", first: false })).toEqual([ref.card(1), ...items]);
    expect(reviewRefs({ cardId: 1, key: "kat", first: true })).toEqual([
      ref.card(1),
      ...items,
      ref.newWord("kat"),
    ]);
    expect(reviewRefs({ cardId: 1, key: null, first: true })).toEqual([ref.card(1)]);
  });
});
