import { type OutlineEntry, paragraphStarts } from "@app/core";
import { describe, expect, it } from "vitest";
import { bookmarkPlace, headingAt, paragraphAt, snapToTick } from "./places.js";

// Three paragraphs: at 0, 12 and 25.
const content = "One two six.\n\nSeven eight.\n\nNine ten.";
const starts = paragraphStarts(content);
/** Token i starts at char 5 * i, so tokens 0-2 are in the first paragraph, 3-4 in the second. */
const charOf = (i: number) => i * 5;

describe("paragraphAt", () => {
  it("is the start of the paragraph that holds the character", () => {
    expect(starts).toEqual([0, 14, 28]);
    expect(paragraphAt(starts, 0)).toBe(0);
    expect(paragraphAt(starts, 13)).toBe(0);
    expect(paragraphAt(starts, 14)).toBe(14);
    expect(paragraphAt(starts, 20)).toBe(14);
    expect(paragraphAt(starts, 200)).toBe(28);
  });

  it("is the first paragraph before it starts, and 0 for a text with none", () => {
    expect(paragraphAt([3, 10], 1)).toBe(3);
    expect(paragraphAt([], 5)).toBe(0);
  });
});

describe("bookmarkPlace", () => {
  it("Book takes the page's first character, also when its paragraph started on the page before", () => {
    // The screen opens on token 4 (char 20, inside the paragraph at 14); the reader's word is
    // token 6 (char 30), in the paragraph at 28.
    const anchor = { first: 4, i: 6, char: 30, last: 8 };
    expect(bookmarkPlace(starts, anchor, "book", charOf)).toBe(20);
    // A page that opens on a paragraph start takes that start.
    expect(bookmarkPlace(starts, { ...anchor, first: 0 }, "book", (i) => i * 14)).toBe(0);
  });

  it("Scroll uses the top word", () => {
    const anchor = { first: 4, i: 6, char: 30, last: 8 };
    expect(bookmarkPlace(starts, anchor, "scroll", charOf)).toBe(28);
  });

  it("Book falls back to the reader's word when the first word is not known", () => {
    expect(bookmarkPlace(starts, { first: null, i: 3, char: 15, last: null }, "book", charOf)).toBe(
      14,
    );
    expect(
      bookmarkPlace(starts, { first: 9, i: 3, char: 15, last: null }, "book", () => undefined),
    ).toBe(14);
  });
});

describe("headingAt", () => {
  const outline: OutlineEntry[] = [
    { level: 1, text: "Part one", char: 0 },
    { level: 2, text: "A chapter", char: 14 },
    { level: 2, text: "Another", char: 28 },
  ];

  it("is the last heading at or before the character", () => {
    expect(headingAt(outline, 0)?.text).toBe("Part one");
    expect(headingAt(outline, 20)?.text).toBe("A chapter");
    expect(headingAt(outline, 28)?.text).toBe("Another");
  });

  it("is null before the first heading and for a text without headings", () => {
    expect(headingAt([{ level: 2, text: "Late", char: 10 }], 4)).toBeNull();
    expect(headingAt([], 4)).toBeNull();
  });
});

describe("snapToTick", () => {
  // 10 px a page on the track.
  it("lands on a tick within the given pixels", () => {
    expect(snapToTick(5.6, [2, 6], 8, 10)).toBe(6);
    expect(snapToTick(6.8, [2, 6], 8, 10)).toBe(6);
    expect(snapToTick(5.2, [2, 6], 8, 10)).toBe(6);
  });

  it("stays where it is further away, or with no ticks", () => {
    expect(snapToTick(5, [2, 6], 8, 10)).toBe(5);
    expect(snapToTick(5, [], 8, 10)).toBe(5);
  });

  it("takes the nearest of two ticks in reach", () => {
    expect(snapToTick(10, [9.4, 10.3], 8, 10)).toBe(10.3);
  });
});
