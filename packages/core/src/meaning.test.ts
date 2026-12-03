import { describe, expect, it } from "vitest";
import {
  englishFitsSense,
  isMeaningKey,
  meaningKey,
  senseSlug,
  splitMeaningKey,
} from "./meaning.js";

describe("meaning keys (MEANING-1)", () => {
  it("names a meaning by its English", () => {
    expect(senseSlug("bench")).toBe("bench");
    expect(senseSlug("bank (money)")).toBe("bank-money");
    expect(senseSlug("to put, to place")).toBe("put");
    expect(senseSlug("café; pub")).toBe("cafe");
    expect(senseSlug("a very long gloss with many words")).toBe("a-very-long-gloss");
    expect(meaningKey("bank", "bench")).toBe("bank~bench");
    expect(meaningKey("bank", "…")).toBe("bank");
  });

  it("splits a key back into its word and meaning", () => {
    expect(splitMeaningKey("bank~bench")).toEqual({ lemma: "bank", sense: "bench" });
    expect(splitMeaningKey("bank")).toEqual({ lemma: "bank", sense: null });
    expect(isMeaningKey("bank~bench")).toBe(true);
    expect(isMeaningKey("bank")).toBe(false);
  });
});

describe("englishFitsSense", () => {
  it("matches a meaning's words at the start of English words", () => {
    expect(englishFitsSense("his", "his")).toBe(true);
    expect(englishFitsSense("bench", "a bench")).toBe(true);
    expect(englishFitsSense("bench", "The benches were wet.")).toBe(true);
    expect(englishFitsSense("bench", "bank")).toBe(false);
    expect(englishFitsSense("be", "are")).toBe(false);
    expect(englishFitsSense("be", "be")).toBe(true);
  });
});
