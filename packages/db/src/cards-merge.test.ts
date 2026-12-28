/**
 * NativeCardsMerged: the notes of one word become one, on every device and whatever arrives when.
 * A 0.4.9 device keeps the event without applying it and goes on writing about the cards it shows,
 * so a device here that has not received the merge yet stands for it: both write the same events.
 */
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CardReview,
  type CardSchedule,
  type DayPlan,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNote,
  type NativeNotetype,
  type ItemRef,
  type ItemState,
  type Skill,
  answerCard,
  cardNotBefore,
  contentOf,
  defaultProfile,
  joinedSchedule,
  knownSchedule,
  newContent,
  ref,
  replayReviews,
  rungsReached,
  sameAnswerId,
  studyDayStart,
} from "@app/core";
import { describe, expect, it } from "vitest";
import { driverFromSync } from "./driver-core.js";
import { createNodeDriver, createNodeSyncDb } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { MIGRATIONS, PROJECTION_TABLES } from "./schema.js";
import { newInImport } from "./second-import.js";
import { openVault, syncOnce } from "./sync/engine.js";
import { LIGHT_ARGON2, memoryStore } from "./testing.js";
import type {
  AppEvent,
  NativeCardChange,
  NativeWordNote,
  SqlDriver,
  WordInfo,
  WordMerge,
} from "./types.js";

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
  /** The card has its schedule and none of the answers, as Anki without its history gives it. */
  bare?: boolean;
  held?: boolean;
}

type Added = Extract<AppEvent, { type: "NativeNotesAdded" }>;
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
    ...(s.bare ? {} : { reviews }),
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
async function answer(
  repo: VuurtorenRepository,
  cardId: number,
  at: number,
  rating: 1 | 3 = 3,
  /** The next study day of the device; 0.4.9 does not write it. */
  notBefore?: number,
) {
  const previous = (await repo.nativeCard("nl", cardId))!.card.schedule;
  return repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId,
    rating,
    at,
    durationMs: 1000,
    schedule: cardNotBefore(answerCard(previous, rating, at, CTX), notBefore),
    ...(notBefore === undefined ? {} : { notBefore }),
    ...(previous ? { previous } : {}),
  });
}

/** The study day T0 is in, and one plan of it with these items as Your words. */
const DAY0 = T0 - DAY / 4;
const planOf = (...items: ItemRef[]): DayPlan => ({
  day: DAY0,
  dayEnd: DAY0 + DAY,
  stop: "A1",
  minutes: 20,
  pace: 30,
  steps: [{ kind: "words", items }],
  spread: 0,
  grammarSaved: 0,
});
const planned = (...items: ItemRef[]): AppEvent => ({
  type: "TodayPlanned",
  lang: "nl",
  day: DAY0,
  dayEnd: DAY0 + DAY,
  plan: planOf(...items),
});
/** What today's plan holds, as the app reads it. */
const planNow = async (repo: VuurtorenRepository) =>
  (await repo.todayPlan("nl", DAY0))?.steps.flatMap((x) => x.items) ?? null;

/** A word answered in an exercise, with the schedule it leaves. */
const exercise = (key: string, at: number, skill: Skill = "recall", correct = true): AppEvent => ({
  type: "ExerciseAnswered",
  lang: "nl",
  key,
  skill,
  kind: "cloze-typed",
  grade: correct ? "good" : "again",
  correct,
  ms: 900,
  at,
  state: { key, skill, due: at + DAY, lastReview: at } as ItemState,
});
const known = (cardId: number, at: number): AppEvent => ({
  type: "NativeCardsChanged",
  lang: "nl",
  reason: "known",
  changes: [{ cardId, schedule: knownSchedule(undefined, at, () => 0.5), suspended: false }],
});

/** The English to Dutch setting puts cards on hold, or takes them off. */
const setting = (cardIds: number[], suspended: boolean): AppEvent => ({
  type: "NativeCardsChanged",
  lang: "nl",
  reason: "reverse",
  changes: cardIds.map((cardId) => ({ cardId, suspended })),
});

/** Every table a merge can change, without the ids of the answers (event ids, new in each run). */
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
      "SELECT card_id, at, rating, kind, source, previous, not_before FROM native_reviews ORDER BY at, card_id, rating",
    ),
    noteMoves: await all("SELECT * FROM native_note_moves ORDER BY note"),
    cardMoves: await all("SELECT * FROM native_card_moves ORDER BY card"),
    marks: await all("SELECT * FROM known_marks ORDER BY key"),
    plans: await all("SELECT day, plan FROM today_plans ORDER BY hlc"),
    rungs: await all("SELECT * FROM word_rung ORDER BY key, rung"),
    scores: await all("SELECT * FROM topic_score ORDER BY topic"),
    days: await all("SELECT * FROM study_day ORDER BY day"),
    active: await all("SELECT * FROM last_active ORDER BY quarter"),
  };
}

/** The rungs of the words and the pace of the days, worked out from the answers without the tables. */
async function fromAnswers(repo: VuurtorenRepository) {
  const right = new Map<string, { kind: never; at: number }[]>();
  for (const a of await repo.practiceAnswers("nl"))
    if (a.result === 1 && !a.fromTopic)
      right.set(a.key, [...(right.get(a.key) ?? []), { kind: a.kind as never, at: a.at }]);
  const days = new Map<number, { ms: number; done: Set<string> }>();
  for (const [i, a] of (await repo.answersBetween("nl", 0, T0 * 2)).entries()) {
    const d = days.get(studyDayStart(a.at)) ?? { ms: 0, done: new Set() };
    days.set(studyDayStart(a.at), d);
    d.ms += a.ms;
    if (!a.fromTopic) d.done.add(`${a.key} ${a.skill}`);
    else if (a.topic) d.done.add(`answer ${i}`);
  }
  const hardest = new Map<string, number>();
  for (const a of await repo.practiceAnswers("nl"))
    if (a.result >= 0.5 && !a.fromTopic)
      for (const { rung } of rungsReached([{ kind: a.kind as never, at: a.at }]))
        hardest.set(a.key, Math.max(rung, hardest.get(a.key) ?? 0));
  const keys = [...hardest.keys()];
  expect(await repo.rungsBefore("nl", null, keys)).toEqual(new Map(hardest));
  return {
    rungs: [...right]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([key, list]) =>
        rungsReached(list).map((r) => [key, r.rung, r.rightDays, r.lastDay, r.reachedAt]),
      ),
    pace: [...days]
      .sort(([a], [b]) => a - b)
      .map(([day, d]) => [day, d.ms, d.done.size])
      .filter(([, , items]) => items),
  };
}

/** The same, as the tables have it. */
async function inTables(driver: SqlDriver) {
  const rows = async (sql: string) => (await driver.exec(sql)).map((r) => Object.values(r));
  return {
    rungs: await rows(
      "SELECT key, rung, right_days, last_day, reached_at FROM word_rung ORDER BY key, rung",
    ),
    pace: await rows("SELECT day, ms, items FROM study_day WHERE items > 0 ORDER BY day"),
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

async function single(...seeds: Seed[]) {
  clock = T0;
  const d = await device("one");
  for (const s of seeds) await d.repo.append(added(s));
  return d;
}

describe("notes of one word become one", () => {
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

  describe("the Undo of an answer from before the merge, on a card without its past answers", () => {
    const BARE: Seed = { ...ANKI, answers: 5, bare: true };
    const NEW: Seed = { ...STARTER, answers: 0 };
    /**
     * The schedule after `cards` get their answers, the merge, `later` answers and the Undo of the
     * answer named `undo`; and the one of the same day without that answer.
     */
    async function undone(
      seeds: [Seed, Seed, ...Seed[]],
      cards: number[],
      { undo = 0, later = 0 } = {},
    ) {
      const run = async (skip: boolean) => {
        clock = T0;
        const { repo } = await single(...seeds);
        const ids: string[] = [];
        for (const [i, card] of cards.entries()) {
          clock += 1000;
          if (!skip || i !== undo) ids[i] = (await answer(repo, card, T0 + i * DAY)).id;
        }
        const [keep, ...from] = seeds.map((s) => s.id) as [number, ...number[]];
        for (const id of from) await repo.append(await merge(repo, keep, [id]));
        for (let i = 0; i < later; i++) await answer(repo, keep * 10, T0 + (20 + i) * DAY);
        if (!skip)
          await repo.append({
            type: "CardReviewUndone",
            lang: "nl",
            cardId: cards[undo]!,
            reviewId: ids[undo]!,
          });
        const got = await scheduleOf(repo, keep * 10);
        await repo.rebuild();
        expect(await scheduleOf(repo, keep * 10)).toEqual(got);
        return got;
      };
      return { got: await run(false), wanted: await run(true) };
    }

    it("a card made new again by hand stays out of it", async () => {
      const { repo } = await single({ ...STARTER, last: 1 }, { ...BARE, last: 20 });
      await repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "undo",
        changes: [{ cardId: 50, schedule: null }],
      });
      const before = await scheduleOf(repo, 200);
      const { id } = await answer(repo, 200, T0);
      await repo.append(await merge(repo, 5, [20]));
      await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 200, reviewId: id });
      expect(await scheduleOf(repo, 50)).toEqual(before);
    });

    it.each<[string, [Seed, Seed, ...Seed[]], number[], { undo?: number; later?: number }]>([
      ["given on the other card, which was new", [NEW, BARE], [50], {}],
      ["given on the card itself", [NEW, BARE], [200], {}],
      ["when both have no past answers", [{ ...STARTER, bare: true }, BARE], [200], {}],
      ["beside a card with all of its answers", [STARTER, BARE], [200], {}],
      ["the last one of three", [NEW, BARE], [200, 200, 200], { undo: 2 }],
      ["with an answer after the merge", [NEW, BARE], [50], { later: 2 }],
      ["after a second merge", [NEW, BARE, { ...ANKI, id: 30, answers: 0 }], [50], {}],
      ["the second merge brings it", [NEW, { ...ANKI, id: 30, answers: 0 }, BARE], [200], {}],
    ])("%s: the card is as it was before", async (_, seeds, cards, o) => {
      const { got, wanted } = await undone(seeds, cards, o);
      expect(wanted!.stability).toBeGreaterThan(3);
      expect(got).toEqual(wanted);
    });
  });

  it("an answer with a hint under the word that went is no remembered day of the one that stayed", async () => {
    const { repo } = await single(
      { ...STARTER, answers: 0 },
      { ...ANKI, key: "rijwiel", answers: 0 },
    );
    await repo.append({
      type: "ExerciseAnswered",
      lang: "nl",
      key: "rijwiel",
      skill: "recall",
      kind: "scramble",
      grade: "hard",
      correct: true,
      ms: 900,
      at: T0,
    });
    await repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 200,
      rating: 3,
      at: T0,
      durationMs: 1000,
      schedule: replayReviews(history(200, 1, 0), CTX)!,
      via: "practice",
    });
    await repo.append(await merge(repo, 5, [20]));
    for (const keys of [undefined, ["fiets"]])
      expect((await repo.remembered("nl", keys)).get("fiets")!.rightDays).toBe(0);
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
    const { repo } = await single({ ...STARTER, answers: 0 }, { ...ANKI, answers: 0 });
    await repo.append(planned(ref.newWord("fiets"), ref.newWord("hond")));
    await answer(repo, 50, clock);
    await repo.append(planned(ref.newWord("hond")));
    // The answer did the new word of the first plan, so that plan holds.
    expect(await planNow(repo)).toEqual([ref.newWord("fiets"), ref.newWord("hond")]);
    await repo.append(await merge(repo, 5, [20]));
    expect(await planNow(repo)).toEqual([ref.newWord("fiets"), ref.newWord("hond")]);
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

  it("the answers of one word are also those of the word that went into it", async () => {
    const { repo } = await single(STARTER, { ...ANKI, key: "fietsen" });
    await repo.append(exercise("fietsen", clock));
    await repo.append(exercise("fiets", clock + 1));
    await repo.append(exercise("hond", clock + 2));
    await repo.append(await merge(repo, 5, [20]));
    for (const name of ["fiets", "fietsen"])
      expect((await repo.practiceAnswers("nl", name)).map((a) => a.key)).toEqual([
        "fiets",
        "fiets",
      ]);
    expect(await repo.practiceAnswers("nl", "hond")).toHaveLength(1);
  });

  describe("an existing database with the event in its log opens with one replay", () => {
    /** The merge's own tables, as its branch made them before the day's plan was there. */
    const OWN = [
      `CREATE TABLE native_note_moves (lang TEXT NOT NULL, note INTEGER NOT NULL,
         to_note INTEGER NOT NULL, PRIMARY KEY (lang, note))`,
      `CREATE INDEX native_note_moves_to ON native_note_moves (lang, to_note)`,
      `CREATE TABLE native_card_moves (lang TEXT NOT NULL, card INTEGER NOT NULL,
         to_card INTEGER NOT NULL, PRIMARY KEY (lang, card))`,
      `CREATE INDEX native_card_moves_to ON native_card_moves (lang, to_card)`,
    ];
    const [PLAN, MERGE, STUDY] = MIGRATIONS.slice(23) as [string[], string[], string[]];
    /** The branches grew their migration while they were made. */
    const without = (step: readonly string[], ...parts: string[]) =>
      step.filter((sql) => !parts.some((x) => sql.includes(x)));

    /** Every state a database can be in: the migrations after 0.4.9's 23, and its projection. */
    const FILES: [name: string, projection: number, steps: (readonly string[])[]][] = [
      ["of 0.4.9", 18, []],
      ["of 0.4.9, stopped after the first migration", 18, [PLAN]],
      ["of 0.4.9, stopped before the last migration", 18, [PLAN, MERGE]],
      ["with the day's plan only", 19, [PLAN]],
      ["with the merge only", 19, [OWN]],
      ["with both, before a second go lost its topic", 20, [PLAN, MERGE]],
      ["of the words branch", 21, [PLAN, MERGE]],
      ["of the words branch, its first", 20, [PLAN, OWN]],
      [
        "of the words branch, before a second import",
        21,
        [PLAN, without(MERGE, "again_at", "in_")],
      ],
      ["of the practice branch", 19, [PLAN, STUDY]],
      ["of the practice branch, its first", 19, [PLAN, without(STUDY, "practice_items")]],
    ];

    const schema = async (driver: SqlDriver) =>
      (await driver.exec("SELECT name, sql FROM sqlite_master ORDER BY name")).map((r) => [
        r["name"],
        // A column added later stands at another place in the text.
        String(r["sql"])
          .replace(/\s+/g, " ")
          .split(/[(,)]/)
          .map((x) => x.trim())
          .sort(),
      ]);

    /** What must be the same in the end, whatever the database was. */
    const state = async (d: Device) => ({
      ...(await tables(d)),
      answers: await d.driver.exec(
        "SELECT key, topic, from_topic, plan_refs FROM practice_answers ORDER BY id",
      ),
      words: (await d.repo.nativeCollection("nl", [])).notes,
      events: await d.driver.exec("SELECT * FROM events ORDER BY id"),
      version: await d.driver.exec("SELECT value FROM meta WHERE key = 'projection_version'"),
      schema: await schema(d.driver),
    });

    /** A device of today with something in every table the branches brought. */
    async function current(): Promise<Device> {
      const d = await single(STARTER, { ...ANKI, key: "fietsen" });
      const { repo } = d;
      await repo.append(planned("c:200", ref.newWord("fietsen")));
      await repo.append(known(200, clock));
      await answer(repo, 50, clock, 3, DAY0 + DAY);
      for (const [key, days] of [
        ["fiets", 2],
        ["fietsen", 1],
      ] as const)
        await repo.append(exercise(key, clock - days * DAY));
      await repo.append(await merge(repo, 5, [20]));
      // A second go in a grammar lesson: it names no topic and counts for no score.
      const topic = {
        ...(exercise("k", clock) as Extract<AppEvent, { type: "ExerciseAnswered" }>),
        kind: "gender" as const,
        fromTopic: true as const,
      };
      await repo.append({ ...topic, topic: "de-het" });
      await repo.append(topic);
      return d;
    }

    /** The log of `from` in a file with only `steps`, and rows of an older projection. */
    async function older(
      from: Device,
      path: string,
      projection: number,
      steps: readonly (readonly string[])[],
    ) {
      const driver = await createNodeDriver(path);
      for (const sql of [...MIGRATIONS.slice(0, 23), ...steps].flat()) await driver.exec(sql);
      await driver.exec(`PRAGMA user_version = ${23 + steps.length}`);
      for (const table of ["events", ...PROJECTION_TABLES]) {
        const columns = async (d: SqlDriver) =>
          (await d.exec(`PRAGMA table_info("${table}")`)).map((r) => `"${String(r["name"])}"`);
        const there = new Set(await columns(from.driver));
        const cols = (await columns(driver)).filter((c) => there.has(c));
        if (cols.length === 0) continue;
        for (const row of await from.driver.exec(`SELECT ${cols.join()} FROM "${table}"`))
          await driver.exec(
            `INSERT INTO "${table}" (${cols.join()}) VALUES (${cols.map(() => "?").join()})`,
            Object.values(row),
          );
      }
      await driver.exec("UPDATE practice_answers SET topic = 'de-het' WHERE from_topic = 1");
      for (const [key, value] of [
        ["device_id", JSON.stringify(from.repo.deviceId)],
        ["projection_version", String(projection)],
        ["unapplied_events", "true"],
      ] as const)
        await driver.exec("INSERT INTO meta (key, value) VALUES (?, ?)", [key, value]);
      return driver;
    }

    it.each(FILES)("%s", async (_, projection, steps) => {
      const from = await current();
      const wanted = await state(from);
      expect(wanted.rungs).toHaveLength(1);
      const driver = await older(from, ":memory:", projection, steps);
      let replays = 0;
      const probe = { replayed: () => void replays++ };
      const opened = await createRepository(driver, { probe });
      expect(replays).toBe(1);
      expect(await state({ repo: opened, driver })).toEqual(wanted);
      expect(await opened.hasNewerEvents()).toBe(false);
      await createRepository(driver, { probe });
      expect(replays).toBe(1);
    });

    it("killed anywhere in the update, the next start ends the same", async () => {
      const dir = mkdtempSync(join(tmpdir(), "vuurtoren-killed-"));
      try {
        const from = await current();
        const wanted = await state(from);
        for (const [i, [name, projection, steps]] of FILES.entries()) {
          const file = join(dir, `${i}.sqlite`);
          await (await older(from, file, projection, steps)).close();
          /** Opens a copy whose program dies at statement `at`; the number of statements it ran. */
          const start = async (path: string, at: number) => {
            const db = createNodeSyncDb(path);
            let n = 0;
            const exec: typeof db.exec = (sql, params) => {
              if (++n >= at) throw new Error("killed");
              return db.exec(sql, params);
            };
            const died = await createRepository(driverFromSync({ exec, close: db.close })).then(
              () => false,
              () => true,
            );
            db.close();
            return { died, n };
          };
          const whole = join(dir, "whole.sqlite");
          copyFileSync(file, whole);
          const { n } = await start(whole, Infinity);
          expect(n).toBeGreaterThan(100);
          for (let at = 2; at <= n; at += 7) {
            const path = join(dir, `${i}-${at}.sqlite`);
            copyFileSync(file, path);
            expect((await start(path, at)).died).toBe(true);
            const driver = await createNodeDriver(path);
            const repo = await createRepository(driver);
            expect(await state({ repo, driver }), `${name}, killed at ${at} of ${n}`).toEqual(
              wanted,
            );
            await driver.close();
            rmSync(path);
          }
        }
      } finally {
        rmSync(dir, { recursive: true });
      }
    }, 240_000);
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

  it.each([
    ["the setting held both", [50, 200], [], 1],
    ["one was on hold in Anki", [50], [200], 0],
  ] as const)("a joined card on hold knows who held it: %s", async (_, set, inAnki, held) => {
    const shared = async (repo: VuurtorenRepository) => {
      const { cards } = await repo.nativeCollection("nl", []);
      // As an import brings a card that is on hold in Anki.
      await repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "undo",
        changes: cards
          .filter((c) => (inAnki as readonly number[]).includes(c.id))
          .map((c) => ({ cardId: c.id, schedule: c.schedule ?? null, suspended: true })),
      });
      await repo.append(setting([...set, ...inAnki], true));
    };
    const { got } = await mixed(async () => undefined, [ANKI, { ...ANKI, id: 5 }], undefined, {
      shared,
    });
    expect(got.cards).toMatchObject([{ suspended: 1, held }]);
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
      marks: [],
      plans: [],
      rungs: [],
      scores: [],
      days: [],
      active: [],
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

describe("a merge and the day's plan", () => {
  const NEAR: Seed = { ...ANKI, key: "fietsen" };
  const mergeOn = async (a: VuurtorenRepository) => a.append(await merge(a, 5, [20]));

  it("the plan names the card and the word that stayed, each in its old place", async () => {
    const { repo } = await mixed(() => Promise.resolve(), [STARTER, NEAR], mergeOn, {
      shared: (a) =>
        a.append(
          planned(
            "c:200",
            ref.newWord("hond"),
            ref.newWord("fietsen"),
            ref.item("fietsen", "recall"),
            ref.known("fietsen"),
          ),
        ),
    });
    const now = [
      "c:50",
      ref.newWord("hond"),
      ref.newWord("fiets"),
      ref.item("fiets", "recall"),
      ref.known("fiets"),
    ];
    expect(await planNow(repo)).toEqual(now);
    const held = await repo.planAt("nl", T0);
    expect(held!.plan.steps[0]!.items).toEqual(now);
  });

  it("the places for sentences stay as they are", async () => {
    const { repo } = await mixed(() => Promise.resolve(), [STARTER, NEAR], mergeOn, {
      shared: (a) => a.append(planned("c:200", ref.sentence(0), ref.sentence(1))),
    });
    expect(await planNow(repo)).toEqual(["c:50", "s:0", "s:1"]);
  });

  it("a word saved again after the merge has its own place in the plan", async () => {
    const { repo } = await mixed(
      (b) => b.append(added({ id: 30, origin: "vuurtoren", key: "fietsen", answers: 0 })),
      [STARTER, NEAR],
      mergeOn,
      { shared: (a) => a.append(planned(ref.newWord("fietsen"))) },
    );
    expect(await planNow(repo)).toEqual([ref.newWord("fietsen")]);
  });

  it.each([
    ["the card that went", 200, "c:200", "c:50"],
    ["the card that stayed", 50, "c:50", "c:200"],
  ])("a list begun with %s still holds after the merge", async (_, id, first, second) => {
    // The first plan has the answered card, the newer one the other card.
    const { repo } = await mixed(
      async (b) => {
        await b.append(planned(first, ref.newWord("a")));
        await b.append(planned(second, ref.newWord("b")));
        await answer(b, id, clock, 3, DAY0 + DAY);
      },
      [STARTER, NEAR],
      mergeOn,
      { oldFirst: true },
    );
    expect((await planNow(repo))!.at(-1)).toBe(ref.newWord("a"));
  });

  it.each([true, false])(
    "the first answer to the card that stayed decides for a plan with the one that went (0.4.9: %s)",
    async (old) => {
      const { repo } = await mixed(
        async (b) => {
          // The old device answers the card it still shows.
          if (old) await answer(b, 200, clock);
        },
        [STARTER, NEAR],
        async (a) => {
          await a.append(planned("c:200", ref.newWord("a")));
          await mergeOn(a);
          if (!old) await answer(a, 50, clock, 3, DAY0 + DAY);
          clock += 200_000;
          await a.append(planned(ref.newWord("b")));
        },
      );
      expect(await planNow(repo)).toEqual(["c:50", ref.newWord("a")]);
      expect(await repo.reviewedCardIds("nl", DAY0, DAY0 + DAY)).toEqual([50]);
    },
  );

  it("a list begun after one merge still holds after the next one", async () => {
    clock = T0;
    const { repo } = await device("one");
    const third: Seed = { id: 30, origin: "anki", key: "karretje", answers: 1 };
    for (const s of [STARTER, NEAR, third]) await repo.append(added(s));
    await repo.append(planned("c:200", ref.newWord("a")));
    await mergeOn(repo);
    await answer(repo, 50, clock, 3, DAY0 + DAY);
    await repo.append(planned(ref.newWord("b")));
    expect(await planNow(repo)).toEqual(["c:50", ref.newWord("a")]);
    await repo.append(await merge(repo, 30, [5]));
    expect(await planNow(repo)).toEqual(["c:300", ref.newWord("a")]);
  });

  it("a word that went and is added as known once more gets no new mark", async () => {
    const word = added({ ...NEAR, origin: "vuurtoren" });
    const { repo } = await mixed((b) => b.append(word), [{ ...STARTER, origin: "anki" }], mergeOn, {
      shared: async (a) => {
        await a.append(word);
        await a.append({ type: "WordStateSet", lang: "nl", key: "fietsen", state: "learning" });
      },
    });
    expect(await repo.knownMarks("nl")).toEqual([]);
  });

  it("exercises on the word that went count for the word that stayed", async () => {
    const { repo } = await mixed(
      (b) => b.append(exercise("fietsen", clock, "recognition")),
      [STARTER, NEAR],
      mergeOn,
      {
        shared: async (a) => {
          await a.append(exercise("fietsen", clock - 9000));
          await a.append(exercise("fiets", clock - 5000));
        },
      },
    );
    expect((await repo.answersBetween("nl", DAY0, DAY0 + DAY)).map((a) => a.key)).toEqual([
      "fiets",
      "fiets",
      "fiets",
    ]);
    expect((await repo.practiceAnswers("nl")).map((a) => a.key)).toEqual([
      "fiets",
      "fiets",
      "fiets",
    ]);
    // One item a skill, the one answered last.
    const items = await repo.practiceItems("nl");
    expect(items.map((i) => [i.key, i.skill])).toEqual([
      ["fiets", "recall"],
      ["fiets", "recognition"],
    ]);
    expect(items[0]!.lastReview).toBe(
      Math.max(...(await repo.practiceAnswers("nl")).slice(0, 2).map((a) => a.at)),
    );
    // And the card is found by either name.
    const cards = await repo.nativeKeyCards("nl", ["fietsen", "fiets"], DAY0);
    expect(cards.map((c) => [c.key, c.card.id])).toEqual([
      ["fietsen", 50],
      ["fiets", 50],
    ]);
  });

  it("'I know it' on the word that went is on the word that stayed", async () => {
    const at = T0 + DAY;
    const { repo } = await mixed((b) => b.append(known(200, at)), [STARTER, NEAR], mergeOn);
    expect((await repo.knownMarks("nl")).map((m) => m.key)).toEqual(["fiets"]);
    const before = await mixed((b) => b.append(known(200, at)), [STARTER, NEAR], mergeOn, {
      oldFirst: true,
    });
    expect((await before.repo.knownMarks("nl")).map((m) => m.key)).toEqual(["fiets"]);
  });

  it("the newest of two marks stays, and an Undo of either takes it back", async () => {
    const both = async (a: VuurtorenRepository) => {
      await a.append(known(50, clock));
      clock += 5000;
      await a.append(known(200, clock));
    };
    const { repo, got } = await mixed(() => Promise.resolve(), [STARTER, NEAR], mergeOn, {
      shared: both,
    });
    expect(got.marks).toMatchObject([{ key: "fiets" }]);
    expect(Number(got.marks[0]!["at"])).toBeGreaterThan(T0 + 5000);
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "undo",
      changes: [{ cardId: 200, schedule: null }],
    });
    expect(await repo.knownMarks("nl")).toEqual([]);
  });

  it("a mark set on the word that went by its key is on the word that stayed", async () => {
    const set = (state: "known" | "learning"): AppEvent => ({
      type: "WordStateSet",
      lang: "nl",
      key: "fietsen",
      state,
    });
    const marked = await mixed((b) => b.append(set("known")), [STARTER, NEAR], mergeOn);
    expect((await marked.repo.knownMarks("nl")).map((m) => m.key)).toEqual(["fiets"]);
    // The check of an open list was missed there: the mark is gone, not asked again.
    const missed = await mixed((b) => b.append(set("learning")), [STARTER, NEAR], mergeOn, {
      shared: (a) => a.append(known(200, clock)),
    });
    expect(await missed.repo.knownMarks("nl")).toEqual([]);
  });

  it("a word ignored before is ignored no more after another state under its other name", async () => {
    const set = (key: string, state: "ignored" | "learning"): AppEvent => ({
      type: "WordStateSet",
      lang: "nl",
      key,
      state,
    });
    const ignored = async (r: VuurtorenRepository) => ({
      marks: (await r.ignoredMarks("nl")).map((m) => m.key),
      state: (await r.word("nl", "fiets"))?.state === "ignored",
    });
    const learning = await mixed(
      (b) => b.append(set("fietsen", "learning")),
      [STARTER, NEAR],
      mergeOn,
      {
        shared: (a) => a.append(set("fiets", "ignored")),
      },
    );
    expect(await ignored(learning.repo)).toEqual({ marks: [], state: false });
    const again = await mixed((b) => b.append(set("fiets", "ignored")), [STARTER, NEAR], mergeOn, {
      shared: (a) => a.append(set("fietsen", "learning")),
    });
    expect(await ignored(again.repo)).toEqual({ marks: ["fiets"], state: true });
  });

  // `ignoredMarks` in repository.ts works out in SQL what `loadWords` works out for the states.
  it("ignoredMarks lists the words whose state is ignored, whatever came before a merge", async () => {
    const names = ["fiets", "fietsen"];
    const writes = names.flatMap((key) =>
      (["ignored", "learning"] as const).map((state): AppEvent => ({
        type: "WordStateSet",
        lang: "nl",
        key,
        state,
      })),
    );
    for (const before of writes)
      for (const after of writes) {
        const { repo } = await mixed((b) => b.append(after), [STARTER, NEAR], mergeOn, {
          shared: (a) => a.append(before),
        });
        const states = await repo.wordsByKeys("nl", names);
        const ignored = states.flatMap((w) => (w.state === "ignored" ? [w.key] : [])).sort();
        const marks = (await repo.ignoredMarks("nl")).map((m) => m.key).sort();
        // The word that stayed is "fiets". A name that went reads its state too, which
        // `ignoredMarks` lists only for an ignore of its own: a plan holds the name of now.
        const stayed = ignored.includes("fiets");
        expect([before, after, stayed ? marks.includes("fiets") : marks]).toEqual([
          before,
          after,
          stayed ? true : ignored,
        ]);
        expect(ignored).toEqual(expect.arrayContaining(marks));
      }
  }, 60_000);

  it("a mark stays when the removal of the merged word is held back, and goes with the word", async () => {
    const { repo } = await mixed(
      (b) => b.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5] }),
      [STARTER, NEAR],
      mergeOn,
      { shared: (a) => a.append(known(50, clock)) },
    );
    expect((await repo.knownMarks("nl")).map((m) => m.key)).toEqual(["fiets"]);
    await repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5, 20], merged: [20] });
    expect(await repo.knownMarks("nl")).toEqual([]);
  });

  it("an answer given today keeps its card in the step, also after an Undo", async () => {
    const end = DAY0 + DAY;
    let missed = 0;
    const { repo } = await mixed(
      async (b) => {
        missed = clock;
        await answer(b, 200, clock, 1, end);
        clock += 60_000;
        const second = await answer(b, 200, clock, 3, end);
        await b.append({ type: "CardReviewUndone", lang: "nl", cardId: 200, reviewId: second.id });
      },
      [
        { ...STARTER, answers: 0 },
        { ...ANKI, answers: 0 },
      ],
      async (a) => {
        // Marked as from before the merge, so the Undo works the schedule out again.
        await mergeOn(a);
      },
      { oldFirst: true },
    );
    expect((await scheduleOf(repo, 50))!.due).toBe(missed + 60_000);
    // Now an Undo after the merge.
    const extra = await answer(repo, 50, clock + DAY, 3, end + DAY);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 50, reviewId: extra.id });
    expect((await scheduleOf(repo, 50))!.due).toBe(missed + 60_000);
  });

  it("the Undo of an answer from before the merge leaves the others' step", async () => {
    const end = DAY0 + DAY;
    let undo = "";
    let missed = 0;
    const { repo } = await mixed(
      (b) => b.append({ type: "CardReviewUndone", lang: "nl", cardId: 200, reviewId: undo }),
      [
        { ...STARTER, answers: 0 },
        { ...ANKI, answers: 0 },
      ],
      mergeOn,
      {
        shared: async (a) => {
          missed = clock;
          await answer(a, 50, clock, 1, end);
          clock += 60_000;
          undo = (await answer(a, 200, clock, 3, end)).id;
        },
      },
    );
    expect(await repo.nativeReviews("nl")).toHaveLength(1);
    expect((await scheduleOf(repo, 50))!.due).toBe(missed + 60_000);
  });

  it("a card in its step, answered last, keeps the step beside a card due later", async () => {
    let missed = 0;
    const { repo } = await mixed(() => Promise.resolve(), [STARTER, ANKI], mergeOn, {
      shared: async (a) => {
        // Studied since, so it is due in a while.
        await answer(a, 50, clock, 3, DAY0 + DAY);
        expect((await scheduleOf(a, 50))!.due).toBeGreaterThan(T0 + 12 * DAY);
        clock += 60_000;
        missed = clock;
        await answer(a, 200, clock, 1, DAY0 + DAY);
      },
    });
    expect(await scheduleOf(repo, 50)).toMatchObject({
      state: 3,
      learningSteps: 0,
      lastReview: missed,
      due: missed + 10 * 60_000,
    });
    const q = await repo.nativePlannedQueue("nl", missed + 1000, DAY0, { ids: [] }, 50);
    expect([q.cards.map((c) => c.card.id), q.steps]).toEqual([[50], 1]);
    // What the cards were before the merge is not told as the merged card's.
    expect((await repo.nativeCardReviews("nl", [50])).some((r) => r.before)).toBe(false);
  });

  it("counts the days of a merged card's answers where they were given", async () => {
    const zone = process.env["TZ"];
    process.env["TZ"] = "Europe/Amsterdam";
    try {
      // Noon and 23:30 in New York are one study day there, and two in Amsterdam.
      const [noon, late, morning] = [T0, T0 + 16.5 * 3_600_000, T0 + 21 * 3_600_000];
      const d = await single({ ...STARTER, bare: true }, { ...ANKI, answers: 0 });
      const start = await scheduleOf(d.repo, 50);
      clock = noon;
      await answer(d.repo, 50, noon, 3, morning);
      await answer(d.repo, 50, late, 3, morning);
      const undone = await answer(d.repo, 50, late + 60_000, 3, morning);
      await d.repo.append(await merge(d.repo, 5, [20]));
      await d.repo.append({
        type: "CardReviewUndone",
        lang: "nl",
        cardId: 50,
        reviewId: undone.id,
      });
      const first = answerCard(start, 3, noon, CTX, morning);
      const expected = answerCard(first, 3, late, CTX, morning);
      expect(answerCard(first, 3, late, CTX).stability).not.toBe(expected.stability);
      expect((await scheduleOf(d.repo, 50))!.stability).toBe(expected.stability);
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });

  it("a saved word stays a saved word when the card of the other note stays", async () => {
    const saved = added({ id: 20, origin: "vuurtoren", answers: 0 }) as Extract<
      AppEvent,
      { type: "NativeNotesAdded" }
    >;
    saved.cards[0]!.position = -7;
    const { repo } = await mixed(() => Promise.resolve(), [{ ...STARTER, answers: 0 }], mergeOn, {
      shared: (a) => a.append(saved),
    });
    expect(await repo.nativeFresh("nl")).toMatchObject([{ id: 50, key: "fiets", position: -7 }]);
  });
});

describe("a merge and the tables Today reads", () => {
  const NEAR: Seed = { ...ANKI, key: "fietsen" };
  /** `key` right in an exercise, `days` before T0. */
  const right = (key: string, days: number, skill: Skill = "recall") =>
    exercise(key, T0 - days * DAY, skill);
  /** The tables are as the answers say, now and after a rebuild. */
  async function checked({ repo, driver }: Device) {
    const got = await inTables(driver);
    expect(got).toEqual(await fromAnswers(repo));
    await repo.rebuild();
    expect(await inTables(driver)).toEqual(got);
  }

  it("two words right on a day each are one word right on two days", async () => {
    // Without answers on their cards, which count for Understand too.
    const d = await single({ ...STARTER, answers: 0 }, { ...NEAR, answers: 0 });
    await d.repo.append(right("fiets", 2));
    await d.repo.append(right("fietsen", 1));
    expect(await d.repo.passedRungs("nl")).toEqual(new Map());
    await d.repo.append(await merge(d.repo, 5, [20]));
    expect(await d.repo.passedRungs("nl")).toEqual(new Map([["fiets", 3]]));
    // Its first answer is the first one under both names.
    expect(await d.repo.wordSteps("nl")).toEqual([
      { key: "fiets", firstAt: T0 - 2 * DAY, reachedAt: [null, null, T0 - DAY] },
    ]);
    await checked(d);
    // An answer to the word that went, from a device that shows it.
    await d.repo.append({ ...right("fietsen", 0), kind: "meaning-choice" } as AppEvent);
    await d.repo.append({ ...right("fiets", 3), kind: "meaning-choice" } as AppEvent);
    await checked(d);
  });

  it("flashcards remembered on a day each are one word remembered on two days", async () => {
    const d = await single({ ...STARTER, answers: 0 }, { ...NEAR, answers: 0 });
    const ago = (days: number) => T0 - days * DAY;
    await answer(d.repo, 50, ago(3));
    const second = await answer(d.repo, 200, ago(2));
    const days = async () =>
      [...(await d.repo.remembered("nl"))].map(([key, r]) => [key, r.rightDays]).sort();
    expect(await days()).toEqual([
      ["fiets", 1],
      ["fietsen", 1],
    ]);
    for (const key of ["fiets", "fietsen"])
      await d.repo.append({ type: "WordLookedUp", lang: "nl", key, textId: "lesson" });
    const last = (await d.repo.lessonLookups("nl")).get("fietsen")!;
    await d.repo.append(await merge(d.repo, 5, [20]));
    const check = async () => {
      expect(await d.repo.remembered("nl")).toEqual(
        new Map([
          [
            "fiets",
            { rightDays: 2, reachedAt: ago(2), firstAt: ago(3), lastAt: ago(2), again: null },
          ],
        ]),
      );
      expect(await d.repo.passedRungs("nl")).toEqual(new Map([["fiets", 1]]));
      expect(await d.repo.wordSteps("nl")).toEqual([
        { key: "fiets", firstAt: ago(3), reachedAt: [ago(2), null, null] },
      ]);
      expect(await d.repo.lessonLookups("nl")).toEqual(new Map([["fiets", last]]));
    };
    await check();
    await d.repo.rebuild();
    await check();
    // An answer to the card that went, from a device that shows it.
    await d.repo.append({ ...second.event, at: ago(1) } as AppEvent);
    expect(await days()).toEqual([["fiets", 3]]);
  });

  it("in one import with the answers, the merge first or last", async () => {
    const from = await single(STARTER, NEAR);
    const plan = await merge(from.repo, 5, [20]);
    for (const events of [
      [right("fiets", 2), right("fietsen", 1), plan],
      [plan, right("fietsen", 2), right("fiets", 1)],
      [right("fietsen", 2), plan, right("fietsen", 1)],
    ]) {
      const to = await single(STARTER, NEAR);
      await to.repo.appendAll(events);
      expect(await to.repo.passedRungs("nl")).toEqual(new Map([["fiets", 3]]));
      await checked(to);
    }
  });

  it("the pace of a day: a word in a skill is one item under both names", async () => {
    const d = await single(STARTER, NEAR);
    for (const key of ["fiets", "fietsen", "hond"]) await d.repo.append(right(key, 1));
    await d.repo.append(right("fietsen", 2));
    expect(await d.repo.paceDays("nl", T0, 9)).toEqual([
      { ms: 2700, items: 3 },
      { ms: 900, items: 1 },
    ]);
    await d.repo.append(await merge(d.repo, 5, [20]));
    expect(await d.repo.paceDays("nl", T0, 9)).toEqual([
      { ms: 2700, items: 2 },
      { ms: 900, items: 1 },
    ]);
    await checked(d);
  });

  it("the word that went is a word of its own again: each has its own answers", async () => {
    const ways: ((repo: VuurtorenRepository) => Promise<unknown>)[] = [
      // Saved again, or the merged word taken out with everything that went into it.
      (repo) => repo.append(added({ id: 30, origin: "vuurtoren", key: "fietsen", answers: 0 })),
      (repo) =>
        repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [5, 20], merged: [20] }),
    ];
    for (const apart of ways) {
      const d = await single(STARTER, NEAR);
      for (const key of ["fiets", "fietsen"])
        for (const days of [1, 2]) await d.repo.append(right(key, days));
      await d.repo.append(await merge(d.repo, 5, [20]));
      await checked(d);
      await apart(d.repo);
      expect(await d.repo.passedRungs("nl")).toEqual(
        new Map([
          ["fiets", 3],
          ["fietsen", 3],
        ]),
      );
      await checked(d);
    }
  });

  it("the word that stayed gets its meaning: the answers of the other one go along", async () => {
    const d = await single(STARTER, NEAR);
    await d.repo.append(right("fiets", 2));
    for (const days of [1, 2]) await d.repo.append(right("fietsen", days));
    await d.repo.append(await merge(d.repo, 5, [20]));
    await d.repo.append({
      type: "NativeNoteMeaningSet",
      lang: "nl",
      noteId: 5,
      key: "fiets~race",
      gloss: "racing bike",
    });
    expect((await wordOf(d.repo, "fiets~race")).length).toBe(1);
    expect(await d.repo.passedRungs("nl")).toEqual(new Map([["fiets~race", 3]]));
    await checked(d);
  });

  it("the reads of the plan count both words", async () => {
    const d = await single(STARTER, NEAR);
    await d.repo.append(right("fietsen", 2, "recall"));
    await d.repo.append(right("fiets", 1, "recall"));
    await d.repo.append(right("fietsen", 1, "recognition"));
    await d.repo.append(await merge(d.repo, 5, [20]));
    const before = T0 - 1.5 * DAY;
    expect(await d.repo.rungsBefore("nl", before, ["fiets"])).toEqual(new Map([["fiets", 3]]));
    const due = await d.repo.practiceDue("nl");
    expect(due.map((i) => [i.key, i.skill, i.lastReview])).toEqual([
      ["fiets", "recall", T0 - DAY],
      ["fiets", "recognition", T0 - DAY],
    ]);
    for (const name of ["fiets", "fietsen"]) {
      const items = await d.repo.practiceItems("nl", [name]);
      expect(items.map((i) => [i.key, i.skill, i.lastReview])).toEqual(
        due.map((i) => [i.key, i.skill, i.lastReview]),
      );
    }
  });

  it("a review taken back after its card was merged leaves the day", async () => {
    const d = await single(STARTER, NEAR);
    const reviews = async () => (await d.repo.studyDays("nl", 0)).map((x) => x.reviews);
    /** Every answer in a second of its own. */
    const given = (cardId: number) => answer(d.repo, cardId, (clock += 60_000));
    const one = await given(200);
    const two = await given(50);
    await d.repo.append(await merge(d.repo, 5, [20]));
    const three = await given(50);
    expect(await reviews()).toEqual([3]);
    for (const [cardId, { id }, left] of [
      [200, one, 2],
      [50, three, 1],
      [200, two, 0],
    ] as const) {
      await d.repo.append({ type: "CardReviewUndone", lang: "nl", cardId, reviewId: id });
      expect(await reviews()).toEqual([left]);
      // Once only.
      await d.repo.append({ type: "CardReviewUndone", lang: "nl", cardId, reviewId: id });
      expect(await reviews()).toEqual([left]);
    }
    await checked(d);
  });

  it("answers from Anki are no activity here, in a file or as new answers", async () => {
    const d = await single(STARTER, NEAR);
    const before = await tables(d);
    const more = { ...NEAR, reviews: history(200, 4, 1), answers: 4 };
    await d.repo.appendAll(await newInImport(d.repo, "nl", [added(more) as Added]));
    await d.repo.append(added({ ...NEAR, reviews: history(200, 6, 0), answers: 6 }));
    expect((await d.repo.nativeReviews("nl")).length).toBeGreaterThan(9 + 4);
    const after = await tables(d);
    expect([after.days, after.active]).toEqual([before.days, before.active]);
    await checked(d);
  });
});

describe("what is kept by word goes to the word that stayed", () => {
  const NEAR: Seed = { ...ANKI, key: "fietsen" };
  const set = (key: string, state: "known" | "ignored" | "learning"): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state,
  });
  /** Both notes, then `events`, then the merge into "fiets". */
  async function merged(...events: AppEvent[]) {
    clock = T0;
    const d = await device("one");
    for (const s of [STARTER, NEAR]) await d.repo.append(added(s));
    for (const e of events) await d.repo.append(e);
    await d.repo.append(await merge(d.repo, 5, [20]));
    return d.repo;
  }
  /** pKnown fades with the clock, which moves at every look. */
  const rounded = (w: WordInfo | null) => w && { ...w, pKnown: Math.round(w.pKnown * 1e6) / 1e6 };
  const read = async (repo: VuurtorenRepository) => ({
    stayed: rounded(await repo.word("nl", "fiets")),
    went: rounded(await repo.word("nl", "fietsen")),
    all: (await repo.words("nl")).map((w) => rounded(w)!),
  });
  /** As read now, and the same after a rebuild. */
  async function words(repo: VuurtorenRepository) {
    const got = await read(repo);
    await repo.rebuild();
    expect(await read(repo)).toEqual(got);
    return got;
  }

  it("the practice evidence of both words is added up", async () => {
    const answers = [
      exercise("fietsen", T0 - 3 * DAY),
      exercise("fietsen", T0 - 2 * DAY),
      exercise("fiets", T0 - DAY, "recall", false),
    ];
    const got = await words(await merged(...answers));
    // The old name reads as the word it is now.
    expect(got.went).toMatchObject({ state: got.stayed!.state, pKnown: got.stayed!.pKnown });
    // As if every answer had been to the one word.
    const one = await words(await merged(...answers.map((e) => ({ ...e, key: "fiets" }))));
    expect(got.stayed!.pKnown).toBeCloseTo(one.stayed!.pKnown);
    expect(got.stayed!.state).toBe(one.stayed!.state);
  });

  it.each(["known", "learning"] as const)("a word marked %s stays so", async (state) => {
    const repo = await merged(set("fietsen", state));
    const got = await words(repo);
    expect(got.stayed!.state).toBe(state);
    expect(got.went!.state).toBe(state);
    expect((await repo.wordsByKeys("nl", ["fiets"])).map((w) => w.state)).toEqual([state]);
    expect((await repo.learnerModel("nl")).get("fiets")!.state).toBe(state);
  });

  it("Ignore under the name that went leaves the word that stayed as it was", async () => {
    const plain = (await words(await merged())).stayed!.state;
    const repo = await merged(set("fietsen", "ignored"));
    const got = await words(repo);
    expect(got.stayed!.state).toBe(plain);
    // The old name keeps what was said of it.
    expect(got.went!.state).toBe("ignored");
    expect((await repo.learnerModel("nl")).get("fiets")!.state).toBe(plain);
    // A state the word got before stays too, and one it gets later holds for both names.
    const held = await merged(set("fiets", "learning"), set("fietsen", "ignored"));
    expect((await words(held)).stayed!.state).toBe("learning");
    await held.append(set("fiets", "known"));
    expect(await words(held)).toMatchObject({
      stayed: { state: "known" },
      went: { state: "known" },
    });
  });

  it("a mark does not move over a Learning set after it", async () => {
    const later = await merged(set("fietsen", "known"), set("fiets", "learning"));
    expect((await words(later)).stayed!.state).toBe("learning");
    expect(await later.knownMarks("nl")).toEqual([]);
    const earlier = await merged(set("fiets", "learning"), set("fietsen", "known"));
    expect((await earlier.knownMarks("nl")).map((m) => m.key)).toEqual(["fiets"]);
  });

  it("the newest state of the two words holds, also one set or cleared later", async () => {
    const repo = await merged(set("fiets", "learning"), set("fietsen", "known"));
    expect((await words(repo)).stayed!.state).toBe("known");
    await repo.append(set("fiets", "ignored"));
    expect((await words(repo)).stayed!.state).toBe("ignored");
    // From a device that did not know of the merge.
    await repo.append(set("fietsen", "known"));
    expect((await words(repo)).stayed!.state).toBe("known");
    const before = await merged();
    const card = (await words(before)).stayed!.state;
    await repo.append({ type: "WordStateCleared", lang: "nl", key: "fiets" });
    expect((await words(repo)).stayed!.state).toBe(card);
  });
});

describe("I know it after a missed check", () => {
  const know = (reason: "known" | "undo"): AppEvent => ({
    type: "NativeCardsChanged",
    lang: "nl",
    reason,
    changes: [
      {
        cardId: 50,
        schedule: reason === "known" ? knownSchedule(undefined, T0, () => 0.5) : null,
        suspended: false,
      },
    ],
  });
  const learning: AppEvent = { type: "WordStateSet", lang: "nl", key: "fiets", state: "learning" };

  it("makes the word known again, and Undo brings Learning back", async () => {
    clock = T0;
    const { repo } = await device("one");
    for (const e of [added(STARTER), know("known"), learning]) await repo.append(e);
    const state = async () => (await repo.word("nl", "fiets"))!.state;
    expect(await state()).toBe("learning");
    await repo.append(know("known"));
    expect(await state()).toBe("known");
    expect((await repo.learnerModel("nl")).get("fiets")!.state).toBe("known");
    await repo.rebuild();
    expect(await state()).toBe("known");
    await repo.append(know("undo"));
    expect(await state()).toBe("learning");
  });

  it("leaves Learning set after the mark", async () => {
    clock = T0;
    const { repo } = await device("one");
    for (const e of [added(STARTER), know("known"), learning]) await repo.append(e);
    expect((await repo.wordsByKeys("nl", ["fiets"])).map((w) => w.state)).toEqual(["learning"]);
  });

  /** A device that has synced with one whose clock is five minutes ahead. */
  async function besideFastClock(...seeds: Seed[]) {
    clock = T0;
    const { repo } = await device("one");
    for (const s of seeds) await repo.append(added(s));
    const fast = await createRepository(await createNodeDriver(), {
      deviceId: "two",
      now: () => clock + 5 * 60_000,
    });
    await fast.append({ type: "WordStateSet", lang: "nl", key: "kat", state: "known" });
    await repo.importEvents(await fast.exportEvents());
    return repo;
  }
  /** The state of "fiets", now and after a rebuild. */
  async function states(repo: VuurtorenRepository) {
    const now = (await repo.word("nl", "fiets"))!.state;
    await repo.rebuild();
    return [now, (await repo.word("nl", "fiets"))!.state];
  }

  it("makes the word known again beside a device with a fast clock", async () => {
    const repo = await besideFastClock(STARTER);
    for (const e of [know("known"), learning, know("known")]) await repo.append(e);
    expect(await states(repo)).toEqual(["known", "known"]);
    await repo.append(know("undo"));
    expect(await states(repo)).toEqual(["learning", "learning"]);
  });

  it.each([
    { what: "stayed", key: "fiets", cardId: 50 },
    { what: "went", key: "fietsen", cardId: 200 },
  ])("a merge keeps it for the word that $what, also with a fast clock", async (c) => {
    const repo = await besideFastClock(STARTER, { ...ANKI, key: "fietsen" });
    await repo.append({ type: "WordStateSet", lang: "nl", key: c.key, state: "learning" });
    await repo.append(known(c.cardId, clock));
    await repo.append(await merge(repo, 5, [20]));
    expect(await states(repo)).toEqual(["known", "known"]);
    expect((await repo.knownMarks("nl")).map((m) => m.key)).toEqual(["kat", "fiets"]);
  });
});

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

describe("random devices", () => {
  const reverseOf = (card: number) => ({ id: card * 10 + 1, ord: 1, deck: "Dutch", position: 1 });

  it("end the same, with every answer and every meaning once", async () => {
    const SEEDS = Number(process.env["SEEDS"] ?? 25);
    const FROM = Number(process.env["FROM"] ?? 1);
    let merges = 0;
    let undone = 0;
    let imports = 0;
    let onHold = 0;
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      clock = T0;
      const pick = random(seed);
      const { list, sync } = await devices("a", "b", "c");
      const seeds: Seed[] = [5, 20, 30, 40].map((id, i) => ({
        id,
        origin: id === 5 ? "vuurtoren" : "anki",
        // Half of the histories merge words of different keys.
        key: seed % 2 ? "fiets" : `fiets${id}`,
        answers: pick([0, 1, 4]),
        last: 2 + i * 3,
        bare: seed % 4 > 1 && i > 1,
        note: { gloss: `meaning ${id}`, ...(pick([0, 1]) ? { sentence: `Zin ${id}.` } : {}) },
      }));
      for (const s of seeds) await list[0]!.repo.append(added(s));
      for (const d of list) await sync(d);
      const given: Pick<CardReview, "at" | "rating">[] = seeds.flatMap((s) =>
        s.bare ? [] : history(s.id * 10, s.answers, s.last!),
      );
      const answers: { on: number; id: string; card: number; at: number }[] = [];
      /** The answers of each note's card in Anki; a bare one's past is not known there. */
      const inAnki = new Map(
        seeds.map((s) => [s.id, s.bare ? [] : history(s.id * 10, s.answers, s.last!)]),
      );
      for (let step = 0; step < 28; step++) {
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
          "Anki",
          "Anki",
          "relearn",
          "take back",
          "reverse",
          "setting",
          "first",
          "plan",
          "exercise",
          "mark",
          "compact",
        ]);
        if (what === "answer") {
          const rating = pick([1, 3] as const);
          const at = clock;
          given.push({ at, rating });
          const { id } = await answer(d.repo, card.id, at, rating, pick([undefined, DAY0 + DAY]));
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
        } else if (what === "setting") {
          await d.repo.append(setting([card.id], pick([true, false])));
        } else if (what === "first") {
          // "Learn next" takes a card off hold.
          await d.repo.append({
            type: "NativeCardsChanged",
            lang: "nl",
            reason: "first",
            changes: [{ cardId: card.id, position: -clock, suspended: false }],
          });
        } else if (what === "again") {
          await d.repo.append(added(pick(seeds)));
        } else if (what === "Anki") {
          // One more answer in Anki or another hold there, and a second import: only what is new, or
          // the whole file as 0.4.9 writes it. Another device can have an older one of the same card.
          const s = pick(seeds.slice(1));
          const list = inAnki.get(s.id)!;
          const holds = pick([true, false, false]);
          if (holds) s.held = !s.held;
          if (!holds || (s.bare && !list.length) || pick([true, false])) {
            const r: CardReview = {
              cardId: s.id * 10,
              at: clock,
              rating: pick([1, 3] as const),
              kind: list.length || s.bare ? "review" : "learn",
              durationMs: 1000,
            };
            list.push(r);
            given.push(r);
          }
          const file = added({ ...s, bare: false, reviews: list }) as Added;
          const whole = pick([true, false]);
          await d.repo.appendAll(whole ? [file] : await newInImport(d.repo, "nl", [file]));
          // At once the same file has nothing new. In a whole file a hold alone is not taken.
          if (!whole) expect(await newInImport(d.repo, "nl", [file]), `seed ${seed}`).toEqual([]);
          imports++;
        } else if (what === "relearn") {
          await d.repo.append({
            type: "NativeCardsChanged",
            lang: "nl",
            reason: "undo",
            again: true,
            changes: [{ cardId: card.id, schedule: null, suspended: false }],
          });
        } else if (what === "plan") {
          const keys = seeds.map((s) => s.key!);
          await d.repo.append(
            planned(
              ...cards.map((c) => ref.card(c.id)),
              ref.newWord(pick(keys)),
              ref.item(pick(keys), "recall"),
              ref.known(pick(keys)),
            ),
          );
        } else if (what === "exercise") {
          // On one of the last days: a word needs right answers on two of them.
          const at = clock - pick([0, 0, 1, 2]) * DAY;
          const skill = pick(["recall", "recognition"] as const);
          const e = exercise(pick(seeds).key!, at, skill, pick([true, true, false]));
          await d.repo.append(
            pick([
              e,
              e,
              e,
              { ...e, topic: "negation", fromTopic: true, state: undefined },
            ]) as never,
          );
        } else if (what === "mark") {
          await d.repo.append(known(card.id, clock));
        } else if (what === "compact") {
          await d.repo.compact();
        }
        // Step by step the tables Today reads are what the answers say, as after a rebuild.
        expect(await inTables(d.driver), `seed ${seed}, ${step}: ${what}`).toEqual(
          await fromAnswers(d.repo),
        );
      }
      for (const d of [...list, ...list]) await sync(d);
      const got = await tables(list[0]!);
      for (const d of list) {
        expect(await tables(d), `seed ${seed}`).toEqual(got);
        await d.repo.rebuild();
        expect(await tables(d), `rebuilt, seed ${seed}`).toEqual(got);
        await d.repo.compact();
        await d.repo.rebuild();
        expect(await tables(d), `compacted, seed ${seed}`).toEqual(got);
      }
      const { repo } = list[0]!;
      const plans = await Promise.all(list.map((d) => planNow(d.repo)));
      expect(plans, `seed ${seed}`).toEqual([plans[0], plans[0], plans[0]]);
      expect(seconds(await repo.nativeReviews("nl")), `seed ${seed}`).toEqual(
        given.map(sameAnswerId).sort(),
      );
      const notes = (await repo.nativeWordNotes("nl")).map((n) => n.note);
      const held = await repo.nativeCollection("nl", []);
      const keys = new Set(notes.map((n) => n.key));
      for (const r of plans[0] ?? []) {
        const [type, name] = [r.slice(0, 1), r.slice(2).split("\0")[0]!];
        // Nothing on the list is gone: a list always can be finished.
        if (type === "c")
          expect(
            held.cards.map((c) => String(c.id)),
            `seed ${seed}`,
          ).toContain(name);
        else expect(keys, `seed ${seed}`).toContain(name);
      }
      for (const m of await repo.knownMarks("nl")) expect(keys, `seed ${seed}`).toContain(m.key);
      expect(notes.flatMap((n) => contentOf(n).glosses).sort()).toEqual(
        seeds.map((s) => s.note!.gloss!).sort(),
      );
      expect(
        notes.flatMap((n) => contentOf(n).sentences.map((s) => s.text)).sort(),
        `seed ${seed}`,
      ).toEqual(seeds.flatMap((s) => s.note!.sentence ?? []).sort());
      const col = await repo.nativeCollection("nl", []);
      onHold += col.cards.filter((c) => c.suspended).length;
      const places = col.cards.map((c) => `${c.noteId}:${c.ord}`);
      expect(new Set(places).size, `one card a direction, seed ${seed}`).toBe(places.length);
      expect(new Set(col.cards.map((c) => c.noteId))).toEqual(new Set(notes.map((n) => n.id)));
      const ids = new Set(col.cards.map((c) => c.id));
      expect(col.reviews.every((r) => ids.has(r.cardId))).toBe(true);
    }
    expect(merges).toBeGreaterThan(SEEDS);
    expect(undone).toBeGreaterThan(SEEDS / 4);
    expect(imports).toBeGreaterThan(SEEDS);
    expect(onHold).toBeGreaterThan(SEEDS / 10);
  }, 900_000);

  it("words that come together and apart: every table is the same by step, by import and by rebuild", async () => {
    const SEEDS = Number(process.env["SEEDS"] ?? 25);
    const FROM = Number(process.env["FROM"] ?? 1);
    /** Every row of every table made from the log. */
    const all = async ({ driver }: Device) => {
      const out: Record<string, string[]> = {};
      for (const t of PROJECTION_TABLES)
        out[t] = (await driver.exec(`SELECT * FROM ${t}`)).map((r) => JSON.stringify(r)).sort();
      return out;
    };
    let apart = 0;
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      clock = T0;
      const pick = random(seed);
      const pair: [Device, Device] = [await device("a".repeat(12)), await device("b".repeat(12))];
      const WORDS = ["fiets", "fietsen", "fietsje"];
      const words: Seed[] = WORDS.map((key, i) => ({
        id: i + 1,
        origin: pick(["vuurtoren", "anki"]),
        key,
        answers: pick([0, 2]),
        last: i + 1,
      }));
      await pair[0].repo.appendAll(words.map(added));
      /** What one device holds goes to the other in parts, in any order. */
      const send = async (from: Device, to: Device) => {
        const own = await from.repo.exportEvents(undefined, 9999, from.repo.deviceId);
        if (pick([true, false, false])) own.reverse();
        const half = pick([0, 0.3, 0.7]) * own.length;
        const deferReplay = pick([true, false]);
        for (const part of [own.slice(0, half), own.slice(Math.floor(half))])
          expect((await to.repo.importEvents(part, { deferReplay })).failed).toEqual([]);
        if (deferReplay) await to.repo.importEvents([]);
      };
      await send(pair[0], pair[1]);
      const given: { card: number; id: string }[] = [];
      let id = 100;
      for (let step = 0; step < 40; step++) {
        clock += pick([60_000, 3_600_000, DAY / 2]);
        const d = pick(pair);
        const { repo } = d;
        const notes = (await repo.nativeCollection("nl", [])).notes;
        const note = notes.length ? pick(notes) : undefined;
        const what = pick([
          "exercise",
          "exercise",
          "exercise",
          "exercise",
          "review",
          "undo",
          "merge",
          "merge",
          "send",
          "send",
          "remove",
          "save",
          "meaning",
          "convert",
          "Anki",
          "rebuild",
        ]);
        if (what === "exercise") {
          const e = exercise(
            pick(WORDS),
            clock - pick([0, 0, DAY]),
            pick(["recall", "recognition"] as const),
            pick([true, true, false]),
          );
          await repo.append({
            ...e,
            kind: pick(["meaning-choice", "gender", "scramble"]),
          } as AppEvent);
        } else if (what === "review" && note) {
          const card = note.id * 10;
          const r = await answer(repo, card, clock, pick([1, 3]), pick([undefined, clock + DAY]));
          given.push({ card, id: r.id });
        } else if (what === "undo" && given.length) {
          const { card, id: reviewId } = pick(given);
          await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: card, reviewId });
        } else if (what === "merge" && notes.length > 1) {
          const other = pick(notes.filter((n) => n !== note));
          await repo.append(await merge(repo, note!.id, [other.id]));
        } else if (what === "send") {
          await (d === pair[0] ? send(...pair) : send(pair[1], pair[0]));
        } else if (what === "remove" && note) {
          // With all that went into it, or as a device that does not know of the merge.
          const merged = (await repo.nativeMerged("nl")).notes.get(note.id);
          await repo.append({
            type: "NativeNotesRemoved",
            lang: "nl",
            noteIds: [note.id, ...(merged ?? [])],
            ...(merged && pick([true, false]) ? { merged } : {}),
          });
          apart++;
        } else if (what === "save") {
          await repo.append(added({ id: ++id, origin: "vuurtoren", key: pick(WORDS), answers: 0 }));
        } else if (what === "meaning" && note) {
          const key = pick([note.key!.split("~")[0]!, `${note.key!.split("~")[0]!}~race`]);
          await repo.append({
            type: "NativeNoteMeaningSet",
            lang: "nl",
            noteId: note.id,
            key,
            gloss: key,
          });
        } else if (what === "convert" && note) {
          await repo.append({
            type: "NativeNotesConverted",
            lang: "nl",
            notetypes: [WORD],
            decks: [],
            notes: [{ ...note, key: pick([note.key!, pick(WORDS)]) }],
            cards: [],
          });
        } else if (what === "Anki") {
          const s = pick(words);
          s.answers++;
          await repo.appendAll(await newInImport(repo, "nl", [added(s) as Added]));
        } else if (what === "rebuild") {
          const before = await all(d);
          await repo.rebuild();
          expect(await all(d), `seed ${seed}, ${step}`).toEqual(before);
        }
        expect(await inTables(d.driver), `seed ${seed}, ${step}: ${what}`).toEqual(
          await fromAnswers(repo),
        );
      }
      await send(...pair);
      await send(pair[1], pair[0]);
      const [one, two] = [await all(pair[0]), await all(pair[1])];
      expect(two, `seed ${seed}`).toEqual(one);
      expect(await inTables(pair[0].driver)).toEqual(await fromAnswers(pair[0].repo));
      await pair[0].repo.rebuild();
      expect(await all(pair[0]), `rebuilt, seed ${seed}`).toEqual(one);
    }
    expect(apart).toBeGreaterThan(SEEDS / 2);
  }, 900_000);
});

describe("a word made ordinary on two devices", () => {
  const converted = (id: number, note: Partial<NativeNote>): AppEvent => ({
    type: "NativeNotesConverted",
    lang: "nl",
    notetypes: [WORD],
    decks: [],
    cards: [],
    notes: [{ id, notetypeId: WORD.id, fields: ["de fiets"], tags: [], key: "fiets", ...note }],
  });

  it("the merged word keeps its key when the other device took the note for another meaning", async () => {
    for (const mergeFirst of [true, false]) {
      const { list, sync } = await devices("a", "b");
      const [a, b] = list as [Device, Device];
      // The Anki note has the most answers, so it stays.
      await a.repo.append(added({ ...STARTER, answers: 1 }));
      await a.repo.append(added({ ...ANKI, answers: 6 }));
      await sync(a);
      await sync(b);
      const one = async () => {
        await a.repo.append(converted(20, { gloss: "bike", more: { glosses: ["my old bike"] } }));
        await a.repo.append(await merge(a.repo, 20, [5]));
      };
      const two = () => b.repo.append(converted(20, { key: "fiets~wheel", gloss: "wheel" }));
      if (mergeFirst) await one();
      await two();
      if (!mergeFirst) await one();
      for (const d of [a, b, a]) await sync(d);
      for (const d of [a, b]) {
        const words = await d.repo.nativeWordNotes("nl");
        expect(words.map((w) => [w.note.id, w.note.key, w.reviews])).toEqual([[20, "fiets", 7]]);
        const { glosses } = contentOf(words[0]!.note);
        expect(glosses).toEqual(expect.arrayContaining(["bike", "wheel", "my old bike"]));
      }
    }
  });

  it("a second convert does not take the meaning the learner set, or what was kept", async () => {
    const { repo } = await device("a");
    await repo.append(added(ANKI));
    await repo.append(converted(20, { gloss: "bicycle", more: { fields: ["van oma"] } }));
    await repo.append({
      type: "NativeNoteMeaningSet",
      lang: "nl",
      noteId: 20,
      key: "fiets",
      gloss: "two-wheeler",
    });
    await repo.append(converted(20, { gloss: "bicycle" }));
    const [word] = await repo.nativeWordNotes("nl");
    expect(contentOf(word!.note).glosses).toContain("two-wheeler");
    expect(word!.note.more!.fields).toEqual(["van oma"]);
  });
});

describe("reads for the move from Anki", () => {
  const BASIC = { ...WORD, id: "anki:1" };
  const anki = (id: number, key: string, type: NativeNotetype, ords = [0]): AppEvent => ({
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "anki",
    notetypes: [type],
    notes: [{ id, notetypeId: type.id, fields: [key], tags: [], key }],
    cards: ords.map((ord) => ({ id: id * 10 + ord, noteId: id, ord, deck: "D", position: 0 })),
  });

  it("lists the notes that can still become Vuurtoren words", async () => {
    const { repo } = await device("a");
    await repo.append(anki(1, "zeis", BASIC));
    await repo.append(anki(2, "kat", WORD));
    await repo.append(anki(3, "hond", { ...BASIC, id: "anki:2", kind: "cloze" }));
    await repo.append(anki(4, "huis", BASIC, [0, 2]));
    const noWords: NativeNotetype = { ...BASIC, id: "anki:3" };
    delete noWords.vocab;
    await repo.append(anki(5, "boom", noWords));
    expect(await repo.nativeUnconverted("nl")).toEqual([{ id: 1, key: "zeis" }]);
  });

  it("lists the notes that share a word", async () => {
    const { repo } = await device("a");
    await repo.append(anki(1, "kat", BASIC));
    await repo.append(anki(2, "kat", WORD));
    await repo.append(anki(3, "hond", WORD));
    expect(await repo.nativeSameKey("nl")).toEqual([
      { id: 1, key: "kat", ordinary: false },
      { id: 2, key: "kat", ordinary: true },
    ]);
    expect(await repo.nativeSameKey("de")).toEqual([]);
  });

  it("reads a collection without its answers", async () => {
    const { repo } = await device("a");
    await repo.append(added(ANKI));
    const all = await repo.nativeCollection("nl", []);
    expect(all.reviews).toHaveLength(2);
    expect(await repo.nativeCollection("nl", [], { reviews: false })).toEqual({
      ...all,
      reviews: [],
    });
  });

  it("knows Vuurtoren's own cards before the words live here", async () => {
    const { repo } = await device("a");
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl", [], "connected") },
    });
    await repo.append(added({ ...ANKI, answers: 12, last: 1 }));
    expect((await repo.learnerModel("nl")).get("fiets")).toBeUndefined();
    const own = await repo.learnerModel("nl", { own: true });
    expect(own.get("fiets")?.state).toBeDefined();
  });
});

describe("I know it on two devices", () => {
  it("keeps the later date of an answer the other device had not seen", async () => {
    const { list, sync } = await devices("a", "b");
    const [a, b] = list as [Device, Device];
    await a.repo.append(added(STARTER));
    await sync(a);
    await sync(b);
    const card = (await a.repo.nativeCollection("nl", [])).cards[0]!.id;
    const long = { ...knownSchedule(undefined, T0, () => 0.5), due: T0 + 365 * DAY };
    await a.repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: card,
      rating: 3,
      at: T0,
      durationMs: 1000,
      schedule: long,
      previous: (await scheduleOf(a.repo, card))!,
    });
    clock += 1000;
    await b.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      notSooner: true,
      changes: [
        {
          cardId: card,
          schedule: knownSchedule(undefined, T0 + 1000, () => 0.5),
          suspended: false,
        },
      ],
    });
    await sync(a);
    await sync(b);
    await sync(a);
    expect((await scheduleOf(a.repo, card))!.due).toBe(long.due);
    expect(await tables(a)).toEqual(await tables(b));
  });
});
