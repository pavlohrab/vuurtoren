import { describe, expect, it } from "vitest";
import { isFinished, minutesLeft, readingState } from "./textPages.js";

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

describe("minutes left", () => {
  it("a jump to the end and Finish leaves the minutes of the characters not seen", () => {
    // Every page recorded, none of them seen: the whole text is left.
    const jumped = { wordCount: 600, pages: 4, lastSegment: 4, rangesRecorded: true as const };
    expect(minutesLeft(jumped, 100)).toBe(6);
    expect(minutesLeft({ ...jumped, seenShare: 0.5 }, 100)).toBe(3);
  });

  it("a text read the old way counts its pages, as before", () => {
    expect(minutesLeft({ wordCount: 600, pages: 4, lastSegment: 2 }, 100)).toBe(3);
    expect(minutesLeft({ wordCount: 600, pages: 4, lastSegment: 2, legacySegment: 2 }, 100)).toBe(
      3,
    );
  });

  it("a text read partly before seen ranges keeps those pages", () => {
    const t = {
      wordCount: 600,
      pages: 4,
      lastSegment: 3,
      legacySegment: 2,
      rangesRecorded: true as const,
      seenShare: 0.25,
    };
    expect(minutesLeft(t, 100)).toBe(3);
  });
});
