import { describe, expect, it } from "vitest";
import type { ExampleSentence } from "@app/core";
import { sentencesForMeaning } from "./meaningSentences.js";

const s = (text: string, translation?: string, source: ExampleSentence["source"] = "text") =>
  ({ text, target: [0, 1], source, ...(translation ? { translation } : {}) }) as ExampleSentence;

const card = s("Ik ben thuis.", "I am at home.", "anki");
const his = s("Hij zoekt zijn sleutels.", "He is looking for his keys.");
const be = s("Wij zijn moe.", "We are tired.");
const plain = s("Ze zijn er.");

describe("Practice sentences by meaning (MEANING-1)", () => {
  it("a meaning practises its own sentences, else the card's", () => {
    expect(sentencesForMeaning("zijn~his", "his", [card, his, be], [])).toEqual([card, his]);
    expect(sentencesForMeaning("zijn~his", "his", [be], [])).toEqual([be]);
  });

  it("a word leaves out sentences of a meaning that has its own card", () => {
    expect(sentencesForMeaning("zijn", "to be", [card, his, be, plain], ["zijn~his"])).toEqual([
      card,
      be,
      plain,
    ]);
  });

  it("a word with no other meaning studied keeps every sentence", () => {
    expect(sentencesForMeaning("zijn", "to be", [card, his, be], [])).toEqual([card, his, be]);
  });

  it("a sentence in both meanings stays with the word", () => {
    const bank = s("De bank bij de bank.", "The bank by the bench.");
    expect(sentencesForMeaning("bank", "bank", [bank], ["bank~bench"])).toEqual([bank]);
  });
});
