/** The data of the list of words. */
import { describe, expect, it } from "vitest";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import {
  groupMeanings,
  loadRows,
  nextIn,
  parseSource,
  parseView,
  searchRows,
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

describe("the sentence of a met meaning", () => {
  const row = {
    key: "bank~bench",
    state: "unknown" as const,
    pKnown: 0,
    source: "app" as const,
    decks: [],
    lookups: 0,
    noteIds: [],
    gloss: "bench, sofa",
    sentence: "Hij zit op de bank.",
    sentenceHighlight: [13, 17] as [number, number],
  };
  const services = {
    ...createMockServices(),
    wordsToDecide: async () => [row],
    words: async () => [row],
  } as AppServices;

  it("is on the row in Met while reading only, with where the word stands", async () => {
    const met = await loadRows(services, null, { view: "decide", limit: 10 });
    expect(met[0]).toMatchObject({ sentence: row.sentence, sentenceHighlight: [13, 17] });
    const all = await loadRows(services, null, { view: "all", limit: 10 });
    expect(all[0]!.sentence).toBeUndefined();
  });
});

describe("a search", () => {
  const row = (key: string, gloss?: string): WordRow => {
    const word = key.split("~")[0]!;
    return { key, lemma: word, state: "learning", pKnown: null, decks: [], gloss };
  };
  const found = (rows: WordRow[], q: string) => searchRows(rows, q).map((r) => r.key);

  it("has the word itself first, then words that begin so, then the rest in their order", () => {
    const rows = [
      row("zuurbrood"),
      row("broodje"),
      row("hap", "a bite of brood"),
      row("kaas"),
      row("brood"),
      row("broodmes"),
    ];
    expect(found(rows, "Brood")).toEqual(["brood", "broodje", "broodmes", "zuurbrood", "hap"]);
  });

  it("finds a meaning by its English and keeps it under its word", () => {
    const rows = [row("zitbank"), row("bank", "bank"), row("bank~bench", "bench")];
    expect(found(rows, "bank")).toEqual(["bank", "bank~bench", "zitbank"]);
    expect(searchRows(rows, "bench")).toMatchObject([{ key: "bank~bench", meaning: true }]);
  });
});
