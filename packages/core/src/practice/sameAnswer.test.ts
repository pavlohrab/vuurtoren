import { describe, expect, it } from "vitest";
import { checkAnswer } from "./check.js";
import { sameAnswers } from "./distractors.js";
import { generate } from "./generate.js";
import { buildLesson, type LessonInput } from "./lesson.js";
import { createRng } from "./rng.js";
import { sentence, word } from "./testutil.js";

const same = sameAnswers([
  { word: "de", pos: "DET", glosses: ["the"] },
  { word: "het", pos: "DET", glosses: ["the", "it"] },
  { word: "huis", pos: "NOUN", glosses: ["house, home"] },
  { word: "de woning", pos: "NOUN", glosses: ["house, home, dwelling"] },
  { word: "het tehuis", pos: "NOUN", glosses: ["home"] },
  { word: "werk", pos: "NOUN", glosses: ["work"] },
  { word: "werken", pos: "VERB", glosses: ["to work"] },
  { word: "jij", pos: "PRON", glosses: ["you"] },
  { word: "jullie", pos: "PRON", glosses: ["you (plural, more than one)"] },
]);
const others = (word: string, shown: string, pos?: string) =>
  same({ word, pos }, shown).map((x) => x.word);

describe("the other words that a meaning is right for", () => {
  it("has the words whose English says all of it", () => {
    expect(others("de", "the", "DET")).toEqual(["het"]);
    expect(others("het", "it", "PRON")).toEqual([]);
    expect(others("huis", "house, home", "NOUN")).toEqual(["de woning"]);
    expect(others("het tehuis", "home", "NOUN")).toEqual(["huis", "de woning"]);
  });

  it("not a word that the shown English tells apart", () => {
    expect(others("werk", "work", "NOUN")).toEqual([]);
    expect(others("werken", "to work", "VERB")).toEqual([]);
    expect(others("jullie", "you (plural, more than one)", "PRON")).toEqual([]);
    expect(others("jij", "you", "PRON")).toEqual(["jullie"]);
  });
});

describe("the sorts in Write", () => {
  const words = [
    { word: "kunnen", pos: "VERB", glosses: ["can"] },
    { word: "de blik", pos: "NOUN", glosses: ["look", "tin, can"] },
    { word: "de mei", pos: "NOUN", glosses: ["May"] },
    { word: "mogen", pos: "VERB", glosses: ["may, to be allowed to"] },
    { word: "de hand", pos: "NOUN", glosses: ["hand"] },
    { word: "aangeven", pos: "VERB", glosses: ["to pass, hand"] },
    { word: "terug", pos: "ADV", glosses: ["back"] },
    { word: "de rug", pos: "NOUN", glosses: ["back"] },
    { word: "de", pos: "DET", glosses: ["the"] },
    { word: "des te", pos: "ADV", glosses: ["the (comparative)"] },
    { word: "erg", pos: "ADV", glosses: ["very"] },
    { word: "heel", pos: "ADJ", glosses: ["whole", "very"] },
    { word: "de brief", pos: "NOUN", glosses: ["letter"] },
    { word: "epistel", glosses: ["letter"] },
    { word: "letterteken", glosses: ["letter, character"] },
    { word: "mars", glosses: ["march"] },
  ];
  const find = sameAnswers(words);
  const of = (word: string, shown: string, pos?: string) =>
    find({ word, pos }, shown).map((x) => x.word);

  it("a noun and a verb do not count for each other or for another sort", () => {
    expect(of("kunnen", "can", "AUX")).toEqual([]);
    expect(of("hand", "hand", "NOUN")).toEqual([]);
    expect(of("terug", "back", "ADV")).toEqual([]);
    expect(of("rug", "back", "NOUN")).toEqual([]);
  });

  it("the other sorts count for each other, but not by leaving out what is in brackets", () => {
    expect(of("erg", "very", "ADV")).toEqual(["heel"]);
    expect(of("de", "the", "DET")).toEqual([]);
  });

  it("compares capitals as they are written", () => {
    expect(of("mei", "May", "NOUN")).toEqual([]);
    expect(of("maart", "March")).toEqual([]);
  });

  it("a word of no known sort counts only when the whole meaning is the same", () => {
    expect(of("brief", "letter", "NOUN")).toEqual(["epistel"]);
    expect(of("epistel", "letter")).toEqual(["de brief"]);
  });
});

describe("Write it in Dutch", () => {
  const de = word("de", {
    pos: "DET",
    glosses: ["the"],
    sameAnswers: [{ word: "het", pos: "DET" }],
  });

  it("takes the other word with the same meaning", () => {
    const ex = generate("write", de, [], createRng(1))!;
    expect(checkAnswer(ex, "de").correct).toBe(true);
    expect(checkAnswer(ex, "Het").correct).toBe(true);
    expect(checkAnswer(ex, "een").correct).toBe(false);
  });

  const lesson = (of: typeof de) => {
    const input: LessonInput = {
      words: [of],
      signals: [
        {
          key: of.key,
          state: "learning",
          pKnown: 0.5,
          hasCard: true,
          taps: 0,
          recentTaps: 0,
          netClozes: 0,
          reviewedToday: false,
          practiceSafe: false,
          onPage: false,
          onNextPages: false,
          zipf: 5,
          dismissed: false,
        },
      ],
      states: [],
      answers: [],
      now: 1_800_000_000_000,
      startDay: 0,
      only: new Set([of.key]),
      atRung: 3,
      cannot: () => new Set(["dictation"] as const),
    };
    return new Set(
      Array.from({ length: 5 }, (_, i) => buildLesson(input, createRng(i)).map((e) => e.kind))
        .flat()
        .filter((k) => k !== "meet"),
    );
  };

  it("is left out when a sentence can ask the word", () => {
    const sentences = [sentence("De bus komt nu.", "De", { translation: "The bus comes now." })];
    expect([...lesson({ ...de, sentences })]).toEqual(["cloze-typed"]);
    expect([...lesson(de)]).toEqual(["write"]);
  });
});

describe("Fill in the missing word", () => {
  const blank = (of: Parameters<typeof word>[1], text: string, surface: string, lemma = surface) =>
    generate(
      "cloze-typed",
      word(lemma, { ...of, sentences: [sentence(text, surface)] }),
      [],
      createRng(1),
    )!;
  const right = (ex: ReturnType<typeof blank>, given: string) => checkAnswer(ex, given).correct;

  it("takes another word of the same sort with the same meaning", () => {
    const elk = { pos: "DET", glosses: ["each"], sameAnswers: [{ word: "ieder", pos: "DET" }] };
    const ex = blank(elk, "Hij kan elk moment aankomen.", "elk");
    expect(right(ex, "ieder")).toBe(true);
    expect(right(ex, "elk")).toBe(true);
    expect(right(ex, "alle")).toBe(false);
    expect(ex.key).toBe("elk");
  });

  it("takes a noun only with the same article", () => {
    const huis = {
      article: "het" as const,
      glosses: ["house"],
      sameAnswers: [
        { word: "de woning", pos: "NOUN" },
        { word: "het pand", pos: "NOUN" },
        { word: "optrekje", pos: "NOUN" },
      ],
    };
    const ex = blank(huis, "Ik zie het huis.", "huis");
    expect(right(ex, "pand")).toBe(true);
    expect(right(ex, "woning")).toBe(false);
    expect(right(ex, "optrekje")).toBe(false);
  });

  it("takes no other word when the blank has another form, or for another sort", () => {
    const einde = {
      article: "het" as const,
      glosses: ["end"],
      sameAnswers: [
        { word: "het slot", pos: "NOUN" },
        { word: "eindigen", pos: "VERB" },
        { word: "gedaan" },
      ],
    };
    expect(right(blank(einde, "Alle eindes zijn goed.", "eindes", "einde"), "slot")).toBe(false);
    const base = blank(einde, "Ik blijf tot het einde.", "einde");
    expect(right(base, "slot")).toBe(true);
    expect(right(base, "eindigen")).toBe(false);
    expect(right(base, "gedaan")).toBe(false);
  });

  it("not a small word that the sentence itself rules out", () => {
    const de = { pos: "DET", glosses: ["the"], sameAnswers: [{ word: "het", pos: "DET" }] };
    expect(right(blank(de, "Daar komt de bus.", "de"), "het")).toBe(false);
    const omdat = {
      pos: "SCONJ",
      glosses: ["because"],
      sameAnswers: [
        { word: "want", pos: "CCONJ" },
        { word: "doordat", pos: "CCONJ" },
      ],
    };
    const ex = blank(omdat, "Ik blijf thuis omdat ik ziek ben.", "omdat");
    expect(right(ex, "doordat")).toBe(true);
    expect(right(ex, "want")).toBe(false);
  });

  it("not a word whose English says more, nor one that only shares its English", () => {
    const gaan = {
      pos: "VERB",
      glosses: ["to go"],
      sameAnswers: sameAnswers([
        { word: "verlopen", pos: "VERB", glosses: ["to go, proceed", "to expire"] },
        { word: "lopen", pos: "VERB", glosses: ["to walk", "to go"] },
      ])({ word: "gaan", pos: "VERB" }, "to go"),
    };
    const ex = blank(gaan, "Laten we naar huis gaan!", "gaan");
    expect(right(ex, "lopen")).toBe(true);
    expect(right(ex, "verlopen")).toBe(false);
    const orde = {
      article: "de" as const,
      glosses: ["order"],
      sameAnswers: [{ word: "de bestelling", pos: "NOUN" }],
    };
    expect(right(blank(orde, "Nu is alles in orde.", "orde"), "bestelling")).toBe(false);
  });

  it("not a verb that splits where the asked one stays whole", () => {
    const bellen = {
      pos: "VERB",
      glosses: ["to call"],
      sameAnswers: [
        { word: "opbellen", pos: "VERB" },
        { word: "telefoneren", pos: "VERB" },
      ],
    };
    const ex = blank(bellen, "Wij bellen morgen.", "bellen");
    expect(right(ex, "telefoneren")).toBe(true);
    expect(right(ex, "opbellen")).toBe(false);
    const verliezen = {
      pos: "VERB",
      glosses: ["to lose"],
      sameAnswers: [{ word: "kwijtraken", pos: "VERB" }],
    };
    const lose = blank(verliezen, "Er is niets te verliezen.", "verliezen");
    expect(right(lose, "kwijtraken")).toBe(false);
  });
});

describe("the note after another right word", () => {
  const huis = word("huis", {
    article: "het",
    glosses: ["house"],
    sentences: [sentence("Ik zie het huis.", "huis")],
    sameAnswers: [{ word: "het pand", pos: "NOUN" }],
  });
  const de = word("de", {
    pos: "DET",
    glosses: ["the"],
    sameAnswers: [{ word: "het", pos: "DET" }],
  });

  it("shows the word that was asked, in Write and in the blank", () => {
    const write = generate("write", de, [], createRng(1))!;
    expect(checkAnswer(write, "het").note).toBe("Also right. The word here was de.");
    expect(checkAnswer(write, "de").note).toBeUndefined();
    const noun = generate("write", huis, [], createRng(1))!;
    expect(checkAnswer(noun, "pand").note).toBe("Also right. The word here was het huis.");
    const blank = generate("cloze-typed", huis, [], createRng(1))!;
    expect(checkAnswer(blank, "pand").note).toBe("Also right. The word here was het huis.");
    expect(checkAnswer(blank, "huis").note).toBeUndefined();
  });

  it("shows it without the capital of the sentence", () => {
    const elk = word("elk", {
      pos: "DET",
      glosses: ["each"],
      sentences: [sentence("Elk kind leest.", "Elk")],
      sameAnswers: [{ word: "ieder", pos: "DET" }],
    });
    const blank = generate("cloze-typed", elk, [], createRng(1))!;
    expect(checkAnswer(blank, "Ieder").note).toBe("Also right. The word here was elk.");
  });

  it("the two ways of the perfect tense get no such note", () => {
    const ex = { ...generate("write", de, [], createRng(1))!, kind: "perfect" as const };
    expect(
      checkAnswer({ ...ex, answer: "heb gelopen", accept: ["ben gelopen"] }, "ben gelopen"),
    ).toEqual({ correct: true });
  });
});
