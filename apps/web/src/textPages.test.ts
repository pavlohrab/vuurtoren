import { describe, expect, it } from "vitest";
import { isFinished, readingState } from "./textPages.js";

const text = (fields: { lastSegment: number; finishedAt?: number; legacySegment?: number }) => ({
  wordCount: 600,
  pages: 4,
  ...fields,
});

describe("what counts as read to the end", () => {
  it("a text whose seen ranges cover 90% is finished", () => {
    const t = text({ lastSegment: 2, finishedAt: 1 });
    expect(isFinished(t)).toBe(true);
    expect(readingState(t)).toEqual({ kind: "done" });
  });

  it("every page recorded without the ranges (a jump to the end and Finish) is not finished", () => {
    const t = text({ lastSegment: 4 });
    expect(isFinished(t)).toBe(false);
    expect(readingState(t)).toEqual({ kind: "reading", page: 4, pages: 4 });
  });

  it("a text read to its end before seen ranges stays finished", () => {
    expect(isFinished(text({ lastSegment: 4, legacySegment: 4 }))).toBe(true);
    expect(isFinished(text({ lastSegment: 4, legacySegment: 3 }))).toBe(false);
  });

  it("a new text and a text being read stay as they were", () => {
    expect(readingState(text({ lastSegment: 0 }))).toEqual({ kind: "new" });
    expect(readingState(text({ lastSegment: 1 }))).toEqual({ kind: "reading", page: 2, pages: 4 });
  });
});
