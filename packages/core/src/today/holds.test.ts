import { describe, expect, it } from "vitest";
import {
  type LessonHolds,
  holdsLine,
  lessonHolds,
  partHolds,
  partLine,
  stepLine,
} from "./holds.js";
import { ref } from "./refs.js";

const EMPTY: LessonHolds = {
  cards: 0,
  newWords: 0,
  exercises: 0,
  checks: 0,
  grammar: 0,
  from: null,
};
const a2 = { stop: "A2" as const, levelWords: new Set(["w1", "w2"]) };

describe("what a lesson holds", () => {
  it("counts what a lesson holds", () => {
    expect(
      lessonHolds(
        [ref.card(1), ref.card(2), ref.newWord("w1"), ref.item("huis", "recall"), ref.known("kat")],
        a2,
      ),
    ).toEqual({ cards: 2, newWords: 1, exercises: 1, checks: 1, grammar: 0, from: "A2" });
  });

  it("grammar is its own count, and without new words there is no level", () => {
    expect(lessonHolds([ref.grammar("negation", 0), ref.grammar("negation", 1)], a2)).toEqual({
      ...EMPTY,
      grammar: 2,
    });
    expect(lessonHolds([ref.newWord("w1")]).from).toBeNull();
  });

  it("a saved word is not from the level", () => {
    expect(lessonHolds([ref.newWord("w1"), ref.newWord("opgeslagen")], a2).from).toBeNull();
  });

  it("a second meaning from the level's list is from the level", () => {
    expect(
      lessonHolds([ref.newWord("bank~bench")], {
        stop: "A2",
        levelWords: new Set(["bank", "bank~bench"]),
      }).from,
    ).toBe("A2");
  });
});

describe("the line of a lesson", () => {
  it.each<[Partial<LessonHolds>, string]>([
    [{ cards: 10 }, "10 cards that are due"],
    [{ cards: 2, newWords: 10, from: "A2" }, "2 cards that are due and 10 new words from A2"],
    [{ cards: 1, newWords: 1 }, "1 card that is due and 1 new word"],
    [{ cards: 5, newWords: 3, exercises: 2 }, "5 cards that are due, 3 new words and 2 exercises"],
    [{ exercises: 1, checks: 1 }, "1 exercise and 1 check"],
    [{ checks: 3 }, "3 checks"],
    [{ grammar: 8 }, "8 grammar exercises"],
    [{ grammar: 1 }, "1 grammar exercise"],
    [{}, ""],
  ])("the line %#", (h, line) => expect(holdsLine({ ...EMPTY, ...h })).toBe(line));

  it("the line of a step", () => {
    const words = { ...EMPTY, cards: 22, newWords: 10 };
    const grammar = { ...EMPTY, grammar: 8 };
    expect(stepLine(words, { done: 0, lessons: 3, lessonsLeft: 3 })).toBe(
      "22 cards and 10 new words, 3 lessons",
    );
    expect(stepLine(words, { done: 22, lessons: 3, lessonsLeft: 1 })).toBe(
      "22 of 32 done, 1 lesson",
    );
    expect(stepLine(words, { done: 32, lessons: 3, lessonsLeft: 0 })).toBe("All 32 done");
    expect(stepLine(grammar, { done: 0, lessons: 1, lessonsLeft: 1 })).toBe(
      "8 exercises, 1 lesson",
    );
    expect(stepLine(grammar, { done: 8, lessons: 1, lessonsLeft: 0 })).toBe(
      "8 of 8 exercises done",
    );
    // Cards that only Review can ask are in the step and in no lesson.
    expect(stepLine(words, { total: 35, done: 32, lessons: 3, lessonsLeft: 0 })).toBe(
      "32 of 35 done",
    );
  });
});

describe("the parts of the day", () => {
  it("every word of the flashcards is a card or a new word", () => {
    const refs = [ref.card(1), ref.item("huis", "recall"), ref.known("kat"), ref.newWord("w1")];
    expect(partHolds(refs, a2)).toEqual({ ...EMPTY, cards: 3, newWords: 1, from: "A2" });
  });
  it("a sentence is its own count", () => {
    const refs = [ref.sentence(0), ref.sentence(1), ref.grammar("negation", 0)];
    expect(partHolds(refs)).toEqual({ ...EMPTY, sentences: 2, grammar: 1 });
  });
  it.each<[Partial<LessonHolds>, string]>([
    [{ sentences: 7, grammar: 6 }, "7 sentences and 6 grammar exercises"],
    [{ sentences: 1 }, "1 sentence"],
    [{ cards: 49, newWords: 10, from: "A1" }, "49 cards and 10 new words"],
  ])("the line of a part %#", (h, line) => expect(partLine({ ...EMPTY, ...h })).toBe(line));
});
