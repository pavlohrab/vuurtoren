/** A lesson of named words that is asked at one rung, and the lessons that are not. */
import { describe, expect, it } from "vitest";
import { STEP_OF, stageOf } from "./choose.js";
import type { EloAnswer } from "./elo.js";
import { type LessonInput, UNGRADED, buildLesson } from "./lesson.js";
import { createRng } from "./rng.js";
import type { WordSignals } from "./select.js";
import { itemState, nounPool, sentence, word } from "./testutil.js";
import type { ExerciseKind } from "./types.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 5, 18, 12).getTime();
const NAMES = ["kat", "hond", "fiets", "tafel"];

const sig = (key: string, over: Partial<WordSignals> = {}): WordSignals => ({
  key,
  state: "learning",
  pKnown: 0.5,
  hasCard: false,
  taps: 0,
  recentTaps: 0,
  netClozes: 0,
  reviewedToday: false,
  practiceSafe: false,
  onPage: false,
  onNextPages: false,
  zipf: 5,
  dismissed: false,
  ...over,
});
const right = (key: string, kind: ExerciseKind, days: number): EloAnswer => ({
  key,
  kind,
  result: 1,
  at: NOW - days * DAY,
});
/** Right at Understand on two days. */
const understood = NAMES.flatMap((k) => [
  right(k, "meaning-choice", 9),
  right(k, "word-choice", 7),
]);
const learning = NAMES.map((k) =>
  word(k, {
    state: "learning",
    pKnown: 0.5,
    article: "de",
    sentences: [
      sentence(`De ${k} staat bij de deur.`, k, { translation: `The ${k} is by the door.` }),
    ],
  }),
);
const base: LessonInput = {
  words: [...learning, ...nounPool()],
  signals: NAMES.map((k) => sig(k)),
  states: [],
  answers: understood,
  now: NOW,
  startDay: NOW - 30 * DAY,
};
const only = new Set(NAMES);
const graded = (input: LessonInput, seed = 1) =>
  buildLesson(input, createRng(seed)).filter((e) => !UNGRADED.has(e.kind));
/** What three lessons ask: the same words and kinds whatever the seed. */
const asked = (input: LessonInput) => {
  const [first, ...others] = [1, 2, 3].map((seed) =>
    graded(input, seed).map((e) => `${e.key} ${e.kind}`),
  );
  for (const other of others) expect(other).toEqual(first);
  return first!.join(", ");
};
const due = [
  itemState("kat", "recognition", { due: NOW - HOUR }),
  itemState("hond", "recall", { due: NOW - 2 * HOUR }),
];

// Written down from the lessons before a rung could be asked for.
describe("a lesson that names no rung asks what it asked before", () => {
  const { startDay: _, ...noPlan } = base;
  const built = [...understood, ...NAMES.map((k) => right(k, "scramble", 3))];
  const gaps = "fiets cloze-choice, hond cloze-choice, kat cloze-choice, tafel cloze-choice";
  it.each<[string, LessonInput, string]>([
    ["named", { ...base, only }, gaps],
    ["named, on a day without a plan", { ...noPlan, only }, gaps],
    [
      "named, with due items",
      { ...base, only, states: due },
      "kat cloze-choice, hond cloze-choice, fiets cloze-choice, tafel cloze-choice",
    ],
    [
      "named, with cards",
      { ...base, only, signals: NAMES.map((k) => sig(k, { hasCard: true })) },
      gaps,
    ],
    ["named, built before", { ...base, only, answers: built }, gaps],
    [
      "named, with a check",
      { ...base, only, knownChecks: new Set(["fiets"]) },
      "fiets word-choice, hond cloze-choice, kat cloze-choice, tafel cloze-choice",
    ],
    [
      "named, a skill off",
      { ...base, only, avoid: new Set(["recognition"] as const) },
      "fiets gender, hond gender, kat gender, tafel gender",
    ],
    ["due only", { ...base, states: due, dueOnly: true }, "kat cloze-choice"],
    ["any words", base, gaps],
    ["the plan", { ...base, only, scheduled: due }, "kat scramble, hond scramble"],
    [
      "the plan, at Build",
      { ...base, only, answers: [], scheduled: due, startAtBuild: only },
      "kat scramble, hond scramble",
    ],
  ])("%s", (_name, input, before) => {
    expect(asked(input)).toBe(before);
  });
});

describe("a lesson of named words at Build", () => {
  const atBuild = { ...base, only, atRung: 2 as const };
  const rungs = (xs: ReturnType<typeof graded>) => xs.map((e) => stageOf(STEP_OF[e.kind]));

  it("asks every word an exercise of Build, with and without the day's plan", () => {
    const { startDay: _, ...noPlan } = atBuild;
    for (const input of [atBuild, noPlan])
      for (const seed of [1, 2, 3]) {
        const got = graded(input, seed);
        expect(got.map((e) => e.key).sort()).toEqual([...NAMES].sort());
        expect(rungs(got)).toEqual([2, 2, 2, 2]);
      }
  });

  it("asks a due word there too, once, and the answer is for what is due", () => {
    const got = graded({ ...atBuild, states: due });
    expect(got).toHaveLength(4);
    expect(rungs(got)).toEqual([2, 2, 2, 2]);
    expect(
      got
        .slice(0, 2)
        .map((e) => [e.key, e.skill])
        .sort(),
    ).toEqual([
      ["hond", "recall"],
      ["kat", "recognition"],
    ]);
  });

  it("asks a word that has no such exercise what the plan would ask", () => {
    const bare = word("kat", { state: "learning", pKnown: 0.5, article: "de" });
    const words = [bare, ...base.words.filter((w) => w.key !== "kat")];
    const got = graded({ ...atBuild, words });
    expect(got).toHaveLength(4);
    const kat = got.find((e) => e.key === "kat")!;
    const scheduled = [{ key: "kat", skill: "recognition" as const }];
    const [plan] = graded({ ...base, only, words, scheduled });
    expect(stageOf(STEP_OF[kat.kind])).toBe(1);
    expect(kat.kind).toBe(plan!.kind);
  });

  it("does not take a kind that is switched off", () => {
    const got = graded({ ...atBuild, avoid: new Set(["form"] as const) });
    expect(got).toHaveLength(4);
    expect(got.map((e) => e.kind)).not.toContain("scramble");
  });

  it("a check stays a check", () => {
    const got = graded({ ...atBuild, knownChecks: new Set(["kat"]) });
    expect(got.filter((e) => e.key === "kat")).toMatchObject([{ knownCheck: true }]);
  });

  it("asks a word that is not named as before", () => {
    const { only: _, ...anyWords } = atBuild;
    expect(asked(anyWords)).toBe(asked(base));
  });
});
