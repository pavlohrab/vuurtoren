import { describe, expect, it } from "vitest";
import { FACT_CHECK_PROMPT, newsRules } from "./prompts.js";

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

  it("flags a lost hedge and keeps who says it", () => {
    expect(FACT_CHECK_PROMPT).toMatch(/certain or decided/);
    for (const kind of ["reported", "planned", "expected", "alleged", "uncertain"])
      expect(FACT_CHECK_PROMPT).toContain(kind);
    for (const hedge of ["melden ingewijden", "volgens", "wil", "naar verwachting", "mogelijk"])
      expect(FACT_CHECK_PROMPT).toContain(`"${hedge}"`);
    expect(FACT_CHECK_PROMPT).toMatch(/who says it must stay/i);
  });
});

describe("the news rules", () => {
  it("tell the writer to keep who says it and the facts' hedges", () => {
    const rules = newsRules(
      "NU.nl: Kabinet wil meer geld. Volgens ingewijden gaat het om 1 miljard.",
    );
    expect(rules).toMatch(/keep who says it/i);
    for (const hedge of ["melden ingewijden", "volgens", "wil", "naar verwachting", "mogelijk"])
      expect(rules).toContain(`"${hedge}"`);
  });
});
