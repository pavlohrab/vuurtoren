import { expect, it } from "vitest";
import { type TextRead, countedWords, wordsRead } from "./reading.js";

const text = (
  textId: string,
  level: TextRead["level"],
  words: number,
  share: number,
): TextRead => ({
  textId,
  level,
  words,
  share,
  finishedAt: null,
});

it("a text counts by the share that was seen, and whole from 90%", () => {
  expect([0.4, 0.89, 0.9, 1].map((share) => countedWords({ words: 1000, share }))).toEqual([
    400, 890, 1000, 1000,
  ]);
});
it("levels at or below the stop, a text without a level at the place", () => {
  const t = [text("a", "A1", 100, 1), text("b", "B1", 300, 1), text("mine", null, 200, 0.5)];
  expect([wordsRead(t, "A2", "A2"), wordsRead(t, "A1", "A2")]).toEqual([200, 100]);
});
it("a text that is there twice counts once", () => {
  const t = text("a", "A1", 100, 1);
  expect(wordsRead([t, t], "A1", "A1")).toBe(100);
});
