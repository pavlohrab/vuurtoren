import { describe, expect, it, vi } from "vitest";
import type { WordRungRow } from "../practice/ladder.js";
import { wordsGoal } from "../today/goal.js";
import {
  type WordSteps,
  type WordsPace,
  goalTimes,
  monthRange,
  paceStart,
  routeTimeText,
  wordsPace,
} from "./pace.js";

const DAY = 86_400_000;
const DAY0 = new Date(2027, 0, 4, 4).getTime();

const base = {
  now: DAY0 + 100 * DAY,
  startDay: DAY0,
  daysCounted: 70,
  words: { unstarted: 200, startedLeft: 300, started: 500, stepDays: 20 },
  grammar: { left: 6, mastered: 12 },
  reading: { left: 1500, last8Weeks: 3000 },
};

describe("goalTimes", () => {
  it("each goal at the learner's own pace, the level as its slowest", () => {
    // words 200 / 5 a day + 20 = 60 days, grammar 6 / 0.12 = 50, reading 1,500 / 53.6 = 28
    expect(goalTimes(base)).toEqual({
      words: [1, 3],
      grammar: [1, 4],
      reading: [1, 2],
      level: [1, 4],
    });
  });

  it("the level has the latest start and the latest end of its goals", () => {
    // words 100 days, grammar 90, reading 3,000 / 53.6 = 56
    const words = { unstarted: 0, startedLeft: 40, started: 0, stepDays: 100 };
    const grammar = { left: 9, mastered: 10 };
    const reading = { left: 3000, last8Weeks: 3000 };
    expect(goalTimes({ ...base, words, grammar, reading })).toEqual({
      words: [2, 5],
      grammar: [2, 6],
      reading: [1, 3],
      level: [2, 6],
    });
    const long = { ...words, stepDays: 200 };
    expect(goalTimes({ ...base, words: long, grammar, reading })!.level).toEqual([5, 10]);
  });

  it("a goal whose range ends after 48 months has no time, and then the level has none", () => {
    const at = (stepDays: number, left: number, toRead: number) =>
      goalTimes({
        ...base,
        words: { unstarted: 0, startedLeft: 40, started: 0, stepDays },
        grammar: { left, mastered: 100 },
        reading: { left: toRead, last8Weeks: 56 },
      });
    expect(at(972, 729, 972)).toMatchObject({
      words: [25, 48],
      grammar: [19, 48],
      reading: [25, 48],
      level: [25, 48],
    });
    expect(at(973, 1, 1)).toMatchObject({ words: null, grammar: [1, 1], level: null });
    expect(at(1, 730, 1)).toMatchObject({ words: [1, 1], grammar: null, level: null });
    expect(at(1, 1, 973)).toMatchObject({ reading: null, level: null });
  });

  it("nothing before 8 weeks, or with few days", () => {
    expect(goalTimes({ ...base, now: DAY0 + 55 * DAY })).toBeNull();
    expect(goalTimes({ ...base, now: DAY0 + 56 * DAY })).not.toBeNull();
    expect(goalTimes({ ...base, daysCounted: 19 })).toBeNull();
    expect(goalTimes({ ...base, daysCounted: 20 })).not.toBeNull();
  });

  it("no history for one goal: no time for it and none for the level", () => {
    expect(goalTimes({ ...base, grammar: { left: 6, mastered: 0 } })).toMatchObject({
      grammar: null,
      level: null,
      words: [1, 3],
    });
    expect(goalTimes({ ...base, reading: { left: 1500, last8Weeks: 0 } })).toMatchObject({
      reading: null,
      level: null,
    });
    const words = (o: Partial<WordsPace>) => goalTimes({ ...base, words: { ...base.words, ...o } });
    expect(words({ started: 0 })).toMatchObject({ words: null, level: null });
    expect(words({ stepDays: null })).toMatchObject({ words: null, level: null });
  });

  it("every word started: only the words' own steps are left", () => {
    const words = { unstarted: 0, startedLeft: 40, started: 0, stepDays: 40 };
    expect(goalTimes({ ...base, words })!.words).toEqual(monthRange(40));
  });

  it("a goal that is done takes no time, without history too", () => {
    const words = { unstarted: 0, startedLeft: 0, started: 0, stepDays: null };
    const grammar = { left: 0, mastered: 0 };
    const reading = { left: 0, last8Weeks: 0 };
    expect(goalTimes({ ...base, words, grammar })).toEqual({
      words: [0, 0],
      grammar: [0, 0],
      reading: [1, 2],
      level: [1, 2],
    });
    expect(goalTimes({ ...base, words, grammar, reading })!.level).toEqual([0, 0]);
  });

  it("with words in Anki the level takes as long as grammar and reading", () => {
    const reading = { left: 9000, last8Weeks: 3000 };
    expect(goalTimes({ ...base, words: null, reading })).toEqual({
      words: null,
      grammar: [1, 4],
      reading: [4, 9],
      level: [4, 9],
    });
  });
});

it("the range is rounded outward to whole months, one at least", () => {
  expect([1, 60, 100, 365].map(monthRange)).toEqual([
    [1, 1],
    [1, 3],
    [2, 5],
    [9, 19],
  ]);
});

it("the kept text", () => {
  expect(routeTimeText("A2", [2, 4])).toBe(
    "At your pace so far, you reach the A2 goals in about 2 to 4 months. This is an estimate.",
  );
  expect(routeTimeText("B1", [1, 1])).toBe(
    "At your pace so far, you reach the B1 goals in about 1 month. This is an estimate.",
  );
});

describe("paceStart", () => {
  const every = (from: number, to: number, step = 1) =>
    Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => DAY0 + (from + i * step) * DAY);

  it("is the start day, also after a holiday", () => {
    expect(paceStart(DAY0, every(0, 60, 3), DAY0 + 60 * DAY)).toBe(DAY0);
    expect(paceStart(DAY0, [...every(0, 40), ...every(80, 100)], DAY0 + 100 * DAY)).toBe(DAY0);
  });

  it("is the day back after more than 8 weeks away, whatever the order of the days", () => {
    const days = [...every(300, 320), ...every(0, 60)];
    expect(paceStart(DAY0, days, DAY0 + 320 * DAY)).toBe(DAY0 + 300 * DAY);
  });

  it("a break of exactly 8 weeks over the change of the clock does not count as longer", () => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    // The clock goes back in between, so these 56 days have an hour more.
    const last = new Date(2027, 8, 20, 4).getTime();
    const back = (day: number) => new Date(2027, 10, day, 4).getTime();
    const days = [
      ...every(0, 60),
      ...every(100, 140),
      ...every(180, 220),
      ...every(240, 259),
      last,
    ];
    expect(paceStart(DAY0, days, back(15))).toBe(DAY0);
    expect(paceStart(DAY0, days, back(16))).toBe(back(16));
    vi.unstubAllEnvs();
  });

  it("is today on the day back itself", () => {
    expect(paceStart(DAY0, every(0, 60), DAY0 + 300 * DAY)).toBe(DAY0 + 300 * DAY);
  });
});

describe("wordsPace", () => {
  const SIZES = { A1: 10, A2: 10, B1: 10, B2: 10 };
  const row = (key: string, rank: number | null, credit: 0 | 1 | 2 | 3 = 0): WordRungRow => ({
    key,
    rank,
    credit,
    use: false,
  });
  const dayOf = (d: number | null | undefined) => (d == null ? null : DAY0 + d * DAY);
  const step = (key: string, first: number, ...reached: (number | null)[]): WordSteps => ({
    key,
    firstAt: DAY0 + first * DAY,
    reachedAt: [dayOf(reached[0]), dayOf(reached[1]), dayOf(reached[2])],
  });
  const pace = (
    stop: "A1" | "A2",
    rows: WordRungRow[],
    steps: WordSteps[],
    marks: { key: string; at: number }[] = [],
    recent = DAY0,
  ) => wordsPace({ goal: wordsGoal(stop, rows, SIZES), rows, steps, marks, since: DAY0, recent });

  it("tells the words to start from the ones on their way, over all parts", () => {
    // A2 asks 8 of 10 at Understand and 8 of the A1 words at Build.
    const rows = [
      ...[1, 2, 3].map((n) => row(`w${n}`, n, 1)),
      row("w4", 4, 2),
      row("w1001", 1001, 1),
      row("w1002", 1002),
    ];
    const steps = [
      step("w1", 0, 4),
      step("w2", 0, 4),
      step("w3", 0, 4),
      step("w4", 0, 4, 30),
      step("w1001", 10, 16),
      step("w1002", 20),
    ];
    expect(pace("A2", rows, steps)).toEqual({
      // A2: 8 - 1 - 1, A1: 8 - 1 - 3.
      unstarted: 6 + 4,
      startedLeft: 1 + 3,
      started: 6,
      // Understand took 4, Build 30: the goal is there when the slowest part is.
      stepDays: 30,
    });
  });

  it("more words on their way than the goal still asks: none is left to start", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`w${i + 1}`, i + 1, i < 5 ? 1 : 0));
    const steps = rows.map((r, i) => step(r.key, i, i < 5 ? i + 3 : null));
    expect(pace("A1", rows, steps)).toEqual({
      unstarted: 0,
      startedLeft: 3,
      started: 10,
      stepDays: 3,
    });
  });

  it("a part without a word that got there has no steps, a part that is full asks none", () => {
    const a1 = Array.from({ length: 8 }, (_, i) => row(`w${i + 1}`, i + 1, 1));
    const steps = a1.map((r) => step(r.key, 0, 5));
    expect(pace("A2", a1, steps)!.stepDays).toBeNull();
    const built = a1.map((r) => ({ ...r, credit: 2 as const }));
    expect(pace("A2", built, steps)).toMatchObject({ unstarted: 8, stepDays: 5 });
  });

  it("the steps are the median, and a higher rung counts for a lower one", () => {
    const rows = [row("w1", 1, 1), row("w2", 2, 1), row("w3", 3, 2)];
    const steps = [step("w1", 0, 2), step("w2", 0, 50), step("w3", 0, null, 7)];
    expect(pace("A1", rows, steps)!.stepDays).toBe(7);
    expect(pace("A1", rows, [...steps, step("w4", 0, 9)])!.stepDays).toBe(8);
  });

  it("words from before the start tell nothing about the pace, and are started", () => {
    const rows = [row("w1", 1), row("w2", 2, 1)];
    const steps = [step("w1", -20), step("w2", -100, 1)];
    expect(pace("A1", rows, steps)).toEqual({
      unstarted: 6,
      startedLeft: 1,
      started: 0,
      stepDays: null,
    });
  });

  it("the pace is that of the list's words that were new", () => {
    const rows = [row("w1", 1, 1), row("fiets", null, 1), row("w2", 2, 1)];
    const steps = [step("w1", 0, 3), step("fiets", 0, 5), step("w2", 9, 12)];
    // "I know it" on day 8, and the check on day 9.
    const marks = [{ key: "w2", at: DAY0 + 8 * DAY }];
    expect(pace("A1", rows, steps, marks)).toMatchObject({ started: 1, stepDays: 4 });
  });

  it("no word started of late: the words to repeat fill the days, and there is no pace", () => {
    const rows = [row("w1", 1, 1), row("w2", 2, 1), row("fiets", null, 1)];
    const steps = [step("w1", 0, 3), step("w2", 9, 12), step("fiets", 20, 23)];
    const started = (recent: number) => pace("A1", rows, steps, [], DAY0 + recent * DAY).started;
    expect([9, 10].map(started)).toEqual([2, 0]);
  });

  it("a known word that was never practiced still has to start for Build", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`w${i + 1}`, i + 1, 1));
    expect(pace("A2", rows, [])).toMatchObject({ unstarted: 16, startedLeft: 0 });
  });

  it("the meanings of a word are that word once", () => {
    const rows = [row("w1", 1), row("w1~two", 1, 1)];
    const steps = [step("w1", 0), step("w1~two", 4, 10)];
    expect(pace("A1", rows, steps)).toMatchObject({ unstarted: 7, started: 1, stepDays: 10 });
  });
});
