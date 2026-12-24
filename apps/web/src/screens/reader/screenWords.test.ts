import { describe, expect, it } from "vitest";
import { screenWords } from "./screenWords.js";

/** Each word is 10 characters. */
const charOf = (i: number) => i * 10;
const seen = (first: number, last: number, i = first) => ({ first, i, char: charOf(i), last });

describe("screenWords: from which word the screen counts", () => {
  it("a page the learner turned to counts from its first word", () => {
    const one = screenWords(null, seen(0, 9), charOf);
    expect(screenWords(one, seen(10, 19), charOf)?.from).toBe(100);
    expect(screenWords(screenWords(one, seen(10, 19), charOf), seen(0, 9), charOf)?.from).toBe(0);
  });

  it("the page cut again counts from the word the learner was at, however often", () => {
    let w = screenWords(null, seen(10, 19), charOf);
    for (const [first, last] of [
      [6, 12],
      [8, 25],
      [2, 30],
    ] as const) {
      w = screenWords(w, seen(first, last, 10), charOf);
      expect(w).toMatchObject({ first, last, from: 100 });
    }
    // A turn that was let go: the same page is on show.
    w = screenWords(w, seen(2, 30), charOf);
    expect(w?.from).toBe(100);
    // Turned on, and back.
    w = screenWords(w, seen(31, 40), charOf);
    expect(w?.from).toBe(310);
    expect(screenWords(w, seen(2, 30), charOf)?.from).toBe(20);
  });

  it("Scroll: moved lines keep it, a scroll by the learner does not", () => {
    const at = screenWords(null, seen(10, 19), charOf);
    const moved = screenWords(at, seen(4, 19), charOf, { stays: true });
    expect(moved).toMatchObject({ first: 4, i: 10, from: 100 });
    expect(screenWords(moved, seen(3, 18), charOf)?.from).toBe(30);
  });

  it("a text opened at a saved word counts from there; an open blank before the word counts", () => {
    expect(screenWords(null, seen(6, 19, 10), charOf, { opened: 100 })?.from).toBe(100);
    expect(screenWords(null, seen(0, 9, 1), charOf, { opened: 0 })?.from).toBe(0);
    // Planned again on the same word: what counted before still does.
    const at = screenWords(null, seen(8, 19, 10), charOf);
    expect(at?.from).toBe(80);
    expect(screenWords(at, seen(6, 19, 10), charOf, { opened: 0 })?.from).toBe(80);
  });

  it("no word on screen", () => {
    expect(screenWords(null, null, charOf)).toBeNull();
    expect(screenWords(null, { ...seen(0, 9), last: null }, charOf)).toBeNull();
  });
});
