import { describe, expect, it } from "vitest";
import type { Rung } from "../practice/choose.js";
import { topicScore } from "../practice/grammarScore.js";
import type { WordRungRow } from "../practice/ladder.js";
import { wordsGoal } from "../today/goal.js";
import type { StopLevel } from "../today/types.js";
import { READING_WORDS, STOP_NAMES, leftStops, routeState, stopGoals } from "./goals.js";
import type { TextRead } from "./reading.js";
import { STOPS, type StopGoals } from "./types.js";

const T1 = Date.UTC(2026, 10, 2, 10);
const T2 = T1 + 86_400_000;
const SIZES = { A1: 1000, A2: 1000, B1: 1500, B2: 1430 };
/** The first starter rank of each level. */
const FIRST = { A1: 1, A2: 1001, B1: 2001, B2: 3501 };
const named = (level: StopLevel, n: number) => Array.from({ length: n }, (_, i) => `${level}-${i}`);
/** As many topics as `practicableTopics` in apps/web has for the level. */
const A1_TOPICS = named("A1", 13);
const A2_TOPICS = named("A2", 17);

/** A topic with `right` right answers and then `wrong` wrong ones. */
const scoreOf = (right: number, wrong = 0) =>
  topicScore(
    Array.from({ length: right + wrong }, (_, i) => ({ correct: i < right, at: T1 + i * 60_000 })),
    T1 + 3_600_000,
  );
const mastered = () => scoreOf(10);
const allMastered = (topics: readonly string[]) =>
  Object.fromEntries(topics.map((t) => [t, mastered()]));

/** The first `n` words of a level at a rung. */
const wordsAt = (level: StopLevel, n: number, credit: Rung): WordRungRow[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `${level}-woord-${i}`,
    rank: FIRST[level] + i,
    credit,
    use: false,
  }));
const fullWords = (stop: StopLevel) =>
  wordsGoal(
    stop,
    STOPS.flatMap((l) => wordsAt(l, SIZES[l], 3)),
    SIZES,
  );

const text = (textId: string, level: TextRead["level"], words: number, share = 1): TextRead => ({
  textId,
  level,
  words,
  share,
  finishedAt: share >= 0.9 ? T1 : null,
});
/** Texts of a level of at most 500 words, read to the end, `n` words together. */
const textsOf = (level: TextRead["level"], n: number) =>
  Array.from({ length: Math.ceil(n / 500) }, (_, i) =>
    text(`${level}-${i}`, level, Math.min(500, n - i * 500)),
  );

type GoalInput = Parameters<typeof stopGoals>[1];
const goalInput = (o: Partial<GoalInput> = {}): GoalInput => ({
  words: wordsGoal("A2", [], SIZES),
  topics: A2_TOPICS,
  scores: {},
  texts: [],
  place: "A2",
  ...o,
});
/** A learner at A1 with the three goals just done. */
const a1Done = (o: Partial<GoalInput> = {}) =>
  goalInput({
    words: wordsGoal("A1", wordsAt("A1", 800, 1), SIZES),
    topics: A1_TOPICS,
    scores: allMastered(A1_TOPICS),
    texts: textsOf("A1", 2000),
    place: "A1",
    ...o,
  });

it("the stops from south to north, and the words each asks to read", () => {
  expect(STOPS.map((s) => [s, STOP_NAMES[s], READING_WORDS[s]])).toEqual([
    ["A1", "Westkapelle", 2000],
    ["A2", "Scheveningen", 5000],
    ["B1", "Egmond aan Zee", 10000],
    ["B2", "Terschelling", 20000],
  ]);
});

describe("the goals of a stop", () => {
  it("the reading goal is words at or below the level, capped at the goal", () => {
    expect(stopGoals("A2", goalInput({ texts: textsOf("A2", 5200) })).reading).toEqual({
      have: 5000,
      need: 5000,
    });
    expect(stopGoals("B2", goalInput({ place: "B2" })).reading).toEqual({ have: 0, need: 20000 });
  });

  it("a text read partly counts by its share, and one above the level does not count", () => {
    const texts = [
      text("a", "A1", 1000, 0.4),
      text("b", "A2", 1000, 0.9),
      text("c", "B1", 1000),
      text("d", null, 1000, 0.5),
    ];
    expect(stopGoals("A2", goalInput({ texts })).reading.have).toBe(1900);
    // The text without a level also counts at A1, which the learner at A2 left behind.
    expect(stopGoals("A1", goalInput({ texts })).reading.have).toBe(900);
  });

  it("grammar needs every goal topic mastered", () => {
    const scores = allMastered(A2_TOPICS.slice(0, 9));
    expect(stopGoals("A2", goalInput({ scores })).grammar).toEqual({ have: 9, need: 17 });
  });

  it("a topic in progress and a topic of another level do not count", () => {
    const scores = { [A2_TOPICS[0]!]: scoreOf(7, 3), ...allMastered(A1_TOPICS) };
    expect(stopGoals("A2", goalInput({ scores })).grammar).toEqual({ have: 0, need: 17 });
  });

  it("the words are those of the words goal, with its parts", () => {
    const words = wordsGoal("A2", wordsAt("A2", 30, 1), SIZES);
    expect(stopGoals("A2", goalInput({ words })).words).toEqual({
      have: 30,
      need: 1600,
      parts: [
        { level: "A2", rung: 1, have: 30, need: 800 },
        { level: "A1", rung: 2, have: 0, need: 800 },
      ],
    });
  });

  it("nothing learned yet", () => {
    expect(stopGoals("A2", goalInput())).toMatchObject({
      stop: "A2",
      words: { have: 0, need: 1600 },
      grammar: { have: 0, need: 17 },
      reading: { have: 0, need: 5000 },
      done: false,
    });
  });
});

describe("a stop is done", () => {
  it("when the three goals are done", () => {
    expect(stopGoals("A1", a1Done()).done).toBe(true);
    expect(stopGoals("A1", a1Done({ words: fullWords("A1") })).done).toBe(true);
  });

  it.each<[string, Partial<GoalInput>]>([
    ["word", { words: wordsGoal("A1", wordsAt("A1", 799, 3), SIZES) }],
    ["topic", { scores: allMastered(A1_TOPICS.slice(1)) }],
    ["read word", { texts: textsOf("A1", 1999) }],
  ])("not with one %s short", (_, short) => {
    expect(stopGoals("A1", a1Done(short)).done).toBe(false);
  });

  it("not with one word short in the lower level's part", () => {
    const at = (build: number) =>
      stopGoals(
        "A2",
        goalInput({
          words: wordsGoal("A2", [...wordsAt("A2", 1000, 3), ...wordsAt("A1", build, 2)], SIZES),
          scores: allMastered(A2_TOPICS),
          texts: textsOf("A2", 5000),
        }),
      ).done;
    expect([at(799), at(800)]).toEqual([false, true]);
  });

  it("words in Anki: two goals", () => {
    const g = stopGoals("A1", a1Done({ words: null }));
    expect([g.words, g.done]).toEqual([null, true]);
    const short = a1Done({ words: null, texts: textsOf("A1", 1999) });
    expect(stopGoals("A1", short).done).toBe(false);
  });

  it("not with a goal of 0: no topics, or an empty word list", () => {
    const noTopics = stopGoals("A1", a1Done({ topics: [] }));
    expect([noTopics.grammar, noTopics.done]).toEqual([{ have: 0, need: 0 }, false]);
    const noWords = wordsGoal("A1", [], { A1: 0, A2: 0, B1: 0, B2: 0 });
    expect(stopGoals("A1", a1Done({ words: noWords })).done).toBe(false);
    expect(stopGoals("A1", a1Done({ words: null, topics: [] })).done).toBe(false);
    const noParts = { have: 0, need: 0, parts: [] };
    expect(stopGoals("A1", a1Done({ words: noParts })).done).toBe(false);
  });

  it("not when one part of the words goal asks for 0", () => {
    const words = wordsGoal("A2", wordsAt("A1", 1000, 3), { ...SIZES, A2: 0 });
    const g = stopGoals(
      "A2",
      goalInput({ words, scores: allMastered(A2_TOPICS), texts: textsOf("A2", 5000) }),
    );
    expect([words.have, words.need, g.done]).toEqual([800, 800, false]);
  });
});

describe("the route", () => {
  const goalsOf = (stop: StopLevel, done: boolean): StopGoals => ({
    stop,
    words: { have: done ? 10 : 9, need: 10, parts: [] },
    grammar: { have: 5, need: 5 },
    reading: { have: 100, need: 100 },
    done,
  });
  const goals: Record<StopLevel, StopGoals> = {
    A1: goalsOf("A1", false),
    A2: goalsOf("A2", false),
    B1: goalsOf("B1", false),
    B2: goalsOf("B2", false),
  };
  const withA2 = (done: boolean) => ({ ...goals, A2: goalsOf("A2", done) });
  const base: Parameters<typeof routeState>[0] = { start: "A2", moves: [], goals, reached: {} };
  const statuses = (o: Partial<typeof base>) =>
    routeState({ ...base, ...o }).stops.map((s) => s.status);

  it("a new learner is at the start stop", () => {
    expect(routeState({ ...base, start: "A1" })).toEqual({
      place: "A1",
      start: "A1",
      stops: [
        { stop: "A1", status: "current", reachedAt: null, goals: goals.A1 },
        { stop: "A2", status: "later", reachedAt: null, goals: goals.A2 },
        { stop: "B1", status: "later", reachedAt: null, goals: goals.B1 },
        { stop: "B2", status: "later", reachedAt: null, goals: goals.B2 },
      ],
    });
  });

  it("a reached stop stays reached when a goal drops", () => {
    const r = routeState({ ...base, goals: withA2(false), reached: { A2: T1 } });
    expect(r.stops[1]).toMatchObject({ stop: "A2", status: "current", reachedAt: T1 });
    expect(r.stops[2]!.status).toBe("open");
  });

  it("placement at B1 skips A1 and A2", () => {
    const o = { start: "B1", moves: [{ from: "B1", to: "B2", at: T1 }] } as const;
    expect(statuses(o)).toEqual(["skipped", "skipped", "left", "current"]);
    expect(statuses({ ...o, reached: { B1: T1 } })[2]).toBe("reached");
  });

  it("a stop left before its goals were done keeps them open, and is reached later", () => {
    const o = { ...base, moves: [{ from: "A2", to: "B1", at: T1 }] } as const;
    expect(routeState(o).stops[1]).toEqual({
      stop: "A2",
      status: "left",
      reachedAt: null,
      goals: goals.A2,
    });
    const later = routeState({ ...o, goals: withA2(true), reached: { A2: T2 } });
    expect(later.stops[1]).toMatchObject({ status: "reached", reachedAt: T2 });
    expect(later.place).toBe("B1");
  });

  it("goals done open the next stop but you stay until you move on", () => {
    const r = routeState({ ...base, goals: withA2(true), reached: { A2: T1 } });
    expect([r.place, r.stops[2]!.status, r.stops[3]!.status]).toEqual(["A2", "open", "later"]);
  });

  it("the place is the highest stop, whatever the order of the moves", () => {
    const moves = [
      { from: "A2", to: "B1", at: T2 },
      { from: "A1", to: "A2", at: T1 },
    ] as const;
    expect(routeState({ ...base, start: "A1", moves }).place).toBe("B1");
    expect(routeState({ ...base, start: "A1", moves: [...moves].reverse() }).place).toBe("B1");
    expect(routeState({ ...base, start: "B2", moves }).place).toBe("B2");
  });

  it("at the last stop everything is behind you, reached or not", () => {
    const moves = [{ from: "B1", to: "B2", at: T2 }] as const;
    const r = routeState({ ...base, start: "A1", moves, reached: { A1: T1, B2: T2 } });
    expect(r.stops.map((s) => s.status)).toEqual(["reached", "left", "left", "current"]);
    expect(r.stops[3]!.reachedAt).toBe(T2);
  });

  it("words in Anki: goals done open the next stop, and the stop is not reached", () => {
    const o = { goals: { ...goals, A2: { ...goalsOf("A2", true), words: null } } };
    expect(statuses(o)).toEqual(["skipped", "current", "open", "later"]);
    expect(statuses({ ...o, moves: [{ from: "A2", to: "B1", at: T1 }] })[1]).toBe("left");
  });

  it("a higher start level takes nothing away: reached stays reached, left stays left", () => {
    const moves = [
      { from: "A1", to: "A2", at: T1 },
      { from: "A2", to: "B1", at: T2 },
    ] as const;
    const raised = routeState({ ...base, start: "B2", moves, reached: { A1: T1 } });
    expect(raised.stops.map((s) => s.status)).toEqual(["reached", "left", "skipped", "current"]);
    expect(raised.stops[0]!.reachedAt).toBe(T1);
    expect(leftStops({ start: "B2", moves, reached: { A1: T1 } })).toEqual(["A2"]);
    // Reached, and never moved on from.
    expect(statuses({ start: "B1", reached: { A1: T1 } })).toEqual([
      "reached",
      "skipped",
      "current",
      "later",
    ]);
  });

  it("only the next stop is open, whatever is done further on", () => {
    const done = { goals: withA2(true), start: "A1" } as const;
    expect(statuses(done)).toEqual(["current", "later", "later", "later"]);
    expect(statuses({ start: "A1", reached: { A2: T1 } })).toEqual([
      "current",
      "reached",
      "later",
      "later",
    ]);
  });

  it("a stop that was reached stays so when the start level goes down", () => {
    const r = routeState({ ...base, start: "A1", reached: { B1: T1 } });
    expect(r.stops.map((s) => s.status)).toEqual(["current", "later", "reached", "later"]);
    expect(r.stops[2]!.reachedAt).toBe(T1);
  });
});
