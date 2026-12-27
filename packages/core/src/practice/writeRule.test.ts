/** What Write takes for a word, with the note: one row for each sort of word. */
import { describe, expect, it } from "vitest";
import { meaningKey } from "../meaning.js";
import { checkAnswer } from "./check.js";
import { generate } from "./generate.js";
import { pairsCard } from "./lesson.js";
import { createRng } from "./rng.js";
import type { WordData } from "./types.js";

const word = (lemma: string, over: Partial<WordData>): WordData => ({
  key: lemma,
  lemma,
  pos: "NOUN",
  glosses: ["the English"],
  zipf: 4,
  state: "learning",
  pKnown: 0.5,
  sentences: [],
  ...over,
});
const NO = "refused";
const A_FEW = meaningKey("paar", "a few, a couple, some");
/** What the answers alone, with de, with het and with een get: a note, "" for none, or refused. */
const answers = (w: WordData) => {
  const ex = generate("write", w, [], createRng(1))!;
  return ["", "de ", "het ", "een "].map((article) => {
    const { correct, note } = checkAnswer(ex, article + w.lemma);
    return correct ? (note ?? "") : NO;
  });
};
const also = (w: string) => `Also right. The word here was ${w}.`;
const here = (w: string) => `The word here was ${w}.`;

describe("what Write takes", () => {
  it("a noun with a known article", () => {
    const its = "With its article: de fiets";
    expect(answers(word("fiets", { article: "de" }))).toEqual([its, "", its, its]);
  });

  it("a noun with both articles, which are both really right", () => {
    expect(answers(word("soort", {}))).toEqual(["", also("soort"), also("soort"), here("soort")]);
    const its = "With its article: het schilderij";
    expect(answers(word("schilderij", { article: "het" }))).toEqual([
      its,
      also("het schilderij"),
      "",
      its,
    ]);
    const own = word("dekbed", { bothArticles: true });
    expect(answers(own)).toEqual(["", also("dekbed"), also("dekbed"), here("dekbed")]);
  });

  it("the meaning of a word with both articles, and not its other meaning", () => {
    const its = "With its article: de pony";
    const fringe = word("pony", {
      key: meaningKey("pony", "a hairstyle with a fringe/bangs"),
      article: "de",
    });
    expect(answers(fringe)).toEqual([its, "", also("de pony"), its]);
    expect(answers(word("pony", { article: "de" }))).toEqual([its, "", its, its]);
  });

  it.each(["NOUN", "PROPN"])("a noun whose article nobody knows, or a name (%s)", (pos) => {
    const note = here("Pasen");
    expect(answers(word("Pasen", { pos }))).toEqual(["", note, note, note]);
  });

  it("“een paar” is a few, and “het paar” is not", () => {
    const paar = word("paar", { key: A_FEW, article: "het" });
    expect(answers(paar)).toEqual(["With its article: een paar", NO, NO, ""]);
  });

  it.each(["VERB", "ADJ", "ADV", "X"])("no article for a word that is no noun (%s)", (pos) => {
    expect(answers(word("eten", { pos }))).toEqual(["", NO, NO, NO]);
  });

  it("another word with the English, whose wrong article is not called right", () => {
    const w = word("epistel", {
      article: "het",
      sameAnswers: [{ word: "de brief", pos: "NOUN" }],
    });
    const ex = generate("write", w, [], createRng(1))!;
    const note = (a: string) => checkAnswer(ex, a);
    for (const right of ["de brief", "brief", "een brief"])
      expect(note(right)).toEqual({ correct: true, note: also("het epistel") });
    expect(note("het brief")).toEqual({ correct: true, note: here("het epistel") });
  });
});

describe("“een paar” in every kind of exercise", () => {
  const paar = word("paar", {
    key: A_FEW,
    article: "het",
    glosses: ["a few"],
    sentences: [
      {
        text: "Ik blijf nog een paar dagen thuis.",
        target: [17, 21],
        source: "text",
        translation: "I'm staying home for a few more days.",
      },
    ],
  });
  const pool = ["fiets", "huis", "boom", "tafel"].map((l) =>
    word(l, { article: "de", glosses: [`${l} in English`] }),
  );
  it.each([
    ...(["meaning-choice", "word-choice", "cloze-typed", "scramble", "dictation"] as const),
    ...(["listen-build", "say", "write", "use"] as const),
  ])("%s", (kind) => {
    const ex = generate(kind, paar, pool, createRng(1))!;
    expect(ex.named).toBe("een paar");
    expect(JSON.stringify(ex)).not.toContain("het paar");
  });
});

describe("the English of a question whose answer is the Dutch word", () => {
  const s = {
    text: "Je kunt op je vader lijken.",
    target: [20, 26] as [number, number],
    source: "text" as const,
  };
  const pool = ["lopen", "eten", "geven", "nemen"].map((l, i) =>
    word(l, { pos: "VERB", glosses: [`to ${i}`] }),
  );
  const asked = (kind: "write" | "word-choice" | "cloze-typed", lemma: string, gloss: string) => {
    const w = word(lemma, { pos: "VERB", glosses: [gloss], sentences: [s] });
    const ex = generate(kind, w, pool, createRng(1))!;
    return kind === "word-choice"
      ? `${ex.prompt.text} ${ex.instruction}`
      : (ex.prompt.hint ?? ex.prompt.text);
  };

  it("has a gap for the answer in brackets, after the English", () => {
    expect(asked("write", "lijken", "to look like (lijken op)")).toBe("to look like (… op)");
    expect(asked("write", "eenmaal", "(nu eenmaal) just, simply")).toBe("just, simply (nu …)");
    expect(asked("cloze-typed", "lijken", "to look like (lijken op)")).toBe("to look like (… op)");
    expect(asked("word-choice", "lijken", "to look like (lijken op)")).toBe(
      "to look like (… op) Which Dutch word means “to look like (… op)”?",
    );
  });

  it("leaves out brackets with only the answer or its plural, and Write takes the plural", () => {
    expect(asked("write", "slot", "end (slot)")).toBe("end");
    const w = word("boodschap", { article: "de", glosses: ["(boodschappen) groceries"] });
    const ex = generate("write", w, [], createRng(1))!;
    expect(ex.prompt.text).toBe("groceries");
    expect(checkAnswer(ex, "boodschappen").correct).toBe(true);
    expect(checkAnswer(ex, "de boodschap")).toEqual({ correct: true });
  });

  it.each([
    ["huis", "house (het huis)", "house"],
    ["fiets", "bike (de fiets)", "bike"],
    ["huis", "house (huis, huizen)", "house"],
    ["huis", "house (het huis, de huizen)", "house"],
    ["boom", "(de boom, bomen) tree", "tree"],
    ["werken", "to work (werken, werkte, gewerkt)", "to work"],
    ["paar", "a few (een paar)", "a few (een …)"],
    ["huis", "at home (in huis)", "at home (in …)"],
  ])("does not give away the article or a form of %s: %s", (lemma, gloss, text) => {
    expect(asked("write", lemma, gloss)).toBe(text);
  });

  it.each([
    ["to go (gaan (naar))", "to go (… naar)"],
    ["(gaan (naar)) to go", "to go (… naar)"],
    ["to go ((gaan))", "to go"],
    ["to go (on foot (or not))", "to go (on foot or not)"],
  ])("reads brackets inside brackets as one pair: %s", (gloss, text) => {
    expect(asked("write", "gaan", gloss)).toBe(text);
  });

  it("is the same in a choice of meanings and in the pairs", () => {
    const w = word("lijken", { pos: "VERB", glosses: ["to look like (lijken op)"] });
    const choice = generate("meaning-choice", w, pool, createRng(1))!;
    expect(choice.answer).toBe("to look like (… op)");
    expect(choice.choices).toContain(choice.answer);
    const other = generate("meaning-choice", pool[0]!, [w, ...pool.slice(1, 3)], createRng(1))!;
    expect(other.choices).toContain("to look like (… op)");
    const pairs = pairsCard([w, ...pool], createRng(1))!.pairs!;
    expect(pairs[0]).toEqual({ nl: "lijken", en: "to look like (… op)" });
  });

  it("keeps every other part in brackets", () => {
    expect(asked("write", "slaan", "to hit (a person)")).toBe("to hit (a person)");
    expect(asked("write", "op", "on (oppas)")).toBe("on (oppas)");
    expect(asked("write", "drug", "drug (mostly pl. drugs)")).toBe("drug (mostly pl. drugs)");
  });
});
