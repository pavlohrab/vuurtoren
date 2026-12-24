import { describe, expect, it } from "vitest";
import { meaningAmongAll } from "./generate.js";
import { buildLesson, type LessonInput } from "./lesson.js";
import { createRng } from "./rng.js";
import { nounPool, word } from "./testutil.js";
import type { ExerciseKind } from "./types.js";

/** "en" has no other word of its sort in the lesson. */
const en = word("en", { pos: "CCONJ", glosses: ["and"], state: "learning" });
const NOW = 1_800_000_000_000;

const kinds = (over: Partial<LessonInput>): Set<ExerciseKind> => {
  const input: LessonInput = {
    words: [en, ...nounPool()],
    signals: [
      {
        key: "en",
        state: "learning",
        pKnown: 0.5,
        hasCard: true,
        taps: 0,
        recentTaps: 0,
        netClozes: 0,
        reviewedToday: false,
        practiceSafe: false,
        onPage: false,
        onNextPages: false,
        zipf: 5,
        dismissed: false,
      },
    ],
    states: [],
    answers: [],
    now: NOW,
    startDay: 0,
    scheduled: [{ key: "en", skill: "recall" }],
    ...over,
  };
  return new Set(
    [1, 2, 3, 4, 5].flatMap((seed) => buildLesson(input, createRng(seed)).map((ex) => ex.kind)),
  );
};
const TYPED = ["write", "dictation", "cloze-typed"];

describe("the meaning before a typed exercise", () => {
  it("an A1 learner chooses the meaning, with other sorts of words as the wrong choices", () => {
    expect([...kinds({ meaningFirst: true })].filter((k) => k !== "meet")).toEqual([
      "meaning-choice",
    ]);
  });

  it("the other levels get the typed one, as before", () => {
    const made = [...kinds({})].filter((k) => k !== "meet");
    expect(made.length).toBeGreaterThan(0);
    for (const kind of made) expect(TYPED).toContain(kind);
  });

  it("a word that passed Build is typed at A1 too", () => {
    const day = 86_400_000;
    const right = (at: number) => ({ key: "en", kind: "scramble" as const, result: 1, at });
    const answers = [right(NOW - 5 * day), right(NOW - 3 * day)] as LessonInput["answers"];
    for (const kind of kinds({ meaningFirst: true, answers, startDay: NOW - 9 * day }))
      expect(TYPED).toContain(kind);
  });

  it("a word without English has no meaning to choose", () => {
    const made = kinds({ meaningFirst: true, words: [{ ...en, glosses: [] }, ...nounPool()] });
    expect([...made]).toEqual(["dictation"]);
  });
});

describe("wrong choices of another sort", () => {
  const slecht = word("slecht", { pos: "ADJ", glosses: ["bad"] });
  const choices = (w: Parameters<typeof meaningAmongAll>[0], pool: (typeof slecht)[]) =>
    [1, 2, 3, 4, 5].map((seed) => meaningAmongAll(w, pool, createRng(seed))!.choices!);

  it("are not right by a second meaning of either word", () => {
    const erg = word("erg", { pos: "ADV", glosses: ["very"], alsoMeans: ["bad, awful"] });
    for (const made of choices(erg, [slecht, ...nounPool(3)])) expect(made).not.toContain("bad");
    for (const made of choices(slecht, [erg, ...nounPool(3)])) expect(made).not.toContain("very");
  });

  it("leave a place for a word of the same sort, however rare it is", () => {
    const own = word("goed", { pos: "ADJ", glosses: ["good"], zipf: 1, state: "unknown" });
    for (const made of choices(slecht, [...nounPool(), own])) expect(made).toContain("good");
  });
});
