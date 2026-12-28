/** Tomorrow's count (S56b): what it says is what tomorrow's list holds. */
import { type DayPlan, type ItemRef, UNGRADED, nextStudyDayStart, ref } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GRAMMAR_LEVELS } from "./grammarLevels.js";
import { D1, D2, startDayOn } from "./todayEvents.js";
import {
  DAY,
  HOUR,
  type Kit,
  type TodayKit,
  answer,
  answerRef,
  answered,
  bare,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  memoryStorage,
  plansMade,
  refsOf,
  scheduleDue,
  stateSet,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";
import { rememberServerExamples } from "./topicSentences.js";

afterEach(async () => {
  await closeAll();
  vi.unstubAllEnvs();
  localStorage.clear();
});

const setup = (o: Kit = {}) =>
  todaySetup({ starter: [], ...o, events: [...usedApp(), ...(o.events ?? [])] });

/** Words due today, tomorrow and later, with and without a card, and two marked I know it. */
const mixedDue = (): AppEvent[] => [
  ...startDayOn(D1),
  dueCards(8),
  cards([0, 1, 2, 3, 4].map((i) => ({ key: `morgen${i}`, id: 200 + i, due: D2 + i * HOUR }))),
  cards([{ key: "later", id: 300, due: D2 + 5 * DAY }]),
  ...dueItems(4, D1 - DAY),
  ...dueItems(3, D2 + HOUR, ["straks0", "straks1", "straks2"]),
  stateSet("bekend0", "known"),
  stateSet("bekend1", "known"),
];

/** The words that come back in a plan: no new word and no check of a marked one. */
const comeBack = (plan: DayPlan): ItemRef[] =>
  plan.steps
    .filter((s) => s.kind === "words")
    .flatMap((s) => s.items)
    .filter((r) => !r.startsWith("n:") && !r.startsWith("k:"));

/** What tomorrow's Today counts of the words that come back, at `hour` hours after 4:00. */
async function countOfTomorrow(kit: TodayKit, hour = 5): Promise<number> {
  kit.clock.set(nextStudyDayStart(kit.clock.now()) + hour * HOUR);
  return comeBack((await kit.services.today())!.plan).length;
}

const doList = async (kit: TodayKit) => {
  for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
};

describe("Tomorrow's count", () => {
  it("equals tomorrow's Today with no answers in between", async () => {
    const kit = await setup({ now: D1 + 20 * HOUR, events: mixedDue() });
    const t = (await kit.services.tomorrowDue())!;
    // The story of tomorrow is not here yet, so nothing is said about it.
    expect(t).toEqual({ items: t.items });
    expect(t.items).toBeGreaterThan(8);
    expect(await countOfTomorrow(kit)).toBe(t.items);
  });

  it("counts no check of a marked word", async () => {
    const kit = await setup({ now: D1 + 20 * HOUR, events: mixedDue() });
    for (const key of ["vink0", "vink1", "vink2"]) await kit.repo.append(stateSet(key, "known"));
    const said = (await kit.services.tomorrowDue())!.items;
    kit.clock.set(D2 + 5 * HOUR);
    const { plan } = (await kit.services.today())!;
    expect(refsOf(plan, "k")).not.toEqual([]);
    expect(said).toBe(comeBack(plan).length);
  });

  it("holds no more than the minutes of the day", async () => {
    const kit = await setup({
      now: D1 + 20 * HOUR,
      events: [dueCards(35)],
      settings: { minutesPerDay: 5 },
    });
    // 300 seconds of flashcards of 9 seconds.
    expect((await kit.services.tomorrowDue())!.items).toBe(33);
    expect(await countOfTomorrow(kit)).toBe(33);
  });

  it("follows the answers of the list", async () => {
    const kit = await setup({ now: D1 + 5 * HOUR, events: mixedDue() });
    const before = (await kit.services.tomorrowDue())!.items;
    await doList(kit);
    const after = (await kit.services.tomorrowDue())!.items;
    expect(after).toBeLessThan(before);
    expect(await countOfTomorrow(kit)).toBe(after);
  });

  it("follows the answers of more due words", async () => {
    const kit = await setup({
      now: D1 + 5 * HOUR,
      events: [dueCards(38)],
      settings: { minutesPerDay: 5 },
    });
    await doList(kit);
    const before = (await kit.services.tomorrowDue())!.items;
    expect(before).toBe(5);
    const lesson = await kit.services.startMoreDue();
    for (const e of lesson) if (!UNGRADED.has(e.kind)) await answer(kit, e);
    expect((await kit.services.tomorrowDue())!.items).toBe(0);
    expect(await countOfTomorrow(kit)).toBe(0);
  });

  it("ten more words count for tomorrow", async () => {
    const kit = await todaySetup({ now: D1 + 5 * HOUR, events: [...usedApp(), ...mixedDue()] });
    const before = (await kit.services.tomorrowDue())!.items;
    for (const e of await kit.services.startMoreWords())
      if (!UNGRADED.has(e.kind)) await answer(kit, e);
    const after = (await kit.services.tomorrowDue())!.items;
    expect(after).toBeGreaterThan(before);
    expect(await countOfTomorrow(kit)).toBe(after);
  });

  it("leaves out a word that this device can't ask, as Today does", async () => {
    const mute = ["stil0", "stil1"];
    const kit = await setup({
      now: D1 + 20 * HOUR,
      events: [...dueItems(2, D1 - DAY, mute), ...dueItems(3, D1 - DAY)],
      practice: bare(mute),
    });
    expect((await kit.services.tomorrowDue())!.items).toBe(3);
    kit.clock.set(D2 + 5 * HOUR);
    expect((await kit.services.today())!.progress.total).toBe(3);
  });

  it("a voice changes nothing: every word that comes back is a flashcard, which needs English", async () => {
    const mute = ["stil0", "stil1"];
    const count = async (noVoice: boolean) => {
      const kit = await setup({
        now: D1 + 20 * HOUR,
        events: [...dueItems(2, D1 - DAY, mute), ...dueItems(3, D1 - DAY)],
        practice: { ...bare(mute), canHear: async () => true },
      });
      await kit.services.today({ noVoice });
      return (await kit.services.tomorrowDue())!.items;
    };
    expect([await count(false), await count(true)]).toEqual([3, 3]);
  });

  it("counts no place for a sentence, and no word that is not due", async () => {
    // Remembered on two days and not due, so it can have a sentence.
    const ready = [12, 10].map((ago, i): AppEvent => {
      const at = D1 - ago * DAY;
      const schedule = scheduleDue(D2 + 30 * DAY, at);
      const previous = scheduleDue(D2 + 30 * DAY, D1 - 12 * DAY);
      return {
        type: "CardReviewed",
        lang: "nl",
        ...{ cardId: 400, rating: 3, at, durationMs: 3000, schedule },
        ...(i > 0 ? { previous } : {}),
      };
    });
    const kit = await setup({
      now: D1 + 20 * HOUR,
      events: [cards([{ key: "w1", id: 400 }]), ...ready, dueCards(2)],
    });
    expect((await kit.services.tomorrowDue())!.items).toBe(2);
    kit.clock.set(D2 + 5 * HOUR);
    const { plan } = (await kit.services.today())!;
    expect(plan.steps.map((s) => s.kind)).toEqual(["words", "sentences"]);
    expect(comeBack(plan)).toEqual([100, 101].map(ref.card));
  });

  it("waits for the English of a word that the server is asked about", async () => {
    const kit = await setup({
      now: D1 + 20 * HOUR,
      events: dueItems(3, D1 - DAY),
      practice: { canHear: async () => false },
      gloss: async (lemmas) => {
        await new Promise((done) => setTimeout(done, 20));
        return Object.fromEntries(
          lemmas.map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: null }]]),
        );
      },
    });
    expect((await kit.services.tomorrowDue())!.items).toBe(3);
  });

  const topics = Object.fromEntries(Object.keys(GRAMMAR_LEVELS).map((id) => [id, 40]));
  const busy = (o: Kit) =>
    setup({
      now: D1 + 20 * HOUR,
      events: [dueCards(90)],
      settings: { minutesPerDay: 10 },
      ...o,
    });

  it("says no more than tomorrow holds when its grammar is not counted yet", async () => {
    const kit = await busy({ serverCounts: topics });
    const said = (await kit.services.tomorrowDue())!.items;
    kit.clock.set(D2 + 5 * HOUR);
    await kit.services.today();
    await kit.services.todayCounted?.();
    const { plan } = (await kit.services.today())!;
    expect(plan.steps.some((s) => s.kind === "grammar")).toBe(true);
    expect(said).toBe(comeBack(plan).length);
  });

  it("leaves the places of the grammar out when every topic is counted", async () => {
    const counted = await busy({ topicCounts: topics });
    const said = (await counted.services.tomorrowDue())!.items;
    expect(said).toBeLessThan(66);
    expect(await countOfTomorrow(counted)).toBe(said);
  });

  it("gives no places to grammar that was counted and has no sentences", async () => {
    const none = Object.fromEntries(Object.keys(topics).map((id) => [id, 0]));
    const kit = await busy({ topicCounts: none, serverCounts: {} });
    // 600 seconds of flashcards of 9 seconds.
    expect((await kit.services.tomorrowDue())!.items).toBe(66);
  });

  it.each([10, 20, 45] as const)(
    "says exactly tomorrow's list without a server, at %i minutes",
    async (minutesPerDay) => {
      const kit = await setup({
        now: D1 + 20 * HOUR,
        events: [dueCards(90)],
        settings: { minutesPerDay },
        offline: true,
      });
      const said = (await kit.services.tomorrowDue())!.items;
      expect(await countOfTomorrow(kit)).toBe(said);
    },
  );

  it("takes a topic as counted once the server was asked about it", async () => {
    const topic = "word-order-v2";
    const storage = memoryStorage();
    const kit = await setup({ storage });
    // This device has reached the server before.
    rememberServerExamples(storage, "perfect-tense", { count: 0, capped: false }, D1);
    expect(kit.practice.topicCounted(topic)).toBe(false);
    rememberServerExamples(storage, topic, { count: 0, capped: false }, D1);
    expect(kit.practice.topicCounted(topic)).toBe(true);
  });

  it("counts a word once when two of its skills are due", async () => {
    const keys = ["een", "twee", "drie"];
    const other = dueItems(3, D1 - DAY + HOUR, keys).map(
      (e) =>
        ({
          ...e,
          skill: "recognition",
          state: { ...(e as { state: object }).state, skill: "recognition" },
        }) as AppEvent,
    );
    const kit = await setup({
      now: D1 + 20 * HOUR,
      events: [...dueItems(3, D1 - DAY, keys), ...other],
    });
    expect((await kit.services.tomorrowDue())!.items).toBe(3);
  });

  it("asking writes nothing and leaves today's list as it was", async () => {
    const kit = await setup({ now: D1 + 20 * HOUR, events: mixedDue() });
    const before = await kit.services.today();
    const seq = (await kit.repo.head()).seq;
    await kit.services.tomorrowDue();
    expect((await kit.repo.head()).seq).toBe(seq);
    expect(await plansMade(kit.repo)).toHaveLength(1);
    expect(await kit.services.today()).toEqual(before);
  });

  it("words in Anki: no number", async () => {
    const kit = await setup({ profile: { mode: "connected" } });
    expect(await kit.services.tomorrowDue()).toBeNull();
  });

  it.each([
    ["at 23:30", [2026, 5, 18, 23, 30], [2026, 5, 19]],
    ["at 3:30", [2026, 5, 19, 3, 30], [2026, 5, 19]],
    ["on the evening before summer time", [2027, 2, 27, 23, 30], [2027, 2, 28]],
    ["in the night summer time starts", [2027, 2, 28, 3, 30], [2027, 2, 28]],
    ["on the evening before winter time", [2026, 9, 24, 23, 30], [2026, 9, 25]],
    ["in the night winter time starts", [2026, 9, 25, 3, 30], [2026, 9, 25]],
  ] as const)("tomorrow starts at 4:00, %s", async (_name, at, [year, month, date]) => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    const now = new Date(at[0], at[1], at[2], at[3], at[4]).getTime();
    // Tomorrow is the study day from 4:00 on `date` to 4:00 the day after.
    const end = new Date(year, month, date + 1, 4).getTime();
    const due = (key: string, when: number) => answered(key, now - 3 * DAY, { due: when });
    const kit = await todaySetup({
      now,
      starter: [],
      events: [...usedApp(now - DAY), due("vroeg", end - HOUR / 2), due("laat", end + HOUR / 2)],
    });
    expect((await kit.services.tomorrowDue())!.items).toBe(1);
    kit.clock.set(new Date(year, month, date, 4, 1).getTime());
    expect(comeBack((await kit.services.today())!.plan)).toEqual([ref.item("vroeg", "recall")]);
  });
});
