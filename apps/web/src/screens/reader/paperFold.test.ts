import { describe, expect, it } from "vitest";
import { constrain, fold, foldShading, paintFold } from "./paperFold.js";

describe("the paper fold", () => {
  it("cuts the corner off and mirrors it over the fold", () => {
    // A 100 × 200 page, its bottom-right corner pulled to the middle of the bottom edge.
    const f = fold(100, 200, 0, [100, 200], [50, 200]);
    // The fold is the vertical line x = 75: the page left of it stays.
    expect(f.keep.map((q) => q.map(Math.round))).toEqual([
      [0, 0],
      [75, 0],
      [75, 200],
      [0, 200],
    ]);
    // The strip 75…100 lands mirrored on 50…75.
    const xs = f.flap.map((q) => Math.round(q[0])).sort((a, b) => a - b);
    expect(xs[0]).toBe(50);
    expect(xs[xs.length - 1]).toBe(75);
  });

  it("keeps the whole page before the finger moves, and nothing once it's past the spine", () => {
    expect(fold(100, 200, 0, [100, 200], [99.9, 200]).keep.length).toBeGreaterThan(3);
    expect(fold(100, 200, 0, [100, 200], [-110, 200]).keep.length).toBe(0);
  });

  it("never lets the corner tear the page off its spine", () => {
    // A 100 × 200 page bound at x = 0, its bottom-right corner dragged far up and to the right.
    const [x, y] = constrain([400, -300], [100, 200], 0, 100, 200);
    expect(Math.hypot(x - 0, y - 200)).toBeLessThanOrEqual(100.001);
    expect(Math.hypot(x - 0, y - 0)).toBeLessThanOrEqual(Math.hypot(100, 200) + 0.001);
    // A corner within reach stays where it is.
    expect(constrain([60, 190], [100, 200], 0, 100, 200)).toEqual([60, 190]);
  });

  it("draws the fold once and then only moves it, frame to frame (SP5)", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const a = fold(100, 200, 0, [100, 200], [60, 190]);
    const b = fold(100, 200, 0, [100, 200], [30, 180]);
    paintFold(svg, a, "#eee", false, 0.5, "grain.png");
    expect(svg.querySelectorAll("polygon").length).toBeGreaterThan(2);
    const first = [...svg.querySelectorAll("polygon")];
    paintFold(svg, b, "#eee", false, 0.8, "grain.png");
    const again = [...svg.querySelectorAll("polygon")];
    // The same nodes, new points: the grain's image isn't made again.
    expect(again).toEqual(first);
    expect(svg.querySelectorAll("image")).toHaveLength(1);
    const fresh = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    fresh.innerHTML = foldShading(b, "#eee", false, 0.8, "grain.png");
    expect(again.map((p) => p.getAttribute("points"))).toEqual(
      [...fresh.querySelectorAll("polygon")].map((p) => p.getAttribute("points")),
    );
  });
});
