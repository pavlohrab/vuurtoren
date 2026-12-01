import { describe, expect, it } from "vitest";
import { isMeaningKey, meaningKey, senseSlug, splitMeaningKey } from "./meaning.js";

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
