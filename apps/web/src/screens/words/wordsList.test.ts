/** The data of the list of words. */
import { describe, expect, it } from "vitest";
import {
  groupMeanings,
  leavesView,
  nextIn,
  parseSource,
  parseView,
  type WordRow,
} from "./wordsList.js";

describe("parseView", () => {
  it("reads the states of old addresses as New", () => {
    expect(["unknown", "seen", "new"].map(parseView)).toEqual(["new", "new", "new"]);
    expect([undefined, "other"].map(parseView)).toEqual(["all", "all"]);
  });
});

describe("parseSource", () => {
  it("reads text, unit and practice-again sources", () => {
    expect(parseSource("text:t-1")).toEqual({ kind: "text", textId: "t-1" });
    expect(parseSource("unit:c-9/3")).toEqual({ kind: "unit", courseId: "c-9", unit: 3 });
    expect(parseSource("practice-again")).toEqual({ kind: "practice-again" });
    expect(parseSource("unit:x")).toBeNull();
    expect(parseSource(undefined)).toBeNull();
  });
});

describe("groupMeanings", () => {
  const row = (key: string): WordRow => ({
    key,
    lemma: key.split("~")[0]!,
    state: "learning",
    pKnown: 0,
    decks: [],
  });
  it("puts a word's meanings right under it, together", () => {
    const out = groupMeanings([row("bank~bench"), row("fiets"), row("bank"), row("bank~money")]);
    expect(out.map((r) => [r.key, !!r.meaning])).toEqual([
      ["fiets", false],
      ["bank", false],
      ["bank~bench", true],
      ["bank~money", true],
    ]);
  });
  it("keeps meanings together where the first was, without their word", () => {
    const out = groupMeanings([row("bank~bench"), row("fiets"), row("bank~money")]);
    expect(out.map((r) => r.key)).toEqual(["bank~bench", "bank~money", "fiets"]);
  });
});

describe("leavesView", () => {
  it("a word marked known leaves Learning but stays in All", () => {
    expect(leavesView("learning", "known")).toBe(true);
    expect(leavesView("all", "known")).toBe(false);
    expect(leavesView("new", "seen")).toBe(false);
  });
});

describe("nextIn", () => {
  it("says when a card comes back: today (also overdue), tomorrow, in N days", () => {
    const now = new Date(2026, 10, 26, 15).getTime();
    expect(nextIn(now - 86_400_000, now)).toBe("today");
    expect(nextIn(new Date(2026, 10, 26, 23).getTime(), now)).toBe("today");
    expect(nextIn(new Date(2026, 10, 27, 8).getTime(), now)).toBe("tomorrow");
    expect(nextIn(new Date(2026, 11, 20, 8).getTime(), now)).toBe("in 24 days");
  });

  it("counts study days across a change of the clock", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/Amsterdam";
    // Summer time starts on 28 March 2027.
    const now = new Date(2027, 2, 27, 12).getTime();
    expect(nextIn(new Date(2027, 2, 29, 0, 30).getTime(), now)).toBe("tomorrow");
    process.env.TZ = zone;
  });
});
