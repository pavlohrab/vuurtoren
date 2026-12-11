import { describe, expect, it } from "vitest";
import {
  bandOf,
  defaultRenderMode,
  estimateVocabulary,
  expectedUnknown,
  textDifficulty,
  updateStaircase,
} from "./staircase.js";
import { known, learning, model, tokenize } from "./testutil.js";
import type { ReadingOutcome, SegmentPlan, StaircaseState } from "./types.js";

const S = (t: number, b: number): StaircaseState => ({ targetCoverage: t, newWordBudget: b });
/** The two values the planner and the other screens read. */
const tb = (s: StaircaseState) => S(s.targetCoverage, s.newWordBudget);
/** A page read with `lookups` look-ups and `expected` expected unknown words (per 100 words). */
const page = (lookups: number, expected: number, extra: Partial<ReadingOutcome> = {}) => ({
  clozeAccuracy: null,
  lookupsPer100: lookups,
  signal: { lookupsPer100: lookups, expectedPer100: expected },
  ...extra,
});
const run = (s: StaircaseState, pages: ReadingOutcome[]) => pages.reduce(updateStaircase, s);
const twice = (o: ReadingOutcome) => [o, o];

describe("updateStaircase: look-ups set the new words and the coverage target", () => {
  it("many look-ups against the expected unknown words: fewer new words, higher T", () => {
    expect(tb(run(S(0.98, 3), twice(page(10, 5))))).toEqual(S(0.99, 2));
  });

  it("few look-ups against the expected: more new words, lower T", () => {
    expect(tb(run(S(0.98, 3), twice(page(1, 5))))).toEqual(S(0.97, 4));
  });

  it("a ratio between the two holds", () => {
    expect(tb(run(S(0.98, 3), twice(page(3, 5))))).toEqual(S(0.98, 3));
  });

  it("one page alone never steps, however clear", () => {
    expect(tb(updateStaircase(S(0.98, 3), page(20, 10)))).toEqual(S(0.98, 3));
  });

  it("waits for enough expected unknown words before it decides", () => {
    // An easy text: 1 expected unknown per 100 words, two look-ups each page (ratio 2).
    let s = run(S(0.98, 3), Array<ReadingOutcome>(9).fill(page(2, 1)));
    expect(tb(s)).toEqual(S(0.98, 3));
    s = updateStaircase(s, page(2, 1));
    expect(tb(s)).toEqual(S(0.99, 2));
  });

  it("a block with no look-up at all holds (skimmed, or the learner does not tap)", () => {
    expect(tb(run(S(0.98, 3), twice(page(0, 5))))).toEqual(S(0.98, 3));
  });

  it("starts a new block after each decision", () => {
    const s = run(S(0.98, 3), twice(page(10, 5)));
    expect(tb(updateStaircase(s, page(10, 5)))).toEqual(S(0.99, 2));
    expect(tb(run(s, twice(page(10, 5))))).toEqual(S(0.99, 1));
  });

  it("pools pages: easy, middling, easy does not step (replaces the two-in-a-row lean)", () => {
    // Pages 1+2 pool to 4/10 = 0.4, which holds and closes the block; page 3 starts a new one.
    const s = run(S(0.98, 3), [page(1, 5), page(3, 5), page(1, 5)]);
    expect(tb(s)).toEqual(S(0.98, 3));
  });

  it("a page with nothing to count adds nothing, not even a page", () => {
    const s = run(S(0.98, 3), [page(1, 5), page(0, 0), page(0, 0)]);
    expect(tb(s)).toEqual(S(0.98, 3));
    expect(tb(updateStaircase(s, page(1, 5)))).toEqual(S(0.97, 4));
  });

  it("T steps 0.01 until the first reversal, then 0.005 (Levitt p. 471)", () => {
    let s = run(S(0.98, 3), twice(page(1, 5)));
    expect(s.targetCoverage).toBe(0.97);
    s = run(s, twice(page(10, 5)));
    expect(s.targetCoverage).toBe(0.975);
    s = run(s, twice(page(1, 5)));
    expect(s.targetCoverage).toBe(0.97);
  });

  it("keeps the bounds: T in [0.92, 0.99], B in [1, 5]", () => {
    expect(tb(run(S(0.92, 5), twice(page(1, 5))))).toEqual(S(0.92, 5));
    expect(tb(run(S(0.99, 1), twice(page(15, 5))))).toEqual(S(0.99, 1));
    expect(tb(run(S(0.925, 4), twice(page(1, 5))))).toEqual(S(0.92, 5));
  });

  it("does not accumulate float error over many steps", () => {
    let s = S(0.98, 1);
    for (let i = 0; i < 40; i++) s = updateStaircase(s, page(1, 5));
    expect(tb(s)).toEqual(S(0.92, 5));
    for (let i = 0; i < 60; i++) s = updateStaircase(s, page(15, 5));
    expect(tb(s)).toEqual(S(0.99, 1));
  });

  it("blank answers do not move B or T (they steer the blanks)", () => {
    const blanks = { clozeAccuracy: 0, lookupsPer100: 0, blankCredits: [0, 0, 0] };
    expect(tb(run(S(0.98, 3), [blanks, blanks, blanks]))).toEqual(S(0.98, 3));
    const good = { clozeAccuracy: 1, lookupsPer100: 0, blankCredits: [1, 1, 1] };
    expect(tb(run(S(0.98, 3), [good, good, good]))).toEqual(S(0.98, 3));
  });

  it("without the look-up signal (an older caller) nothing moves", () => {
    const old = { clozeAccuracy: null, lookupsPer100: 9 };
    expect(run(S(0.98, 3), [old, old, old, old])).toEqual(S(0.98, 3));
  });

  it("reads an old stored state with a lean and drops it", () => {
    const old = { ...S(0.98, 3), lean: -1 } as StaircaseState;
    const s = updateStaircase(old, page(1, 5));
    expect(tb(s)).toEqual(S(0.98, 3));
    expect(s).not.toHaveProperty("lean");
  });

  describe("with the English on screen (A6)", () => {
    const gloss = (l: number, e: number) => page(l, e, { englishShown: true });

    it("few look-ups are never easy", () => {
      expect(tb(run(S(0.98, 3), [gloss(1, 5), gloss(1, 5), gloss(1, 5)]))).toEqual(S(0.98, 3));
    });

    it("a block with a Gloss page in it is not easy either", () => {
      expect(tb(run(S(0.98, 3), [page(1, 5), gloss(1, 5)]))).toEqual(S(0.98, 3));
    });

    it("many look-ups are still hard", () => {
      expect(tb(run(S(0.98, 3), twice(gloss(10, 5))))).toEqual(S(0.99, 2));
    });

    it("Side by side (every word has its English, nothing to count) never moves", () => {
      // The reader counts no look-up and no expected unknown word under English on screen.
      const side = page(0, 0, { englishShown: true, lookupsPer100: 12 });
      let s = S(0.98, 3);
      for (let i = 0; i < 50; i++) s = updateStaircase(s, side);
      expect(s).toEqual(S(0.98, 3));
    });
  });
});

describe("updateStaircase: blank answers set the blanks (Kaernbach 1991)", () => {
  const blanks = (...credits: number[]): ReadingOutcome => ({
    clozeAccuracy: credits.reduce((a, c) => a + c, 0) / credits.length,
    lookupsPer100: 0,
    blankCredits: credits,
  });

  it("a missed blank makes the next blanks easier: better-known words only", () => {
    expect(updateStaircase(S(0.98, 3), blanks(0)).blankCut).toBe(0.68);
  });

  it("a right blank makes them a little harder, a quarter of the miss step", () => {
    expect(updateStaircase(S(0.98, 3), blanks(1)).blankCut).toBe(0.58);
  });

  it("partial credit at the target 0.80 holds", () => {
    expect(updateStaircase(S(0.98, 3), blanks(0.8)).blankCut).toBe(0.6);
  });

  it("halves the step once, after the third reversal (Levitt p. 471)", () => {
    const cuts: number[] = [];
    let s = S(0.98, 3);
    for (const c of [1, 0, 1, 0, 1, 0]) {
      s = updateStaircase(s, blanks(c));
      cuts.push(s.blankCut!);
    }
    expect(cuts).toEqual([0.58, 0.66, 0.64, 0.68, 0.67, 0.71]);
  });

  it("keeps the cut in [0.5, 0.9]", () => {
    expect(updateStaircase(S(0.98, 3), blanks(0, 0, 0, 0, 0, 0, 0)).blankCut).toBe(0.9);
    expect(updateStaircase(S(0.98, 3), blanks(...Array<number>(30).fill(1))).blankCut).toBe(0.5);
  });

  it("no blanks leave it where it is", () => {
    let s: StaircaseState = { ...S(0.98, 3), blankCut: 0.72 };
    for (let i = 0; i < 30; i++)
      s = updateStaircase(s, { clozeAccuracy: null, lookupsPer100: 0, blankCredits: [] });
    expect(s.blankCut).toBe(0.72);
  });
});

/** Seeded random numbers (mulberry32), so the simulations are the same on every run. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function poisson(mean: number, r: () => number): number {
  const l = Math.exp(-mean);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > l);
  return k - 1;
}

describe("simulated learners", () => {
  it("blank accuracy settles near 0.80", () => {
    // Recall of a blank rises with the cut (better-known words only): 0.8 at a cut of 0.75.
    const recall = (cut: number) => 1 / (1 + Math.exp(-12 * (cut - 0.75) - Math.log(4)));
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = rng(seed);
      let s = S(0.98, 3);
      const answers: number[] = [];
      const cuts: number[] = [];
      for (let p = 0; p < 100; p++) {
        const credits = [0, 0, 0].map(() => (r() < recall(s.blankCut ?? 0.6) ? 1 : 0));
        answers.push(...credits);
        s = updateStaircase(s, { clozeAccuracy: null, lookupsPer100: 0, blankCredits: credits });
        cuts.push(s.blankCut!);
      }
      const late = answers.slice(60);
      const acc = late.reduce((a, c) => a + c, 0) / late.length;
      expect(acc).toBeGreaterThan(0.74);
      expect(acc).toBeLessThan(0.86);
      const lateCuts = cuts.slice(20);
      const mean = lateCuts.reduce((a, c) => a + c, 0) / lateCuts.length;
      expect(Math.abs(mean - 0.75)).toBeLessThan(0.05);
      // A run of misses can touch the top for a page; it comes back down.
      const atBound = lateCuts.filter((c) => c <= 0.5 || c >= 0.9).length / lateCuts.length;
      expect(atBound).toBeLessThan(0.05);
    }
  });

  it("new words settle when look-ups rise with them, and stay off the bounds", () => {
    // Look-ups per expected unknown word rise with the new words shown: 0.2 at B=1 to 1.2 at B=5.
    const ratio = (b: number) => 0.25 * b - 0.05;
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const start of [1, 3, 5]) {
        const r = rng(seed * 10 + start);
        let s = S(0.98, start);
        const bs: number[] = [];
        for (let p = 0; p < 300; p++) {
          const expected = 3;
          const lookups = poisson(ratio(s.newWordBudget) * expected, r);
          s = updateStaircase(s, page(lookups, expected));
          bs.push(s.newWordBudget);
        }
        const settled = bs.slice(30);
        const atBound = settled.filter((b) => b === 1 || b === 5).length / settled.length;
        expect(atBound).toBeLessThan(0.05);
        const mean = settled.reduce((a, c) => a + c, 0) / settled.length;
        expect(mean).toBeGreaterThan(2);
        expect(mean).toBeLessThan(4);
        if (start === 3) expect(bs.slice(0, 6).every((b) => b > 1 && b < 5)).toBe(true);
      }
    }
  });

  it("a Gloss reader who looks up 0.7 of the expected words is not walked to a bound", () => {
    // With the English on screen only "hard" is possible; by chance alone it must stay rare.
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = rng(seed);
      let s = S(0.98, 3);
      for (let p = 0; p < 300; p++)
        s = updateStaircase(s, page(poisson(0.7 * 3, r), 3, { englishShown: true }));
      expect(s.newWordBudget).toBeGreaterThan(1);
    }
  });

  it("with no blanks and no look-ups nothing moves, in any mode", () => {
    for (const englishShown of [false, true]) {
      let s = S(0.98, 3);
      for (let p = 0; p < 200; p++)
        s = updateStaircase(s, { ...page(0, 3), englishShown, blankCredits: [] });
      expect(s.targetCoverage).toBe(0.98);
      expect(s.newWordBudget).toBe(3);
      expect(s.blankCut).toBeUndefined();
    }
  });
});

describe("expectedUnknown", () => {
  const toks = tokenize("aa bb cc dd. ee ff gg hh.", { dd: { particle_of: 2 } });
  const plan = (clozes: number[] = []): SegmentPlan => ({
    segment: { index: 0, tokenStart: 0, tokenEnd: toks.length, charStart: 0, charEnd: 0 },
    tokens: toks.map((t) => ({
      i: t.i,
      label: !t.is_word ? ("nonword" as const) : ("known" as const),
      key: t.is_word ? t.lemma : null,
      pKnown: t.text === "aa" ? 0.2 : t.text === "bb" ? 0.9 : t.text === "dd" ? 0 : 1,
    })),
    coverage: 1,
    newTypes: [],
    introduce: [],
    gloss: [],
    clozes,
  });

  it("sums 1 - pKnown over the page's counted words", () => {
    expect(expectedUnknown(plan(), toks, new Set())).toBeCloseTo(0.9, 10);
  });

  it("leaves out words with their English on screen, and blanks", () => {
    expect(expectedUnknown(plan(), toks, new Set([0]))).toBeCloseTo(0.1, 10);
    expect(expectedUnknown(plan([1]), toks, new Set())).toBeCloseTo(0.8, 10);
  });
});

function bulk(n: number): Record<string, ReturnType<typeof known>> {
  const e: Record<string, ReturnType<typeof known>> = {};
  for (let i = 0; i < n; i++) e[`k${i}`] = known(1);
  return e;
}

describe("estimateVocabulary", () => {
  it("has a floor of 200 for tiny models", () => {
    expect(estimateVocabulary(new Map())).toBe(200);
  });
  it("sums pKnown of known and learning entries only", () => {
    const entries: Record<string, ReturnType<typeof known>> = {};
    for (let i = 0; i < 300; i++) entries[`k${i}`] = known(1);
    for (let i = 0; i < 100; i++) entries[`l${i}`] = learning(0.5);
    entries["s"] = { state: "seen", pKnown: 0.9 };
    entries["u"] = { state: "unknown", pKnown: 0 };
    entries["i"] = { state: "ignored", pKnown: 1 };
    expect(estimateVocabulary(model(entries))).toBe(350);
  });
  it("takes the strongest row of a word with meanings", () => {
    expect(
      estimateVocabulary(model({ ...bulk(300), "k0~love": known(1), k0: learning(0.5) })),
    ).toBe(300);
  });
  it("counts a word once when it has meanings of its own", () => {
    const entries: Record<string, ReturnType<typeof known>> = {};
    for (let i = 0; i < 300; i++) entries[`k${i}`] = known(1);
    entries["k0~love"] = learning(0.5);
    entries["k1~bench"] = known(1);
    expect(estimateVocabulary(model(entries))).toBe(300);
  });
});

function plan(coverage: number, words: number, newTypes: string[] = []): SegmentPlan {
  return {
    segment: { index: 0, tokenStart: 0, tokenEnd: 0, charStart: 0, charEnd: 0 },
    tokens: Array.from({ length: words }, (_, i) => ({
      i,
      label: "known" as const,
      key: "x",
      pKnown: 1,
    })),
    coverage,
    newTypes,
    introduce: [],
    gloss: [],
    clozes: [],
  };
}

describe("textDifficulty", () => {
  it("weights coverage by word count and unions new types", () => {
    const d = textDifficulty([plan(1, 100, ["a", "b"]), plan(0.9, 300, ["b", "c"])]);
    expect(d.coverage).toBeCloseTo(0.925, 10);
    expect(d.newTypes).toBe(3);
    expect(d.band).toBe("challenging");
  });
  it("handles an empty list", () => {
    expect(textDifficulty([])).toEqual({ coverage: 1, newTypes: 0, band: "comfortable" });
  });
  it.each([
    [1, "comfortable"],
    [0.98, "comfortable"],
    [0.979, "stretch"],
    [0.95, "stretch"],
    [0.949, "challenging"],
    [0.9, "challenging"],
    [0.899, "veryChallenging"],
    [0, "veryChallenging"],
  ] as const)("band for coverage %f is %s", (c, band) => {
    expect(bandOf(c)).toBe(band);
    expect(textDifficulty([plan(c, 10)]).band).toBe(band);
  });
});

describe("defaultRenderMode", () => {
  it.each([
    [1, "graded"],
    [0.95, "graded"],
    [0.949, "glossed"],
    [0.8, "glossed"],
    [0.799, "weave"],
    [0, "weave"],
  ] as const)("coverage %f -> %s", (c, mode) => {
    expect(defaultRenderMode(c)).toBe(mode);
  });
});
