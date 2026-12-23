import { describe, expect, it } from "vitest";
import { createRng } from "./rng.js";
import { buildSession } from "./session.js";
import { itemState, sentence, word } from "./testutil.js";
import type { SessionOptions, WordData } from "./types.js";

const NOW = 1_000_000;
const opts = (over: Partial<SessionOptions> = {}): SessionOptions => ({
  size: 20,
  newItems: 8,
  now: NOW,
  ...over,
});

/** n nouns with article, glosses and a sentence: supports recognition, gender, recall, form, listening. */
function vocab(n: number, over: Partial<WordData> = {}): WordData[] {
  return Array.from({ length: n }, (_, i) => {
    const lemma = `woord${i}`;
    return word(lemma, {
      article: i % 2 ? "de" : "het",
      glosses: [`meaning ${i}`],
      sentences: [sentence(`Dit is een mooi ${lemma} voor mij.`, lemma)],
      ...over,
    });
  });
}

describe("buildSession", () => {
  it("with no states offers only new items up to the cap", () => {
    const words = vocab(10);
    const s = buildSession(words, [], opts({ newItems: 5 }), createRng(1));
    expect(s).toHaveLength(5);
  });

  it("returns due items first, most overdue first (before new items)", () => {
    const words = vocab(10);
    const states = [
      itemState("woord0", "gender", { due: NOW - 10 }),
      itemState("woord1", "gender", { due: NOW - 500 }),
      itemState("woord2", "gender", { due: NOW - 100 }),
      itemState("woord3", "gender", { due: NOW + 9999 }),
    ];
    const s = buildSession(words, states, opts({ newItems: 3 }), createRng(1));
    // The due trio, all gender; different keys, so spread keeps priority order.
    expect(s.slice(0, 3).map((e) => e.key)).toEqual(["woord1", "woord2", "woord0"]);
    expect(s.slice(0, 3).every((e) => e.skill === "gender")).toBe(true);
    // Then 3 new pairs, then the not-yet-due pair as filler.
    const rest = s.slice(3);
    expect(rest).toHaveLength(4);
    expect(rest.slice(0, 3).some((e) => e.key === "woord3" && e.skill === "gender")).toBe(false);
    expect(rest[3]).toMatchObject({ key: "woord3", skill: "gender" });
  });

  it("caps new items and never re-offers tracked pairs as new", () => {
    const words = vocab(6);
    const states = words.flatMap((w) => [
      itemState(w.key, "recognition", { due: NOW + 1 }),
      itemState(w.key, "gender", { due: NOW + 1 }),
      itemState(w.key, "form", { due: NOW + 1 }),
      itemState(w.key, "recall", { due: NOW + 1 }),
    ]);
    const s = buildSession(words, states, opts({ size: 50, newItems: 4 }), createRng(1));
    const newOnes = s.filter((e) => e.skill === "listening");
    expect(newOnes.length).toBeLessThanOrEqual(4);
    expect(newOnes.length).toBeGreaterThan(0);
  });

  it("fills up to size with not-yet-due pairs, soonest first, after due and new", () => {
    const words = vocab(3);
    const states = [
      itemState("woord0", "gender", { due: NOW + 20 }),
      itemState("woord1", "gender", { due: NOW + 10 }),
    ];
    const s = buildSession(
      words,
      states,
      opts({ size: 4, newItems: 1, skills: ["gender"] }),
      createRng(1),
    );
    expect(s.map((e) => e.key)).toEqual(["woord2", "woord1", "woord0"]);
  });

  it("asks no word of `othersOnly`, neither due, new nor early", () => {
    const words = vocab(6);
    const states = [
      itemState("woord0", "gender", { due: NOW - 10 }),
      itemState("woord1", "gender", { due: NOW + 10 }),
    ];
    const othersOnly = new Set(["woord0", "woord1", "woord2"]);
    const s = buildSession(words, states, opts({ othersOnly }), createRng(1));
    expect(s.length).toBeGreaterThan(0);
    expect(s.filter((e) => othersOnly.has(e.key))).toEqual([]);
  });

  it("never exceeds size", () => {
    const s = buildSession(vocab(30), [], opts({ size: 6, newItems: 20 }), createRng(1));
    expect(s.length).toBe(6);
  });

  it("prefers learning words with low pKnown, then known; skips ignored", () => {
    const words = [
      word("kn", { state: "known", pKnown: 0.95, article: "de" }),
      word("lo", { state: "learning", pKnown: 0.2, article: "de" }),
      word("hi", { state: "learning", pKnown: 0.7, article: "de" }),
      word("ig", { state: "ignored", article: "de" }),
    ];
    const s = buildSession(words, [], opts({ newItems: 3, skills: ["gender"] }), createRng(1));
    expect(s.map((e) => e.key).sort()).toEqual(["hi", "kn", "lo"]);
    const s2 = buildSession(words, [], opts({ newItems: 1, skills: ["gender"] }), createRng(1));
    expect(s2.map((e) => e.key)).toEqual(["lo"]);
  });

  it("respects the skills filter", () => {
    const s = buildSession(vocab(5), [], opts({ skills: ["gender", "listening"] }), createRng(1));
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((e) => e.skill === "gender" || e.skill === "listening")).toBe(true);
  });

  it("skips skills a word cannot support", () => {
    const bare = [word("kaal", { pos: "ADJ" })]; // no article, sentences, forms, glosses to speak? lemma works
    const s = buildSession(bare, [], opts(), createRng(1));
    expect(s.map((e) => e.skill)).toEqual(["listening"]);
  });

  it("drops due items whose word is unknown to the session", () => {
    const s = buildSession(
      vocab(1),
      [itemState("ghost", "gender", { due: 0 })],
      opts({ newItems: 0 }),
      createRng(1),
    );
    expect(s).toEqual([]);
  });

  it("avoids the same key twice in a row when alternatives exist", () => {
    const words = vocab(6);
    const states = words.flatMap((w) => [
      itemState(w.key, "gender", { due: NOW - 5 }),
      itemState(w.key, "listening", { due: NOW - 5 }),
    ]);
    for (let seed = 1; seed <= 5; seed++) {
      const s = buildSession(words, states, opts({ newItems: 0 }), createRng(seed));
      expect(s).toHaveLength(12);
      for (let i = 1; i < s.length; i++) expect(s[i]!.key).not.toBe(s[i - 1]!.key);
    }
  });

  it("interleaves skills where possible and varies kinds", () => {
    const words = vocab(8);
    const s = buildSession(words, [], opts({ size: 20, newItems: 16 }), createRng(3));
    expect(new Set(s.map((e) => e.skill)).size).toBeGreaterThanOrEqual(4);
    expect(
      new Set(s.filter((e) => e.skill === "recognition").map((e) => e.kind)).size,
    ).toBeGreaterThan(1);
    for (let i = 1; i < s.length; i++) expect(s[i]!.key).not.toBe(s[i - 1]!.key);
  });

  it("is deterministic for a given seed", () => {
    const words = vocab(8);
    const states = [itemState("woord1", "gender", { due: NOW - 1 })];
    const a = buildSession(words, states, opts(), createRng(11));
    const b = buildSession(words, states, opts(), createRng(11));
    expect(a).toEqual(b);
    const c = buildSession(words, states, opts(), createRng(12));
    expect(c).not.toEqual(a);
  });

  it("handles empty input", () => {
    expect(buildSession([], [], opts(), createRng(1))).toEqual([]);
  });
});

describe("new items spread over words", () => {
  it("gives each word one new skill before any word gets a second", () => {
    const ws = ["appel", "boek", "fiets", "huis", "kaas"].map((l, n) =>
      word(l, { zipf: 5 - n * 0.1 }),
    );
    const ex = buildSession(ws, [], { size: 5, newItems: 5, now: NOW }, createRng(3));
    expect(new Set(ex.map((e) => e.key)).size).toBe(5);
  });
});

describe("sentence variety within a lesson", () => {
  it("a word's exercises use different sentences when it has them", () => {
    const words = vocab(6).map((w, i) =>
      i === 0
        ? {
            ...w,
            sentences: [
              sentence("Dit is een mooi woord0 voor mij.", "woord0"),
              sentence("Wij zien het woord0 elke dag hier.", "woord0"),
              sentence("Het woord0 staat in het boek daar.", "woord0"),
            ],
          }
        : w,
    );
    const states = (["recognition", "recall", "form"] as const).map((skill) =>
      itemState("woord0", skill, { due: NOW - 10 }),
    );
    const s = buildSession(words, states, opts({ newItems: 0 }), createRng(3));
    const used = s
      .filter((e) => e.key === "woord0")
      .map((e) => e.prompt.sentence ?? (e.kind === "scramble" ? e.answer : undefined))
      .filter((x): x is string => !!x);
    expect(used.length).toBeGreaterThan(1);
    expect(new Set(used).size).toBe(used.length);
  });
});

describe("a meaning choice in a session", () => {
  it("has no sentence, as the card does not show one", () => {
    const got = Array.from({ length: 10 }, (_, seed) =>
      buildSession(vocab(10), [], opts({ skills: ["recognition"] }), createRng(seed + 1)),
    )
      .flat()
      .filter((e) => e.kind === "meaning-choice");
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((e) => e.prompt.sentence === undefined)).toBe(true);
  });
});

describe("a session of chosen kinds", () => {
  const ofKinds = (words: WordData[], over: Partial<SessionOptions>) =>
    buildSession(words, [], opts(over), createRng(4));

  it("asks each word once, in the order given, with these kinds only", () => {
    const s = ofKinds(vocab(12), { kinds: ["scramble"], size: 5, newItems: 0 });
    expect(s.map((e) => [e.kind, e.key])).toEqual(
      [0, 1, 2, 3, 4].map((i) => ["scramble", `woord${i}`]),
    );
  });

  it("takes the next word in the place of one that fits no exercise", () => {
    const words = vocab(12).map((w, i) => (i % 2 ? w : { ...w, sentences: [] }));
    const s = ofKinds(words, { kinds: ["scramble"], size: 6 });
    expect(s.map((e) => e.key)).toEqual([1, 3, 5, 7, 9, 11].map((i) => `woord${i}`));
    expect(ofKinds(vocab(6, { sentences: [] }), { kinds: ["scramble"] })).toEqual([]);
  });

  it("with a share of known words it takes only sentences within the lessons' guard rail", () => {
    const words = vocab(4).map((w, i) => ({
      ...w,
      sentences: w.sentences.map((x) => ({ ...x, unknown: i % 2 })),
    }));
    const kinds = ["scramble"] as const;
    expect(ofKinds(words, { kinds }).length).toBe(4);
    expect(ofKinds(words, { kinds, coverage: 0.95 }).map((e) => e.key)).toEqual([
      "woord0",
      "woord2",
    ]);
  });

  it("asks no ignored word and none of `othersOnly`", () => {
    const words = [...vocab(3), word("weg", { article: "de", state: "ignored" })];
    const s = ofKinds(words, { kinds: ["gender"], othersOnly: new Set(["woord0"]) });
    expect(s.map((e) => e.key)).toEqual(["woord1", "woord2"]);
  });

  it("has one of a word and its meanings: the first that can be asked", () => {
    const bank = (key: string, over: Partial<WordData> = {}) =>
      word("bank", { key, article: "de", ...over });
    const keys = (words: WordData[]) => ofKinds(words, { kinds: ["gender"] }).map((e) => e.key);
    expect(keys([bank("bank~bench"), bank("bank"), ...vocab(1)])).toEqual(["bank~bench", "woord0"]);
    expect(keys([bank("bank~bench", { pos: "X" }), bank("bank")])).toEqual(["bank"]);
  });
});

describe("cards of pairs", () => {
  const cards = (words: WordData[], size: number) =>
    buildSession(words, [], opts({ kinds: ["pairs"], size }), createRng(4));
  const dutch = (xs: ReturnType<typeof cards>) => xs.flatMap((e) => e.pairs!.map((p) => p.nl));

  it.each([
    [30, 10, 2],
    [30, 20, 4],
    [30, 5, 1],
    [30, 1, 1],
    [12, 20, 2],
    [9, 10, 1],
    [5, 10, 1],
    [4, 10, 0],
  ])("%i words, size %i: %i cards of five", (n, size, count) => {
    const got = cards(vocab(n), size);
    expect(got.map((e) => [e.kind, e.pairs!.length])).toEqual(
      Array.from({ length: count }, () => ["pairs", 5]),
    );
    expect(new Set(dutch(got)).size).toBe(count * 5);
  });

  it("two words with the same English are on two cards", () => {
    const words = vocab(10).map((w, i) => (i < 4 ? { ...w, glosses: [`Same ${i % 2}`] } : w));
    const got = cards(words, 10);
    expect(got).toHaveLength(2);
    for (const e of got) expect(new Set(e.pairs!.map((p) => p.en)).size).toBe(5);
    // Three of one meaning: the third has no card to go to.
    expect(
      cards(
        vocab(10).map((w, i) => (i < 3 ? { ...w, glosses: ["same"] } : w)),
        10,
      ),
    ).toHaveLength(1);
  });

  const glossed = (glosses: string[][], n: number) =>
    vocab(n).map((w, i) => (glosses[i] ? { ...w, glosses: glosses[i] } : w));

  it("a third word with the same English gives its place to the next one", () => {
    const got = cards(glossed([["same"], ["same"], ["same"]], 12), 10);
    expect(got).toHaveLength(2);
    expect(dutch(got)).not.toContain("het woord2");
    for (const e of got) expect(new Set(e.pairs!.map((p) => p.en)).size).toBe(5);
  });

  it.each([
    [["big"], ["big, large"]],
    [["to walk"], ["walk"]],
    // "house" is right for both, also when the second shows "home".
    [["house"], ["home", "house"]],
  ])("%j and %j are not on one card", (a, b) => {
    for (const at of [
      [0, 1],
      [7, 9],
      [8, 9],
    ]) {
      const glosses: string[][] = [];
      glosses[at[0]!] = a;
      glosses[at[1]!] = b;
      const got = cards(glossed(glosses, 10), 10);
      expect(got).toHaveLength(2);
      const nl = got.map((e) => e.pairs!.map((p) => p.nl.replace(/^\S+ /, "")));
      for (const card of nl)
        expect(at.filter((i) => card.includes(`woord${i}`)).length).toBeLessThan(2);
    }
  });

  it("a word without English gives its place to the next one", () => {
    const words = vocab(20).map((w, i) => (i % 2 ? w : { ...w, glosses: [] }));
    expect(dutch(cards(words, 10))).toHaveLength(10);
  });

  it("a word and its meaning are not two pairs", () => {
    const words = [
      ...vocab(4),
      word("bank", { glosses: ["bank"] }),
      word("bank", { key: "bank~bench", glosses: ["bench"] }),
    ];
    expect(dutch(cards(words, 10)).filter((nl) => nl === "bank")).toHaveLength(1);
    expect(cards(words.slice(1), 10)).toEqual([]);
  });
});
