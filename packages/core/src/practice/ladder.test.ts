import { describe, expect, it } from "vitest";
import { type WordRungRow, levelKnown, rungCounts } from "./ladder.js";
import type { Rung } from "./choose.js";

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
