import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { awayDays, awayStage, dayBack, daysBack, weatherState } from "./away.js";

const HOUR = 3_600_000;
const DAY = 86_400_000;
// A Thursday; local time, with no DST change in the week before it.
const DAY0 = studyDayStart(new Date(2026, 5, 18, 12).getTime());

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
  it("a layer per lesson, lit with the last one", () => {
    expect([0, 1, 2, 3, 4].map((n) => weatherState(16, n))).toEqual([
      { stage: 3, lit: false },
      { stage: 2, lit: false },
      { stage: 1, lit: false },
      { stage: 0, lit: false },
      { stage: 0, lit: true },
    ]);
    expect([weatherState(8, 3).lit, weatherState(3, 2).lit, weatherState(3, 1).lit]).toEqual([
      true,
      true,
      false,
    ]);
  });
  it("the newest day after 3 empty days", () => {
    expect(dayBack([DAY0, DAY0 + 4 * DAY, DAY0 + 5 * DAY], DAY0 + 6 * DAY)).toEqual({
      day: DAY0 + 4 * DAY,
      days: 3,
      first: true,
    });
    expect(dayBack([DAY0, DAY0 + 3 * DAY], DAY0 + 4 * DAY)).toBeNull();
    expect(dayBack([DAY0, DAY0 + 4 * DAY], DAY0 + 20 * DAY)).toEqual({
      day: DAY0 + 20 * DAY,
      days: 15,
      first: false,
    });
  });
  it("every day after 3 empty days, the newest first", () => {
    expect(daysBack([DAY0, DAY0 + 17 * DAY], DAY0 + 21 * DAY)).toEqual([
      { day: DAY0 + 21 * DAY, days: 3 },
      { day: DAY0 + 17 * DAY, days: 16 },
    ]);
  });
  it("no day back without an earlier day, in any order, and a day after today is left out", () => {
    expect(dayBack([], DAY0)).toBeNull();
    expect(dayBack([DAY0], DAY0)).toBeNull();
    expect(dayBack([DAY0 + 5 * DAY, DAY0, DAY0 + 4 * DAY], DAY0 + 5 * DAY)!.day).toBe(
      DAY0 + 4 * DAY,
    );
    expect(dayBack([DAY0, DAY0 + 30 * DAY], DAY0 + DAY)).toBeNull();
  });
  it("counts dates over a clock change, when a day has 23 or 25 hours", () => {
    for (const [month, date] of [
      [2, 29], // summer time began on Sunday 29 March 2026 in the Netherlands
      [9, 25], // and ended on Sunday 25 October
    ] as const) {
      const at = (n: number) => studyDayStart(new Date(2026, month, date + n, 12).getTime());
      expect(dayBack([at(-2)], at(1))).toBeNull();
      expect(dayBack([at(-2)], at(2))).toEqual({ day: at(2), days: 3, first: true });
    }
  });
});
