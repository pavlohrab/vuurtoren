import { describe, expect, it } from "vitest";
import { copiedRuns, copiedShare, numbersNotInFacts, slugify } from "./checks.js";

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

describe("numbersNotInFacts", () => {
  const facts =
    "NU.nl: Treinen rijden niet. Vanaf 18.00 uur rijden er geen treinen. Het kost 1,24 euro per rit " +
    "en 31 miljoen in totaal. Veertien stations zijn dicht, 5% van de reizigers. Op maandag 3 december.";

  it("passes a text whose numbers are all in the facts", () => {
    expect(numbersNotInFacts("Vanaf 18.00 uur rijdt er geen trein.", facts)).toEqual([]);
  });

  it("gives the numbers that are not in the facts, as written", () => {
    expect(numbersNotInFacts("Er zijn 300 reizigers. Om 19.30 uur is het over.", facts)).toEqual([
      "300",
      "19.30",
    ]);
  });

  it("keeps a time or a decimal as one number", () => {
    // "18.00" is not "18" and "00"; "18.05" is not in the facts.
    expect(numbersNotInFacts("Om 18.05 uur.", facts)).toEqual(["18.05"]);
    expect(numbersNotInFacts("Om 00 uur.", facts)).toEqual(["00"]);
  });

  it("takes 18:00 as 18.00, 1.24 as 1,24 and 09.00 as 9.00", () => {
    expect(numbersNotInFacts("Vanaf 18:00 kost het 1.24 euro.", facts)).toEqual([]);
    expect(numbersNotInFacts("Om 09.00 uur.", "Vanaf 9.00 uur.")).toEqual([]);
  });

  it("reads miljoen and miljard as their value", () => {
    expect(numbersNotInFacts("Het kost 31 miljoen euro.", facts)).toEqual([]);
    expect(numbersNotInFacts("Het kost 31.000.000 euro.", facts)).toEqual([]);
    expect(numbersNotInFacts("Het kost 1,5 miljard.", "Het kost 1500 miljoen.")).toEqual([]);
    expect(numbersNotInFacts("Het kost 32 miljoen euro.", facts)).toEqual(["32 miljoen"]);
  });

  it("counts a written number up to twenty as its digit", () => {
    expect(numbersNotInFacts("Er zijn 14 stations dicht.", facts)).toEqual([]);
    expect(numbersNotInFacts("Vijf procent van de reizigers.", facts)).toEqual([]);
    expect(numbersNotInFacts("Twaalf stations zijn dicht.", facts)).toEqual(["Twaalf"]);
    // "een" is the article.
    expect(numbersNotInFacts("Er is een trein.", facts)).toEqual([]);
  });

  it("needs a weekday or a month in the text to be in the facts", () => {
    expect(numbersNotInFacts("Op maandag 3 december.", facts)).toEqual([]);
    expect(numbersNotInFacts("Op dinsdag in januari.", facts)).toEqual(["dinsdag", "januari"]);
  });

  it("reads an ordinal in the facts as its number, but not one in the text", () => {
    const facts = "Het was de derde dag op rij. De 2e aanval was in de nacht.";
    expect(numbersNotInFacts("Het is al drie dagen zo.", facts)).toEqual([]);
    expect(numbersNotInFacts("Het is al 3 dagen zo, en 2 aanvallen.", facts)).toEqual([]);
    expect(numbersNotInFacts("Het gebeurt voor het eerst.", facts)).toEqual([]);
    expect(numbersNotInFacts("Er zijn 300 doden.", facts)).toEqual(["300"]);
  });

  it("names a missing number once", () => {
    expect(numbersNotInFacts("300 en 300.", facts)).toEqual(["300"]);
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
