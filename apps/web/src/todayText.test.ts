import {
  type DayPlan,
  type DoneFacts,
  type ItemRef,
  createRng,
  dayParts,
  parseRef,
  ref,
  studyDayStart,
} from "@app/core";
import { describe, expect, it } from "vitest";
import type { TodayView } from "./services/types.js";
import {
  awayLine,
  countLine,
  doneLine,
  lessonsLine,
  nextHolds,
  nextLine,
  openPart,
  piecesOf,
  stepLines,
  tomorrowLine,
} from "./todayText.js";

type Part = TodayView["parts"][number];
const NOTHING = { cards: 0, newWords: 0, exercises: 0, checks: 0, grammar: 0, from: null };

/** Flashcards at 12 seconds, `done` of them: the new words last. */
function cards(due: number, fresh: number, done = 0, round?: number): Part {
  const total = due + fresh;
  const left = { cards: Math.max(0, due - done), newWords: total - Math.max(due, done) };
  return {
    kind: "cards",
    total,
    done,
    seconds: total * 12,
    secondsLeft: (total - done) * 12,
    holds: { ...NOTHING, cards: due, newWords: fresh },
    left: { ...NOTHING, ...left },
    ...(round && { round }),
  };
}
/** A lesson at 40 seconds an exercise: the sentences first. */
function lesson(sentences: number, grammar: number, done = 0, round?: number): Part {
  const total = sentences + grammar;
  const open = {
    sentences: Math.max(0, sentences - done),
    grammar: total - Math.max(sentences, done),
  };
  return {
    kind: "lesson",
    total,
    done,
    seconds: total * 40,
    secondsLeft: (total - done) * 40,
    holds: { ...NOTHING, sentences, grammar },
    left: { ...NOTHING, ...open },
    ...(round && { round }),
  };
}

/** The day of these parts, with what is open first as the next one. */
function view(parts: Part[], over: Partial<TodayView> = {}): TodayView {
  const day = studyDayStart(new Date(2026, 5, 18, 12).getTime());
  const sum = (of: "total" | "done") => parts.reduce((n, p) => n + p[of], 0);
  const [total, done] = [sum("total"), sum("done")];
  const at = parts.findIndex((p) => p.done < p.total);
  const open = parts[at];
  return {
    plan: {
      day,
      dayEnd: day + 86_400_000,
      stop: "A2",
      minutes: 20,
      pace: 40,
      cardPace: 12,
      steps: [],
      spread: 0,
      grammarSaved: 0,
    },
    progress: {
      total,
      done,
      left: total - done,
      finished: done === total,
      lessons: parts.length,
      lessonsLeft: parts.filter((p) => p.done < p.total).length,
      steps: [],
    },
    counting: false,
    size: 10,
    minutes: 0,
    minutesLeft: 0,
    stepNames: [],
    spentMinutes: 0,
    holds: parts.map((p) => p.holds),
    lessonSteps: [],
    parts,
    next: !open
      ? null
      : open.kind === "cards"
        ? { review: open.total - open.done }
        : { index: at + 1, of: parts.length, left: open.total - open.done, done: open.done },
    ...over,
  };
}
const saysOf = (v: TodayView) => [nextLine(v), nextHolds(v)];
/** The mock's normal day in rounds, with this many done. */
const rounds = (first = 0, second = 0): Part[] => [
  cards(20, 0, first, 1),
  lesson(4, 0, second, 1),
  cards(20, 0, 0, 2),
  lesson(3, 0, 0, 2),
  cards(9, 10, 0, 3),
  lesson(0, 6, 0, 3),
];

describe("the lines about the day", () => {
  it("before the flashcards", () => {
    const v = view([cards(49, 10), lesson(7, 6)]);
    expect(saysOf(v)).toEqual(["About 12 minutes", "49 cards that are due and 10 new words"]);
    expect([countLine(v), lessonsLine(v)]).toEqual(["72 to practice today", "About 20 minutes"]);
  });

  it("in the middle of the flashcards it says what is left of them", () => {
    const v = view([cards(49, 10, 24), lesson(7, 6)]);
    expect(saysOf(v)).toEqual(["About 7 minutes left", "25 cards that are due and 10 new words"]);
    expect([countLine(v), lessonsLine(v)]).toEqual(["24 of 72 done", "About 16 minutes left"]);
  });

  it("after the flashcards, the lesson", () => {
    const v = view([cards(49, 10, 59), lesson(7, 6)]);
    expect(saysOf(v)).toEqual(["About 9 minutes", "7 sentences and 6 grammar exercises"]);
  });

  it("a lesson that was left says where", () => {
    const v = view([cards(49, 10, 59), lesson(7, 6, 5)]);
    expect(saysOf(v)).toEqual(["About 5 minutes left", "You stopped after 5 of 13"]);
  });

  it("a finished day: its flashcards, its lessons and the minutes spent, without about", () => {
    const parts = [cards(49, 10, 59), lesson(7, 6, 13)];
    const v = view(parts, { spentMinutes: 20 });
    expect([doneLine(v), lessonsLine(v), nextLine(v), nextHolds(v)]).toEqual([
      "59 flashcards, 1 lesson, 20 minutes",
      "59 flashcards, 1 lesson, 20 minutes",
      null,
      null,
    ]);
    // The first day has no lesson.
    expect(doneLine(view([cards(0, 10, 10)], { spentMinutes: 0 }))).toBe("10 flashcards, 1 minute");
    expect(doneLine(view([cards(1, 0, 1), lesson(10, 0, 10), lesson(2, 6, 8)]))).toBe(
      "1 flashcard, 2 lessons, 1 minute",
    );
  });

  it("an empty day has no second line", () => {
    const v = view([]);
    expect([lessonsLine(v), nextLine(v), nextHolds(v)]).toEqual([null, null, null]);
  });

  it("no dot anywhere, and nothing of what waits", () => {
    for (const parts of [
      [cards(49, 10), lesson(7, 6)],
      [cards(49, 10, 59), lesson(7, 6, 13)],
      rounds(3),
    ]) {
      const v = view(parts);
      v.plan.spread = 187;
      const all = [countLine(v), lessonsLine(v), nextLine(v), nextHolds(v), ...stepLines(v)];
      expect(JSON.stringify(all)).not.toMatch(/\u00b7|187/);
    }
  });

  it("while something is counted: no number of the day, and what the part holds once it is known", () => {
    const parts = [cards(49, 10), lesson(7, 6)];
    const v = view(parts, { counting: true, holds: [parts[0]!.holds, null] });
    expect([countLine(v), lessonsLine(v), nextLine(v)]).toEqual([null, null, null]);
    expect(nextHolds(v)).toBe("49 cards that are due and 10 new words");
    expect(nextHolds({ ...v, holds: [null, null] })).toBeNull();
  });
});

describe("what Continue opens", () => {
  it("the flashcards, then the lesson, then nothing", () => {
    expect(openPart(view([cards(49, 10, 58), lesson(7, 6)]))).toBe(0);
    expect(openPart(view([cards(49, 10, 59), lesson(7, 6)]))).toBe(1);
    expect(openPart(view([cards(49, 10, 59), lesson(7, 6, 13)]))).toBe(-1);
  });
  it("the lesson that is named, when the one before it can't be asked yet", () => {
    const parts = [cards(5, 0, 5), lesson(10, 6), lesson(2, 6)];
    const v = view(parts, { next: { index: 3, of: 3, left: 8, done: 0 } });
    expect(openPart(v)).toBe(2);
  });
});

describe("the day in rounds", () => {
  it("before a round: what all of it holds, and its minutes", () => {
    // 20 flashcards of 12 seconds and 4 sentences of 40.
    expect(saysOf(view(rounds()))).toEqual(["About 7 minutes", "20 flashcards and 4 sentences"]);
  });
  it("in the middle of its flashcards: what is left of the round", () => {
    expect(saysOf(view(rounds(12)))).toEqual([
      "About 4 minutes left",
      "8 flashcards and 4 sentences",
    ]);
  });
  it("after its flashcards: its exercises", () => {
    expect(saysOf(view(rounds(20)))).toEqual(["About 3 minutes", "4 sentences"]);
    expect(nextHolds(view(rounds(20, 1)))).toBe("You stopped after 1 of 4");
  });
  it("after its exercises: the next round", () => {
    expect(nextHolds(view(rounds(20, 4)))).toBe("20 flashcards and 3 sentences");
  });
  it("a round with both kinds of exercises, and one with none", () => {
    expect(nextHolds(view([cards(20, 0, 0, 1), lesson(3, 6, 0, 1)]))).toBe(
      "20 flashcards, 3 sentences and 6 grammar exercises",
    );
    expect(nextHolds(view([cards(20, 1, 0, 1), cards(20, 0, 0, 2)]))).toBe("21 flashcards");
  });
  it("the parts of a round are one piece, and lessons without a round are each their own", () => {
    expect(piecesOf(rounds(20, 1)).map((p) => [p.done, p.total])).toEqual([
      [21, 24],
      [0, 23],
      [0, 25],
    ]);
    expect(piecesOf([cards(5, 0), lesson(10, 6), lesson(2, 6)])).toHaveLength(3);
  });
});

describe("the rows of the day's list", () => {
  const rows = (parts: Part[]) => stepLines(view(parts)).map((s) => [s.name, s.line, s.done]);

  it("a row for the flashcards and one for each lesson", () => {
    expect(rows([cards(49, 10), lesson(10, 6), lesson(2, 0)])).toEqual([
      ["Flashcards", "49 cards and 10 new words", false],
      ["Lesson", "10 sentences and 6 grammar exercises", false],
      ["Lesson", "2 sentences", false],
    ]);
    expect(rows([cards(49, 10, 59), lesson(7, 6, 5)])).toEqual([
      ["Flashcards", "All 59 done", true],
      ["Lesson", "5 of 13 done", false],
    ]);
  });

  it("a row for each round, as the beam has", () => {
    expect(rows(rounds(20, 1))).toEqual([
      ["20 flashcards and 4 sentences", "21 of 24 done", false],
      ["20 flashcards and 3 sentences", "About 6 minutes", false],
      ["19 flashcards and 6 grammar exercises", "About 8 minutes", false],
    ]);
  });

  it("over many made-up days the head is the sum of the rows, with rounds and without", () => {
    /** The items that a row names. */
    const saidIn = (row: { name: string; line: string }): number => {
      const some = /^(?:All (\d+)|\d+ of (\d+)) done$/.exec(row.line);
      if (some) return Number(some[1] ?? some[2]);
      const says = /\d/.test(row.name) ? row.name : row.line;
      return (says.match(/\d+/g) ?? []).reduce((n, x) => n + Number(x), 0);
    };
    const roundsSeen = new Set<number>();
    for (let seed = 1; seed <= 600; seed++) {
      const rng = createRng(seed);
      const some = (n: number) => Math.floor(rng() * (n + 1));
      const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => prefix + i);
      const plan: DayPlan = {
        ...view([]).plan,
        steps: [
          {
            kind: "words",
            items: [
              ...names("", some(60)).map((i) => ref.card(Number(i))),
              ...names("n", some(12)).map(ref.newWord),
              ...names("k", some(4)).map(ref.known),
            ],
          },
          { kind: "sentences", items: names("", some(25)).map((i) => ref.sentence(Number(i))) },
          ...names("t", some(3)).map((topic) => ({
            kind: "grammar" as const,
            topic,
            items: names("", 1 + some(9)).map((i) => ref.grammar(topic, Number(i))),
          })),
        ],
      };
      const size = [5, 10, 15][some(2)]!;
      const items = plan.steps.flatMap((s) => s.items);
      const not = { out: new Set(items.filter(() => rng() < 0.05)) };
      const parsed = items.filter(() => rng() < (seed % 3) / 2).map((r) => ({ r, p: parseRef(r) }));
      const facts: DoneFacts = {
        items: new Set(),
        keys: new Set(parsed.flatMap(({ p }) => (p.type === "n" || p.type === "k" ? [p.key] : []))),
        cards: new Set(parsed.flatMap(({ p }) => (p.type === "c" ? [p.cardId] : []))),
        planRefs: new Set(parsed.map(({ r }) => r)),
        marked: new Set(),
      };
      for (const mixRounds of [false, true]) {
        const parts = dayParts(plan, facts, size, not, undefined, { mixRounds });
        const v = view(parts);
        const where = `day ${seed}, rounds ${mixRounds}`;
        if (v.progress.total === 0) continue;
        const says = /(\d+)(?: done| to practice today)$/.exec(countLine(v)!)![1];
        const rows = stepLines(v);
        expect(
          rows.reduce((n, r) => n + saidIn(r), 0),
          where,
        ).toBe(Number(says));
        expect(rows.map((r) => r.done)).toEqual(piecesOf(parts).map((p) => p.done === p.total));
        if (mixRounds) roundsSeen.add(rows.length);
      }
    }
    expect([...roundsSeen]).toEqual(expect.arrayContaining([1, 2, 3, 4]));
  });
});

describe("the line about the days away", () => {
  const FIRST = "You were away for 16 days.";
  const BOTH = `${FIRST} Your words come back little by little, with only a few new ones at first.`;
  const back = (days: number, items: ItemRef[], spread = 0): TodayView => {
    const v = view([cards(4, 0)]);
    const steps: TodayView["plan"]["steps"] = [{ kind: "words", items }];
    return { ...v, plan: { ...v.plan, away: { days }, steps, spread } };
  };
  it("nothing on a day that is no day back", () => {
    expect(awayLine(view([cards(4, 0)]))).toBeNull();
  });
  it("both sentences when due words are left out of the day", () => {
    expect(awayLine(back(16, [ref.card(1), ref.newWord("huis")], 12))).toBe(BOTH);
    expect(awayLine(back(16, [ref.item("huis", "recall")], 1))).toBe(BOTH);
  });
  it("only the first when every due word is in the day", () => {
    expect(awayLine(back(16, [ref.card(1), ref.newWord("huis")]))).toBe(FIRST);
    expect(awayLine(back(16, [ref.newWord("huis"), ref.known("kat")]))).toBe(FIRST);
  });
  it("one day", () => {
    expect(awayLine(back(1, []))).toBe("You were away for 1 day.");
  });
});

describe("after the day's list", () => {
  it("says what comes back tomorrow, and nothing when that is no word", () => {
    expect(tomorrowLine({ items: 31 })).toBe("Tomorrow: 31 words come back.");
    expect(tomorrowLine({ items: 1 })).toBe("Tomorrow: 1 word comes back.");
    expect(tomorrowLine({ items: 0 })).toBeNull();
  });
});
