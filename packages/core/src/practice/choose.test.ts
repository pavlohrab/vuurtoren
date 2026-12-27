import { describe, expect, it } from "vitest";
import { replay, type EloAnswer } from "./elo.js";
import {
  STEP_OF,
  cardGrade,
  chooseExercise,
  creditRung,
  hardestRight,
  recentKinds,
  maxStep,
  missesByPoint,
  openRung,
  passedRung,
  stageOf,
  type ChooseInput,
} from "./choose.js";
import { studyDayStart } from "../native/text.js";
import type { Exercise, ExerciseKind } from "./types.js";

const ex = (kind: ExerciseKind, choices?: number): Exercise =>
  ({
    id: kind,
    kind,
    skill: "recognition",
    key: "huis",
    instruction: "",
    prompt: { text: "" },
    answer: "x",
    ...(choices ? { choices: Array.from({ length: choices }, (_, i) => String(i)) } : {}),
  }) as Exercise;

const ALL = [
  ex("meaning-choice", 4),
  ex("cloze-choice", 4),
  ex("gender", 2),
  ex("scramble"),
  ex("cloze-typed"),
  ex("verb-form"),
];

const input = (over: Partial<ChooseInput> = {}): ChooseInput => ({
  key: "huis",
  state: "seen",
  hasCard: false,
  start: { pKnown: 0.5, recentTaps: 0, netClozes: 0 },
  candidates: ALL,
  elo: replay([]),
  answers: [],
  ...over,
});

const a = (kind: ExerciseKind, result: number, at = 1): EloAnswer => ({
  key: "huis",
  kind,
  result,
  at,
});

describe("choosing a word's exercise (5.7.3)", () => {
  it("gives a new word without a card a choice, never typing", () => {
    expect(chooseExercise(input())!.kind).toBe("meaning-choice");
  });

  it("never gives a word with a card 'pick the meaning'", () => {
    const k = chooseExercise(input({ hasCard: true, state: "learning" }))!.kind;
    expect(["cloze-choice", "gender"]).toContain(k);
  });

  it("starts a word marked known at building at most", () => {
    expect(maxStep({ hardest: 0, hasCard: true, state: "known" })).toBe(3);
    const k = chooseExercise(
      input({
        hasCard: true,
        state: "known",
        start: { pKnown: 0.97, recentTaps: 0, netClozes: 0 },
      }),
    )!.kind;
    expect(k).toBe("scramble");
  });

  it("allows typing only one step after a right build", () => {
    const answers = [a("scramble", 1)];
    expect(hardestRight(answers, "huis")).toBe(3);
    const strong = { pKnown: 0.95, recentTaps: 0, netClozes: 0 };
    const starts = new Map([["huis", strong]]);
    const k = chooseExercise(
      input({
        hasCard: true,
        state: "learning",
        start: strong,
        answers,
        elo: replay(answers, starts),
      }),
    )!.kind;
    expect(["scramble"]).toContain(k); // step 4 kinds don't exist yet, so 3 is the top
    const typedAllowed = chooseExercise(
      input({
        hasCard: true,
        state: "learning",
        start: strong,
        answers: [a("scramble", 1), a("perfect", 1, 2)],
        elo: replay([a("scramble", 1), a("perfect", 1, 2)], starts),
      }),
    )!.kind;
    expect(["cloze-typed", "verb-form", "scramble"]).toContain(typedAllowed);
  });

  it("brings a missed word back one step easier", () => {
    const k = chooseExercise(input({ hasCard: true, state: "learning", cap: 2 }))!.kind;
    expect(["cloze-choice", "gender"]).toContain(k);
  });

  it("aims near 85%: a shaky word gets an easier kind than a strong one", () => {
    const weakStart = { pKnown: 0.1, recentTaps: 3, netClozes: 0 };
    const strongStart = { pKnown: 0.95, recentTaps: 0, netClozes: 2 };
    const answers = [a("scramble", 1), a("cloze-typed", 1, 2)];
    const elo = replay(answers, new Map([["huis", strongStart]]));
    const weak = chooseExercise(
      input({ hasCard: true, state: "learning", answers: [], elo, key: "x", start: weakStart }),
    );
    const strong = chooseExercise(
      input({ hasCard: true, state: "learning", answers, elo, start: strongStart }),
    );
    expect(weak!.kind === "cloze-choice" || weak!.kind === "gender").toBe(true);
    expect(["cloze-typed", "verb-form", "scramble"]).toContain(strong!.kind);
  });

  it("counts misses per grammar point", () => {
    const m = missesByPoint(
      [
        a("gender", 0, 5),
        a("gender", 0, 6),
        a("scramble", 0, 7),
        a("gender", 1, 8),
        a("gender", 0, 1),
      ],
      2,
    );
    expect(m.get("gender")).toBe(2);
    expect(m.get("word-order")).toBe(1);
  });

  it("a grammar answer moves no rung", () => {
    expect(hardestRight([{ ...a("scramble", 1), fromTopic: true }], "huis")).toBe(0);
    expect(hardestRight([{ ...a("scramble", 1), fromTopic: true }, a("gender", 1)], "huis")).toBe(
      2,
    );
  });

  it("missesByPoint ignores topic answers", () => {
    const m = missesByPoint(
      [
        { ...a("gender", 0, 5), fromTopic: true },
        { ...a("scramble", 0, 6), fromTopic: true },
      ],
      2,
    );
    expect(m.size).toBe(0);
  });

  it("a point the AI named in your own sentence counts, even when the word was right", () => {
    const m = missesByPoint([{ ...a("use", 1, 5), point: "word-order" }], 2);
    expect(m.get("word-order")).toBe(1);
  });
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The start day, and later study days. */
const D0 = studyDayStart(1_800_000_000_000);
const [D1, D2, D3, D4] = [1, 2, 3, 4].map((n) => D0 + n * DAY + HOUR) as [
  number,
  number,
  number,
  number,
];
const TODAY_START = D0 + 10 * DAY;
const NO_FLOOR = { marked: false, cardKnown: false };

const right = (key: string, kind: ExerciseKind, at: number): EloAnswer => ({
  key,
  kind,
  result: 1,
  at,
});
const wrong = (key: string, kind: ExerciseKind, at: number): EloAnswer => ({
  ...right(key, kind, at),
  result: 0,
});

describe("rungs, card grades and rotation", () => {
  const base = input();
  const noBuildKinds = input({ candidates: ALL.filter((e) => stageOf(STEP_OF[e.kind]) !== 2) });

  it("right at Understand on one day gives credit 0, on two days 1", () => {
    expect(
      creditRung(
        [right("kat", "meaning-choice", D1), right("kat", "cloze-choice", D1 + HOUR)],
        "kat",
        D0,
        NO_FLOOR,
      ),
    ).toBe(0);
    expect(
      creditRung(
        [right("kat", "meaning-choice", D1), right("kat", "cloze-choice", D2)],
        "kat",
        D0,
        NO_FLOOR,
      ),
    ).toBe(1);
  });

  it("only right answers on the word pass a rung", () => {
    const half = { ...right("kat", "cloze-choice", D2), result: 0.5 };
    const a1 = right("kat", "meaning-choice", D1);
    expect(passedRung([a1, half], "kat")).toBe(0);
    expect(passedRung([a1, wrong("kat", "cloze-choice", D2)], "kat")).toBe(0);
    expect(passedRung([a1, right("hond", "cloze-choice", D2)], "kat")).toBe(0);
  });

  it("a rung passes on its own 2 days, whatever the rungs below", () => {
    expect(passedRung([right("kat", "scramble", D1), right("kat", "scramble", D2)], "kat")).toBe(2);
    expect(
      passedRung([right("kat", "cloze-typed", D1), right("kat", "cloze-typed", D2)], "kat"),
    ).toBe(3);
  });

  it("Build before the start day and 2 days at Build open Write", () => {
    const a = [
      right("kat", "scramble", D0 - DAY),
      right("kat", "scramble", D1),
      right("kat", "scramble", D2),
    ];
    expect(openRung(a, "kat", D0)).toBe(3);
  });

  it("a miss at Write after 2 days right there grades again", () => {
    const passed = passedRung(
      [right("kat", "cloze-typed", D1), right("kat", "cloze-typed", D2)],
      "kat",
    );
    expect(passed).toBe(3);
    expect(cardGrade({ correct: false, asked: 3, passed })).toBe("again");
  });

  it("one day at Build with nothing before leaves open rung 1", () => {
    expect(openRung([right("kat", "scramble", D1)], "kat", D0)).toBe(1);
  });

  it("Build opens after 2 days at Understand, Write after 2 days at Build", () => {
    const a = [right("kat", "meaning-choice", D1), right("kat", "cloze-choice", D2)];
    expect(openRung(a, "kat", D0)).toBe(2);
    expect(
      openRung([...a, right("kat", "scramble", D3), right("kat", "listen-build", D4)], "kat", D0),
    ).toBe(3);
  });

  it("a mark or a known card gives credit 1", () => {
    expect(creditRung([], "kat", D0, { marked: true, cardKnown: false })).toBe(1);
    expect(creditRung([], "kat", D0, { marked: false, cardKnown: true })).toBe(1);
  });

  it("a known word counts Understand as passed, so Write opens after 2 days at Build", () => {
    const one = [right("kat", "scramble", D1)];
    const two = [...one, right("kat", "listen-build", D2)];
    // Remembered on two days on its flashcard: the same Understand (300, 303).
    const remembered = { marked: false, cardKnown: false, remembered: true };
    expect(creditRung([], "kat", D0, remembered)).toBe(1);
    expect(creditRung(two, "kat", D0, remembered)).toBe(2);
    expect(openRung([], "kat", D0, 1)).toBe(2);
    expect(openRung(one, "kat", D0, 1)).toBe(2);
    expect(passedRung(two, "kat", 1)).toBe(2);
    expect(openRung(two, "kat", D0, 1)).toBe(3);
    expect(creditRung(two, "kat", D0, { marked: true, cardKnown: false })).toBe(2);
    expect(creditRung(two, "kat", D0, { marked: false, cardKnown: true })).toBe(2);
    expect(passedRung([], "kat", 1)).toBe(1);
    expect(openRung(one, "kat", D0)).toBe(1);
  });

  it("a Build answer from before the start day gives credit 2 and keeps Build open", () => {
    expect(creditRung([right("kat", "scramble", D0 - DAY)], "kat", D0, NO_FLOOR)).toBe(2);
    expect(openRung([right("kat", "scramble", D0 - DAY)], "kat", D0)).toBe(2);
    expect(openRung([right("kat", "scramble", D0 + HOUR)], "kat", D0)).toBe(1);
  });

  it("with no start day yet every answer is from before it", () => {
    expect(openRung([right("kat", "scramble", D4)], "kat", null)).toBe(2);
    expect(creditRung([right("kat", "cloze-typed", D4)], "kat", null, NO_FLOOR)).toBe(3);
    expect(openRung([right("kat", "use", D4)], "kat", null)).toBe(3);
  });

  it("a grammar answer moves no rung", () => {
    const t = (at: number) => ({ ...right("kat", "scramble", at), fromTopic: true as const });
    const u = (at: number) => ({ ...right("kat", "gender", at), fromTopic: true as const });
    expect(passedRung([u(D1), u(D2), t(D1), t(D2)], "kat")).toBe(0);
    expect(creditRung([t(D0 - DAY)], "kat", D0, NO_FLOOR)).toBe(0);
    expect(openRung([t(D0 - DAY)], "kat", D0)).toBe(1);
    expect(recentKinds([t(TODAY_START - HOUR)], "kat", TODAY_START)).toEqual([
      new Set(),
      new Set(),
    ]);
  });

  it("cardGrade: right good; miss above the passed rung hard; at or below it again", () => {
    expect(cardGrade({ correct: true, asked: 2, passed: 1 })).toBe("good");
    expect(cardGrade({ correct: false, asked: 2, passed: 1 })).toBe("hard");
    expect(cardGrade({ correct: false, asked: 1, passed: 1 })).toBe("again");
    expect(cardGrade({ correct: false, asked: 3, passed: 3 })).toBe("again");
  });

  it("atRung asks at that rung and falls back one rung when no kind fits", () => {
    expect(STEP_OF[chooseExercise({ ...base, atRung: 2 })!.kind]).toBeGreaterThanOrEqual(3);
    expect(stageOf(STEP_OF[chooseExercise({ ...base, atRung: 2 })!.kind])).toBe(2);
    expect(stageOf(STEP_OF[chooseExercise({ ...noBuildKinds, atRung: 2 })!.kind])).toBe(1);
  });

  it("atRung keeps the cap, the avoided kinds and the card rule", () => {
    expect(stageOf(STEP_OF[chooseExercise({ ...base, atRung: 3, cap: 2 })!.kind])).toBe(1);
    expect(chooseExercise({ ...base, atRung: 2, avoid: new Set(["scramble"]) })!.kind).not.toBe(
      "scramble",
    );
    expect(
      chooseExercise({ ...base, atRung: 1, hasCard: true, candidates: [ex("meaning-choice", 4)] }),
    ).toBeNull();
  });

  it("the gate caps the step; a known word keeps its floor", () => {
    expect(maxStep({ hardest: 2, hasCard: false, state: "learning", open: 1 })).toBe(2);
    expect(maxStep({ hardest: 0, hasCard: false, state: "known", open: 1 })).toBe(3);
    expect(maxStep({ hardest: 5, hasCard: false, state: "learning", open: 2 })).toBe(4);
    expect(maxStep({ hardest: 5, hasCard: false, state: "learning", open: 3 })).toBe(6);
    expect(chooseExercise({ ...base, open: 1, answers: [a("gender", 1)] })!.kind).not.toBe(
      "scramble",
    );
  });

  it("recent kinds: those of the last day asked and of today, then only the last", () => {
    const answers = [
      right("kat", "gender", TODAY_START - 9 * DAY),
      right("kat", "cloze-choice", TODAY_START - 9 * DAY + HOUR),
      right("kat", "scramble", TODAY_START - 20 * DAY),
      right("hond", "perfect", TODAY_START - HOUR),
    ];
    expect(recentKinds(answers, "kat", TODAY_START)).toEqual([
      new Set(["gender", "cloze-choice"]),
      new Set(["cloze-choice"]),
    ]);
    const today = [...answers, right("kat", "dictation", TODAY_START + HOUR)];
    expect(recentKinds(today, "kat", TODAY_START)).toEqual([
      new Set(["gender", "cloze-choice", "dictation"]),
      new Set(["dictation"]),
    ]);
    expect(recentKinds(answers, "vis", TODAY_START)).toEqual([new Set(), new Set()]);
  });
});
