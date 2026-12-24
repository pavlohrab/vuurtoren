import { afterEach, expect, it } from "vitest";
import { checkAnswer } from "@app/core";
import { bare, closeAll, todaySetup, usedApp } from "./todayTestKit.js";

afterEach(closeAll);

const STARTER = [
  { rank: 1, word: "de", pos: "determiner", gloss: "the" },
  { rank: 4, word: "het", pos: "determiner", gloss: "the" },
  { rank: 7, word: "en", pos: "conjunction", gloss: "and" },
];

// At A1 the meaning is asked first (meaningFirst).
it("Write it in Dutch takes every word of the list that the English is right for", async () => {
  const kit = await todaySetup({
    starter: STARTER,
    events: usedApp(),
    practice: {
      ...bare(["de", "het", "en"]),
      starter: { words: async () => STARTER, stop: async () => "A2" },
    },
  });
  const written = async (key: string) =>
    (await kit.services.startPractice({ keys: [key] })).find((e) => e.kind === "write")!;
  const de = await written("de");
  expect(de.prompt.text).toBe("the");
  expect(checkAnswer(de, "het").correct).toBe(true);
  expect(checkAnswer(de, "en").correct).toBe(false);
});

const LETTER = [
  { rank: 1, word: "brief", article: "de", pos: "noun", gloss: "letter" },
  { rank: 2, word: "kunnen", pos: "verb", gloss: "can" },
  { rank: 3, word: "blik", article: "het", pos: "noun", gloss: "can" },
];

it("Write keeps a noun and a verb apart, as the starter list has them", async () => {
  const kit = await todaySetup({
    starter: LETTER,
    events: usedApp(),
    practice: {
      ...bare(LETTER.map((w) => w.word)),
      starter: { words: async () => LETTER, stop: async () => "A2" },
    },
  });
  const can = (await kit.services.startPractice({ keys: ["kunnen"] })).find(
    (e) => e.kind === "write",
  )!;
  expect(checkAnswer(can, "kunnen").correct).toBe(true);
  expect(checkAnswer(can, "blik").correct).toBe(false);
});
