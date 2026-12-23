import { type DayPlan, ref, studyDayStart } from "@app/core";
import { describe, expect, it } from "vitest";
import type { TodayView } from "./services/types.js";
import {
  awayLine,
  cardsLeft,
  countLine,
  doneLine,
  lessonsLine,
  nextLine,
  tomorrowLine,
} from "./todayText.js";

interface Of {
  total: number;
  done: number;
  lessons: number;
  lessonsLeft?: number;
  spentMinutes?: number;
  next?: TodayView["next"];
}

/** A day of `total` items in `lessons` lessons, at 30 seconds an item. */
function view(o: Of): TodayView {
  const day = studyDayStart(new Date(2026, 5, 18, 12).getTime());
  const plan: DayPlan = {
    day,
    dayEnd: day + 86_400_000,
    stop: "A2",
    minutes: 20,
    pace: 30,
    steps: [{ kind: "words", items: Array.from({ length: o.total }, (_, i) => ref.card(i)) }],
    spread: 0,
    grammarSaved: 0,
  };
  const lessonsLeft = o.lessonsLeft ?? (o.done >= o.total ? 0 : o.lessons);
  const size = o.lessons ? Math.ceil(o.total / o.lessons) : 10;
  return {
    plan,
    progress: {
      total: o.total,
      done: o.done,
      left: o.total - o.done,
      finished: o.done >= o.total,
      lessons: o.lessons,
      lessonsLeft,
      steps: [],
    },
    counting: false,
    size,
    minutes: Math.round(o.total / 2),
    minutesLeft: Math.round((o.total - o.done) / 2),
    stepNames: ["Your words"],
    spentMinutes: o.spentMinutes ?? 0,
    holds: [],
    next:
      o.next !== undefined
        ? o.next
        : o.done >= o.total
          ? null
          : { index: 1, of: o.lessons, left: size, done: 0 },
  };
}

describe("the lines about the day", () => {
  it.each<[Of, string, string]>([
    [{ total: 10, done: 0, lessons: 1 }, "10 to practice today", "1 lesson, about 5 minutes"],
    [{ total: 40, done: 0, lessons: 4 }, "40 to practice today", "4 lessons, about 20 minutes"],
    [{ total: 40, done: 22, lessons: 4, lessonsLeft: 2 }, "22 of 40 done", "2 lessons left"],
    [{ total: 40, done: 38, lessons: 4, lessonsLeft: 1 }, "38 of 40 done", "1 lesson left"],
    [
      { total: 40, done: 40, lessons: 4, spentMinutes: 19 },
      "40 of 40 done",
      "4 lessons, 19 minutes",
    ],
    [{ total: 4, done: 4, lessons: 1, spentMinutes: 0 }, "4 of 4 done", "1 lesson, 1 minute"],
  ])("the lines of a day %#", (o, count, lessons) => {
    const v = view(o);
    expect([countLine(v), lessonsLine(v)]).toEqual([count, lessons]);
  });

  it("a finished day says the minutes spent, without about", () => {
    const v = view({ total: 40, done: 40, lessons: 4, spentMinutes: 20 });
    expect(doneLine(v)).toBe("4 lessons, 20 minutes");
  });

  it("an empty day has no second line", () => {
    const v = view({ total: 0, done: 0, lessons: 0 });
    expect([lessonsLine(v), nextLine(v)]).toEqual([null, null]);
  });

  it("the next lesson", () => {
    expect(nextLine(view({ total: 40, done: 0, lessons: 4 }))).toBe(
      "Lesson 1 of 4, about 5 minutes",
    );
    const begun = { index: 2, of: 4, left: 4, done: 6 };
    expect(nextLine(view({ total: 40, done: 16, lessons: 4, next: begun }))).toBe(
      "Lesson 2 of 4, about 2 minutes left",
    );
  });

  it("no dot anywhere", () => {
    for (const done of [0, 22, 40]) {
      const v = view({ total: 40, done, lessons: 4 });
      expect(`${countLine(v)}${lessonsLine(v)}${nextLine(v)}`).not.toContain("\u00b7");
    }
  });

  it("only cards for Review left: no lesson is named", () => {
    const left = view({ total: 7, done: 4, lessons: 1, lessonsLeft: 0, next: { review: 3 } });
    expect([countLine(left), lessonsLine(left), nextLine(left)]).toEqual([
      "4 of 7 done",
      null,
      null,
    ]);
    const only = view({ total: 3, done: 0, lessons: 0, next: { review: 3 } });
    expect([countLine(only), lessonsLine(only), nextLine(only)]).toEqual([
      "3 to practice today",
      null,
      null,
    ]);
    expect(lessonsLine(view({ total: 3, done: 3, lessons: 0 }))).toBeNull();
  });
});

describe("the line about the days away", () => {
  const FIRST = "You were away for 16 days.";
  const BOTH = `${FIRST} Your words come back little by little, with only a few new ones at first.`;
  const back = (days: number, items: string[]): TodayView => {
    const v = view({ total: items.length, done: 0, lessons: 1 });
    return { ...v, plan: { ...v.plan, away: { days }, steps: [{ kind: "words", items }] } };
  };
  it("nothing on a day that is no day back", () => {
    expect(awayLine(view({ total: 4, done: 0, lessons: 1 }))).toBeNull();
  });
  it("both sentences when a word is due", () => {
    expect(awayLine(back(16, [ref.card(1), ref.newWord("huis")]))).toBe(BOTH);
    expect(awayLine(back(16, [ref.item("huis", "recall")]))).toBe(BOTH);
  });
  it("only the first when no word is due", () => {
    expect(awayLine(back(16, [ref.newWord("huis"), ref.known("kat")]))).toBe(FIRST);
  });
  it("one day", () => {
    expect(awayLine(back(1, []))).toBe("You were away for 1 day.");
  });
});

describe("after the day's list", () => {
  it("says what comes back tomorrow, and nothing when that is no word", () => {
    expect(tomorrowLine({ items: 31, newStory: true }, false)).toBe(
      "Tomorrow: 31 words come back.",
    );
    expect(tomorrowLine({ items: 1, newStory: true }, true)).toBe(
      "Tomorrow: 1 word comes back, and a new story.",
    );
    expect(tomorrowLine({ items: 0, newStory: true }, true)).toBeNull();
  });

  it("cards are left as long as a lesson that is still open has some", () => {
    const has = (cards: number) => ({
      cards,
      newWords: 5,
      exercises: 0,
      checks: 0,
      grammar: 0,
      from: null,
    });
    const day = view({ total: 20, done: 10, lessons: 2 });
    const second = { index: 2, of: 2, left: 10, done: 0 };
    expect(cardsLeft({ ...day, next: second, holds: [has(5), has(5)] })).toBe(true);
    expect(cardsLeft({ ...day, next: second, holds: [has(5), has(0)] })).toBe(false);
    expect(cardsLeft({ ...day, next: null, holds: [has(5), has(5)] })).toBe(false);
    // Left halfway with only new words to go.
    const begun = { ...second, done: 5, left: 5 };
    expect(cardsLeft({ ...day, next: { ...begun, cards: 0 }, holds: [has(5), has(5)] })).toBe(
      false,
    );
    expect(cardsLeft({ ...day, next: { ...begun, cards: 2 }, holds: [has(5), has(5)] })).toBe(true);
  });
});
