import { describe, expect, it } from "vitest";
import { answerWords, choiceWords, correctionLine, withThe } from "./correction.js";
import type { Exercise, ExerciseKind } from "./types.js";

const choice = (kind: ExerciseKind): Exercise => ({
  id: `${kind}:gracht`,
  kind,
  skill: "recognition",
  key: "gracht",
  instruction: "",
  prompt: { text: "de gracht" },
  answer: "het",
});
/** A meaning choice between two words, the first one right. */
const two = (nl: string, en: string, otherNl: string, otherEn: string): Exercise => ({
  ...choice("meaning-choice"),
  answer: en,
  pairOf: { [en]: { nl, en }, [otherEn]: { nl: otherNl, en: otherEn } },
});
const line = (...w: Parameters<typeof two>) => correctionLine(two(...w), w[3]);

describe("the correcting line", () => {
  const ex = two("de gracht", "canal", "de tuin", "garden");

  it("has both words with their meanings", () => {
    expect(correctionLine(ex, "garden")).toBe("de gracht is the canal. The garden is de tuin.");
  });

  it("is the same when the Dutch word was the choice", () => {
    const pairOf = {
      gracht: { nl: "de gracht", en: "canal" },
      tuin: { nl: "de tuin", en: "garden" },
    };
    expect(correctionLine({ ...choice("word-choice"), answer: "gracht", pairOf }, "tuin")).toBe(
      "de gracht is the canal. The garden is de tuin.",
    );
  });

  it("gives verbs no article", () => {
    expect(line("lopen", "to walk", "zwemmen", "to swim")).toBe(
      "lopen is to walk. To swim is zwemmen.",
    );
  });

  it("is not there without both words", () => {
    expect([
      correctionLine(ex, "canal"),
      correctionLine(ex, "bridge"),
      correctionLine(ex, "constructor"),
      correctionLine(choice("gender"), "het"),
    ]).toEqual([null, null, null, null]);
  });

  it("takes the first meaning of a few", () => {
    expect(line("de voorstelling", "show, performance", "redden", "to save, to rescue")).toBe(
      "de voorstelling is the show. To save is redden.",
    );
  });

  it("says what has no number without an article", () => {
    expect(line("de liefde", "love", "het water", "water")).toBe(
      "de liefde is love. Water is het water.",
    );
    expect(line("het drinkwater", "drinking water", "de eenzaamheid", "loneliness")).toBe(
      "het drinkwater is drinking water. Loneliness is de eenzaamheid.",
    );
    expect(line("de maandag", "Monday", "het kunstwerk", "work of art")).toBe(
      "de maandag is Monday. The work of art is het kunstwerk.",
    );
  });

  it("says a thing you can count with one", () => {
    expect(line("de oorlog", "war", "de ziekte", "illness")).toBe(
      "de oorlog is the war. The illness is de ziekte.",
    );
  });

  it("says a name of two words that has no number without one too", () => {
    expect(line("de klimaatverandering", "climate change", "de ernst", "seriousness")).toBe(
      "de klimaatverandering is climate change. Seriousness is de ernst.",
    );
  });

  it.each([
    ["a month, which has no article in Dutch", "de maart", "March"],
    ["a plural", "de bril", "glasses"],
    ["an irregular plural", "de mensen", "people"],
    ["a meaning with a note", "de bank", "couch (furniture)"],
    ["a comma inside a note", "de broeder", "brother (fellow, friar)"],
    ["a person of a country", "de Engelsman", "Englishman"],
    ["a number of things", "het tiental", "around ten"],
    ["two spellings", "voetballen", "to play soccer/football"],
    ["a noun that means a verb", "het koken", "to cook"],
    ["a sentence", "hoi", "hello!"],
    ["the same word", "warm", "warm"],
    ["a definition", "de fuik", "long net on hoops that is set in a river to catch eels"],
  ])("is not there for %s", (_, nl, en) => {
    expect(line(nl, en, "de tuin", "garden")).toBeNull();
    expect(line("de tuin", "garden", nl, en)).toBeNull();
  });

  it("keeps a singular that ends in s", () => {
    expect(line("de lens", "lens", "de hogeschool", "university of applied sciences")).toBe(
      "de lens is the lens. The university of applied sciences is de hogeschool.",
    );
  });
});

describe("withThe", () => {
  it.each([
    ["canal", "the canal"],
    ["the past", "the past"],
    ["a lot", "a lot"],
    ["an industry", "an industry"],
    ["Monday", "Monday"],
    ["show, performance", "show, performance"],
    ["love", "love"],
    ["around ten", "around ten"],
  ])("%s is %s", (en, said) => {
    expect(withThe(en, true)).toBe(said);
  });

  it("leaves what is no noun", () => {
    expect(withThe("to walk", false)).toBe("to walk");
  });
});

/** A meaning choice between nouns, the first one right. */
const nouns = (...en: string[]): Exercise => ({
  ...choice("meaning-choice"),
  answer: en[0]!,
  choices: en,
  pairOf: Object.fromEntries(en.map((x, i) => [x, { nl: `de w${i}`, en: x }])),
});

describe("the choices and the title", () => {
  const said = (ex: Exercise) => ex.choices!.map(choiceWords(ex));

  it("say every choice with its article when each one can have it", () => {
    const ex = nouns("canal", "quarrel, row", "interest (on money)");
    expect(said(ex)).toEqual(["the canal", "the quarrel, row", "the interest (on money)"]);
    expect(answerWords(ex)).toBe("the canal");
  });

  it("say the others with it beside one that has its own, so that it does not stand out", () => {
    const ex = nouns("the past", "canal");
    expect(said(ex)).toEqual(["the past", "the canal"]);
    expect(answerWords(ex)).toBe("the past");
  });

  it("say no choice with it when one of them can't have it", () => {
    for (const other of ["love", "Dutch person"]) {
      const ex = nouns("canal", other);
      expect(said(ex)).toEqual(["canal", other]);
      expect(answerWords(ex)).toBe("canal");
    }
  });

  it("title the first meaning, without what stands in brackets", () => {
    expect(answerWords(nouns("quarrel, row", "canal"))).toBe("the quarrel");
    expect(answerWords(nouns("county (historical)", "canal"))).toBe("the county");
  });

  it("do not name an answer that needs an article the app can't choose", () => {
    expect(answerWords(nouns("Dutch person", "canal"))).toBeNull();
    expect(answerWords(nouns("Belgian", "canal"))).toBeNull();
    expect(answerWords(nouns("Monday", "canal"))).toBe("Monday");
  });
});
