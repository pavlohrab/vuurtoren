import { describe, expect, it } from "vitest";
import { locateAnnotation } from "./anchor.js";

const hl = (start: number, end: number, quote: string) =>
  ({ kind: "highlight", start, end, quote }) as const;

describe("locateAnnotation", () => {
  const content = "De trein is laat. We wachten op het perron.";

  it("keeps the exact range", () => {
    expect(locateAnnotation(content, hl(3, 8, "trein"))).toEqual({ start: 3, end: 8 });
  });

  it("finds a quote moved by 12 chars", () => {
    const shifted = "x".repeat(12) + content;
    expect(locateAnnotation(shifted, hl(3, 8, "trein"))).toEqual({ start: 15, end: 20 });
  });

  it("picks the nearer of two occurrences", () => {
    const two = "trein " + "a".repeat(40) + " trein";
    expect(locateAnnotation(two, hl(40, 45, "trein"))).toEqual({ start: 47, end: 52 });
    expect(locateAnnotation(two, hl(2, 7, "trein"))).toEqual({ start: 0, end: 5 });
  });

  it("returns null when the quote is gone", () => {
    expect(locateAnnotation(content, hl(3, 8, "bus"))).toBeNull();
  });

  it("finds a bookmark's paragraph after it moved", () => {
    const text = "Eerst.\n\nWe wachten op het perron.\n\nDan de trein.";
    const before = "Een nieuwe alinea.\n\n" + text;
    const bm = { kind: "bookmark", start: 8, end: 8, quote: "We wachten" } as const;
    expect(locateAnnotation(text, bm)).toEqual({ start: 8, end: 8 });
    expect(locateAnnotation(before, bm)).toEqual({ start: 28, end: 28 });
    // A match inside a paragraph is not a paragraph start.
    expect(locateAnnotation("Zeg: We wachten.", bm)).toBeNull();
  });

  it("locates a quote after an emoji in UTF-16 units", () => {
    const text = "🚆 De trein is laat.";
    expect(locateAnnotation(text, hl(0, 5, "trein"))).toEqual({ start: 6, end: 11 });
    expect(text.slice(6, 11)).toBe("trein");
  });
});
