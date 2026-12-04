import { describe, expect, it } from "vitest";
import { FACT_CHECK_PROMPT } from "./prompts.js";

describe("the fact check prompt", () => {
  it("flags only new specific information and contradictions", () => {
    expect(FACT_CHECK_PROMPT).toMatch(/only new specific information/);
    for (const kind of ["names", "numbers", "dates", "places", "quotes", "causes", "consequences"])
      expect(FACT_CHECK_PROMPT).toContain(kind);
    expect(FACT_CHECK_PROMPT).toMatch(/contradicts the facts/);
  });

  it("allows common knowledge, simplifying, rephrasing and explaining a word", () => {
    expect(FACT_CHECK_PROMPT).toContain("Kyiv is de hoofdstad van Oekraïne");
    expect(FACT_CHECK_PROMPT).toMatch(/simplif/i);
    expect(FACT_CHECK_PROMPT).toMatch(/rephras/i);
    expect(FACT_CHECK_PROMPT).toMatch(/explain(s|ing)? a word/i);
  });
});
