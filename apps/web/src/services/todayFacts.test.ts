import { type DayPlan, nextStudyDayStart, ref } from "@app/core";
import { type AppEvent, contentHash } from "@app/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPages, startDayOn, textOf, seen, topicAnswersOn } from "./todayEvents.js";
import { rememberPart } from "./todayFacts.js";
import {
  DAY,
  DAY0,
  HOUR,
  answerRef,
  answered,
  cards,
  closeAll,
  dueCards,
  itemsOf,
  saved,
  starterList,
  sync,
  todaySetup as setup,
  topicAnswered,
  usedApp,
} from "./todayTestKit.js";

const NOW = DAY0 + 9 * HOUR;
const KEY = "vuurtoren.lastPart";

beforeEach(() => localStorage.clear());
afterEach(async () => {
  vi.restoreAllMocks();
  await closeAll();
});

const plannedOn = (day: number, steps: DayPlan["steps"], lessonSize = 10): AppEvent => {
  const dayEnd = nextStudyDayStart(day);
  const plan: DayPlan = {
    ...{ day, dayEnd, stop: "A1", minutes: 20, pace: 30, cardPace: 9, lessonSize },
    ...{ steps, spread: 0, grammarSaved: 0 },
  };
  return { type: "TodayPlanned", lang: "nl", day, dayEnd, plan };
};
/** `n` answers to words, a minute apart from 9:00 of `day`. */
const answersOn = (n: number, day: number): AppEvent[] =>
  Array.from({ length: n }, (_, i) => answered(`a${i}`, day + 5 * HOUR + i * 60_000));
/** The first 100 starter words, for days with new words. */
const starter = starterList(1, 100);

describe("reading first or the lesson first", () => {
  const reader = [
    ...startDayOn(DAY0 - 40 * DAY),
    ...readPages([2, 5, 9].map((n) => DAY0 - n * DAY)),
  ];
  const firstWith = async (events: AppEvent[], o: Parameters<typeof setup>[0] = {}) =>
    (await setup({ now: NOW, starter, events, ...o })).services.todayFirst();

  it("reading after 14 days of it, until a finished lesson", async () => {
    const kit = await setup({ now: NOW, starter, events: reader });
    expect(await kit.services.todayFirst()).toBe("reading");
    const items = (await kit.services.today())!.plan.steps[0]!.items;
    // Ten answers are a day: a new word takes two (180, 307).
    for (const r of items.slice(0, 4)) await answerRef(kit, r);
    expect(await kit.services.todayFirst()).toBe("reading");
    await answerRef(kit, items[4]!);
    expect(await kit.services.todayFirst()).toBe("lesson");
  });

  it("the lesson for someone who did nothing for 14 days", async () => {
    expect(await firstWith(startDayOn(DAY0 - 40 * DAY))).toBe("lesson");
  });

  it("the lesson after reading on 2 days only", async () => {
    expect(
      await firstWith([
        ...startDayOn(DAY0 - 40 * DAY),
        ...readPages([DAY0 - 2 * DAY, DAY0 - 5 * DAY]),
      ]),
    ).toBe("lesson");
  });

  it("answers alone are no reading", async () => {
    const answers = [2, 5, 9].flatMap((n) => answersOn(1, DAY0 - n * DAY));
    expect(await firstWith([...startDayOn(DAY0 - 40 * DAY), ...answers])).toBe("lesson");
  });

  it("a page of an app without ranges is reading, a page passed unseen is none", async () => {
    const pages = (unseen: boolean) => [
      ...startDayOn(DAY0 - 40 * DAY),
      ...textOf("oud", 1000),
      ...[2, 5, 9].map((n, segment) => {
        const at = DAY0 - n * DAY + 5 * HOUR;
        const page = { type: "ReadingProgress", textId: "oud", segment, unseen, at };
        return page as unknown as AppEvent;
      }),
    ];
    expect(await firstWith(pages(false))).toBe("reading");
    expect(await firstWith(pages(true))).toBe("lesson");
  });

  it("reading 15 days ago, or today, is none of the 14 days", async () => {
    const days = (...ns: number[]) => [
      ...startDayOn(DAY0 - 40 * DAY),
      ...readPages(ns.map((n) => DAY0 - n * DAY)),
    ];
    expect(await firstWith(days(0, 1, 14))).toBe("lesson");
    expect(await firstWith(days(1, 2, 15))).toBe("lesson");
    expect(await firstWith(days(1, 2, 14))).toBe("reading");
  });

  it("the lesson of 14 days ago still counts, the one of 15 days ago does not", async () => {
    expect(await firstWith([...reader, ...answersOn(10, DAY0 - 14 * DAY)])).toBe("lesson");
    expect(await firstWith([...reader, ...answersOn(10, DAY0 - 15 * DAY)])).toBe("reading");
    expect(await firstWith([...reader, ...answersOn(9, DAY0 - 3 * DAY)])).toBe("reading");
  });

  it("a day is judged by the size it had, and by its list when that was smaller", async () => {
    const five = [...reader, ...answersOn(5, DAY0 - 3 * DAY)];
    const words = (n: number) => [
      { kind: "words" as const, items: answersOn(n, 0).map((_, i) => ref.item(`a${i}`, "recall")) },
    ];
    const settings = { lessonSize: 20 as const };
    expect(await firstWith(five, { settings })).toBe("reading");
    expect(await firstWith([...five, plannedOn(DAY0 - 3 * DAY, words(30), 5)], { settings })).toBe(
      "lesson",
    );
    expect(await firstWith([...five, plannedOn(DAY0 - 3 * DAY, words(5))])).toBe("lesson");
  });

  it("never before 14 days since the start day", async () => {
    const read = readPages([1, 2, 5].map((n) => DAY0 - n * DAY));
    expect(await firstWith([...startDayOn(DAY0 - 13 * DAY), ...read])).toBe("lesson");
    expect(await firstWith([...startDayOn(DAY0 - 14 * DAY), ...read])).toBe("reading");
    expect(await firstWith(read)).toBe("lesson");
  });

  it("always reading with words in Anki", async () => {
    expect(await firstWith([], { profile: { mode: "connected" } })).toBe("reading");
  });

  it("reading in a text that is deleted since still counts", async () => {
    const gone: AppEvent = { type: "TextDeleted", textId: `read-${DAY0 - 5 * DAY}` };
    expect(await firstWith([...reader, gone])).toBe("reading");
  });
});

describe("the saved words that wait", () => {
  const words = (n: number) => saved(Array.from({ length: n }, (_, i) => `s${i}`));
  const base = [...startDayOn(DAY0 - DAY), ...usedApp()];

  it("600 saved are 593 beyond today's list, and 7 a day at 20 minutes", async () => {
    const kit = await setup({ starter, events: [...base, words(600), dueCards(22)] });
    expect(await kit.services.savedWaiting()).toEqual({ waiting: 593, aDay: 7 });
    // A saved word of the list that is answered leaves the number as it is.
    const mine = itemsOf((await kit.services.today())!.plan).find((r) => r.startsWith("n:s"))!;
    await answerRef(kit, mine);
    expect(await kit.services.savedWaiting()).toEqual({ waiting: 593, aDay: 7 });
  });

  it("saved words of the level fill places of the level's words too", async () => {
    const aDay = async (n: number) => {
      const mine = saved(
        starter.slice(50, 50 + n).map((w) => w.word),
        8000,
      );
      const kit = await setup({ starter, events: [...base, words(40), mine, dueCards(22)] });
      return kit.services.savedWaiting();
    };
    // Today's list has the first 10 of them, and the others wait.
    expect(await aDay(12)).toEqual({ waiting: 42, aDay: 9 });
    expect(await aDay(30)).toEqual({ waiting: 60, aDay: 10 });
  });

  it("the number a day follows the minutes", async () => {
    const { services } = await setup({
      starter,
      settings: { minutesPerDay: 10 },
      events: [...base, words(40), dueCards(22)],
    });
    expect((await services.savedWaiting())!.aDay).toBe(3);
  });

  it("a saved meaning waits, also when its word was practiced", async () => {
    const practiced = answered("bank", DAY0 - DAY, { due: DAY0 + 9 * DAY });
    const kit = await setup({ starter, events: [...base, practiced, words(30), dueCards(22)] });
    const before = (await kit.services.savedWaiting())!.waiting;
    await kit.repo.append(cards([{ key: "bank~bench", id: 9000, position: -1 }]));
    expect((await kit.services.savedWaiting())!.waiting).toBe(before + 1);
    // The word itself was practiced, so its own card doesn't wait.
    await kit.repo.append(cards([{ key: "bank", id: 9001, position: -1 }]));
    expect((await kit.services.savedWaiting())!.waiting).toBe(before + 1);
  });

  it("a known or ignored word does not wait", async () => {
    const kit = await setup({ starter, events: [...base, words(30), dueCards(22)] });
    const before = (await kit.services.savedWaiting())!.waiting;
    const planned = itemsOf((await kit.services.today())!.plan);
    const free = Array.from({ length: 30 }, (_, i) => `s${i}`).filter(
      (key) => !planned.includes(ref.newWord(key)),
    );
    for (const [i, state] of (["known", "ignored"] as const).entries())
      await kit.repo.append({ type: "WordStateSet", lang: "nl", key: free[i]!, state });
    expect((await kit.services.savedWaiting())!.waiting).toBe(before - 2);
  });

  it("nothing when all of them are on today's list, or none is saved", async () => {
    expect(await (await setup({ starter, events: base })).services.savedWaiting()).toBeNull();
    const { services } = await setup({ starter, events: [...base, words(3)] });
    expect(await services.savedWaiting()).toBeNull();
  });

  it("nothing with words in Anki", async () => {
    const { services } = await setup({
      profile: { mode: "connected" },
      events: [...base, words(60)],
    });
    expect(await services.savedWaiting()).toBeNull();
  });
});

const examTaken = (at: number, part = "lezen"): AppEvent[] => [
  {
    ...{ type: "ExamAttempt", lang: "nl", exam: "nl-a2", part, mode: "practice" },
    ...{ setId: "set:1", correct: 1, total: 2, passMark: 1, durationMs: 1, at },
  } as AppEvent,
];
/** Answers in the day's own grammar lesson. */
const plannedGrammarOn = (topic: string, day: number): AppEvent[] =>
  [0, 1, 2].map((i) => topicAnswered(topic, day + 5 * HOUR + i, [ref.grammar(topic, i)]));
const talk: AppEvent = {
  type: "ConversationStarted",
  conversationId: "t",
  lang: "nl",
  topic: "wonen",
  targetWords: [],
};

describe("the part used last", () => {
  it("nothing before one was used", async () => {
    expect(await (await setup()).services.lastPart()).toBeNull();
  });

  it("a topic by choice, not the day's own grammar", async () => {
    const { services } = await setup({
      events: [
        ...examTaken(DAY0 - 3 * DAY),
        ...topicAnswersOn("negation", 3, DAY0 - 2 * DAY),
        ...plannedGrammarOn("modal-verbs", DAY0 - DAY),
      ],
    });
    expect(await services.lastPart()).toEqual({ kind: "grammar", topic: "negation" });
  });

  it("the exam by the name of its part, then a conversation", async () => {
    const kit = await setup({ events: examTaken(DAY0 - DAY) });
    expect(await kit.services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
    await kit.repo.append(talk);
    expect(await kit.services.lastPart()).toEqual({ kind: "talk" });
  });

  it("an exam part or a topic that this app does not know", async () => {
    const { services } = await setup({ events: examTaken(DAY0 - DAY, "zingen") });
    expect(await services.lastPart()).toEqual({ kind: "exam", part: null });
    const other = await setup({ events: topicAnswersOn("nieuw-onderwerp", 1, DAY0 - DAY) });
    expect(await other.services.lastPart()).toBeNull();
  });

  it("a grammar page you only read is the last part too", async () => {
    const { services, clock } = await setup({ events: examTaken(DAY0 - DAY) });
    rememberPart({ kind: "grammar", topic: "negation" }, clock.now());
    expect(await services.lastPart()).toEqual({ kind: "grammar", topic: "negation" });
  });

  it("the page opened here goes before what was done earlier, and after what came later", async () => {
    const { services } = await setup({ events: examTaken(DAY0 - DAY) });
    rememberPart({ kind: "talk" }, DAY0 - 2 * DAY);
    expect(await services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
    // The exam page writes no part: the name stays the one of the last attempt.
    rememberPart({ kind: "exam", part: null }, DAY0);
    expect(await services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
    rememberPart({ kind: "talk" }, DAY0 + HOUR);
    expect(await services.lastPart()).toEqual({ kind: "talk" });
  });

  it("the exam page names the newest attempt, also after practice in that part", async () => {
    const { services, clock } = await setup({
      events: [...examTaken(DAY0 - 2 * DAY, "knm"), ...examTaken(DAY0 - DAY)],
    });
    rememberPart({ kind: "exam", part: "Lezen" }, clock.now() - HOUR);
    rememberPart({ kind: "exam", part: null }, clock.now());
    expect(await services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
  });

  it("the other device sees an answer, not a page that was only opened", async () => {
    const [a, b] = [
      await setup({ deviceId: "a" }),
      await setup({ deviceId: "b", events: topicAnswersOn("negation", 1, DAY0 - DAY) }),
    ];
    await sync(a, b);
    expect(await a.services.lastPart()).toEqual({ kind: "grammar", topic: "negation" });
  });

  it("a use from a clock that ran ahead is not the last part, and hides no earlier one", async () => {
    const later = DAY0 + 90 * DAY;
    const ahead: AppEvent[] = [
      ...examTaken(later, "knm"),
      ...topicAnswersOn("modal-verbs", 1, later),
    ];
    const { services, repo, clock } = await setup({ events: [...examTaken(DAY0 - DAY), ...ahead] });
    expect(await services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
    await repo.append(topicAnswered("negation", DAY0 - HOUR));
    expect(await services.lastPart()).toEqual({ kind: "grammar", topic: "negation" });
    // A conversation gets its time from the clock that wrote it.
    const now = clock.now();
    clock.set(later);
    await repo.append(talk);
    clock.set(now);
    expect(await services.lastPart()).toEqual({ kind: "grammar", topic: "negation" });
  });

  it("a broken or old value on the device is as good as none", async () => {
    const { services } = await setup({ events: examTaken(DAY0 - DAY) });
    const at = DAY0;
    for (const value of [
      "{",
      "null",
      "7",
      '"talk"',
      "[]",
      JSON.stringify({ kind: "talk" }),
      JSON.stringify({ kind: "talk", at: "gisteren" }),
      JSON.stringify({ kind: "courses", at }),
      JSON.stringify({ kind: "grammar", at }),
      JSON.stringify({ kind: "grammar", topic: "weg", at }),
      // By a clock that ran ahead: it would stay the last one for good.
      JSON.stringify({ kind: "talk", at: DAY0 + 90 * DAY }),
    ]) {
      localStorage.setItem(KEY, value);
      expect(await services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
    }
    localStorage.setItem(KEY, JSON.stringify({ kind: "exam", part: 5, at }));
    // Without an attempt there is no name to take instead.
    expect(await (await setup()).services.lastPart()).toEqual({ kind: "exam", part: null });
  });

  it("blocked storage breaks nothing", async () => {
    const { services } = await setup({ events: examTaken(DAY0 - DAY) });
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    expect(() => rememberPart({ kind: "talk" })).not.toThrow();
    expect(await services.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
  });
});

describe("the common words again", () => {
  it("only without them, and on a day with nothing", async () => {
    const again = async (o: Parameters<typeof setup>[0]) =>
      (await setup(o)).services.commonWordsAgain();
    expect(await again({ starter: [], events: usedApp() })).toBe(true);
    expect(await again({ starter: [], events: [...usedApp(), dueCards(3)] })).toBe(false);
    expect(await again({ events: usedApp() })).toBe(false);
    expect(await again({ starter: [], profile: { mode: "connected" } })).toBe(false);
  });

  it("also on a day whose list has no words", async () => {
    const grammar: DayPlan["steps"] = [
      { kind: "grammar", topic: "numbers", items: [ref.grammar("numbers", 0)] },
    ];
    const events = [...usedApp(), plannedOn(DAY0, grammar)];
    const kit = await setup({ starter: [], events, topicCounts: { numbers: 9 } });
    expect((await kit.services.today())!.plan.steps).toEqual(grammar);
    expect(await kit.services.commonWordsAgain()).toBe(true);
  });

  it("not on a day whose list is done", async () => {
    const kit = await setup({ starter: [], events: [...usedApp(), dueCards(1)] });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    expect(await kit.services.commonWordsAgain()).toBe(false);
  });

  it("not for someone who has them all behind them", async () => {
    // All learned and none due: the day is empty, and there is nothing to offer.
    const kit = await setup({ starter: starterList(1, 2), events: usedApp() });
    for (const key of ["w1", "w2"])
      await kit.repo.append({ type: "WordStateSet", lang: "nl", key, state: "ignored" });
    expect(itemsOf((await kit.services.today())!.plan)).toEqual([]);
    expect(await kit.services.commonWordsAgain()).toBe(false);
  });
});

describe("a lesson that was begun", () => {
  it("says how many flashcards are left", async () => {
    const kit = await setup({ starter: starterList(1, 2), events: [...usedApp(), dueCards(1)] });
    const view = (await kit.services.today())!;
    expect(view.next).toEqual({ review: 3 });
    await answerRef(
      kit,
      itemsOf(view.plan).find((r) => r.startsWith("c"))!,
    );
    expect((await kit.services.today())!.next).toEqual({ review: 2 });
  });
});

describe("the first week", () => {
  it("is 7 study days", async () => {
    const first = async (events: AppEvent[], now?: number) =>
      (await setup({ events, ...(now ? { now } : {}) })).services.firstWeek();
    expect(await first(startDayOn(DAY0))).toBe(true);
    expect(await first(startDayOn(DAY0 - 6 * DAY))).toBe(true);
    expect(await first(startDayOn(DAY0 - 7 * DAY))).toBe(false);
    // Until 4:00 it is still the seventh day.
    expect(await first(startDayOn(DAY0 - 7 * DAY), DAY0 - HOUR)).toBe(true);
    expect(await first([])).toBe(false);
  });
});

describe("the end of a story", () => {
  /** `n` texts read to the end, "t1" first. */
  const finishedTextsN = (n: number): AppEvent[] =>
    Array.from({ length: n }, (_, i) => i + 1).flatMap((i) => [
      ...textOf(`t${i}`, 600),
      ...seen(`t${i}`, [[0, 600]], DAY0 - (n - i) * HOUR),
    ]);
  /** No word is known: the starter words are not started. */
  const none = { starter };

  it("Check your level once, after the third text", async () => {
    const two = await setup({ ...none, events: finishedTextsN(2) });
    expect((await two.services.storyEnd("t2")).levelLine).toBe(false);
    const three = await setup({ ...none, events: finishedTextsN(3) });
    expect(await three.services.storyEnd("t3")).toEqual({ knows90: false, levelLine: true });
    await three.services.storyEndSeen();
    expect((await three.services.storyEnd("t3")).levelLine).toBe(false);
  });

  it("once for the learner: the other device does not show it again", async () => {
    const a = await setup({ ...none, deviceId: "a", events: finishedTextsN(3) });
    const b = await setup({ ...none, deviceId: "b", starter: [] });
    await a.services.storyEndSeen();
    await a.services.storyEndSeen();
    await sync(a, b);
    expect((await b.services.storyEnd("t3")).levelLine).toBe(false);
    const written = (await a.repo.events()).filter(
      (e) => e.event.type === "SettingChanged" && e.event.key === "levelLine:nl",
    );
    expect(written).toHaveLength(1);
  });

  it("no line for someone who knows a word", async () => {
    const { services } = await setup({
      ...none,
      events: [
        ...finishedTextsN(3),
        { type: "WordStateSet", lang: "nl", key: "huis", state: "known" },
      ],
    });
    expect((await services.storyEnd("t3")).levelLine).toBe(false);
  });

  it("a text that is gone still was the first one", async () => {
    const { services } = await setup({
      ...none,
      events: [...finishedTextsN(3), { type: "TextDeleted", textId: "t1" }],
    });
    expect((await services.storyEnd("t3")).levelLine).toBe(true);
  });

  /** A text of ten words, "w1" to "w10", analyzed on this device. */
  async function tenWords(known: number) {
    const keys = Array.from({ length: 10 }, (_, i) => `w${i + 1}`);
    const content = keys.join(" ");
    const kit = await setup({
      starter: [],
      events: [
        {
          type: "TextImported",
          textId: "ten",
          title: "Tien",
          lang: "nl",
          source: { kind: "paste" },
          content,
        },
        ...keys.slice(0, known).map((key): AppEvent => ({
          type: "WordStateSet",
          lang: "nl",
          key,
          state: "known",
        })),
      ],
    });
    let start = 0;
    const tokens = keys.map((text, i) => {
      const from = start;
      start += text.length + 1;
      return {
        ...{
          i,
          text,
          lemma: text,
          alt_lemmas: [],
          pos: "NOUN",
          morph: "",
          dep: "",
          head: i,
          sent: 0,
        },
        ...{ start: from, end: from + text.length, is_word: true, is_sent_start: i === 0 },
        ...{ particle_of: null, zipf: 5 },
      };
    });
    expect(
      await kit.repo.saveTextAnalysis({
        textId: "ten",
        contentHash: contentHash(content),
        tokens: tokens as never,
      }),
    ).toBe(true);
    return kit;
  }

  it("says that you know 90% only when that is true", async () => {
    expect((await (await tenWords(10)).services.storyEnd("ten")).knows90).toBe(true);
    expect((await (await tenWords(8)).services.storyEnd("ten")).knows90).toBe(false);
  });

  it("a text that is gone or not analyzed is not known", async () => {
    const { services } = await setup({ events: finishedTextsN(1) });
    expect((await services.storyEnd("t1")).knows90).toBe(false);
    expect((await services.storyEnd("weg")).knows90).toBe(false);
  });

  it("a text that cannot be read now says nothing, and the line still comes", async () => {
    const { services } = await setup({ ...none, events: finishedTextsN(3) });
    vi.spyOn(services, "getReading").mockRejectedValue(new Error("no server"));
    expect(await services.storyEnd("t3")).toEqual({ knows90: false, levelLine: true });
  });
});
