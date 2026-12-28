/** Today's plan as the screens get it: made once a day, the same on two devices (spec S2 to S14). */
import { addStarterWords, starterKey, studyFirst } from "@app/anki";
import {
  type CardRating,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type DayPlan,
  type ItemRef,
  FUNCTION_WORDS,
  type LanguageProfile,
  UNGRADED,
  answerCard,
  cardNotBefore,
  classifyCard,
  defaultProfile,
  isDone,
  knownSchedule,
  minutesFor,
  nextStudyDayStart,
  paramsDecay,
  ref,
  scheduleMemory,
  studyDayStart,
} from "@app/core";
import { type AppEvent, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { practicableTopics } from "./grammarLevels.js";
import { createLiveServices } from "./live.js";
import { missedCheck } from "./liveToday.js";
import { firstLevelOf, foundStart, knownShares, startStop } from "./startStop.js";
import { loadStarterWords } from "./starterWords.js";
import { loadStories, storyToStart } from "./stories.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  MIN,
  type Kit,
  type TodayKit,
  answer,
  answerRef,
  answered,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  memoryStorage,
  plansMade,
  refsOf,
  saved,
  scheduleDue,
  starterList,
  sync,
  todaySetup as setup,
  topicAnswered,
  usedApp,
  startAny,
  reviewed,
  slowCards,
  finishCard,
} from "./todayTestKit.js";
import type { Settings } from "./types.js";

const toClose: VuurtorenRepository[] = [];
afterEach(async () => {
  await closeAll();
  for (const r of toClose.splice(0)) await r.close();
});

const look = async (kit: TodayKit) => (await kit.services.today())!;
const names = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const planned = (plan: DayPlan): AppEvent => ({
  type: "TodayPlanned",
  lang: "nl",
  day: plan.day,
  dayEnd: plan.dayEnd,
  plan,
});
const planOf = (items: string[], day = DAY0, dayEnd = day + DAY): DayPlan => ({
  day,
  dayEnd,
  stop: "A1",
  minutes: 20,
  pace: 30,
  cardPace: 9,
  steps: items.length ? [{ kind: "words", items }] : [],
  spread: 0,
  grammarSaved: 0,
});
/** The other words of the kit's sentences. */
const SENTENCE_WORDS = ["wij", "zien", "niet"].map((key): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state: "known",
}));
/** `n` fresh sentences for every topic of A1. */
const everyTopic = (n: number) => Object.fromEntries(practicableTopics("A1").map((t) => [t, n]));

describe("the day's plan is made once", () => {
  it("the first look makes one plan event, the second look reads it", async () => {
    const kit = await setup();
    const a = await look(kit);
    const b = await look(kit);
    expect(a).toEqual(b);
    expect(await plansMade(kit.repo)).toHaveLength(1);
  });

  it("the first look counts as done what the next one does, without asking about each item", async () => {
    const set = (key: string, state: "ignored" | "known"): AppEvent => ({
      type: "WordStateSet",
      lang: "nl",
      key,
      state,
    });
    const kit = await setup({
      events: [
        ...dueItems(12, DAY0),
        dueCards(8),
        set("item3", "ignored"),
        set("card2", "ignored"),
        set("w2", "known"),
      ],
    });
    const asked = vi.spyOn(kit.repo, "wordsByKeys");
    const first = await look(kit);
    // Once for all of them, to know which can be asked.
    expect(asked).toHaveBeenCalledTimes(1);
    const next = await look(kit);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(first.progress.total).toBeGreaterThan(20);
    expect(next).toEqual(first);
  });

  it("many looks at once make one plan", async () => {
    const kit = await setup();
    const views = await Promise.all([1, 2, 3].map(() => look(kit)));
    expect(new Set(views.map((v) => JSON.stringify(v))).size).toBe(1);
    expect(await plansMade(kit.repo)).toHaveLength(1);
  });

  it("the first day: 10 new words from A1, 1 part, 6 minutes", async () => {
    const t = await look(await setup());
    expect(t.plan.steps.map((s) => s.kind)).toEqual(["words"]);
    expect(t.stepNames).toEqual(["Your words"]);
    expect(t.progress).toMatchObject({ total: 10, done: 0, lessons: 1 });
    expect([t.plan.stop, t.minutes, t.minutesLeft, t.size]).toEqual(["A1", 6, 6, 10]);
  });

  it("words in Anki: no plan, no lesson, no event", async () => {
    const kit = await setup({ profile: { mode: "connected" }, events: dueItems(4, DAY0) });
    expect([await kit.services.today(), await startAny(kit)]).toEqual([null, null]);
    expect(await plansMade(kit.repo)).toEqual([]);
  });

  it("no plan before setup is done", async () => {
    let ready = false;
    const kit = await setup({ deps: { ready: async () => ready } });
    expect(await kit.services.today()).toBeNull();
    expect(await kit.services.reviewOverview()).toMatchObject({ native: true, due: 0, fresh: 0 });
    expect(await plansMade(kit.repo)).toEqual([]);
    ready = true;
    expect((await look(kit)).progress.total).toBe(10);
  });

  it("items that come due later today wait for tomorrow", async () => {
    const kit = await setup({ events: dueItems(12, AT_9 - HOUR) });
    const { plan, progress } = await look(kit);
    await answerRef(kit, refsOf(plan, "x").map((k) => ref.item(k, "recall"))[0]!, false);
    kit.clock.set(AT_9 + 20 * MIN);
    expect((await look(kit)).progress).toMatchObject({ total: progress.total, done: 1 });
  });

  it("the flashcards are one run, whatever the lesson size", async () => {
    const kit = await setup({ events: dueItems(26, DAY0), settings: { lessonSize: 20 } });
    const t = await look(kit);
    expect(t.progress).toMatchObject({ total: 36, lessons: 1 });
    expect(t.size).toBe(20);
  });

  it("a day of 23 or 25 hours ends when the next one starts", async () => {
    // The clock goes back at 3:00 on 25 October, and forward on 28 March (Europe).
    for (const [y, m, d] of [
      [2026, 9, 24],
      [2027, 2, 27],
    ] as const) {
      const now = new Date(y, m, d, 23).getTime();
      const kit = await setup({ now, events: usedApp(studyDayStart(now) - DAY) });
      const { plan } = await look(kit);
      expect([plan.day, plan.dayEnd]).toEqual([studyDayStart(now), nextStudyDayStart(now)]);
      kit.clock.set(plan.dayEnd - 1);
      expect((await look(kit)).plan).toEqual(plan);
      kit.clock.set(plan.dayEnd);
      expect((await look(kit)).plan.day).toBe(plan.dayEnd);
      expect(await plansMade(kit.repo)).toHaveLength(2);
    }
  });
});

describe("new minutes and a new lesson size", () => {
  it("change today before its first answer, and tomorrow after it", async () => {
    const kit = await setup({ events: [...slowCards(), dueCards(120)] });
    expect((await look(kit)).progress.total).toBe(40);
    await kit.services.saveSettings({ minutesPerDay: 10 });
    const t = await look(kit);
    expect(t.progress.total).toBe(20);
    await kit.services.answerReview(Number(refsOf(t.plan, "c")[0]), 3, 30_000);
    await kit.services.saveSettings({ minutesPerDay: 45 });
    expect((await look(kit)).progress.total).toBe(20);
    kit.clock.set(kit.clock.now() + DAY);
    expect((await look(kit)).progress.total).toBe(90);
    expect(await plansMade(kit.repo)).toHaveLength(3);
  });

  it("a new lesson size makes a new plan while nothing is answered", async () => {
    const kit = await setup({ events: [dueCards(12)] });
    await look(kit);
    await kit.services.saveSettings({ lessonSize: 5 });
    const t = await look(kit);
    expect([t.size, t.progress.lessons]).toEqual([5, 1]);
    expect(await plansMade(kit.repo)).toHaveLength(2);
    await answerRef(kit, itemsOf(t.plan)[0]!);
    await kit.services.saveSettings({ lessonSize: 20 });
    expect((await look(kit)).plan).toEqual(t.plan);
    expect(await plansMade(kit.repo)).toHaveLength(2);
  });

  it("another start level does too", async () => {
    const kit = await setup({ starter: [...starterList(1, 30), ...starterList(1001, 1030)] });
    expect(refsOf((await look(kit)).plan, "n")[0]).toBe("w1");
    await kit.saveProfile({ ...kit.profile(), starterFrom: 3 });
    const { plan } = await look(kit);
    expect([plan.stop, refsOf(plan, "n")[0]]).toEqual(["A2", "w1001"]);
  });

  it("a value this app does not know reads as the default", async () => {
    const settings = { minutesPerDay: 25, lessonSize: 7 } as unknown as Kit["settings"] & object;
    const t = await look(await setup({ settings, events: [dueCards(120)] }));
    expect([t.plan.minutes, t.size]).toEqual([20, 10]);
  });
});

describe("two devices", () => {
  it("agree on the plan, what is done and the next lesson", async () => {
    const events = dueItems(20, DAY0);
    const a = await setup({ deviceId: "a", events });
    const b = await setup({ deviceId: "b", starter: [] });
    const { plan } = await look(a);
    await sync(a, b);
    const refs = itemsOf(plan);
    for (const r of refs.slice(0, 4)) await answerRef(b, r);
    await sync(a, b);
    for (const kit of [a, b]) {
      const t = await look(kit);
      expect([t.plan, t.progress.done]).toEqual([plan, 4]);
      expect((await startAny(kit))!.lesson.refs[0]).toBe(refs[4]);
    }
  });

  it("answers count where the plan that holds has them", async () => {
    const a = await setup({ deviceId: "a", events: dueItems(12, DAY0) });
    const b = await setup({
      deviceId: "b",
      events: dueItems(12, DAY0, [...names("item", 9), "x", "y", "z"]),
    });
    const given = itemsOf((await look(a)).plan).slice(0, 6);
    await look(b);
    for (const r of given) await answerRef(a, r);
    await sync(a, b);
    const winner = (await look(a)).plan;
    expect((await look(b)).plan).toEqual(winner);
    const shared = given.filter((r) => itemsOf(winner).includes(r)).length;
    expect(shared).toBe(6);
    for (const kit of [a, b]) expect((await look(kit)).progress.done).toBe(shared);
  });

  it("plans of two time zones: the latest day holds, on both", async () => {
    const east = planOf([ref.newWord("w1")], DAY0 - 6 * HOUR);
    const west = planOf([ref.newWord("w2")], DAY0);
    for (const events of [
      [planned(east), planned(west)],
      [planned(west), planned(east)],
    ]) {
      const kit = await setup();
      await kit.repo.appendAll(events);
      expect((await look(kit)).plan).toEqual(west);
      expect(await plansMade(kit.repo)).toHaveLength(2);
    }
  });

  it("plans of two time zones, one half done: the learner keeps that one, on both", async () => {
    const east = planOf(names("w", 4).map(ref.newWord), DAY0 - 6 * HOUR);
    const west = planOf([ref.newWord("w9")], DAY0);
    for (const events of [
      [planned(east), planned(west), answered("w1", AT_9)],
      [planned(east), answered("w1", AT_9), planned(west)],
    ]) {
      const kit = await setup();
      await kit.repo.appendAll(events);
      const t = await look(kit);
      expect([t.plan, t.progress.done]).toEqual([east, 1]);
    }
  });

  describe("work done on the other device before the day", () => {
    /** The phone made the day's plan and got an answer; then the laptop's Monday arrives. */
    const afterSync = async (common: AppEvent[], monday: AppEvent[], first: string) => {
      const phone = await setup({ deviceId: "phone", events: common });
      const laptop = await setup({ deviceId: "laptop", events: [...common, ...monday] });
      const { plan } = await look(phone);
      await phone.repo.append(answered(first, AT_9));
      await sync(phone, laptop);
      for (const kit of [phone, laptop]) expect((await look(kit)).plan).toEqual(plan);
      const [a, b] = [await look(phone), await look(laptop)];
      expect(a.progress).toEqual(b.progress);
      const open = (await phone.today.reviewPlan())!.open;
      expect((await laptop.today.reviewPlan())!.open).toEqual(open);
      return { plan, open };
    };
    const review = (cardId: number, at: number, due: number, was?: number): AppEvent =>
      ({
        type: "CardReviewed",
        lang: "nl",
        cardId,
        rating: 3,
        at,
        durationMs: 1000,
        schedule: scheduleDue(due, at),
        ...(was === undefined ? {} : { previous: scheduleDue(was) }),
      }) as AppEvent;

    it("cards and exercises that are no longer due, and words that were started, are done", async () => {
      const common = [dueCards(3), ...dueItems(3, DAY0 - DAY, ["kat", "hond", "vis"])];
      const monday = DAY0 - 10 * HOUR;
      const { plan, open } = await afterSync(
        common,
        [
          review(100, monday, DAY0 + 4 * DAY, DAY0 - DAY),
          // Due again today: this one is asked.
          review(101, monday, DAY0 + HOUR, DAY0 - DAY + MIN),
          answered("kat", monday, { due: DAY0 + 3 * DAY }),
          answered("w1", monday, { due: DAY0 + HOUR }),
        ],
        "hond",
      );
      const gone = [ref.card(100), ref.item("kat", "recall"), ref.newWord("w1")];
      expect(itemsOf(plan)).toEqual(expect.arrayContaining(gone));
      expect(open).toEqual(
        itemsOf(plan).filter((r) => ![...gone, ref.item("hond", "recall")].includes(r)),
      );
    });

    it("a new word whose card was answered is done, and a word whose card was", async () => {
      const mine = [saved(["mijn", "kat"]), ...dueItems(3, DAY0 - DAY, ["kat", "hond", "vis"])];
      const monday = DAY0 - 10 * HOUR;
      const { plan, open } = await afterSync(
        mine,
        [review(5000, monday, DAY0 + HOUR), review(5001, monday, DAY0 + 2 * DAY)],
        "hond",
      );
      for (const r of [ref.newWord("mijn"), ref.item("kat", "recall")]) {
        expect(itemsOf(plan)).toContain(r);
        expect(open).not.toContain(r);
      }
      expect(open).toContain(ref.item("vis", "recall"));
    });
  });

  it("a stored plan's own boundaries win over the device's", async () => {
    const shifted = planOf([ref.newWord("w1")], DAY0 - 6 * HOUR);
    const kit = await setup({ now: DAY0 + 17 * HOUR, events: [planned(shifted)] });
    expect((await look(kit)).plan).toEqual(shifted);
    expect(await plansMade(kit.repo)).toHaveLength(1);
    // When it ends, the device's own day begins; nothing in between is without a plan.
    kit.clock.set(shifted.dayEnd);
    const next = (await look(kit)).plan;
    expect([next.day, next.dayEnd]).toEqual([DAY0, nextStudyDayStart(DAY0)]);
  });

  it("a device 14 days behind plans no known word as new, and no false day back", async () => {
    // Device a studied for 14 days; b last synced before them.
    const a = await setup({
      deviceId: "a",
      events: [
        ...usedApp(DAY0 - 20 * DAY),
        ...Array.from({ length: 10 }, (_, i) =>
          answered(`w${i + 1}`, DAY0 - DAY + i, { due: DAY0 + 40 * DAY }),
        ),
      ],
    });
    const b = await setup({ deviceId: "b", events: usedApp(DAY0 - 20 * DAY) });
    const early = await look(b);
    expect(early.plan.away).toEqual({ days: 19 });
    expect(refsOf(early.plan, "n")).toContain("w1");
    await sync(a, b);
    const { plan } = await look(b);
    expect(plan.away).toBeUndefined();
    expect(refsOf(plan, "n")).not.toContain("w1");
    // Nothing more to make, on either device.
    await sync(a, b);
    expect((await look(a)).plan).toEqual(plan);
    expect((await look(b)).plan).toEqual(plan);
    expect(await plansMade(b.repo)).toHaveLength(2);
  });

  it("a late sync after the first answer changes nothing", async () => {
    const a = await setup({ deviceId: "a", events: dueItems(9, DAY0 - DAY, names("late", 9)) });
    const b = await setup({ deviceId: "b", events: dueItems(12, DAY0) });
    const { plan } = await look(b);
    await answerRef(b, itemsOf(plan)[0]!);
    await sync(a, b);
    expect((await look(b)).plan).toEqual(plan);
    expect(await plansMade(b.repo)).toHaveLength(1);
  });

  it("the same events in another order give the same day", async () => {
    const a = await setup({ deviceId: "a", events: dueItems(12, DAY0) });
    const { plan } = await look(a);
    await answerRef(a, itemsOf(plan)[0]!);
    await a.services.saveSettings({ minutesPerDay: 10 });
    a.clock.set(a.clock.now() + MIN);
    const events = await a.repo.exportEvents(undefined, 9999, "a");
    const views = [];
    for (const order of [events, [...events].reverse()]) {
      const kit = await setup({ deviceId: "z", starter: [], now: a.clock.now() });
      for (const e of order) await kit.repo.importEvents([e]);
      views.push(await look(kit));
      expect(await plansMade(kit.repo)).toHaveLength(1);
    }
    expect(views[0]).toEqual(views[1]);
    expect(views[0]!.plan).toEqual(plan);
  });
});

describe("the sync at the start", () => {
  it("the first look of a day waits for it, and plans with what it brought", async () => {
    let done: (() => void) | null = null;
    const synced = () => new Promise<void>((r) => (done = r));
    const kit = await setup({ deps: { synced } });
    const first = kit.services.today();
    await vi.waitFor(() => expect(done).not.toBeNull());
    await kit.repo.appendAll(dueItems(12, DAY0));
    done!();
    expect(refsOf((await first)!.plan, "x")).toHaveLength(12);
  });

  it("a sync that never answers gives a plan after 2 seconds", async () => {
    const kit = await setup({ deps: { synced: () => new Promise<void>(() => undefined) } });
    const from = performance.now();
    expect((await look(kit)).progress.total).toBe(10);
    const took = performance.now() - from;
    expect(took).toBeGreaterThan(1900);
    expect(took).toBeLessThan(3500);
    // The plan is there now: no more waiting.
    const again = performance.now();
    await look(kit);
    expect(performance.now() - again).toBeLessThan(1000);
  });

  it("a start day that can't be written does not stop Today", async () => {
    const startDay = () => Promise.reject(new Error("disk full"));
    const kit = await setup({ deps: { startDay } });
    expect((await look(kit)).progress.total).toBe(10);
  });

  it("a sync that fails does not hold the day", async () => {
    const kit = await setup({ deps: { synced: () => Promise.reject(new Error("offline")) } });
    const from = performance.now();
    expect((await look(kit)).progress.total).toBe(10);
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe("what is done", () => {
  it("answers after the plan's end do not count", async () => {
    const kit = await setup({ now: DAY0 + DAY - 10 * MIN, events: dueItems(12, DAY0) });
    const old = (await look(kit)).plan;
    const r = itemsOf(old)[0]!;
    kit.clock.set(old.dayEnd + MIN);
    await answerRef(kit, r);
    expect(isDone(r, await kit.today.doneFacts("nl", old))).toBe(false);
    expect((await look(kit)).plan.day).toBe(old.dayEnd);
  });

  it("an item answered twice counts once", async () => {
    const kit = await setup({ events: dueItems(12, DAY0) });
    const r = itemsOf((await look(kit)).plan)[0]!;
    await answerRef(kit, r, false);
    await kit.repo.append(answered("item0", kit.clock.now()));
    expect((await look(kit)).progress.done).toBe(1);
  });

  it("a grammar exercise is done by the plan refs of its answer only", async () => {
    const kit = await setup({ events: usedApp(), topicCounts: { negation: 30 } });
    const { plan } = await look(kit);
    const g = plan.steps.find((s) => s.kind === "grammar")!;
    expect(g).toMatchObject({ topic: "negation" });
    await kit.repo.append(topicAnswered("negation", AT_9));
    expect((await look(kit)).progress.done).toBe(0);
    await answerRef(kit, g.items[0]!);
    expect((await look(kit)).progress.done).toBe(1);
  });

  it("a blank filled in while reading does not do a planned word", async () => {
    const kit = await setup({ events: dueItems(12, DAY0) });
    await look(kit);
    await kit.repo.append({
      type: "ClozeAnswered",
      lang: "nl",
      key: "item0",
      correct: true,
      hinted: false,
      at: AT_9,
    });
    expect((await look(kit)).progress.done).toBe(0);
  });

  it("ignored words are never planned, and one ignored later counts as done", async () => {
    const ignore = (key: string): AppEvent => ({
      type: "WordStateSet",
      lang: "nl",
      key,
      state: "ignored",
    });
    const kit = await setup({
      events: [
        ...dueItems(3, DAY0, ["kat", "hond", "vis"]),
        dueCards(2),
        ignore("hond"),
        ignore("card0"),
        ignore("w1"),
      ],
    });
    const { plan } = await look(kit);
    expect(refsOf(plan, "x")).toEqual(["kat", "vis"]);
    expect(refsOf(plan, "c")).toEqual(["101"]);
    expect(refsOf(plan, "n")).not.toContain("w1");
    for (const key of ["kat", "card1", "w2"]) await kit.repo.append(ignore(key));
    const t = await look(kit);
    expect([t.plan, t.progress.done]).toEqual([plan, 3]);
  });

  it("a word ignored as a whole is not asked in its meanings, and the day still ends", async () => {
    const ignore = (key: string): AppEvent => ({
      type: "WordStateSet",
      lang: "nl",
      key,
      state: "ignored",
    });
    const kit = await setup({
      starter: [],
      events: [
        ...usedApp(),
        ...dueItems(3, DAY0, ["bank~bench", "kat~pet", "vis"]),
        cards([{ key: "bank~money", id: 100, due: DAY0 - DAY }]),
        saved(["bank~wood"]),
        ignore("bank"),
      ],
    });
    const { plan } = await look(kit);
    expect(itemsOf(plan).sort()).toEqual([
      ref.item("kat~pet", "recall"),
      ref.item("vis", "recall"),
    ]);
    // Ignored after the list was made: done, and the answer to the other word ends the day.
    await kit.repo.append(ignore("kat"));
    expect((await look(kit)).progress).toMatchObject({ total: 2, done: 1 });
    await answerRef(kit, ref.item("vis", "recall"));
    expect((await look(kit)).progress).toMatchObject({ finished: true, left: 0 });
  });

  it("each lesson of the day says what it holds, also when it is done", async () => {
    const kit = await setup({ events: [...usedApp(), dueCards(12)] });
    const v = await look(kit);
    expect(v.holds).toHaveLength(v.progress.lessons);
    await answerRef(kit, v.plan.steps[0]!.items[0]!);
    expect((await look(kit)).holds).toEqual(v.holds);
  });

  it("a saved word is from the level when the level's list has it", async () => {
    const fromA1 = async (events: AppEvent[]) =>
      (
        await look(await setup({ starter: starterList(1, 20), events: [...usedApp(), ...events] }))
      ).holds.map((h) => h!.from);
    expect(await fromA1([])).toEqual(["A1"]);
    expect(await fromA1([saved(["w1"])])).toEqual(["A1"]);
    expect(await fromA1([saved(["mijn"])])).toEqual([null]);
  });

  it("the minutes you spent, an answer counted once", async () => {
    const kit = await setup({ starter: [], events: [...usedApp(), dueCards(4)] });
    for (const e of (await startAny(kit))!.exercises)
      if (!UNGRADED.has(e.kind)) await answer(kit, e, true, 60_000);
    expect((await look(kit)).spentMinutes).toBe(4);
  });

  it("the minutes of a card answered on Review count too", async () => {
    const kit = await setup({ starter: [], events: [...usedApp(), dueCards(2)] });
    await look(kit);
    await kit.services.answerReview(100, 3, 60_000);
    expect((await look(kit)).spentMinutes).toBe(1);
  });

  describe("a lesson left halfway", () => {
    /** Five words remembered today, five places for a sentence and three of grammar. */
    const halfway = async () => {
      const grammar = [0, 1, 2].map((i) => ref.grammar("negation", i));
      const plan: DayPlan = {
        ...planOf([0, 1, 2, 3, 4].map((i) => ref.card(100 + i))),
        steps: [
          { kind: "words", items: [0, 1, 2, 3, 4].map((i) => ref.card(100 + i)) },
          { kind: "sentences", items: [0, 1, 2, 3, 4].map(ref.sentence) },
          { kind: "grammar", topic: "negation", items: grammar },
        ],
      };
      const kit = await setup({
        starter: [],
        topicSentences: { negation: 20 },
        events: [
          ...usedApp(),
          { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY },
          ...SENTENCE_WORDS,
          dueCards(5),
          ...[0, 1, 2, 3, 4].map((i) => reviewed(100 + i, DAY0 - 3 * DAY)),
          planned(plan),
        ],
      });
      for (const r of plan.steps[0]!.items) await answerRef(kit, r);
      await look(kit);
      const start = async () => (await kit.services.startToday())!;
      const asked = (await start()).exercises.filter((e) => !UNGRADED.has(e.kind));
      expect(asked).toHaveLength(8);
      return { kit, asked, start };
    };

    it("before holds the answers of the lesson", async () => {
      const { kit, asked, start } = await halfway();
      for (const [i, e] of asked.slice(0, 6).entries()) await answer(kit, e, i !== 2);
      expect((await start()).before).toEqual({ done: 6, right: 5 });
    });

    it("the words for its sentences are looked for again only when something was written", async () => {
      const { kit, asked } = await halfway();
      const looks = vi.spyOn(kit.repo, "remembered");
      const searches = async () => {
        looks.mockClear();
        await look(kit);
        await look(kit);
        return looks.mock.calls.length;
      };
      await look(kit);
      expect(await searches()).toBe(0);
      await answer(kit, asked[0]!);
      expect(await searches()).toBe(1);
      // A sync can change the tables without a new event.
      kit.dropCaches();
      expect(await searches()).toBe(1);
      // A read that fails is asked again.
      await answer(kit, asked[1]!);
      looks.mockRejectedValueOnce(new Error("busy"));
      await expect(look(kit)).rejects.toThrow("busy");
      expect((await look(kit)).progress.done).toBe(7);
    });

    it("before reads the first answer of the day", async () => {
      const { kit, asked, start } = await halfway();
      const [first, second] = asked;
      await answer(kit, first!, false);
      await answer(kit, first!, true);
      await answer(kit, second!, true);
      expect((await start()).before).toEqual({ done: 2, right: 1 });
    });

    it.each([0, 5])("a miss is not right after the lesson opens again (%i ms)", async (ms) => {
      const { kit, asked, start } = await halfway();
      const reviews = () => kit.repo.cardAnswers("nl", DAY0, DAY0 + DAY);
      const before = await reviews();
      // On a device an answer is saved a moment after it.
      const append = kit.repo.append.bind(kit.repo);
      vi.spyOn(kit.repo, "append").mockImplementation(async (e) => {
        const saved = await append(e);
        kit.clock.set(kit.clock.now() + ms);
        return saved;
      });
      for (const [i, e] of asked.slice(0, 4).entries()) await answer(kit, e, i !== 1);
      // The date comes from the flashcard only (300).
      expect(await reviews()).toEqual(before);
      expect((await start()).before).toEqual({ done: 4, right: 3 });
    });

    it("a mark I know it is no answer of the lesson", async () => {
      const { kit, asked, start } = await halfway();
      kit.clock.set(kit.clock.now() + MIN);
      await kit.repo.append({
        ...{ type: "WordStateSet", lang: "nl" },
        ...{ key: asked[1]!.key, state: "known" },
      } as AppEvent);
      await answer(kit, asked[0]!);
      const again = await start();
      expect(again.exercises.map((e) => e.key)).not.toContain(asked[1]!.key);
      expect(again.before).toEqual({ done: 1, right: 1 });
    });
  });

  it("a planned card that was deleted or taken out does not keep the day open", async () => {
    const kit = await setup({ starter: [], events: [dueCards(3)] });
    expect((await look(kit)).progress).toMatchObject({ total: 3, done: 0 });
    await answerRef(kit, ref.card(102));
    await kit.repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [100_000] });
    expect((await look(kit)).progress.done).toBe(2);
    await kit.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [{ cardId: 101, suspended: true }],
    });
    expect((await look(kit)).progress).toMatchObject({ total: 3, done: 3, finished: true });
    expect(await startAny(kit)).toBeNull();
  });
});

describe("the words of the day", () => {
  it("a word with a card has no practice items in the list", async () => {
    const kit = await setup({
      events: [
        cards([{ key: "fiets", id: 7, due: DAY0 + 9 * DAY }]),
        ...dueItems(1, DAY0 - 9 * DAY, ["fiets"]),
        ...usedApp(),
      ],
    });
    const { plan } = await look(kit);
    expect(refsOf(plan, "x")).toEqual([]);
    expect(plan.spread).toBe(0);
  });

  it("80 saved words are not due: 10 new, 7 saved, the newest first, and 3 of the level", async () => {
    const kit = await setup({ events: [saved(names("mine", 80)), ...dueItems(1, DAY0)] });
    const { plan } = await look(kit);
    expect([refsOf(plan, "x"), refsOf(plan, "c")]).toEqual([["item0"], []]);
    expect(refsOf(plan, "n")).toEqual(
      [79, 78, 77, 76, 75, 74, 73].map((i) => `mine${i}`).concat(["w1", "w2", "w3"]),
    );
  });

  it("a word whose card Learn put first is in the first lesson of the next list", async () => {
    const kit = await setup({ events: [...dueItems(1, DAY0), ...usedApp()] });
    const key = "w400";
    const [found] = await kit.repo.nativeKeyCards("nl", [key], DAY0);
    expect(found!.card.position).toBeGreaterThan(0);
    expect(refsOf((await look(kit)).plan, "n")).not.toContain(key);
    const { id, noteId } = found!.card;
    const noAnki = () => Promise.reject(new Error("no Anki"));
    await studyFirst(true, noAnki, (e) => kit.repo.append(e), {
      lang: "nl",
      key,
      noteId,
      cardIds: [id],
    });
    kit.clock.set(AT_9 + DAY);
    expect(refsOf((await look(kit)).plan, "n")).toContain(key);
    const lesson = (await startAny(kit))!;
    expect(lesson.exercises.map((e) => e.key)).toContain(key);
  });

  it("saved words of the level come first, however many others were saved since", async () => {
    // One moved in its starter deck, one with a card of its own from before the list was added.
    const kit = await setup({
      starter: starterList(1, 30),
      deps: { starterWords: async () => [...starterList(1, 31), ...starterList(1001, 1010)] },
      events: [saved(["w9", "w31", "w1003"]), saved(names("mine", 80), 6000), ...dueItems(1, DAY0)],
    });
    const { plan } = await look(kit);
    expect(refsOf(plan, "n")).toEqual([
      "w31",
      "w9",
      ...[79, 78, 77, 76, 75, 74, 73].map((i) => `mine${i}`),
      "w1",
    ]);
  });

  it("a day that has begun keeps its words when a word of the level is saved", async () => {
    const kit = await setup({ events: [saved(names("mine", 20)), ...dueItems(1, DAY0)] });
    const before = (await look(kit)).plan;
    await answerRef(kit, itemsOf(before)[0]!);
    await kit.repo.append(saved(["w99"], 7000));
    expect((await look(kit)).plan).toEqual(before);
    kit.clock.set(AT_9 + DAY);
    expect(refsOf((await look(kit)).plan, "n")[0]).toBe("w99");
  });

  it("a saved word answered once is due the next day", async () => {
    const kit = await setup({ events: [saved(["mijn"]), ...usedApp()] });
    expect(refsOf((await look(kit)).plan, "n")).toContain("mijn");
    await answerRef(kit, ref.newWord("mijn"), false);
    kit.clock.set(AT_9 + DAY);
    const { plan } = await look(kit);
    expect(refsOf(plan, "c")).toEqual(["5000"]);
    expect(refsOf(plan, "n")).not.toContain("mijn");
  });

  it("a saved word practiced by choice comes back by its practice date", async () => {
    const kit = await setup({ events: [saved(["mijn"]), ...dueItems(1, DAY0, ["mijn"])] });
    const { plan } = await look(kit);
    expect([refsOf(plan, "x"), refsOf(plan, "n").includes("mijn")]).toEqual([["mijn"], false]);
  });

  it("the stored limits of 0.4.x change nothing", async () => {
    // Starter decks are stored with 0 new a day.
    const kit = await setup({
      starter: starterList(1, 30),
      events: [...slowCards(), dueCards(45)],
      // `reviewsPerDay` is not in the type any more; a 0.4.x app stored it.
      settings: { reviewsPerDay: 20, newWordsPerDay: 0 } as Partial<Settings>,
    });
    const { plan } = await look(kit);
    expect([refsOf(plan, "c").length, refsOf(plan, "n").length, plan.spread]).toEqual([36, 4, 9]);
  });

  it("a new English to Dutch card, or one without a word, comes at the end of the due ones", async () => {
    const kit = await setup({
      events: [
        cards([
          { key: "huis", id: 1, due: DAY0 + 20 * DAY, noteId: 9000 },
          { key: "boom", id: 3, due: DAY0 - HOUR },
        ]),
        cards([{ key: "huis", id: 2, noteId: 9000 }]),
        cards([{ key: null, id: 4, position: 1 }], { origin: "apkg" }),
        ...usedApp(),
      ],
    });
    expect(refsOf((await look(kit)).plan, "c")).toEqual(["3", "2", "4"]);
  });

  it("words that came from Anki and tapped words come when nothing else can", async () => {
    const tap = (key: string, at: number): AppEvent =>
      ({
        type: "WordLookedUp",
        lang: "nl",
        key,
        textId: "t",
        at,
      }) as AppEvent;
    const kit = await setup({
      starter: starterList(1, 1),
      events: [
        cards([{ key: "deck", id: 1, position: 5, deck: "Mijn deck" }], { origin: "apkg" }),
        tap("oud", DAY0 - 3 * DAY),
        tap("nieuw", DAY0 - 2 * DAY),
        ...dueItems(1, DAY0),
      ],
    });
    expect(refsOf((await look(kit)).plan, "n")).toEqual(["w1", "deck", "nieuw", "oud"]);
  });
});

describe("the stop's words", () => {
  const A1 = starterList(1, 30);
  const A2 = starterList(1001, 1030);
  /** All words of a list practiced, and not due for a long time. */
  const practiced = (list: typeof A1, due = DAY0 + 90 * DAY, at = DAY0 - 30 * DAY) =>
    cards(
      list.map((w, i) => ({ key: w.word, id: 9000 + w.rank, due: due + i, lastReview: at + i })),
    );

  it("an A1 learner starts with A1, an A2 learner has no A1 word in the first ten", async () => {
    const starter = [...A1, ...A2];
    const a1 = await look(await setup({ starter }));
    expect(refsOf(a1.plan, "n")).toEqual(A1.slice(0, 10).map((w) => w.word));
    const a2 = await look(await setup({ starter, profile: { starterFrom: 3 } }));
    expect(a2.plan.stop).toBe("A2");
    expect(refsOf(a2.plan, "n")).toEqual(A2.slice(0, 10).map((w) => w.word));
  });

  it("the first day's words come from the story, without function words, at the stop or above", async () => {
    const starter = [
      ...starterList(1, 20, { 1: "de", 9: "zien", 15: "huis" }),
      ...starterList(1290, 1300, { 1295: "kat" }),
    ];
    const firstStory = async () => ["de", "kat", "zien", "onbekend", "kat", "huis"];
    const a1 = await look(await setup({ starter, deps: { firstStory } }));
    const words = refsOf(a1.plan, "n");
    expect(words.slice(0, 4)).toEqual(["kat", "zien", "huis", "de"]);
    expect(new Set(words).size).toBe(10);
    const a2 = await look(
      await setup({ starter, profile: { starterFrom: 3 }, deps: { firstStory } }),
    );
    expect(refsOf(a2.plan, "n").slice(0, 2)).toEqual(["kat", "w1290"]);
    expect(refsOf(a2.plan, "n")).not.toContain("huis");
  });

  it("starts at the chosen level inside a stop, the stop's lower words after it", async () => {
    const low = starterList(1, 30, { 3: "huis" });
    const high = starterList(501, 505, { 503: "kat" });
    const starter = [...low, ...high];
    const word = (w: (typeof low)[number]) => w.word;
    const chosen = { profile: { starterFrom: 2 } };
    const later = await look(await setup({ starter, ...chosen, events: usedApp() }));
    expect(later.plan.stop).toBe("A1");
    // 30 new words, each asked twice (174).
    expect(refsOf(later.plan, "n")).toEqual([...high, ...low].slice(0, 30).map(word));
    // The story's words of a level under the chosen one do not lead the first day either.
    const firstStory = async () => ["huis", "kat"];
    const first = await look(await setup({ starter, ...chosen, deps: { firstStory } }));
    expect(refsOf(first.plan, "n").slice(0, 6)).toEqual([
      "kat",
      "w501",
      "w502",
      "w504",
      "w505",
      "w1",
    ]);
    // With no level chosen the order is by rank.
    const usual = await look(await setup({ starter, events: usedApp() }));
    expect(refsOf(usual.plan, "n")).toEqual([...low, ...high].slice(0, 30).map(word));
  });

  it("after Not now the day has saved words, never the tapped ones", async () => {
    const tap = (key: string): AppEvent => ({
      type: "WordLookedUp",
      lang: "nl",
      key,
      textId: "t",
    });
    const taps = names("tap", 12).map(tap);
    const kit = await setup({ starter: [], events: [...taps, saved(["een", "twee", "drie"])] });
    expect(itemsOf((await look(kit)).plan)).toEqual(["drie", "twee", "een"].map(ref.newWord));
    kit.clock.set(AT_9 + DAY);
    expect(itemsOf((await look(kit)).plan)).toEqual(["drie", "twee", "een"].map(ref.newWord));
    // Someone who has starter words does get them, after everything else.
    const has = await setup({ starter: starterList(1, 1), events: [...taps, ...usedApp()] });
    expect(refsOf((await look(has)).plan, "n").slice(0, 2)).toEqual(["w1", "tap0"]);
  });

  it("on a first day after Not now the saved words come before an imported deck", async () => {
    const deck = names("deck", 12).map((key, i) => ({ key, id: i + 1, position: i, deck: "D" }));
    const events = [cards(deck, { origin: "apkg" }), saved(["een", "twee"])];
    const kit = await setup({ starter: [], events });
    expect(refsOf((await look(kit)).plan, "n")).toEqual(["twee", "een", ...names("deck", 8)]);
  });

  it("a deck of sentences alone gives a list on the first day and on the next ones", async () => {
    const deck = names("s", 50).map((_, i) => ({ key: null, id: i + 1, position: i, deck: "D" }));
    const kit = await setup({ starter: [], events: [cards(deck, { origin: "apkg" })] });
    expect(refsOf((await look(kit)).plan, "c")).toEqual(names("", 10).map((_, i) => String(i + 1)));
    expect((await kit.services.reviewQueue()).cards).toHaveLength(10);
    for (const r of itemsOf((await look(kit)).plan)) await answerRef(kit, r);
    kit.clock.set(AT_9 + DAY);
    const { plan } = await look(kit);
    const fresh = refsOf(plan, "c").filter((id) => Number(id) > 10);
    expect(fresh).toHaveLength(10);
  });

  it("sentence cards leave a day with new words and nothing due to the words", async () => {
    const deck = names("s", 5).map((_, i) => ({ key: null, id: i + 1, position: i, deck: "D" }));
    const kit = await setup({ events: [cards(deck, { origin: "apkg" }), ...usedApp()] });
    const { plan } = await look(kit);
    expect([refsOf(plan, "c").length, refsOf(plan, "n").length]).toEqual([0, 30]);
  });

  it("a first day without starter words uses the cards of an imported deck", async () => {
    const deck = names("deck", 12).map((key, i) => ({ key, id: i + 1, position: i, deck: "D" }));
    const kit = await setup({ starter: [], events: [cards(deck, { origin: "apkg" })] });
    expect(refsOf((await look(kit)).plan, "n")).toEqual(names("deck", 10));
  });

  it("someone who only opened Today yesterday still gets the first day", async () => {
    const kit = await setup();
    await look(kit);
    kit.clock.set(AT_9 + DAY);
    expect((await look(kit)).progress.total).toBe(10);
  });

  it("without starter words and with nothing saved the list is empty until words are saved", async () => {
    // Tapped words do not fill it.
    const tapped = names("tap", 3).map((key): AppEvent => ({
      type: "WordLookedUp",
      lang: "nl",
      key,
      textId: "t",
    }));
    const kit = await setup({ starter: [], events: tapped });
    const t = await look(kit);
    expect([t.plan.steps, t.progress.total, t.minutes]).toEqual([[], 0, 0]);
    expect(await startAny(kit)).toBeNull();
    await look(kit);
    expect(await plansMade(kit.repo)).toHaveLength(1);
    await kit.repo.append(saved(["mijn"]));
    expect(refsOf((await look(kit)).plan, "n")).toEqual(["mijn"]);
  });

  it("a used-up list at A2 gives A1 words never practiced", async () => {
    const kit = await setup({
      starter: [...A1],
      profile: { starterFrom: 3 },
      events: [practiced(A2), ...dueItems(1, DAY0), ...usedApp()],
    });
    expect(refsOf((await look(kit)).plan, "n")).toEqual(A1.slice(0, 10).map((w) => w.word));
  });

  it("a used-up list at B1 brings no A2 word early as a flashcard, only as a sentence (179)", async () => {
    const deck = (level: number) => `Vuurtoren · Woorden ${(level - 1) * 500 + 1}–${level * 500}`;
    const later = (key: string, id: number, days: number, last: number) =>
      ({ key, id, due: DAY0 + days * DAY, lastReview: DAY0 - last * DAY, deck: deck(3) }) as const;
    // Remembered on two days, not due for long, and Build is what B1 asks of it.
    const ready = [
      cards([
        { key: "klaar", id: 8, due: DAY0 + 40 * DAY, lastReview: DAY0 - 20 * DAY, deck: deck(3) },
      ]),
      ...[12, 6].map((ago) => reviewed(8, DAY0 - ago * DAY)),
    ];
    const kit = await setup({
      starter: [],
      profile: { starterFrom: 5 },
      events: [
        ...SENTENCE_WORDS,
        ...ready,
        cards([
          later("ver", 1, 30, 12),
          later("twintig", 2, 20, 12),
          later("tien", 3, 10, 12),
          later("net", 4, 20, 3),
          { ...later("ander", 5, 30, 12), deck: "Mijn deck" },
          { ...later("eigen", 6, 30, 12), deck: deck(6) },
          { key: "nu", id: 7, due: DAY0 },
        ]),
        ...usedApp(),
      ],
    });
    const { plan } = await look(kit);
    expect(refsOf(plan, "c")).toEqual(["7"]);
    expect(refsOf(plan, "s").length).toBeGreaterThan(0);
    await answerRef(kit, ref.card(7));
    const words = (await kit.services.startToday())!.exercises.filter((e) => !UNGRADED.has(e.kind));
    // The word the goal asks further comes first.
    expect(words[0]!.key).toBe("klaar");
  });

  it("a word right at Build on two days does not come early at B1 from A2", async () => {
    const kit = await setup({
      starter: [],
      profile: { starterFrom: 5 },
      events: [
        cards([
          {
            key: "klaar",
            id: 1,
            due: DAY0 + 30 * DAY,
            lastReview: DAY0 - 12 * DAY,
            deck: "Vuurtoren · Woorden 1001–1500",
          },
        ]),
        answered("klaar", DAY0 - 14 * DAY, { kind: "scramble" }),
        answered("klaar", DAY0 - 12 * DAY, { kind: "scramble" }),
      ],
    });
    expect(itemsOf((await look(kit)).plan)).toEqual([]);
  });
});

describe("days away and the pace", () => {
  it("back after 9 days with 120 cards due: 40 items, 3 new, the days in the plan", async () => {
    const kit = await setup({
      events: [...usedApp(DAY0 - 10 * DAY), ...slowCards(10), dueCards(120)],
      topicCounts: { negation: 30 },
    });
    const { plan } = await look(kit);
    expect(plan.away).toEqual({ days: 9 });
    expect(plan.steps.map((s) => s.items.length)).toEqual([32, 8]);
    // 1 in 10 of the flashcards.
    expect(refsOf(plan, "n")).toHaveLength(3);
  });

  it("the first lesson back has the cards the learner most likely still knows", async () => {
    const weak = names("weak", 20).map((key, i) => ({
      key,
      id: 100 + i,
      due: DAY0 - 5 * DAY + i,
      stability: 1,
    }));
    const strong = names("strong", 10).map((key, i) => ({
      key,
      id: 200 + i,
      due: DAY0 - DAY + i,
      stability: 200,
    }));
    const kit = await setup({
      starter: [],
      events: [...usedApp(DAY0 - 10 * DAY), cards([...weak, ...strong])],
    });
    const ids = refsOf((await look(kit)).plan, "c").map(Number);
    expect(ids.slice(0, 10).every((id) => id >= 200)).toBe(true);
  });

  it("an answer given today before the first look leaves the day a day back", async () => {
    const kit = await setup({
      events: [...usedApp(DAY0 - 10 * DAY), answered("vroeg", DAY0 + HOUR), dueCards(5)],
    });
    expect((await look(kit)).plan.away).toEqual({ days: 9 });
  });

  it("reading in the morning does not make an old learner's day a first day", async () => {
    const kit = await setup({
      events: [...usedApp(), answered("vroeg", DAY0 + HOUR), dueCards(30)],
    });
    expect((await look(kit)).progress.total).toBe(40);
  });

  it("activity from a clock set ahead reads as today", async () => {
    const kit = await setup({
      events: [...usedApp(DAY0 - 10 * DAY), answered("later", DAY0 + 40 * DAY), dueCards(30)],
    });
    const { plan } = await look(kit);
    expect(plan.away).toBeUndefined();
    expect(refsOf(plan, "c")).toHaveLength(30);
  });

  it("cards that came with their history make no first day", async () => {
    const kit = await setup({ events: [dueCards(30)] });
    expect((await look(kit)).progress.total).toBe(40);
  });

  it("the pace is the middle of the last days with answers, 60 seconds an answer at most", async () => {
    const day = (back: number, each: number) =>
      [1, 2, 3].map((i) =>
        answered(`p${back}${i}`, DAY0 - back * DAY + i, { ms: each, due: DAY0 + 90 * DAY }),
      );
    const slow = await setup({
      events: [...day(3, 40_000), ...day(2, 50_000), ...day(1, 300_000)],
    });
    expect((await look(slow)).plan.pace).toBe(50);
    // Two answers to one word are one item.
    const twice = await setup({
      events: [3, 2, 1].flatMap((back) =>
        [1, 2].map((i) =>
          answered("p", DAY0 - back * DAY + i, { ms: 20_000, due: DAY0 + 90 * DAY }),
        ),
      ),
    });
    expect((await look(twice)).plan.pace).toBe(40);
  });
});

describe("the day's grammar", () => {
  /** An A1 learner who began with modal verbs, then negation. */
  const begun = (): AppEvent[] => [
    ...[1, 2, 3].map((i) => topicAnswered("modal-verbs", DAY0 - DAY + i)),
    topicAnswered("negation", DAY0 - DAY),
  ];

  it("takes the first topic with 5 fresh sentences, and builds no session", async () => {
    const kit = await setup({ events: begun(), topicCounts: { "modal-verbs": 4, negation: 6 } });
    const t = await look(kit);
    const g = t.plan.steps.find((s) => s.kind === "grammar")!;
    expect([g.topic, g.items.length, kit.lessonsBuilt()]).toEqual(["negation", 6, 0]);
    expect(t.stepNames).toEqual(["Your words", "Saying no (niet and geen)"]);
  });

  it("what is left of the share comes the next day", async () => {
    const kit = await setup({ events: begun(), topicCounts: { "modal-verbs": 90, negation: 90 } });
    expect((await look(kit)).plan.grammarSaved).toBe(2);
    kit.clock.set(AT_9 + DAY);
    expect((await look(kit)).plan.grammarSaved).toBe(4);
  });

  it("a lesson that took another topic gives the step its name", async () => {
    const kit = await setup({
      starter: [],
      events: begun(),
      topicCounts: { "modal-verbs": 90 },
      deps: {
        practice: {
          freshCount: async (id) => (id === "modal-verbs" ? 90 : 0),
          lessonFromRefs: async () => [],
          grammarAhead: async (refs) => ({
            exercises: refs.map(
              (r) => ({ id: r, kind: "scramble", topic: "negation", planRefs: [r] }) as never,
            ),
            unreachable: false,
            opened: () => undefined,
          }),
        },
      },
    });
    const { plan, stepNames } = await look(kit);
    expect(plan.steps[0]!.topic).toBe("modal-verbs");
    expect(stepNames).toEqual(["Modal verbs (kunnen, willen, moeten, mogen)"]);
    expect((await startAny(kit))!.stepName).toBe("Saying no (niet and geen)");
    await kit.repo.append(topicAnswered("negation", AT_9, [itemsOf(plan)[0]!]));
    expect((await look(kit)).stepNames).toEqual(["Saying no (niet and geen)"]);
  });

  it("counts the first topics in the background, and makes the grammar step when they came", async () => {
    const asked: string[][] = [];
    const counts: Record<string, number> = {};
    const kit = await setup({
      events: usedApp(),
      deps: {
        practice: {
          lessonFromRefs: async () => [],
          freshCount: async (id) => counts[id] ?? 0,
          countTopics: async (ids) => {
            asked.push([...ids]);
            Object.assign(counts, everyTopic(10));
            return true;
          },
        },
      },
    });
    expect((await look(kit)).plan.steps.map((s) => s.kind)).toEqual(["words"]);
    expect(asked).toEqual([]);
    await vi.waitFor(async () => expect(await plansMade(kit.repo)).toHaveLength(2));
    expect((await look(kit)).plan.steps.map((s) => s.kind)).toEqual(["words", "grammar"]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.slice(0, 2)).toEqual(practicableTopics("A1").slice(0, 2));
  });

  it("counts also give the step on a day when old events came in that changed nothing", async () => {
    let give: (() => void) | null = null;
    const counts: Record<string, number> = {};
    const kit = await setup({
      events: usedApp(),
      deps: {
        practice: {
          lessonFromRefs: async () => [],
          freshCount: async (id) => counts[id] ?? 0,
          countTopics: () => new Promise((r) => (give = () => r(true))),
        },
      },
    });
    const other = await setup({
      deviceId: "z",
      starter: [],
      events: [answered("elders", DAY0 - 2 * DAY, { due: DAY0 + 90 * DAY })],
    });
    await look(kit);
    await vi.waitFor(() => expect(give).not.toBeNull());
    await sync(kit, other);
    await look(kit);
    expect(await plansMade(kit.repo)).toHaveLength(1);
    Object.assign(counts, everyTopic(10));
    give!();
    await vi.waitFor(async () => expect(await plansMade(kit.repo)).toHaveLength(2));
    expect((await look(kit)).plan.steps.map((s) => s.kind)).toEqual(["words", "grammar"]);
  });

  it("counts that come after the first answer change nothing today", async () => {
    let give: (() => void) | null = null;
    const counts: Record<string, number> = {};
    const kit = await setup({
      events: usedApp(),
      deps: {
        practice: {
          lessonFromRefs: async () => [],
          freshCount: async (id) => counts[id] ?? 0,
          countTopics: () => new Promise((r) => (give = () => r(true))),
        },
      },
    });
    const { plan } = await look(kit);
    await vi.waitFor(() => expect(give).not.toBeNull());
    await answerRef(kit, itemsOf(plan)[0]!);
    Object.assign(counts, everyTopic(10));
    give!();
    await new Promise((r) => setTimeout(r, 50));
    expect((await look(kit)).plan).toEqual(plan);
    // The word of today comes back in 2 days (307), and then it is there for a sentence.
    const kinds: string[][] = [];
    for (const n of [1, 2]) {
      kit.clock.set(AT_9 + n * DAY);
      kinds.push((await look(kit)).plan.steps.map((s) => s.kind));
    }
    expect(kinds).toEqual([
      ["words", "grammar"],
      ["words", "sentences", "grammar"],
    ]);
  });

  it("asks once a day, also when it fails or the app starts again", async () => {
    const storage = memoryStorage();
    const countTopics = vi.fn(() => Promise.reject(new Error("offline")));
    const deps = {
      practice: { lessonFromRefs: async () => [], freshCount: async () => 0, countTopics },
    };
    const kit = await setup({ storage, events: usedApp(), deps });
    await look(kit);
    await vi.waitFor(() => expect(countTopics).toHaveBeenCalledTimes(1));
    await look(kit);
    const again = await setup({ storage, events: usedApp(), deps });
    await look(again);
    await new Promise((r) => setTimeout(r, 50));
    expect(countTopics).toHaveBeenCalledTimes(1);
    again.clock.set(AT_9 + DAY);
    await look(again);
    await vi.waitFor(() => expect(countTopics).toHaveBeenCalledTimes(2));
  });
});

describe("Start", () => {
  it("opens the next lesson with an exercise for each of its words", async () => {
    const kit = await setup({ starter: [], events: dueItems(12, DAY0) });
    const start = (await startAny(kit))!;
    expect(start.stepName).toBe("Your words");
    expect(start.lesson).toMatchObject({ step: "words", index: 1, of: 1, planned: 12 });
    const asked = start.exercises.filter((e) => e.kind !== "meet" && e.kind !== "pairs");
    expect(asked.map((e) => ref.item(e.key, e.skill)).sort()).toEqual(
      [...start.lesson.refs].sort(),
    );
  });

  it("is over when everything is done", async () => {
    const kit = await setup({ starter: [], events: dueItems(6, DAY0) });
    for (const r of itemsOf((await look(kit)).plan)) await answerRef(kit, r);
    const t = await look(kit);
    expect([t.progress.finished, t.minutesLeft, t.minutes]).toEqual([true, 0, minutesFor(6, 9)]);
    expect(await startAny(kit)).toBeNull();
  });
});

describe("a lesson of the plan", () => {
  const refs = [
    ref.item("b", "recall"),
    ref.item("a", "recognition"),
    ref.item("b", "recognition"),
  ];
  const events = [
    ...dueItems(2, DAY0 + 30 * DAY, ["a", "b"]),
    ...(["a", "b"] as const).map((k) =>
      answered(k, DAY0 - 3 * DAY, { skill: "recognition", kind: "meaning-choice" }),
    ),
  ];
  const itemRefs = (xs: { kind: string; key: string; skill: never | string }[]) =>
    xs
      .filter((e) => e.kind !== "meet" && e.kind !== "pairs")
      .map((e) => ref.item(e.key, e.skill as "recall"));

  it("asks its items in their own skill, also when they are not due yet", async () => {
    const kit = await setup({ starter: [], events });
    const got = itemRefs(await kit.practice.lessonFromRefs(refs, planOf(refs)));
    expect([...got].sort()).toEqual([...refs].sort());
  });

  it("follows the start day: only an answer from before it keeps its rung by itself", async () => {
    const recall = ref.item("ooit", "recall");
    const rungFrom = async (startDay: number) => {
      const kit = await setup({
        starter: [],
        events: [
          // Other words of the learner, for the wrong choices.
          ...names("item", 5).map((key): AppEvent => ({
            type: "WordStateSet",
            lang: "nl",
            key,
            state: "learning",
          })),
          answered("ooit", DAY0 - 2 * DAY, { due: DAY0 }),
          { type: "SettingChanged", key: "start:nl", value: startDay },
        ],
      });
      const asked = await kit.practice.lessonFromRefs([recall], planOf([recall]));
      return asked.find((e) => e.key === "ooit" && e.kind !== "meet")!.askedRung;
    };
    expect([await rungFrom(DAY0), await rungFrom(DAY0 - 90 * DAY)]).toEqual([3, 1]);
  });

  it("still asks a word that was answered today in its other skill, or marked known", async () => {
    const kit = await setup({ starter: [], events });
    await kit.repo.appendAll([
      answered("b", AT_9 - MIN, { skill: "recognition", kind: "meaning-choice" }),
      { type: "WordStateSet", lang: "nl", key: "a", state: "known" },
    ]);
    const two = [ref.item("b", "recall"), ref.item("a", "recall")];
    const got = itemRefs(await kit.practice.lessonFromRefs(two, planOf(two)));
    expect([...got].sort()).toEqual([...two].sort());
  });

  it("has a new word's exercise and nothing for a card", async () => {
    const kit = await setup();
    const lesson = (refs: ItemRef[]) => kit.practice.lessonFromRefs(refs, planOf([]));
    expect(await lesson([ref.card(1)])).toEqual([]);
    const both = await lesson([ref.card(1), ref.newWord("w1")]);
    expect(both.map((e) => [e.key, e.kind === "meet"])).toEqual([
      ["w1", true],
      ["w1", false],
    ]);
  });
});

describe("Review", () => {
  it("holds the cards of today's list, and is empty when they are done", async () => {
    const events = [...slowCards(), dueCards(45)];
    const kit = await setup({ starter: starterList(1, 30), events });
    const { plan } = await look(kit);
    expect(await kit.services.reviewOverview()).toMatchObject({ due: 36, fresh: 4 });
    const seen: number[] = [];
    for (
      let q = await kit.services.reviewQueue();
      q.cards.length;
      q = await kit.services.reviewQueue()
    )
      for (const c of q.cards) {
        seen.push(c.cardId);
        await finishCard(kit, c.cardId);
      }
    expect(seen).toHaveLength(40);
    expect(seen.map((id) => ref.card(id)).filter((r) => itemsOf(plan).includes(r))).toHaveLength(
      36,
    );
    expect((await look(kit)).progress).toMatchObject({ done: 40, finished: true });
  });

  it("shows the new words of the plan", async () => {
    const kit = await setup({ starter: starterList(1, 30) });
    const { plan } = await look(kit);
    const { cards: shown } = await kit.services.reviewQueue();
    expect(shown.map((c) => c.word).sort()).toEqual(refsOf(plan, "n").sort());
    expect(shown.every((c) => c.isNew)).toBe(true);
  });

  it("asking for more new words by choice still works after the list", async () => {
    const kit = await setup({ starter: starterList(1, 30) });
    for (const r of itemsOf((await look(kit)).plan)) await answerRef(kit, r);
    expect((await kit.services.reviewQueue()).cards).toEqual([]);
    expect((await kit.services.reviewQueue({ kind: "new", count: 5 })).cards).toHaveLength(5);
  });
});

describe("a source that fails leaves Today with a list", () => {
  it("no starter list, no story, no count, no storage, no start level", async () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    const fail = () => Promise.reject(new Error("no"));
    for (const events of [[], [...usedApp(), dueCards(3)]]) {
      const kit = await setup({
        events,
        storage: { getItem: refuse, setItem: refuse, removeItem: refuse },
        deps: {
          starterWords: fail,
          firstStory: fail,
          adoptStart: fail,
          practice: { lessonFromRefs: async () => [], freshCount: fail, countTopics: fail },
        },
      });
      expect((await look(kit)).progress.total).toBeGreaterThanOrEqual(10);
    }
  });
});

describe("where the route starts", () => {
  it("is the band of the profile's level, A1 without one", () => {
    expect([undefined, 1, 3, 5, 10].map((n) => startStop(n ? { starterFrom: n } : {}))).toEqual([
      "A1",
      "A1",
      "A2",
      "B1",
      "B2",
    ]);
    expect(
      (["A1", "A2", "B1", "B2"] as const).map((s) => startStop({ starterFrom: firstLevelOf(s) })),
    ).toEqual(["A1", "A2", "B1", "B2"]);
    expect([firstLevelOf("A1"), firstLevelOf("A2"), firstLevelOf("B1")]).toEqual([1, 3, 5]);
  });

  it("the found start is the first level under 80% known", () => {
    const shares = { A1: 0.85, A2: 0.4, B1: 0.1, B2: 0 };
    expect(foundStart({ knownShare: (l) => shares[l] })).toBe("A2");
    expect(foundStart({ knownShare: () => 0.9 })).toBe("B2");
  });

  it("counts a level's known words", () => {
    const words = [...starterList(1, 4), ...starterList(1001, 1002)];
    const model = new Map([1, 2, 3, 1001].map((n) => [`w${n}`, { state: "known", pKnown: 1 }]));
    const share = knownShares(words, model as never);
    expect((["A1", "A2", "B1"] as const).map(share)).toEqual([0.75, 0.5, 0]);
  });
});

describe("Today in the app's own services", () => {
  const LEVEL = "vuurtoren.startLevel";
  const DRAFT = "vuurtoren.onboarding";
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });
  async function app(
    o: {
      profile?: Partial<LanguageProfile> | null;
      store?: Record<string, string>;
      events?: AppEvent[];
    } = {},
  ) {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
    toClose.push(repo);
    if (o.profile !== null)
      await repo.append({
        type: "LanguageProfileSet",
        profile: { ...defaultProfile("nl", [], "native"), ...o.profile },
      });
    await addStarterWords((e) => repo.append(e), {
      lang: "nl",
      words: await loadStarterWords(),
      levels: [1, 2, 3, 4],
      held: new Map(),
    });
    if (o.events) await repo.appendAll(o.events);
    const storage = memoryStorage(o.store);
    const services = createLiveServices(repo, {
      platform: { storage, fetch: (...a) => globalThis.fetch(...a) },
    });
    return { repo, services };
  }
  const joining = {
    "vuurtoren.sync": JSON.stringify({
      place: { kind: "server", url: "https://vuurtoren.example", token: "t" },
      deviceName: "Phone",
      last: null,
      error: null,
      devices: [],
    }),
  };

  it("an A1 learner's first ten words hold the story's words, and no function word", async () => {
    const { services } = await app();
    const { plan } = (await services.today())!;
    expect([plan.stop, refsOf(plan, "n").length]).toEqual(["A1", 10]);
    const slug = storyToStart(await services.storyShelf())!.slug;
    const story = (await loadStories()).find((x) => x.slug === slug)!;
    const inStory = new Set(story.tokens.map((x) => x.lemma.toLowerCase()));
    expect(refsOf(plan, "n").filter((k) => !inStory.has(k) || FUNCTION_WORDS.has(k))).toEqual([]);
  });

  it("the level found by 0.4.8 is taken over once, a profile's own level stays", async () => {
    localStorage.setItem(LEVEL, "A2");
    const found = await app();
    const { plan } = (await found.services.today())!;
    expect(plan.stop).toBe("A2");
    expect((await found.repo.languageProfile("nl"))!.starterFrom).toBe(3);
    const a1 = new Set((await loadStarterWords()).filter((w) => w.rank <= 1000).map(starterKey));
    expect(refsOf(plan, "n").filter((k) => a1.has(k))).toEqual([]);
    const own = await app({ profile: { starterFrom: 1 } });
    expect((await own.services.today())!.plan.stop).toBe("A1");
    expect((await own.repo.languageProfile("nl"))!.starterFrom).toBe(1);
  });

  it("no plan while the first visit is not done", async () => {
    localStorage.setItem(DRAFT, "{}");
    const { repo, services } = await app();
    expect(await services.today()).toBeNull();
    expect(await plansMade(repo)).toEqual([]);
    localStorage.removeItem(DRAFT);
    expect(await services.today()).not.toBeNull();
  });

  it("a joining device waits for its first sync, one with its own answers does not", async () => {
    const { repo, services } = await app({ store: joining });
    expect(await services.today()).toBeNull();
    expect(await plansMade(repo)).toEqual([]);
    const own = await app({ store: joining, events: usedApp(Date.now() - 2 * DAY) });
    expect(await own.services.today()).not.toBeNull();
  });

  it("the first look waits for the sync that starts with the app, and it may fail", async () => {
    const synced = { ...JSON.parse(joining["vuurtoren.sync"]), last: { at: Date.now() - DAY } };
    const { services } = await app({ store: { "vuurtoren.sync": JSON.stringify(synced) } });
    let seen = false;
    const look = services.today().then((t) => {
      seen = true;
      return t;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toBe(false);
    await services.autoSync!("start").catch(() => undefined);
    expect(await look).not.toBeNull();
  });

  /** The first `n` starter words, known. */
  const known = async (n: number): Promise<AppEvent[]> =>
    (await loadStarterWords())
      .filter((w) => w.rank <= n)
      .map((w) => ({ type: "WordStateSet", lang: "nl", key: starterKey(w), state: "known" }));

  it("the first read from Anki decides the start level, A1 too, and later reads leave it", async () => {
    const { repo, services } = await app({
      profile: { mode: "connected" },
      events: await known(300),
    });
    vi.stubGlobal("fetch", async (_: string, init?: RequestInit) => {
      const { action } = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
      return Response.json(action ? { result: [], error: null } : {});
    });
    await services.syncAnki();
    const start = async () => (await services.languageProfile())!.starterFrom;
    await vi.waitFor(async () => expect(await start()).toBe(1));
    await repo.appendAll(await known(1000));
    await services.syncAnki();
    await new Promise((r) => setTimeout(r, 300));
    expect(await start()).toBe(1);
  });

  it("a profile saved without the start level keeps the one it had", async () => {
    const { services } = await app({ profile: { starterFrom: 3 } });
    await services.saveLanguageProfile(defaultProfile("nl", [], "native"));
    expect((await services.languageProfile())!.starterFrom).toBe(3);
  });
});

describe("the check of a word marked known", () => {
  const mark = (key: string): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state: "known",
  });
  const marks = (n: number, prefix = "w") => names(prefix, n).map(mark);
  const markNow = async (kit: TodayKit, ...events: AppEvent[]) => {
    await kit.repo.appendAll(events);
    kit.practice.invalidate();
  };
  /** What the app writes at its first start: marks from then on get a check (S29b). */
  const startedToday: AppEvent = { type: "SettingChanged", key: "start:nl", value: DAY0 };
  const fromToday = () => [startedToday, ...usedApp()];
  const checksOf = (plan: DayPlan) => itemsOf(plan).filter((r) => r.startsWith("k:"));
  const nextDay = (kit: TodayKit, days = 1) => kit.clock.set(kit.clock.now() + days * DAY);
  /** A learner whose "gesprek" was marked yesterday, so today's lesson starts with its check. */
  const checkDue = async () => {
    const kit = await setup({ events: fromToday() });
    await look(kit);
    await markNow(kit, mark("gesprek"));
    nextDay(kit);
    await look(kit);
    return kit;
  };

  it("I know it today, its check tomorrow in Your words", async () => {
    const kit = await setup({ events: fromToday() });
    await look(kit);
    await markNow(kit, mark("gesprek"));
    // Also a list made again today does not hold it.
    await kit.services.saveSettings({ minutesPerDay: 10 });
    expect(checksOf((await look(kit)).plan)).toEqual([]);
    nextDay(kit);
    expect((await look(kit)).plan.steps[0]!.items[0]).toBe(ref.known("gesprek"));
  });

  it("marks from before the first plan make no checks, one mark after it makes one", async () => {
    const kit = await setup({ events: [...fromToday(), ...marks(300)] });
    expect(checksOf((await look(kit)).plan)).toEqual([]);
    await markNow(kit, mark("gesprek"));
    nextDay(kit);
    expect(checksOf((await look(kit)).plan)).toEqual([ref.known("gesprek")]);
  });

  it("300 marks after the first plan: 10 checks a day for 30 days", async () => {
    const kit = await setup({ events: fromToday() });
    await look(kit);
    await markNow(kit, ...marks(300));
    const counts: number[] = [];
    for (let d = 1; d <= 31; d++) {
      nextDay(kit);
      const checks = checksOf((await look(kit)).plan);
      counts.push(checks.length);
      await markNow(kit, ...checks.map((r) => answered(r.slice(2), kit.clock.now())));
    }
    // On the first of these days nothing is due: 30 words, each asked twice, and a quarter checks.
    expect(counts).toEqual([7, ...Array<number>(29).fill(10), 3]);
  }, 60_000);

  it("5 minutes holds 2 checks a day, the oldest marks first, ties by key", async () => {
    const kit = await setup({ events: fromToday(), settings: { minutesPerDay: 5 } });
    await look(kit);
    await markNow(kit, mark("w9"));
    kit.clock.set(kit.clock.now() + MIN);
    await markNow(kit, ...["w5", "w3", "w7"].map(mark));
    nextDay(kit);
    expect(checksOf((await look(kit)).plan)).toEqual([ref.known("w9"), ref.known("w3")]);
  });

  it("a check that was not asked on the last day waits behind the others", async () => {
    const kit = await setup({ events: fromToday(), settings: { minutesPerDay: 5 } });
    await look(kit);
    await markNow(kit, mark("w1"), mark("w2"));
    kit.clock.set(kit.clock.now() + MIN);
    await markNow(kit, mark("w3"));
    nextDay(kit);
    expect(checksOf((await look(kit)).plan)).toEqual([ref.known("w1"), ref.known("w2")]);
    nextDay(kit);
    expect(checksOf((await look(kit)).plan)).toEqual([ref.known("w3"), ref.known("w1")]);
  });

  it("a check that was not answered on its day gives way to what is due of its word", async () => {
    const kit = await setup({
      events: [
        ...fromToday(),
        ...dueItems(1, DAY0 - DAY, ["fiets"]),
        cards([{ key: "gracht", id: 100, due: DAY0 - DAY }]),
      ],
    });
    await look(kit);
    await markNow(kit, mark("fiets"), mark("gracht"), mark("gesprek"));
    /** The refs of these words on the list of each of the next four days, without an answer. */
    const days: ItemRef[][] = [];
    for (let i = 0; i < 4; i++) {
      nextDay(kit);
      const list = itemsOf((await look(kit)).plan);
      days.push(list.filter((r) => r === ref.card(100) || /^[xk]:(fiets|gracht)/.test(r)).sort());
      expect(list).toContain(ref.known("gesprek"));
    }
    const checks = [ref.known("fiets"), ref.known("gracht")];
    const due = [ref.card(100), ref.item("fiets", "recall")];
    expect(days).toEqual([checks, due, checks, due]);
  });

  it("a word answered since its mark gets no check", async () => {
    const kit = await setup({ events: fromToday() });
    await look(kit);
    await markNow(kit, mark("w1"), mark("w2"));
    kit.clock.set(kit.clock.now() + MIN);
    await markNow(kit, answered("w1", kit.clock.now()));
    nextDay(kit);
    expect(checksOf((await look(kit)).plan)).toEqual([ref.known("w2")]);
  });

  it("a card reviewed since the mark gets no check", async () => {
    const kit = await setup({ events: fromToday() });
    await look(kit);
    await markNow(kit, mark("boek"));
    const reviewed = kit.clock.now() + MIN;
    await markNow(
      kit,
      cards([{ key: "boek", id: 7000, due: DAY0 + 30 * DAY, lastReview: reviewed }]),
    );
    nextDay(kit);
    expect(checksOf((await look(kit)).plan)).toEqual([]);
  });

  it("a missed check sets a word without a card back to Learning", async () => {
    const kit = await checkDue();
    const before = await kit.repo.events();
    await answerRef(kit, ref.known("gesprek"), false);
    const added = (await kit.repo.events()).slice(before.length).map((e) => e.event);
    expect(added.map((e) => e.type)).toEqual(["ExerciseAnswered", "WordStateSet"]);
    expect(added[1]).toMatchObject({ key: "gesprek", state: "learning" });
    expect(await kit.today.knownCredit("nl")).not.toContain("gesprek");
    expect((await look(kit)).progress.done).toBe(1);
  });

  describe("a missed check and the word's card", () => {
    const TOMORROW = nextStudyDayStart(AT_9 + DAY);
    /** "huis" with a card, marked on DAY0 on the word card; it is the next day. */
    const marked = async (due: number, kits: TodayKit[], more: AppEvent[] = []) => {
      const [kit] = kits;
      await kit!.repo.appendAll([cards([{ key: "huis", id: 7000, due }]), ...more]);
      await look(kit!);
      const { schedule } = (await kit!.repo.nativeCard("nl", 7000))!.card;
      await markNow(kit!, {
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "known",
        notSooner: true,
        changes: [
          { cardId: 7000, schedule: knownSchedule(schedule, AT_9, () => 0.5), suspended: false },
        ],
      });
      for (const other of kits.slice(1)) await sync(kit!, other);
      for (const k of kits) nextDay(k);
    };
    const dueOf = async (kit: TodayKit) =>
      (await kit.repo.nativeKeyCards("nl", ["huis"], DAY0)).map((c) => c.card.schedule!.due);
    /** As it is now, and after a rebuild. */
    const same = async (kit: TodayKit) => {
      const due = await dueOf(kit);
      await kit.repo.rebuild();
      expect(await dueOf(kit)).toEqual(due);
      return due;
    };

    it("comes back the next day, in one write with the answer", async () => {
      const kit = await setup({ events: fromToday() });
      await marked(DAY0 + 2 * DAY, [kit]);
      expect((await dueOf(kit))[0]).toBeGreaterThan(DAY0 + 20 * DAY);
      const appendAll = vi.spyOn(kit.repo, "appendAll");
      await answerRef(kit, ref.known("huis"), false);
      expect(appendAll.mock.calls.map(([events]) => events.map((e) => e.type))).toEqual([
        ["ExerciseAnswered", "WordStateSet", "NativeCardsChanged"],
      ]);
      expect(await same(kit)).toEqual([TOMORROW]);
      expect(itemsOf((await look(kit)).plan)).not.toContain(ref.card(7000));
      nextDay(kit);
      expect(itemsOf((await look(kit)).plan)).toContain(ref.card(7000));
      expect((await kit.repo.word("nl", "huis"))!.state).toBe("learning");
    });

    /** How many days one Good gives the card, a day after the check. */
    const goodSends = async (kit: TodayKit) => {
      nextDay(kit);
      const at = kit.clock.now();
      await kit.services.answerReview(7000, 3, 1000);
      return ((await dueOf(kit))[0]! - at) / DAY;
    };

    /** "huis" missed `wait` days after the mark, and the memory of the card as Again leaves it. */
    const missedAfter = async (wait: number) => {
      const kit = await setup({ events: fromToday() });
      await marked(DAY0 + 2 * DAY, [kit]);
      for (let i = 1; i < wait; i++) nextDay(kit);
      const schedule = async () => (await kit.repo.nativeCard("nl", 7000))!.card.schedule!;
      const forgotten = answerCard(await schedule(), 1, kit.clock.now(), FSRS);
      await answerRef(kit, ref.known("huis"), false);
      return { kit, schedule, forgotten };
    };
    const FSRS = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
    const WAITS = [1, 4, 15, 30, 60];

    it.each(WAITS)("a miss %i days after the mark: each answer as after Again today", async (n) => {
      const { kit, schedule, forgotten } = await missedAfter(n);
      const card = await schedule();
      const at = kit.clock.now() + DAY;
      // In days, from the next study day on, as a review in the app gives them.
      const days = (s: CardSchedule, rating: CardRating) =>
        Math.round((cardNotBefore(answerCard(s, rating, at, FSRS), at + DAY).due - at) / DAY);
      const missed = ([1, 2, 3, 4] as const).map((r) => days(card, r));
      const again = ([1, 2, 3, 4] as const).map((r) => days(forgotten, r));
      expect(missed[0]).toBe(again[0]);
      // Hard ends the learning step here, and after Again it repeats that: 15 minutes (307).
      expect(again[1]).toBe(0);
      expect(missed[1]).toBeGreaterThanOrEqual(1);
      expect(missed[1]).toBeLessThanOrEqual(3);
      expect(Math.abs(missed[2]! - again[2]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(missed[3]! - again[3]!)).toBeLessThanOrEqual(2);
      // The memory after Good is the same one, not only the date.
      const after = (s: CardSchedule) => answerCard(s, 3, at, FSRS);
      expect(after(card).stability).toBeCloseTo(after(forgotten).stability, 3);
      expect(after(card).difficulty).toBeCloseTo(after(forgotten).difficulty, 5);
      await kit.repo.rebuild();
      expect(await schedule()).toEqual(card);
    });

    it.each(WAITS)("a miss %i days after the mark: one Good on Review, a few days", async (n) => {
      const { kit } = await missedAfter(n);
      const days = await goodSends(kit);
      expect(days).toBeGreaterThan(1);
      expect(days).toBeLessThan(6);
    });

    it.each(WAITS)("a miss %i days after the mark: the word is not known", async (n) => {
      const { kit, forgotten } = await missedAfter(n);
      for (const day of [0, 1]) {
        if (day) nextDay(kit);
        const word = (await kit.repo.word("nl", "huis"))!;
        expect(word.state).toBe("learning");
        // Never remembered better than a word that was forgotten today.
        const { pKnown } = classifyCard(
          scheduleMemory(forgotten, paramsDecay(DEFAULT_FSRS_PARAMS)),
          kit.clock.now(),
        );
        expect(word.pKnown).toBeLessThanOrEqual(pKnown);
      }
    });

    it("without a miss one Good still sends it weeks away", async () => {
      const kit = await setup({ events: fromToday() });
      await marked(DAY0 + 2 * DAY, [kit]);
      await answerRef(kit, ref.known("huis"), true);
      expect(await goodSends(kit)).toBeGreaterThan(20);
    });

    it("an answer on another device before the miss came in keeps its memory", async () => {
      const a = await setup({ events: fromToday(), deviceId: "a" });
      const b = await setup({ starter: [], deviceId: "b" });
      await marked(DAY0 + 2 * DAY, [a, b]);
      await look(a);
      await sync(a, b);
      await a.services.answerReview(7000, 3, 1000);
      const { schedule } = (await a.repo.nativeCard("nl", 7000))!.card;
      b.clock.set(b.clock.now() + HOUR);
      await answerRef(b, ref.known("huis"), false);
      await sync(a, b);
      for (const { repo } of [a, b])
        expect((await repo.nativeCard("nl", 7000))!.card.schedule).toEqual(schedule);
    });

    it("a right check leaves the card where the mark put it", async () => {
      const kit = await setup({ events: fromToday() });
      await marked(DAY0 + 2 * DAY, [kit]);
      const before = await dueOf(kit);
      await answerRef(kit, ref.known("huis"), true);
      expect(await same(kit)).toEqual(before);
    });

    it("a card due sooner keeps its date", async () => {
      const kit = await setup({ events: fromToday() });
      await marked(
        DAY0 + 2 * DAY,
        [kit],
        [cards([{ key: "huis", id: 7001, due: DAY0 + DAY + MIN }])],
      );
      const before = await dueOf(kit);
      const check = await missedCheck(kit.repo, "nl", "huis", kit.clock.now());
      await kit.repo.appendAll(check);
      expect(await same(kit)).toEqual([before[0], TOMORROW]);
    });

    it.each(["one device", "both devices"])("holds after a sync, missed on %s", async (on) => {
      const a = await setup({ events: fromToday(), deviceId: "a" });
      const b = await setup({ starter: [], deviceId: "b" });
      await marked(DAY0 + 2 * DAY, [a, b]);
      await look(a);
      await sync(a, b);
      await answerRef(b, ref.known("huis"), false);
      if (on === "both devices") {
        a.clock.set(a.clock.now() + HOUR);
        await answerRef(a, ref.known("huis"), false);
      }
      await sync(a, b);
      expect([await same(a), await same(b)]).toEqual([[TOMORROW], [TOMORROW]]);
      const [onA, onB] = await Promise.all([a, b].map(({ repo }) => repo.nativeCard("nl", 7000)));
      expect(onA!.card.schedule).toEqual(onB!.card.schedule);
    });

    it("I know it after the miss moves the card away again", async () => {
      const kit = await setup({ events: fromToday() });
      await marked(DAY0 + 2 * DAY, [kit]);
      await answerRef(kit, ref.known("huis"), false);
      const { schedule } = (await kit.repo.nativeCard("nl", 7000))!.card;
      await markNow(kit, {
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "known",
        notSooner: true,
        changes: [{ cardId: 7000, schedule: knownSchedule(schedule, kit.clock.now(), () => 0.5) }],
      });
      expect((await same(kit))[0]).toBeGreaterThan(DAY0 + 20 * DAY);
    });
  });

  it("writes the missed answer and Learning together", async () => {
    const kit = await checkDue();
    const writes: string[][] = [];
    const appendAll = kit.repo.appendAll.bind(kit.repo);
    const spy = vi.spyOn(kit.repo, "appendAll").mockImplementation((events) => {
      writes.push(events.map((e) => e.type));
      return appendAll(events);
    });
    await answerRef(kit, ref.known("gesprek"), false);
    spy.mockRestore();
    expect(writes).toContainEqual(["ExerciseAnswered", "WordStateSet"]);
  });

  it("a right check keeps the word known", async () => {
    const kit = await checkDue();
    await answerRef(kit, ref.known("gesprek"), true);
    expect(await kit.today.knownCredit("nl")).toContain("gesprek");
    expect((await look(kit)).progress.done).toBe(1);
  });

  it("a check of a word no longer marked is done, and a miss then changes nothing", async () => {
    const kit = await checkDue();
    const { total } = (await look(kit)).progress;
    const check = (await startAny(kit))!.exercises.find((e) => e.knownCheck)!;
    // "Follow your practice here".
    await markNow(kit, { type: "WordStateCleared", lang: "nl", key: "gesprek" });
    expect((await look(kit)).progress).toMatchObject({ total, done: 1 });
    await answer(kit, check, false);
    expect((await kit.repo.events()).map((e) => e.event)).not.toContainEqual(
      expect.objectContaining({ type: "WordStateSet", state: "learning" }),
    );
  });

  it("a check of a word ignored since the list was made is done", async () => {
    const kit = await checkDue();
    const { total } = (await look(kit)).progress;
    await markNow(kit, { type: "WordStateSet", lang: "nl", key: "gesprek", state: "ignored" });
    expect((await look(kit)).progress).toMatchObject({ total, done: 1 });
  });
});

describe("a listed word that comes in from Anki, answered there today", () => {
  it("is done, also when its card is due again today", async () => {
    const kit = await setup({ events: dueItems(1, DAY0) });
    expect(itemsOf((await look(kit)).plan)).toContain(ref.item("item0", "recall"));
    const answeredThere = kit.clock.now() + MIN;
    await kit.repo.append(
      cards([{ key: "item0", id: 7000, due: answeredThere + HOUR, lastReview: answeredThere }], {
        origin: "apkg",
      }),
    );
    kit.clock.set(answeredThere + MIN);
    expect((await look(kit)).progress.done).toBe(1);
  });
});
