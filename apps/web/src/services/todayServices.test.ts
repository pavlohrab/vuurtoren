import { LESSON_SIZE, studyDayStart } from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  D1,
  D2,
  D3,
  D4,
  D5,
  FRI1,
  FRI2,
  MON1,
  MON2,
  SAT1,
  SAT2,
  SUN1,
  SUN2,
  THU1,
  THU2,
  TUE1,
  TUE2,
  WED1,
  WED2,
  importedText,
  readPages,
  startDayOn,
  tapped,
  textOf,
  topicAnswersOn,
} from "./todayEvents.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  cards,
  closeAll,
  dueCards,
  reviewed,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

describe("the contract of Today's data", () => {
  it("every service answers before its task is done", async () => {
    const { services } = await todaySetup();
    const slips = await services.slips("today");
    expect(slips.more!.keys).toHaveLength(10);
    expect(slips).toEqual({
      met: null,
      mistakes: null,
      more: { ...slips.more, usedToday: false },
      // Only Practice asks for it.
      known: null,
      // No topic was counted yet, so none has sentences to practice.
      topics: [],
    });
    expect(await services.todayFirst()).toBe("lesson");
    expect(await services.weather()).toBeNull();
  });

  it("lists are empty, booleans false and the rest null", async () => {
    const { services: s } = await todaySetup();
    expect([await s.textsRead(), await s.finishedTexts(), await s.todayShelf()]).toEqual([
      [],
      [],
      [],
    ]);
    const slip = (await s.slips("today")).more!;
    const lesson = await s.startMoreWords();
    expect(new Set(lesson.flatMap((e) => (e.kind === "pairs" ? [] : [e.key])))).toEqual(
      new Set(slip.keys),
    );
    expect([await s.commonWordsAgain(), await s.firstWeek()]).toEqual([false, false]);
    expect([await s.weekPostcard(DAY0), await s.savedWaiting(), await s.lastPart()]).toEqual([
      null,
      null,
      null,
    ]);
    // Tomorrow's count answers since its task: nothing comes back.
    expect(await s.tomorrowDue()).toEqual({ items: 0 });
    // The goal answers since its task: nothing counted yet.
    expect(await s.wordsGoal()).toMatchObject({ stop: "A1", have: 0 });
    expect(await s.storyEnd("t1")).toEqual({ knows90: false, levelLine: false });
    expect(await s.todayCounts()).toEqual({ counts: false, answers: 0, size: LESSON_SIZE });
    expect(await s.todayHistory()).toEqual({
      current: 0,
      best: 0,
      marks: {},
      display: { kind: "month", days: 0, month: 5 },
    });
  });

  it("the day's lesson hears the options", async () => {
    const seen: unknown[] = [];
    const day = { day: DAY0, dayEnd: DAY0 + DAY };
    const kit = await todaySetup({
      starter: [],
      events: [
        ...startDayOn(DAY0 - 40 * DAY),
        ...usedApp(),
        // A word that can have a sentence.
        cards([{ key: "huis", id: 1, due: DAY0 + 9 * DAY, lastReview: DAY0 - 20 * DAY }]),
        ...[9, 5].map((ago) => reviewed(1, DAY0 - ago * DAY)),
        {
          ...{ type: "TodayPlanned", lang: "nl", ...day },
          plan: {
            ...{ ...day, stop: "A1", minutes: 20, pace: 30, cardPace: 9, lessonSize: 10 },
            steps: [{ kind: "sentences", items: ["s:0"] }],
            ...{ spread: 0, grammarSaved: 0 },
          },
        },
      ],
      deps: {
        practice: {
          lessonFromRefs: async () => [],
          sentenceLesson: async (_, o) => (seen.push(o), []),
          freshCount: async () => 0,
        },
      },
    });
    await kit.services.startToday({ noVoice: true, off: ["listening"] });
    expect(seen[0]).toMatchObject({ noVoice: true, off: ["listening"] });
  });

  it("Today says what each lesson holds, and nothing is spent before the first answer", async () => {
    const { services } = await todaySetup({ events: [...usedApp(), dueCards(12)] });
    const v = (await services.today())!;
    expect([v.spentMinutes, v.holds.length]).toEqual([0, v.progress.lessons]);
  });

  it("Today says its parts, and a list of 0.5.2 has its words as flashcards", async () => {
    const { services } = await todaySetup({ events: [...usedApp(), dueCards(12)] });
    const v = (await services.today())!;
    const [words] = v.progress.steps;
    expect(v.parts[0]).toMatchObject({ kind: "cards", total: words!.total, done: 0 });
    expect(v.parts.reduce((n, p) => n + p.total, 0)).toBe(v.progress.total);
  });
});

describe("the days and events of the tests", () => {
  it("names five study days and two weeks from Monday 7 December 2026", () => {
    expect([D1, D2, D3, D4, D5]).toEqual([0, 1, 2, 3, 4].map((n) => DAY0 + n * DAY));
    const weeks = [
      ...[MON1, TUE1, WED1, THU1, FRI1, SAT1, SUN1],
      ...[MON2, TUE2, WED2, THU2, FRI2, SAT2, SUN2],
    ];
    expect(weeks).toEqual(
      weeks.map((_, i) => studyDayStart(new Date(2026, 11, 7 + i, 12).getTime())),
    );
  });

  it("a start day, answers in a topic and texts reach the database", async () => {
    const { repo } = await todaySetup({
      events: [
        ...startDayOn(D1),
        ...topicAnswersOn("negation", 3, D1),
        ...textOf("t1", 400),
        ...importedText("mine", 250),
      ],
    });
    expect(await repo.startDay("nl")).toBe(D1);
    expect((await repo.answersBetween("nl", D1, D2)).map((a) => a.topic)).toEqual([
      "negation",
      "negation",
      "negation",
    ]);
    expect((await repo.getText("t1"))!.content).toHaveLength(400);
    expect((await repo.getText("mine"))!.content).toHaveLength(250);
  });

  it("a day of reading is a whole text seen on that day", async () => {
    const { repo } = await todaySetup({ events: readPages([D1, D2]) });
    const days = (await repo.events()).flatMap((e) =>
      e.event.type === "TextRangeSeen" ? [studyDayStart(e.event.at)] : [],
    );
    expect(days).toEqual([D1, D2]);
  });

  it("a tap keeps its time", async () => {
    const { repo } = await todaySetup({
      events: [...textOf("t1", 400), ...tapped("t1", ["gracht", "markt"], AT_9 - HOUR)],
    });
    expect(await repo.lookedUpKeys("nl", "t1")).toEqual(["gracht", "markt"]);
    const at = (await repo.events()).flatMap((e) =>
      e.event.type === "WordLookedUp" ? [Number(e.hlc.split("-")[0])] : [],
    );
    expect(at).toEqual([AT_9 - HOUR, AT_9 - HOUR]);
  });
});
