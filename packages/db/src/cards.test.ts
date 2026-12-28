import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CardRating,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  SECOND_ID_BASE,
  STARTER_ID_BASE,
  type CardSchedule,
  type NativeNotetype,
  answerCard,
  cardNotBefore,
  defaultProfile,
  knownSchedule,
  nextStudyDayStart,
  studyDayStart,
} from "@app/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mixIn } from "./cards.js";
import { createNodeDriver } from "./node.js";
import { createRepository } from "./repository.js";
import { type AppEvent, type QueueExtra, type SqlValue, eventVersion } from "./types.js";

type Row = Record<string, SqlValue>;

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 2, 1, 12);

async function newRepo(start = T0) {
  let t = start;
  const clock = { set: (v: number) => (t = v) };
  const repo = await createRepository(await createNodeDriver(), {
    deviceId: "dev1",
    now: () => t++,
  });
  return { repo, clock };
}

const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss", "Sentence"],
  templates: [{ name: "Recognition", front: "{{Word}}", back: "{{FrontSide}}<hr>{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss", sentence: "Sentence" },
};

const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const mature = answerCard(answerCard(undefined, 4, T0 - 90 * DAY, ctx), 4, T0 - 40 * DAY, ctx);

/** Two imported notes (one mature, one new) and their history. */
const imported: Extract<AppEvent, { type: "NativeNotesAdded" }> = {
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "apkg",
  notetypes: [WORD],
  decks: [{ name: "Dutch", options: { ...DEFAULT_DECK_OPTIONS, newPerDay: 1 } }],
  notes: [
    {
      id: 11,
      notetypeId: WORD.id,
      fields: ["huis", "house", ""],
      tags: [],
      key: "huis",
      gloss: "house",
    },
    { id: 12, notetypeId: WORD.id, fields: ["fiets", "bike", ""], tags: [], key: "fiets" },
    { id: 13, notetypeId: WORD.id, fields: ["boom", "tree", ""], tags: [], key: "boom" },
  ],
  cards: [
    { id: 101, noteId: 11, ord: 0, deck: "Dutch", schedule: mature, position: 0 },
    { id: 102, noteId: 12, ord: 0, deck: "Dutch", position: 1 },
    { id: 103, noteId: 13, ord: 0, deck: "Dutch", position: 2 },
  ],
  reviews: [
    { cardId: 101, at: T0 - 90 * DAY, rating: 4, kind: "learn", durationMs: 3000 },
    { cardId: 101, at: T0 - 40 * DAY, rating: 4, kind: "review", durationMs: 2000 },
  ],
  media: { "huis.jpg": "a".repeat(64) },
};

/** The same with one new card. */
const oneNew = { ...imported, cards: imported.cards.filter((c) => c.id !== 103) };

describe("when a review card is due", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Europe/Amsterdam";
  });
  afterAll(() => {
    process.env.TZ = zone;
  });

  async function dueText(due: Date, now: Date) {
    const { repo } = await newRepo();
    const [first, ...rest] = imported.cards;
    const schedule = { ...mature, due: due.getTime() };
    await repo.append({ ...imported, cards: [{ ...first!, schedule }, ...rest] });
    const [status] = await repo.nativeNoteStatus("nl", [11], now.getTime());
    return status?.cards[0]?.dueText;
  }

  it("counts study days, which begin at 4:00 in the morning", async () => {
    const due = new Date(2026, 11, 25, 14);
    expect(await dueText(due, new Date(2026, 11, 23, 9))).toBe("due in 2 days");
    expect(await dueText(due, new Date(2026, 11, 24, 23, 59))).toBe("due tomorrow");
    expect(await dueText(due, new Date(2026, 11, 25, 1))).toBe("due tomorrow");
    expect(await dueText(due, new Date(2026, 11, 25, 4))).toBe("due today");
    expect(await dueText(due, new Date(2026, 11, 26, 1))).toBe("due today");
  });

  it.each([
    // The study day of 27 March has 23 hours, the one of 30 October 25.
    // The dates are made inside the test, because a table is read before the zone is set.
    ["starts", () => new Date(2027, 2, 27, 4), () => new Date(2027, 2, 28, 4, 30), 1],
    ["ends", () => new Date(2027, 9, 30, 4), () => new Date(2027, 9, 31, 3, 30), 0],
  ])("counts tomorrow's cards when summer time %s", async (_how, from, at, count) => {
    const today = from();
    const due = at();
    const { repo } = await newRepo();
    const [first, ...rest] = imported.cards;
    const schedule = { ...mature, due: due.getTime() };
    await repo.append({ ...imported, cards: [{ ...first!, schedule }, ...rest] });
    expect(await repo.nativeDueTomorrow("nl", today.getTime())).toBe(count);
  });

  it("counts study days across a change of the clock", async () => {
    // Summer time starts on 28 March 2027 and ends on 31 October 2027.
    const spring = new Date(2027, 2, 29, 0, 30);
    expect(await dueText(spring, new Date(2027, 2, 27, 12))).toBe("due tomorrow");
    const autumn = new Date(2027, 10, 1, 23, 30);
    expect(await dueText(autumn, new Date(2027, 9, 31, 0, 30))).toBe("due in 2 days");
  });
});

describe("native card store", () => {
  it("Undo after Add: a removed note takes its card and reviews with it, the rest stays", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    expect(await repo.nativeCardReviews("nl", [101])).toHaveLength(2);
    await repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [11] });
    expect(await repo.nativeCard("nl", 101)).toBeNull();
    expect(await repo.nativeCardReviews("nl", [101])).toEqual([]);
    expect(await repo.nativeNoteStatus("nl", [11], T0)).toEqual([]);
    // The other notes and the deck are untouched.
    expect((await repo.nativeCard("nl", 102))?.card.id).toBe(102);
    expect((await repo.nativeCard("nl", 102))?.origin).toBe("apkg");
    expect((await repo.nativeDecks("nl", T0)).map((d) => d.name)).toContain("Dutch");
  });

  it("making imported words ordinary finds each note and card by its id, not by reading the list for each one", async () => {
    const driver = await createNodeDriver();
    const plans: string[] = [];
    const repo = await createRepository({
      ...driver,
      exec: async (sql, params) => {
        if (/^UPDATE native_(notes SET notetype_id|cards SET deck)/.test(sql))
          for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
            plans.push(String(r["detail"]));
        return driver.exec(sql, params);
      },
    });
    await repo.append(imported);
    if (imported.type !== "NativeNotesAdded") throw new Error("not reached");
    await repo.append({
      type: "NativeNotesConverted",
      lang: "nl",
      notetypes: [WORD],
      decks: [],
      notes: imported.notes,
      cards: [{ id: 101, deck: "A1", position: 5 }],
    });
    expect((await repo.nativeCard("nl", 101))?.card.deck).toBe("A1");
    expect(plans.filter((p) => p.includes("native_"))).toEqual([
      "SEARCH native_notes USING INTEGER PRIMARY KEY (rowid=?)",
      "SEARCH native_cards USING INTEGER PRIMARY KEY (rowid=?)",
    ]);
  });

  it("Undo after I know it: the cards get their earlier state back (new again, or as they were)", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const known = { ...mature, due: T0 + 30 * DAY };
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [
        { cardId: 101, schedule: known, suspended: false },
        { cardId: 102, schedule: known, suspended: false },
      ],
    });
    expect((await repo.nativeCard("nl", 102))?.card.schedule).toEqual(known);
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "undo",
      changes: [
        { cardId: 101, schedule: mature, suspended: false },
        { cardId: 102, schedule: null, suspended: false },
      ],
    });
    expect((await repo.nativeCard("nl", 101))?.card.schedule).toEqual(mature);
    expect((await repo.nativeCard("nl", 102))?.card.schedule).toBeUndefined();
  });

  it("imports notes, cards, history and media; a second import keeps progress", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    expect(await repo.nativeStats("nl")).toEqual({ notes: 3, cards: 3, reviews: 2 });
    expect(await repo.nativeMedia("nl", ["huis.jpg", "x.mp3"])).toEqual({
      "huis.jpg": "a".repeat(64),
    });
    const [deck] = await repo.nativeDecks("nl", T0);
    expect(deck).toMatchObject({ name: "Dutch", total: 3, fresh: 2, due: 0 });
    await repo.append(imported);
    expect(await repo.nativeStats("nl")).toEqual({ notes: 3, cards: 3, reviews: 2 });
  });

  it("queues due cards, then new cards; undo restores", async () => {
    const { repo } = await newRepo();
    await repo.append(oneNew);
    const q = await repo.nativeQueue("nl", T0, T0 - 3600_000, 50);
    expect(q.cards.map((c) => c.card.id)).toEqual([102]);
    expect(q.fresh).toBe(1);
    const view = q.cards[0]!;
    expect(view.notetype.id).toBe("vuurtoren-word");
    const schedule = answerCard(undefined, 3, T0, ctx);
    const stored = await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 102,
      rating: 3,
      at: T0,
      durationMs: 4000,
      schedule,
    });
    // No new card is left; the learning card is due in 10 minutes.
    expect(
      (await repo.nativeQueue("nl", T0 + 1000, T0 - 3600_000, 50)).cards.map((c) => c.card.id),
    ).toEqual([102]);
    expect((await repo.nativeQueue("nl", T0 + 1000, T0 - 3600_000, 50)).fresh).toBe(0);
    expect((await repo.nativeReviews("nl")).length).toBe(3);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 102, reviewId: stored.id });
    expect((await repo.nativeCard("nl", 102))?.card.schedule).toBeUndefined();
    expect((await repo.nativeReviews("nl")).length).toBe(2);
  });

  it("a review is due all of its day; a learning card whose step is due comes before reviews", async () => {
    const { repo } = await newRepo();
    // Day start 4:00 local; the mature card falls due at 20:00 today.
    const dayStart = studyDayStart(T0);
    const evening = dayStart + 16 * 3600_000;
    const morning = dayStart + 5 * 3600_000;
    await repo.append({
      ...oneNew,
      cards: oneNew.cards.map((c) =>
        c.id === 101 ? { ...c, schedule: { ...mature, due: evening } } : c,
      ),
    });
    const q = await repo.nativeQueue("nl", morning, dayStart, 50);
    expect(q.cards.map((c) => c.card.id)).toEqual([101, 102]);
    expect(q.due).toBe(1);
    // Not yet on the day before.
    expect((await repo.nativeQueue("nl", morning - DAY, dayStart - DAY, 50)).due).toBe(0);
    // A new card answered Again is due a minute later: it comes before the review.
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 102,
      rating: 1,
      at: morning,
      durationMs: 1000,
      schedule: answerCard(undefined, 1, morning, ctx),
    });
    const waiting = await repo.nativeQueue("nl", morning, dayStart, 1);
    expect(waiting).toMatchObject({ remaining: 1, waiting: 1 });
    expect(waiting.cards.map(({ card }) => card.id)).toEqual([101]);
    expect(await repo.nativeQueueCounts("nl", morning, dayStart)).toMatchObject({ waiting: 1 });
    const later = await repo.nativeQueue("nl", morning + 61_000, dayStart, 50);
    expect(later.cards.map((c) => c.card.id)).toEqual([102, 101]);
    const [deck] = await repo.nativeDecks("nl", morning);
    expect(deck?.due).toBe(1);
  });

  it("mixes new cards in and keeps one order all day", async () => {
    const { repo } = await newRepo();
    const dayStart = studyDayStart(T0);
    const n = 12;
    const notes = Array.from({ length: n + 3 }, (_, i) => ({
      id: 500 + i,
      notetypeId: WORD.id,
      fields: [`w${i}`, "x", ""],
      tags: [],
      key: `w${i}`,
    }));
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "apkg",
      notetypes: [WORD],
      decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
      notes,
      cards: notes.map((note, i) => ({
        id: 900 + i,
        noteId: note.id,
        ord: 0,
        deck: "Dutch",
        position: i,
        ...(i < n ? { schedule: { ...mature, due: dayStart - (i % 3) * DAY } } : {}),
      })),
    });
    const at = dayStart + 3600_000;
    const q = await repo.nativeQueue("nl", at, dayStart, 100);
    const ids = q.cards.map((c) => c.card.id);
    expect(q.due).toBe(12);
    expect(q.fresh).toBe(3);
    // New cards spread through the reviews, not all at the end.
    const fresh = ids.map((id, i) => (id >= 900 + n ? i : -1)).filter((i) => i >= 0);
    expect(fresh.length).toBe(3);
    expect(fresh[0]!).toBeLessThan(ids.length - 3);
    // The most overdue day first; the same order on the next call.
    const days = q.cards.filter((c) => c.card.id < 900 + n).map((c) => c.card.schedule!.due);
    expect([...days].sort((a, b) => a - b)).toEqual(days);
    const again = await repo.nativeQueue("nl", at + 60_000, dayStart, 100);
    expect(again.cards.map((c) => c.card.id)).toEqual(ids);
    expect((await repo.nativeQueueCounts("nl", at, dayStart)).due).toBe(12);
  });

  it("mixIn spreads new cards evenly", () => {
    expect(mixIn([1, 2, 3, 4, 5, 6], [7, 8])).toEqual([1, 2, 7, 3, 4, 8, 5, 6]);
    expect(mixIn([], [7])).toEqual([7]);
    expect(mixIn([1], [])).toEqual([1]);
  });

  it("takes the due words' cards by their ids, and says when a later day has a card", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const day = T0 - 3600_000;
    const due = await repo.nativePlannedQueue("nl", T0, day, { ids: [] }, 50, [], {
      kind: "due",
      count: 1,
      ids: [102],
    });
    expect(due.cards.map((c) => c.card.id)).toEqual([102]);
    const none = await repo.nativePlannedQueue("nl", T0, day, { ids: [] }, 50);
    expect(none.cards).toEqual([]);
    expect(none.nextDue).toBeGreaterThanOrEqual(nextStudyDayStart(T0));
  });

  it("takes new cards by their ids too, and only those", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const q = await repo.nativePlannedQueue("nl", T0, T0 - 3600_000, { ids: [] }, 50, [], {
      kind: "new",
      count: 1,
      ids: [103],
    });
    expect(q.cards.map((c) => c.card.id)).toEqual([103]);
  });

  it("a missed card comes forward when nothing else is left, but not while it is held", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const day = T0 - 3600_000;
    const schedule: CardSchedule = {
      ...mature,
      due: T0 + 60_000,
      stability: 0.4,
      scheduledDays: 0,
      learningSteps: 0,
      state: 1,
      reps: 1,
      lastReview: T0,
    };
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 102,
      rating: 1,
      at: T0,
      durationMs: 1000,
      schedule,
    });
    const ask = (at: number, held?: { hold: boolean }) =>
      repo.nativePlannedQueue("nl", at, day, { ids: [] }, 50, [102], undefined, held);
    const forward = await ask(T0 + 1000);
    expect([forward.cards.map((c) => c.card.id), forward.waiting]).toEqual([[102], 0]);
    const held = await ask(T0 + 1000, { hold: true });
    expect([held.cards, held.remaining, held.waiting]).toEqual([[], 0, 1]);
    expect(held.nextDue).toBeGreaterThan(T0);
    // Its minute is over: held or not, it is there.
    expect((await ask(T0 + 11 * 60_000, { hold: true })).cards).toHaveLength(1);
  });

  it("continues past today's cards: more new cards, or learned cards ahead of time", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const day = T0 - 3600_000;
    // Today's plan holds one new card. Two more new cards on request, no repeats.
    const plan = { ids: [102] };
    const more = await repo.nativePlannedQueue("nl", T0, day, plan, 50, [], {
      kind: "new",
      count: 5,
    });
    expect(more.cards.map((c) => c.card.id)).toEqual([102, 103]);
    expect(more.fresh).toBe(1);
    // The mature card is not due: it comes forward only when asked for learned cards.
    const ahead = await repo.nativePlannedQueue("nl", T0, day, plan, 50, [], {
      kind: "learning",
      count: 5,
    });
    expect(ahead.cards.map((c) => c.card.id)).toEqual([102, 101]);
  });

  it("continues with the overdue cards first, the longest overdue one ahead", async () => {
    const { repo } = await newRepo();
    // Cards 1 to 24 are overdue, 25 to 54 are not due yet.
    const ids = Array.from({ length: 54 }, (_, i) => i + 1);
    await repo.append({
      ...imported,
      notes: ids.map((id) => ({ id, notetypeId: WORD.id, fields: [`w${id}`, "", ""], tags: [] })),
      cards: ids.map((id) => ({
        id,
        noteId: id,
        ord: 0,
        deck: "Dutch",
        position: id,
        schedule: { ...mature, due: id <= 24 ? T0 - (25 - id) * DAY : T0 + id * DAY },
      })),
      reviews: [],
    });
    const more = await repo.nativePlannedQueue("nl", T0, T0 - 3600_000, { ids: [] }, 50, [], {
      kind: "learning",
      count: 20,
    });
    expect(more.cards.map((c) => c.card.id)).toEqual(ids.slice(0, 20));
  });

  it("takes every new card by position, whatever the deck's stored new per day", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const day = T0 - 3600_000;
    const q = await repo.nativeQueue("nl", T0, day, 50);
    expect(q.cards.map((c) => c.card.id)).toEqual([102, 103]);
    expect(q.fresh).toBe(2);
    expect((await repo.nativeQueueCounts("nl", T0, day)).fresh).toBe(2);
    // The stored value stays for 0.4.x and the .apkg export.
    expect((await repo.nativeDecks("nl", T0))[0]!.options.newPerDay).toBe(1);
  });

  it("the day plan holds the due cards only: the new ones come from the stop", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    expect(await repo.nativeDayPlan("nl", mature.due, mature.due)).toEqual({ ids: [101] });
  });

  it("gives more new cards by position across decks (frequency rank), not by deck name", async () => {
    const { repo } = await newRepo();
    await repo.append({
      ...imported,
      decks: [
        { name: "Woorden 1001–1500", options: { ...DEFAULT_DECK_OPTIONS, newPerDay: 0 } },
        { name: "Woorden 501–1000", options: { ...DEFAULT_DECK_OPTIONS, newPerDay: 0 } },
      ],
      cards: [
        { id: 101, noteId: 11, ord: 0, deck: "Woorden 1001–1500", position: 1200 },
        { id: 102, noteId: 12, ord: 0, deck: "Woorden 501–1000", position: 600 },
        { id: 103, noteId: 13, ord: 0, deck: "Woorden 501–1000", position: 700 },
      ],
      reviews: [],
    });
    const q = await repo.nativePlannedQueue("nl", T0, T0 - 3600_000, { ids: [] }, 50, [], {
      kind: "new",
      count: 3,
    });
    expect(q.cards.map((c) => c.card.id)).toEqual([102, 103, 101]);
  });

  it("feeds the learner model in native mode only", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    await repo.append({
      type: "AnkiSnapshotImported",
      lang: "nl",
      sources: ["Old"],
      entries: [{ key: "kat", state: "known", pKnown: 0.9, noteIds: [1], decks: ["Old"] }],
    });
    // No profile, or a connected one: Anki is the record.
    expect([...(await repo.learnerModel("nl")).keys()]).toEqual(["kat"]);
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    const model = await repo.learnerModel("nl");
    expect(model.get("huis")?.state).toBe("known");
    expect(model.get("fiets")).toEqual({ state: "unknown", pKnown: 0 });
    expect(model.has("kat")).toBe(false);
    const huis = await repo.word("nl", "huis");
    expect(huis).toMatchObject({ source: "anki", gloss: "house", noteIds: [11], decks: ["Dutch"] });
    const status = await repo.nativeNoteStatus("nl", [11, 12], T0);
    expect(status.map((s) => s.cards[0]?.type)).toEqual(["review", "new"]);
  });

  it("finds a few words by key or alias without reading every note, the same as the full model", async () => {
    const { repo } = await newRepo();
    await repo.append({
      ...imported,
      notes:
        imported.type === "NativeNotesAdded"
          ? imported.notes.map((n) => (n.id === 11 ? { ...n, aliases: ["huizen"] } : n))
          : [],
    } as AppEvent);
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    const model = await repo.learnerModel("nl");
    const some = await repo.wordsByKeys("nl", ["huizen", "fiets", "nergens"]);
    expect(some.map((w) => w.key).sort()).toEqual(["fiets", "huizen"]);
    const huizen = some.find((w) => w.key === "huizen")!;
    expect(huizen).toMatchObject({
      state: model.get("huizen")!.state,
      noteIds: [11],
      decks: ["Dutch"],
    });
    expect(await repo.word("nl", "huis")).toMatchObject({ gloss: "house", noteIds: [11] });
  });

  it("the learner model reads no note text and agrees with the full word list", async () => {
    const read: Row[][] = [];
    const base = await createNodeDriver();
    const driver = {
      ...base,
      exec: async (sql: string, params?: SqlValue[]) => {
        const rows = await base.exec(sql, params);
        read.push(rows);
        return rows;
      },
    };
    let t = T0;
    let frozen = false;
    const repo = await createRepository(driver, {
      deviceId: "dev1",
      now: () => (frozen ? t : t++),
    });
    const vuurtoren = (id: number, key: string, tags: string[], card: Record<string, unknown>) => ({
      type: "NativeNotesAdded" as const,
      lang: "nl",
      origin: "vuurtoren" as const,
      notetypes: [WORD],
      decks: [{ name: "Vuurtoren::Nederlands", options: DEFAULT_DECK_OPTIONS }],
      notes: [{ id, notetypeId: WORD.id, fields: [key, "", ""], tags, key }],
      cards: [
        { id: id * 10, noteId: id, ord: 0, deck: "Vuurtoren::Nederlands", position: id, ...card },
        { id: id * 10 + 1, noteId: id, ord: 1, deck: "Vuurtoren::Extra", position: id },
      ],
    });
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    await repo.append({
      ...imported,
      notes:
        imported.type === "NativeNotesAdded"
          ? [
              ...imported.notes.map((n) => (n.id === 11 ? { ...n, aliases: ["huizen"] } : n)),
              // A second note of a word: the stronger one speaks for it.
              { id: 14, notetypeId: WORD.id, fields: ["fiets", "", ""], tags: [], key: "fiets" },
              {
                id: 15,
                notetypeId: WORD.id,
                fields: ["bank", "", ""],
                tags: [],
                key: "bank~bench",
              },
            ]
          : [],
      cards:
        imported.type === "NativeNotesAdded"
          ? [
              ...imported.cards,
              { id: 104, noteId: 14, ord: 0, deck: "Dutch", schedule: mature, position: 3 },
              { id: 105, noteId: 15, ord: 0, deck: "Dutch", schedule: mature, position: 4 },
            ]
          : [],
    } as AppEvent);
    // Added by the learner, not studied yet: learning.
    await repo.append(vuurtoren(20, "kat", [], {}));
    // A starter word not met yet: not counted.
    await repo.append(vuurtoren(30, "hond", ["vuurtoren::starter"], {}));
    // Suspended before any answer: not fresh any more.
    await repo.append(vuurtoren(40, "muis", [], { suspended: true }));
    // Suspended mature card: known.
    await repo.append(vuurtoren(50, "vis", [], { schedule: mature, suspended: true }));
    // One moment for both reads: pKnown decays with time.
    t = T0 + DAY;
    frozen = true;
    read.length = 0;
    const model = await repo.learnerModel("nl");
    expect(read.flat().some((r) => "data" in r)).toBe(false);
    for (const w of await repo.words("nl"))
      expect([w.key, model.get(w.key)]).toEqual([w.key, { state: w.state, pKnown: w.pKnown }]);
    expect(model.get("bank")).toMatchObject({ state: "known", fromMeaning: true });
    expect(model.get("kat")?.state).toBe("learning");
    expect(model.get("hond")?.state).toBe("unknown");
    expect(model.get("huizen")?.state).toBe("known");
    expect(model.get("fiets")?.state).toBe("known");
    expect(model.get("vis")?.state).toBe("known");
    expect([...model.keys()].sort()).toEqual([
      "bank",
      "bank~bench",
      "boom",
      "fiets",
      "hond",
      "huis",
      "huizen",
      "kat",
      "muis",
      "vis",
    ]);
    // The word list with states only (Practice's overview): the same keys and states.
    const full = await repo.words("nl");
    read.length = 0;
    const states = await repo.words("nl", { statesOnly: true });
    expect(read.flat().some((r) => "data" in r)).toBe(false);
    expect(states.map((w) => [w.key, w.state, w.pKnown])).toEqual(
      full.map((w) => [w.key, w.state, w.pKnown]),
    );
  });

  it("gets the full word list and the new cards without a row for each", async () => {
    const driver = await createNodeDriver();
    const answers: { sql: string; rows: number }[] = [];
    const repo = await createRepository(
      {
        ...driver,
        exec: async (sql, params) => {
          const rows = await driver.exec(sql, params);
          answers.push({ sql, rows: rows.length });
          return rows;
        },
      },
      { deviceId: "dev1", now: () => T0 },
    );
    const [huis, fiets, boom] = imported.notes;
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    await repo.append({
      ...imported,
      notes: [
        { ...huis!, aliases: ["huizen"], article: "het", sentence: "Het huis is groot." },
        { ...fiets!, gloss: "bike", sentence: "Mijn fiets.", sentenceTranslation: "My bike." },
        boom!,
        // A second note of the word, whose English comes after the first one's.
        { ...huis!, id: 14, gloss: "home" },
      ],
      cards: [
        ...imported.cards,
        { id: 104, noteId: 14, ord: 0, deck: "Second", position: 3, suspended: true },
      ],
    });
    answers.length = 0;
    const all = await repo.words("nl");
    expect(answers.filter((a) => a.rows > 1)).toEqual([]);
    const fresh = await repo.nativeFresh("nl");
    expect(fresh.map((c) => [c.id, c.key, c.deck, c.position])).toEqual([
      [102, "fiets", "Dutch", 1],
      [103, "boom", "Dutch", 2],
    ]);
    expect(answers.filter((a) => a.rows > 1)).toEqual([]);
    // The same words as when they are asked for by name, which reads the rows themselves.
    const named = await repo.wordsByKeys("nl", ["huis", "huizen", "fiets", "boom"]);
    const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : 1);
    expect([...all].sort(byKey)).toEqual([...named].sort(byKey));
    expect(all.find((w) => w.key === "huis")).toMatchObject({
      gloss: "house",
      article: "het",
      sentence: "Het huis is groot.",
      noteIds: [11, 14],
      decks: ["Dutch", "Second"],
    });
  });

  it("a word says where it stands in its card's sentence, when the card marks it", async () => {
    const { repo } = await newRepo();
    const [huis, fiets, boom] = imported.notes;
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    const text = "Mijn fiets is de oude fiets.";
    const marked = "Mijn fiets is de oude <b>fiets</b>.";
    await repo.append({
      ...imported,
      notes: [
        { ...huis!, fields: ["huis", "house", "Het huis."], sentence: "Het huis." },
        { ...fiets!, fields: ["fiets", "bike", marked], sentence: text },
        // The field has another sentence than the word.
        { ...boom!, fields: ["boom", "tree", "Een <b>boom</b>."], sentence: "De boom is oud." },
      ],
    });
    const placeOf = (list: { key: string; sentenceHighlight?: [number, number] }[]) =>
      Object.fromEntries(list.map((w) => [w.key, w.sentenceHighlight]));
    const want = { huis: undefined, fiets: [22, 27], boom: undefined };
    expect(placeOf(await repo.words("nl"))).toEqual(want);
    expect(placeOf(await repo.wordsByKeys("nl", ["huis", "fiets", "boom"]))).toEqual(want);
  });

  it("a starter id says that the card does not mark the place, however the words are read", async () => {
    const { repo } = await newRepo();
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    const [huis, fiets, boom] = imported.notes;
    const marked = (note: (typeof imported.notes)[number], id: number) => ({
      ...note,
      id,
      fields: [note.key!, "", `<b>${note.key}</b>.`],
      sentence: `${note.key}.`,
    });
    // A starter word and a second meaning have their ids, the learner's own note has Anki's.
    await repo.append({
      ...imported,
      notes: [
        marked(huis!, STARTER_ID_BASE + 2),
        marked(fiets!, SECOND_ID_BASE + 2),
        marked(boom!, 13),
      ],
      cards: [],
    });
    const want = { huis: undefined, fiets: undefined, boom: [0, 4] };
    for (const read of [repo.words("nl"), repo.wordsByKeys("nl", ["huis", "fiets", "boom"])]) {
      const words = await read;
      expect(Object.fromEntries(words.map((w) => [w.key, w.sentenceHighlight]))).toEqual(want);
    }
  });

  it("a word added in Vuurtoren is learning until its first answer", async () => {
    const { repo } = await newRepo();
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      decks: [{ name: "Vuurtoren::Nederlands", options: DEFAULT_DECK_OPTIONS }],
      notes: [{ id: 5, notetypeId: WORD.id, fields: ["de kat", "", ""], tags: [], key: "kat" }],
      cards: [{ id: 6, noteId: 5, ord: 0, deck: "Vuurtoren::Nederlands", position: 0 }],
    });
    expect(await repo.word("nl", "kat")).toMatchObject({
      state: "learning",
      pKnown: 0.2,
      addedNoteId: 5,
    });
  });

  it("a starter word not met yet is not counted as being learned", async () => {
    const { repo } = await newRepo();
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      decks: [{ name: "Vuurtoren::Woorden 1–500", options: DEFAULT_DECK_OPTIONS }],
      notes: [
        {
          id: 5,
          notetypeId: WORD.id,
          fields: ["de kat", "", ""],
          tags: ["vuurtoren", "vuurtoren::starter"],
          key: "kat",
        },
      ],
      cards: [{ id: 6, noteId: 5, ord: 0, deck: "Vuurtoren::Woorden 1–500", position: 1 }],
    });
    const kat = await repo.word("nl", "kat");
    expect(kat).toMatchObject({ state: "unknown", pKnown: 0, noteIds: [5] });
  });

  it("without a profile (setup skipped) a word added in Vuurtoren has its card", async () => {
    const { repo } = await newRepo();
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      decks: [{ name: "Vuurtoren::Nederlands", options: DEFAULT_DECK_OPTIONS }],
      notes: [{ id: 5, notetypeId: WORD.id, fields: ["de kat", "", ""], tags: [], key: "kat" }],
      cards: [{ id: 6, noteId: 5, ord: 0, deck: "Vuurtoren::Nederlands", position: 0 }],
    });
    expect(await repo.word("nl", "kat")).toMatchObject({
      state: "learning",
      noteIds: [5],
      addedNoteId: 5,
    });
  });

  it("a merge fills only what the note lacked, and keeps its reviews", async () => {
    const { repo } = await newRepo();
    const deck = { name: "Vuurtoren::Nederlands", options: DEFAULT_DECK_OPTIONS };
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "apkg",
      notetypes: [WORD],
      decks: [deck],
      notes: [
        {
          id: 20,
          notetypeId: WORD.id,
          fields: ["fiets", "bike", ""],
          tags: [],
          key: "fiets",
          gloss: "bike",
        },
      ],
      cards: [{ id: 21, noteId: 20, ord: 0, deck: deck.name, position: 1 }],
    });
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 21,
      rating: 3,
      at: T0,
      durationMs: 1,
      schedule: answerCard(undefined, 3, T0, ctx),
    });
    await repo.append({
      type: "NativeNotesFilled",
      lang: "nl",
      notes: [{ id: 20, fill: { article: "de", gloss: "bicycle", aliases: ["fietsen", "fiets"] } }],
    });
    const [n] = await repo.nativeWordNotes("nl");
    expect(n).toMatchObject({ origin: "apkg", reviews: 1 });
    // The gloss it had stays; the article and the other form come in.
    expect(n!.note).toMatchObject({
      key: "fiets",
      gloss: "bike",
      article: "de",
      aliases: ["fietsen"],
    });
  });

  it("an unreviewed word card becomes one meaning's card", async () => {
    const { repo } = await newRepo();
    const deck = { name: "Vuurtoren::Nederlands", options: DEFAULT_DECK_OPTIONS };
    const VW = { ...WORD, id: "vuurtoren-word" };
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [VW],
      decks: [deck],
      notes: [
        {
          id: 30,
          notetypeId: VW.id,
          fields: ["de bank", "bank, bench", "", "", ""],
          tags: [],
          key: "bank",
          gloss: "bank, bench",
        },
      ],
      cards: [{ id: 31, noteId: 30, ord: 0, deck: deck.name, position: 7 }],
    });
    await repo.append({
      type: "NativeNoteMeaningSet",
      lang: "nl",
      noteId: 30,
      key: "bank~bench",
      gloss: "bench",
      sentence: "Ze zitten op een <b>bank</b>.",
      sentenceTranslation: "They sit on a bench.",
    });
    const [n] = await repo.nativeWordNotes("nl");
    expect(n!.note).toMatchObject({
      key: "bank~bench",
      gloss: "bench",
      sentence: "Ze zitten op een bank.",
    });
    expect(n!.note.fields.slice(1, 4)).toEqual([
      "bench",
      "Ze zitten op een <b>bank</b>.",
      "They sit on a bench.",
    ]);
    expect((await repo.word("nl", "bank~bench"))?.noteIds).toEqual([30]);
    expect((await repo.word("nl", "bank"))?.noteIds ?? []).toEqual([]);
  });

  describe("a starter word corrected after it shipped (NativeNotesRevised)", () => {
    const VW = { ...WORD, id: "vuurtoren-word" };
    const deck = { name: "Vuurtoren · Woorden 1–500", options: DEFAULT_DECK_OPTIONS };
    const zeker = {
      id: 40,
      notetypeId: VW.id,
      fields: ["zeker", "probably", "Ze is <b>zeker</b> al thuis.", "She's probably home.", ""],
      tags: [],
      key: "zeker",
      gloss: "probably",
      sentence: "Ze is zeker al thuis.",
    };
    const set = {
      fields: [
        "zeker",
        "certainly, sure; probably",
        "Ze is <b>zeker</b> al thuis.",
        "She's probably home.",
        "",
      ],
      gloss: "certainly, sure; probably",
    };
    async function learned() {
      const { repo } = await newRepo();
      await repo.append({
        type: "NativeNotesAdded",
        lang: "nl",
        origin: "vuurtoren",
        notetypes: [VW],
        decks: [deck],
        notes: [zeker],
        cards: [{ id: 41, noteId: 40, ord: 0, deck: deck.name, position: 178 }],
      });
      await repo.append({
        type: "CardReviewed",
        lang: "nl",
        cardId: 41,
        rating: 3,
        at: T0,
        durationMs: 1,
        schedule: answerCard(undefined, 3, T0, ctx),
      });
      return repo;
    }
    const schedule = async (repo: Awaited<ReturnType<typeof learned>>) =>
      (await repo.nativeKeyCards("nl", ["zeker"], studyDayStart(T0)))[0]!.card.schedule;

    it("takes the new English and keeps the card's progress", async () => {
      const repo = await learned();
      await repo.append({
        type: "NativeNotesRevised",
        lang: "nl",
        notes: [{ id: 40, expect: { gloss: "probably", sentence: zeker.sentence }, set }],
      });
      const [n] = await repo.nativeWordNotes("nl");
      expect(n!.note).toMatchObject({ key: "zeker", gloss: "certainly, sure; probably" });
      expect(n!.note.fields[1]).toBe("certainly, sure; probably");
      expect(await schedule(repo)).toBeDefined();
    });

    it("leaves a note whose English changed since alone", async () => {
      const repo = await learned();
      await repo.append({
        type: "NativeNotesRevised",
        lang: "nl",
        notes: [{ id: 40, expect: { gloss: "maybe", sentence: zeker.sentence }, set, reset: true }],
      });
      const [n] = await repo.nativeWordNotes("nl");
      expect(n!.note.gloss).toBe("probably");
      expect(await schedule(repo)).toBeDefined();
    });

    it("reset makes the note's cards new again", async () => {
      const repo = await learned();
      await repo.append({
        type: "NativeNotesRevised",
        lang: "nl",
        notes: [
          { id: 40, expect: { gloss: "probably", sentence: zeker.sentence }, set, reset: true },
        ],
      });
      expect(await schedule(repo)).toBeUndefined();
    });
  });

  it("English → Dutch: a learned word can get its second card; the word type grows", async () => {
    const { repo } = await newRepo();
    const deck = { name: "Vuurtoren::Nederlands", options: DEFAULT_DECK_OPTIONS };
    const note = {
      id: 5,
      notetypeId: WORD.id,
      fields: ["de kat", "cat", ""],
      tags: [],
      key: "kat",
    };
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      decks: [deck],
      notes: [note],
      cards: [{ id: 6, noteId: 5, ord: 0, deck: deck.name, position: 0 }],
    });
    // Not answered yet: it waits.
    expect((await repo.nativeReverse("nl")).missing).toEqual([]);
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 6,
      rating: 3,
      at: T0,
      durationMs: 1,
      schedule: answerCard(undefined, 3, T0, ctx),
    });
    expect((await repo.nativeReverse("nl")).missing).toMatchObject([
      { cardId: 6, deck: deck.name },
    ]);
    const both = {
      ...WORD,
      templates: [...WORD.templates, { name: "Production", front: "{{Gloss}}", back: "{{Word}}" }],
    };
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [both],
      notes: [note],
      cards: [{ id: 61, noteId: 5, ord: 1, deck: deck.name, position: 0.5 }],
    });
    const r = await repo.nativeReverse("nl");
    expect(r).toEqual({ missing: [], cards: [{ id: 61, suspended: false }] });
    expect((await repo.nativeCard("nl", 61))?.notetype.templates).toHaveLength(2);
    // An older one-template copy doesn't shrink it again.
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      notes: [],
      cards: [],
    });
    expect((await repo.nativeCard("nl", 61))?.notetype.templates).toHaveLength(2);
  });

  it("English → Dutch: says which cards the setting put on hold", async () => {
    const { repo } = await newRepo();
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "anki",
      notetypes: [WORD],
      notes: [5, 6].map((id) => ({
        id,
        notetypeId: WORD.id,
        fields: ["kat"],
        tags: [],
        key: "kat",
      })),
      cards: [
        { id: 51, noteId: 5, ord: 1, deck: "D", position: 0 },
        { id: 61, noteId: 6, ord: 1, deck: "D", position: 0, suspended: true },
      ],
    });
    const change = (reason: "reverse" | "known" | "undo", suspended: boolean, cardIds = [51, 61]) =>
      repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason,
        changes: cardIds.map((cardId) => ({ cardId, suspended })),
      });
    const cards = async () => (await repo.nativeReverse("nl")).cards;
    const both = [
      { id: 51, suspended: true, held: true },
      { id: 61, suspended: true },
    ];
    // Another device can write the change for a card that is on hold already.
    await change("reverse", true);
    expect(await cards()).toEqual(both);
    await change("reverse", true);
    expect(await cards()).toEqual(both);
    // "I know it" and its Undo leave it as it was.
    await change("known", false);
    await change("undo", true);
    expect(await cards()).toEqual(both);
    await repo.rebuild();
    expect(await cards()).toEqual(both);
    await change("reverse", false, [51]);
    expect(await cards()).toEqual([{ id: 51, suspended: false }, both[1]]);
  });

  it("rebuilds to the same tables", async () => {
    const { repo } = await newRepo();
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    await repo.append(imported);
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 102,
      rating: 3,
      at: T0,
      durationMs: 1,
      schedule: answerCard(undefined, 3, T0, ctx),
    });
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "first",
      changes: [{ cardId: 103, position: -5, suspended: true }],
    });
    await repo.append({
      type: "NativeDeckOptionsSet",
      lang: "nl",
      deck: "Dutch",
      options: { ...DEFAULT_DECK_OPTIONS, desiredRetention: 0.85 },
    });
    await repo.append({
      type: "FsrsParamsSet",
      lang: "nl",
      params: [...DEFAULT_FSRS_PARAMS],
      reviews: 3,
      logLoss: 0.3,
    });
    const snapshot = async () => ({
      decks: await repo.nativeDecks("nl", T0 + DAY),
      queue: await repo.nativeQueue("nl", T0 + DAY, T0 + DAY / 2, 50),
      reviews: await repo.nativeReviews("nl"),
      params: await repo.fsrsParams("nl"),
      model: [...(await repo.learnerModel("nl"))].map(([k, v]) => [k, v.state]),
    });
    const before = await snapshot();
    expect(before.decks[0]?.options.desiredRetention).toBe(0.85);
    expect(before.params?.logLoss).toBe(0.3);
    await repo.rebuild();
    expect(await snapshot()).toEqual(before);
  });

  it("keeps related cards apart: one card of a note or word a day; learning steps go on", async () => {
    const { repo, clock } = await newRepo();
    const due = (d: number) => ({ ...mature, due: T0 - d * DAY, state: 2 as const });
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "apkg",
      notetypes: [WORD],
      decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
      notes: [
        { id: 21, notetypeId: WORD.id, fields: ["kat", "cat", ""], tags: [], key: "kat" },
        { id: 22, notetypeId: WORD.id, fields: ["de kat", "cat", ""], tags: [], key: "kat" },
        { id: 23, notetypeId: WORD.id, fields: ["hond", "dog", ""], tags: [], key: "hond" },
      ],
      cards: [
        // Two cards of one note, a card of another note of the same word, another word.
        { id: 201, noteId: 21, ord: 0, deck: "Dutch", schedule: due(3), position: 0 },
        { id: 202, noteId: 21, ord: 1, deck: "Dutch", schedule: due(2), position: 1 },
        { id: 203, noteId: 22, ord: 0, deck: "Dutch", schedule: due(1), position: 2 },
        { id: 204, noteId: 23, ord: 0, deck: "Dutch", schedule: due(1), position: 3 },
      ],
    });
    const start = T0 - 6 * 3_600_000;
    let q = await repo.nativeQueue("nl", T0, start, 10);
    expect(q.cards.map((c) => c.card.id)).toEqual([201, 204]);
    expect(q.due).toBe(2);
    clock.set(T0);
    const relearn = answerCard(due(3), 1, T0, ctx);
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 201,
      rating: 1,
      at: T0,
      durationMs: 1000,
      schedule: relearn,
      previous: due(3),
    });
    // 202 and 203 wait for tomorrow; 201 relearns, and its step is due, so it comes first.
    q = await repo.nativeQueue("nl", T0 + 3_600_000, start, 10);
    expect(q.cards.map((c) => c.card.id)).toEqual([201, 204]);
    q = await repo.nativeQueue("nl", T0 + DAY, start + DAY, 10);
    expect(q.cards.map((c) => c.card.id)).toContain(202);
    // The badge's count-only query follows the same rules (limits, related cards apart).
    for (const [at, from] of [
      [T0, start],
      [T0 + 3_600_000, start],
      [T0 + DAY, start + DAY],
    ] as const) {
      const full = await repo.nativeQueue("nl", at, from, 10);
      expect(await repo.nativeQueueCounts("nl", at, from)).toMatchObject({
        due: full.due,
        fresh: full.fresh,
        nextDue: full.nextDue,
      });
    }
    // The relearning card answered at T0 is the next to come due, within the hour.
    const soon = await repo.nativeQueueCounts("nl", T0 + 1, start);
    expect(soon.nextDue).toBe(relearn.due);
  });

  it("counts reviews due on each coming study day", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const dueDay = Math.floor((mature.due - T0) / DAY);
    const counts = await repo.nativeDueCounts("nl", T0, dueDay + 2);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
    expect(counts[dueDay]).toBe(1);
  });

  it("counts a learning card that waits for a coming day, not one due today", async () => {
    const { repo } = await newRepo();
    await repo.append(imported);
    const step = answerCard(undefined, 1, T0, ctx);
    const reviewed = (cardId: number, due: number): AppEvent => ({
      type: "CardReviewed",
      lang: "nl",
      cardId,
      rating: 1,
      at: T0,
      durationMs: 1000,
      schedule: { ...step, due },
    });
    await repo.append(reviewed(102, T0 + DAY));
    expect((await repo.nativeDueCounts("nl", T0, 2))[1]).toBe(1);
    await repo.append(reviewed(103, T0 + 60_000));
    expect((await repo.nativeDueCounts("nl", T0, 2))[0]).toBe(0);
  });

  it("lists due words, a card's history and the last answer to undo; reviews count as activity", async () => {
    const { repo, clock } = await newRepo();
    await repo.append(imported);
    // huis (card 101) is due once its interval has passed.
    const later = mature.due + DAY;
    expect(await repo.nativeDueKeys("nl", T0, 10)).toEqual([]);
    expect(await repo.nativeDueKeys("nl", later, 10)).toEqual([{ key: "huis", due: mature.due }]);
    expect(await repo.nativeLastReview("nl")).toBeNull();

    clock.set(later);
    const next = answerCard(mature, 3, later, ctx);
    const stored = await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 101,
      rating: 3,
      at: later,
      durationMs: 1000,
      schedule: next,
      previous: mature,
    });
    expect((await repo.nativeCardReviews("nl", [101])).map((r) => r.rating)).toEqual([4, 4, 3]);
    expect(await repo.nativeCardReviews("nl", [])).toEqual([]);
    expect(await repo.nativeLastReview("nl")).toEqual({
      cardId: 101,
      reviewId: stored.id,
      at: later,
    });
    expect((await repo.activity(later - DAY)).filter((a) => a.kind === "review")).toHaveLength(1);

    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 101, reviewId: stored.id });
    expect(await repo.nativeLastReview("nl")).toBeNull();
    expect((await repo.activity(later - DAY)).filter((a) => a.kind === "review")).toHaveLength(0);
  });
});

describe("native cards on two devices", () => {
  /** A device whose clock the test sets (each event one millisecond later). */
  async function device(id: string, start: number) {
    let t = start;
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: id,
      now: () => t++,
    });
    return { repo, at: (ms: number) => (t = ms) };
  }
  type Device = Awaited<ReturnType<typeof device>>;

  /** Each device receives what the other wrote. */
  async function exchange(a: Device, b: Device) {
    await b.repo.importEvents(await a.repo.exportEvents());
    await a.repo.importEvents(await b.repo.exportEvents());
  }

  // Card 101 is a review card due a day ago; 102 a review card due in ten days.
  const due = { ...mature, due: T0 - DAY };
  const notYet = { ...mature, due: T0 + 10 * DAY };
  const cards: AppEvent = {
    ...(imported as Extract<AppEvent, { type: "NativeNotesAdded" }>),
    cards: [
      { id: 101, noteId: 11, ord: 0, deck: "Dutch", schedule: due, position: 0 },
      { id: 102, noteId: 12, ord: 0, deck: "Dutch", schedule: notYet, position: 1 },
    ],
    reviews: [],
  };

  async function pair() {
    const a = await device("A", T0);
    const b = await device("B", T0 + 1);
    await a.repo.append(cards);
    await exchange(a, b);
    return { a, b };
  }

  const schedule = async (d: Device, id: number) =>
    (await d.repo.nativeCard("nl", id))?.card.schedule;

  /** Answer a card on one device, from the card as that device sees it. */
  async function answer(d: Device, cardId: number, rating: 1 | 2 | 3 | 4, at: number) {
    d.at(at);
    const previous = await schedule(d, cardId);
    return d.repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId,
      rating,
      at,
      durationMs: 1000,
      schedule: answerCard(previous, rating, at, ctx),
      ...(previous ? { previous } : {}),
    });
  }

  async function expectSame(a: Device, b: Device) {
    for (const id of [101, 102]) expect(await schedule(a, id)).toEqual(await schedule(b, id));
    expect(await a.repo.nativeReviews("nl")).toEqual(await b.repo.nativeReviews("nl"));
  }

  const reading = (cardId: number, to: "later" | "now", at: number, days = 3) => ({
    cardId,
    due: { to, at, days, dayEnd: T0 + DAY, lastReview: mature.lastReview },
  });

  it("keeps an answer from one device when the other reads the word later", async () => {
    expect(mature.state).toBe(2);
    const { a, b } = await pair();
    // B answers both cards; A, not synced yet, then finishes a page with the due word (it
    // moves later) and looks up the other word (it becomes due now).
    await answer(b, 101, 3, T0 + 1000);
    await answer(b, 102, 3, T0 + 1000);
    const answered = [await schedule(b, 101), await schedule(b, 102)];
    a.at(T0 + 5000);
    await a.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [reading(101, "later", T0 + 5000), reading(102, "now", T0 + 5000, 0)],
    });
    expect((await schedule(a, 101))?.due).toBe(T0 + 5000 + 3 * DAY);
    expect((await schedule(a, 102))?.due).toBe(T0 + 5000);
    await exchange(a, b);
    await expectSame(a, b);
    // The answers stand; the reading made way.
    expect([await schedule(a, 101), await schedule(a, 102)]).toEqual(answered);
  });

  it("counts reading on one device and a later answer on the other", async () => {
    const { a, b } = await pair();
    a.at(T0 + 1000);
    await a.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [reading(101, "later", T0 + 1000)],
    });
    await answer(b, 101, 1, T0 + 5000);
    await exchange(a, b);
    await expectSame(a, b);
    expect((await schedule(a, 101))?.lastReview).toBe(T0 + 5000);
    expect((await a.repo.nativeReviews("nl")).map((r) => r.rating)).toEqual([1]);
  });

  it("moves a card for reading only once when both devices read it", async () => {
    const { a, b } = await pair();
    a.at(T0 + 1000);
    await a.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [reading(101, "later", T0 + 1000, 2)],
    });
    b.at(T0 + 2000);
    await b.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [reading(101, "later", T0 + 2000, 3)],
    });
    await exchange(a, b);
    await expectSame(a, b);
    // A's move came first; B's found the card no longer due today.
    expect((await schedule(a, 101))?.due).toBe(T0 + 1000 + 2 * DAY);
  });

  it("new memory after tuning keeps an answer from the other device", async () => {
    const { a, b } = await pair();
    const tuned = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 0 ? w * 2 : w));
    await answer(b, 101, 3, T0 + 1000);
    const answered = await schedule(b, 101);
    a.at(T0 + 5000);
    await a.repo.append({ type: "FsrsParamsSet", lang: "nl", params: tuned, reviews: 400 });
    await a.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "memory",
      params: tuned,
      changes: [
        { cardId: 101, memory: { stability: 50, difficulty: 4, lastReview: mature.lastReview } },
        { cardId: 102, memory: { stability: 60, difficulty: 3, lastReview: mature.lastReview } },
      ],
    });
    await exchange(a, b);
    await expectSame(a, b);
    // The answered card keeps its answer; the other gets the new memory, due date unchanged.
    expect(await schedule(a, 101)).toEqual(answered);
    expect(await schedule(a, 102)).toEqual({ ...notYet, stability: 60, difficulty: 3 });
  });

  it("two devices tuning: cards keep the memory of the parameters in use", async () => {
    const { a, b } = await pair();
    const pa = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 0 ? w * 2 : w));
    const pb = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 0 ? w * 3 : w));
    const tune = async (
      d: Device,
      at: number,
      params: number[],
      stability: number,
      then: number,
    ) => {
      d.at(at);
      await d.repo.append({ type: "FsrsParamsSet", lang: "nl", params, reviews: 400 });
      d.at(at + then);
      await d.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "memory",
        params,
        changes: [
          { cardId: 102, memory: { stability, difficulty: 5, lastReview: mature.lastReview } },
        ],
      });
    };
    // B's parameters come last; A's memory update comes after them and is left out.
    await tune(a, T0 + 1000, pa, 11, 5000);
    await tune(b, T0 + 2000, pb, 22, 500);
    await exchange(a, b);
    await expectSame(a, b);
    expect((await a.repo.fsrsParams("nl"))?.params).toEqual(pb);
    expect((await schedule(a, 102))?.stability).toBe(22);
  });

  /** Run `fn` as on a device in `zone`. */
  async function inZone<T>(zone: string, fn: () => Promise<T>): Promise<T> {
    const before = process.env["TZ"];
    process.env["TZ"] = zone;
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env["TZ"];
      else process.env["TZ"] = before;
    }
  }

  /** An answer as 0.5.0 writes it on a device in `zone`; `shift` days as the workload spreads. */
  const answerIn = (
    d: Device,
    zone: string,
    cardId: number,
    rating: 1 | 3,
    when: number,
    shift = 0,
  ) =>
    inZone(zone, async () => {
      d.at(when);
      const previous = await schedule(d, cardId);
      const notBefore = nextStudyDayStart(when);
      const next = answerCard(previous, rating, when, ctx);
      return d.repo.append({
        type: "CardReviewed",
        lang: "nl",
        cardId,
        rating,
        at: when,
        durationMs: 1000,
        schedule: cardNotBefore({ ...next, due: next.due + shift * DAY }, notBefore),
        notBefore,
        ...(previous ? { previous } : {}),
      });
    });
  const AMS = "Europe/Amsterdam";
  const NYC = "America/New_York";
  /** Each device receives what the other wrote, in its own zone. */
  async function exchangeIn(a: Device, za: string, b: Device, zb: string) {
    await inZone(zb, async () => b.repo.importEvents(await a.repo.exportEvents()));
    await inZone(za, async () => a.repo.importEvents(await b.repo.exportEvents()));
  }

  it.each([
    { za: AMS, zb: NYC },
    { za: NYC, zb: AMS },
    { za: AMS, zb: "Pacific/Auckland" },
    { za: AMS, zb: AMS },
  ])("two devices in $za and $zb keep one due time for a card", async ({ za, zb }) => {
    const { a, b } = await pair();
    /** Both sync at `now` and show the same cards. */
    const same = async (now: number) => {
      a.at(now);
      b.at(now);
      await exchangeIn(a, za, b, zb);
      await expectSame(a, b);
    };
    // Both miss the card before they sync: the second answer is scheduled again on replay, to
    // the end of its step of ten minutes.
    await answerIn(a, za, 101, 1, T0 + 1000);
    await answerIn(b, zb, 101, 1, T0 + 2000);
    await same(T0 + 3000);
    expect((await schedule(a, 101))?.due).toBe(T0 + 2000 + 600_000);
    // Later answers, spread by the workload, stay as the app showed them.
    let when = T0 + DAY;
    for (const [d, zone, shift] of [
      [a, za, 0],
      [b, zb, 2],
      [a, za, -1],
    ] as const) {
      await answerIn(d, zone, 101, 3, when, shift);
      const shown = await schedule(d, 101);
      await same(when + 500);
      expect(await schedule(a, 101)).toEqual(shown);
      when = shown!.due + 3_600_000;
    }
    // A takes an answer back that B has already answered after.
    const first = await answerIn(a, za, 102, 3, when);
    await same(when + 500);
    await answerIn(b, zb, 102, 1, when + 1000);
    a.at(when + 2000);
    await a.repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 102, reviewId: first.id });
    await same(when + 3000);
    expect((await schedule(a, 102))?.due).toBe(when + 1000 + 600_000);
    // A rebuild on either, also after the device traveled, moves nothing.
    const kept = [await schedule(a, 101), await schedule(a, 102)];
    for (const [d, zone] of [
      [a, za],
      [b, zb],
      [a, zb],
      [b, za],
      [a, "Pacific/Honolulu"],
    ] as const) {
      await inZone(zone, () => d.repo.rebuild());
      expect([await schedule(d, 101), await schedule(d, 102)]).toEqual(kept);
    }
  });

  it("counts the days of an answer where it was given, also after a rebuild elsewhere", async () => {
    const { a } = await pair();
    // 101 is answered at noon and, on a device that did not know it, at 23:30 in New York.
    const noon = T0;
    const late = Date.UTC(2026, 2, 2, 4, 30);
    await answerIn(a, NYC, 101, 3, noon);
    const [first, morning] = [await schedule(a, 101), Date.UTC(2026, 2, 2, 9)];
    expect(await inZone(NYC, async () => nextStudyDayStart(late))).toBe(morning);
    await a.repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 101,
      rating: 3,
      at: late,
      durationMs: 1000,
      previous: due,
      schedule: answerCard(due, 3, late, ctx, morning),
      notBefore: morning,
    });
    // The same study day as noon there, and the next one in Amsterdam.
    const expected = answerCard(first, 3, late, ctx, morning);
    const elsewhere = await inZone(AMS, async () => answerCard(first, 3, late, ctx));
    expect(elsewhere.stability).not.toBe(expected.stability);
    for (const zone of [NYC, AMS, "Pacific/Auckland"]) {
      await inZone(zone, () => a.repo.rebuild());
      expect(await schedule(a, 101)).toEqual(expected);
    }
  });

  it("keeps every due date of a 0.4.8 log with merged and undone answers", async () => {
    const driver = await createNodeDriver();
    let t = T0;
    const open = () => createRepository(driver, { deviceId: "A", now: () => t++ });
    const repo = await open();
    await repo.append(cards);
    const shown = new Map<number, unknown>();
    const review = (cardId: number, rating: 1 | 3, when: number, previous: CardSchedule, d = 0) => {
      const next = answerCard(previous, rating, when, ctx);
      const event: AppEvent = {
        type: "CardReviewed",
        lang: "nl",
        cardId,
        rating,
        at: when,
        durationMs: 1000,
        schedule: { ...next, scheduledDays: next.scheduledDays + d, due: next.due + d * DAY },
        previous,
      };
      t = when;
      return { event, after: event.schedule };
    };
    /** The card as 0.4.8 shows it: answered again from `current`, with no floor. */
    const merged = (current: CardSchedule, rating: 1 | 3, when: number) =>
      answerCard(current, rating, when, ctx);

    // Card 101: two devices answered the card as it was, then three answers spread by days.
    const good = review(101, 3, T0 + 1000, due);
    await repo.append(good.event);
    await repo.append(review(101, 1, T0 + 2000, due).event);
    let now101 = merged(good.after, 1, T0 + 2000);
    expect(now101.due).toBeLessThan(T0 + DAY / 24);
    expect((await repo.nativeCard("nl", 101))?.card.schedule).toEqual(now101);
    let when = now101.due + 60_000;
    for (const shift of [1, 2, 4]) {
      const next = review(101, 3, when, now101, shift);
      await repo.append(next.event);
      now101 = next.after;
      when = now101.due + 3_600_000;
    }
    shown.set(101, now101);

    // Card 102: an answer taken back after another device's, then one more.
    const first = review(102, 3, when, notYet);
    const { id } = await repo.append(first.event);
    await repo.append(review(102, 1, when + 1000, first.after).event);
    t = when + 2000;
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 102, reviewId: id });
    const missed = merged(notYet, 1, when + 1000);
    expect((await repo.nativeCard("nl", 102))?.card.schedule).toEqual(missed);
    const last = review(102, 3, missed.due + 60_000, missed, 3);
    await repo.append(last.event);
    shown.set(102, last.after);

    const check = async (r: typeof repo) => {
      for (const [cardId, schedule] of shown)
        expect((await r.nativeCard("nl", cardId))?.card.schedule).toEqual(schedule);
    };
    await check(repo);
    // The first start of the new version makes the projections again.
    await driver.exec("UPDATE meta SET value = '18' WHERE key = 'projection_version'");
    await check(await open());
  });

  it("holds the day in an optional field that 0.4.8 may ignore; imports have none", async () => {
    const { a } = await pair();
    const { event } = await answerIn(a, AMS, 101, 1, T0 + 1000);
    expect(event).toMatchObject({ notBefore: Date.UTC(2026, 2, 2, 3) });
    // The version 0.4.8 applies.
    expect(eventVersion(event)).toBe(1);

    const driver = await createNodeDriver();
    const repo = await createRepository(driver, { deviceId: "C", now: () => T0 });
    await repo.append(imported);
    await repo.append(event);
    const rows = await driver.exec("SELECT source, not_before FROM native_reviews ORDER BY rowid");
    expect(rows).toEqual([
      ...(imported as Extract<AppEvent, { type: "NativeNotesAdded" }>).reviews!.map(() => ({
        source: "apkg",
        not_before: null,
      })),
      { source: "vuurtoren", not_before: Date.UTC(2026, 2, 2, 3) },
    ]);
  });

  it("an undo on one device keeps a later answer from the other", async () => {
    const { a, b } = await pair();
    const first = await answer(a, 101, 1, T0 + 1000);
    await exchange(a, b);
    // B answers the card again; A, before syncing, takes its own answer back.
    await answer(b, 101, 3, T0 + 2000);
    a.at(T0 + 3000);
    expect(await a.repo.nativeLastReview("nl")).toMatchObject({ reviewId: first.id });
    await a.repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 101, reviewId: first.id });
    expect(await schedule(a, 101)).toEqual(due);
    await exchange(a, b);
    await expectSame(a, b);
    // A's answer is gone; B's counts, replayed on the card as it was before A's.
    expect((await a.repo.nativeReviews("nl")).map((r) => r.rating)).toEqual([3]);
    expect(await schedule(a, 101)).toEqual(answerCard(due, 3, T0 + 2000, ctx));
  });

  it("offers to undo only this device's own answer, while it is its card's latest", async () => {
    const { a, b } = await pair();
    const own = await answer(a, 101, 3, T0 + 1000);
    await exchange(a, b);
    // B did not give that answer: nothing to take back there.
    expect(await b.repo.nativeLastReview("nl")).toBeNull();
    expect(await a.repo.nativeLastReview("nl")).toMatchObject({ reviewId: own.id });
    // Once B answers the same card after it, A no longer offers it.
    await answer(b, 101, 1, T0 + 2000);
    await exchange(a, b);
    expect(await a.repo.nativeLastReview("nl")).toBeNull();
    expect(await b.repo.nativeLastReview("nl")).toMatchObject({ cardId: 101 });
  });

  it("still applies whole schedules written by earlier versions", async () => {
    const { b } = await pair();
    const moved = { ...due, due: T0 + 4 * DAY };
    await b.repo.importEvents([
      {
        id: "01JZZZZZZZZZZZZZZZZZZZZZZZ",
        deviceId: "OLD",
        hlc: `${String(T0 + 1000).padStart(15, "0")}-00000-OLD`,
        createdAt: T0 + 1000,
        v: 1,
        event: {
          type: "NativeCardsChanged",
          lang: "nl",
          reason: "reading",
          changes: [{ cardId: 101, schedule: moved }],
        },
      },
    ]);
    expect(await schedule(b, 101)).toEqual(moved);
  });

  it("compaction drops starter words added again, keeps new ones and a re-add after Undo", async () => {
    const driver = await createNodeDriver();
    const repo = await createRepository(driver, { deviceId: "dev1" });
    const starter = (ids: number[]): AppEvent => ({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      notes: ids.map((id) => ({
        id,
        notetypeId: WORD.id,
        fields: [`w${id}`, "", ""],
        tags: [],
        key: `w${id}`,
      })),
      cards: ids.map((id) => ({ id: id + 100, noteId: id, ord: 0, deck: "Dutch", position: id })),
    });
    await repo.append(starter([1, 2])); // the first device
    await repo.append(starter([1, 2])); // another device: the same words again
    await repo.append(starter([2, 3])); // partly new: stays
    await repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [1] });
    await repo.append(starter([1])); // added again after Undo: stays
    const before = await driver.exec("SELECT count(*) AS c FROM native_notes");
    const { removed } = await repo.compact();
    expect(removed).toBe(1);
    const left = await driver.exec(
      "SELECT count(*) AS c FROM events WHERE type = 'NativeNotesAdded'",
    );
    expect(left).toEqual([{ c: 3 }]);
    // Replaying what is left gives the same notes.
    expect(await driver.exec("SELECT count(*) AS c FROM native_notes")).toEqual(before);
  });

  it("compaction keeps the English to Dutch card of a word removed and added again", async () => {
    const driver = await createNodeDriver();
    const repo = await createRepository(driver, { deviceId: "dev1" });
    const add = (cardId: number, ord: number): AppEvent => ({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      notes: [{ id: 1, notetypeId: WORD.id, fields: ["w1", "", ""], tags: [], key: "w1" }],
      cards: [{ id: cardId, noteId: 1, ord, deck: "Dutch", position: ord }],
    });
    await repo.append(add(101, 0));
    await repo.append(add(1011, 1));
    await repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [1] });
    await repo.append(add(101, 0));
    await repo.append(add(1011, 1));
    const at = Date.UTC(2026, 11, 1);
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 1011,
      rating: 3,
      at,
      durationMs: 1000,
      schedule: answerCard(undefined, 3, at, {
        options: DEFAULT_DECK_OPTIONS,
        params: DEFAULT_FSRS_PARAMS,
      }),
    });
    const before = await repo.nativeCollection("nl", []);
    expect(before.cards).toHaveLength(2);
    await repo.compact();
    await repo.rebuild();
    expect(await repo.nativeCollection("nl", [])).toEqual(before);
  });

  it("compaction drops starter revisions written again, keeps one that applies over a change", async () => {
    const driver = await createNodeDriver();
    let t = T0;
    const repo = await createRepository(driver, { deviceId: "dev1", now: () => t++ });
    const note = (id: number, word: string, gloss: string) => ({
      id,
      notetypeId: WORD.id,
      fields: [word, gloss, `Een <b>${word}</b>.`, ""],
      tags: [],
      key: word,
      gloss,
      sentence: `Een ${word}.`,
    });
    const words = [note(1, "huis", "house"), note(2, "fiets", "bike"), note(3, "boom", "tree")];
    words.push(note(4, "kat", "cat"));
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [WORD],
      notes: words,
      cards: words.map((n) => ({
        id: n.id + 100,
        noteId: n.id,
        ord: 0,
        deck: "D",
        position: n.id,
      })),
    });
    const review = (cardId: number) =>
      repo.append({
        type: "CardReviewed",
        lang: "nl",
        cardId,
        rating: 3,
        at: (t += DAY),
        durationMs: 1,
        schedule: answerCard(undefined, 3, t, ctx),
      });
    // Only the translation changes: the old text stays, so the note keeps matching it.
    const translated = (n: ReturnType<typeof note>, english: string) => ({
      id: n.id,
      expect: { gloss: n.gloss, sentence: n.sentence },
      set: {
        fields: [n.fields[0]!, n.gloss, n.fields[2]!, english],
        gloss: n.gloss,
        sentenceTranslation: english,
      },
    });
    const same: AppEvent = {
      type: "NativeNotesRevised",
      lang: "nl",
      notes: [translated(words[0]!, "A house."), translated(words[1]!, "A bike.")],
    };
    // The English changes and the card starts again: a copy no longer matches.
    const fixed: AppEvent = {
      type: "NativeNotesRevised",
      lang: "nl",
      notes: [
        {
          id: 3,
          expect: { gloss: "tree", sentence: "Een boom." },
          set: { fields: ["boom", "tree (plant)", "", ""], gloss: "tree (plant)" },
          reset: true,
        },
      ],
    };
    // A reset that keeps the English matches again: a copy after an answer resets the card again.
    const restart: AppEvent = {
      type: "NativeNotesRevised",
      lang: "nl",
      notes: [{ ...translated(words[3]!, "A cat."), reset: true }],
    };
    for (const id of [101, 102, 103, 104]) await review(id);
    await repo.append(same);
    for (let i = 0; i < 16; i++) {
      await repo.append(same); // written again every session: goes
      if (i % 5 === 0) await review(101);
    }
    await repo.append(fixed);
    await review(103);
    await repo.append(fixed); // goes
    await repo.append(restart);
    await review(104);
    await repo.append(restart); // stays: it resets the answered card
    // Another revision of note 2 in between: the copy after it applies again and stays.
    await repo.append({
      type: "NativeNotesRevised",
      lang: "nl",
      notes: [translated(words[1]!, "One bike.")],
    });
    await repo.append(same);
    await repo.append(same); // goes
    // Note 1 taken out (Undo) and added again with its old text: the copy after it applies.
    await repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [1] });
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notes: [words[0]!],
      cards: [{ id: 101, noteId: 1, ord: 0, deck: "D", position: 1 }],
    });
    await repo.append(same);
    // The learner's own meaning for note 1: the copy after it stays (it may not match).
    await repo.append({
      type: "NativeNoteMeaningSet",
      lang: "nl",
      noteId: 1,
      key: "huis~home",
      gloss: "home",
    });
    await repo.append(same);
    // A later, different revision of note 2 still wins.
    await repo.append({
      type: "NativeNotesRevised",
      lang: "nl",
      notes: [
        {
          id: 2,
          expect: { gloss: "bike", sentence: "Een fiets." },
          set: { fields: ["fiets", "bicycle", "", ""], gloss: "bicycle" },
        },
      ],
    });
    const tables = async () => {
      const out: Record<string, Row[]> = {};
      for (const name of ["native_notes", "native_cards", "native_reviews"])
        out[name] = await driver.exec(`SELECT * FROM ${name} ORDER BY rowid`);
      return out;
    };
    const live = await tables();
    const two = live["native_notes"]!.find((r) => r["id"] === 2)!;
    expect(JSON.parse(String(two["data"]))).toMatchObject({
      gloss: "bicycle",
      sentenceTranslation: "A bike.",
    });
    const one = live["native_notes"]!.find((r) => r["id"] === 1)!;
    expect(JSON.parse(String(one["data"]))).toMatchObject({
      gloss: "home",
      sentenceTranslation: "A house.",
    });
    const count = async () =>
      (await driver.exec("SELECT count(*) AS c FROM events WHERE type = 'NativeNotesRevised'"))[0]![
        "c"
      ];
    expect(await count()).toBe(27);
    expect((await repo.compact()).removed).toBe(18);
    expect(await count()).toBe(9);
    expect((await repo.compact()).removed).toBe(0);
    await repo.rebuild();
    expect(await tables()).toEqual(live);
  });
});

describe("making imported words Vuurtoren words", () => {
  /**
   * With the index on `lang` first, SQLite read the whole list of the event again for each note and
   * card of the language.
   */
  it("finds each note and card by its id", async () => {
    const driver = await createNodeDriver();
    const plans: string[] = [];
    const repo = await createRepository({
      ...driver,
      exec: async (sql, params) => {
        if (/^UPDATE native_(notes SET notetype_id|cards SET deck)/.test(sql))
          for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
            plans.push(String(r["detail"]));
        return driver.exec(sql, params);
      },
    });
    await repo.append(imported);
    await repo.append({
      type: "NativeNotesConverted",
      lang: "nl",
      notetypes: [],
      decks: [],
      notes: imported.notes,
      cards: [{ id: 101, deck: "Dutch", position: 1 }],
    });
    expect(plans.filter((p) => p.includes("native_"))).toEqual([
      "SEARCH native_notes USING INTEGER PRIMARY KEY (rowid=?)",
      "SEARCH native_cards USING INTEGER PRIMARY KEY (rowid=?)",
    ]);
  });
});

describe("I know it never brings a card back sooner", () => {
  const later: CardSchedule = {
    ...mature,
    due: T0 + 365 * DAY,
    stability: 400,
    scheduledDays: 405,
  };
  const mark = knownSchedule(undefined, T0, () => 0.5);
  const known = (notSooner: boolean): AppEvent => ({
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "known",
    ...(notSooner ? { notSooner: true as const } : {}),
    changes: [101, 102].map((cardId) => ({ cardId, schedule: mark, suspended: false })),
  });
  /** Card 101 due in a year, card 102 new; then the mark, worked out from neither. */
  async function marked(notSooner: boolean) {
    const { repo } = await newRepo();
    await repo.append(imported);
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "undo",
      changes: [{ cardId: 101, schedule: later }],
    });
    await repo.append(known(notSooner));
    const cards = async () =>
      Promise.all([101, 102].map(async (id) => (await repo.nativeCard("nl", id))!.card.schedule));
    return { repo, cards };
  }

  it("keeps the later date of the card as it is, also after a rebuild", async () => {
    const { repo, cards } = await marked(true);
    const expected = [
      {
        ...mark,
        due: later.due,
        stability: 400,
        scheduledDays: 365,
        difficulty: later.difficulty,
        reps: later.reps + 1,
        lapses: later.lapses,
      },
      mark,
    ];
    expect(await cards()).toEqual(expected);
    await repo.rebuild();
    expect(await cards()).toEqual(expected);
  });

  it("applies an event of 0.4.9 as it was written", async () => {
    const { repo, cards } = await marked(false);
    expect(await cards()).toEqual([mark, mark]);
    await repo.rebuild();
    expect(await cards()).toEqual([mark, mark]);
  });
});

describe("cards in their steps, as in Anki (307)", () => {
  const MIN = 60_000;
  /** A moment on Sunday 1 March 2026, or on a day of March after it. */
  const at = (h: number, m = 0, s = 0, day = 1) => new Date(2026, 2, day, h, m, s).getTime();
  const DAY0 = at(4);
  const [KNOWN, A, B] = [101, 102, 103];

  interface Asked {
    list?: number[];
    retries?: number[];
    extra?: QueueExtra;
    hold?: boolean;
    ownSteps?: boolean;
  }

  /** Two new cards, A and B, and a known one that is due. */
  async function kit({ steps = [1, 10], file = ":memory:" } = {}) {
    let t = at(9);
    const open = async () => {
      const driver = await createNodeDriver(file);
      return { driver, repo: await createRepository(driver, { deviceId: "dev1", now: () => t++ }) };
    };
    let db = await open();
    const options = { ...DEFAULT_DECK_OPTIONS, learningSteps: steps };
    const [known, ...rest] = imported.cards;
    await db.repo.append({
      ...imported,
      decks: [{ name: "Dutch", options }],
      cards: [{ ...known!, schedule: { ...mature, due: DAY0 } }, ...rest],
    });
    const schedule = async (id: number) => (await db.repo.nativeCard("nl", id))?.card.schedule;
    return {
      repo: () => db.repo,
      schedule,
      reopen: async () => {
        await db.driver.close();
        db = await open();
      },
      /** The answer as the app writes it. */
      answer: async (id: number, rating: CardRating, when: number, via?: "practice") => {
        t = when;
        const previous = await schedule(id);
        const notBefore = nextStudyDayStart(when);
        const next = answerCard(previous, rating, when, { ...ctx, options }, notBefore);
        return db.repo.append({
          type: "CardReviewed",
          lang: "nl",
          cardId: id,
          rating,
          at: when,
          durationMs: 1000,
          schedule: cardNotBefore(next, notBefore),
          notBefore,
          ...(previous ? { previous } : {}),
          ...(via ? { via } : {}),
        });
      },
      queue: async (now: number, { list = [A, B], retries = [], extra, ...o }: Asked = {}) => {
        const q = await db.repo.nativePlannedQueue(
          "nl",
          now,
          studyDayStart(now),
          { ids: list },
          50,
          retries,
          extra,
          o,
        );
        return {
          cards: q.cards.map((c) => c.card.id),
          remaining: q.remaining,
          waiting: q.waiting,
          steps: q.steps,
          nextDue: q.nextDue,
        };
      },
    };
  }

  it("Again brings the card back when its minute is over, before the list", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10));
    expect(await k.queue(at(10, 0, 30))).toEqual({
      cards: [B],
      remaining: 1,
      waiting: 1,
      steps: 1,
      nextDue: at(10, 1),
    });
    expect(await k.queue(at(10, 1))).toEqual({
      cards: [A, B],
      remaining: 2,
      waiting: 0,
      steps: 1,
      nextDue: null,
    });
  });

  it("does not count a card in its steps as due or new", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10));
    const day = { ids: [A, B] };
    expect(await k.repo().nativePlannedQueue("nl", at(10, 1), DAY0, day, 50)).toMatchObject({
      due: 0,
      fresh: 1,
    });
  });

  it("a waiting card comes early when nothing else is left, and leaves after its last step", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10));
    await k.answer(A, 3, at(10, 1));
    await k.answer(B, 4, at(10, 1, 30));
    // Nine minutes early.
    expect(await k.queue(at(10, 2))).toEqual({
      cards: [A],
      remaining: 1,
      waiting: 0,
      steps: 1,
      nextDue: at(10, 11),
    });
    await k.answer(A, 3, at(10, 2));
    expect(await k.queue(at(10, 2, 10))).toMatchObject({ cards: [], steps: 0, waiting: 0 });
    expect((await k.schedule(A))!.due).toBeGreaterThan(at(4, 0, 0, 2));
  });

  it("the only card comes back after each of five misses", async () => {
    const k = await kit();
    for (let i = 0; i < 5; i++) {
      await k.answer(A, 1, at(10, 0, 10 * i));
      expect(await k.queue(at(10, 0, 10 * i + 1), { list: [A] })).toMatchObject({
        cards: [A],
        steps: 1,
      });
    }
  });

  it("a missed known card has one step of ten minutes, and one Good gives days", async () => {
    const k = await kit();
    await k.answer(KNOWN, 1, at(10));
    expect(await k.queue(at(10, 0, 1), { list: [KNOWN, A] })).toMatchObject({
      cards: [A],
      waiting: 1,
      nextDue: at(10, 10),
    });
    await k.answer(KNOWN, 3, at(10, 10));
    expect(await k.schedule(KNOWN)).toMatchObject({ state: 2 });
    expect((await k.schedule(KNOWN))!.due).toBeGreaterThanOrEqual(at(10, 10, 0, 2));
    expect(await k.queue(at(10, 11), { list: [KNOWN] })).toMatchObject({ cards: [], steps: 0 });
  });

  it("of the waiting cards the one just answered is not the first", async () => {
    const k = await kit();
    await k.answer(B, 3, at(9, 58));
    await k.answer(A, 1, at(10));
    // A is due at 10:01, B at 10:08.
    expect(await k.queue(at(10, 0, 10))).toMatchObject({ cards: [B, A], waiting: 0, steps: 2 });
    // Its minute is over: A comes first.
    expect(await k.queue(at(10, 1))).toMatchObject({ cards: [A, B], waiting: 0, steps: 2 });
  });

  it("a step that ends more than 20 minutes from now does not hold the run", async () => {
    const k = await kit({ steps: [1, 25] });
    await k.answer(A, 3, at(10));
    expect(await k.queue(at(10, 4), { list: [A] })).toEqual({
      cards: [],
      remaining: 0,
      waiting: 0,
      steps: 0,
      nextDue: at(10, 25),
    });
    expect(await k.queue(at(10, 5), { list: [A] })).toMatchObject({ cards: [A], steps: 1 });
  });

  it("holds the waiting cards back when asked to, not the ready ones", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10));
    const held = { list: [A], hold: true };
    expect(await k.queue(at(10, 0, 10), held)).toMatchObject({ cards: [], waiting: 1, steps: 1 });
    expect(await k.queue(at(10, 1), held)).toMatchObject({ cards: [A], waiting: 0, steps: 1 });
  });

  it("a run of named words has only its own cards back", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10));
    await k.answer(B, 1, at(10));
    const extra: QueueExtra = { kind: "due", count: 1, ids: [B] };
    const own = { list: [], extra, ownSteps: true };
    expect(await k.queue(at(10, 2), own)).toMatchObject({ cards: [B], steps: 1, waiting: 0 });
    expect(await k.queue(at(10, 2), { ...own, retries: [A] })).toMatchObject({
      cards: [A, B],
      steps: 2,
    });
    // Without `ownSteps` every card in a step comes.
    expect(await k.queue(at(10, 2), { ...own, ownSteps: false })).toMatchObject({ steps: 2 });
  });

  it("a card missed in a lesson is in its step; one on hold or answered in Anki is not", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10), "practice");
    await k.answer(B, 1, at(10));
    await k.repo().append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reverse",
      changes: [{ cardId: B, suspended: true }],
    });
    await k.repo().append({
      ...imported,
      notes: [{ id: 14, notetypeId: WORD.id, fields: ["kat", "cat", ""], tags: [], key: "kat" }],
      cards: [
        {
          id: 104,
          noteId: 14,
          ord: 0,
          deck: "Dutch",
          position: 3,
          schedule: answerCard(undefined, 1, at(10), ctx),
        },
      ],
      reviews: [{ cardId: 104, at: at(10), rating: 1, kind: "learn", durationMs: 1000 }],
    });
    expect(await k.queue(at(10, 5), { list: [A, B, 104] })).toMatchObject({
      cards: [A],
      steps: 1,
    });
  });

  it.each([
    ["in the same visit", false],
    ["after the database was closed", true],
  ])("Undo gives each step back and asks the card at once, %s", async (_, closed) => {
    const dir = mkdtempSync(join(tmpdir(), "vuurtoren-steps-"));
    try {
      const k = await kit({ file: join(dir, "vuurtoren.sqlite") });
      const before: (CardSchedule | undefined)[] = [];
      const ids: string[] = [];
      for (const [rating, when] of [
        [1, at(10)],
        [3, at(10, 1)],
        [3, at(10, 11)],
      ] as const) {
        before.push(await k.schedule(A));
        ids.push((await k.answer(A, rating, when)).id);
      }
      expect(await k.queue(at(10, 12), { list: [A] })).toMatchObject({ cards: [], steps: 0 });
      for (const steps of [1, 1, 0]) {
        if (closed) await k.reopen();
        const reviewId = ids.pop()!;
        await k.repo().append({ type: "CardReviewUndone", lang: "nl", cardId: A, reviewId });
        expect(await k.schedule(A)).toEqual(before.pop());
        expect(await k.queue(at(10, 12), { list: [A] })).toMatchObject({ cards: [A], steps });
      }
      await k.reopen();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a step that passes 4:00 is due when the new day starts, and is on its list", async () => {
    const k = await kit();
    await k.answer(A, 1, at(3, 50, 0, 2));
    await k.answer(A, 3, at(3, 55, 0, 2));
    const day = at(4, 0, 0, 2);
    expect((await k.schedule(A))!.due).toBe(day);
    expect(await k.queue(at(3, 56, 0, 2), { list: [A] })).toMatchObject({ cards: [], steps: 0 });
    const plan = await k.repo().nativeDayPlan("nl", day, day);
    expect(plan.ids).toContain(A);
    expect(await k.queue(day, { list: [A] })).toMatchObject({ cards: [A], steps: 0 });
    await k.answer(A, 3, day + MIN);
    expect(await k.schedule(A)).toMatchObject({ state: 2 });
  });

  it("a card whose steps are not done is there the next day, at the step where it was", async () => {
    const k = await kit();
    await k.answer(A, 1, at(22));
    const [day, now] = [at(4, 0, 0, 2), at(9, 0, 0, 2)];
    expect((await k.repo().nativeDayPlan("nl", now, day)).ids).toContain(A);
    expect(await k.queue(now, { list: [A] })).toMatchObject({ cards: [A], steps: 0, waiting: 0 });
    await k.answer(A, 3, now);
    expect(await k.schedule(A)).toMatchObject({ state: 1, learningSteps: 1, due: now + 10 * MIN });
    await k.answer(A, 3, now + 10 * MIN);
    expect(await k.schedule(A)).toMatchObject({ state: 2 });
  });

  it("tomorrow's cards are those due then and those in a step of today", async () => {
    const k = await kit();
    const [known, ...rest] = imported.cards;
    const { repo } = await newRepo();
    const schedule = { ...mature, due: at(12, 0, 0, 2) };
    await repo.append({ ...imported, cards: [{ ...known!, schedule }, ...rest] });
    expect(await repo.nativeDueTomorrow("nl", at(10))).toBe(1);
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: A,
      rating: 1,
      at: at(10),
      durationMs: 1000,
      schedule: answerCard(undefined, 1, at(10), ctx),
    });
    expect(await repo.nativeDueTomorrow("nl", at(10, 1))).toBe(2);
    // Nothing is counted for a card that left its steps for a later day.
    await k.answer(A, 4, at(10));
    expect(await k.repo().nativeDueTomorrow("nl", at(10, 1))).toBe(0);
  });

  it("a card's answers say when their day ended and what the card was before them", async () => {
    const k = await kit();
    await k.answer(A, 1, at(10));
    const step = await k.schedule(A);
    await k.answer(A, 3, at(10, 1));
    const answers = await k.repo().nativeCardReviews("nl", [A]);
    const notBefore = at(4, 0, 0, 2);
    const one = { cardId: A, kind: "learn", durationMs: 1000, notBefore };
    expect(answers).toEqual([
      { ...one, at: at(10), rating: 1 },
      { ...one, at: at(10, 1), rating: 3, before: step },
    ]);
    expect((await k.repo().nativeCardReviews("nl", [KNOWN]))[0]).toEqual(imported.reviews![0]);
  });
});
