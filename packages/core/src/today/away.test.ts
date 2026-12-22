import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { awayDays, awayStage, usualSize } from "./away.js";
import { ref } from "./refs.js";
import type { DayPlan } from "./types.js";

const HOUR = 3_600_000;
const DAY = 86_400_000;
// A Thursday; local time, with no DST change in the week before it.
const DAY0 = studyDayStart(new Date(2026, 5, 18, 12).getTime());

const refs = (n: number) => Array.from({ length: n }, (_, i) => ref.card(i));

/** A plan with `words` items in step 1, `exercises` in step 2 and an extra of 8. */
const plan = (words: number, exercises = 0): DayPlan => ({
  day: DAY0,
  dayEnd: DAY0 + DAY,
  stop: "A2",
  steps: [
    { kind: "words", items: refs(words) },
    { kind: "exercises", items: refs(exercises) },
    { kind: "extra", items: refs(8), extra: { kind: "grammar" } },
  ],
  spread: 0,
  newWordsPaused: false,
});

describe("the way back", () => {
  it("stages from the days away", () => {
    expect([0, 2, 3, 6, 7, 13, 14, 40].map(awayStage)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(awayDays(null, DAY0)).toBe(0);
    expect(awayDays(DAY0 - 7 * DAY + HOUR, DAY0)).toBe(6);
  });
  it("counts study days, which turn at 4:00", () => {
    expect(awayDays(DAY0 - HOUR, DAY0)).toBe(0);
    expect(awayDays(DAY0 - DAY - HOUR, DAY0)).toBe(1);
    expect(awayDays(DAY0 + HOUR, DAY0)).toBe(0);
  });
  it("Friday to Monday is no day back, three empty days are one", () => {
    const evening = (date: number) => new Date(2026, 5, date, 20).getTime();
    const monday = studyDayStart(new Date(2026, 5, 15, 12).getTime());
    expect(awayDays(evening(12), monday)).toBe(2);
    expect(awayStage(awayDays(evening(12), monday))).toBe(0);
    expect(awayDays(evening(11), monday)).toBe(3);
    expect(awayStage(awayDays(evening(11), monday))).toBe(1);
  });
  it("usual size is the mean of the last 14 plans, at most 50", () => {
    expect(usualSize([])).toBe(50);
    expect(usualSize([plan(30), plan(40), plan(41)])).toBe(37);
    expect(usualSize([...Array(10).fill(plan(80)), ...Array(14).fill(plan(20))])).toBe(20);
    expect(usualSize([plan(70), plan(70)])).toBe(50);
  });
  it("usual size is at least 10", () => {
    expect(usualSize([plan(0), plan(0)])).toBe(10);
    expect(usualSize([plan(4), plan(9)])).toBe(10);
  });
  it("usual size counts words and exercises, never the extra", () => {
    expect(usualSize([plan(12, 9)])).toBe(21);
  });
});
