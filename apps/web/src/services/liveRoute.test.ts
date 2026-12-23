/** The route as the screens and the day's list get it (spec S33 to S38). */
import {
  type StarterWord,
  starterBand,
  starterDeck,
  starterKey,
  starterLevelOfRank,
} from "@app/anki";
import type { StopLevel } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";
import { loadStarterWords } from "./starterWords.js";
import { goalTopics } from "./liveRoute.js";
import { firstLevelOf } from "./startStop.js";
import { topicOrder } from "./topicOrder.js";
import { jumpedAndFinished, seen, startDayOn, textOf } from "./todayEvents.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  answered,
  cards,
  closeAll,
  memoryStorage,
  plansMade,
  refsOf,
  saved,
  starterList,
  sync,
  todaySetup,
  topicAnswered,
} from "./todayTestKit.js";

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeAll();
});

const LEVELS = ["A1", "A2", "B1", "B2"] as const;
/** Ten words of each level, so a part of the words goal is 8 words. */
const SHORT = [1, 1001, 2001, 3501].flatMap((from) => starterList(from, from + 9));
const FIRST = { A1: 1, A2: 1001, B1: 2001, B2: 3501 };

/** The first `n` words of a level answered right on two days, in an exercise of this kind. */
const right = (level: StopLevel, n: number, kind = "cloze-typed"): AppEvent[] =>
  [3, 2].flatMap((ago) =>
    Array.from({ length: n }, (_, i) =>
      answered(`w${FIRST[level] + i}`, DAY0 - ago * DAY + i * 1000, { kind, due: DAY0 + 90 * DAY }),
    ),
  );
const mastered = (topics: readonly string[]): AppEvent[] =>
  topics.flatMap((t, n) =>
    Array.from({ length: 10 }, (_, i) => topicAnswered(t, DAY0 - 2 * DAY + n * HOUR + i * MIN)),
  );
/** A text of a level with `words` words, read to the end. */
const readAt = (level: StopLevel, words: number, id = `text-${level}`): AppEvent[] => [
  ...textOf(id, words * "woord ".length),
  { type: "TextMetaUpdated", textId: id, patch: { level } },
  ...seen(id, [[0, words * "woord ".length]], DAY0 - DAY),
];
const READ = { A1: 2000, A2: 5000, B1: 10000, B2: 20000 };
/** Everything the three goals of a stop ask. */
const goalsOf = (stop: StopLevel): AppEvent[] => [
  ...LEVELS.slice(0, LEVELS.indexOf(stop) + 1).flatMap((l) => right(l, 8)),
  ...mastered(goalTopics(stop)),
  ...readAt(stop, READ[stop]),
];
/** The starter levels of a stop, by the rank of their first word. */
const LEVEL_FROM = { A1: [1, 501], A2: [1001, 1501], B1: [2001, 2501, 3001] };
const B2_FROM = [3501, 4001, 4501];
const levelsFrom = (stop: StopLevel) => (stop === "B2" ? B2_FROM : LEVEL_FROM[stop]);
/** The word of each level of a stop that was started. */
const begun = (stop: StopLevel) => levelsFrom(stop).map((from) => from + 99);
/** The cards of a stop's list: one word begun in each level, and `left` never practiced. */
const listOf = (stop: StopLevel, left: number): StarterWord[] => [
  ...begun(stop).flatMap((rank) => starterList(rank, rank)),
  ...starterList(levelsFrom(stop)[0]! + 200, levelsFrom(stop)[0]! + 199 + left),
];
const NEXT = { A1: "A2", A2: "B1", B1: "B2" } as const;

/** A learner who started at `place`, with 12 words of its list and of the next one left. */
async function setup({
  place,
  goalsDone,
  listLeft = 12,
  list = SHORT,
  ...o
}: Kit & { place: StopLevel; goalsDone?: StopLevel; listLeft?: number; list?: typeof SHORT }) {
  const next = place === "B2" ? [] : listOf(NEXT[place], 12);
  return todaySetup({
    starter: [...listOf(place, listLeft), ...next],
    topicCounts: Object.fromEntries(LEVELS.flatMap(goalTopics).map((t) => [t, 20])),
    ...o,
    profile: { starterFrom: firstLevelOf(place), ...o.profile },
    events: [
      ...startDayOn(DAY0 - 30 * DAY),
      ...begun(place).map((n) => answered(`w${n}`, DAY0 - 5 * DAY, { due: DAY0 + 90 * DAY })),
      ...(goalsDone ? goalsOf(goalsDone) : []),
      ...(o.events ?? []),
    ],
    deps: { starterWords: async () => list, ...o.deps },
    practice: { starter: { words: async () => list, stop: async () => place } },
  });
}
const written = async ({ repo }: Pick<TodayKit, "repo">, type: AppEvent["type"]) =>
  (await repo.events()).filter((e) => e.event.type === type);
const statuses = async ({ services }: TodayKit) =>
  (await services.route()).state.stops.map((s) => s.status);
const NEXT_DAY = AT_9 + DAY;

describe("the goals", () => {
  it("come from the learner's words", async () => {
    const { services } = await setup({
      place: "A2",
      list: starterList(1, 4930),
      events: [...right("A2", 512, "meaning-choice"), ...right("A1", 690, "scramble")],
    });
    const { words } = (await services.route()).current;
    expect(words!.parts.map((p) => [p.level, p.rung, p.have, p.need])).toEqual([
      ["A2", 1, 512, 800],
      ["A1", 2, 690, 800],
    ]);
    expect(words).toMatchObject({ have: 1202, need: 1600 });
  });

  it("a word right at Understand on one day does not count, on two days it does", async () => {
    const twice = right("A1", 1, "meaning-choice");
    const one = await setup({ place: "A1", events: twice.slice(1) });
    expect((await one.services.route()).current.words!.have).toBe(0);
    const two = await setup({ place: "A1", events: twice });
    expect((await two.services.route()).current.words!.have).toBe(1);
  });

  it("the grammar goal counts every topic with exercises", async () => {
    expect(LEVELS.map((l) => goalTopics(l).length)).toEqual([13, 17, 18, 5]);
    const { services } = await setup({
      place: "A2",
      events: mastered([...goalTopics("A2").slice(0, 9), ...goalTopics("A1").slice(0, 2)]),
    });
    expect((await services.route()).current.grammar).toEqual({ have: 9, need: 17 });
  });

  it("the reading goal counts words read and ignores lookups and a jump to the end", async () => {
    const { services } = await setup({
      place: "A2",
      events: [
        {
          type: "TextImported",
          textId: "story",
          title: "De kat van iedereen",
          lang: "nl",
          source: { kind: "paste", ref: "story:de-kat-van-iedereen" },
          content: "woord ".repeat(100),
        },
        ...seen("story", [[0, 300]], DAY0 - DAY),
        ...Array.from({ length: 40 }, (_, i): AppEvent => {
          return { type: "WordLookedUp", lang: "nl", key: `k${i}`, textId: "story" };
        }),
        ...textOf("jumped", 6000),
        ...jumpedAndFinished("jumped", DAY0 - DAY),
        ...readAt("B1", 700),
      ],
    });
    expect((await services.route()).current.reading).toEqual({ have: 50, need: 5000 });
  });

  it("a learner at the start: nothing done, nothing written", async () => {
    const kit = await setup({ place: "A1" });
    const v = await kit.services.route();
    expect(v).toMatchObject({ sheet: null, listUsedUp: false, times: null });
    expect(v.state).toMatchObject({ place: "A1", start: "A1" });
    expect(v.current).toBe(v.state.stops[0]!.goals);
    expect(await statuses(kit)).toEqual(["current", "later", "later", "later"]);
    expect(await written(kit, "RouteStopReached")).toEqual([]);
  });
});

describe("a stop is reached", () => {
  it("once, you stay, and the sheet waits", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    const v = await kit.services.route();
    expect(await kit.services.route()).toEqual(v);
    expect((await written(kit, "RouteStopReached")).map((e) => e.event)).toEqual([
      { type: "RouteStopReached", lang: "nl", stop: "A2", at: AT_9 },
    ]);
    expect([v.state.place, v.state.stops[1]!.reachedAt, v.sheet]).toEqual(["A2", AT_9, "A2"]);
    expect(await statuses(kit)).toEqual(["skipped", "current", "open", "later"]);
  });

  it("once when two screens ask at the same moment", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => kit.services.route()));
    expect([b, c]).toEqual([a, a]);
    expect(await written(kit, "RouteStopReached")).toHaveLength(1);
  });

  it("and stays so when a goal drops, without another event", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    await kit.services.route();
    await kit.repo.append({ type: "ReadingReset", textId: "text-A2" });
    kit.clock.set(NEXT_DAY);
    const v = await kit.services.route();
    expect([v.current.done, v.current.reading.have]).toEqual([false, 0]);
    expect(v.state.stops[1]!.reachedAt).toBe(AT_9);
    expect(await statuses(kit)).toEqual(["skipped", "current", "open", "later"]);
    // Done a second time.
    await kit.repo.appendAll(readAt("A2", 5000, "again"));
    await kit.services.route();
    expect(await written(kit, "RouteStopReached")).toHaveLength(1);
    // The next stop is open, so the way on is too.
    await kit.repo.append({ type: "ReadingReset", textId: "again" });
    await kit.services.moveOn("A2");
    expect((await kit.services.route()).state.place).toBe("B1");
  });

  it("two devices write it once each at most, also after a sync and a rebuild", async () => {
    const a = await setup({ deviceId: "a", place: "A2", goalsDone: "A2" });
    const b = await setup({ deviceId: "b", place: "A2", goalsDone: "A2", now: NEXT_DAY });
    await Promise.all([a.services.route(), b.services.route()]);
    for (let i = 0; i < 2; i++) {
      await sync(a, b);
      for (const kit of [a, b]) {
        expect((await kit.services.route()).state.stops[1]!.reachedAt).toBe(AT_9);
        await kit.repo.rebuild();
        expect((await kit.services.route()).state.stops[1]!.reachedAt).toBe(AT_9);
      }
    }
    for (const kit of [a, b]) expect(await written(kit, "RouteStopReached")).toHaveLength(2);
  });

  it("not before this device is ready: its first sync may bring the event", async () => {
    let ready = false;
    const kit = await setup({
      place: "A2",
      goalsDone: "A2",
      deps: { starterWords: async () => SHORT, ready: async () => ready },
    });
    expect((await kit.services.route()).sheet).toBeNull();
    expect(await written(kit, "RouteStopReached")).toEqual([]);
    ready = true;
    expect((await kit.services.route()).sheet).toBe("A2");
  });

  it("a stop below the start is not reached, whatever the learner knows", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A1" });
    expect(await statuses(kit)).toEqual(["skipped", "current", "later", "later"]);
    expect(await written(kit, "RouteStopReached")).toEqual([]);
  });

  it("the sheet shows once per stop across devices", async () => {
    const a = await setup({ deviceId: "a", place: "A2", goalsDone: "A2" });
    const b = await setup({ deviceId: "b", place: "A2", goalsDone: "A2" });
    expect((await a.services.route()).sheet).toBe("A2");
    await Promise.all([a.services.sheetSeen("A2"), a.services.sheetSeen("A2")]);
    expect((await a.services.route()).sheet).toBeNull();
    await sync(a, b);
    expect((await b.services.route()).sheet).toBeNull();
    await b.services.sheetSeen("A2");
    expect(await written(b, "RouteStopSheetSeen")).toHaveLength(1);
  });
});

describe("moving on", () => {
  it("needs a used-up list or the goals", async () => {
    const early = await setup({ place: "A2" });
    await expect(early.services.moveOn("A2")).rejects.toThrow();
    expect(await written(early, "RouteMovedOn")).toEqual([]);
    const usedUp = await setup({ place: "A2", listLeft: 0 });
    expect((await usedUp.services.route()).listUsedUp).toBe(true);
    await usedUp.services.moveOn("A2");
    expect((await written(usedUp, "RouteMovedOn")).map((e) => e.event)).toEqual([
      { type: "RouteMovedOn", lang: "nl", from: "A2", to: "B1", at: AT_9 },
    ]);
    const done = await setup({ place: "A2", goalsDone: "A2" });
    await done.services.moveOn("A2");
    const { state, sheet } = await done.services.route();
    expect([state.place, state.stops[1]!.status, sheet]).toEqual(["B1", "reached", null]);
  });

  it("happens once, and only from the place", async () => {
    const kit = await setup({ place: "A2", listLeft: 0 });
    await expect(kit.services.moveOn("B1")).rejects.toThrow();
    await Promise.all([kit.services.moveOn("A2"), kit.services.moveOn("A2")]);
    await kit.services.moveOn("A2");
    expect(await written(kit, "RouteMovedOn")).toHaveLength(1);
  });

  it("not after the last stop", async () => {
    const kit = await setup({ place: "B2", listLeft: 0, goalsDone: "B2" });
    expect(await kit.services.route()).toMatchObject({ listUsedUp: false, sheet: "B2" });
    await expect(kit.services.moveOn("B2")).rejects.toThrow();
  });

  it("a list that was never there is not used up", async () => {
    // "Not now" at the starter words.
    const none = await todaySetup({ starter: [], deps: { starterWords: async () => SHORT } });
    expect((await none.services.route()).listUsedUp).toBe(false);
    // Only the first of the two levels of A1, all of it started.
    const half = await todaySetup({
      starter: [],
      deps: { starterWords: async () => SHORT },
      events: [cards([{ key: "w1", id: 1, due: DAY0 + DAY, deck: starterDeck(1) }])],
    });
    expect((await half.services.route()).listUsedUp).toBe(false);
  });

  it("a stop left early is reached on the day its goals are done, and its topics come first", async () => {
    const kit = await setup({ place: "A2", listLeft: 0 });
    await kit.services.moveOn("A2");
    expect(await statuses(kit)).toEqual(["skipped", "left", "current", "later"]);
    const { plan } = (await kit.services.today())!;
    expect(plan.stop).toBe("B1");
    expect(plan.steps.find((s) => s.kind === "grammar")!.topic).toBe(goalTopics("A2")[0]);
    await kit.repo.appendAll(goalsOf("A2"));
    kit.clock.set(NEXT_DAY);
    const v = await kit.services.route();
    expect(v.state.stops[1]).toMatchObject({ status: "reached", reachedAt: NEXT_DAY });
    // Its sheet is not shown: the learner is past it.
    expect(v.sheet).toBeNull();
    const next = (await kit.services.today())!.plan;
    expect(next.steps.find((s) => s.kind === "grammar")!.topic).toBe(goalTopics("B1")[0]);
  });

  it("a higher start level keeps what was reached and what was left", async () => {
    const kit = await setup({ place: "A1", listLeft: 0 });
    await kit.services.moveOn("A1");
    await kit.saveProfile({ ...kit.profile(), starterFrom: firstLevelOf("B1") });
    expect(await statuses(kit)).toEqual(["left", "skipped", "current", "later"]);
    const { plan } = (await kit.services.today())!;
    expect(plan.steps.find((s) => s.kind === "grammar")!.topic).toBe(goalTopics("A1")[0]);
  });
});

describe("words in Anki", () => {
  const connected = { profile: { mode: "connected" } } as const;

  it("goals done offers the next stop and marks nothing", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2", ...connected });
    const v = await kit.services.route();
    expect([v.current.words, v.listUsedUp, v.sheet]).toEqual([null, true, null]);
    expect(await statuses(kit)).toEqual(["skipped", "current", "open", "later"]);
    await kit.services.moveOn("A2");
    expect(await statuses(kit)).toEqual(["skipped", "left", "current", "later"]);
    expect(await written(kit, "RouteStopReached")).toEqual([]);
  });

  it("no way on before Grammar and Reading are done, whatever the starter words", async () => {
    const kit = await setup({ place: "A2", listLeft: 0, ...connected });
    expect((await kit.services.route()).listUsedUp).toBe(false);
    await expect(kit.services.moveOn("A2")).rejects.toThrow();
  });
});

it("answers in the app's own services", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
  const { repo } = await setup({ place: "A2", goalsDone: "A2" });
  const services = createLiveServices(repo, {
    platform: { storage: memoryStorage(), fetch: (...a) => globalThis.fetch(...a) },
  });
  const { state, current } = await services.route();
  // The app has the real starter list, without the words of this test.
  expect([state.place, current.words]).toMatchObject(["A2", { have: 0, need: 1600 }]);
  expect([current.grammar, current.reading]).toEqual([
    { have: 17, need: 17 },
    { have: 5000, need: 5000 },
  ]);
});

describe("today's list", () => {
  const listed = async (kit: TodayKit) => (await kit.services.today())!.plan;
  const levelOf = (key: string) => starterBand(starterLevelOfRank(Number(key.slice(1))));

  it("new words stay on the place's list until you move, and follow it the next day", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    const before = await listed(kit);
    expect(new Set(refsOf(before, "n").map(levelOf))).toEqual(new Set(["A2"]));
    await kit.services.moveOn("A2");
    // Nothing is answered yet, and the list stays.
    expect(await listed(kit)).toEqual(before);
    expect(await plansMade(kit.repo)).toHaveLength(1);
    kit.clock.set(NEXT_DAY);
    const after = await listed(kit);
    expect(after.stop).toBe("B1");
    expect(levelOf(refsOf(after, "n")[0]!)).toBe("B1");
  });

  it("a list made again for new minutes keeps its stop on the day of the move", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    await listed(kit);
    await kit.services.moveOn("A2");
    await kit.services.saveSettings({ minutesPerDay: 5 });
    const again = await listed(kit);
    expect([again.minutes, again.stop]).toEqual([5, "A2"]);
    expect(refsOf(again, "n").map(levelOf)).toContain("A2");
  });

  it("a list made after the move of the day keeps the new stop", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    await kit.services.moveOn("A2");
    expect((await listed(kit)).stop).toBe("B1");
    expect((await listed(kit)).stop).toBe("B1");
    await kit.services.saveSettings({ minutesPerDay: 5 });
    expect((await listed(kit)).stop).toBe("B1");
  });

  it("a move of the day before that came late makes the list again", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    const other = await setup({
      deviceId: "b",
      place: "A2",
      goalsDone: "A2",
      now: AT_9 - DAY / 2,
    });
    await listed(kit);
    await other.services.moveOn("A2");
    await sync(kit, other);
    expect((await listed(kit)).stop).toBe("B1");
  });

  it("the words goal is the one of the place", async () => {
    const kit = await setup({ place: "A2", goalsDone: "A2" });
    await kit.services.moveOn("A2");
    expect(await kit.services.wordsGoal()).toMatchObject({ stop: "B1", label: "Words for B1" });
  });

  it("works out no goal, and asks for the place with one read", async () => {
    const asked: string[] = [];
    const kit = await setup({
      place: "A2",
      driver: (d) => ({ ...d, exec: (sql, p) => (asked.push(sql), d.exec(sql, p)) }),
    });
    const reads = (part: string) => asked.filter((s) => s.includes(part)).length;
    await kit.services.today();
    asked.length = 0;
    await kit.services.today();
    expect([reads("route_moves"), reads("route_"), reads("text_seen")]).toEqual([1, 1, 0]);
    expect(asked.some((s) => s.startsWith("INSERT"))).toBe(false);
  });
});

/** The starter card of a word, moved among the saved words by "Learn next". */
const learnNext = async ({ repo }: TodayKit, ...ranks: number[]) => {
  const fresh = await repo.nativeFresh("nl");
  await repo.append({
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "first",
    changes: ranks.map((n, i) => ({
      cardId: fresh.find((c) => c.key === `w${n}`)!.id,
      position: -(i + 1),
      suspended: false,
    })),
  });
};
const wordState = (key: string, state: "ignored" | "known"): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state,
});
const usedUp = async ({ services }: TodayKit) => (await services.route()).listUsedUp;

describe("the list of a level is used up", () => {
  it("not while its words wait among the saved ones", async () => {
    const kit = await setup({ place: "A2", listLeft: 3 });
    await learnNext(kit, 1201, 1202, 1203);
    expect(await usedUp(kit)).toBe(false);
    await expect(kit.services.moveOn("A2")).rejects.toThrow();
  });

  it("a moved word that was then ignored or known waits no more", async () => {
    const kit = await setup({ place: "A2", listLeft: 2 });
    await learnNext(kit, 1201, 1202);
    await kit.repo.appendAll([wordState("w1201", "ignored"), wordState("w1202", "known")]);
    expect(await usedUp(kit)).toBe(true);
  });

  it("not while a second meaning of one of its words waits", async () => {
    const deck = starterDeck(starterLevelOfRank(1100));
    const kit = await setup({
      place: "A2",
      listLeft: 0,
      events: [cards([{ key: "w1100~bench", id: 9000, position: -1, deck }])],
    });
    expect(await usedUp(kit)).toBe(false);
  });

  it("not while one of its words is also saved from reading", async () => {
    const kit = await setup({ place: "A2", listLeft: 1, events: [saved(["w1201"], 9000)] });
    expect(await usedUp(kit)).toBe(false);
  });
});

it("two moves on one day leave today's list as it is", async () => {
  const kit = await setup({ place: "A1", goalsDone: "A2", events: goalsOf("A1") });
  await kit.services.moveOn("A1");
  const list = (await kit.services.today())!.plan;
  expect(list.stop).toBe("A2");
  await kit.services.moveOn("A2");
  expect((await kit.services.today())!.plan).toEqual(list);
  expect(await plansMade(kit.repo)).toHaveLength(1);
});

describe("grammar after a stop was left with open topics", () => {
  /** Started at A2 and went on to B1 with every A2 topic open. */
  const movedToB1 = async (events: AppEvent[] = []) => {
    const kit = await setup({ place: "A2", listLeft: 0, events });
    await kit.services.moveOn("A2");
    return kit;
  };
  const longAgo = (events: AppEvent[]) =>
    events.map((e) => (e.type === "ExerciseAnswered" ? { ...e, at: e.at - 70 * DAY } : e));

  it("a topic of the place that is due back comes before the left stop's", async () => {
    const due = goalTopics("B1")[3]!;
    const leftIdle = goalTopics("A2")[0]!;
    const kit = await movedToB1(longAgo(mastered([due, leftIdle])));
    const { order } = await topicOrder(kit.repo, "nl", "B1", DAY0);
    expect(order.slice(0, 2)).toEqual([due, goalTopics("A2")[1]]);
    expect(order).not.toContain(leftIdle);
  });

  it("has its full share while a left stop has open topics", async () => {
    const open = await movedToB1(mastered(goalTopics("B1")));
    expect((await topicOrder(open.repo, "nl", "B1", DAY0)).allMastered).toBe(false);
    const full = await movedToB1(mastered([...goalTopics("A2"), ...goalTopics("B1")]));
    expect((await topicOrder(full.repo, "nl", "B1", DAY0)).allMastered).toBe(true);
  });

  it("the list's own stop is not listed twice after a move on its day", async () => {
    const kit = await movedToB1();
    const { order } = await topicOrder(kit.repo, "nl", "A2", DAY0);
    expect(order).toEqual(goalTopics("A2"));
  });
});

it("a text without a level counts at the place, not further on", async () => {
  const kit = await setup({
    place: "A2",
    events: [...textOf("own", 600), ...seen("own", [[0, 600]], DAY0 - DAY)],
  });
  const { stops } = (await kit.services.route()).state;
  expect(stops.map((s) => s.goals.reading.have > 0)).toEqual([true, true, false, false]);
});

it('"de or het?" takes the nouns of the place after moving on', async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
  const kit = await setup({ place: "A1", listLeft: 0 });
  await kit.services.moveOn("A1");
  const services = createLiveServices(kit.repo, {
    platform: { storage: memoryStorage(), fetch: (...a) => globalThis.fetch(...a) },
  });
  const asked = await services.startTopicPractice({
    topicId: "de-het",
    detects: ["diminutives"],
    kinds: ["gender"],
    size: 8,
  });
  const ranks = new Map((await loadStarterWords()).map((w) => [starterKey(w), w.rank]));
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((x) => starterLevelOfRank(ranks.get(x.key)!) < 3)).toEqual([]);
});

it("a stop reached ahead of a lowered start level stays reached and blocks no way on", async () => {
  const kit = await setup({ place: "B1", goalsDone: "B1", listLeft: 12 });
  await kit.services.route();
  await kit.services.sheetSeen("B1");
  await kit.saveProfile({ ...kit.profile(), starterFrom: firstLevelOf("A2") });
  // The words of A2 and the goals of B1's lower levels do not finish A2 itself.
  const early = await kit.services.route();
  expect(early.state.stops.map((s) => s.status)).toEqual([
    "skipped",
    "current",
    "reached",
    "later",
  ]);
  expect([early.sheet, early.listUsedUp]).toEqual([null, false]);
  await expect(kit.services.moveOn("A2")).rejects.toThrow();
  await kit.repo.appendAll(goalsOf("A2"));
  expect((await kit.services.route()).sheet).toBe("A2");
  await kit.services.moveOn("A2");
  const { state, sheet } = await kit.services.route();
  expect([state.place, state.stops[2]!.status, sheet]).toEqual(["B1", "current", null]);
});

describe("the way on when the list is used up", () => {
  it.each([
    [0, undefined, true],
    [0, "A2", true],
    [40, "A2", false],
    [40, undefined, false],
  ] as const)("%i words left, goals done %s: %s", async (listLeft, goalsDone, offer) => {
    expect(
      await usedUp(await setup({ place: "A2", listLeft, ...(goalsDone ? { goalsDone } : {}) })),
    ).toBe(offer);
  });

  it("is not offered for the old stop after moving on", async () => {
    const kit = await setup({ place: "A2", listLeft: 0 });
    await kit.services.moveOn("A2");
    kit.clock.set(NEXT_DAY);
    expect(await usedUp(kit)).toBe(false);
  });

  it("is not offered after B2", async () => {
    expect(await usedUp(await setup({ place: "B2", listLeft: 0 }))).toBe(false);
  });

  it("is offered with the rest of the list ignored or marked I know it", async () => {
    const kit = await setup({ place: "A2", listLeft: 2 });
    await kit.repo.append(wordState("w1201", "ignored"));
    expect(await usedUp(kit)).toBe(false);
    await kit.repo.append(wordState("w1202", "known"));
    expect(await usedUp(kit)).toBe(true);
  });

  it("does not wait for saved words that are not of the list", async () => {
    const kit = await setup({ place: "A2", listLeft: 0, events: [saved(["fiets"], 9000)] });
    expect(await usedUp(kit)).toBe(true);
  });
});
