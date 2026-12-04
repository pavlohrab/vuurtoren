import { describe, expect, it } from "vitest";
import { copiedRuns, copiedShare, slugify } from "./checks.js";

const facts = "Vandaag: de trein naar Utrecht rijdt vandaag niet meer";

describe("copiedShare", () => {
  it("is 1 when every word sits in a copied 5-word run", () => {
    expect(copiedShare("de trein naar Utrecht rijdt vandaag niet", facts)).toBe(1);
  });

  it("is 0 for a fully reworded text", () => {
    expect(copiedShare("Reizigers moeten een andere bus nemen naar de stad", facts)).toBe(0);
  });

  it("counts the words covered by a copied run", () => {
    // 11 words; runs starting at words 1, 2 and 3 are copied, so words 1-7 are covered.
    expect(copiedShare("de trein naar Utrecht rijdt vandaag niet want er is storing", facts)).toBe(
      7 / 11,
    );
  });

  it("is 0 for a text shorter than one run or an empty text", () => {
    expect(copiedShare("de trein naar", facts)).toBe(0);
    expect(copiedShare("", facts)).toBe(0);
  });
});

describe("copiedRuns", () => {
  it("gives the share and the copied runs in the text's words", () => {
    const r = copiedRuns("de trein naar Utrecht rijdt vandaag niet want er is storing", facts);
    expect(r.share).toBe(7 / 11);
    expect(r.runs).toEqual(["de trein naar utrecht rijdt vandaag niet"]);
  });
});

describe("slugify", () => {
  it("makes a lowercase ascii slug", () => {
    expect(slugify("Stroom nog nooit zo duur!")).toBe("stroom-nog-nooit-zo-duur");
    expect(slugify("Café Ünïcode & Ça")).toBe("cafe-unicode-ca");
  });

  it("stops at 60 characters without a trailing dash", () => {
    const s = slugify("woord ".repeat(30));
    expect(s.length).toBeLessThanOrEqual(60);
    expect(s.endsWith("-")).toBe(false);
  });
});
