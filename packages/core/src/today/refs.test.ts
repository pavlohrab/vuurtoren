import { describe, expect, it } from "vitest";
import {
  AWAY_DAYS,
  BACKLOG,
  DAY_BACK_NEW_WORDS,
  EXTRA_MAX,
  EXTRA_MIN,
  EXTRAS_PER_WEEK,
  GRAMMAR_EXTRA_MAX,
  GRAMMAR_EXTRA_MIN,
  GRAMMAR_PER_WEEK,
  GRAMMAR_PER_WEEK_B1,
  KNOWN_CHECKS_PER_DAY,
  MASTERED_GAP_DAYS,
  MAX_CAP,
  NEW_WORDS_PER_DAY,
  NORMAL_CAP,
  USUAL_PLANS,
  isItemRef,
  newWordsPerDayOf,
  parseRef,
  ref,
} from "./refs.js";

describe("item refs", () => {
  it("round-trips every kind", () => {
    expect(parseRef(ref.item("fiets", "recall"))).toEqual({
      type: "x",
      key: "fiets",
      skill: "recall",
    });
    expect(parseRef(ref.card(42))).toEqual({ type: "c", cardId: 42 });
    expect(parseRef(ref.newWord("huis"))).toEqual({ type: "n", key: "huis" });
    expect(parseRef(ref.grammar("separable-verbs", 7))).toEqual({
      type: "g",
      topic: "separable-verbs",
      index: 7,
    });
  });
  it("keeps keys with colons and meaning rows", () => {
    expect(parseRef(ref.known("bank~bench"))).toEqual({ type: "k", key: "bank~bench" });
    expect(parseRef(ref.met("a:b"))).toEqual({ type: "m", key: "a:b" });
    expect(parseRef(ref.mistake("a:b"))).toEqual({ type: "e", key: "a:b" });
    expect(parseRef(ref.item("a:b", "form"))).toEqual({ type: "x", key: "a:b", skill: "form" });
  });
  const malformed = [
    "",
    "fiets",
    "z:fiets",
    "n:",
    "x:fiets",
    "x:\u0000recall",
    "x:fiets\u0000smell",
    "c:",
    "c:fiets",
    "c:1.5",
    "g:prepositions",
    "g::0",
    "g:prepositions:",
    "g:prepositions:-1",
    "g:prepositions:x",
  ];
  it.each(malformed)("%j is no ref", (r) => {
    expect(() => parseRef(r)).toThrow("item ref");
    expect(isItemRef(r)).toBe(false);
  });
  it("a ref that is no text is no ref", () => {
    expect([isItemRef(3), isItemRef(null), isItemRef(ref.card(3))]).toEqual([false, false, true]);
  });
  it("holds the spec's numbers", () => {
    expect([
      NORMAL_CAP,
      MAX_CAP,
      NEW_WORDS_PER_DAY,
      EXTRA_MIN,
      EXTRA_MAX,
      GRAMMAR_EXTRA_MIN,
      GRAMMAR_EXTRA_MAX,
      BACKLOG,
    ]).toEqual([50, 80, 10, 5, 10, 5, 8, 20]);
    expect([
      EXTRAS_PER_WEEK,
      GRAMMAR_PER_WEEK,
      GRAMMAR_PER_WEEK_B1,
      MASTERED_GAP_DAYS,
      KNOWN_CHECKS_PER_DAY,
      AWAY_DAYS,
      USUAL_PLANS,
      DAY_BACK_NEW_WORDS,
    ]).toEqual([5, 2, 5, 60, 10, 3, 14, 10]);
  });
  it("reads a stored New words a day as 5 to 100, an Anki 0 as 0", () => {
    expect([
      newWordsPerDayOf(0, false),
      newWordsPerDayOf(0, true),
      newWordsPerDayOf(3, true),
      newWordsPerDayOf(13, false),
      newWordsPerDayOf(150, false),
    ]).toEqual([5, 0, 5, 13, 100]);
  });
  it("reads a stored New words a day that is no number as the default", () => {
    expect(newWordsPerDayOf(Number.NaN, false)).toBe(NEW_WORDS_PER_DAY);
    expect(newWordsPerDayOf(undefined as unknown as number, true)).toBe(NEW_WORDS_PER_DAY);
  });
});
