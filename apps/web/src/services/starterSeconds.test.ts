/**
 * MEANING-1: a starter word's second meaning has the key the reader makes for that meaning, so
 * Study in the reader finds the starter's own second card. The dictionary entries are those of
 * the pack (`starterSeconds.fixture.json`, dictionary-nl 2026.12.1), for the 340 words.
 */
import { starterKey, starterKeys, starterSecond } from "@app/anki";
import { meaningKey } from "@app/core";
import { describe, expect, it } from "vitest";
import fixture from "./starterSeconds.fixture.json" with { type: "json" };
import { type Dictionary, composeGlosses } from "./liveDictionary.js";
import { loadStarterWords } from "./starterWords.js";

/** Every part of speech the reader may give a token. */
const POS = [
  "NOUN",
  "PROPN",
  "VERB",
  "AUX",
  "ADJ",
  "ADV",
  "PRON",
  "DET",
  "ADP",
  "NUM",
  "CCONJ",
  "SCONJ",
  "INTJ",
  "",
];

const entries = fixture.entries as unknown as Dictionary;

/** The senses the reader can list for a word, with any part of speech. */
const readerSenses = (word: string) => [
  ...new Set(POS.flatMap((pos) => composeGlosses(null, entries[word], pos).glosses)),
];

describe("starter second meanings", () => {
  it("are all in the fixture", async () => {
    const seconds = (await loadStarterWords()).filter((w) => w.second);
    expect(seconds).toHaveLength(340);
    expect(seconds.filter((w) => !(w.word in entries))).toEqual([]);
  });

  it("have the key the reader makes from one of the dictionary's senses", async () => {
    const seconds = (await loadStarterWords()).filter((w) => w.second);
    const apart = seconds.filter((w) => {
      const keys = readerSenses(w.word).map((s) => meaningKey(starterKey(w), s));
      return !keys.includes(starterKeys(w)[1]!);
    });
    expect(apart.map((w) => `${w.word}: ${w.second!.sense}`)).toEqual([]);
  });

  it("are found from the sense the reader picks", async () => {
    const words = await loadStarterWords();
    for (const w of words.filter((x) => x.second))
      expect(starterSecond(words, starterKey(w), w.second!.sense), w.word).toBe(w);
  });
});
