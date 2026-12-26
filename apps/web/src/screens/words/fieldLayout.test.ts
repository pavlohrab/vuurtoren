/** Where the squares of the picture stand, and where the keys go in it. */
import { describe, expect, it } from "vitest";
import { bandsOf, layField, moveIn, placeOf, squareAt } from "./fieldLayout.js";

const ranks = Array.from({ length: 4930 }, (_, i) => ({ rank: i + 1 }));
const bands = bandsOf(ranks);
const lay = (width: number, height: number, dpr = 1) => layField(bands, { width, height, dpr });

it("the levels start where the list's do, each on a row of its own", () => {
  expect(bands).toEqual([
    { name: "A1", from: 0, count: 1000 },
    { name: "A2", from: 1000, count: 1000 },
    { name: "B1", from: 2000, count: 1500 },
    { name: "B2", from: 3500, count: 1430 },
  ]);
  const f = lay(760, 640);
  for (const b of f.bands) expect(placeOf(f, b.from)).toEqual({ x: 0, y: b.top });
});

describe("the size", () => {
  it("fits the room it has", () => {
    for (const [w, h] of [
      [760, 640],
      [1100, 900],
      [900, 640],
    ] as const) {
      const f = lay(w, h);
      expect(f.cols * f.cell).toBeLessThanOrEqual(w);
      expect(f.height).toBeLessThanOrEqual(h);
    }
  });

  it("keeps squares of 8 px in a small window, which then scrolls", () => {
    for (const w of [120, 390, 560]) {
      const f = lay(w, 200);
      expect(f.cell).toBeGreaterThanOrEqual(8);
      expect(f.cols * f.cell).toBeLessThanOrEqual(w);
      expect(f.height).toBeGreaterThan(200);
    }
  });

  it("a square is a whole number of the screen's points at any zoom", () => {
    for (const dpr of [1, 1.1, 1.25, 1.5, 2]) {
      const points = lay(760, 640, dpr).cell * dpr;
      expect(points).toBeCloseTo(Math.round(points), 6);
    }
  });
});

it("a point finds the square that is drawn there, and nothing beside the squares", () => {
  const f = lay(760, 640);
  for (const i of [0, 7, 999, 1000, 2345, 4929]) {
    const { x, y } = placeOf(f, i);
    expect(squareAt(f, x + f.cell / 2, y + f.cell / 2)).toBe(i);
  }
  const last = placeOf(f, 4929);
  expect(squareAt(f, last.x + f.cell * 1.5, last.y + 1)).toBe(-1);
  expect(squareAt(f, -1, 5)).toBe(-1);
  expect(squareAt(f, 5, f.height + 1)).toBe(-1);
  // Between two levels.
  expect(squareAt(f, 5, f.bands[1]!.top - 1)).toBe(-1);
});

describe("the keys", () => {
  const f = lay(760, 640);
  const go = (i: number, key: string, ctrl = false) => moveIn(f, i, key, ctrl);

  it("the arrows go one square, also over the end of a row and a level", () => {
    expect(go(10, "ArrowRight")).toBe(11);
    expect(go(1000, "ArrowLeft")).toBe(999);
    expect(go(3, "ArrowDown")).toBe(3 + f.cols);
    expect(go(1003, "ArrowUp")).toBe(Math.floor(999 / f.cols) * f.cols + 3);
    // The row above ends before this square: its last one.
    const short = 1000 % f.cols;
    if (short) expect(go(1000 + f.cols - 1, "ArrowUp")).toBe(999);
  });

  it("stop at the ends", () => {
    expect(go(0, "ArrowLeft")).toBe(0);
    expect(go(0, "ArrowUp")).toBe(0);
    expect(go(4929, "ArrowRight")).toBe(4929);
    expect(go(4929, "ArrowDown")).toBe(4929);
  });

  it("Home and End go over the row, with Ctrl over the picture, and Page over the levels", () => {
    expect(go(f.cols + 5, "Home")).toBe(f.cols);
    expect(go(f.cols + 5, "End")).toBe(2 * f.cols - 1);
    expect(go(995, "End")).toBe(999);
    expect(go(2500, "Home", true)).toBe(0);
    expect(go(2500, "End", true)).toBe(4929);
    expect(go(5, "PageDown")).toBe(1000);
    expect(go(1500, "PageUp")).toBe(1000);
    expect(go(1000, "PageUp")).toBe(0);
    expect(go(4000, "PageDown")).toBe(4929);
  });

  it("another key is not one of the picture", () => expect(go(5, "x")).toBeNull());
});
