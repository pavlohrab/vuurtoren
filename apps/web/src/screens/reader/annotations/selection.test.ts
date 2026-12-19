import type { AnalyzedToken } from "@app/core";
import { describe, expect, it } from "vitest";
import { extendSel, pageBounds, selRange } from "./selection.js";

const all = { min: 0, max: 9 };

describe("extendSel", () => {
  it("the end handle moves the last word forward and back", () => {
    expect(extendSel({ first: 2, last: 3 }, "end", 5, all)).toEqual({ first: 2, last: 5 });
    expect(extendSel({ first: 2, last: 5 }, "end", 2, all)).toEqual({ first: 2, last: 2 });
  });

  it("the start handle moves the first word back and forward", () => {
    expect(extendSel({ first: 2, last: 3 }, "start", 0, all)).toEqual({ first: 0, last: 3 });
    expect(extendSel({ first: 0, last: 3 }, "start", 3, all)).toEqual({ first: 3, last: 3 });
  });

  it("a handle dragged past the other swaps them", () => {
    expect(extendSel({ first: 2, last: 3 }, "end", 0, all)).toEqual({ first: 0, last: 2 });
    expect(extendSel({ first: 2, last: 3 }, "start", 5, all)).toEqual({ first: 3, last: 5 });
  });

  it("stops at the page's first and last word in Book", () => {
    const bounds = pageBounds({ first: 2, i: 2, char: 10, last: 6 }, 10, "book");
    expect(bounds).toEqual({ min: 2, max: 6 });
    expect(extendSel({ first: 3, last: 4 }, "end", 9, bounds)).toEqual({ first: 3, last: 6 });
    expect(extendSel({ first: 3, last: 4 }, "start", 0, bounds)).toEqual({ first: 2, last: 4 });
  });
});

describe("pageBounds", () => {
  const anchor = { first: 2, i: 2, char: 10, last: 6 };

  it("Scroll is the whole text", () => {
    expect(pageBounds(anchor, 10, "scroll")).toEqual({ min: 0, max: 9 });
  });

  it("Book with no measured first or last word falls back to the whole text", () => {
    expect(pageBounds({ first: null, i: 0, char: 0, last: null }, 10, "book")).toEqual({
      min: 0,
      max: 9,
    });
  });
});

describe("selRange", () => {
  // Two sentences on two hidden pages: "Ik lees. " is page 0, "Jij schrijft." page 1.
  const content = "Ik lees. Jij schrijft.";
  const tokens = [
    [0, 2],
    [3, 7],
    [7, 8],
    [9, 12],
    [13, 21],
    [21, 22],
  ].map(([start, end], i) => ({ i, start, end }) as AnalyzedToken);
  const plans = [
    { segment: { charStart: 0, charEnd: 9 } },
    { segment: { charStart: 9, charEnd: 22 } },
  ];

  it("a selection over two sentences keeps the first segment and spans both", () => {
    expect(selRange({ first: 1, last: 4 }, tokens, content, plans)).toEqual({
      start: 3,
      end: 21,
      segment: 0,
      quote: "lees. Jij schrijft",
    });
  });

  it("one word is its own range on its own page", () => {
    expect(selRange({ first: 3, last: 3 }, tokens, content, plans)).toEqual({
      start: 9,
      end: 12,
      segment: 1,
      quote: "Jij",
    });
  });
});
