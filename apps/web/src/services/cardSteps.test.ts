/** The learning steps of the flashcards (307), through Review, Today and the queue between them. */
import { type DayPlan, type DeckOptions, type ItemRef, DEFAULT_DECK_OPTIONS, ref } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startDayOn, topicAnswersOn } from "./todayEvents.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  cards,
  closeAll,
  dueCards,
  starterList,
  stateSet,
  todaySetup,
  topicAnswered,
  usedApp,
} from "./todayTestKit.js";

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeAll();
});

const DAY1 = DAY0 + DAY;
const DECK = "Vuurtoren::Reading";
const GRAMMAR = Array.from({ length: 6 }, (_, i) => ref.grammar("negation", i));
const newKeys = (n: number) => Array.from({ length: n }, (_, i) => `new${i}`);
/** New words with their cards, ids from 1. */
const fresh = (n: number): AppEvent => cards(newKeys(n).map((key, i) => ({ key, id: i + 1 })));
const newRefs = (n: number) => newKeys(n).map(ref.newWord);
const cardRefs = (n: number, from = 100) => Array.from({ length: n }, (_, i) => ref.card(from + i));

const listOf = (words: ItemRef[], o: { grammar?: boolean; day?: number } = {}): AppEvent => {
  const day = o.day ?? DAY0;
  const plan: DayPlan = {
    ...{ day, dayEnd: day + DAY, stop: "A1", minutes: 20, pace: 30, cardPace: 9, lessonSize: 10 },
    steps: [
      { kind: "words", items: words },
      ...(o.grammar === false
        ? []
        : [{ kind: "grammar" as const, topic: "negation", items: GRAMMAR }]),
    ],
    ...{ spread: 0, grammarSaved: 0 },
  };
  return { type: "TodayPlanned", lang: "nl", day, dayEnd: day + DAY, plan };
};
const stepsAre = (steps: Partial<DeckOptions>): AppEvent => ({
  type: "NativeDeckOptionsSet",
  lang: "nl",
  deck: DECK,
  options: { ...DEFAULT_DECK_OPTIONS, ...steps },
});
/** A day with this list, which has a grammar lesson of 6 unless `grammar` is false. */
async function withList(
  words: ItemRef[],
  events: AppEvent[],
  o: Kit & { grammar?: boolean } = {},
): Promise<TodayKit> {
  const { grammar = true, ...kit } = o;
  const made = await todaySetup({
    ...{ starter: [], topicSentences: { negation: 20 } },
    ...kit,
    events: [...usedApp(), ...events],
  });
  await made.repo.append(listOf(words, { grammar }));
  return made;
}

const look = async (kit: TodayKit) => {
  const t = (await kit.services.today())!;
  return t.counting ? (await kit.services.todayCounted(), (await kit.services.today())!) : t;
};
const stands = async (kit: TodayKit) => {
  const { progress, next } = await look(kit);
  return { done: progress.done, total: progress.total, next };
};
const LESSON = { index: 2, of: 2, left: 6, done: 0 };
const give = (kit: TodayKit, id: number, rating: 1 | 2 | 3 | 4) =>
  kit.services.answerReview(id, rating, 2000);
const queue = (kit: TodayKit) => kit.services.reviewQueue(undefined, undefined, { today: true });
const idsOf = (q: Awaited<ReturnType<typeof queue>>) => q.cards.map((c) => c.cardId);
const schedule = async (kit: TodayKit, id: number) =>
  (await kit.repo.nativeCard("nl", id))!.card.schedule!;
const lessonDone = (kit: TodayKit) =>
  kit.repo.append(topicAnswered("negation", kit.clock.now(), GRAMMAR));

describe("the buttons (206, 307)", () => {
  it("a new word: 1, 6 and 10 minutes, and days for Easy; after a Good, days for Good too", async () => {
    const kit = await withList(newRefs(1), [fresh(1)]);
    const [first] = (await queue(kit)).cards;
    expect(first!.intervals).toMatchObject({ 1: "1m", 2: "6m", 3: "10m" });
    expect(first!.intervals[4]).toMatch(/^\d+d$/);
    expect(first!.returns).toEqual({ 1: true, 2: true, 3: true, 4: false });
    await give(kit, 1, 3);
    const [second] = (await queue(kit)).cards;
    expect(second!.intervals).toMatchObject({ 1: "1m", 2: "10m" });
    expect(second!.intervals[3]).toMatch(/^\d+d$/);
    expect(second!.returns).toEqual({ 1: true, 2: true, 3: false, 4: false });
  });

  it("a known word: 10 minutes for Again, and days that grow for the others", async () => {
    const known = { key: "huis", id: 100, due: DAY0, lastReview: DAY0 - 3 * DAY, stability: 3 };
    const kit = await withList(cardRefs(1), [cards([known])]);
    const [card] = (await queue(kit)).cards;
    expect(card!.intervals[1]).toBe("10m");
    const days = ([2, 3, 4] as const).map((r) => Number(/^(\d+)d$/.exec(card!.intervals[r])![1]));
    expect(days[0]).toBeLessThanOrEqual(days[1]!);
    expect(days[1]).toBeLessThan(days[2]!);
    expect(card!.returns).toEqual({ 1: true, 2: false, 3: false, 4: false });
  });

  it("a step that passes 4:00 brings the card back with the next day, not in this one", async () => {
    const kit = await withList(newRefs(1), [fresh(1)], { now: DAY1 - 5 * MIN });
    const [card] = (await queue(kit)).cards;
    expect(card!.intervals).toMatchObject({ 1: "1m", 3: "1d" });
    expect(card!.returns).toEqual({ 1: true, 2: false, 3: false, 4: false });
    await give(kit, 1, 3);
    expect(await schedule(kit, 1)).toMatchObject({ state: 1, due: DAY1 });
  });
});

describe("a list card in a step is not done (23, 205)", () => {
  it("Continue opens it again, also after a reload, and then the lesson", async () => {
    const kit = await withList(newRefs(2), [fresh(2)]);
    expect(await stands(kit)).toEqual({ done: 0, total: 8, next: { review: 2 } });
    await give(kit, 1, 1);
    await give(kit, 2, 3);
    expect(await stands(kit)).toEqual({ done: 0, total: 8, next: { review: 2 } });
    expect(await kit.services.startToday()).toBeNull();
    // Nothing of this run is known here: the database alone says it.
    const q = await queue(kit);
    expect([idsOf(q), q.steps, q.done]).toEqual([[1, 2], 2, 0]);
    expect(await kit.services.reviewOverview()).toMatchObject({ due: 0, fresh: 0, waiting: 2 });
    await give(kit, 1, 3);
    await give(kit, 2, 3);
    expect(await stands(kit)).toEqual({ done: 1, total: 8, next: { review: 1 } });
    await give(kit, 1, 3);
    expect(await stands(kit)).toEqual({ done: 2, total: 8, next: LESSON });
    expect(await kit.services.startToday()).toMatchObject({ lesson: { index: 2 } });
  });

  it("the only card, missed five times: it is there each time", async () => {
    const kit = await withList(newRefs(1), [fresh(1)]);
    for (let i = 0; i < 5; i++) {
      await give(kit, 1, 1);
      expect(idsOf(await queue(kit))).toEqual([1]);
      expect((await stands(kit)).next).toEqual({ review: 1 });
    }
  });

  it("answers of 0.5.3, due tomorrow, stay done after the update", async () => {
    const kit = await withList(newRefs(2), [fresh(2)]);
    const old = { stability: 2, difficulty: 5, scheduledDays: 0, reps: 1, lapses: 0 };
    for (const [cardId, rating] of [
      [1, 1],
      [2, 3],
    ] as const)
      await kit.repo.append({
        ...{ type: "CardReviewed", lang: "nl", cardId, rating, at: AT_9, durationMs: 2000 },
        schedule: {
          ...old,
          state: 1,
          learningSteps: rating === 1 ? 0 : 1,
          due: DAY1,
          lastReview: AT_9,
        },
        notBefore: DAY1,
      });
    expect(await stands(kit)).toEqual({ done: 2, total: 8, next: LESSON });
    expect(await queue(kit)).toMatchObject({ cards: [], steps: 0 });
  });

  it("a list with one card in a step was begun: other minutes don't make it again", async () => {
    const kit = await withList(newRefs(2), [fresh(2)]);
    await give(kit, 1, 3);
    const before = (await look(kit)).plan;
    await kit.services.saveSettings({ minutesPerDay: 5 } as never);
    expect((await look(kit)).plan).toEqual(before);
  });

  it("Undo of the last answer of a done day opens that card again", async () => {
    const kit = await withList(newRefs(1), [fresh(1)], { grammar: false });
    await give(kit, 1, 3);
    const { reviewId } = await give(kit, 1, 3);
    expect((await look(kit)).progress.finished).toBe(true);
    await kit.services.undoReview(1, reviewId);
    const { progress, next } = await look(kit);
    expect([progress.finished, next]).toEqual([false, { review: 1 }]);
    expect(idsOf(await queue(kit))).toEqual([1]);
  });

  it("the history of the word has the minutes of its step, and then its days", async () => {
    const kit = await withList(newRefs(1), [fresh(1)]);
    for (const rating of [1, 3, 3] as const) {
      await give(kit, 1, rating);
      kit.clock.set(kit.clock.now() + MIN);
    }
    const { native } = await kit.services.inspectWord("new0");
    expect(native!.reviews!.map((r) => [r.rating, r.interval])).toEqual([
      [3, expect.stringMatching(/^\d+d$/)],
      [3, "10m"],
      [1, "1m"],
    ]);
  });

  it("a word ignored in its step holds nothing up", async () => {
    const kit = await withList(newRefs(2), [fresh(2)]);
    await give(kit, 1, 1);
    await kit.repo.append(stateSet("new0", "ignored"));
    await give(kit, 2, 4);
    expect((await stands(kit)).next).toEqual(LESSON);
  });
});

describe("a step longer than 20 minutes", () => {
  it("lets the lesson open and the day end, and the card comes in Review when it is due", async () => {
    const kit = await withList(newRefs(1), [fresh(1), stepsAre({ learningSteps: [1, 25] })]);
    await give(kit, 1, 3);
    expect(await stands(kit)).toEqual({ done: 1, total: 7, next: LESSON });
    expect(await queue(kit)).toMatchObject({ cards: [], steps: 0, nextDue: AT_9 + 25 * MIN });
    await lessonDone(kit);
    expect((await look(kit)).progress.finished).toBe(true);
    kit.clock.set(AT_9 + 25 * MIN);
    expect(idsOf(await kit.services.reviewQueue())).toEqual([1]);
    expect((await look(kit)).progress.finished).toBe(true);
  });

  it("a miss there, back at its short step, does not open the done day again", async () => {
    const kit = await withList(newRefs(1), [fresh(1), stepsAre({ learningSteps: [1, 25] })]);
    await give(kit, 1, 3);
    await lessonDone(kit);
    expect((await look(kit)).progress.finished).toBe(true);
    kit.clock.set(AT_9 + 25 * MIN);
    await give(kit, 1, 1);
    expect((await look(kit)).progress.finished).toBe(true);
    expect(idsOf(await kit.services.reviewQueue())).toEqual([1]);
  });
});

describe("a done day stays done (244)", () => {
  it("a blank missed in the reader, also when its card is missed in Review after that", async () => {
    const kit = await withList(cardRefs(1), [dueCards(1)], { grammar: false });
    expect(await kit.cloze("card0", false, false)).toBe(true);
    expect((await look(kit)).progress.finished).toBe(true);
    expect(await kit.services.reviewOverview()).toMatchObject({ waiting: 1 });
    kit.clock.set(AT_9 + 10 * MIN);
    expect(idsOf(await kit.services.reviewQueue())).toEqual([100]);
    await give(kit, 100, 1);
    expect((await look(kit)).progress.finished).toBe(true);
    expect(idsOf(await kit.services.reviewQueue())).toEqual([100]);
  });

  it("Learn 10 more, left with a card in a step: Review has it, and the run brings its own only", async () => {
    const kit = await withList(newRefs(1), [fresh(1)], {
      grammar: false,
      starter: starterList(1, 30),
    });
    await give(kit, 1, 4);
    const ids = await kit.services.moreNewCards();
    expect(ids).toHaveLength(10);
    const run = (of = ids) => kit.services.reviewQueue({ kind: "new", count: of.length, ids: of });
    for (const id of ids.slice(1)) await give(kit, id, 4);
    await give(kit, ids[0]!, 1);
    expect(idsOf(await run())).toEqual([ids[0]]);
    expect(idsOf(await run(ids.slice(1)))).toEqual([]);
    expect((await look(kit)).progress.finished).toBe(true);
    expect(await kit.services.reviewOverview()).toMatchObject({ waiting: 1 });
    expect(idsOf(await kit.services.reviewQueue())).toEqual([ids[0]]);
  });
});

it("Words' Due names the cards that its tile counts, those in a step too", async () => {
  const kit = await withList(newRefs(3), [fresh(3)]);
  await give(kit, 1, 3);
  const { due, fresh: left, waiting } = await kit.services.reviewOverview();
  expect([due, left, waiting]).toEqual([0, 2, 1]);
  expect((await kit.todayWords()).map((w) => w.key).sort()).toEqual(["new0", "new1", "new2"]);
});

it("the first round ends when its cards have left their steps, then its exercises come", async () => {
  const kit = await withList(newRefs(30), [fresh(30)], { settings: { mixRounds: true } });
  expect((await stands(kit)).next).toEqual({ review: 15 });
  for (const id of idsOf(await queue(kit))) await give(kit, id, id === 1 ? 1 : 4);
  expect((await stands(kit)).next).toEqual({ review: 1 });
  const q = await queue(kit);
  expect([idsOf(q), q.done]).toEqual([[1], 14]);
  await give(kit, 1, 4);
  expect((await stands(kit)).next).toMatchObject({ index: 2, left: 6 });
});

it("20 cards of the list are one repair, also with 5 in a step and after 60 answers (306)", async () => {
  const events = [
    ...startDayOn(DAY0 - 60 * DAY),
    ...topicAnswersOn("negation", 10, DAY0 - 17 * DAY),
    dueCards(40),
  ];
  const kit = await todaySetup({ starter: [], events });
  await kit.repo.append(listOf(cardRefs(40)));
  const stage = async () => (await kit.services.weather())!.stage;
  const before = await stage();
  for (let i = 0; i < 20; i++) await give(kit, 100 + i, i < 5 ? 1 : 3);
  expect(await stage()).toBe(before - 1);
  for (let i = 0; i < 40; i++) await give(kit, 100 + (i % 5), 1);
  expect(await stage()).toBe(before - 1);
});

it("one time zone to the west, a card in a step comes back all the same", async () => {
  vi.stubEnv("TZ", "Europe/Amsterdam");
  const day = new Date(2026, 5, 18, 4).getTime();
  const kit = await todaySetup({
    ...{ starter: [], now: day + 6 * HOUR },
    events: [...usedApp(day - DAY), fresh(1)],
  });
  await kit.repo.append(listOf(newRefs(1), { day, grammar: false }));
  vi.stubEnv("TZ", "Europe/London");
  await give(kit, 1, 3);
  expect((await look(kit)).next).toEqual({ review: 1 });
  expect(idsOf(await queue(kit))).toEqual([1]);
});

describe("nobody gets stuck, the number never goes up, and what is done stays done", () => {
  const STEPS: Partial<DeckOptions>[] = [
    {},
    { learningSteps: [1, 25], relearningSteps: [30] },
    { learningSteps: [30], relearningSteps: [5, 15] },
    { learningSteps: [1, 10, 20], relearningSteps: [] },
  ];
  it.each(STEPS.flatMap((s, i) => [false, true].map((mixRounds) => [i, mixRounds, s] as const)))(
    "steps %i, rounds %s",
    async (seed, mixRounds, steps) => {
      let x = seed * 7919 + (mixRounds ? 13 : 1);
      const random = () => (x = (x * 48271) % 2147483647) / 2147483647;
      const kit = await withList(
        [...cardRefs(20), ...newRefs(12)],
        [dueCards(20), fresh(12), stepsAre(steps)],
        { settings: { mixRounds } },
      );
      let [total, done] = [Infinity, 0];
      for (let answers = 0; ; answers++) {
        expect(answers).toBeLessThan(400);
        const { progress, next } = await look(kit);
        expect(progress.total).toBeLessThanOrEqual(total);
        expect(progress.done).toBeGreaterThanOrEqual(done);
        ({ total, done } = progress);
        if (!next) break;
        if ("review" in next) {
          const q = await queue(kit);
          // What Continue opens has a card to show now.
          expect(q.cards.length).toBeGreaterThan(0);
          const r = random();
          await give(kit, q.cards[0]!.cardId, r < 0.35 ? 1 : r < 0.45 ? 2 : r < 0.95 ? 3 : 4);
        } else {
          expect(await kit.services.startToday()).not.toBeNull();
          await lessonDone(kit);
        }
        kit.clock.set(kit.clock.now() + Math.round(random() * 40_000));
      }
      expect((await look(kit)).progress.finished).toBe(true);
      kit.clock.set(DAY1 + 5 * HOUR);
      expect((await kit.services.today())!.plan.day).toBe(DAY1);
    },
    30_000,
  );
});
