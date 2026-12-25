import { describe, expect, it } from "vitest";
import type { WordRungRow } from "../practice/ladder.js";
import type { Rung } from "../practice/choose.js";
import { wordsGoal } from "./goal.js";

const sizes = { A1: 1000, A2: 1000, B1: 1500, B2: 1430 };
const row = (key: string, credit: Rung, rank: number | null): WordRungRow => ({
  key,
  rank,
  credit,
  use: false,
});
const haves = (...a: Parameters<typeof wordsGoal>) => wordsGoal(...a).parts.map((p) => p.have);

describe("the words goal of a stop", () => {
  it("A2 is 1,600: Understand A2 800 and Build A1 800", () => {
    const g = wordsGoal("A2", [], sizes);
    expect([g.need, g.parts.map((p) => [p.level, p.rung, p.need])]).toEqual([
      1600,
      [
        ["A2", 1, 800],
        ["A1", 2, 800],
      ],
    ]);
  });

  it("asks 80% of each level, rounded up", () => {
    const g = wordsGoal("B2", [], sizes);
    expect([g.need, g.parts.map((p) => p.need)]).toEqual([3144, [1144, 1200, 800]]);
    expect(wordsGoal("A1", [], { ...sizes, A1: 7 }).need).toBe(6);
  });

  it("a word counts at its rung and below", () => {
    expect(haves("B1", [row("kat", 3, 10)], sizes)).toEqual([0, 0, 1]);
    expect(haves("A2", [row("kat", 1, 10)], sizes)[1]).toBe(0);
    expect(haves("A2", [row("kat", 3, 10)], sizes)).toEqual([0, 1]);
    expect(haves("B1", [row("kat", 3, 1500)], sizes)).toEqual([0, 1, 0]);
  });

  it("Use is never needed", () => {
    for (const s of ["A1", "A2", "B1", "B2"] as const)
      expect(wordsGoal(s, [], sizes).parts.every((p) => p.rung <= 3)).toBe(true);
  });

  it("meaning rows count as their word once", () => {
    const rows = [row("bank~bench", 1, 300), row("bank~bank", 2, 300)];
    expect(haves("A2", rows, sizes)).toEqual([0, 1]);
    expect(haves("A1", rows, sizes)).toEqual([1]);
  });

  it("meaning rows stand in the level of the lowest rank", () => {
    const rows = [row("bank~bench", 1, 1200), row("bank", 2, 300)];
    expect(haves("A2", rows, sizes)).toEqual([0, 1]);
  });

  it("leaves out words outside the list and words with no credit", () => {
    expect(haves("A2", [row("kat", 3, null), row("hond", 0, 10)], sizes)).toEqual([0, 0]);
  });

  it("never has more than it needs", () => {
    const rows = [row("a", 2, 1), row("b", 2, 2), row("c", 2, 3)];
    const g = wordsGoal("A2", rows, { ...sizes, A1: 2 });
    expect([g.parts[1], g.have]).toEqual([{ level: "A1", rung: 2, have: 2, need: 2 }, 2]);
  });
});

it("says how many words of its levels are started while none counts", () => {
  const row = (key: string, rank: number, credit: 0 | 1) => ({ key, rank, credit, use: false });
  const sizes = { A1: 1000, A2: 1000, B1: 1500, B2: 1430 };
  const two = [row("huis", 1, 0), row("huis~thuis", 1, 0), row("kat", 2, 0), row("ver", 9000, 0)];
  expect(wordsGoal("A1", two, sizes)).toMatchObject({ have: 0, started: 2 });
  expect(wordsGoal("A1", [...two, row("boom", 3, 1)], sizes)).not.toHaveProperty("started");
  expect(wordsGoal("A1", [], sizes)).not.toHaveProperty("started");
});
