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
it("levels at or below the stop", () => {
  const t = [text("a", "A1", 100, 1), text("b", "B1", 300, 1)];
  expect([wordsRead(t, "A2", "A2"), wordsRead(t, "B1", "A2")]).toEqual([100, 400]);
});
it("a text without a level counts at the place and at every stop left behind", () => {
  const t = [text("mine", null, 200, 0.5)];
  const at = (["A1", "A2", "B1", "B2"] as const).map((stop) => wordsRead(t, stop, "B1"));
  expect(at).toEqual([100, 100, 100, 0]);
});
it("a text that is there twice counts once", () => {
  const t = text("a", "A1", 100, 1);
  expect(wordsRead([t, t], "A1", "A1")).toBe(100);
});
