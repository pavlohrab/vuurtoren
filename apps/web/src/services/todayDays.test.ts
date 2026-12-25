import {
  type DayPlan,
  type ItemRef,
  type LanguageProfile,
  type StopLevel,
  isDone,
  nextStudyDayStart,
  ref,
  studyDayStart,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { missedCheck } from "./liveToday.js";
import { seenSince } from "./todayDays.js";
import { doneAtEnd } from "./todayDone.js";
import {
  D1,
  D2,
  D3,
  D4,
  D5,
  importedText,
  jumpedAndFinished,
  readPages,
  readWords,
  runOf,
  seen,
  startDayOn,
  textOf,
  topicAnswersOn,
} from "./todayEvents.js";
import {
  DAY,
  HOUR,
  MIN,
  type Kit,
  type TodayKit,
  answerRef,
  answered,
  cards,
  closeAll,
  dueCards,
  itemsOf,
  joinWords,
  plansMade,
  saved,
  sync,
  todaySetup as setup,
  usedApp,
} from "./todayTestKit.js";

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeAll();
});

const NEGATION = "negation";
/** A plan of `day` with these items. */
const planned = (day: number, items: ItemRef[], lessonSize?: number): AppEvent => {
  const dayEnd = nextStudyDayStart(day);
  const plan: DayPlan = {
    day,
    dayEnd,
    stop: "A1",
    minutes: 20,
    pace: 30,
    steps: [{ kind: "words", items }],
    spread: 0,
    grammarSaved: 0,
    ...(lessonSize ? { lessonSize } : {}),
  };
  return { type: "TodayPlanned", lang: "nl", day, dayEnd, plan };
};
const connected: Partial<LanguageProfile> = { mode: "connected" };

describe("texts read", () => {
  it("a text is finished when 90% of its characters were seen", async () => {
    const { services } = await setup({
      events: [
        ...textOf("t1", 1000),
        ...seen("t1", [[0, 800]], D1 + HOUR),
        ...seen("t1", [[800, 900]], D1 + 2 * HOUR),
      ],
    });
    expect((await services.finishedTexts()).find((f) => f.textId === "t1")?.at).toBe(D1 + 2 * HOUR);
  });

  it("a jump to the end finishes nothing", async () => {
    const { services } = await setup({
      events: [
        ...textOf("t1", 1000),
        ...seen("t1", [[0, 200]], D1 + HOUR),
        ...jumpedAndFinished("t1", D1 + 2 * HOUR),
      ],
    });
    expect(await services.finishedTexts()).toEqual([]);
    expect((await services.textsRead())[0]!.share).toBeCloseTo(0.2);
  });

  it("ranges from two devices merge, and the text counts once", async () => {
    const a = await setup({
      deviceId: "a",
      events: [...textOf("t1", 1000), ...seen("t1", [[0, 500]], D1 + HOUR)],
    });
    const b = await setup({
      deviceId: "b",
      events: [...textOf("t1", 1000), ...seen("t1", [[400, 950]], D1 + 2 * HOUR)],
    });
    await sync(a, b);
    for (const { services } of [a, b])
      expect(await services.finishedTexts()).toEqual([
        expect.objectContaining({ textId: "t1", at: D1 + 2 * HOUR }),
      ]);
  });

  it("a text finished again counts only on its first day", async () => {
    const { services } = await setup({
      now: D3 + 9 * HOUR,
      events: [
        ...textOf("t1", 200),
        ...seen("t1", [[0, 200]], D1 + HOUR),
        ...seen("t1", [[0, 200]], D3 + HOUR),
      ],
    });
    expect((await services.finishedTexts()).map((f) => f.at)).toEqual([D1 + HOUR]);
    expect((await services.todayHistory()).marks[D3]).not.toBe("counted");
  });

  it("the level the learner sees, else the level of the built-in story", async () => {
    const levels: [string, string | null, StopLevel | null][] = [
      ["a", "A2", "A2"],
      ["b", null, null],
      ["c", "b1", "B1"],
      ["d", "C1", "B2"],
      ["e", "hard", null],
    ];
    const { services, repo } = await setup({
      events: levels.flatMap(([id, level]): AppEvent[] => [
        ...textOf(id, 600),
        ...seen(id, [[0, 60]], D1),
        ...(level ? [{ type: "TextMetaUpdated" as const, textId: id, patch: { level } }] : []),
      ]),
    });
    await repo.appendAll([
      {
        type: "TextImported",
        textId: "story",
        title: "De kat van iedereen",
        lang: "nl",
        source: { kind: "paste", ref: "story:de-kat-van-iedereen" },
        content: "woord ".repeat(10),
      },
      ...seen("story", [[0, 60]], D2),
    ]);
    expect((await services.textsRead()).map((t) => [t.textId, t.level])).toEqual([
      ...levels.map(([id, , level]) => [id, level]),
      ["story", "A1"],
    ]);
    expect(await services.finishedTexts()).toEqual([
      { textId: "story", level: "A1", words: 10, at: D2 },
    ]);
  });

  it("the ranges seen since a time, of every device", async () => {
    const { repo } = await setup({
      events: [...textOf("t1", 100), ...seen("t1", [[0, 10]], D1), ...seen("t1", [[5, 20]], D2)],
    });
    expect(await seenSince(repo, D2)).toEqual([{ textId: "t1", start: 5, end: 20, at: D2 }]);
    expect(await seenSince(repo)).toHaveLength(2);
  });
});

describe("a text that is deleted or marked as not read", () => {
  const gone: AppEvent = { type: "TextDeleted", textId: "t1" };
  const reset: AppEvent = { type: "ReadingReset", textId: "t1" };
  /** A run of three days, the second one by a finished text. */
  const run = () =>
    setup({
      now: D3 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        ...topicAnswersOn(NEGATION, 10, D1),
        ...textOf("t1", 900),
        ...seen("t1", [[0, 900]], D2 + HOUR),
        ...topicAnswersOn(NEGATION, 10, D3),
      ],
    });

  it("deleting it takes no day and no words", async () => {
    const { services, repo } = await run();
    const [history, texts] = [await services.todayHistory(), await services.textsRead()];
    expect([history.current, texts[0]!.words]).toEqual([3, 150]);
    await repo.append(gone);
    expect(await services.todayHistory()).toEqual(history);
    expect(await services.textsRead()).toEqual(texts);
    expect(await services.finishedTexts()).toHaveLength(1);
  });

  it("Mark as not read takes the words, and the day stays", async () => {
    const { services, repo } = await run();
    const history = await services.todayHistory();
    await repo.append(reset);
    expect(await services.todayHistory()).toEqual(history);
    expect(await services.textsRead()).toEqual([]);
  });

  it("read again after Mark as not read it counts for the goal, and for no second day", async () => {
    const { services, repo, clock } = await run();
    await repo.append(reset);
    await repo.appendAll(seen("t1", [[0, 900]], D4 + HOUR));
    clock.set(D4 + 9 * HOUR);
    expect((await services.todayCounts()).counts).toBe(false);
    clock.set(D5 + 9 * HOUR);
    const { marks } = await services.todayHistory();
    expect([marks[D2], marks[D4]]).toEqual(["counted", "free"]);
    expect((await services.textsRead())[0]!.share).toBe(1);
  });

  it("two copies of a built-in story count once for the goal, also when one goes", async () => {
    const copy = (textId: string, to: number): AppEvent[] => [
      {
        type: "TextImported",
        textId,
        title: "De kat van iedereen",
        lang: "nl",
        source: { kind: "paste", ref: "story:de-kat-van-iedereen" },
        content: "woord ".repeat(100),
      },
      ...seen(textId, [[0, to]], textId === "a" ? D2 : D1),
    ];
    const { services, repo } = await setup({ events: [...copy("a", 600), ...copy("b", 570)] });
    const read = [{ textId: "a", level: "A1", words: 100, share: 1, finishedAt: D1 }];
    expect(await services.textsRead()).toEqual(read);
    await repo.append({ type: "TextDeleted", textId: "a" });
    expect(await services.textsRead()).toEqual(read);
  });
});

describe("what counts as a day", () => {
  it.each([
    [9, "missed"],
    [10, "counted"],
  ])("%i answers in a topic by choice", async (n, mark) => {
    const { services } = await setup({
      now: D2 + 9 * HOUR,
      events: [...startDayOn(D1), ...topicAnswersOn(NEGATION, n, D1)],
    });
    expect((await services.todayHistory()).marks[D1]).toBe(mark);
  });

  it("a larger lesson size takes no day with a plan away, a smaller one can add days", async () => {
    const list = Array.from({ length: 20 }, (_, i) => ref.item(`x${i}`, "recall"));
    const { services } = await setup({
      now: D4 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        planned(D1, list, 10),
        ...topicAnswersOn(NEGATION, 10, D1),
        planned(D2, list, 15),
        ...topicAnswersOn(NEGATION, 10, D2),
        // No plan: only the size of now is known, until the day was seen as counted.
        ...topicAnswersOn(NEGATION, 10, D3),
      ],
      settings: { lessonSize: 15 },
    });
    const marks = async () => {
      const h = (await services.todayHistory()).marks;
      return [D1, D2, D3].map((d) => h[d] === "counted");
    };
    expect(await marks()).toEqual([true, false, false]);
    await services.saveSettings({ lessonSize: 10 });
    expect(await marks()).toEqual([true, true, true]);
    await services.saveSettings({ lessonSize: 15 });
    expect(await marks()).toEqual([true, true, true]);
  });

  it("a larger lesson size does not take today away either", async () => {
    const kit = await setup({ events: [...usedApp(), dueCards(12)] });
    for (const r of itemsOf((await kit.services.today())!.plan).slice(0, 10))
      await answerRef(kit, r);
    await kit.services.saveSettings({ lessonSize: 15 });
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 10, size: 10 });
  });

  it("500 words in three unfinished texts count the day", async () => {
    const { services } = await setup({
      now: D2 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        ...["a", "b", "c"].flatMap((id) => readWords(id, 170, 1000, D1 + HOUR)),
      ],
    });
    expect((await services.todayHistory()).marks[D1]).toBe("counted");
  });

  it("the same words read again do not count again", async () => {
    const { services } = await setup({
      now: D3 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        ...readWords("a", 600, 2000, D1 + HOUR),
        // 600 words on screen, 100 of them for the first time.
        ...seen("a", [[600, 4200]], D2 + HOUR),
      ],
    });
    const { marks } = await services.todayHistory();
    expect([marks[D1], marks[D2]]).toEqual(["counted", "free"]);
  });

  it("a day with an empty list and nothing done does not count", async () => {
    const { services, clock } = await setup({
      now: D1 + 9 * HOUR,
      starter: [],
      events: startDayOn(D1),
    });
    expect((await services.today())!.progress.total).toBe(0);
    clock.set(D2 + 9 * HOUR);
    expect((await services.todayHistory()).marks[D1]).not.toBe("counted");
  });

  it("words in Anki: a finished text still counts the day", async () => {
    const { services } = await setup({
      profile: connected,
      now: D2 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        ...importedText("mine", 400),
        ...seen("mine", [[0, 400]], D1 + 10 * HOUR),
      ],
    });
    expect((await services.todayHistory()).marks[D1]).toBe("counted");
  });

  it("today says whether it counts, and how much it needs", async () => {
    const kit = await setup({ events: [...usedApp(), dueCards(10)] });
    expect(await kit.services.todayCounts()).toEqual({ counts: false, answers: 0, size: 10 });
    // Asking makes no plan.
    expect(await plansMade(kit.repo)).toEqual([]);
    for (const r of itemsOf((await kit.services.today())!.plan).slice(0, 10))
      await answerRef(kit, r);
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 10, size: 10 });
  });

  it("the end of a text makes today count", async () => {
    const kit = await setup({ events: [...usedApp(), ...textOf("t1", 600)] });
    expect((await kit.services.todayCounts()).counts).toBe(false);
    await kit.repo.appendAll(seen("t1", [[0, 600]], kit.clock.now()));
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 0, size: 10 });
  });
});

describe("a list smaller than a lesson", () => {
  const small = async (over: Kit = {}) => {
    const kit = await setup({
      starter: [],
      ...over,
      events: [...startDayOn(D1), ...usedApp(), dueCards(3), ...(over.events ?? [])],
    });
    const items = itemsOf((await kit.services.today())!.plan);
    expect(items).toHaveLength(3);
    return { kit, items };
  };

  it("counts when it is done", async () => {
    const { kit, items } = await small();
    const counts = [];
    for (const r of items) {
      counts.push(await kit.services.todayCounts());
      await answerRef(kit, r);
    }
    expect(counts.map((c) => c.counts)).toEqual([false, false, false]);
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 3, size: 3 });
    kit.clock.set(D2 + 9 * HOUR);
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
  });

  it("counts on after its cards were answered again later", async () => {
    // The last card was answered on another device the evening before; the plan did not know.
    const { kit, items } = await small();
    const other = await setup({ deviceId: "b", starter: [], events: [] });
    await sync(kit, other);
    other.clock.set(D1 - 2 * HOUR);
    await other.services.answerReview(Number(items[2]!.slice(2)), 3, 2000);
    await sync(kit, other);
    for (const r of items.slice(0, 2)) await answerRef(kit, r);
    expect((await kit.services.today())!.progress).toMatchObject({ total: 3, left: 0 });
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 2, size: 3 });
    kit.clock.set(D1 + 40 * DAY);
    await kit.services.answerReview(Number(items[2]!.slice(2)), 3, 2000);
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
    await kit.repo.rebuild();
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
  });

  it.each([
    ["a card answered later", ref.card(1), "free"],
    ["a new word answered later", ref.newWord("w1"), "free"],
    ["a new word marked known later", ref.newWord("w2"), "free"],
    ["an exercise answered later", ref.item("vis", "recall"), "free"],
    ["an exercise done that day", ref.item("boom", "recall"), "counted"],
    ["an exercise done the evening before and later", ref.item("gracht", "recall"), "counted"],
  ])("a day that is over, its list %s", async (_, item, mark) => {
    const kit = await setup({
      now: D3 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        cards([{ key: "kat", id: 1, due: D1 - DAY }]),
        planned(D1, [item]),
        ...topicAnswersOn(NEGATION, 2, D1),
        answered("boom", D1 + HOUR),
        // A run is going, so a day that does not count is the free one.
        answered("gracht", D1 - 2 * HOUR, { due: D3 }),
        answered("gracht", D3 + HOUR),
        answered("w1", D2 + HOUR),
        answered("vis", D2 + HOUR),
      ],
    });
    await kit.services.answerReview(1, 3, 2000);
    await kit.repo.append({ type: "WordStateSet", lang: "nl", key: "w2", state: "known" });
    expect((await kit.services.todayHistory()).marks[D1]).toBe(mark);
  });

  it("words, new words and grammar of a list are done by their answers", async () => {
    const g = ref.grammar(NEGATION, 0);
    const events = (day: number, n: number): AppEvent[] => [
      planned(day, [ref.item(`x${n}`, "recall"), ref.newWord(`n${n}`), g]),
      answered(`x${n}`, day + 5 * HOUR),
      answered(`n${n}`, day + 5 * HOUR, { skill: "recognition" }),
    ];
    const kit = await setup({
      now: D3 + 9 * HOUR,
      events: [...startDayOn(D1), ...events(D1, 1), ...events(D2, 2)],
    });
    // The grammar exercise is done on the second day only; its ref is the same on both.
    await kit.repo.append({
      ...topicAnswersOn(NEGATION, 1, D2)[0]!,
      planRefs: [g],
    } as AppEvent);
    const { marks } = await kit.services.todayHistory();
    expect([marks[D1], marks[D2]]).toEqual(["missed", "counted"]);
  });
});

/** The list of D1 as the log has it, without what was written down of it. */
const doneOnD1 = async ({ repo }: TodayKit): Promise<boolean> => {
  const [plan] = await repo.todayPlans("nl", D1, [D1]);
  const [facts] = await doneAtEnd(repo, "nl", [plan!]);
  return itemsOf(plan!).every((r) => isDone(r, facts!));
};

describe("a small list with words marked I know it, on a day that is over", () => {
  // markKnown schedules the card by the device's clock.
  afterEach(() => void vi.useRealTimers());
  /** One list on D1: an exercise that was answered, a new word and the check of a mark. */
  const list = async (over: Kit = {}) => {
    vi.useFakeTimers({ toFake: ["Date"], now: D1 + 5 * HOUR });
    const kit = await setup({
      now: D1 + 5 * HOUR,
      starter: [],
      ...over,
      events: [
        ...startDayOn(D1),
        ...topicAnswersOn(NEGATION, 1, D1 - DAY),
        cards([
          { key: "boom", id: 1 },
          { key: "vis", id: 2 },
        ]),
        planned(D1, [ref.item("huis", "recall"), ref.newWord("boom"), ref.known("vis")]),
        answered("huis", D1 + HOUR),
      ],
    });
    /** Goes on to `at`, on the clock of the database and the one of the device. */
    const to = (at: number) => {
      kit.clock.set(at);
      vi.setSystemTime(at);
    };
    const mark = async (key: string) =>
      (await kit.services.markKnown(await kit.services.inspectWord(key))).undo!;
    to(D1 - 2 * HOUR);
    await mark("vis");
    to(D1 + 5 * HOUR);
    /** Done and counted on D1 as Today says it, then the mark of D1 on the next day. */
    const today = async () => ({
      left: (await kit.services.today())!.progress.left,
      counts: (await kit.services.todayCounts()).counts,
    });
    const nextDay = async () => {
      if (kit.clock.now() < D2) to(D2 + 5 * HOUR);
      const mark = (await kit.services.todayHistory()).marks[D1];
      await kit.repo.rebuild();
      expect((await kit.services.todayHistory()).marks[D1]).toBe(mark);
      expect(await doneOnD1(kit)).toBe(mark === "counted");
      return mark === "counted";
    };
    return { kit, to, mark, today, nextDay };
  };
  const check = (key: string, at: number, correct: boolean) =>
    answered(key, at, { correct, skill: "recognition" });

  it("a mark does the new word, and its Undo opens it", async () => {
    const { kit, mark, today, nextDay } = await list();
    await kit.repo.append(check("vis", D1 + 5 * HOUR, true));
    expect(await today()).toEqual({ left: 1, counts: false });
    const undo = await mark("boom");
    expect(await today()).toEqual({ left: 0, counts: true });
    await kit.services.undoKnown!(undo);
    // The item is open again; the day was shown as counted and stays (S30).
    expect(await today()).toEqual({ left: 1, counts: true });
    await mark("boom");
    expect(await nextDay()).toBe(true);
  });

  it("a mark undone before a look at the day leaves it open", async () => {
    const { kit, mark, today, nextDay } = await list();
    await kit.repo.append(check("vis", D1 + 5 * HOUR, true));
    await kit.services.undoKnown!(await mark("boom"));
    expect(await today()).toEqual({ left: 1, counts: false });
    expect(await nextDay()).toBe(false);
  });

  it("a mark of the next day does nothing for the day before", async () => {
    const { kit, to, mark, nextDay } = await list();
    await kit.repo.append(check("vis", D1 + 5 * HOUR, true));
    to(D2 + 5 * HOUR);
    await mark("boom");
    expect(await nextDay()).toBe(false);
  });

  it("a check not asked leaves the day open", async () => {
    const { mark, today, nextDay } = await list();
    await mark("boom");
    expect(await today()).toEqual({ left: 1, counts: false });
    expect(await nextDay()).toBe(false);
  });

  it("a check of a mark taken away that day is done", async () => {
    const { kit, mark, today, nextDay } = await list();
    await mark("boom");
    await kit.repo.append({ type: "WordStateCleared", lang: "nl", key: "vis" });
    expect(await today()).toEqual({ left: 0, counts: true });
    expect(await nextDay()).toBe(true);
  });

  it.each([
    ["the new word", true],
    ["the check left open", false],
  ])("a check missed the next day changes nothing: %s", async (of, counted) => {
    const { kit, to, mark, nextDay } = await list();
    await mark("boom");
    if (counted) await kit.repo.append(check("vis", D1 + 5 * HOUR, true));
    expect(await nextDay()).toBe(counted);
    to(D2 + 6 * HOUR);
    const key = of === "the new word" ? "boom" : "vis";
    await kit.repo.appendAll([
      check(key, D2 + 6 * HOUR, false),
      ...(await missedCheck(kit.repo, "nl", key, kit.clock.now())),
    ]);
    expect((await kit.repo.word("nl", key))!.state).toBe("learning");
    expect(await nextDay()).toBe(counted);
  });

  it("a mark holds for its day after an Undo or a new mark of a later day", async () => {
    const { kit, to, mark, nextDay } = await list();
    await kit.repo.append(check("vis", D1 + 5 * HOUR, true));
    const undo = await mark("boom");
    to(D2 + 6 * HOUR);
    await kit.services.undoKnown!(undo);
    expect(await nextDay()).toBe(true);
    await mark("boom");
    expect(await nextDay()).toBe(true);
  });

  it("a word set to Learning that day and practiced later leaves the day counted", async () => {
    const { kit, mark, nextDay } = await list();
    await mark("boom");
    await kit.repo.append({ type: "WordStateSet", lang: "nl", key: "vis", state: "learning" });
    expect(await nextDay()).toBe(true);
    await kit.repo.append(check("vis", D2 + 5 * HOUR, true));
    expect(await nextDay()).toBe(true);
  });

  it("a word merged into another one later keeps its mark for the day", async () => {
    const { kit, to, mark, nextDay } = await list();
    await kit.repo.append(check("vis", D1 + 5 * HOUR, true));
    await mark("boom");
    await kit.repo.append(cards([{ key: "bomen", id: 3 }]));
    expect(await nextDay()).toBe(true);
    to(D2 + 6 * HOUR);
    await joinWords(kit.repo, "boom", "bomen");
    expect(await nextDay()).toBe(true);
  });
});

const doneEvents = async ({ repo }: TodayKit) =>
  (await repo.events()).flatMap(({ event: e }) =>
    e.type === "SettingChanged" && e.key.startsWith("done:") ? [[e.key, e.value]] : [],
  );
/** What the app writes in the background is written. */
const written = async (kit: TodayKit, n: number) => {
  await vi.waitFor(async () => expect(await doneEvents(kit)).toHaveLength(n));
  await new Promise((r) => setTimeout(r, 20));
  return doneEvents(kit);
};

describe("a day that was shown as counted", () => {
  describe("with a word marked I know it", () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: D1 + 5 * HOUR }));
    afterEach(() => void vi.useRealTimers());

    const learning: AppEvent = {
      type: "WordStateSet",
      lang: "nl",
      key: "boom",
      state: "learning",
    };
    it.each([
      ["a card marked again later", ref.card(1), D1 - DAY, [], "mark"],
      ["a card whose mark is undone later", ref.card(1), D1 - DAY, [], "undo"],
      [
        "a new word set to Learning and marked again later",
        ref.newWord("boom"),
        0,
        [learning],
        "mark",
      ],
    ] as const)("stays: %s", async (_, item, due, after, later) => {
      const kit = await setup({
        now: D1 + 5 * HOUR,
        starter: [],
        events: [
          ...startDayOn(D1),
          cards([{ key: "boom", id: 1, ...(due ? { due } : {}) }]),
          planned(D1, [ref.item("huis", "recall"), item]),
          answered("huis", D1 + HOUR),
        ],
      });
      const mark = async () =>
        (await kit.services.markKnown(await kit.services.inspectWord("boom"))).undo!;
      const undo = await mark();
      await kit.repo.appendAll([...after]);
      expect((await kit.services.today())!.progress.left).toBe(0);
      expect(await written(kit, 1)).toEqual([[`done:nl:${D1}`, true]]);
      expect(await doneOnD1(kit)).toBe(true);

      kit.clock.set(D2 + 5 * HOUR);
      vi.setSystemTime(D2 + 5 * HOUR);
      if (later === "mark") await mark();
      else await kit.services.undoKnown!(undo);
      // The card's schedule of D1 is gone, so without what was written the day would go too.
      expect(await doneOnD1(kit)).toBe(false);
      const other = await setup({ deviceId: "b", starter: [], now: D2 + 5 * HOUR });
      await sync(kit, other);
      for (const { services, repo } of [kit, other]) {
        expect((await services.todayHistory()).marks[D1]).toBe("counted");
        await repo.rebuild();
        expect((await services.todayHistory()).marks[D1]).toBe("counted");
      }
    });
  });

  const twelve = Array.from({ length: 12 }, (_, i) => studyDayStart(D1 + i * DAY + 6 * HOUR));
  const last = twelve.at(-1)!;
  const anki = () =>
    setup({ profile: connected, starter: [], now: last + 9 * HOUR, events: runOf(12, D1) });

  it("stays with words in Anki and a larger lesson size, today too", async () => {
    const kit = await anki();
    const history = await kit.services.todayHistory();
    expect([history.current, history.best]).toEqual([12, 12]);
    await kit.services.saveSettings({ lessonSize: 15 });
    // Also at once, before it is written.
    expect(await kit.services.todayHistory()).toEqual(history);
    expect(await kit.services.todayCounts()).toMatchObject({ counts: true, answers: 10 });
    expect((await written(kit, 12)).sort()).toEqual(twelve.map((day) => [`done:nl:${day}`, true]));
    await kit.repo.rebuild();
    expect(await kit.services.todayHistory()).toEqual(history);
  });

  it("is written once, with many looks and with looks at the same moment", async () => {
    const kit = await anki();
    for (let i = 0; i < 3; i++)
      await Promise.all([
        kit.services.todayCounts(),
        kit.services.todayHistory(),
        kit.services.todayCounts(),
        kit.services.todayHistory(),
      ]);
    expect(await written(kit, 12)).toHaveLength(12);
  });

  it("stays when the lesson size goes down and up again", async () => {
    const list = Array.from({ length: 20 }, (_, i) => ref.item(`x${i}`, "recall"));
    const { services } = await setup({
      now: D5 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        ...[D1, D2, D3, D4, D5].flatMap((day, i) => [
          planned(day, list, 10),
          ...topicAnswersOn(NEGATION, i % 2 ? 7 : 10, day),
        ]),
      ],
    });
    const runs = [];
    for (const lessonSize of [10, 5, 10] as const) {
      await services.saveSettings({ lessonSize });
      runs.push((await services.todayHistory()).current);
    }
    expect(runs).toEqual([1, 5, 5]);
  });

  it("is there on a device whose older app emptied the deleted text", async () => {
    const a = await setup({
      deviceId: "a",
      now: D2 + 9 * HOUR,
      events: [
        ...startDayOn(D1),
        ...textOf("t1", 1800),
        ...seen("t1", [[0, 1800]], D1 + 6 * HOUR),
        { type: "TextDeleted", textId: "t1" },
      ],
    });
    const history = await a.services.todayHistory();
    expect(history.marks[D1]).toBe("counted");
    await written(a, 1);
    // What compact of 0.4.9 leaves of the text: no content, and no number of words.
    const b = await setup({ deviceId: "b", now: D2 + 9 * HOUR });
    await b.repo.importEvents(
      (await a.repo.exportEvents(undefined, 9999, "a")).map((e) =>
        e.event.type === "TextImported" ? { ...e, event: { ...e.event, content: "" } } : e,
      ),
    );
    expect((await b.services.textsRead()).map((t) => t.words)).toEqual([0]);
    expect(await b.services.todayHistory()).toEqual(history);
  });

  it("stays when an answer of it is undone", async () => {
    const kit = await setup({ starter: [], events: [...startDayOn(D1), dueCards(12)] });
    for (const r of itemsOf((await kit.services.today())!.plan).slice(0, 10))
      await answerRef(kit, r);
    expect((await kit.services.todayCounts()).counts).toBe(true);
    const review = (await kit.repo.events()).findLast((e) => e.event.type === "CardReviewed")!;
    await kit.services.undoReview((review.event as { cardId: number }).cardId, review.id);
    expect(await kit.services.todayCounts()).toMatchObject({ counts: true, answers: 9 });
    expect(await written(kit, 1)).toEqual([[`done:nl:${D1}`, true]]);
  });

  it("is written only when it counts, and only from the start day on", async () => {
    const kit = await setup({
      now: D4 + 9 * HOUR,
      starter: [],
      events: [
        ...topicAnswersOn(NEGATION, 10, D1),
        ...startDayOn(D2),
        ...topicAnswersOn(NEGATION, 9, D2),
        ...topicAnswersOn(NEGATION, 10, D3),
      ],
    });
    await kit.services.today();
    await kit.today.reviewPlan();
    await kit.services.todayCounts();
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
    expect(await written(kit, 1)).toEqual([[`done:nl:${D3}`, true]]);
  });

  it("is written with the day of its plan, and not again in another time zone", async () => {
    const at = (date: number, hour: number) => new Date(2026, 5, date, hour).getTime();
    vi.stubEnv("TZ", "America/New_York");
    const there = studyDayStart(at(18, 12));
    const kit = await setup({
      now: at(18, 20),
      starter: [],
      events: [
        ...startDayOn(there),
        planned(there, [ref.item("x", "recall")]),
        ...topicAnswersOn(NEGATION, 10, there),
      ],
    });
    vi.stubEnv("TZ", "Europe/Amsterdam");
    kit.clock.set(at(19, 12));
    for (let i = 0; i < 2; i++)
      expect((await kit.services.todayHistory()).marks[at(18, 4)]).toBe("counted");
    expect(await written(kit, 1)).toEqual([[`done:nl:${there}`, true]]);
  });
});

describe("a finished list of any size", () => {
  const known = (key: string): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state: "known",
  });
  const ignored = (key: string): AppEvent => ({ ...known(key), state: "ignored" }) as AppEvent;
  const cleared = (key: string): AppEvent => ({ type: "WordStateCleared", lang: "nl", key });
  /** The days before it are over, so a day that does not count is missed, not free. */
  const withCards = async (n: number, over: Kit = {}) => {
    const kit = await setup({
      starter: [],
      ...over,
      events: [...startDayOn(D1), dueCards(n), ...(over.events ?? [])],
    });
    const items = itemsOf((await kit.services.today())!.plan);
    return { kit, items };
  };
  const view = async (kit: TodayKit) => {
    const { progress } = (await kit.services.today())!;
    return [progress.total, progress.left];
  };

  it("counts with nine answers and a word marked known, and is written once", async () => {
    const { kit, items } = await withCards(9, { events: [saved(["fiets"])] });
    expect(items).toHaveLength(10);
    for (const r of items.filter((x) => x.startsWith("c:"))) await answerRef(kit, r);
    await kit.repo.append(known("fiets"));
    expect(await view(kit)).toEqual([10, 0]);
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 9, size: 10 });
    for (let i = 0; i < 3; i++) {
      await view(kit);
      await kit.services.todayCounts();
      await kit.today.reviewPlan();
    }
    expect(await doneEvents(kit)).toEqual([[`done:nl:${D1}`, true]]);
    kit.clock.set(D2 + 9 * HOUR);
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
  });

  it("is written by Today and by Review alone", async () => {
    for (const look of [
      (kit: TodayKit) => kit.services.today(),
      (kit: TodayKit) => kit.today.reviewPlan(),
      (kit: TodayKit) => kit.services.todayCounts(),
    ]) {
      const { kit, items } = await withCards(2);
      for (const r of items) await answerRef(kit, r);
      await look(kit);
      await vi.waitFor(async () => expect(await doneEvents(kit)).toHaveLength(1));
    }
  });

  it("counts with an item that this device had no exercise for", async () => {
    const { kit, items } = await withCards(3, {
      events: [answered("vis", D1 - 3 * DAY, { due: D1 - DAY })],
      deps: { practice: { lessonFromRefs: async () => [], freshCount: async () => 0 } },
    });
    expect(items).toHaveLength(4);
    for (const r of items.filter((x) => x.startsWith("c:"))) await answerRef(kit, r);
    expect(await kit.services.startToday()).toBeNull();
    expect(await view(kit)).toEqual([3, 0]);
    expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 3, size: 3 });
    // Another device could ask it, and gives the same days.
    const other = await setup({ deviceId: "b", starter: [], now: D2 + 9 * HOUR });
    await sync(kit, other);
    kit.clock.set(D2 + 9 * HOUR);
    for (const { services } of [kit, other])
      expect((await services.todayHistory()).marks[D1]).toBe("counted");
  });

  it("does not count when nothing was answered", async () => {
    const { kit } = await withCards(1);
    await kit.repo.append(ignored("card0"));
    expect(await view(kit)).toEqual([1, 0]);
    expect((await kit.services.todayCounts()).counts).toBe(false);
    expect(await doneEvents(kit)).toEqual([]);
    // One answer elsewhere in the app is enough.
    await kit.repo.appendAll(topicAnswersOn(NEGATION, 1, D1));
    expect((await kit.services.todayCounts()).counts).toBe(true);
  });

  it("stays counted when it grows again, that day and later", async () => {
    const { kit, items } = await withCards(3);
    for (const r of items.slice(0, 2)) await answerRef(kit, r);
    await kit.repo.append(ignored("card2"));
    expect((await kit.services.todayCounts()).counts).toBe(true);
    await kit.repo.append(cleared("card2"));
    expect(await view(kit)).toEqual([3, 1]);
    expect((await kit.services.todayCounts()).counts).toBe(true);
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
    await kit.repo.append(ignored("card2"));
    await view(kit);
    kit.clock.set(D1 + 8 * DAY);
    await kit.repo.append(cleared("card2"));
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
    expect(await doneEvents(kit)).toHaveLength(1);
    await kit.repo.rebuild();
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
  });

  it("two devices that finish it together count one day", async () => {
    const { kit: a, items } = await withCards(4);
    const b = await setup({ deviceId: "b", starter: [], events: [] });
    await sync(a, b);
    for (const kit of [a, b]) {
      for (const r of items) await answerRef(kit, r);
      expect((await kit.services.todayCounts()).counts).toBe(true);
    }
    await sync(a, b);
    await sync(a, b);
    for (const kit of [a, b]) {
      expect(await kit.services.todayCounts()).toMatchObject({ counts: true, answers: 8 });
      expect(await kit.repo.doneDays("nl")).toEqual([D1]);
      expect(await doneEvents(kit)).toHaveLength(2);
    }
  });

  it("a list finished on 0.4.9, that no look saw, is found later and kept", async () => {
    const { kit, items } = await withCards(3);
    for (const r of items) await kit.services.answerReview(Number(r.slice(2)), 3, 2000);
    expect(await doneEvents(kit)).toEqual([]);
    kit.clock.set(D2 + 9 * HOUR);
    expect((await kit.services.todayHistory()).marks[D1]).toBe("counted");
    await vi.waitFor(async () => expect(await doneEvents(kit)).toHaveLength(1));
  });

  const onHold: AppEvent = {
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "reverse",
    changes: [{ cardId: 102, suspended: true }],
  };
  it.each([
    ["ignored on a later day", ignored("card2"), D2, "missed"],
    ["put on hold on a later day", onHold, D2, "missed"],
    ["ignored on the day itself, and no look since", ignored("card2"), D1, "counted"],
  ])("the last word of a list, %s", async (_, event, on, mark) => {
    const { kit, items } = await withCards(3);
    for (const r of items.slice(0, 2)) await answerRef(kit, r);
    kit.clock.set(on + 10 * HOUR);
    await kit.repo.append(event);
    kit.clock.set(D2 + 11 * HOUR);
    expect((await kit.services.todayHistory()).marks[D1]).toBe(mark);
  });
});

describe("the history", () => {
  it("before the start day comes from activity", async () => {
    const { services } = await setup({
      events: [...readPages([D1, D2, D3]), ...startDayOn(D4), ...topicAnswersOn(NEGATION, 10, D4)],
      now: D4 + 10 * HOUR,
    });
    const h = await services.todayHistory();
    expect([h.marks[D1], h.marks[D2], h.marks[D3], h.current]).toEqual([
      "counted",
      "counted",
      "counted",
      4,
    ]);
  });

  it("one answer, one review or one page counts a day before the start day, Talk does not", async () => {
    const kit = await setup({
      now: D5 + 9 * HOUR,
      events: [
        dueCards(1),
        ...topicAnswersOn(NEGATION, 1, D1),
        {
          type: "ConversationStarted",
          conversationId: "c",
          lang: "nl",
          topic: "",
          targetWords: [],
        },
        ...textOf("t1", 600),
      ],
    });
    kit.clock.set(D2 + 9 * HOUR);
    await kit.services.answerReview(100, 3, 2000);
    kit.clock.set(D3 + 9 * HOUR);
    await kit.repo.append({
      type: "ReadingProgress",
      textId: "t1",
      segment: 0,
      clozeAccuracy: null,
      lookupsPer100: 0,
    });
    kit.clock.set(D4 + 9 * HOUR);
    await kit.repo.append({
      type: "MessageAdded",
      conversationId: "c",
      messageId: "m",
      role: "user",
      text: "Hoi",
    });
    kit.clock.set(D5 + 9 * HOUR);
    await kit.repo.appendAll(startDayOn(D5));
    const { marks } = await kit.services.todayHistory();
    expect([D1, D2, D3, D4].map((d) => marks[d])).toEqual([
      "counted",
      "counted",
      "counted",
      "free",
    ]);
    // The day is known to the tables, so the rule is what leaves it out.
    expect((await kit.repo.studyDays("nl", 0)).map((d) => d.day)).toContain(D4);
  });

  it("the switch off gives the month, on again the run", async () => {
    const { services } = await setup({ now: D1 + 11 * DAY + 9 * HOUR, events: runOf(12, D1) });
    await services.saveSettings({ daysInARow: false });
    const off = await services.todayHistory();
    expect([off.display.kind, off.current, Object.values(off.marks).includes("free")]).toEqual([
      "month",
      undefined,
      false,
    ]);
    expect(off).not.toHaveProperty("best");
    await services.saveSettings({ daysInARow: true });
    expect((await services.todayHistory()).current).toBe(12);
  });

  it("a free day reads as missed with the switch off", async () => {
    const { services } = await setup({
      now: D3 + 9 * HOUR,
      events: [...runOf(1, D1), ...topicAnswersOn(NEGATION, 10, D3)],
    });
    expect((await services.todayHistory()).marks[D2]).toBe("free");
    await services.saveSettings({ daysInARow: false });
    expect((await services.todayHistory()).marks).toEqual({
      [D1]: "counted",
      [D2]: "missed",
      [D3]: "counted",
    });
  });

  it("a run longer than the days asked for", async () => {
    const { services } = await setup({ now: D1 + 49 * DAY + 9 * HOUR, events: runOf(50, D1) });
    const h = await services.todayHistory();
    expect([h.current, h.best, h.display]).toEqual([50, 50, { kind: "run", days: 50 }]);
    expect(Object.keys(h.marks)).toHaveLength(42);
    expect(Math.min(...Object.keys(h.marks).map(Number))).toBe(D1 + 8 * DAY);
    expect(Object.keys((await services.todayHistory(7)).marks)).toHaveLength(7);
  });

  it("days from another time zone are the same dates here", async () => {
    const at = (date: number, hour: number) => new Date(2026, 5, date, hour).getTime();
    vi.stubEnv("TZ", "America/New_York");
    const there = [18, 19].map((d) => studyDayStart(at(d, 12)));
    const kit = await setup({
      now: at(19, 12),
      starter: [],
      events: [
        ...startDayOn(there[0]!),
        ...there.flatMap((day, i) => [
          planned(day, [ref.item(`x${i}`, "recall")]),
          answered(`x${i}`, day + 5 * HOUR),
        ]),
      ],
    });
    vi.stubEnv("TZ", "Europe/Amsterdam");
    const h = await kit.services.todayHistory();
    expect(h.marks).toEqual({ [at(18, 4)]: "counted", [at(19, 4)]: "counted" });
    expect(h.current).toBe(2);
  });

  it("takes as many reads for many days and texts as for a few", async () => {
    let reads = 0;
    const count = async (n: number) => {
      const days = Array.from({ length: n }, (_, i) => D1 + i * DAY);
      const kit = await setup({
        now: days.at(-1)! + 9 * HOUR,
        driver: (d) => ({ ...d, exec: (sql, p) => (reads++, d.exec(sql, p)) }),
        events: [
          ...startDayOn(D1),
          ...days.flatMap((day, i) => [
            cards([{ key: `c${i}`, id: 100 + i, due: day }]),
            planned(day, [ref.item(`x${i}`, "recall")]),
            planned(day, [ref.item(`x${i}`, "recall"), ref.card(100 + i)]),
            answered(`x${i}`, day + 5 * HOUR + MIN),
            ...readWords(`t${i}`, 10, 100, day + 6 * HOUR),
          ]),
        ],
      });
      reads = 0;
      await kit.services.todayHistory();
      return reads;
    };
    const few = await count(2);
    expect(await count(30)).toBe(few);
    expect(few).toBeLessThan(30);
  });
});
