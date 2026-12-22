/**
 * NativeCardsMerged: the notes of one word become one, on every device and whatever arrives when.
 * A 0.4.9 device keeps the event without applying it and goes on writing about the cards it shows,
 * so a device here that has not received the merge yet stands for it: both write the same events.
 */
import {
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNote,
  type NativeNotetype,
  answerCard,
  contentOf,
  joinedSchedule,
  knownSchedule,
  newContent,
  replayReviews,
  sameAnswerId,
} from "@app/core";
import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { SCHEMA_VERSION } from "./schema.js";
import { openVault, syncOnce } from "./sync/engine.js";
import { LIGHT_ARGON2, memoryStore } from "./testing.js";
import type { AppEvent, NativeCardChange, NativeWordNote, SqlDriver, WordMerge } from "./types.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 12);
const CTX = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };

const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss"],
  templates: [{ name: "R", front: "{{Word}}", back: "{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss" },
};

/** Good every four days, the last time `last` days before T0. */
const history = (cardId: number, n: number, last: number): CardReview[] =>
  Array.from({ length: n }, (_, i) => ({
    cardId,
    at: T0 - (last + 4 * (n - 1 - i)) * DAY + cardId * 1000,
    rating: 3,
    kind: i ? "review" : "learn",
    durationMs: 1000,
  }));

interface Seed {
  id: number;
  origin: "vuurtoren" | "anki";
  key?: string;
  /** Answers on its card `id * 10`, and when the last one was (days before T0). */
  answers: number;
  last?: number;
  note?: Partial<NativeNote>;
  /** Reviews in place of `answers`. */
  reviews?: CardReview[];
  held?: boolean;
}

const added = (s: Seed): AppEvent => {
  const card = s.id * 10;
  const reviews = s.reviews ?? history(card, s.answers, s.last ?? 3);
  const schedule = replayReviews(reviews, CTX);
  const key = s.key ?? "fiets";
  return {
    type: "NativeNotesAdded",
    lang: "nl",
    origin: s.origin,
    notetypes: [WORD],
    decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
    notes: [{ id: s.id, notetypeId: WORD.id, fields: [key], tags: [], key, ...s.note }],
    cards: [
      {
        id: card,
        noteId: s.id,
        ord: 0,
        deck: "Dutch",
        position: 0,
        ...(schedule ? { schedule } : {}),
        ...(s.held ? { suspended: true } : {}),
      },
    ],
    reviews,
  };
};

const STARTER: Seed = { id: 5, origin: "vuurtoren", answers: 9, note: { gloss: "bike" } };
const ANKI: Seed = {
  id: 20,
  origin: "anki",
  answers: 2,
  last: 10,
  note: { gloss: "my old bike", sentence: "Mijn fiets.", tags: ["week-3"] },
};

interface Device {
  repo: VuurtorenRepository;
  driver: SqlDriver;
}

let clock = T0;
async function device(id: string): Promise<Device> {
  const driver = await createNodeDriver();
  return { driver, repo: await createRepository(driver, { deviceId: id, now: () => clock++ }) };
}

/** Devices on one place, through the real encrypted sync. */
async function devices(...names: string[]) {
  const store = memoryStore();
  const { key } = await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2);
  const list = await Promise.all(names.map((n) => device(n.repeat(12).slice(0, 12))));
  const sync = async (d: Device) => {
    const r = await syncOnce(d.repo, store, key, { deviceName: "x" });
    expect(r.problems).toEqual([]);
  };
  return { list, sync };
}

/**
 * The merge as the web app works it out (mergeWords.ts), from what `repo` holds. It leaves out the
 * English to Dutch cards, as on a device that did not have them yet.
 */
async function merge(repo: VuurtorenRepository, keep: number, from: number[]): Promise<AppEvent> {
  const col = await repo.nativeCollection("nl", []);
  const note = (id: number) => col.notes.find((n) => n.id === id)!;
  const cards = [keep, ...from].flatMap((id) => col.cards.filter((c) => c.noteId === id && !c.ord));
  const gloss = note(keep).gloss ?? from.map((id) => note(id).gloss).find(Boolean);
  const giver = from.map(note).find((n) => n.sentence);
  const fill = {
    ...(!note(keep).gloss && gloss ? { gloss } : {}),
    ...(!note(keep).sentence && giver ? { sentence: giver.sentence! } : {}),
  };
  const [card, ...gone] = cards;
  const m: WordMerge = {
    keep,
    from,
    fill,
    more: newContent({ ...note(keep), ...fill }, from.map(note).map(contentOf)),
    tags: from.flatMap((id) => note(id).tags),
    cards: [
      {
        card: card!.id,
        from: gone.map((c) => c.id),
        before: cards.map(({ schedule: s }) =>
          s ? { lastReview: s.lastReview, due: s.due, stability: s.stability } : null,
        ),
        schedule: joinedSchedule(
          cards.flatMap((c) =>
            c.schedule
              ? [
                  {
                    schedule: c.schedule,
                    answers: col.reviews.filter((r) => r.cardId === c.id),
                  },
                ]
              : [],
          ),
          CTX,
        ),
        suspended: (cards.some((c) => c.schedule) ? cards.filter((c) => c.schedule) : cards).every(
          (c) => c.suspended === true,
        ),
      },
    ],
    moves: [],
  };
  return { type: "NativeCardsMerged", lang: "nl", merges: [m] };
}

/** The card answered on `repo`, as its review screen writes it. */
async function answer(repo: VuurtorenRepository, cardId: number, at: number, rating: 1 | 3 = 3) {
  const previous = (await repo.nativeCard("nl", cardId))!.card.schedule;
  return repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId,
    rating,
    at,
    durationMs: 1000,
    schedule: answerCard(previous, rating, at, CTX),
    ...(previous ? { previous } : {}),
  });
}

/** Every native table, without the ids of the answers (event ids, new in each run). */
async function tables({ driver }: Device) {
  const all = async (sql: string) =>
    (await driver.exec(sql)).map((r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          typeof v === "string" && v.startsWith("{") ? (JSON.parse(v) as unknown) : v,
        ]),
      ),
    );
  return {
    notes: await all("SELECT id, key, data FROM native_notes ORDER BY id"),
    cards: await all("SELECT * FROM native_cards ORDER BY id"),
    reviews: await all(
      "SELECT card_id, at, rating, kind, source, previous FROM native_reviews ORDER BY at, card_id, rating",
    ),
    noteMoves: await all("SELECT * FROM native_note_moves ORDER BY note"),
    cardMoves: await all("SELECT * FROM native_card_moves ORDER BY card"),
  };
}

const wordOf = async (repo: VuurtorenRepository, key = "fiets"): Promise<NativeWordNote[]> =>
  (await repo.nativeWordNotes("nl")).filter((n) => n.note.key === key);
const scheduleOf = async (repo: VuurtorenRepository, card: number) =>
  (await repo.nativeCard("nl", card))?.card.schedule;
const seconds = (list: readonly CardReview[]) => list.map(sameAnswerId).sort();

/**
 * A merges on one device while `old`, which does not know of it, writes something later. Both
 * orders of arrival at a third device, and a rebuild, have to give the same on all three.
 */
async function mixed(
  old: (repo: VuurtorenRepository) => Promise<unknown>,
  seeds: Seed[] = [STARTER, ANKI],
  mergeOn: (repo: VuurtorenRepository) => Promise<unknown> = async (repo) =>
    repo.append(await merge(repo, 5, [20])),
  /** `shared` is on every device before; with `oldFirst` the other device writes before the merge. */
  {
    shared,
    oldFirst = false,
  }: {
    shared?: (repo: VuurtorenRepository) => Promise<unknown>;
    oldFirst?: boolean;
  } = {},
) {
  const results = [];
  for (const mergeFirst of [true, false]) {
    clock = T0;
    const { list, sync } = await devices("a", "b", "c");
    const [a, b, c] = list as [Device, Device, Device];
    for (const s of seeds) await a.repo.append(added(s));
    await shared?.(a.repo);
    await sync(a);
    await sync(b);
    if (oldFirst) await old(b.repo);
    clock += 60_000;
    await mergeOn(a.repo);
    const before = await tables(a);
    clock += 60_000;
    if (!oldFirst) await old(b.repo);
    for (const d of mergeFirst ? [a, c, b, c, a] : [b, c, a, c, b]) await sync(d);
    const got = await tables(c);
    expect(await tables(a)).toEqual(got);
    expect(await tables(b)).toEqual(got);
    for (const d of [a, b, c]) {
      await d.repo.rebuild();
      expect(await tables(d)).toEqual(got);
    }
    results.push({ repo: c.repo, driver: c.driver, before, got });
  }
  expect(results[1]!.got).toEqual(results[0]!.got);
  return results[0]!;
}

describe("notes of one word become one", () => {
  async function single(...seeds: Seed[]) {
    clock = T0;
    const d = await device("one");
    for (const s of seeds) await d.repo.append(added(s));
    return d;
  }

  it("the answers move, the other card is gone, and its content is on the note", async () => {
    const { repo } = await single(STARTER, ANKI);
    const event = await merge(repo, 5, [20]);
    await repo.append(event);
    expect((await repo.nativeReviews("nl")).map((r) => r.cardId)).toEqual(Array(11).fill(50));
    expect(await repo.nativeCard("nl", 200)).toBeNull();
    const [n] = await wordOf(repo);
    expect(n!.reviews).toBe(11);
    expect(n!.note).toMatchObject({
      id: 5,
      gloss: "bike",
      sentence: "Mijn fiets.",
      tags: ["week-3"],
      more: { glosses: ["my old bike"] },
    });
    expect(await scheduleOf(repo, 50)).toEqual(
      (event as { merges: WordMerge[] }).merges[0]!.cards[0]!.schedule,
    );
    expect(await repo.nativeMerged("nl")).toEqual({
      notes: new Map([[5, [20]]]),
      cards: new Map([[50, [200]]]),
    });
  });

  it("the schedule in the event is used as it is while the cards are as they were for it", async () => {
    const { repo } = await single(STARTER, ANKI);
    const event = (await merge(repo, 5, [20])) as Extract<AppEvent, { type: "NativeCardsMerged" }>;
    const entry = event.merges[0]!.cards[0]!;
    entry.schedule = { ...entry.schedule!, stability: 123 };
    await repo.append(event);
    expect((await scheduleOf(repo, 50))!.stability).toBe(123);
  });

  it("the same answer counts once", async () => {
    const twin = history(200, 9, 3).map((r) => ({ ...r, at: r.at - 200_000 + 50_000 + 300 }));
    const { repo } = await single(STARTER, { ...ANKI, reviews: twin });
    await repo.append(await merge(repo, 5, [20]));
    expect(await repo.nativeReviews("nl")).toHaveLength(9);
  });

  it("a direction only the other note has moves with its answers", async () => {
    const { repo } = await single(STARTER, ANKI);
    const reverse = history(201, 3, 1);
    await repo.append({
      ...(added({ ...ANKI, reviews: reverse }) as Extract<AppEvent, { type: "NativeNotesAdded" }>),
      cards: [
        {
          id: 201,
          noteId: 20,
          ord: 1,
          deck: "Dutch",
          position: 1,
          schedule: replayReviews(reverse, CTX)!,
        },
      ],
    });
    // Also when the merge was worked out without it.
    await repo.append(await merge(repo, 5, [20]));
    const view = (await repo.nativeCard("nl", 201))!;
    expect(view.card.noteId).toBe(5);
    expect(view.card.schedule).toEqual(replayReviews(reverse, CTX));
    expect((await wordOf(repo))[0]!.reviews).toBe(14);
  });

  it("a date set by hand on one card is no reset for the joined answers", async () => {
    const anki = history(200, 5, 10);
    anki.push({ cardId: 200, at: T0 - 9 * DAY, rating: 0, kind: "manual", durationMs: 0 });
    const { repo } = await single({ ...ANKI, reviews: anki }, { ...STARTER, answers: 1, last: 2 });
    await repo.append(await merge(repo, 20, [5]));
    const joined = await repo.nativeReviews("nl");
    expect(joined.map((r) => r.rating)).toEqual([3, 3, 3, 3, 3, 0, 3]);
    expect(replayReviews(joined, CTX)!.reps).toBe(6);
    expect(joined[0]!.kind).toBe("learn");
  });

  it("a card made new again keeps its reset when the other card has no answers", async () => {
    const anki = history(200, 5, 10);
    anki.push({ cardId: 200, at: T0 - 9 * DAY, rating: 0, kind: "manual", durationMs: 0 });
    anki.push({ cardId: 200, at: T0 - 8 * DAY, rating: 3, kind: "learn", durationMs: 0 });
    const { repo } = await single({ ...ANKI, reviews: anki }, { ...STARTER, answers: 0 });
    await repo.append(await merge(repo, 20, [5]));
    expect(replayReviews(await repo.nativeReviews("nl"), CTX)!.reps).toBe(1);
  });

  it("an answer from before the merge can be taken back, and one after it", async () => {
    const { repo } = await single(STARTER, ANKI);
    const early = await answer(repo, 200, T0);
    await repo.append(await merge(repo, 5, [20]));
    const merged = await scheduleOf(repo, 50);
    const late = await answer(repo, 50, T0 + DAY);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 50, reviewId: late.id });
    expect(await scheduleOf(repo, 50)).toEqual(merged);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 200, reviewId: early.id });
    const left = await repo.nativeReviews("nl");
    expect(left).toHaveLength(11);
    expect(await scheduleOf(repo, 50)).toEqual(replayReviews(left, CTX));
  });

  it("after Learn it again, Undo of the next answer leaves the card new", async () => {
    const { repo } = await single(STARTER, ANKI);
    await answer(repo, 50, T0);
    await repo.append(await merge(repo, 5, [20]));
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "undo",
      changes: [{ cardId: 50, schedule: null, suspended: false, merged: [200] }],
    });
    const again = await answer(repo, 50, T0 + DAY);
    expect((await scheduleOf(repo, 50))!.reps).toBe(1);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 50, reviewId: again.id });
    expect(await scheduleOf(repo, 50)).toBeUndefined();
  });

  it("a card first met today still counts as today's new card after the merge", async () => {
    const other: Seed = { id: 30, origin: "vuurtoren", key: "hond", answers: 0 };
    const { repo } = await single({ ...STARTER, answers: 0 }, { ...ANKI, answers: 0 }, other);
    await answer(repo, 50, T0);
    // One new card a day, and that was it.
    const queue = async () =>
      (await repo.nativeQueueCounts("nl", T0 + 1000, T0 - DAY / 4, 1)).fresh;
    expect(await queue()).toBe(0);
    await repo.append(await merge(repo, 5, [20]));
    expect(await queue()).toBe(0);
  });

  it("the later of two merges in a row leads to the last card", async () => {
    const { repo } = await single(STARTER, ANKI, { id: 30, origin: "anki", answers: 1, last: 20 });
    await repo.append(await merge(repo, 5, [20]));
    await repo.append(await merge(repo, 30, [5]));
    expect(await repo.nativeMerged("nl")).toEqual({
      notes: new Map([[30, [5, 20]]]),
      cards: new Map([[300, [50, 200]]]),
    });
    await answer(repo, 300, T0);
    expect(await repo.nativeReviews("nl")).toHaveLength(13);
  });

  it("a database of 0.4.9 with the event in its log opens with one replay and keeps everything", async () => {
    const { repo, driver } = await single(STARTER, ANKI);
    await repo.append(await merge(repo, 5, [20]));
    const wanted = await tables({ repo, driver });
    const log = await repo.eventCount();
    // Back to what 0.4.9 left: its schema, its projections, and the note of an event it kept.
    await driver.exec("DROP TABLE native_note_moves");
    await driver.exec("DROP TABLE native_card_moves");
    await driver.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
    await driver.exec("UPDATE meta SET value = '18' WHERE key = 'projection_version'");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')");
    let replays = 0;
    const probe = { replayed: () => void replays++ };
    const again = await createRepository(driver, { probe });
    expect(replays).toBe(1);
    expect(await tables({ repo: again, driver })).toEqual(wanted);
    expect(await again.eventCount()).toBe(log);
    expect(await again.hasNewerEvents()).toBe(false);
    await createRepository(driver, { probe });
    expect(replays).toBe(1);
  });
});

describe("a device that does not know of the merge", () => {
  it("a late answer follows the card, given before or after the merge", async () => {
    const T1 = T0 + 1000;
    const T2 = T0 + 2 * DAY;
    const { repo } = await mixed(async (old) => {
      await answer(old, 200, T1);
      await answer(old, 200, T2);
    });
    const all = await repo.nativeReviews("nl");
    expect(all.filter((r) => r.cardId === 50)).toHaveLength(13);
    expect(all).toHaveLength(13);
    expect((await scheduleOf(repo, 50))!.lastReview).toBe(T2);
  });

  it("an answer from before the card's last one counts, and the date stays", async () => {
    const ids: string[] = [];
    const { repo, before } = await mixed(
      async (old) => {
        ids.push((await answer(old, 200, T0 + DAY)).id);
      },
      [STARTER, ANKI],
      async (a) => {
        await answer(a, 50, T0 + 2 * DAY);
        await a.append(await merge(a, 5, [20]));
      },
    );
    const merged = (before.cards[0] as unknown as { schedule: CardSchedule }).schedule;
    expect(await scheduleOf(repo, 50)).toEqual(merged);
    expect(await repo.nativeReviews("nl")).toHaveLength(13);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 200, reviewId: ids[0]! });
    expect(await repo.nativeReviews("nl")).toHaveLength(12);
  });

  it("one answer given to both of its cards counts once", async () => {
    const { repo } = await mixed(async (old) => {
      await answer(old, 50, T0 + DAY);
      await answer(old, 200, T0 + DAY + 300);
    });
    expect(await repo.nativeReviews("nl")).toHaveLength(12);
    expect((await scheduleOf(repo, 50))!.reps).toBe(12);
  });

  it("a text it changed before the merge is on the word", async () => {
    clock = T0;
    const { list, sync } = await devices("a", "b");
    const [a, b] = list as [Device, Device];
    for (const s of [STARTER, ANKI]) await a.repo.append(added(s));
    await sync(a);
    await sync(b);
    await b.repo.append({
      type: "NativeNoteMeaningSet",
      lang: "nl",
      noteId: 20,
      gloss: "granny bike",
      key: "fiets",
    });
    clock += 60_000;
    await a.repo.append(await merge(a.repo, 5, [20]));
    for (const d of [b, a, b]) await sync(d);
    expect(await tables(a)).toEqual(await tables(b));
    expect((await wordOf(a.repo))[0]!.note.more?.glosses).toContain("granny bike");
  });

  it.each([
    ["in one event", [[501, 2001]]],
    ["the word's own first", [[501], [2001]]],
    ["the other one first", [[2001], [501]]],
  ])("its English to Dutch cards for both notes become one: %s", async (_, events) => {
    const { repo } = await mixed(async (old) => {
      for (const ids of events)
        await old.append({
          ...(added(ANKI) as Extract<AppEvent, { type: "NativeNotesAdded" }>),
          notes: [],
          reviews: [],
          cards: ids.map((id) => ({
            id,
            noteId: Math.floor(id / 100),
            ord: 1,
            deck: "Dutch",
            position: 1,
          })),
        });
      for (const id of [501, 2001]) await answer(old, id, T0 + id * 1000);
    });
    const cards = (await repo.nativeCollection("nl", [])).cards;
    expect(cards.map((c) => [c.noteId, c.ord])).toEqual([
      [5, 0],
      [5, 1],
    ]);
    expect((await wordOf(repo))[0]!.reviews).toBe(13);
    expect(cards[1]!.schedule!.reps).toBe(2);
  });

  it("an answer the merge had not seen counts in its schedule", async () => {
    clock = T0;
    const { list, sync } = await devices("a", "b");
    const [a, b] = list as [Device, Device];
    for (const s of [STARTER, ANKI]) await a.repo.append(added(s));
    await sync(a);
    await sync(b);
    await answer(b.repo, 200, T0 + 1000, 1);
    clock += 60_000;
    await a.repo.append(await merge(a.repo, 5, [20]));
    for (const d of [b, a, b]) await sync(d);
    expect(await tables(a)).toEqual(await tables(b));
    const s = (await scheduleOf(a.repo, 50))!;
    expect([s.lastReview, s.lapses]).toEqual([T0 + 1000, 1]);
  });

  it("A: its own merge by itself does not take the word away", async () => {
    const { repo } = await mixed(async (old) => {
      for (let i = 1; i <= 10; i++) await answer(old, 200, T0 + i * DAY);
      await old.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5] });
    });
    const [n, ...more] = await wordOf(repo);
    expect(more).toEqual([]);
    expect([n!.note.id, n!.reviews]).toEqual([5, 21]);
  });

  it("A2: its merge of a near pair does not take the word away", async () => {
    const { repo } = await mixed(
      async (old) => {
        await old.append({
          type: "NativeNotesFilled",
          lang: "nl",
          notes: [{ id: 40, fill: { aliases: ["fiets"] } }],
        });
        await old.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5] });
      },
      [STARTER, ANKI, { id: 40, origin: "vuurtoren", key: "fietsen", answers: 12 }],
    );
    expect((await wordOf(repo)).map((n) => [n.note.id, n.reviews])).toEqual([[5, 11]]);
    expect((await wordOf(repo, "fietsen")).map((n) => n.reviews)).toEqual([12]);
  });

  it("A2: what it fills in on the note that went reaches the word", async () => {
    const { repo } = await mixed((old) =>
      old.append({
        type: "NativeNotesFilled",
        lang: "nl",
        notes: [{ id: 20, fill: { article: "de", gloss: "to cycle", aliases: ["fietsen"] } }],
      }),
    );
    expect((await wordOf(repo))[0]!.note).toMatchObject({
      article: "de",
      gloss: "bike",
      aliases: ["fietsen"],
      more: { glosses: ["my old bike", "to cycle"] },
    });
  });

  it.each([50, 200])(
    "B: 'I know it' on card %i and its Undo keep the merged memory",
    async (id) => {
      const { repo } = await mixed(async (old) => {
        const own = (await scheduleOf(old, id))!;
        const mark = (schedule: CardSchedule, reason: "known" | "undo"): AppEvent => ({
          type: "NativeCardsChanged",
          lang: "nl",
          reason,
          changes: [{ cardId: id, schedule, suspended: false }],
        });
        await old.append(
          mark(
            knownSchedule(undefined, T0 + DAY, () => 0.5),
            "known",
          ),
        );
        await old.append(mark(own, "undo"));
      });
      const all = await repo.nativeReviews("nl");
      expect(all).toHaveLength(11);
      expect(await scheduleOf(repo, 50)).toEqual(replayReviews(all, CTX));
    },
  );

  it.each([50, 200])("'I know it' on card %i does not weaken the merged memory", async (id) => {
    const mark = knownSchedule(undefined, T0 + DAY, () => 0.5);
    const { repo, before } = await mixed((old) =>
      old.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "known",
        changes: [{ cardId: id, schedule: mark, suspended: false }],
      }),
    );
    const merged = (before.cards[0] as unknown as { schedule: CardSchedule }).schedule;
    const got = (await scheduleOf(repo, 50))!;
    expect(got.stability).toBe(Math.max(merged.stability, mark.stability));
    expect(merged.stability).toBeGreaterThan(mark.stability);
    expect([got.due, got.lastReview]).toEqual([Math.max(merged.due, mark.due), T0 + DAY]);
  });

  it("its tuning, worked out without the other answers, does not replace the memory", async () => {
    const params = [...DEFAULT_FSRS_PARAMS];
    const tuned = (merged?: number[]) => async (repo: VuurtorenRepository) => {
      const { lastReview } = (await scheduleOf(repo, 50))!;
      const memory = { stability: 7, difficulty: 7, lastReview };
      await repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "memory",
        params,
        changes: [{ cardId: 50, memory, ...(merged ? { merged } : {}) }],
      });
    };
    const { repo, before } = await mixed(tuned());
    const merged = (before.cards[0] as unknown as { schedule: CardSchedule }).schedule;
    expect(await scheduleOf(repo, 50)).toEqual(merged);
    // Worked out from all of the answers, it counts.
    await tuned([200])(repo);
    expect((await scheduleOf(repo, 50))!.stability).toBe(7);
  });

  it("C: Convert there keeps what the merge put on the note", async () => {
    const { repo } = await mixed((old) =>
      old.append({
        type: "NativeNotesConverted",
        lang: "nl",
        notetypes: [WORD],
        decks: [],
        cards: [],
        notes: [
          {
            id: 5,
            notetypeId: WORD.id,
            fields: ["de fiets"],
            tags: [],
            key: "fiets",
            article: "de",
            gloss: "bicycle",
            sentence: "Een fiets.",
          },
        ],
      }),
    );
    expect((await wordOf(repo))[0]!.note).toMatchObject({
      fields: ["de fiets"],
      article: "de",
      gloss: "bicycle",
      sentence: "Een fiets.",
      tags: ["week-3"],
      more: { glosses: ["bike", "my old bike"], sentences: [{ text: "Mijn fiets." }] },
    });
  });

  it("D: the Anki deck imported again adds only its new answers, to the card that stayed", async () => {
    const again = [
      ...history(200, 2, 10),
      { cardId: 200, at: T0 + DAY, rating: 1 as const, kind: "review" as const, durationMs: 1 },
    ];
    const { repo } = await mixed((old) => old.append(added({ ...ANKI, reviews: again })));
    expect((await wordOf(repo)).map((n) => [n.note.id, n.reviews])).toEqual([[5, 12]]);
    const s = (await scheduleOf(repo, 50))!;
    expect([s.lastReview, s.lapses]).toEqual([T0 + DAY, 1]);
    // And once more: nothing.
    const before = await repo.nativeReviews("nl");
    await repo.append(added({ ...ANKI, reviews: again }));
    expect(await repo.nativeReviews("nl")).toEqual(before);
    expect(await scheduleOf(repo, 50)).toEqual(s);
  });
});

describe("done before the merge and synced after it", () => {
  const change = (cardId: number, reason: "undo" | "first", to: Partial<NativeCardChange>) =>
    ({
      type: "NativeCardsChanged",
      lang: "nl",
      reason,
      changes: [{ cardId, suspended: false, ...to }],
    }) satisfies AppEvent;
  const mergeOn = async (a: VuurtorenRepository) => a.append(await merge(a, 5, [20]));

  it.each([
    ["the card answered last", 50, 200],
    ["the card not answered last", 200, 50],
  ])("an Undo of Again on %s stays", async (_, id, other) => {
    const again: string[] = [];
    const { repo } = await mixed(
      (b) =>
        b.append({
          type: "CardReviewUndone",
          lang: "nl",
          cardId: id,
          reviewId: again.at(-1)!,
        }),
      [STARTER, ANKI],
      mergeOn,
      {
        oldFirst: true,
        shared: async (a) => {
          if (id === 200) await answer(a, other, T0 + 2 * DAY);
          again.push((await answer(a, id, T0 + DAY, 1)).id);
        },
      },
    );
    const all = await repo.nativeReviews("nl");
    expect(all.filter((r) => r.rating === 1)).toEqual([]);
    const s = (await scheduleOf(repo, 50))!;
    expect([s.lapses, s.reps]).toEqual([0, all.length]);
    expect(s.lastReview).toBe(Math.max(...all.map((r) => r.at)));
  });

  it("Learn it again stays: the card is new when the other one is", async () => {
    const { repo } = await mixed(
      (b) => b.append(change(50, "undo", { schedule: null })),
      [STARTER, { ...ANKI, answers: 0 }],
      mergeOn,
      { oldFirst: true },
    );
    expect(await scheduleOf(repo, 50)).toBeUndefined();
    expect(await repo.nativeReviews("nl")).toHaveLength(9);
  });

  it("Learn it again stays: only the other card's memory counts", async () => {
    const { repo } = await mixed(
      (b) => b.append(change(200, "undo", { schedule: null })),
      [STARTER, ANKI],
      mergeOn,
      { oldFirst: true },
    );
    expect(await scheduleOf(repo, 50)).toEqual(replayReviews(history(50, 9, 3), CTX));
  });

  it("a card taken off hold stays off hold", async () => {
    const { repo } = await mixed(
      (b) => b.append(change(50, "first", { position: -1 })),
      [
        { ...STARTER, answers: 0, held: true },
        { ...ANKI, answers: 0, held: true },
      ],
      mergeOn,
      { oldFirst: true },
    );
    expect((await repo.nativeCard("nl", 50))!.card.suspended).toBeFalsy();
  });

  it("a card taken off hold stays off hold when the other one was taken out", async () => {
    const { repo } = await mixed(
      async (b) => {
        await b.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5] });
        await b.append(change(200, "first", { position: -1 }));
      },
      [
        { ...STARTER, answers: 0, held: true },
        { ...ANKI, answers: 0, held: true },
      ],
      mergeOn,
      { oldFirst: true },
    );
    expect((await repo.nativeCard("nl", 200))!.card.suspended).toBeFalsy();
  });

  it("a tuning stays: the merged memory is worked out with its parameters", async () => {
    const params = [...DEFAULT_FSRS_PARAMS];
    params[2]! *= 2;
    params[8]! *= 1.1;
    const ctx = { ...CTX, params };
    const { repo } = await mixed(
      async (b) => {
        await b.append({
          type: "FsrsParamsSet",
          lang: "nl",
          params,
          reviews: 11,
        });
        await b.append({
          type: "NativeCardsChanged",
          lang: "nl",
          reason: "memory",
          params,
          changes: [history(50, 9, 3), history(200, 2, 10)].map((list) => {
            const { stability, difficulty, lastReview } = replayReviews(list, ctx)!;
            return { cardId: list[0]!.cardId, memory: { stability, difficulty, lastReview } };
          }),
        });
      },
      [STARTER, ANKI],
      mergeOn,
      { oldFirst: true },
    );
    const all = await repo.nativeReviews("nl");
    expect((await scheduleOf(repo, 50))!.stability).toBe(replayReviews(all, ctx)!.stability);
    expect(replayReviews(all, ctx)!.stability).not.toBe(replayReviews(all, CTX)!.stability);
  });

  it("cards put on hold stay on hold", async () => {
    const { repo } = await mixed(
      (b) =>
        b.append({
          type: "NativeCardsChanged",
          lang: "nl",
          reason: "reverse",
          changes: [50, 200].map((cardId) => ({ cardId, suspended: true })),
        }),
      [STARTER, ANKI],
      mergeOn,
      { oldFirst: true },
    );
    expect((await repo.nativeCard("nl", 50))!.card.suspended).toBe(true);
  });

  it("an Again from before another merge counts also under a later 'I know it'", async () => {
    const mark = knownSchedule(undefined, T0 + 2 * DAY, () => 0.5);
    const { repo } = await mixed(
      async (b) => {
        await answer(b, 50, T0 + DAY, 1);
        await b.append(await merge(b, 20, [5]));
      },
      [STARTER, ANKI, { id: 30, origin: "anki", answers: 12, last: 2 }],
      async (a) => {
        await a.append({
          type: "NativeCardsChanged",
          lang: "nl",
          reason: "known",
          changes: [{ cardId: 200, schedule: mark, suspended: false }],
        });
        await a.append(await merge(a, 20, [5, 30]));
      },
      { oldFirst: true },
    );
    // The third card was last answered before the Again, so its later date does not hold.
    expect((await scheduleOf(repo, 200))!.due).toBe(mark.due);
  });
});

describe("two devices merge at the same time", () => {
  const THIRD: Seed = {
    id: 30,
    origin: "anki",
    answers: 4,
    last: 6,
    note: { gloss: "push bike", sentence: "Haar fiets.", sentenceTranslation: "Her bike." },
  };

  it.each([
    ["the other way round", 20, [5]],
    ["into a third note", 30, [5, 20]],
    ["a third note into the one that went", 20, [30]],
    ["a third note into the one that stayed", 5, [30]],
  ])("%s: one word with everything, the same on both", async (_, keep, from) => {
    const { repo } = await mixed(
      async (b) => b.append(await merge(b, keep, from)),
      [STARTER, ANKI, THIRD],
    );
    const left = [keep, ...from].includes(30) ? [] : [30];
    const words = await wordOf(repo);
    expect(words).toHaveLength(1 + left.length);
    const word = words.find((w) => w.note.id !== left[0])!;
    const own = [STARTER, ANKI, THIRD].filter((s) => !left.includes(s.id));
    expect(word.reviews).toBe(own.reduce((n, s) => n + s.answers, 0));
    const has = contentOf(word.note);
    expect([...has.glosses].sort()).toEqual(own.map((s) => s.note!.gloss!).sort());
    expect(has.sentences.map((s) => s.text).sort()).toEqual(
      own.flatMap((s) => s.note!.sentence ?? []).sort(),
    );
    for (const s of has.sentences)
      expect(s.translation).toBe(s.text === "Haar fiets." ? "Her bike." : undefined);
    const card = (await repo.nativeCollection("nl", [])).cards.find(
      (c) => c.noteId === word.note.id,
    )!;
    const mine = (await repo.nativeReviews("nl")).filter((r) => r.cardId === card.id);
    expect(card.schedule!.reps).toBe(mine.length);
  });

  it("the note that should stay was taken out before: the other keeps the joined memory", async () => {
    clock = T0;
    const { list, sync } = await devices("a", "b");
    const [a, b] = list as [Device, Device];
    for (const s of [STARTER, ANKI]) await a.repo.append(added(s));
    await sync(a);
    await sync(b);
    await b.repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5] });
    clock += 60_000;
    const event = await merge(a.repo, 5, [20]);
    await a.repo.append(event);
    for (const d of [b, a, b]) await sync(d);
    expect(await tables(a)).toEqual(await tables(b));
    expect((await wordOf(a.repo)).map((n) => n.note.id)).toEqual([20]);
    expect(await scheduleOf(a.repo, 200)).toEqual(
      (event as { merges: WordMerge[] }).merges[0]!.cards[0]!.schedule,
    );
  });
});

describe("a merged word taken out on purpose", () => {
  const removal = (merged: number[]): AppEvent => ({
    type: "NativeNotesRemoved",
    lang: "nl",
    noteIds: [5, ...merged],
    merged,
  });

  it("goes with its answers, and adding or importing it again works as for any word", async () => {
    clock = T0;
    const one = await device("one");
    for (const s of [STARTER, ANKI]) await one.repo.append(added(s));
    await one.repo.append(await merge(one.repo, 5, [20]));
    await one.repo.append(removal([20]));
    expect(await tables(one)).toEqual({
      notes: [],
      cards: [],
      reviews: [],
      noteMoves: [],
      cardMoves: [],
    });
    await one.repo.append(added(ANKI));
    await one.repo.append(added({ ...STARTER, answers: 0 }));
    expect((await wordOf(one.repo)).map((n) => [n.note.id, n.reviews])).toEqual([
      [5, 0],
      [20, 2],
    ]);
    // The repeated adds are not taken for copies that change nothing.
    const wanted = await tables(one);
    await one.repo.compact();
    await one.repo.rebuild();
    expect(await tables(one)).toEqual(wanted);
  });

  it("goes also where the notes were merged the other way round", async () => {
    clock = T0;
    const { list, sync } = await devices("a", "b", "c");
    const [a, b, c] = list as [Device, Device, Device];
    for (const s of [STARTER, ANKI]) await a.repo.append(added(s));
    await sync(a);
    await sync(b);
    // b merges first and is not synced; a merges the other way and removes the word.
    await b.repo.append(await merge(b.repo, 20, [5]));
    clock += 60_000;
    await a.repo.append(await merge(a.repo, 5, [20]));
    await a.repo.append(removal([20]));
    for (const d of [a, b, c, a]) await sync(d);
    for (const d of [a, b, c]) expect(await wordOf(d.repo)).toEqual([]);
  });

  it("stays when the device did not know of every note in it", async () => {
    const { repo } = await mixed(
      (b) => b.append(removal([20])),
      [STARTER, ANKI, { id: 30, origin: "anki", answers: 4, last: 6 }],
      async (a) => a.append(await merge(a, 5, [20, 30])),
    );
    expect((await wordOf(repo)).map((n) => [n.note.id, n.reviews])).toEqual([[5, 15]]);
  });
});

describe("random devices", () => {
  const reverseOf = (card: number) => ({ id: card * 10 + 1, ord: 1, deck: "Dutch", position: 1 });

  /** The same numbers in every run (mulberry32). */
  function random(seed: number) {
    let a = seed;
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return <X>(list: readonly X[]): X => list[Math.floor(next() * list.length)]!;
  }

  it("end the same, with every answer and every meaning once", async () => {
    const SEEDS = Number(process.env["SEEDS"] ?? 25);
    let merges = 0;
    let undone = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      clock = T0;
      const pick = random(seed);
      const { list, sync } = await devices("a", "b", "c");
      const seeds: Seed[] = [5, 20, 30, 40].map((id, i) => ({
        id,
        origin: id === 5 ? "vuurtoren" : "anki",
        answers: pick([0, 1, 4]),
        last: 2 + i * 3,
        note: { gloss: `meaning ${id}`, ...(pick([0, 1]) ? { sentence: `Zin ${id}.` } : {}) },
      }));
      for (const s of seeds) await list[0]!.repo.append(added(s));
      for (const d of list) await sync(d);
      const given: Pick<CardReview, "at" | "rating">[] = seeds.flatMap((s) =>
        history(s.id * 10, s.answers, s.last!),
      );
      const answers: { on: number; id: string; card: number; at: number }[] = [];
      for (let step = 0; step < 16; step++) {
        const d = pick(list);
        const cards = (await d.repo.nativeCollection("nl", [])).cards;
        const card = pick(cards);
        clock += 60_000;
        const what = pick([
          "answer",
          "answer",
          "merge",
          "sync",
          "sync",
          "known",
          "again",
          "take back",
          "reverse",
        ]);
        if (what === "answer") {
          const rating = pick([1, 3] as const);
          const at = clock;
          given.push({ at, rating });
          const { id } = await answer(d.repo, card.id, at, rating);
          answers.push({ on: list.indexOf(d), id, card: card.id, at });
        } else if (what === "merge" && cards.some((c) => c.noteId !== card.noteId)) {
          const other = pick(cards.filter((c) => c.noteId !== card.noteId));
          await d.repo.append(await merge(d.repo, card.noteId, [other.noteId]));
          merges++;
        } else if (what === "sync") {
          await sync(d);
        } else if (what === "known") {
          const set = (schedule: CardSchedule | null, reason: "known" | "undo") =>
            d.repo.append({
              type: "NativeCardsChanged",
              lang: "nl",
              reason,
              changes: [{ cardId: card.id, schedule, suspended: false }],
            });
          await set(
            knownSchedule(card.schedule, clock, () => 0.5),
            "known",
          );
          await set(card.schedule ?? null, "undo");
        } else if (what === "take back") {
          const own = answers.filter((x) => x.on === list.indexOf(d));
          if (!own.length) continue;
          const x = pick(own);
          await d.repo.append({
            type: "CardReviewUndone",
            lang: "nl",
            cardId: x.card,
            reviewId: x.id,
          });
          answers.splice(answers.indexOf(x), 1);
          given.splice(
            given.findIndex((g) => g.at === x.at),
            1,
          );
          undone++;
        } else if (what === "reverse") {
          const without = cards.filter(
            (c) => c.ord === 0 && !cards.some((o) => o.noteId === c.noteId && o.ord === 1),
          );
          await d.repo.append({
            type: "NativeNotesAdded",
            lang: "nl",
            origin: "vuurtoren",
            notes: [],
            cards: without.map((c) => ({ ...reverseOf(c.id), noteId: c.noteId })),
          });
        } else if (what === "again") {
          await d.repo.append(added(pick(seeds)));
        }
      }
      for (const d of [...list, ...list]) await sync(d);
      const got = await tables(list[0]!);
      for (const d of list) {
        expect(await tables(d), `seed ${seed}`).toEqual(got);
        await d.repo.rebuild();
        expect(await tables(d), `rebuilt, seed ${seed}`).toEqual(got);
      }
      const { repo } = list[0]!;
      expect(seconds(await repo.nativeReviews("nl")), `seed ${seed}`).toEqual(
        given.map(sameAnswerId).sort(),
      );
      const notes = (await wordOf(repo)).map((n) => n.note);
      expect(notes.flatMap((n) => contentOf(n).glosses).sort()).toEqual(
        seeds.map((s) => s.note!.gloss!).sort(),
      );
      expect(
        notes.flatMap((n) => contentOf(n).sentences.map((s) => s.text)).sort(),
        `seed ${seed}`,
      ).toEqual(seeds.flatMap((s) => s.note!.sentence ?? []).sort());
      const col = await repo.nativeCollection("nl", []);
      const places = col.cards.map((c) => `${c.noteId}:${c.ord}`);
      expect(new Set(places).size, `one card a direction, seed ${seed}`).toBe(places.length);
      expect(new Set(col.cards.map((c) => c.noteId))).toEqual(new Set(notes.map((n) => n.id)));
      const ids = new Set(col.cards.map((c) => c.id));
      expect(col.reviews.every((r) => ids.has(r.cardId))).toBe(true);
    }
    expect(merges).toBeGreaterThan(SEEDS);
    expect(undone).toBeGreaterThan(SEEDS / 4);
  }, 120_000);
});
