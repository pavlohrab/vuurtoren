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

describe("names and titles", () => {
  const news =
    "Volgens minister Vincent Karremans van Infrastructuur moeten de treinen vaker rijden. " +
    "De Tweede Kamer stemt volgende week over het plan.";

  it("does not count a run that is a name or a fixed title", () => {
    const text = "Dat zegt minister Vincent Karremans van Infrastructuur. Hij wil meer treinen.";
    expect(copiedShare(text, news)).toBe(0);
  });

  it("does not count a proper-noun span with function words", () => {
    const source = "Gisteren was er onrust in de Tweede Kamer van Nederland";
    expect(copiedShare("Ruzie in de Tweede Kamer van", source)).toBe(0);
  });

  it("still counts a copied ordinary sentence", () => {
    const text =
      "Hij zegt dat de treinen vaker rijden. De Tweede Kamer stemt volgende week over het plan.";
    expect(copiedShare(text, news)).toBeGreaterThan(0.2);
  });

  it("does not take a capital at the start of a sentence as a name", () => {
    const facts = "Nieuws: Reizigers in Utrecht en Arnhem moeten de bus nemen.";
    expect(copiedShare("Reizigers in Utrecht en Arnhem moeten wachten", facts)).toBeGreaterThan(0);
  });
});

describe("headline capitals", () => {
  it("does not take Title Case words in a headline as names", () => {
    const facts =
      "NU.nl: Kabinet Wil Meer Geld Voor Het Openbaar Vervoer. Het kabinet trekt extra geld uit.";
    expect(copiedShare("Kabinet wil meer geld voor het openbaar vervoer.", facts)).toBe(1);
  });

  it("still takes a capital after the headline as a name", () => {
    const facts =
      "NU.nl: Nieuwe minister. Volgens minister Vincent Karremans van Infrastructuur moet het.";
    expect(copiedShare("Dat zegt minister Vincent Karremans van Infrastructuur", facts)).toBe(0);
  });
});

describe("copiedRuns", () => {
  it("keeps a word with an apostrophe as one word", () => {
    const s = "Dat kost honderden euro's per jaar";
    expect(copiedRuns(s, s).runs).toEqual(["dat kost honderden euro's per jaar"]);
    expect(
      copiedShare(
        "Het wordt honderden euro’s per jaar duurder",
        "Dat kost honderden euro's per jaar extra",
      ),
    ).toBe(0);
  });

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
