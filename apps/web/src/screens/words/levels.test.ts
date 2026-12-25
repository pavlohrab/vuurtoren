import type { StarterWord } from "@app/anki";
import { describe, expect, it } from "vitest";
import {
  currentLevel,
  groupByLevel,
  inLevel,
  levelLabel,
  levelOf,
  byCredit,
  levelProgress,
  parseLevel,
  starterIndex,
  wordField,
} from "./levels.js";

/** A starter list of 1200 words: w1 … w1200 (levels 1–3, the last one 200 words). */
const WORDS: StarterWord[] = Array.from({ length: 1200 }, (_, i) => ({
  rank: i + 1,
  word: `w${i + 1}`,
  pos: "noun",
  gloss: "",
}));
const index = starterIndex(WORDS);

describe("starter levels", () => {
  it("reads levels from ranks, whatever decks exist", () => {
    expect(levelOf(index, "w1")).toBe(1);
    expect(levelOf(index, "w500")).toBe(1);
    expect(levelOf(index, "w501")).toBe(2);
    expect(levelOf(index, "huis")).toBeNull();
    expect(levelLabel(index, 1)).toBe("A1 · 1–500");
    expect(levelLabel(index, 3)).toBe("A2 · 1001–1200");
    expect(levelLabel(index, null)).toBe("Other words");
  });

  it("parses the level search param", () => {
    expect(parseLevel("2", index)).toBe(2);
    expect(parseLevel("other", index)).toBe("other");
    expect(parseLevel("4", index)).toBeNull(); // no such level
    expect(parseLevel("0")).toBeNull();
    expect(parseLevel("x")).toBeNull();
    expect(parseLevel(undefined)).toBeNull();
  });

  it("filters rows by level, or to the words outside the list", () => {
    const rows = [{ key: "w600" }, { key: "huis" }, { key: "w2" }, { key: "w900" }];
    expect(inLevel(rows, index, 2).map((r) => r.key)).toEqual(["w600", "w900"]);
    expect(inLevel(rows, index, "other").map((r) => r.key)).toEqual(["huis"]);
  });

  it("groups rows by level in rank order, other words last", () => {
    const rows = ["zon", "w900", "w3", "w501", "huis", "w1"].map((key) => ({ key }));
    expect(groupByLevel(rows, index).map((g) => [g.level, g.rows.map((r) => r.key)])).toEqual([
      [1, ["w1", "w3"]],
      [2, ["w501", "w900"]],
      [null, ["zon", "huis"]],
    ]);
  });

  it("counts known and learning words per level out of the level's size", () => {
    const words = [
      { key: "w1", state: "known" as const },
      { key: "w2", state: "known" as const },
      { key: "w3", state: "learning" as const },
      { key: "w4", state: "unknown" as const },
      { key: "w1100", state: "learning" as const },
      { key: "huis", state: "known" as const },
    ];
    const p = levelProgress(index, words);
    expect(p).toEqual([
      { level: 1, size: 500, known: 2, learning: 1 },
      { level: 2, size: 500, known: 0, learning: 0 },
      { level: 3, size: 200, known: 0, learning: 1 },
    ]);
  });
});

describe("levelProgress with meanings", () => {
  it("takes known over learning, whichever row it is on", () => {
    const p = levelProgress(index, [
      { key: "w1", state: "learning" },
      { key: "w1~love", state: "known" },
    ]);
    expect(p[0]).toMatchObject({ known: 1, learning: 0 });
  });
  it("counts from Anki only when the word's own row came from Anki", () => {
    const rows = [
      { key: "w1", state: "known" as const },
      { key: "w2~love", state: "known" as const },
      { key: "w2", state: "learning" as const },
    ];
    expect(levelProgress(index, rows, new Set(["w1", "w2~love"]))[0]?.fromAnki).toBe(1);
  });
  it("counts a word once, by its strongest meaning", () => {
    const p = levelProgress(index, [
      { key: "w1", state: "known" },
      { key: "w1~love", state: "learning" },
      { key: "w2", state: "learning" },
      { key: "w2~bench", state: "known" },
      // Known only through a meaning: the word is known in one meaning.
      { key: "w3~love", state: "known" },
      { key: "w4~love", state: "learning" },
      { key: "huis~bank", state: "known" },
    ]);
    expect(p[0]).toEqual({ level: 1, size: 500, known: 3, learning: 1 });
  });
  it("counts a merged word once, at the best rank of its names", () => {
    const p = levelProgress(
      index,
      [
        { key: "w600", state: "known", asked: ["w1"] },
        { key: "w600~love", state: "learning" },
        { key: "huis", state: "known", asked: ["w2", "w700"] },
      ],
      new Set(["huis"]),
    );
    expect(p.map((l) => [l.known, l.learning, l.fromAnki])).toEqual([
      [2, 0, 1],
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });
});

describe("byCredit", () => {
  const rung = (key: string, credit: 0 | 1 | 2 | 3) => ({ key, rank: 1, credit, use: false });
  it("a word is known from the rung it counts at, not from its state", () => {
    const words = [
      { key: "w1", state: "learning" as const },
      { key: "w2", state: "known" as const },
      { key: "w3", state: "learning" as const },
      { key: "w4", state: "ignored" as const },
    ];
    // w5 has a rung, and the learner model has no row of it.
    const rungs = [rung("w1", 1), rung("w3", 0), rung("w4", 2), rung("w5", 3)];
    expect(byCredit(words, rungs).map((w) => [w.key, w.state])).toEqual([
      ["w1", "known"],
      ["w2", "learning"],
      ["w3", "learning"],
      ["w4", "ignored"],
      ["w5", "known"],
    ]);
    expect(levelProgress(index, byCredit(words, rungs))[0]).toMatchObject({
      known: 2,
      learning: 2,
    });
  });
});

describe("currentLevel", () => {
  it("is the first level under 80% known, else the last", () => {
    const p = (level: number, known: number) => ({ level, size: 500, known, learning: 0 });
    expect(currentLevel([p(1, 450), p(2, 10), p(3, 0)])?.level).toBe(2);
    expect(currentLevel([p(1, 0), p(2, 0)])?.level).toBe(1);
    expect(currentLevel([p(1, 500), p(2, 400)])?.level).toBe(2);
    expect(currentLevel([])).toBeNull();
  });
});

describe("wordField", () => {
  type Words = Parameters<typeof wordField>[0]["words"];
  const field = (words: Words) => wordField({ starter: index, words });
  /** The squares of the words that are not new. */
  const met = (words: Words) => field(words).filter((w) => w.state !== "unknown");

  it("has one entry for each word of the list, in the order of the list", () => {
    const all = field([{ key: "huis", state: "known" }]);
    expect(all).toHaveLength(1200);
    expect(all[0]).toEqual({ key: "w1", rank: 1, state: "unknown" });
    expect(all.map((w) => w.rank)).toEqual(WORDS.map((w) => w.rank));
  });

  it("gives a word the state of its strongest meaning", () => {
    expect(
      met([
        { key: "w1", state: "learning" },
        { key: "w1~love", state: "known" },
        { key: "w2~love", state: "learning" },
        { key: "w3", state: "unknown" },
        { key: "w3~love", state: "seen" },
      ]),
    ).toEqual([
      { key: "w1", rank: 1, state: "known" },
      { key: "w2", rank: 2, state: "learning" },
      { key: "w3", rank: 3, state: "seen" },
    ]);
  });

  it("an ignored word is ignored with all its meanings, and an ignored meaning leaves its word", () => {
    expect(
      met([
        { key: "w1", state: "ignored" },
        { key: "w1~love", state: "known" },
        { key: "w2~love", state: "ignored" },
        { key: "w3~love", state: "ignored" },
        { key: "w3", state: "learning" },
      ]),
    ).toEqual([
      { key: "w1", rank: 1, state: "ignored" },
      { key: "w3", rank: 3, state: "learning" },
    ]);
  });

  it("a merged word stands at each of its names under the name that stayed, and counts at the first", () => {
    expect(
      met([
        { key: "w600", state: "known", asked: ["w1"] },
        { key: "huis", state: "learning", asked: ["w2", "w700"] },
      ]),
    ).toEqual([
      { key: "w600", rank: 1, state: "known" },
      { key: "huis", rank: 2, state: "learning" },
      { key: "w600", rank: 600, state: "known", again: true },
      { key: "huis", rank: 700, state: "learning", again: true },
    ]);
  });

  it("counts what the levels count", () => {
    const states = ["known", "learning", "seen", "ignored", "unknown"] as const;
    const words: Words = Array.from({ length: 900 }, (_, i) => ({
      key: `w${((i * 7) % 1200) + 1}${i % 5 === 0 ? "~love" : ""}`,
      state: states[(i * 3) % 5]!,
      ...(i % 50 === 1 ? { asked: [`w${1200 - i}`] } : {}),
    }));
    const all = field(words).filter((w) => !w.again);
    const at = (level: number, state: string) =>
      all.filter((w) => Math.ceil(w.rank / 500) === level && w.state === state).length;
    expect(
      [1, 2, 3].map((level) => ({
        level,
        known: at(level, "known"),
        learning: at(level, "learning"),
      })),
    ).toEqual(
      levelProgress(index, words).map(({ level, known, learning }) => ({ level, known, learning })),
    );
  });
});
