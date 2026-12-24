import { describe, expect, it } from "vitest";
import { checkAnswer } from "./check.js";
import { sameAnswers } from "./distractors.js";
import { generate } from "./generate.js";
import { buildLesson, type LessonInput } from "./lesson.js";
import { createRng } from "./rng.js";
import { sentence, word } from "./testutil.js";

const others = sameAnswers([
  { word: "de", glosses: ["the"] },
  { word: "het", glosses: ["the", "it"] },
  { word: "huis", glosses: ["house, home"] },
  { word: "de woning", glosses: ["house, home, dwelling"] },
  { word: "thuis", glosses: ["home"] },
  { word: "werk", glosses: ["work"] },
  { word: "werken", glosses: ["to work"] },
  { word: "jij", glosses: ["you"] },
  { word: "jullie", glosses: ["you (plural, more than one)"] },
]);

describe("the other words that a meaning is right for", () => {
  it("has the words whose English says all of it", () => {
    expect(others("de", "the")).toEqual(["het"]);
    expect(others("het", "it")).toEqual([]);
    expect(others("huis", "house, home")).toEqual(["de woning"]);
    expect(others("thuis", "home")).toEqual(["huis", "de woning"]);
  });

  it("not a word that the shown English tells apart", () => {
    expect(others("werk", "work")).toEqual([]);
    expect(others("werken", "to work")).toEqual([]);
    expect(others("jullie", "you (plural, more than one)")).toEqual([]);
    expect(others("jij", "you")).toEqual(["jullie"]);
  });
});

describe("Write it in Dutch", () => {
  const de = word("de", { pos: "DET", glosses: ["the"], sameAnswers: ["het"] });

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
