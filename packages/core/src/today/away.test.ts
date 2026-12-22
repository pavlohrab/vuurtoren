import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { awayDays, awayStage } from "./away.js";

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
});
