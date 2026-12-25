import { describe, expect, it } from "vitest";
import { checkAnswer } from "./check.js";
import { type Rung, STEP_OF, maxStep } from "./choose.js";
import { generate } from "./generate.js";
import { type WordRungRow, levelKnown, rungCounts } from "./ladder.js";
import { createRng } from "./rng.js";
import { word } from "./testutil.js";

describe("the ladder's top: write it, use it", () => {
  const fiets = word("fiets", { article: "de", glosses: ["bike"] });

  it("write: the English, the Dutch with its article", () => {
    const ex = generate("write", fiets, [], createRng(1))!;
    expect(ex).toMatchObject({
      kind: "write",
      skill: "recall",
      prompt: { text: "bike" },
      answer: "de fiets",
    });
    expect(STEP_OF.write).toBe(5);
  });

  it("write: without the article or with the other one it counts, with the right one as a note", () => {
    const ex = generate("write", fiets, [], createRng(1))!;
    expect(checkAnswer(ex, "de fiets")).toEqual({ correct: true });
    expect(checkAnswer(ex, "fiets")).toEqual({ correct: true, note: "With its article: de fiets" });
    expect(checkAnswer(ex, "het fiets")).toEqual({
      correct: true,
      note: "With its article: de fiets",
    });
    expect(checkAnswer(ex, "fietsen")).toEqual({ correct: false });
  });

  it("use is step 6, and a word can reach it", () => {
    expect(STEP_OF.use).toBe(6);
    expect(maxStep({ hardest: 5, hasCard: true, state: "learning" })).toBe(6);
    expect(generate("use", fiets, [], createRng(1))).toMatchObject({
      prompt: { text: "de fiets", hint: "bike" },
    });
  });
});

const row = (key: string, credit: Rung, rank: number | null = 10, use = false): WordRungRow => ({
  key,
  rank,
  credit,
  use,
});

describe("rungCounts", () => {
  it("counts at least each rung, and the words used right", () => {
    expect(rungCounts([row("a", 1), row("b", 2), row("c", 3)])).toEqual([3, 2, 1, 0]);
    expect(rungCounts([row("a", 0), row("b", 3, null, true)])).toEqual([1, 1, 1, 1]);
  });
});

describe("rungCounts of a word with several meanings", () => {
  it("counts the word once, at its best meaning", () => {
    const rows = [
      row("bank", 0),
      row("bank~bench", 1),
      row("bank~money", 2, 10, true),
      row("huis~home", 3),
    ];
    expect(rungCounts(rows)).toEqual([2, 2, 1, 1]);
  });
});

describe("levelKnown", () => {
  it("meaning rows count as their word once", () => {
    expect(levelKnown([row("bank~bench", 1, 300), row("bank~bank", 2, 300)], "A1")).toBe(1);
  });

  it("counts a word of the band at Understand or above", () => {
    const rows = [
      row("a", 0, 1),
      row("b", 1, 1000),
      row("c", 1, 1001),
      row("d", 1, 2000),
      row("e", 1, 2001),
      row("f", 1, 3500),
      row("g", 1, 3501),
      row("h", 3, null),
    ];
    expect((["A1", "A2", "B1", "B2"] as const).map((l) => levelKnown(rows, l))).toEqual([
      1, 2, 2, 1,
    ]);
  });
});
