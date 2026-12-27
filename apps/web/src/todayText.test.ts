import {
  type DayPlan,
  type DoneFacts,
  type ItemRef,
  type NotInLessons,
  buildDayPlan,
  createRng,
  isDone,
  lessonHolds,
  lessonSlots,
  parseRef,
  planProgress,
  ref,
  stepOfLesson,
  studyDayStart,
} from "@app/core";
import { describe, expect, it } from "vitest";
import type { TodayView } from "./services/types.js";
import {
  awayLine,
  cardsLeft,
  countLine,
  doneLine,
  lessonsLine,
  nextLine,
  stepLines,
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
    lessonSteps: [],
    parts: [],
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

/** The view of a plan after these refs were answered, put together as today() does it. */
function viewOfPlan(
  plan: DayPlan,
  answered: readonly ItemRef[] = [],
  size = 10,
  not: NotInLessons = {},
): TodayView {
  const parsed = answered.map(parseRef);
  const facts: DoneFacts = {
    items: new Set(parsed.flatMap((p) => (p.type === "x" ? [`${p.key}\u0000${p.skill}`] : []))),
    keys: new Set(parsed.flatMap((p) => (p.type === "n" || p.type === "k" ? [p.key] : []))),
    cards: new Set(parsed.flatMap((p) => (p.type === "c" ? [p.cardId] : []))),
    planRefs: new Set(answered),
    marked: new Set(),
  };
  const progress = planProgress(plan, facts, size, not);
  const slots = lessonSlots(plan, size, not);
  const open = slots.map((s) => s.refs.filter((r) => !isDone(r, facts)).length);
  const at = open.findIndex((n) => n > 0);
  return {
    ...view({ total: progress.total, done: progress.done, lessons: progress.lessons }),
    plan,
    progress,
    size,
    stepNames: plan.steps.map((s) => s.topic ?? "Your words"),
    holds: slots.map((s) => lessonHolds(s.refs)),
    lessonSteps: slots.map((s) => stepOfLesson(plan, s)),
    next:
      at < 0
        ? progress.left > 0
          ? { review: progress.left }
          : null
        : {
            index: at + 1,
            of: slots.length,
            left: open[at]!,
            done: slots[at]!.refs.length - open[at]!,
          },
  };
}

/** The exercises that a row of the list names, without its lessons. */
const saidIn = (line: string): number => {
  const some = /^(\d+) of (\d+)/.exec(line);
  if (some) return Number(some[2]);
  const numbers = line.replace(/,? ?\d+ lessons?$/, "").match(/\d+/g) ?? [];
  return numbers.reduce((n, x) => n + Number(x), 0);
};

describe("the rows of the day's list", () => {
  const base = view({ total: 26, done: 0, lessons: 3 }).plan;
  const grammar = (topic: string, n: number) => ({
    kind: "grammar" as const,
    topic,
    items: Array.from({ length: n }, (_, i) => ref.grammar(topic, i)),
  });
  const words = base.steps[0]!;
  const linesOf = (v: TodayView) => stepLines(v).map((s) => [s.name, s.line, s.done]);

  it("two topics: each row has the number of its own lesson, also when one is done", () => {
    const plan = { ...base, steps: [words, grammar("objects", 5), grammar("inversion", 6)] };
    expect(countLine(viewOfPlan(plan))).toBe("37 to practice today");
    expect(linesOf(viewOfPlan(plan))).toEqual([
      ["Your words", "26 cards, 3 lessons", false],
      ["objects", "Grammar, 5 exercises, 1 lesson", false],
      ["inversion", "Grammar, 6 exercises, 1 lesson", false],
    ]);
    const after = viewOfPlan(plan, [...words.items.slice(0, 10), ...plan.steps[1]!.items]);
    expect(linesOf(after)).toEqual([
      ["Your words", "10 of 26 done, 2 lessons", false],
      ["objects", "5 of 5 exercises done", true],
      ["inversion", "Grammar, 6 exercises, 1 lesson", false],
    ]);
  });

  it("three topics, the middle one done", () => {
    const plan = { ...base, steps: [grammar("a", 5), grammar("b", 8), grammar("c", 7)] };
    expect(linesOf(viewOfPlan(plan, plan.steps[1]!.items))).toEqual([
      ["a", "Grammar, 5 exercises, 1 lesson", false],
      ["b", "8 of 8 exercises done", true],
      ["c", "Grammar, 7 exercises, 1 lesson", false],
    ]);
  });

  it("cards that wait on Review are in their row, and a topic with nothing to ask has none", () => {
    const plan = { ...base, steps: [words, grammar("a", 5)] };
    const review = new Set(words.items.slice(0, 4));
    const v = viewOfPlan(plan, [], 10, { review, out: new Set(plan.steps[1]!.items) });
    expect([countLine(v), linesOf(v)]).toEqual([
      "26 to practice today",
      [["Your words", "26 cards, 3 lessons", false]],
    ]);
    const only = viewOfPlan({ ...base, steps: [words] }, [], 10, { review: new Set(words.items) });
    expect(linesOf(only)).toEqual([["Your words", "26 cards", false]]);
  });

  it("over many made-up days the head is the sum of the rows, and each row is its lessons", () => {
    const topicsSeen = new Set<number>();
    for (let seed = 1; seed <= 600; seed++) {
      const rng = createRng(seed);
      const some = (n: number) => Math.floor(rng() * (n + 1));
      const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => prefix + i);
      const due = (refs: ItemRef[]) => refs.map((r, i) => ({ ref: r, key: r, due: i }));
      const plan = buildDayPlan({
        ...base,
        first: seed % 20 === 0,
        minutes: ([5, 10, 20, 30] as const)[some(3)]!,
        lessonSize: 10,
        cardKeys: new Set(),
        cards: due(Array.from({ length: some(30) }, (_, i) => ref.card(i))),
        items: due(names("x", some(20)).map((k) => ref.item(k, "recall"))),
        knownChecks: names("k", some(6)),
        savedLevel: names("m", seed % 4),
        saved: names("s", some(12)),
        level: names("w", some(40)),
        cardPace: 9,
        able: { due: new Set(), spare: 0 },
        looked: [],
        tapped: [],
        grammar: {
          topics: names("t", some(4)).map((topic) => ({ topic, fresh: some(20) })),
          allMastered: seed % 9 === 0,
          saved: some(4) + (seed % 3 ? 0 : 10),
        },
        away: seed % 7 ? null : { days: 6 },
      });
      topicsSeen.add(plan.steps.filter((s) => s.kind === "grammar").length);
      const size = [5, 10, 15][some(2)]!;
      // Grammar past the length of its lesson, and cards that wait on Review.
      const out = new Set(plan.steps.flatMap((s) => (s.topic ? s.items.slice(5 + some(3)) : [])));
      const cards = plan.steps.flatMap((s) => s.items).filter((r) => r.startsWith("c:"));
      const not = { out, review: new Set(cards.filter(() => rng() < 0.1)) };
      const did: ItemRef[] = [];
      const slots = lessonSlots(plan, size, not);
      for (let lesson = 0; lesson <= slots.length; lesson++) {
        const v = viewOfPlan(plan, did, size, not);
        const where = `day ${seed}, lesson ${lesson + 1}`;
        const rows = stepLines(v);
        const head = Number(/(\d+)(?: done| to practice today)$/.exec(countLine(v)!)![1]);
        expect(
          rows.reduce((n, r) => n + saidIn(r.line), 0),
          where,
        ).toBe(head);
        for (const row of rows) {
          const step = plan.steps.findIndex((s) => (s.topic ?? "Your words") === row.name);
          const mine = slots.filter((s) => plan.steps[step]!.items.includes(s.refs[0]!));
          const waits = plan.steps[step]!.items.filter((r) => not.review.has(r)).length;
          const asked = mine.reduce((n, s) => n + s.refs.length, 0) + waits;
          expect(saidIn(row.line), `${where}, ${row.name}: ${row.line}`).toBe(asked);
          const left = mine.filter((s) => s.refs.some((r) => !did.includes(r))).length;
          const lessons = Number(/(\d+) lessons?$/.exec(row.line)?.[1] ?? 0);
          expect(lessons, `${where}, ${row.name}: ${row.line}`).toBe(left);
        }
        did.push(...(slots[lesson]?.refs ?? []));
      }
    }
    expect([...topicsSeen].sort()).toEqual(expect.arrayContaining([0, 1, 2]));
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
    expect(tomorrowLine({ items: 31 })).toBe("Tomorrow: 31 words come back.");
    expect(tomorrowLine({ items: 1 })).toBe("Tomorrow: 1 word comes back.");
    expect(tomorrowLine({ items: 0 })).toBeNull();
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
