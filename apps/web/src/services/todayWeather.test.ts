import { type DayPlan, type ItemRef, nextStudyDayStart, ref, studyDayStart } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seen, startDayOn, textOf, topicAnswersOn } from "./todayEvents.js";
import {
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  answered,
  cards,
  closeAll,
  plansMade,
  sync,
  todaySetup,
  usedApp,
  stateSet,
  topicAnswered,
} from "./todayTestKit.js";

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeAll();
});

const setup = (o: Kit = {}) => todaySetup({ starter: [], ...o });
const NEGATION = "negation";
/** Someone who started 60 days ago and was last there `days` days before DAY0: 1 less away. */
const lastThere = (days: number): AppEvent[] => [
  ...startDayOn(DAY0 - 60 * DAY),
  ...topicAnswersOn(NEGATION, 10, DAY0 - days * DAY),
];
const planned = (day: number, items: ItemRef[], lessonSize = 10): AppEvent => {
  const dayEnd = nextStudyDayStart(day);
  const plan: DayPlan = {
    ...{ day, dayEnd, stop: "A1", minutes: 20, pace: 30, lessonSize },
    ...{ steps: [{ kind: "words", items }], spread: 0, grammarSaved: 0 },
  };
  return { type: "TodayPlanned", lang: "nl", day, dayEnd, plan };
};
const keys = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `x${from + i}`);
const items = (n: number, from = 0) => keys(n, from).map((k) => ref.item(k, "recall"));
/** The words of `items` as the learner has them, so that a lesson can ask them. */
const begun = (n: number) => keys(n).map((k) => stateSet(k, "learning"));
/** Answers to the words of `items`, a minute apart from 10:00. */
const answersTo = (n: number, from = 0, day = DAY0): AppEvent[] =>
  keys(n, from).map((k, i) => answered(k, day + 6 * HOUR + i * MIN));
/** A text finished at `at`. */
const finished = (id: string, at: number): AppEvent[] => [
  ...textOf(id, 200),
  ...seen(id, [[0, 200]], at),
];
const weather = async (kit: TodayKit) => {
  const w = await kit.services.weather();
  return w && ([w.days, w.stage, w.lit] as const);
};

describe("the weather after a day back", () => {
  it("a finished text takes a layer away", async () => {
    const { services } = await setup({
      now: DAY0 + 10 * HOUR,
      events: [...lastThere(5), ...finished("t1", DAY0 + 9 * HOUR)],
    });
    expect(await services.weather()).toMatchObject({ days: 4, stage: 0, lit: false });
  });

  it("the lighthouse needs no plan", async () => {
    const { services } = await setup({
      profile: { mode: "connected" },
      now: DAY0 + 10 * HOUR,
      events: [...lastThere(9), ...topicAnswersOn(NEGATION, 10, DAY0)],
    });
    expect(await services.weather()).toMatchObject({ days: 8, stage: 1, note: true });
  });

  it("opening the app clears nothing and makes no list, on the day or on the next one", async () => {
    const kit = await setup({ events: lastThere(17) });
    expect(await weather(kit)).toEqual([16, 3, false]);
    expect(await weather(kit)).toEqual([16, 3, false]);
    expect(await plansMade(kit.repo)).toEqual([]);
    await kit.services.today();
    expect(await weather(kit)).toEqual([16, 3, false]);
    kit.clock.set(DAY0 + DAY + 9 * HOUR);
    expect(await weather(kit)).toEqual([17, 3, false]);
  });

  it("each finished lesson of the list is a layer, practice beside it is none", async () => {
    const kit = await setup({
      now: DAY0 + 12 * HOUR,
      events: [
        ...lastThere(17),
        ...begun(30),
        planned(DAY0, items(30)),
        ...answersTo(15),
        ...topicAnswersOn(NEGATION, 10, DAY0),
      ],
    });
    expect(await weather(kit)).toEqual([16, 2, false]);
    await kit.repo.appendAll(answersTo(5, 15));
    expect(await weather(kit)).toEqual([16, 1, false]);
  });

  it("a lesson that needs no answer any more is no finished lesson", async () => {
    const gone = Array.from({ length: 10 }, (_, i) => ref.card(900 + i));
    const kit = await setup({
      now: DAY0 + 12 * HOUR,
      events: [
        ...lastThere(17),
        ...begun(10),
        planned(DAY0, [...gone, ...items(10)]),
        ...answersTo(3),
      ],
    });
    expect(await weather(kit)).toEqual([16, 3, false]);
    kit.clock.set(DAY0 + DAY + 9 * HOUR);
    expect(await weather(kit)).toEqual([16, 3, false]);
  });

  it("lessons and texts of later days go on, and the lamp is lit for one day", async () => {
    const kit = await setup({
      now: DAY0 + 12 * HOUR,
      events: [...lastThere(9), planned(DAY0, items(10)), ...answersTo(10)],
    });
    expect(await weather(kit)).toEqual([8, 1, false]);
    const next = DAY0 + DAY;
    kit.clock.set(next + 12 * HOUR);
    await kit.repo.appendAll([...finished("t1", next + HOUR), ...finished("t2", next + 2 * HOUR)]);
    expect(await weather(kit)).toEqual([8, 0, true]);
    await kit.repo.appendAll(finished("t3", next + 3 * HOUR));
    expect(await weather(kit)).toEqual([8, 0, true]);
    kit.clock.set(nextStudyDayStart(next) - 1);
    expect(await weather(kit)).toEqual([8, 0, true]);
    kit.clock.set(nextStudyDayStart(next));
    expect(await weather(kit)).toBeNull();
  });

  it("lit on an earlier day without a look at it", async () => {
    const kit = await setup({
      now: DAY0 + DAY + 9 * HOUR,
      events: [...lastThere(5), ...finished("t1", DAY0 + HOUR), ...finished("t2", DAY0 + 2 * HOUR)],
    });
    expect(await weather(kit)).toBeNull();
  });

  it("the switch for Days in a row changes nothing", async () => {
    const kit = await setup({ settings: { daysInARow: false }, events: lastThere(17) });
    expect(await weather(kit)).toEqual([16, 3, false]);
  });

  it("a new break never repairs it: what the last one had left stays", async () => {
    const kit = await setup({
      now: DAY0 + 4 * DAY + 9 * HOUR,
      events: [...lastThere(17), ...topicAnswersOn(NEGATION, 1, DAY0)],
    });
    expect(await kit.services.weather()).toEqual({ days: 3, stage: 3, lit: false, note: true });
  });
});

describe("a list of 0.5.3 (306)", () => {
  const TOPICS = [NEGATION, "imperative"];
  const grammar = (i: number) => Array.from({ length: 6 }, (_, n) => ref.grammar(TOPICS[i]!, n));
  const places = (n: number) => Array.from({ length: n }, (_, i) => ref.sentence(i));
  /** A list of these flashcards, places for sentences and grammar topics of 6. */
  const listOf = (words: ItemRef[], o: { sentences?: number; topics?: number } = {}): AppEvent => {
    const dayEnd = nextStudyDayStart(DAY0);
    const plan: DayPlan = {
      ...{ day: DAY0, dayEnd, stop: "A1", minutes: 20, pace: 30, cardPace: 9, lessonSize: 10 },
      steps: [
        { kind: "words", items: words },
        ...(o.sentences ? [{ kind: "sentences" as const, items: places(o.sentences) }] : []),
        ...TOPICS.slice(0, o.topics ?? 0).map((topic, i) => ({
          ...{ kind: "grammar" as const, topic, items: grammar(i) },
        })),
      ],
      ...{ spread: 0, grammarSaved: 0 },
    };
    return { type: "TodayPlanned", lang: "nl", day: DAY0, dayEnd, plan };
  };
  const at = DAY0 + 12 * HOUR;
  const back = (list: AppEvent, o: Kit = {}) =>
    setup({ now: at, ...o, events: [...lastThere(17), ...begun(60), list, ...(o.events ?? [])] });
  const stage = async (kit: TodayKit) => (await weather(kit))![1];
  /** A lesson with these refs is done. */
  const lesson = (refs: ItemRef[]) => topicAnswered(NEGATION, DAY0 + 11 * HOUR, refs);

  it.each([false, true])(
    "every 20 flashcards and each lesson are one repair (rounds: %s)",
    async (mixRounds) => {
      const kit = await back(listOf(items(60), { topics: 1 }), { settings: { mixRounds } });
      const shown = [];
      for (const [n, from] of [
        [19, 0],
        [1, 19],
        [20, 20],
        [20, 40],
      ] as const) {
        await kit.repo.appendAll(answersTo(n, from));
        shown.push((await weather(kit))![1]);
      }
      expect(shown).toEqual([3, 2, 1, 0]);
      await kit.repo.append(lesson(grammar(0)));
      expect(await weather(kit)).toEqual([16, 0, true]);
    },
  );

  it("a lesson before the flashcards is one repair in rounds too", async () => {
    const kit = await back(listOf(items(40), { sentences: 8, topics: 1 }), {
      settings: { mixRounds: true },
      events: [lesson(places(8))],
    });
    // Two rounds have the places and the topic apart. Without rounds they are one lesson.
    expect(await stage(kit)).toBe(3);
    await kit.repo.append(lesson(grammar(0)));
    expect(await stage(kit)).toBe(2);
  });

  it("the setting changed at the end of the day repairs nothing", async () => {
    const kit = await back(listOf(items(60)), { events: answersTo(30) });
    expect(await stage(kit)).toBe(2);
    await kit.services.saveSettings({ mixRounds: true });
    expect(await stage(kit)).toBe(2);
  });

  it("few flashcards are one repair when all are done, and those beyond the list are none", async () => {
    const kit = await back(listOf(items(12), { topics: 1 }), { events: answersTo(11) });
    expect(await stage(kit)).toBe(3);
    await kit.repo.appendAll(answersTo(1, 11));
    expect(await stage(kit)).toBe(2);
    await kit.repo.appendAll(answersTo(40, 12));
    expect(await stage(kit)).toBe(2);
  });

  it("a flashcard that nothing can ask holds the repair up no longer than the others", async () => {
    const held = cards([{ key: "held", id: 7, due: DAY0 - 5 * DAY, suspended: true }]);
    const kit = await back(listOf([...items(9), ref.newWord("held")], { topics: 1 }), {
      events: [held, ...answersTo(9)],
    });
    expect((await kit.services.today())!.next).toMatchObject({ index: 2 });
    expect(await stage(kit)).toBe(2);
  });

  it("flashcards that are gone are no answers", async () => {
    const gone = Array.from({ length: 40 }, (_, i) => ref.card(900 + i));
    const kit = await back(listOf([...gone, ...items(20)]), { events: answersTo(3) });
    expect(await stage(kit)).toBe(3);
    await kit.repo.appendAll(answersTo(17, 3));
    expect(await stage(kit)).toBe(2);
  });

  it("a finished lesson is a repair at once, also when a place of it had no word", async () => {
    const list = listOf(items(10), { sentences: 3, topics: 2 });
    const kit = await back(list, { deviceId: "a", events: answersTo(10) });
    const other = await setup({ deviceId: "b", now: at });
    expect(await stage(kit)).toBe(2);
    // The third place is left without a word.
    await kit.repo.append(lesson([...places(2), ...grammar(0)]));
    expect(await stage(kit)).toBe(1);
    await sync(kit, other);
    expect(await stage(other)).toBe(1);
    for (const k of [kit, other]) k.clock.set(DAY0 + DAY + 9 * HOUR);
    expect([await stage(kit), await stage(other)]).toEqual([1, 1]);
  });

  it("a day stopped halfway on two devices is the same on both after a sync", async () => {
    const a = await back(listOf(items(60)), { deviceId: "a" });
    const b = await setup({ deviceId: "b", now: at });
    await sync(a, b);
    await a.repo.appendAll(answersTo(20));
    await b.repo.appendAll(answersTo(25, 20));
    expect([await stage(a), await stage(b)]).toEqual([2, 2]);
    await sync(a, b);
    expect([await stage(a), await stage(b)]).toEqual([1, 1]);
    for (const k of [a, b]) k.clock.set(DAY0 + DAY + 9 * HOUR);
    expect([await stage(a), await stage(b)]).toEqual([1, 1]);
  });
});

/** Away 16 days, back on DAY0 with one answer, and away 3 days again. */
const AGAIN = DAY0 + 4 * DAY;
const twice = (): AppEvent[] => [...lastThere(17), ...topicAnswersOn(NEGATION, 1, DAY0)];
/** `n` texts finished an hour apart, from `from` + 1 hour. */
const texts = (n: number, from: number, first = 0) =>
  Array.from({ length: n }, (_, i) => first + i).flatMap((i) =>
    finished(`t${i}`, from + (i + 1) * HOUR),
  );
/** What another device did inside the second break, so that there is only the first one. */
const inSecondBreak = () =>
  todaySetup({
    starter: [],
    deviceId: "b",
    events: topicAnswersOn(NEGATION, 1, DAY0 + 2 * DAY),
  });

describe("a second break", () => {
  it("starts from its own stage when the earlier one was cleared", async () => {
    const kit = await setup({
      now: AGAIN + 9 * HOUR,
      events: [...lastThere(17), ...texts(4, DAY0)],
    });
    expect(await weather(kit)).toEqual([3, 1, false]);
  });

  it("takes a layer away from both breaks with each text after it", async () => {
    const kit = await setup({ now: AGAIN + 12 * HOUR, events: twice() });
    const shown = [];
    for (let i = 0; i < 4; i++) {
      await kit.repo.appendAll(texts(1, AGAIN + i * HOUR, i));
      shown.push(await weather(kit));
    }
    expect(shown).toEqual([
      [3, 2, false],
      [3, 1, false],
      [3, 0, false],
      [3, 0, true],
    ]);
  });

  it.each([
    ["a weathered lighthouse gets no worse", 2, [1, false]],
    ["a lit lamp stays lit", 4, [0, true]],
  ] as const)("after a sync that moves the day back %s", async (_, n, [stage, lit]) => {
    const a = await setup({
      deviceId: "a",
      now: AGAIN + 9 * HOUR,
      events: [...twice(), ...texts(n, AGAIN)],
    });
    const b = await inSecondBreak();
    expect(await weather(a)).toEqual([3, stage, lit]);
    await sync(a, b);
    expect(await weather(a)).toEqual([16, stage, lit]);
  });
});

describe("a text", () => {
  const opened = (at: number) => seen("t1", [[0, 200]], at);
  const reset: AppEvent = { type: "ReadingReset", textId: "t1" };

  it("finished before the day back clears nothing when it is opened again", async () => {
    const kit = await setup({
      events: [...lastThere(9), ...finished("t1", DAY0 - 9 * DAY), ...opened(DAY0 + HOUR)],
    });
    expect(await weather(kit)).toEqual([8, 2, false]);
    // Nor when it was marked as not read in between.
    await kit.repo.append(reset);
    await kit.repo.appendAll(opened(DAY0 + 2 * HOUR));
    expect(await weather(kit)).toEqual([8, 2, false]);
  });

  it("counts once, and stays counted after Mark as not read and when it is deleted", async () => {
    const kit = await setup({ events: [...lastThere(9), ...finished("t1", DAY0 + HOUR)] });
    await kit.repo.append(reset);
    expect(await weather(kit)).toEqual([8, 1, false]);
    await kit.repo.appendAll(opened(DAY0 + 2 * HOUR));
    expect(await weather(kit)).toEqual([8, 1, false]);
    await kit.repo.append({ type: "TextDeleted", textId: "t1" });
    expect(await weather(kit)).toEqual([8, 1, false]);
  });

  const copy = (textId: string, at: number): AppEvent[] => [
    {
      ...{ type: "TextImported", textId, title: "De kat van iedereen", lang: "nl" },
      source: { kind: "paste", ref: "story:de-kat-van-iedereen" },
      content: "woord ".repeat(100),
    },
    ...seen(textId, [[0, 600]], at),
  ];
  it("two copies of a built-in story are one text", async () => {
    const both = [...copy("a", DAY0 + HOUR), ...copy("b", DAY0 + 2 * HOUR)];
    expect(await weather(await setup({ events: [...lastThere(9), ...both] }))).toEqual([
      ...[8, 1, false],
    ]);
    const before = [...copy("a", DAY0 - 9 * DAY), ...copy("b", DAY0 + 2 * HOUR)];
    expect(await weather(await setup({ events: [...lastThere(9), ...before] }))).toEqual([
      ...[8, 2, false],
    ]);
  });
});

describe("never worse than it was shown", () => {
  it("after a larger or a smaller lesson size", async () => {
    const kit = await setup({
      now: DAY0 + 12 * HOUR,
      events: [...lastThere(17), planned(DAY0, items(40)), ...answersTo(10)],
    });
    await kit.services.saveSettings({ lessonSize: 20 });
    expect(await weather(kit)).toEqual([16, 2, false]);
    await kit.services.saveSettings({ lessonSize: 5 });
    expect(await weather(kit)).toEqual([16, 1, false]);
    await kit.services.saveSettings({ lessonSize: 10 });
    expect(await weather(kit)).toEqual([16, 1, false]);
  });

  it("a smaller lesson size takes no more layers for the lessons of a day before", async () => {
    const kit = await setup({
      now: DAY0 + DAY + 9 * HOUR,
      events: [...lastThere(17), planned(DAY0, items(20), 20), ...answersTo(20)],
      settings: { lessonSize: 5 },
    });
    expect(await weather(kit)).toEqual([16, 2, false]);
  });

  it("a list that Today shows as finished stays so on the next day", async () => {
    // The card was put on hold: nothing asks for it any more.
    const kit = await setup({
      now: DAY0 + 12 * HOUR,
      events: [
        ...lastThere(17),
        cards([{ key: "held", id: 7, due: DAY0 - 5 * DAY, suspended: true }]),
        planned(DAY0, [...items(9), ref.card(7)]),
        ...answersTo(9),
      ],
    });
    expect((await kit.services.today())!.progress.finished).toBe(true);
    expect(await weather(kit)).toEqual([16, 2, false]);
    kit.clock.set(DAY0 + DAY + 9 * HOUR);
    expect(await weather(kit)).toEqual([16, 2, false]);
    // And the next one takes a layer of its own.
    await kit.repo.appendAll(finished("t1", DAY0 + DAY + HOUR));
    expect(await weather(kit)).toEqual([16, 1, false]);
  });

  it("answers without a list count on when the list comes the same day", async () => {
    const kit = await setup({
      profile: { mode: "connected" },
      now: DAY0 + 12 * HOUR,
      events: [...lastThere(9), ...topicAnswersOn(NEGATION, 10, DAY0)],
    });
    expect(await weather(kit)).toEqual([8, 1, false]);
    await kit.repo.append(planned(DAY0, items(10)));
    await kit.repo.appendAll(answersTo(1));
    expect(await weather(kit)).toEqual([8, 1, false]);
  });

  it("after a sync, and the other device shows the same", async () => {
    const a = await setup({
      deviceId: "a",
      events: [...lastThere(17), ...finished("t1", DAY0 + HOUR)],
    });
    // Read there on the last day before the break, and never synced.
    const b = await setup({
      deviceId: "b",
      events: finished("t1", DAY0 - 17 * DAY + 6 * HOUR),
    });
    expect(await weather(a)).toEqual([16, 2, false]);
    await sync(a, b);
    expect(await weather(a)).toEqual([16, 2, false]);
    expect(await weather(b)).toEqual([16, 2, false]);
  });

  it("two lists of one day", async () => {
    const at = (n: number) => DAY0 + n * HOUR;
    const base = lastThere(17);
    const a = await setup({ deviceId: "a", now: at(10), events: base });
    const b = await setup({ deviceId: "b", now: at(9) });
    await sync(a, b);
    await b.repo.append(planned(DAY0, items(10, 50)));
    await b.repo.append(answered("x50", at(9)));
    await a.repo.append(planned(DAY0, items(10)));
    await a.repo.appendAll(answersTo(10));
    expect(await weather(a)).toEqual([16, 2, false]);
    await sync(a, b);
    expect(await weather(a)).toEqual([16, 2, false]);
    expect(await weather(b)).toEqual([16, 2, false]);
  });

  it("activity of another device makes the break shorter", async () => {
    const a = await setup({ deviceId: "a", events: lastThere(17) });
    const b = await setup({ deviceId: "b", events: topicAnswersOn(NEGATION, 1, DAY0 - 5 * DAY) });
    expect(await weather(a)).toEqual([16, 3, false]);
    await sync(a, b);
    // That device's break of 11 days was not cleared, so what it has left stays.
    expect(await weather(a)).toEqual([4, 2, false]);
    expect(await weather(b)).toEqual([4, 2, false]);
  });

  it("writes each layer down once", async () => {
    const kit = await setup({ events: [...lastThere(9), ...finished("t1", DAY0 + HOUR)] });
    await Promise.all([kit.services.weather(), kit.services.weather()]);
    await kit.services.weather();
    const written = (await kit.repo.events()).filter(
      ({ event: e }) => e.type === "SettingChanged" && e.key.startsWith("weather"),
    );
    expect(written).toHaveLength(1);
  });
});

describe("the first days", () => {
  it("none for someone who starts today, and none for a learner without any activity", async () => {
    expect(await weather(await setup())).toBeNull();
    const today = [...startDayOn(DAY0), ...topicAnswersOn(NEGATION, 10, DAY0)];
    expect(await weather(await setup({ events: today }))).toBeNull();
    expect(await weather(await setup({ events: startDayOn(DAY0 - 9 * DAY) }))).toBeNull();
  });

  const history = [300, 200, 100, 40].flatMap((n) => topicAnswersOn(NEGATION, 12, DAY0 - n * DAY));

  it("none for the breaks from before the update", async () => {
    const events = [...startDayOn(DAY0), ...history, ...usedApp()];
    expect(await weather(await setup({ events }))).toBeNull();
    // The start day is not written yet at the first look.
    expect(await weather(await setup({ events: [...history, ...usedApp()] }))).toBeNull();
  });

  it("someone who was away before the update comes back on the start day", async () => {
    const events = [...startDayOn(DAY0), ...history];
    const { services } = await setup({ events });
    expect(await services.weather()).toEqual({ days: 39, stage: 3, lit: false, note: true });
  });

  it("the breaks from before the update leave the note for the first one after it", async () => {
    const events = [...startDayOn(DAY0 - 9 * DAY), ...history, ...usedApp(DAY0 - 9 * DAY + HOUR)];
    const kit = await setup({ events });
    // 40 days ago to 9 days ago was away too, and that day back was the start day. Its note was
    // not seen.
    expect(await kit.services.weather()).toMatchObject({ days: 8, note: true });
    const there = [...events, ...usedApp(DAY0 - 10 * DAY)].concat(
      [13, 16, 19, 22, 25, 28, 31, 34, 37].flatMap((n) => usedApp(DAY0 - n * DAY)),
    );
    expect(await (await setup({ events: there })).services.weather()).toMatchObject({
      ...{ days: 8, note: true },
    });
  });
});

describe("the note", () => {
  it("comes once per learner", async () => {
    const a = await setup({ events: lastThere(9), deviceId: "a" });
    const b = await setup({ deviceId: "b" });
    expect((await a.services.weather())!.note).toBe(true);
    await a.services.weatherNoteSeen();
    await a.services.weatherNoteSeen();
    await sync(a, b);
    expect((await b.services.weather())!.note).toBe(false);
    const written = (await b.repo.events()).filter(
      ({ event: e }) => e.type === "SettingChanged" && e.key === "weatherNote:nl",
    );
    expect(written).toHaveLength(1);
  });

  it("comes at a later break when it was not seen, and once seen never again", async () => {
    const kit = await setup({ now: AGAIN + 9 * HOUR, events: twice() });
    expect((await kit.services.weather())!.note).toBe(true);
    await kit.services.weatherNoteSeen();
    expect((await kit.services.weather())!.note).toBe(false);
  });

  it("waits for a look at the first weather when the day back had none", async () => {
    const kit = await setup({
      now: DAY0 + DAY + 9 * HOUR,
      events: [...lastThere(9), ...topicAnswersOn(NEGATION, 1, DAY0)],
    });
    expect((await kit.services.weather())!.note).toBe(true);
  });
});

describe("the days", () => {
  it.each([
    ["the day of 25 hours", [2026, 9, 25]],
    ["the day of 23 hours", [2026, 2, 29]],
  ] as const)("%s is one day, until 4:00", async (_, [year, month, date]) => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    const at = (d: number, h: number, m = 0) => new Date(year, month, date + d, h, m).getTime();
    const day = (d: number) => studyDayStart(at(d, 12));
    // The day of the change is the last one away, and the day back starts at its own 4:00.
    const kit = await setup({
      now: at(1, 5),
      events: [...startDayOn(day(-30)), ...topicAnswersOn(NEGATION, 10, day(-3))],
    });
    expect(await weather(kit)).toEqual([3, 1, false]);
    kit.clock.set(at(1, 3, 59));
    expect(await weather(kit)).toBeNull();
    await kit.repo.appendAll([...finished("t1", at(1, 6)), ...finished("t2", at(2, 3, 59))]);
    kit.clock.set(at(2, 3, 59));
    expect(await weather(kit)).toEqual([3, 0, true]);
    kit.clock.set(at(2, 4));
    expect(await weather(kit)).toBeNull();
  });

  it("a flight changes nothing", async () => {
    vi.stubEnv("TZ", "America/New_York");
    const at = (d: number, h: number) => new Date(2026, 5, 18 + d, h).getTime();
    const there = studyDayStart(at(0, 12));
    const kit = await setup({
      now: at(0, 20),
      events: [
        ...startDayOn(there - 60 * DAY),
        ...topicAnswersOn(NEGATION, 10, there - 9 * DAY),
        planned(there, items(20)),
        ...answersTo(10, 0, there),
      ],
    });
    expect(await weather(kit)).toEqual([8, 1, false]);
    vi.stubEnv("TZ", "Europe/Amsterdam");
    kit.clock.set(at(1, 12));
    expect(await weather(kit)).toEqual([8, 1, false]);
  });
});

it("reads little when there was no break, and as much for a long way back as for a short one", async () => {
  let reads = 0;
  const count = async (events: AppEvent[]) => {
    const kit = await setup({
      events,
      driver: (d) => ({ ...d, exec: (sql, p) => (reads++, d.exec(sql, p)) }),
    });
    reads = 0;
    await kit.services.weather();
    return reads;
  };
  const daily = (n: number) =>
    Array.from({ length: n }, (_, i) => DAY0 - i * DAY).flatMap((day, i) => [
      planned(day, items(20, i * 20)),
      ...answersTo(5, i * 20, day),
    ]);
  const start = startDayOn(DAY0 - 60 * DAY);
  expect(await count([...start, ...daily(50)])).toBeLessThanOrEqual(4);
  const back = (n: number) => [...lastThere(50), ...daily(n)];
  expect(await count(back(30))).toBe(await count(back(3)));
});
