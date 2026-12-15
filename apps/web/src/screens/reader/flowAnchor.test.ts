import { describe, expect, it } from "vitest";
import { firstVisibleWord, segmentAtChar } from "./flowAnchor.js";

/** A root of words, each with a fake line box: [top, bottom]. */
function fakeRoot(lines: [number, number][]): HTMLElement {
  const root = document.createElement("div");
  lines.forEach(([top, bottom], i) => {
    const el = document.createElement("span");
    el.className = "k-tok";
    el.dataset["i"] = String(i);
    el.getBoundingClientRect = () =>
      ({ top, bottom, left: 0, right: 10, width: 10, height: bottom - top }) as DOMRect;
    root.appendChild(el);
  });
  return root;
}

const charOf = (i: number) => i * 10;

describe("firstVisibleWord", () => {
  it("picks the first word whose line is partly visible", () => {
    // Word 1 is cut by the top edge (bottom 60 is below viewTop 50).
    const root = fakeRoot([
      [0, 20],
      [40, 60],
      [60, 80],
    ]);
    expect(firstVisibleWord(root, 50, 400, charOf)).toEqual({ i: 1, char: 10 });
  });

  it("skips a word that ends exactly at the top edge", () => {
    const root = fakeRoot([
      [0, 50],
      [50, 70],
    ]);
    expect(firstVisibleWord(root, 50, 400, charOf)?.i).toBe(1);
  });

  it("returns null when nothing is on screen", () => {
    const root = fakeRoot([
      [0, 20],
      [500, 520],
    ]);
    expect(firstVisibleWord(root, 50, 400, charOf)).toBeNull();
    expect(firstVisibleWord(fakeRoot([]), 0, 100, charOf)).toBeNull();
  });
});

describe("segmentAtChar", () => {
  const plans = [
    { segment: { charStart: 0, charEnd: 100 } },
    { segment: { charStart: 100, charEnd: 250 } },
    { segment: { charStart: 250, charEnd: 300 } },
  ];
  it("maps page starts and ends", () => {
    expect(segmentAtChar(plans, 0)).toBe(0);
    expect(segmentAtChar(plans, 99)).toBe(0);
    expect(segmentAtChar(plans, 100)).toBe(1);
    expect(segmentAtChar(plans, 249)).toBe(1);
    expect(segmentAtChar(plans, 250)).toBe(2);
  });
  it("is -1 outside every page", () => {
    expect(segmentAtChar(plans, 300)).toBe(-1);
    expect(segmentAtChar(plans, -1)).toBe(-1);
  });
});
