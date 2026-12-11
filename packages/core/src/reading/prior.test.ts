import { describe, expect, it } from "vitest";
import type { LearnerModel } from "../learner.js";
import { classifyTokens } from "./classify.js";
import { planText } from "./plan.js";
import { DEFAULT_PRIOR_VOCAB, frequencyPrior, priorAbility } from "./prior.js";
import { filler, known, model, tokenize } from "./testutil.js";
import { DEFAULT_PLANNER } from "./types.js";

/** A learner who knows `n` words (cards), none of them on the test page. */
function knowsMany(n: number): LearnerModel {
  const words = filler(1, n).replace(".", "").split(" ");
  return new Map(words.map((w) => [w, known(0.95)]));
}

const page = (zipfOf: Record<string, number>) =>
  tokenize(
    "Het goed staat aan de rivier en de molenaar woont er al lang met zijn hond.",
    Object.fromEntries(Object.entries(zipfOf).map(([w, zipf]) => [w, { zipf, pos: "NOUN" }])),
  );

describe("a guess from frequency for words with no evidence (A1)", () => {
  // "goed" (Zipf 6.2) is common, "molenaar" (3.2) rare. The learner knows 8,000 words.
  const toks = page({ goed: 6.2, molenaar: 3.2 });
  const goed = toks.findIndex((t) => t.text === "goed");
  const molenaar = toks.findIndex((t) => t.text === "molenaar");

  it("a common word gets a high guess for a learner with a large vocabulary, and stays new", () => {
    const p = classifyTokens(toks, knowsMany(8000));
    expect(p[goed]!.pKnown).toBeGreaterThanOrEqual(0.9);
    expect(p[goed]!.label).toBe("new");
    expect(p[goed]!.guess).toBe(true);
  });

  it("a rare word's guess stays low", () => {
    const p = classifyTokens(toks, knowsMany(8000));
    expect(p[molenaar]!.pKnown).toBeLessThan(0.5);
    expect(p[molenaar]!.label).toBe("new");
  });

  it("a guess of 0.9 or more is not introduced or glossed; a lower one still can be", () => {
    const opts = { ...DEFAULT_PLANNER, vocabEstimate: 8000, newWordBudget: 10, clozes: false };
    const [plan] = planText(toks, knowsMany(8000), opts);
    expect(plan!.introduce).not.toContain("goed");
    expect(plan!.gloss).not.toContain("goed");
    expect(plan!.newTypes).not.toContain("goed");
    expect(plan!.tokens[goed]!.label).toBe("new");
    expect(plan!.newTypes).toContain("molenaar");
  });

  it("a guess never makes a blank", () => {
    const opts = { ...DEFAULT_PLANNER, vocabEstimate: 8000 };
    const plans = planText(toks, knowsMany(8000), opts);
    expect(plans.flatMap((p) => p.clozes)).not.toContain(toks[goed]!.i);
  });

  it("evidence wins over the guess: a card not yet learned stays at its own pKnown", () => {
    const m = knowsMany(8000);
    m.set("goed", { state: "unknown", pKnown: 0 });
    const p = classifyTokens(toks, m);
    expect(p[goed]).toMatchObject({ label: "new", pKnown: 0 });
    expect(p[goed]!.guess).toBeUndefined();
  });

  it("the guess rises with the learner's vocabulary", () => {
    const a = (n: number) => priorAbility(knowsMany(n));
    expect(a(500)).toBeLessThan(a(1250));
    expect(a(1250)).toBeLessThan(a(5000));
    expect(frequencyPrior(5.0, a(5000))).toBeGreaterThan(frequencyPrior(5.0, a(500)));
  });

  it("look-ups count as not known: words only looked up do not raise the guess", () => {
    const looked = model({});
    for (const w of filler(1, 2000).replace(".", "").split(" "))
      looked.set(w, { state: "seen", pKnown: 0 });
    expect(priorAbility(looked)).toBe(priorAbility(model({})));
  });

  it("a brand-new learner gets the default ability: the most common words are likely known", () => {
    const fresh = model({});
    expect(priorAbility(fresh)).toBe(priorAbility(knowsMany(DEFAULT_PRIOR_VOCAB)));
    // Zipf 6.5 (between "goed" 6.2 and "niet" 7.0): more likely known than not, not 0.9.
    expect(frequencyPrior(6.5, priorAbility(fresh))).toBeGreaterThan(0.5);
    expect(frequencyPrior(6.5, priorAbility(fresh))).toBeLessThan(0.9);
    // A word of Zipf 4 (lemma rank about 3000): unlikely.
    expect(frequencyPrior(4.0, priorAbility(fresh))).toBeLessThan(0.15);
  });

  it("one Zipf unit more frequent multiplies the odds by e (1 logit, Boone & De Wilde 2026)", () => {
    const odds = (p: number) => p / (1 - p);
    const a = priorAbility(model({}));
    expect(odds(frequencyPrior(6, a)) / odds(frequencyPrior(5, a))).toBeCloseTo(Math.E, 10);
  });

  it("is computed once per learner model", () => {
    const m = knowsMany(1000);
    const first = priorAbility(m);
    m.set("extra", known(1));
    expect(priorAbility(m)).toBe(first);
  });
});
