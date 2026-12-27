import { describe, expect, it } from "vitest";
import {
  AWAY_DAYS,
  GRAMMAR_SET_MAX,
  GRAMMAR_SET_MIN,
  isItemRef,
  KNOWN_CHECKS_PER_DAY,
  MASTERED_GAP_DAYS,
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
    expect(parseRef(ref.newWord("a:b"))).toEqual({ type: "n", key: "a:b" });
    expect(parseRef(ref.item("a:b", "form"))).toEqual({ type: "x", key: "a:b", skill: "form" });
  });
  it("reads the place of a sentence", () => {
    expect(ref.sentence(3)).toBe("s:3");
    expect(parseRef("s:3")).toEqual({ type: "s", index: 3 });
  });
  const malformed = [
    "s:",
    "s:x",
    "s:-1",
    "",
    "fiets",
    "z:fiets",
    "m:fiets",
    "e:fiets",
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
      GRAMMAR_SET_MIN,
      GRAMMAR_SET_MAX,
      MASTERED_GAP_DAYS,
      KNOWN_CHECKS_PER_DAY,
      AWAY_DAYS,
    ]).toEqual([5, 8, 60, 10, 3]);
  });
});
