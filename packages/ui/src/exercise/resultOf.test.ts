/** What the result of an answer says. */
import { describe, expect, it } from "vitest";
import type { Exercise } from "@app/core";
import { resultOf } from "./resultOf.js";

const gracht = {
  id: "m-gracht",
  kind: "meaning-choice",
  skill: "recognition",
  key: "gracht",
  instruction: "Choose the meaning",
  prompt: { text: "de gracht" },
  choices: ["garden", "canal"],
  answer: "canal",
} as Exercise;
const typed = {
  ...gracht,
  id: "c-gracht",
  kind: "cloze-typed",
  key: "gracht~canal",
  prompt: { text: "Ik woon aan de ____." },
  choices: undefined,
  answer: "gracht",
} as unknown as Exercise;
const gender = {
  ...gracht,
  kind: "gender",
  key: "jaar",
  prompt: { text: "jaar" },
  choices: ["de", "het"],
  answer: "het",
} as Exercise;
const ok = { correct: true };
const miss = { correct: false };
const toWrite = (word: string) => `${word} to Write`;

describe("the title", () => {
  it("a right answer: a word of praise, or the row from five on", () => {
    expect(resultOf(gracht, "canal", ok).title).toMatch(/^(Nice|Good|Well done|Yes|Right)$/);
    expect(resultOf(gracht, "canal", { ...ok, streak: 4 }).title).not.toMatch(/row/);
    expect(resultOf(gracht, "canal", { ...ok, streak: 5 }).title).toBe("5 right in a row");
  });

  it("a wrong choice: the right one stands in it", () => {
    expect(resultOf(gracht, "garden", miss).title).toBe("Not quite. The answer is canal.");
    expect(resultOf(gender, "de", miss).title).toBe("Not quite. The answer is het.");
  });

  it("a noun in the title has its article, and a verb none", () => {
    const noun = {
      ...gracht,
      pairOf: {
        canal: { nl: "de gracht", en: "canal" },
        garden: { nl: "de tuin", en: "garden" },
      },
    };
    expect(resultOf(noun, "garden", miss).title).toBe("Not quite. The answer is the canal.");
    const verb = {
      ...gracht,
      answer: "to walk",
      pairOf: { "to walk": { nl: "lopen", en: "to walk" } },
    };
    expect(resultOf(verb, "garden", miss).title).toBe("Not quite. The answer is to walk.");
    const dutch = {
      ...noun,
      kind: "word-choice",
      answer: "gracht",
      pairOf: { gracht: { nl: "de gracht", en: "canal" } },
    } as Exercise;
    expect(resultOf(dutch, "tuin", miss).title).toBe("Not quite. The answer is gracht.");
  });

  it("a person of a country is not named: the choices show which one it was", () => {
    const person = {
      ...gracht,
      answer: "Dutch person",
      pairOf: { "Dutch person": { nl: "de Nederlander", en: "Dutch person" } },
    };
    expect(resultOf(person, "garden", miss).title).toBe("Not quite");
  });

  it("a typed answer: Almost for a letter or two, else Not quite", () => {
    expect(resultOf(typed, "gragt", miss).title).toBe("Almost");
    expect(resultOf(typed, "gracth", miss).title).toBe("Almost");
    expect(resultOf(typed, "brug", miss).title).toBe("Not quite");
    // Show the answer sends an empty answer.
    expect(resultOf(typed, "", miss).title).toBe("Not quite");
  });

  it("your own sentence, put right, is Almost", () => {
    const use = { ...typed, kind: "use" } as Exercise;
    expect(resultOf(use, "Ik woon gracht.", { ...ok, better: "Ik woon." }).title).toBe("Almost");
    expect(resultOf(use, "gragt", miss).title).toBe("Not quite");
  });
});

describe("the lines under it", () => {
  it("the correcting line stands under a wrong answer only", () => {
    const line = "de gracht is the canal. The garden is de tuin.";
    expect(resultOf(gracht, "garden", { ...miss, line }).line).toBe(line);
    expect(resultOf(gracht, "garden", miss).line).toBeNull();
    expect(resultOf(gracht, "canal", { ...ok, line }).line).toBeNull();
  });

  it("says that a missed word comes back, when it does", () => {
    expect(resultOf(gracht, "garden", { ...miss, comesBack: true }).back).toBe(
      "This word comes back at the end of the lesson.",
    );
    expect(resultOf(gracht, "garden", miss).back).toBeNull();
    expect(resultOf(gracht, "canal", { ...ok, comesBack: true }).back).toBeNull();
  });

  it("a word that moves up says so in full once", () => {
    const moved = (first: boolean) =>
      resultOf(gracht, "canal", { ...ok, movedUp: { rung: 2, first } }).moved;
    expect(moved(true)).toBe("de gracht moves up to Build, so next you use it in sentences.");
    expect(moved(false)).toBeNull();
  });

  it("the move to Write has the app's own line", () => {
    const up = { ...ok, movedUp: { rung: 3 as const, first: true } };
    expect(resultOf(gracht, "canal", { ...up, toWrite }).moved).toBe("de gracht to Write");
    expect(resultOf(gracht, "canal", up).moved).toBeNull();
  });

  it("the word that moves up has its article where the exercise knows it, and is never a key", () => {
    const up = { ...ok, movedUp: { rung: 3 as const, first: true }, toWrite };
    expect(resultOf(gender, "het", up).moved).toBe("het jaar to Write");
    expect(resultOf(typed, "gracht", up).moved).toBe("gracht to Write");
    const named = { ...typed, named: "de gracht" };
    expect(resultOf(named, "gracht", up).moved).toBe("de gracht to Write");
  });
});
