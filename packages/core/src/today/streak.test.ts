import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dayCounts,
  daysInRow,
  runDisplay,
  studyDayHere,
  weekMarks,
  weekStart,
  type DayMark,
} from "./streak.js";

const DAY = 86_400_000;
/** The start of a study day, 4:00 local time. */
const at = (year: number, month: number, date: number) =>
  new Date(year, month - 1, date, 4).getTime();
const dec = (date: number) => at(2026, 12, date);

// Two weeks, from Monday 7 December 2026.
const [MON, TUE, WED, THU, FRI] = [dec(7), dec(8), dec(9), dec(10), dec(11)];
const [SUN1, MON2, SAT2, SUN2] = [dec(13), dec(14), dec(19), dec(20)];
// A Monday, with no clock change in the six weeks after it.
const START = at(2026, 1, 5);

const counted = (days: readonly number[]) => days.map((day) => ({ day, counts: true }));
const run = (n: number, start: number) => Array.from({ length: n }, (_, i) => start + i * DAY);
/** The seven days of the week of `day` but `day`. */
const weekWithout = (day: number) =>
  run(7, day <= SUN1 ? MON : MON2).filter((other) => other !== day);

/** Runs `f` with the clock of another time zone. */
function inZone<T>(zone: string, f: () => T): T {
  vi.stubEnv("TZ", zone);
  return f();
}
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("days in a row", () => {
  it("counts counted days and keeps the run over one free day", () => {
    const r = daysInRow(counted([MON, TUE, THU, FRI]), FRI);
    expect(r.current).toBe(4);
    expect([r.marks.get(MON), r.marks.get(WED)]).toEqual(["counted", "free"]);
  });
  it("a gap of two in one week breaks the run", () => {
    const r = daysInRow(counted([MON, THU, FRI]), FRI);
    expect(r.current).toBe(2);
    expect([r.marks.get(TUE), r.marks.get(WED)]).toEqual(["free", "missed"]);
  });
  it("two weeks, two free days", () => {
    const days = counted([...weekWithout(SUN1), ...weekWithout(MON2)]);
    expect(daysInRow(days, SUN2).current).toBe(12);
    expect(daysInRow(days, SAT2).current).toBe(11);
  });
  it("keeps the free day for a run: none goes on a day before it starts", () => {
    // Opened on Monday without enough answers, then Wednesday is missed.
    const r = daysInRow([{ day: MON, counts: false }, ...counted([TUE, THU, FRI])], FRI);
    expect(r.current).toBe(3);
    expect([r.marks.get(MON), r.marks.get(WED)]).toEqual(["missed", "free"]);
  });
  it("a long absence has no free day on its Mondays", () => {
    const r = daysInRow(counted([MON, TUE]), dec(30));
    // The run is still going on Wednesday 9, the first day away.
    expect(r.marks.get(WED)).toBe("free");
    expect([MON2, dec(21), dec(28)].map((day) => r.marks.get(day))).toEqual(
      Array(3).fill("missed"),
    );
  });
  it("today not counted yet keeps yesterday's run", () => {
    expect(daysInRow(counted([MON, TUE]), WED).current).toBe(2);
  });
  it("best is the longest run", () => {
    expect(
      daysInRow(counted([...run(21, START), ...run(12, START + 30 * DAY)]), START + 41 * DAY),
    ).toMatchObject({ best: 21, current: 12 });
  });
  it("nothing done yet is no run and no marks", () => {
    expect(daysInRow([], WED)).toEqual({ current: 0, best: 0, marks: new Map() });
  });
  it("a day that did not count is missed, and today has no mark until it counts", () => {
    const r = daysInRow([...counted([MON]), { day: TUE, counts: false }], WED);
    expect([...r.marks]).toEqual([
      [MON, "counted"],
      [TUE, "free"],
    ]);
  });
  it("reads the days in any order, and a day with two records counts when one does", () => {
    const r = daysInRow([...counted([WED, MON, TUE]), { day: TUE, counts: false }], WED);
    expect(r.current).toBe(3);
  });
  it("days of a wrong clock ahead of today wait for their day", () => {
    const r = daysInRow(counted([MON, TUE, dec(25)]), WED);
    expect(r).toMatchObject({ current: 2, best: 2 });
    expect([...r.marks.keys()]).toEqual([MON, TUE]);
    expect(daysInRow(counted([dec(25)]), WED).marks.size).toBe(0);
  });
  it("one free day in a week that crosses the year", () => {
    // Monday 28 December to Sunday 3 January.
    const week = [dec(28), dec(29), dec(30), at(2027, 1, 1), at(2027, 1, 3)];
    const r = daysInRow(counted(week), at(2027, 1, 3));
    expect([r.marks.get(dec(31)), r.marks.get(at(2027, 1, 2))]).toEqual(["free", "missed"]);
    expect([r.current, r.best]).toEqual([1, 4]);
  });
  it.each([
    ["spring", 3, 26],
    ["autumn", 10, 22],
  ])("keeps the run over the clock change in %s", (_, month, first) => {
    inZone("Europe/Amsterdam", () => {
      const days = Array.from({ length: 8 }, (_, i) => at(2026, month, first + i));
      const r = daysInRow(counted(days), days[7]!);
      expect(r.current).toBe(8);
      expect([...r.marks.keys()]).toEqual(days);
      expect(weekMarks(r.marks, days[7]!).map((x) => x.mark)).toEqual(Array(7).fill("counted"));
    });
  });
  it.each(["America/Los_Angeles", "Asia/Kolkata", "Asia/Tokyo", "Pacific/Auckland"])(
    "keeps the days of Amsterdam on their dates in %s",
    (zone) => {
      // Friday to Tuesday without Sunday, so a day off by one falls in another week.
      const home = inZone("Europe/Amsterdam", () => [4, 5, 7, 8].map(dec));
      inZone(zone, () => {
        const r = daysInRow(counted([...home, dec(9)]), dec(9));
        expect(r.current).toBe(5);
        expect([...r.marks.keys()]).toEqual([4, 5, 6, 7, 8, 9].map(dec));
        expect(r.marks.get(dec(6))).toBe("free");
      });
    },
  );
  it("keeps the days of Auckland on their dates in Amsterdam", () => {
    const away = inZone("Pacific/Auckland", () => [7, 8, 9].map(dec));
    inZone("Europe/Amsterdam", () => {
      expect([...daysInRow(counted(away), dec(9)).marks.keys()]).toEqual([7, 8, 9].map(dec));
    });
  });
});

describe("the week marks", () => {
  // Thursday 3 to Wednesday 9 December.
  const [thu, fri, sat, sun] = [dec(3), dec(4), dec(5), dec(6)];

  it("seven days ending today, free as its own mark", () => {
    const m = new Map<number, DayMark>([
      [thu, "counted"],
      [fri, "free"],
      [sat, "counted"],
      [sun, "counted"],
      [MON, "counted"],
      [TUE, "counted"],
    ]);
    expect(weekMarks(m, WED).map((x) => x.mark)).toEqual([
      "counted",
      "free",
      "counted",
      "counted",
      "counted",
      "counted",
      "today",
    ]);
  });
  it("on a day back only counted days and today", () => {
    const m = new Map<number, DayMark>([
      [thu, "counted"],
      [fri, "free"],
      [sat, "missed"],
    ]);
    expect(weekMarks(m, WED, true).map((x) => [x.day, x.mark])).toEqual([
      [thu, "counted"],
      [WED, "today"],
    ]);
  });
  it("today counts once it does, and days before the first record are missed", () => {
    const marks = weekMarks(new Map<number, DayMark>([[WED, "counted"]]), WED).map((x) => x.mark);
    expect(marks).toEqual([...Array<DayMark>(6).fill("missed"), "counted"]);
  });
  it("today is never missed or free", () => {
    for (const mark of ["missed", "free"] as const)
      expect(weekMarks(new Map([[WED, mark]]), WED, true)).toEqual([{ day: WED, mark: "today" }]);
  });
});

describe("a day that counts", () => {
  const none = { answers: 0, size: 10, plan: null, finishedText: false, wordsRead: 0 };

  it("what counts as a day", () => {
    expect(dayCounts(none)).toBe(false);
    expect(dayCounts({ ...none, plan: { total: 0, done: 0 } })).toBe(false);
    expect([9, 10].map((answers) => dayCounts({ ...none, answers }))).toEqual([false, true]);
    expect(dayCounts({ ...none, answers: 8, plan: { total: 8, done: 8 } })).toBe(true);
    expect([499, 500].map((wordsRead) => dayCounts({ ...none, wordsRead }))).toEqual([false, true]);
    expect(dayCounts({ ...none, finishedText: true })).toBe(true);
  });
  it("a list of any size needs all of it done, with at least one answer", () => {
    const plan = { total: 8, done: 8 };
    expect(dayCounts({ ...none, answers: 1, plan })).toBe(true);
    expect(dayCounts({ ...none, answers: 0, plan })).toBe(false);
    expect(dayCounts({ ...none, answers: 7, plan: { total: 8, done: 7 } })).toBe(false);
    expect(dayCounts({ ...none, answers: 9, plan: { total: 30, done: 30 } })).toBe(true);
  });
});

describe("the number on Progress", () => {
  it("a run of 0 or 1 shows the days that counted this month", () => {
    const m = new Map<number, DayMark>([
      [dec(3), "counted"],
      [dec(9), "counted"],
      [dec(10), "missed"],
      [dec(11), "missed"],
      [dec(12), "counted"],
      [at(2026, 11, 30), "counted"],
    ]);
    expect(runDisplay(1, m, dec(12))).toEqual({ kind: "month", days: 3, month: 11 });
    expect(runDisplay(0, m, dec(13))).toEqual({ kind: "month", days: 3, month: 11 });
    expect(runDisplay(2, m, dec(12))).toEqual({ kind: "run", days: 2 });
  });
  it("the same month of another year is left out", () => {
    const m = new Map<number, DayMark>([
      [at(2025, 12, 9), "counted"],
      [dec(9), "counted"],
    ]);
    expect(runDisplay(1, m, dec(9))).toEqual({ kind: "month", days: 1, month: 11 });
  });
});

it("a study day that began in another time zone is the same date here", () => {
  const there = inZone("America/New_York", () => dec(10));
  inZone("Europe/Amsterdam", () => {
    expect(there).not.toBe(dec(10));
    expect([studyDayHere(there), studyDayHere(dec(10))]).toEqual([dec(10), dec(10)]);
  });
});

describe("the week of a time", () => {
  const time = (month: number, date: number, hour: number) =>
    new Date(2026, month - 1, date, hour).getTime();
  it("starts on Monday at 4:00", () => {
    expect([MON, SUN1, SUN2].map(weekStart)).toEqual([MON, MON, MON2]);
    expect(weekStart(time(12, 14, 3))).toBe(MON);
    expect(weekStart(time(12, 14, 4))).toBe(MON2);
  });
  it("starts at 4:00 over a clock change and a new year", () => {
    inZone("Europe/Amsterdam", () => {
      expect(weekStart(time(3, 29, 12))).toBe(time(3, 23, 4));
      expect(weekStart(time(10, 25, 23))).toBe(time(10, 19, 4));
      expect(weekStart(new Date(2027, 0, 1, 2).getTime())).toBe(time(12, 28, 4));
    });
  });
});
