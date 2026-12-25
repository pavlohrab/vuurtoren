import type { GoalPart, StopLevel } from "@app/core";
import { describe, expect, it } from "vitest";
import type { WordsGoal } from "../../services/todayTypes.js";
import { goalSentence, goalText } from "./goalText.js";

const part = (level: StopLevel, rung: 1 | 2 | 3, have: number, need: number): GoalPart => ({
  level,
  rung,
  have,
  need,
});
const goal = (...parts: GoalPart[]): WordsGoal => ({
  stop: "A2",
  label: "Words for A2",
  have: parts.reduce((n, p) => n + p.have, 0),
  need: parts.reduce((n, p) => n + p.need, 0),
  parts,
});

describe("goalText", () => {
  it.each([
    ["A1", goal(part("A1", 1, 0, 800)), "You have 800 A1 words left to understand."],
    [
      "A2",
      // The order of the goal: the level itself first.
      goal(part("A2", 1, 652, 800), part("A1", 2, 550, 800)),
      "398 to go: 250 A1 words to build, 148 A2 words to understand.",
    ],
    [
      "B1",
      goal(part("A1", 3, 0, 800), part("A2", 2, 300, 800), part("B1", 1, 1599, 1600)),
      "1,301 to go: 800 A1 words to write, 500 A2 words to build, 1 B1 word to understand.",
    ],
    [
      "one part",
      goal(part("A1", 2, 800, 800), part("A2", 1, 400, 1600)),
      "You have 1,200 A2 words left to understand.",
    ],
    ["one word", goal(part("A1", 1, 799, 800)), "You have 1 A1 word left to understand."],
    ["done", goal(part("A1", 2, 800, 800), part("A2", 1, 800, 800)), null],
  ])("%s", (_name, of, line) => {
    expect(goalText(of)).toBe(line);
  });
});

describe("goalSentence, the line on a computer", () => {
  it.each([
    [
      "two parts",
      goal(part("A2", 1, 652, 800), part("A1", 2, 550, 800)),
      "You still have 250 A1 words to build and 148 A2 words to understand.",
    ],
    [
      "three parts",
      goal(part("A1", 3, 0, 800), part("A2", 2, 300, 800), part("B1", 1, 1599, 1600)),
      "You still have 800 A1 words to write, 500 A2 words to build and 1 B1 word to understand.",
    ],
    ["one part", goal(part("A1", 1, 0, 800)), "You still have 800 A1 words to understand."],
    ["done", goal(part("A1", 2, 800, 800)), null],
  ])("%s", (_name, of, line) => {
    expect(goalSentence(of)).toBe(line);
  });
});
