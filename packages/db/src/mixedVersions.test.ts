/**
 * A device with 0.4.9 reads what this version writes, when both sync. The old code is in
 * test/v0.4.9 (scripts/vendor-db-0.4.9.sh).
 */
import {
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type CardRating,
  type CardSchedule,
  type ItemState,
  answerCard,
  cardNotBefore,
  nextStudyDayStart,
  ref,
  studyDayStart,
} from "@app/core";
import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { ensureStartDay } from "./today.js";
import type { AppEvent, SyncEvent, canApply } from "./types.js";

/** The card's stability after "Again" twice, as 0.4.9 computes it. */
const STABILITY = 0.59709938;
const DAY = Date.UTC(2026, 11, 14, 3);
const AT = DAY + 6 * 3_600_000;
const NOON = Date.UTC(2026, 11, 14, 12);
const OLD_NOW = DAY + 86_400_000;

// A path in a variable, so that typecheck does not follow it into the old code.
const OLD: string = "../test/v0.4.9";

/** The calls of 0.4.9 this test makes. */
type OldRepository = Pick<
  VuurtorenRepository,
  | "append"
  | "exportEvents"
  | "importEvents"
  | "rebuild"
  | "hasNewerEvents"
  | "practiceAnswers"
  | "practiceItems"
  | "setting"
  | "nativeCard"
  | "nativeReviews"
>;

/** A 0.4.9 device. `driver` is its database, which an update opens with this version. */
async function openRepository049(now: () => number = () => OLD_NOW) {
  const repository = (await import(`${OLD}/repository.js`)) as {
    createRepository: (...args: Parameters<typeof createRepository>) => Promise<OldRepository>;
  };
  const node = (await import(`${OLD}/node.js`)) as { createNodeDriver: typeof createNodeDriver };
  const types = (await import(`${OLD}/types.js`)) as { canApply: typeof canApply };
  const driver = await node.createNodeDriver(":memory:");
  const repo = await repository.createRepository(driver, { deviceId: "old", now });
  return { repo, driver, canApply: types.canApply };
}

const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const held = answerCard(undefined, 4, DAY - 40 * 86_400_000, ctx);
/** The card after its review in a lesson, as this version writes it. */
const reviewed = cardNotBefore(answerCard(held, 3, AT, ctx), nextStudyDayStart(AT));

const state: ItemState = {
  key: "kat",
  skill: "recognition",
  due: AT + 86_400_000,
  stability: 1,
  difficulty: 5,
  elapsedDays: 0,
  scheduledDays: 1,
  reps: 1,
  lapses: 0,
  state: 2,
  lastReview: AT,
};

/** A lesson's first answer to a card that has not started: it has no schedule from before. */
const started = cardNotBefore(answerCard(undefined, 3, AT + 4, ctx), nextStudyDayStart(AT));

/** A card review as 0.4.9 writes it: no floor, so no `notBefore`. */
const review = (
  cardId: number,
  rating: CardRating,
  at: number,
  previous: CardSchedule | undefined,
): Extract<AppEvent, { type: "CardReviewed" }> => ({
  type: "CardReviewed",
  lang: "nl",
  cardId,
  rating,
  at,
  durationMs: 1000,
  ...(previous ? { previous } : {}),
  schedule: answerCard(previous, rating, at, ctx),
});

/** The word "kat" with its card, 101, and "hond" with a card that has not started, 102. */
const notes: AppEvent = {
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "apkg",
  notetypes: [
    {
      id: "vuurtoren-word",
      name: "Vuurtoren Word",
      kind: "standard",
      fields: ["Word"],
      templates: [{ name: "Recognition", front: "{{Word}}", back: "{{Word}}" }],
      css: "",
    },
  ],
  decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
  notes: ["kat", "hond"].map((key, i) => ({
    id: i + 1,
    notetypeId: "vuurtoren-word",
    fields: [key],
    tags: [],
    key,
  })),
  cards: [
    { id: 101, noteId: 1, ord: 0, deck: "Dutch", position: 0, schedule: held },
    { id: 102, noteId: 2, ord: 0, deck: "Dutch", position: 1 },
  ],
};

const answer = {
  type: "ExerciseAnswered",
  lang: "nl",
  correct: true,
  grade: "good",
  ms: 900,
} as const;

const settings = { newWordsPerDay: 10, lessonSize: 15, minutesPerDay: 20 };

/** What a device with this version wrote, as sync carries it. */
async function logFromThisVersion(): Promise<SyncEvent[]> {
  let t = AT;
  const repo = await createRepository(await createNodeDriver(), {
    deviceId: "new",
    now: () => t++,
  });
  const events: AppEvent[] = [
    notes,
    {
      type: "TodayPlanned",
      lang: "nl",
      day: DAY,
      dayEnd: nextStudyDayStart(AT),
      plan: {
        day: DAY,
        dayEnd: nextStudyDayStart(AT),
        stop: "A2",
        minutes: 20,
        pace: 30,
        steps: [{ kind: "words", items: [ref.item("kat", "recognition")] }],
        spread: 0,
        grammarSaved: 0,
      },
    },
    {
      ...answer,
      key: "kat",
      skill: "recognition",
      kind: "meaning-choice",
      at: AT,
      state,
      planRefs: [ref.item("kat", "recognition")],
    },
    {
      ...answer,
      key: "in",
      skill: "recall",
      kind: "topic-cloze",
      at: AT + 1,
      topic: "prepositions",
      fromTopic: true,
      planRefs: [ref.grammar("prepositions", 0)],
    },
    // The second go of a missed topic exercise names no topic.
    { ...answer, key: "in", skill: "recall", kind: "topic-cloze", at: AT + 2, fromTopic: true },
    {
      type: "CardReviewed",
      lang: "nl",
      cardId: 101,
      rating: 3,
      at: AT + 3,
      durationMs: 1000,
      previous: held,
      schedule: reviewed,
      notBefore: nextStudyDayStart(AT),
      via: "practice",
    },
    {
      type: "CardReviewed",
      lang: "nl",
      cardId: 102,
      rating: 3,
      at: AT + 4,
      durationMs: 1000,
      schedule: started,
      notBefore: nextStudyDayStart(AT),
      via: "practice",
    },
    { type: "SettingChanged", key: "settings", value: settings },
  ];
  for (const e of events) await repo.append(e);
  await ensureStartDay(repo, "nl", AT);
  return repo.exportEvents();
}

describe("this version's log on a 0.4.9 device", () => {
  it("a 0.5.0 log replays on the 0.4.9 projections without a failure", async () => {
    const log = await logFromThisVersion();
    const old = await openRepository049();
    // Only the plan is new to 0.4.9; it keeps it for later and applies the rest.
    expect(log.filter((e) => !old.canApply(e.event.type, e.v)).map((e) => e.event.type)).toEqual([
      "TodayPlanned",
    ]);

    await expect(old.repo.importEvents(log)).resolves.toEqual({
      added: log.length,
      invalid: 0,
      rebuilt: false,
      failed: [],
    });
    // As imported, and again after a replay of the whole log.
    for (const replay of [false, true]) {
      if (replay) await old.repo.rebuild();
      expect(await old.repo.hasNewerEvents()).toBe(true);
      expect((await old.repo.practiceAnswers("nl")).map((a) => a.key)).toEqual(["kat", "in", "in"]);
      expect(await old.repo.practiceItems("nl")).toEqual([state]);
      expect(await old.repo.setting("settings")).toEqual(settings);
      expect((await old.repo.nativeCard("nl", 101))?.card.schedule).toEqual(reviewed);
      // The card a lesson started is in its step of ten minutes.
      const newCard = (await old.repo.nativeCard("nl", 102))?.card.schedule;
      expect(newCard).toEqual(started);
      expect(newCard?.due).toBe(AT + 4 + 600_000);
      expect(await old.repo.nativeReviews("nl")).toEqual([
        { cardId: 101, at: AT + 3, rating: 3, kind: "review", durationMs: 1000 },
        { cardId: 102, at: AT + 4, rating: 3, kind: "learn", durationMs: 1000 },
      ]);
    }
  });
});

describe("a card both devices answered", () => {
  it("keeps both answers, and the update gives the old device the new one's schedule", async () => {
    let t = NOON;
    const now = () => t++;
    const old = await openRepository049(now);
    const current = await createRepository(await createNodeDriver(), { deviceId: "new", now });
    const sync = async () => {
      await old.repo.importEvents(await current.exportEvents());
      await current.importEvents(await old.repo.exportEvents());
    };
    const card = async (repo: OldRepository) => (await repo.nativeCard("nl", 101))!.card.schedule!;
    const answered = async (repo: OldRepository) =>
      (await repo.nativeReviews("nl")).map((r) => r.at);
    await current.append(notes);
    await sync();

    // Both say "Again", the old device first. Each version has the card in its step.
    const [first, second] = [NOON + 1000, NOON + 2000];
    t = first;
    await old.repo.append(review(101, 1, first, held));
    t = second;
    const floor = nextStudyDayStart(second);
    const own = review(101, 1, second, held);
    await current.append({
      ...own,
      schedule: cardNotBefore(own.schedule, floor),
      notBefore: floor,
    });
    // A second sync changes nothing.
    for (let i = 0; i < 2; i++) {
      await sync();
      expect(await answered(old.repo)).toEqual([first, second]);
      expect(await answered(current)).toEqual([first, second]);
      expect((await card(current)).due).toBe(Date.UTC(2026, 11, 14, 12, 10, 2));
      // Fixed numbers, so that a change in @app/core that alters what the old code computes
      // shows here: ten minutes after the second answer.
      expect((await card(old.repo)).due).toBe(Date.UTC(2026, 11, 14, 12, 10, 2));
      expect((await card(old.repo)).stability).toBeCloseTo(STABILITY, 6);
    }

    const updated = await createRepository(old.driver, { deviceId: "old", now });
    expect(await answered(updated)).toEqual([first, second]);
    expect(await card(updated)).toEqual(await card(current));
  });
});

describe("an answer of 0.5.3 on this version", () => {
  it("keeps its card for the next day, and out of today's steps", async () => {
    let t = NOON;
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: "new",
      now: () => t++,
    });
    await repo.append(notes);
    // 0.5.3 moved the end of the step to the start of the next study day.
    const morning = nextStudyDayStart(NOON);
    const miss = review(101, 1, NOON, held);
    await repo.append({
      ...miss,
      schedule: { ...miss.schedule, due: morning },
      notBefore: morning,
    });
    for (let i = 0; i < 2; i++) {
      if (i) await repo.rebuild();
      expect((await repo.nativeCard("nl", 101))?.card.schedule?.due).toBe(morning);
      const plan = { ids: [101] };
      expect(
        await repo.nativePlannedQueue("nl", NOON + 3_600_000, studyDayStart(NOON), plan, 50),
      ).toMatchObject({ cards: [], steps: 0, waiting: 0, nextDue: morning });
    }
    expect((await repo.nativeDayPlan("nl", morning, morning)).ids).toEqual([101]);
  });
});

describe('"I said it right" on a 0.4.9 device', () => {
  it("counts both answers, loses nothing, and is right after the update", async () => {
    let t = NOON;
    const now = () => t++;
    const old = await openRepository049(now);
    const current = await createRepository(await createNodeDriver(), { deviceId: "new", now });
    const card = async (repo: OldRepository) => (await repo.nativeCard("nl", 101))!.card.schedule!;
    const ratings = async (repo: OldRepository) =>
      (await repo.nativeReviews("nl")).map((r) => r.rating);
    const inLesson = (rating: CardRating) => ({
      ...review(101, rating, NOON, held),
      via: "practice" as const,
      notBefore: nextStudyDayStart(NOON),
    });
    const word = { ...answer, key: "kat", skill: "recall", kind: "say", at: NOON, state } as const;
    await current.append(notes);
    const miss = await current.append({ ...word, correct: false, grade: "again" });
    const wrong = await current.append(inLesson(2));
    t = NOON + 60_000;
    await current.appendAll([
      { ...word, corrects: [miss.id] },
      { ...inLesson(3), corrects: wrong.id },
    ]);

    const log = await current.exportEvents();
    for (let i = 0; i < 2; i++) {
      if (i) await old.repo.rebuild();
      else await expect(old.repo.importEvents(log)).resolves.toMatchObject({ failed: [] });
      expect(await ratings(old.repo)).toEqual([2, 3]);
      expect((await old.repo.practiceAnswers("nl")).map((a) => a.result)).toEqual([0, 1]);
      expect((await card(old.repo)).due).toBeGreaterThan(NOON + 86_400_000);
    }
    expect(await ratings(current)).toEqual([3]);

    // The old device answers the card as it sees it.
    t = NOON + 20 * 86_400_000;
    await old.repo.append(review(101, 3, t, await card(old.repo)));
    await current.importEvents(await old.repo.exportEvents());
    expect(await ratings(current)).toEqual([3, 3]);
    const updated = await createRepository(old.driver, { deviceId: "old", now });
    expect(await ratings(updated)).toEqual([3, 3]);
    expect(await card(updated)).toEqual(await card(current));
    expect(await updated.practiceAnswers("nl")).toEqual(await current.practiceAnswers("nl"));
  });
});

describe("the update from 0.4.9", () => {
  it("keeps a practiced word's card, its due date and its answers", async () => {
    let t = NOON;
    const old = await openRepository049(() => t++);
    const reviewedInLesson = { ...review(101, 3, NOON, held), via: "practice" as const };
    const word = { ...answer, key: "kat", state, at: NOON } as const;
    await old.repo.append(notes);
    await old.repo.append({ ...word, skill: "recognition", kind: "meaning-choice" });
    await old.repo.append({
      ...word,
      skill: "recall",
      kind: "cloze-typed",
      state: { ...state, skill: "recall" },
    });
    await old.repo.append(reviewedInLesson);
    const before = await old.repo.practiceAnswers("nl");
    expect(before).toHaveLength(2);

    const updated = await createRepository(old.driver, { deviceId: "old", now: () => t++ });
    expect(await updated.practiceAnswers("nl")).toEqual(before);
    expect((await updated.practiceItems("nl")).map((i) => i.skill).sort()).toEqual([
      "recall",
      "recognition",
    ]);
    // One started card for the word, due when the card says and not when its exercises do.
    expect((await updated.nativeCardFacts("nl")).map((c) => [c.id, c.key])).toEqual([[101, "kat"]]);
    const { due } = (await updated.nativeCard("nl", 101))!.card.schedule!;
    expect(due).toBe(reviewedInLesson.schedule.due);
    expect(due).not.toBe(state.due);
    expect(await updated.nativeReviews("nl")).toHaveLength(1);
  });
});

describe("the route on a 0.4.9 device", () => {
  it("is kept without being applied, and is there after one rebuild of the update", async () => {
    let t = NOON;
    const now = () => t++;
    const old = await openRepository049(now);
    const current = await createRepository(await createNodeDriver(), { deviceId: "new", now });
    await current.appendAll([
      { type: "RouteStopReached", lang: "nl", stop: "A1", at: AT },
      { type: "RouteStopSheetSeen", lang: "nl", stop: "A1", at: AT },
      { type: "RouteMovedOn", lang: "nl", from: "A1", to: "A2", at: AT },
    ]);
    await old.repo.append(notes);
    await old.repo.append({ ...answer, key: "kat", skill: "recall", kind: "say", at: AT, state });
    const log = await current.exportEvents();
    expect(log.filter((e) => old.canApply(e.event.type, e.v))).toEqual([]);

    await expect(old.repo.importEvents(log)).resolves.toMatchObject({ added: 3, failed: [] });
    await old.repo.rebuild();
    expect(await old.repo.hasNewerEvents()).toBe(true);
    const answers = await old.repo.practiceAnswers("nl");
    expect(answers.map((a) => a.key)).toEqual(["kat"]);

    let replays = 0;
    const probe = { replayed: () => void replays++ };
    const start = () => createRepository(old.driver, { deviceId: "old", now, probe });
    const updated = await start();
    expect(await updated.routeReached("nl")).toEqual({ A1: AT });
    expect(await updated.routeSheetsSeen("nl")).toEqual(new Set(["A1"]));
    expect(await updated.routeMoves("nl")).toEqual([{ from: "A1", to: "A2", at: AT }]);
    expect(await updated.practiceAnswers("nl")).toEqual(answers);
    expect(await updated.nativeCard("nl", 101)).not.toBeNull();
    expect(await updated.eventCount()).toBe(5);
    await start();
    expect(replays).toBe(1);
  });
});

describe("Undo in Sort new words on a 0.4.9 device", () => {
  it("puts a card back where it was, on hold again, and keeps its answers", async () => {
    let t = NOON;
    const now = () => t++;
    const old = await openRepository049(now);
    const current = await createRepository(await createNodeDriver(), { deviceId: "new", now });
    const change = (cardId: number, position: number, suspended?: boolean): AppEvent => ({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "first",
      changes: [{ cardId, position, ...(suspended === undefined ? {} : { suspended }) }],
    });
    // To the front and back again; for a card on hold the Undo says so.
    await current.appendAll([
      notes,
      change(102, -NOON, false),
      change(102, 1, true),
      change(101, -NOON, false),
      change(101, 0),
    ]);
    const log = await current.exportEvents();
    expect(log.filter((e) => !old.canApply(e.event.type, e.v))).toEqual([]);
    await expect(old.repo.importEvents(log)).resolves.toMatchObject({ added: 5, failed: [] });
    for (const id of [101, 102])
      expect((await old.repo.nativeCard("nl", id))!.card).toEqual(
        (await current.nativeCard("nl", id))!.card,
      );
    expect((await old.repo.nativeCard("nl", 102))!.card).toMatchObject({
      position: 1,
      suspended: true,
    });
    expect((await old.repo.nativeCard("nl", 101))!.card).toMatchObject({
      position: 0,
      schedule: held,
    });
  });

  it("reads an Undo that carries the card as its answer left it, and does not mind it", async () => {
    let t = NOON;
    const now = () => t++;
    const old = await openRepository049(now);
    const current = await createRepository(await createNodeDriver(), { deviceId: "new", now });
    const known: CardSchedule = { ...held, lastReview: NOON, due: NOON + 27 * 86_400_000, reps: 9 };
    const was = { cardId: 101, schedule: known, suspended: false, position: 0 };
    const changed = (reason: "known" | "undo", changes: object[]) =>
      ({ type: "NativeCardsChanged", lang: "nl", reason, changes }) as AppEvent;
    await current.appendAll([
      notes,
      changed("known", [{ cardId: 101, schedule: known, suspended: false }]),
      changed("undo", [{ cardId: 101, schedule: held, suspended: false, was }]),
    ]);
    const log = await current.exportEvents();
    expect(log.filter((e) => !old.canApply(e.event.type, e.v))).toEqual([]);
    await expect(old.repo.importEvents(log)).resolves.toMatchObject({ added: 3, failed: [] });
    for (const repo of [old.repo, current])
      expect((await repo.nativeCard("nl", 101))!.card.schedule).toEqual(held);
  });
});
