/**
 * Every start of the app loaded the whole grammar content (404 KB) for one fact, each topic's
 * level, and the demo data for every learner. The levels are a small table
 * of their own, kept equal to the content here; the start-up code doesn't import either.
 */
import { readFileSync } from "node:fs";
import { grammarTopics } from "@app/content";
import { describe, expect, it } from "vitest";
import { FREQUENT, GRAMMAR_LEVELS, NEW_IN_0_4_7, OUT_OF_TEXT_LEVEL } from "./grammarLevels.js";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("grammar levels without the grammar content", () => {
  it("has every topic's level, the same as the content", () => {
    const fromContent = Object.fromEntries(grammarTopics("nl").map((t) => [t.id, t.level]));
    expect(GRAMMAR_LEVELS).toEqual(fromContent);
  });

  it("the text level code doesn't load the grammar content", () => {
    expect(source("./textLevel.ts")).not.toMatch(/from "@app\/content"/);
  });

  // Sentences with a hit, of the 97,108 Tatoeba sentences of 5 to 14 words (Task 1.1,
  // .plan/notes/grammar/precision-recheck.md), for the eight detectors added in 0.4.7.
  const HITS: Record<string, number> = {
    "personal-pronouns": 45_627,
    "present-tense": 30_889,
    prepositions: 31_474,
    adverbs: 12_824,
    "indefinite-pronouns": 4_495,
    numbers: 2_645,
    "infinitive-as-noun": 702,
    "dates-and-time": 680,
  };

  it("FREQUENT is every topic its detector finds in 10% of sentences or more", () => {
    const frequent = Object.keys(HITS).filter((t) => HITS[t]! / 97_108 >= 0.1);
    expect(frequent.sort()).toEqual([
      "adverbs",
      "personal-pronouns",
      "prepositions",
      "present-tense",
    ]);
    expect([...FREQUENT].sort()).toEqual(frequent);
  });

  it("a text's level uses only the topics it used before 0.4.7", () => {
    expect([...NEW_IN_0_4_7].sort()).toEqual(Object.keys(HITS).sort());
    expect([...OUT_OF_TEXT_LEVEL].sort()).toEqual(
      [...new Set([...FREQUENT, ...NEW_IN_0_4_7])].sort(),
    );
  });

  it("start-up loads the demo data only for the demo", () => {
    expect(source("../main.tsx")).not.toMatch(/^import [^;]*from "\.\/services\/mock\.js"/m);
  });
});
