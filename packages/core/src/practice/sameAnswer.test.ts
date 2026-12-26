import { describe, expect, it } from "vitest";
import { checkAnswer, meansTheSame } from "./check.js";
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

describe("the English as a question shows it", () => {
  const find = sameAnswers([
    { word: "vragen", pos: "VERB", glosses: ["to ask"] },
    { word: "stellen", pos: "VERB", glosses: ["to put", "to ask (een vraag stellen)"] },
    { word: "aansluiten", pos: "VERB", glosses: ["to join"] },
    { word: "de leraar", pos: "NOUN", glosses: ["a teacher"] },
    { word: "de kerst", pos: "NOUN", glosses: ["Christmas"] },
    { word: "weinig", pos: "DET", glosses: ["few, little"] },
  ]);
  const right = (word: string, pos: string, shown: string) =>
    find({ word, pos }, shown).map((x) => x.word);

  it("counts only the words that fit the pattern", () => {
    expect(right("stellen", "VERB", "to ask (een vraag …)")).toEqual([]);
    expect(right("voegen", "VERB", "to join (zich … bij)")).toEqual(["aansluiten"]);
  });

  it("the present is the gift too, and not the word for being there", () => {
    const presents = sameAnswers([
      { word: "het heden", pos: "NOUN", glosses: ["the present"] },
      { word: "het cadeau", pos: "NOUN", glosses: ["gift, present"] },
      { word: "aanwezig", pos: "ADJ", glosses: ["present"] },
    ]);
    const of = (word: string, shown: string) =>
      presents({ word, pos: "NOUN" }, shown).map((x) => x.word);
    expect(of("heden", "the present")).toEqual(["het cadeau"]);
  });

  it("finds a word by its English without the article, and a name beside a noun", () => {
    expect(right("docent", "NOUN", "teacher")).toEqual(["de leraar"]);
    expect(right("Kerstmis", "PROPN", "Christmas")).toEqual(["de kerst"]);
    expect(right("paar", "NOUN", "a few (een …)")).toEqual([]);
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

  /** Whether Write takes `given` for `asked`, both as [word, sort], with this English. */
  const takes = (asked: [string, string], given: [string, string?], english: string) => {
    const [of, pos] = asked;
    const [other, its] = given;
    const same = { word: other, ...(its ? { pos: its } : {}) };
    const w = word(of, { pos, glosses: [english], sameAnswers: [same] });
    return checkAnswer(generate("write", w, [], createRng(1))!, other).correct;
  };

  it.each([
    [["op", "ADP"], ["voort", "ADV"], "on"],
    [["aan", "ADP"], ["voorop", "ADV"], "on"],
    [["dan", "CCONJ"], ["toenmalig", "ADJ"], "then"],
    [["beide", "DET"], ["zowel", "CCONJ"], "both"],
    [["evenals", "CCONJ"], ["zowel", "CCONJ"], "as well as"],
    [["nee", "INTJ"], ["geen", "DET"], "no"],
    [["één", "NUM"], ["men", "PRON"], "one"],
    [["je", "PRON"], ["men", "PRON"], "you"],
    [["omdat", "CCONJ"], ["namelijk", "ADV"], "because"],
  ] as [[string, string], [string, string], string][])(
    "%s does not take %s for %s",
    (asked, given, english) => expect(takes(asked, given, english)).toBe(false),
  );

  it.each([
    [["op", "ADP"], ["aan", "ADP"], "on"],
    [["omdat", "CCONJ"], ["want", "CCONJ"], "because"],
    [["dan", "CCONJ"], ["toen", "CCONJ"], "then"],
    [["beide", "DET"], ["allebei", "PRON"], "both"],
    [["je", "PRON"], ["jullie", "PRON"], "you"],
    [["erg", "ADV"], ["heel", "ADJ"], "very"],
    [["snel", "ADJ"], ["vlug", "ADJ"], "quick"],
    [["brief", "NOUN"], ["epistel"], "letter"],
  ] as [[string, string], [string, string?], string][])(
    "%s takes %s for %s",
    (asked, given, english) => expect(takes(asked, given, english)).toBe(true),
  );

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
    // Also when Write takes none of the others.
    const op = word("op", {
      pos: "ADP",
      glosses: ["on"],
      sentences: [sentence("Hij zit op de bank.", "op", { translation: "He is on the couch." })],
      sameAnswers: [{ word: "voort", pos: "ADV" }],
    });
    expect([...lesson(op)]).toEqual(["cloze-typed"]);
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
  /** What an answer is at the first try: right, wrong, or a word to try again after. */
  const first = (ex: ReturnType<typeof blank>, given: string) =>
    meansTheSame(ex, given) ? "again" : checkAnswer(ex, given).correct ? "right" : "wrong";

  it("another word of the same sort with the same English is neither right nor wrong", () => {
    const lente = {
      article: "de" as const,
      glosses: ["spring"],
      sameAnswers: [
        { word: "de veer", pos: "NOUN" },
        { word: "het voorjaar", pos: "NOUN" },
      ],
    };
    const ex = blank(lente, "De lente komt eraan!", "lente");
    expect(first(ex, "lente")).toBe("right");
    expect(first(ex, "veer")).toBe("again");
    expect(first(ex, " Voorjaar. ")).toBe("again");
    expect(first(ex, "zomer")).toBe("wrong");
    expect(first(ex, "")).toBe("wrong");
    expect(ex.key).toBe("lente");
  });

  it("counts as wrong when it is judged", () => {
    const elk = { pos: "DET", glosses: ["each"], sameAnswers: [{ word: "ieder", pos: "DET" }] };
    const ex = blank(elk, "Hij kan elk moment aankomen.", "elk");
    expect(meansTheSame(ex, "Ieder")).toBe("ieder");
    expect(checkAnswer(ex, "ieder")).toEqual({ correct: false });
  });

  it("also a verb that splits, and a word whose English says more", () => {
    const verliezen = {
      pos: "VERB",
      glosses: ["to lose"],
      sameAnswers: sameAnswers([{ word: "kwijtraken", pos: "VERB", glosses: ["to lose, mislay"] }])(
        { word: "verliezen", pos: "VERB" },
        "to lose",
      ),
    };
    const ex = blank(verliezen, "Er is niets te verliezen.", "verliezen");
    expect(first(ex, "kwijtraken")).toBe("again");
  });

  it("not when the blank has another form, nor a word of another sort", () => {
    const einde = {
      article: "het" as const,
      glosses: ["end"],
      sameAnswers: [
        { word: "het slot", pos: "NOUN" },
        { word: "eindigen", pos: "VERB" },
        { word: "gedaan" },
      ],
    };
    expect(first(blank(einde, "Alle eindes zijn goed.", "eindes", "einde"), "slot")).toBe("wrong");
    const base = blank(einde, "Ik blijf tot het einde.", "einde");
    expect(first(base, "slot")).toBe("again");
    expect(first(base, "eindigen")).toBe("wrong");
    expect(first(base, "gedaan")).toBe("wrong");
  });

  it("the other article is wrong at once", () => {
    const de = { pos: "DET", glosses: ["the"], sameAnswers: [{ word: "het", pos: "DET" }] };
    expect(first(blank(de, "Daar komt de bus.", "de"), "het")).toBe("wrong");
  });

  it("small words that two sources sort differently count for each other", () => {
    const elk = { pos: "DET", glosses: ["each"], sameAnswers: [{ word: "ieder", pos: "PRON" }] };
    expect(first(blank(elk, "Hij kan elk moment aankomen.", "elk"), "ieder")).toBe("again");
  });

  it("the asked word without its accents is still the asked word", () => {
    const een = { pos: "NUM", glosses: ["one"], sameAnswers: [{ word: "een", pos: "NUM" }] };
    const ex = blank(een, "Ik heb één kat.", "één");
    expect(first(ex, "een")).toBe("right");
  });
});

describe("the note after another right word", () => {
  const huis = word("huis", {
    article: "het",
    glosses: ["house"],
    sameAnswers: [{ word: "het pand", pos: "NOUN" }],
  });
  const de = word("de", {
    pos: "DET",
    glosses: ["the"],
    sameAnswers: [{ word: "het", pos: "DET" }],
  });

  it("shows the word that was asked", () => {
    const write = generate("write", de, [], createRng(1))!;
    expect(checkAnswer(write, "het").note).toBe("Also right. The word here was de.");
    expect(checkAnswer(write, "de").note).toBeUndefined();
    const noun = generate("write", huis, [], createRng(1))!;
    expect(checkAnswer(noun, "pand").note).toBe("Also right. The word here was het huis.");
  });

  it("the two ways of the perfect tense get no such note", () => {
    const ex = { ...generate("write", de, [], createRng(1))!, kind: "perfect" as const };
    expect(
      checkAnswer({ ...ex, answer: "heb gelopen", accept: ["ben gelopen"] }, "ben gelopen"),
    ).toEqual({ correct: true });
  });
});
