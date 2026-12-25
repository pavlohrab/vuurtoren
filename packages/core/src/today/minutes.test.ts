import { describe, expect, it } from "vitest";
import {
  daySize,
  grammarShare,
  MINUTES,
  minutesFromNewWords,
  newWordPlaces,
  newWordRange,
  paceOf,
} from "./minutes.js";

describe("the minutes a day in numbers (S12)", () => {
  it("the table of the spec at 30 seconds an item", () => {
    const rows = MINUTES.map((m) => {
      const n = daySize(m, 30);
      const w = newWordRange(m, n);
      return [n, grammarShare(m, n, false), w.most, w.few];
    });
    expect(rows).toEqual([
      [10, 1, 3, 1],
      [20, 5, 5, 2],
      [30, 8, 8, 3],
      [40, 10, 10, 4],
      [60, 15, 15, 6],
      [90, 23, 23, 9],
    ]);
  });

  it("a slow learner still gets 5 items", () =>
    expect([daySize(5, 60), daySize(20, 60), daySize(20, 15)]).toEqual([5, 20, 80]));

  it("the pace is 30 until 3 days, then the median of 14", () => {
    const day = (sec: number) => ({ ms: sec * 1000 * 10, items: 10 });
    expect(paceOf([day(20), day(20)])).toBe(30);
    expect(paceOf([day(20), day(24), day(50)])).toBe(24);
    expect(paceOf([...Array(14).fill(day(20)), ...Array(30).fill(day(50))])).toBe(20);
    expect([paceOf(Array(3).fill(day(5))), paceOf(Array(3).fill(day(90)))]).toEqual([15, 60]);
  });

  it("a day with no item is left out of the pace", () => {
    const day = { ms: 200_000, items: 10 };
    const none = { ms: 0, items: 0 };
    expect(paceOf([none, day, day])).toBe(30);
    expect(paceOf([none, day, day, day])).toBe(20);
  });

  it("3 in 10 new words are for the level", () => {
    expect([10, 5, 3, 1].map((n) => newWordPlaces(n))).toEqual([
      { level: 3, saved: 7 },
      { level: 2, saved: 3 },
      { level: 1, saved: 2 },
      { level: 0, saved: 1 },
    ]);
  });

  it("all topics mastered: a twelfth", () => expect(grammarShare(20, 40, true)).toBe(3));

  it("the old New words a day as minutes", () => {
    expect([0, 3, 4, 5, 7, 10, 13, 15, 18, 20, 200].map(minutesFromNewWords)).toEqual([
      5, 5, 10, 10, 15, 20, 30, 30, 45, 45, 45,
    ]);
  });
});
