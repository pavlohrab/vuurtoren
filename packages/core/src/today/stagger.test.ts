import { describe, expect, it } from "vitest";
import { goalAsks, STAGGER } from "./stagger.js";

it("the stagger of each stop", () => {
  expect(STAGGER.B1).toEqual([
    { level: "B1", rung: 1 },
    { level: "A2", rung: 2 },
    { level: "A1", rung: 3 },
  ]);
  expect(Object.values(STAGGER).map((s) => s.map((p) => `${p.level}${p.rung}`).join(" "))).toEqual([
    "A11",
    "A21 A12",
    "B11 A22 A13",
    "B21 B12 A23",
  ]);
  expect(
    Object.values(STAGGER)
      .flat()
      .every((p) => p.rung <= 3),
  ).toBe(true);
});

describe("a word of a lower level that the goal needs one step further (179)", () => {
  it.each([
    ["A2", "A1", 1, true],
    ["A2", "A1", 2, false],
    ["B1", "A1", 2, true],
    ["B1", "A2", 1, true],
    ["B1", "A2", 2, false],
    ["B2", "A1", 0, false],
    ["A2", "A2", 0, true],
    ["A2", "A2", 1, false],
    ["A1", "A2", 0, false],
    ["A2", null, 0, false],
  ] as const)("%s, a word of %s at %i: %s", (stop, level, rung, asks) =>
    expect(goalAsks({ stop, level, rung })).toBe(asks),
  );
});
