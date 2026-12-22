import { expect, it } from "vitest";
import { STAGGER } from "./stagger.js";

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
