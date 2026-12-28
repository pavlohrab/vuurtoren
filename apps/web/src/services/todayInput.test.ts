/** What the day's list is made from: the flashcards' own speed, the words for sentences (300, 303) and the looked-up ones (301). */
import {
  type CardRating,
  type CardSchedule,
  type StopLevel,
  buildDayPlan,
  nextStudyDayStart,
  ref,
  studyDayStart,
} from "@app/core";
import type { AppEvent, Remembered } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dayPlanInput, lookedUpInLesson, readyWords, windowOf } from "./todayInput.js";
import {
  DAY,
  DAY0,
  HOUR,
  type Kit,
  type TodayKit,
  answered,
  cards,
  closeAll,
  dueItems,
  joinWords,
  refsOf,
  saved,
  scheduleDue,
  starterList,
  stateSet,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const deck = (level: number) => `Vuurtoren · Woorden ${(level - 1) * 500 + 1}–${level * 500}`;
/** An answer to a card, `ago` study days before DAY0. */
const reviewed = (
  cardId: number,
  ago: number,
  o: { rating?: CardRating; due?: number; ms?: number } = {},
): AppEvent => {
  const at = DAY0 - ago * DAY + 5 * HOUR;
  return {
    type: "CardReviewed",
    lang: "nl",
    cardId,
    rating: o.rating ?? 3,
    at,
    durationMs: o.ms ?? 6000,
    schedule: scheduleDue(o.due ?? DAY0 + 30 * DAY, at),
  };
};
const lookedUp = (key: string, at: number, textId = "lesson"): AppEvent =>
  ({ type: "WordLookedUp", lang: "nl", key, textId, at }) as AppEvent;

/** Each answer says what schedule the card had, so that the next one is taken as it is. */
function inTurn(events: readonly AppEvent[]): AppEvent[] {
  const had = new Map<number, CardSchedule>();
  return events.map((e) => {
    if (e.type !== "CardReviewed") return e;
    const previous = had.get(e.cardId);
    had.set(e.cardId, e.schedule);
    return previous ? { ...e, previous } : e;
  });
}
const START: AppEvent = { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY };
const setup = (events: AppEvent[], o: Kit = {}) =>
  todaySetup({ starter: [], ...o, events: [START, ...usedApp(), ...inTurn(events)] });
const inputOf = async (kit: TodayKit, stop: StopLevel = "A2", now = kit.clock.now()) =>
  dayPlanInput({
    repo: kit.repo,
    lang: "nl",
    ...windowOf(now),
    now,
    stop,
    starterFrom: 1,
    settings: { minutesPerDay: 20, lessonSize: 10 } as never,
    freshCount: async () => 0,
    starterWords: async () => [],
  });

describe("the pace of the flashcards", () => {
  it("is 9 seconds until a study day has measured it, and is in every new list", async () => {
    const kit = await setup([cards([{ key: "kat", id: 1, due: DAY0 }])]);
    expect(await inputOf(kit)).toMatchObject({ cardPace: 9 });
    expect((await kit.services.today())!.plan).toMatchObject({ pace: 30, cardPace: 9 });
    // The words of the first day are all new.
    expect((await (await todaySetup()).services.today())!.plan).toMatchObject({ cardPace: 24 });
  });
  it("is measured from one day on, repeats inside it", async () => {
    const kit = await setup([
      cards([
        { key: "kat", id: 1 },
        { key: "hond", id: 2 },
      ]),
      reviewed(1, 1, { ms: 10_000, rating: 1 }),
      reviewed(1, 1, { ms: 8000 }),
      reviewed(2, 1, { ms: 6000 }),
    ]);
    expect((await inputOf(kit)).cardPace).toBe(12);
  });
});

describe("the words that can have a sentence", () => {
  it("due: those remembered on a day before", async () => {
    const kit = await setup([
      cards([1, 2, 3].map((id) => ({ key: `w${id}`, id }))),
      reviewed(1, 5, { due: DAY0 + HOUR }),
      reviewed(2, 5, { due: DAY0 + HOUR, rating: 1 }),
      reviewed(3, 5),
    ]);
    const { able, cards: due } = await inputOf(kit);
    expect(due.map((e) => e.key).sort()).toEqual(["w1", "w2"]);
    expect(able).toEqual({ due: new Set(["w1"]), spare: 0 });
  });

  it("a new learner has none, and gets 10 new words", async () => {
    const kit = await todaySetup();
    const input = await inputOf(kit, "A1");
    expect(input).toMatchObject({ first: true, able: { due: new Set(), spare: 0 } });
    expect(refsOf(buildDayPlan(input), "n")).toHaveLength(10);
  });

  const twoDays = [reviewed(1, 9), reviewed(1, 6)];
  const spareOf = async (events: AppEvent[], stop: StopLevel = "A2", o = {}) =>
    (await inputOf(await setup([cards([{ key: "kat", id: 1, ...o }]), ...events]), stop)).able
      .spare;

  it.each<[string, AppEvent[], number]>([
    ["remembered on two days", twoDays, 1],
    ["remembered on one day", [reviewed(1, 6)], 0],
    ["remembered twice on one day", [reviewed(1, 6), reviewed(1, 6)], 0],
    ["never remembered", [reviewed(1, 9, { rating: 1 }), reviewed(1, 6, { rating: 1 })], 0],
    ["forgotten yesterday", [...twoDays, reviewed(1, 1, { rating: 1 })], 1],
    ["forgotten today", [...twoDays, reviewed(1, 0, { rating: 1 })], 0],
    ["remembered for the second time today", [reviewed(1, 6), reviewed(1, 0)], 1],
    ["due", [reviewed(1, 9), reviewed(1, 6, { due: DAY0 + HOUR })], 0],
    ["ignored", [...twoDays, stateSet("kat", "ignored")], 0],
  ])("not due, %s", async (_name, events, spare) => {
    expect(await spareOf(events)).toBe(spare);
  });

  it("not due and marked I know it: none while its check waits", async () => {
    const kit = await setup([cards([{ key: "kat", id: 1 }]), ...twoDays]);
    kit.clock.set(DAY0 - DAY);
    await kit.repo.append(stateSet("kat", "known"));
    kit.clock.set(DAY0 + 5 * HOUR);
    expect(await inputOf(kit)).toMatchObject({ knownChecks: ["kat"], able: { spare: 0 } });
  });

  it("not due and on hold: none", async () => {
    expect(await spareOf(twoDays, "A2", { suspended: true })).toBe(0);
  });

  it.each<[string, Parameters<typeof answered>[2] & { ago: number }, number]>([
    ["right 5 days ago", { ago: 5, kind: "scramble" }, 1],
    ["wrong 5 days ago", { ago: 5, kind: "scramble", correct: false }, 0],
    ["yesterday", { ago: 1, kind: "scramble" }, 0],
    ["the day before yesterday", { ago: 2, kind: "scramble" }, 0],
    ["3 days ago", { ago: 3, kind: "scramble" }, 1],
  ])("not due, last sentence %s", async (_name, { ago, ...o }, spare) => {
    const last = answered("kat", DAY0 - ago * DAY + 5 * HOUR, o);
    expect(await spareOf([...twoDays, last])).toBe(spare);
  });

  it("a miss that came back right on the same day is right", async () => {
    const at = DAY0 - 5 * DAY + 5 * HOUR;
    const miss = answered("kat", at, { kind: "scramble", correct: false });
    expect(await spareOf([...twoDays, miss, answered("kat", at + 60_000)])).toBe(1);
  });

  it("a word that passed Write has no sentence to spare", async () => {
    const written = [9, 6].map((ago) => answered("kat", DAY0 - ago * DAY, { kind: "cloze-typed" }));
    expect(await spareOf([...twoDays, written[0]!])).toBe(1);
    expect(await spareOf([...twoDays, ...written])).toBe(0);
  });

  it("a word that reached Write before the start day, once, still has one", async () => {
    const once = answered("kat", DAY0 - 45 * DAY, { kind: "cloze-typed" });
    expect(await spareOf([once, ...twoDays])).toBe(1);
  });

  it("remembered today and asked today: not again", async () => {
    const today = [reviewed(1, 6), reviewed(1, 0)];
    const asked = answered("kat", DAY0 + 5 * HOUR - 60_000, { kind: "scramble" });
    expect(await spareOf([...today, asked])).toBe(0);
  });

  // 179: the goal of A2 asks A1 words at Build, and those of A2 only at Understand.
  it.each<[string, StopLevel, number, AppEvent[], number]>([
    ["of a lower level", "A2", 1, [], 1],
    ["of the level itself", "A2", 3, [], 0],
    ["of a higher level", "A2", 6, [], 0],
    ["of a lower level that passed Build", "A2", 1, [9, 5].map((d) => built(d, true)), 0],
    ["two levels lower that passed Build", "B1", 1, [9, 5].map((d) => built(d, true)), 1],
  ])("a missed sentence of a word %s", async (_name, stop, level, before, spare) => {
    const events = [...twoDays, ...before, built(3, false)];
    expect(await spareOf(events, stop, { deck: deck(level) })).toBe(spare);
  });

  it("knows the level of a word outside the starter decks by its rank", async () => {
    const kit = await setup([cards([{ key: "w7", id: 1 }]), ...twoDays, built(3, false, "w7")]);
    const o = { repo: kit.repo, lang: "nl", ...windowOf(DAY0 + 9 * HOUR), now: DAY0 + 9 * HOUR };
    const input = await dayPlanInput({
      ...o,
      stop: "A2",
      starterFrom: 1,
      settings: { minutesPerDay: 20, lessonSize: 10 } as never,
      freshCount: async () => 0,
      starterWords: async () => starterList(1, 10),
    });
    expect(input.able.spare).toBe(1);
  });

  it("stops looking when there are enough for the longest day, and not before", async () => {
    const ids = Array.from({ length: 700 }, (_, i) => i + 1);
    const words = (missed: number): AppEvent[] => [
      cards(ids.map((id) => ({ key: `k${id}`, id }))),
      ...[9, 6].flatMap((ago) => ids.map((id) => reviewed(id, ago))),
      ...ids.slice(0, missed).map((id) => built(5, false, `k${id}`)),
    ];
    const spare = async (missed: number) => (await inputOf(await setup(words(missed)))).able.spare;
    // A list has at most 180 places for sentences: 45 minutes of 15 seconds.
    expect(await spare(0)).toBe(400);
    expect(await spare(690)).toBe(10);
  }, 30_000);

  it("asks for the steps of before the start day only while it needs more words", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => i + 1);
    const asked = async (missed: number) => {
      const kit = await setup([
        cards(ids.map((id) => ({ key: `k${id}`, id, deck: deck(1) }))),
        ...[9, 6].flatMap((ago) => ids.map((id) => reviewed(id, ago))),
        ...ids.slice(0, missed).map((id) => built(5, false, `k${id}`)),
      ]);
      const before = vi.spyOn(kit.repo, "rungsBefore");
      const { able } = await inputOf(kit);
      return [able.spare, before.mock.calls.map(([, , keys]) => keys.length)];
    };
    // A missed word of A1 is wanted a step further on the way to A2, so it counts too.
    expect(await asked(100)).toEqual([250, [100]]);
    expect(await asked(20)).toEqual([230, []]);
  });

  it("asks for the decks only when no card that it read is a starter word", async () => {
    for (const [name, spare] of [
      [deck(1), 0],
      ["Dutch", 1],
    ] as const) {
      const kit = await setup([
        cards([{ key: "kat", id: 1, deck: name }]),
        lookedUp("raam", DAY0 - DAY, "text"),
      ]);
      const decks = vi.spyOn(kit.repo, "nativeDecks");
      const { tapped } = await inputOf(kit);
      expect(decks).toHaveBeenCalledTimes(spare);
      expect(tapped).toContain(spare ? "kat" : "raam");
      expect(tapped.includes("raam")).toBe(!spare);
    }
  });

  it("one word with two cards counts once, and not when one of them is due", async () => {
    const two = (due: number) => [
      cards([
        { key: "kat", id: 1, noteId: 50 },
        { key: "kat", id: 2, noteId: 51 },
      ]),
      reviewed(1, 9),
      reviewed(2, 6, { due }),
      reviewed(1, 4),
    ];
    expect((await inputOf(await setup(two(DAY0 + 9 * DAY)))).able).toEqual({
      due: new Set(),
      spare: 1,
    });
    expect((await inputOf(await setup(two(DAY0)))).able).toEqual({
      due: new Set(["kat"]),
      spare: 0,
    });
  });

  it("a merged word has the days of both names and counts once", async () => {
    const kit = await setup([
      cards([
        { key: "fiets", id: 1 },
        { key: "fietsen", id: 2 },
      ]),
      reviewed(1, 9),
      reviewed(2, 6),
    ]);
    expect((await inputOf(kit)).able.spare).toBe(0);
    await joinWords(kit.repo, "fiets", "fietsen");
    expect((await inputOf(kit)).able.spare).toBe(1);
  });

  it("two devices make the same list", async () => {
    const events = [cards([{ key: "kat", id: 1 }]), ...twoDays];
    const [a, b] = [
      await setup(events, { deviceId: "a" }),
      await todaySetup({ deviceId: "b", starter: [] }),
    ];
    await sync(a, b);
    expect(await inputOf(b)).toEqual(await inputOf(a));
  });

  it("back after three weeks the words are due, so none is to spare", async () => {
    const kit = await todaySetup({
      starter: [],
      events: inTurn([
        cards([{ key: "kat", id: 1 }]),
        reviewed(1, 30),
        reviewed(1, 22, { due: DAY0 - 10 * DAY }),
      ]),
    });
    const { able, away } = await inputOf(kit);
    expect([able, away]).toEqual([{ due: new Set(["kat"]), spare: 0 }, { days: 21 }]);
  });

  it("no word comes early as a flashcard", async () => {
    const kit = await setup([
      cards([{ key: "ver", id: 1, deck: deck(1) }]),
      reviewed(1, 20),
      reviewed(1, 12),
    ]);
    const input = await inputOf(kit);
    const plan = buildDayPlan(input);
    expect(plan.steps).toEqual([{ kind: "sentences", items: [ref.sentence(0)] }]);
  });
});

/** An answer at Build, `ago` study days before DAY0. */
function built(ago: number, correct: boolean, key = "kat"): AppEvent {
  return answered(key, DAY0 - ago * DAY + 5 * HOUR, { kind: "scramble", correct });
}

it("ready is two remembered days and no Again today", () => {
  const r = { rightDays: 2, reachedAt: 1, firstAt: 0, lastAt: 1, again: null };
  const words = new Map<string, Remembered>([
    ["ja", r],
    ["een dag", { ...r, rightDays: 1 }],
    ["gisteren", { ...r, again: DAY0 - 1 }],
    ["vandaag", { ...r, again: DAY0 }],
  ]);
  expect(readyWords(words, DAY0)).toEqual(new Set(["ja", "gisteren"]));
});

describe("a due word is one flashcard", () => {
  it("also when two of its skills are due and it has no card yet", async () => {
    const both = (["recall", "recognition"] as const).map((skill, i) =>
      answered("oud", DAY0 - 3 * DAY, { skill, due: DAY0 - DAY - i }),
    );
    const kit = await setup([...both, ...dueItems(1, DAY0 - DAY, ["nieuw"])]);
    const { items } = await inputOf(kit);
    expect(items.map((i) => i.ref).sort()).toEqual(
      [ref.item("nieuw", "recall"), ref.item("oud", "recognition")].sort(),
    );
  });
});

describe("words looked up in a lesson", () => {
  const yesterday = DAY0 - DAY + 6 * HOUR;
  const firstNew = async (kit: TodayKit) => refsOf(buildDayPlan(await inputOf(kit)), "n")[0];

  it("are those whose card had no answer since, the last one first", async () => {
    const kit = await setup([
      cards([1, 2, 3].map((id) => ({ key: `k${id}`, id }))),
      reviewed(1, 5),
      reviewed(2, 1),
      // In the order they were looked up, as the log has them.
      lookedUp("k2", DAY0 - 3 * DAY),
      lookedUp("k1", yesterday),
      lookedUp("gelezen", yesterday, "t1"),
      lookedUp("k3", yesterday + HOUR),
      lookedUp("zonder", yesterday + 2 * HOUR),
    ]);
    const started = await kit.repo.nativeCardFacts("nl");
    const looked = await lookedUpInLesson(kit.repo, "nl", started, DAY0 + DAY);
    expect([...looked]).toEqual(["zonder", "k3", "k1"]);
  });

  it("come first among the new words, also past the 200 that a list keeps", async () => {
    const many = Array.from({ length: 230 }, (_, i) => `t${i}`);
    const kit = await setup(
      [
        // The oldest of the tapped words is the last of them.
        lookedUp("laatste", DAY0 - 20 * DAY),
        ...many.map((key, i) => lookedUp(key, yesterday - HOUR + i, "t1")),
        saved(["bewaard"]),
      ],
      { starter: starterList(1, 500) },
    );
    expect(await firstNew(kit)).toBe("laatste");
    await kit.repo.append({ type: "WordLookedUp", lang: "nl", key: "w499", textId: "lesson" });
    expect(await firstNew(kit)).toBe("w499");
    const { tapped } = await inputOf(kit);
    expect(new Set(tapped).size).toBe(tapped.length);
  });

  it("come to a learner without starter words, who gets no other tapped word", async () => {
    const kit = await setup([lookedUp("gracht", yesterday), lookedUp("brug", yesterday, "t1")]);
    expect(refsOf(buildDayPlan(await inputOf(kit)), "n")).toEqual(["gracht"]);
  });

  it("come when they are of a higher level than the learner's", async () => {
    const kit = await setup([lookedUp("w2600", yesterday)], { starter: starterList(2501, 2600) });
    expect(refsOf(buildDayPlan(await inputOf(kit)), "n")).toEqual(["w2600"]);
  });

  it("stay away when they are known, ignored, or answered today", async () => {
    const kit = await setup([
      cards(["weet", "nooit"].map((key, i) => ({ key, id: i + 1 }))),
      lookedUp("weet", yesterday),
      lookedUp("nooit", yesterday),
      lookedUp("net", yesterday),
      stateSet("weet", "known"),
      stateSet("nooit", "ignored"),
      answered("net", DAY0 + HOUR),
    ]);
    const plan = buildDayPlan({ ...(await inputOf(kit)), knownChecks: [] });
    expect(plan.steps).toEqual([]);
  });

  it("a due card of one comes first, and one that is not due keeps its date", async () => {
    const kit = await setup([
      cards([1, 2, 3].map((id) => ({ key: `k${id}`, id }))),
      reviewed(1, 5, { due: DAY0 - DAY }),
      reviewed(2, 5, { due: DAY0 }),
      reviewed(3, 5, { due: DAY0 + 9 * DAY }),
      lookedUp("k2", yesterday),
      lookedUp("k3", yesterday),
    ]);
    expect(refsOf(buildDayPlan(await inputOf(kit)), "c")).toEqual(["2", "1"]);
    const [three] = await kit.repo.nativeCardFacts("nl", [3]);
    expect(three!.schedule!.due).toBe(DAY0 + 9 * DAY);
  });

  it("one from when the clock of the device was ahead waits as any other word", async () => {
    const kit = await setup([
      cards([1, 2].map((id) => ({ key: `k${id}`, id }))),
      reviewed(1, 5, { due: DAY0 - DAY }),
      reviewed(2, 5, { due: DAY0 }),
      lookedUp("k2", DAY0 + 365 * DAY),
    ]);
    expect((await inputOf(kit)).looked).toEqual([]);
    expect(refsOf(buildDayPlan(await inputOf(kit)), "c")).toEqual(["1", "2"]);
  });

  it("one looked up today stands first tomorrow", async () => {
    const kit = await setup([saved(["bewaard"]), lookedUp("gracht", DAY0 + 4 * HOUR)]);
    const tomorrow = nextStudyDayStart(studyDayStart(DAY0 + HOUR));
    const input = await inputOf(kit, "A2", tomorrow);
    expect(refsOf(buildDayPlan(input), "n")).toEqual(["gracht", "bewaard"]);
  });
});
