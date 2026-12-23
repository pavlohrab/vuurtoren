import { describe, expect, it } from "vitest";
import {
  FINISH_SHARE,
  seenParts,
  SEEN_MS,
  addRange,
  finishedAt,
  mergeRanges,
  seenShare,
  withReadPrefix,
} from "./seen.js";

describe("seen ranges", () => {
  it("a range counts after 2 s on screen, and a text is finished at 90% of its characters", () => {
    expect(SEEN_MS).toBe(2000);
    expect(FINISH_SHARE).toBe(0.9);
  });

  it("merges ranges that overlap or touch, in text order", () => {
    expect(
      mergeRanges([
        { start: 50, end: 80 },
        { start: 0, end: 20 },
        { start: 20, end: 30 },
        { start: 60, end: 100 },
      ]),
    ).toEqual([
      [0, 30],
      [50, 100],
    ]);
  });

  it("counts each character once, inside the text", () => {
    expect(
      seenShare(
        [
          { start: 0, end: 60 },
          { start: 40, end: 100 },
        ],
        200,
      ),
    ).toBe(0.5);
    expect(seenShare([{ start: -10, end: 500 }], 200)).toBe(1);
    expect(seenShare([], 0)).toBe(0);
  });

  it("finishes the text at the range that first brings the union to 90%", () => {
    const ranges = [
      { start: 0, end: 800, at: 10 },
      { start: 800, end: 900, at: 20 },
      { start: 0, end: 1000, at: 30 },
    ];
    expect(finishedAt(ranges, 1000)).toBe(20);
    // Same answer in any order the ranges arrive in (another device's come later).
    expect(finishedAt([...ranges].reverse(), 1000)).toBe(20);
  });

  it("the same words seen twice do not finish a text", () => {
    const twice = [
      { start: 0, end: 500, at: 1 },
      { start: 0, end: 500, at: 2 },
      { start: 100, end: 600, at: 3 },
    ];
    expect(finishedAt(twice, 1000)).toBeNull();
  });

  it("an empty text is never finished", () => {
    expect(finishedAt([{ start: 0, end: 0, at: 1 }], 0)).toBeNull();
  });

  it("adds a range to a merged list and says how many characters it added", () => {
    const merged: [number, number][] = [];
    expect(addRange(merged, { start: 10, end: 20 }, 100)).toBe(10);
    expect(addRange(merged, { start: 40, end: 50 }, 100)).toBe(10);
    expect(addRange(merged, { start: 15, end: 45 }, 100)).toBe(20);
    expect(merged).toEqual([[10, 50]]);
    expect(addRange(merged, { start: 50, end: 60 }, 100)).toBe(10);
    expect(addRange(merged, { start: 0, end: 5 }, 100)).toBe(5);
    expect(addRange(merged, { start: 90, end: 500 }, 100)).toBe(10);
    expect(merged).toEqual([
      [0, 5],
      [10, 60],
      [90, 100],
    ]);
  });

  it("pages read before seen ranges count as a seen start of the text", () => {
    // Read to character 500 of 1000 on an older app, then 500 to 950 seen.
    const after = [{ start: 500, end: 950, at: 20 }];
    expect(withReadPrefix(after, 500, 1000)).toEqual({ share: 0.95, finishedAt: 20 });
    expect(withReadPrefix(after, 0, 1000)).toEqual({ share: 0.45, finishedAt: null });
    expect(withReadPrefix([], 300, 1000)).toEqual({ share: 0.3, finishedAt: null });
  });
});

describe("what was seen, range by range", () => {
  it("gives the share each range adds, and finishes where finishedAt does", () => {
    const parts = seenParts();
    expect(parts.share()).toBe(0);
    expect(parts.add({ start: 0, end: 700 }, 1000)).toBe(0.7);
    expect(parts.add({ start: 600, end: 700 }, 1000)).toBe(0);
    parts.add({ start: 800, end: 1000 }, 1000);
    expect(parts.share()).toBe(FINISH_SHARE);
  });
  it("a text with another length is measured by the first one", () => {
    const parts = seenParts();
    parts.add({ start: 0, end: 900 }, 1000);
    expect(parts.add({ start: 0, end: 900 }, 2000)).toBe(0);
    expect(parts.share()).toBe(0.9);
    parts.add({ start: 1800, end: 2000 }, 2000);
    expect(parts.share()).toBe(1);
  });
  it("a text whose length is not known gives nothing", () => {
    const parts = seenParts();
    expect(parts.add({ start: 0, end: 10 }, 0)).toBe(0);
    expect(parts.share()).toBe(0);
  });
});
