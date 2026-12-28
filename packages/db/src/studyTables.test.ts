/** The tables Today reads: rungs per word, scores per topic, what a study day held. */
import {
  type EloAnswer,
  type ItemRef,
  type NativeCard,
  STEP_OF,
  UNGRADED,
  defaultProfile,
  passedRung,
  ref,
  studyDayStart,
  topicScore,
} from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { studyDays, studyQueries } from "./studyTables.js";
import type { AppEvent, Remembered, SqlDriver, SyncEvent } from "./types.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Starts of study days, in winter time. */
const DAY0 = studyDayStart(new Date(2026, 10, 2, 12).getTime());
const D1 = DAY0 + 7 * DAY;
const D2 = D1 + DAY;
const D3 = D2 + DAY;
const NOW = DAY0 + 60 * DAY;

type Answered = Extract<AppEvent, { type: "ExerciseAnswered" }>;
const answered = (
  e: Pick<Answered, "key" | "kind" | "correct" | "at"> & Partial<Answered>,
): Answered => ({
  type: "ExerciseAnswered",
  lang: "nl",
  skill: "recall",
  grade: e.correct ? "good" : "again",
  ms: 900,
  ...(e.fromTopic ? {} : { state: { key: e.key, skill: "recall" } as never }),
  ...e,
});
const topicAnswer = (topic: string, correct: boolean, at: number): Answered =>
  answered({ key: "k", kind: "topic-cloze", correct, at, topic, fromTopic: true });

/** `of` answers a minute apart; every wrong one comes before the right ones. */
const topicAnswers = (topic: string, o: { right: number; of: number; at?: number }) =>
  Array.from({ length: o.of }, (_, i) =>
    topicAnswer(topic, i >= o.of - o.right, (o.at ?? DAY0) + i * 60_000),
  );

const card = (id: number): NativeCard => ({ id, noteId: id, ord: 0, deck: "Words", position: id });
const added = (ids: readonly number[]): AppEvent => ({
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notes: ids.map((id) => ({ id, notetypeId: "t", fields: ["x"], tags: [], key: `card${id}` })),
  cards: ids.map(card),
});
const schedule = (at: number) => ({
  state: 2 as const,
  due: at + 3 * DAY,
  stability: 3,
  difficulty: 5,
  reps: 1,
  lapses: 0,
  scheduledDays: 3,
  learningSteps: 0,
  lastReview: at,
});
const reviewed = (cardId: number, at: number, via?: "practice" | "cloze"): AppEvent => ({
  type: "CardReviewed",
  lang: "nl",
  cardId,
  rating: 3,
  at,
  durationMs: 1000,
  schedule: schedule(at),
  ...(via ? { via } : {}),
});
const text = (textId: string): AppEvent => ({
  type: "TextImported",
  textId,
  title: textId,
  lang: "nl",
  source: { kind: "paste" } as never,
  content: "Wij lezen dit verhaal.",
});
const page = (textId: string, segment: number, unseen?: true): AppEvent => ({
  type: "ReadingProgress",
  textId,
  segment,
  clozeAccuracy: null,
  lookupsPer100: 0,
  rangesRecorded: true,
  ...(unseen ? { unseen } : {}),
});
const exam = (at: number, total: number): AppEvent => ({
  type: "ExamAttempt",
  lang: "nl",
  exam: "nl-a2",
  part: "lezen",
  mode: "practice",
  setId: "set:1",
  correct: 1,
  total,
  passMark: 1,
  durationMs: 1,
  at,
});
const course: AppEvent = {
  type: "CourseImported",
  course: {
    id: "c",
    title: "C",
    lang: "nl",
    source: { kind: "pdf" } as never,
    pageCount: 1,
    created: DAY0,
  },
};
const bookAnswer = (at: number, item: number, lang?: string): AppEvent => ({
  type: "BookExerciseAnswered",
  courseId: "c",
  unitN: 1,
  number: 1,
  item,
  answer: "huis",
  correct: false,
  at,
  ...(lang ? { lang } : {}),
});
const talk: AppEvent = {
  type: "ConversationStarted",
  conversationId: "t",
  lang: "nl",
  topic: "wonen",
  targetWords: [],
};
const said = (n: number, role: "user" | "assistant" = "user"): AppEvent => ({
  type: "MessageAdded",
  conversationId: "t",
  messageId: `m${n}`,
  role,
  text: "Hoi",
});

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close();
});

/** A device with a clock the test sets. */
async function device(deviceId = "d", start = NOW) {
  const clock = { t: start };
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId, now: () => clock.t });
  open.push(repo);
  /** Append at `at`, which is also when the event is made. */
  const at = (when: number, event: AppEvent) => {
    clock.t = when;
    return repo.append(event);
  };
  return { repo, driver, clock, at };
}

const TABLES = ["word_rung", "topic_score", "study_day"];
const dump = async (driver: SqlDriver) =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (t) => [
        t,
        (await driver.exec(`SELECT * FROM ${t}`)).map((r) => JSON.stringify(r)).sort(),
      ]),
    ),
  ) as Record<string, string[]>;

/** An event of another device made at `at`. */
let made = 0;
const other = (at: number, event: AppEvent, dev = "Z"): SyncEvent => ({
  id: `01JZZZZZZZZZZZZZZZZZZZ${String(++made).padStart(4, "0")}`,
  deviceId: dev,
  hlc: `${String(at).padStart(15, "0")}-00000-${dev}`,
  createdAt: at,
  v: event.type === "ExerciseAnswered" && event.fromTopic ? 2 : 1,
  event,
});

describe("word_rung", () => {
  const right = (at: number, o: Partial<Answered> = {}) =>
    answered({ key: "kat", kind: "meaning-choice", correct: true, at, ...o });
  const rungs = async (driver: SqlDriver) =>
    driver.exec("SELECT key, rung, right_days, last_day, reached_at FROM word_rung ORDER BY rung");

  it("counts distinct study days per rung and skips topic answers", async () => {
    const { repo } = await device();
    await repo.append(right(D1));
    await repo.append(right(D1 + HOUR, { kind: "cloze-choice" }));
    await repo.append(right(D2, { kind: "scramble", fromTopic: true }));
    expect((await repo.passedRungs("nl")).get("kat") ?? 0).toBe(0);
    await repo.append(right(D2));
    expect((await repo.passedRungs("nl")).get("kat")).toBe(1);
    expect(await repo.passedRungs("de")).toEqual(new Map());
  });

  it("a wrong answer and one with a hint give no day, and Use is no rung", async () => {
    const { repo, driver } = await device();
    await repo.append(right(D1, { correct: false }));
    await repo.append(right(D1, { grade: "hard" }));
    await repo.append(right(D1, { kind: "use" }));
    await repo.append(right(D1, { kind: "of a newer app" as never }));
    expect(await rungs(driver)).toEqual([]);
  });

  it("the highest rung passed counts, whatever the rungs below", async () => {
    const { repo } = await device();
    for (const at of [D1, D2]) await repo.append(right(at, { kind: "dictation" }));
    expect(await repo.passedRungs("nl")).toEqual(new Map([["kat", 3]]));
  });

  it("reached_at is null before the second day", async () => {
    const { repo, driver } = await device();
    await repo.append(right(D1));
    await repo.append(right(D1 + HOUR));
    expect(await rungs(driver)).toEqual([
      { key: "kat", rung: 1, right_days: 1, last_day: D1, reached_at: null },
    ]);
  });

  it("reached_at is the time of the answer that brought the second day", async () => {
    const { repo, driver } = await device();
    for (const at of [D1, D2 + HOUR]) await repo.append(right(at));
    expect(await rungs(driver)).toEqual([
      { key: "kat", rung: 1, right_days: 2, last_day: D2, reached_at: D2 + HOUR },
    ]);
  });

  it("reached_at is not moved by later answers", async () => {
    const { repo, driver } = await device();
    for (const at of [D1, D2 + HOUR, D2 + 2 * HOUR, D3]) await repo.append(right(at));
    expect(await rungs(driver)).toEqual([
      { key: "kat", rung: 1, right_days: 3, last_day: D3, reached_at: D2 + HOUR },
    ]);
  });

  it("skillAnswers: the answers of each skill, without those of a grammar topic", async () => {
    const { repo } = await device();
    await repo.append(right(D1, { key: "kat" }));
    await repo.append(right(D2, { key: "hond" }));
    await repo.append(right(D2, { key: "k", fromTopic: true, topic: "negation" }));
    const { skill } = right(D1) as { skill: string };
    expect(await repo.skillAnswers("nl")).toEqual(new Map([[skill, 2]]));
    expect(await repo.skillAnswers("de")).toEqual(new Map());
  });

  it("rungsBefore: the hardest right answer before a time, also with a hint", async () => {
    const { repo } = await device();
    await repo.append(right(D1));
    await repo.append(right(D2, { kind: "scramble", grade: "hard" }));
    await repo.append(right(D3, { kind: "use" }));
    await repo.append(right(D1, { key: "hond", kind: "say", correct: false }));
    await repo.append(right(D1, { key: "fiets", kind: "say", fromTopic: true }));
    await repo.append(right(D1, { key: "vis", kind: "of a newer app" as never }));
    const all = ["kat", "hond", "fiets", "vis"];
    expect(await repo.rungsBefore("nl", null, all)).toEqual(new Map([["kat", 3]]));
    expect(await repo.rungsBefore("nl", D3, all)).toEqual(new Map([["kat", 2]]));
    expect(await repo.rungsBefore("nl", D2, all)).toEqual(new Map([["kat", 1]]));
    expect(await repo.rungsBefore("nl", D1, all)).toEqual(new Map());
  });

  it("rungsBefore and passedRungs read the answers of the words asked, and no others", async () => {
    const { repo, driver } = await device();
    for (const key of ["kat", "hond"])
      for (const at of [D1, D2]) await repo.append(right(at, { key }));
    expect(await repo.passedRungs("nl", ["kat", "vis"])).toEqual(new Map([["kat", 1]]));
    expect(await repo.passedRungs("nl", [])).toEqual(new Map());
    expect(await repo.rungsBefore("nl", null, [])).toEqual(new Map());
    const plans: string[] = [];
    const watched = await createRepository({
      ...driver,
      exec: async (sql, params) => {
        if (/FROM.*(practice_answers|word_rung)/s.test(sql))
          for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
            plans.push(String(r["detail"]));
        return driver.exec(sql, params);
      },
    });
    expect(await watched.rungsBefore("nl", null, ["kat", "vis"])).toEqual(new Map([["kat", 1]]));
    await watched.passedRungs("nl", ["kat"]);
    const reads = plans.filter((p) => /practice_answers|word_rung/.test(p));
    expect(reads).toHaveLength(2);
    for (const r of reads) expect(r).toContain("lang=? AND key=?");
  });

  it("wordSteps: the first answer of each word and the time at each rung, in a few reads", async () => {
    const { repo, driver } = await device();
    await repo.append(right(D1, { correct: false }));
    await repo.append(right(D1 - HOUR, { key: "k", fromTopic: true }));
    for (const at of [D1 + HOUR, D2, D3]) await repo.append(right(at));
    for (const at of [D2, D3]) await repo.append(right(at, { kind: "dictation" }));
    await repo.append(right(D3, { key: "hond" }));
    let reads = 0;
    const watched = await createRepository({
      ...driver,
      exec: (sql, params) => (reads++, driver.exec(sql, params)),
    });
    reads = 0;
    expect(await watched.wordSteps("nl")).toEqual([
      { key: "hond", firstAt: D3, reachedAt: [null, null, null] },
      { key: "kat", firstAt: D1, reachedAt: [D2, null, D3] },
    ]);
    // The exercises, the cards with their answers, and two for where the words are; not one for each word.
    expect(reads).toBe(4);
    expect(await repo.wordSteps("de")).toEqual([]);
  });

  it("answers that come in the wrong order count their days once, in time order", async () => {
    const { repo, driver } = await device();
    // A clock that was set back: the log's order is not the order of the answer times.
    for (const at of [D1, D3, D1 + HOUR, D2 + HOUR]) await repo.append(right(at));
    expect(await rungs(driver)).toEqual([
      { key: "kat", rung: 1, right_days: 3, last_day: D3, reached_at: D2 + HOUR },
    ]);
  });
});

/** `run` with the clock of `zone`; the test's own zone is back after it. */
async function inZone(zone: string, run: () => Promise<void>): Promise<void> {
  const was = process.env["TZ"];
  try {
    process.env["TZ"] = zone;
    await run();
  } finally {
    if (was === undefined) delete process.env["TZ"];
    else process.env["TZ"] = was;
  }
}

describe("remembered: the days a word's flashcard was remembered on", () => {
  type Rating = 1 | 2 | 3 | 4;
  const says = (
    cardId: number,
    at: number,
    rating: Rating = 3,
    via?: "practice" | "cloze",
  ): AppEvent => ({ ...reviewed(cardId, at, via), rating }) as AppEvent;
  const exercise = (key: string, at: number, kind: Answered["kind"] = "meaning-choice") =>
    answered({ key, kind, correct: true, at });
  const profile = (mode: "native" | "connected"): AppEvent => ({
    type: "LanguageProfileSet",
    profile: defaultProfile("nl", [], mode),
  });
  /** An exercise answered right with a hint: half a right answer. */
  const hinted = (key: string, at: number) =>
    answered({ key, kind: "scramble", correct: true, grade: "hard", at });
  /** Cards made new, or given back their schedule (`changes` without `again`). */
  const changed = (cardId: number, at: number | null, again?: true): AppEvent => ({
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "undo",
    ...(again ? { again } : {}),
    changes: [{ cardId, schedule: at === null ? null : schedule(at) }],
  });
  /** Cards 1 to 3 of the words `card1` to `card3`. */
  async function withCards() {
    const d = await device();
    await d.repo.append(added([1, 2, 3]));
    return d;
  }

  it("Good on two days is two days, reached at the first answer of the second", async () => {
    const { repo } = await withCards();
    await repo.append(says(1, D1));
    expect(await repo.remembered("nl")).toEqual(
      new Map([["card1", { rightDays: 1, reachedAt: null, firstAt: D1, lastAt: D1, again: null }]]),
    );
    for (const at of [D2 + HOUR, D2 + 2 * HOUR, D3]) await repo.append(says(1, at));
    expect((await repo.remembered("nl")).get("card1")).toEqual({
      rightDays: 3,
      reachedAt: D2 + HOUR,
      firstAt: D1,
      lastAt: D3,
      again: null,
    });
    expect(await repo.remembered("de")).toEqual(new Map());
  });

  it("Hard, Good and Easy count, Again does not", async () => {
    const { repo } = await withCards();
    for (const [i, rating] of ([2, 3, 4, 1] as const).entries())
      await repo.append(says(1, D1 + i * DAY, rating));
    expect((await repo.remembered("nl")).get("card1")).toMatchObject({
      rightDays: 3,
      again: D1 + 3 * DAY,
    });
  });

  it("a miss in a lesson of 0.5.2 (Hard from practice) is no remembered day", async () => {
    const { repo } = await withCards();
    for (const at of [D1, D2]) await repo.append(says(1, at, 2, "practice"));
    expect((await repo.remembered("nl")).get("card1")).toEqual({
      rightDays: 0,
      reachedAt: null,
      firstAt: D1,
      lastAt: D2,
      again: null,
    });
    expect(await repo.passedRungs("nl")).toEqual(new Map());
  });

  it("a lesson's miss takes the day, so Good on the flashcard later that day adds none", async () => {
    const { repo } = await withCards();
    await repo.append(says(1, D1, 2, "practice"));
    await repo.append(says(1, D1 + HOUR));
    for (const keys of [undefined, ["card1"]])
      expect((await repo.remembered("nl", keys)).get("card1")!.rightDays).toBe(0);
  });

  it("Hard counts on a flashcard, and not in a reader's blank: that is a hint", async () => {
    const { repo } = await withCards();
    await repo.append(says(1, D1, 2));
    await repo.append(says(2, D1, 2, "cloze"));
    await repo.append(says(3, D1, 3, "cloze"));
    for (const keys of [undefined, ["card1", "card2", "card3"]]) {
      const days = await repo.remembered("nl", keys);
      expect(["card1", "card2", "card3"].map((k) => days.get(k)!.rightDays)).toEqual([1, 0, 1]);
    }
  });

  it("a right answer with a hint in a lesson of 0.5.2 (Good) is no remembered day", async () => {
    const { repo } = await withCards();
    for (const at of [D1, D2]) {
      await repo.append(hinted("card1", at));
      await repo.append(says(1, at + 5, 3, "practice"));
    }
    await repo.append(exercise("card1", D3, "scramble"));
    await repo.append(says(1, D3 + 5, 3, "practice"));
    for (const keys of [undefined, ["card1"]])
      expect((await repo.remembered("nl", keys)).get("card1")!.rightDays).toBe(1);
    expect(await repo.passedRungs("nl", ["card1"])).toEqual(new Map());
  });

  it("Learn it again starts the count of days anew", async () => {
    const { repo, at } = await withCards();
    for (const t of [D1, D2]) await repo.append(says(1, t));
    await at(D3, changed(1, null, true));
    for (const keys of [undefined, ["card1"]])
      expect(await repo.remembered("nl", keys)).toEqual(new Map());
    expect(await repo.passedRungs("nl")).toEqual(new Map());
    await repo.append(says(1, D3 + HOUR));
    expect((await repo.remembered("nl")).get("card1")).toMatchObject({
      rightDays: 1,
      firstAt: D3 + HOUR,
    });
  });

  it("Undo of Learn it again gives the days back", async () => {
    const { repo, at } = await withCards();
    for (const t of [D1, D2]) await repo.append(says(1, t));
    const before = await repo.remembered("nl");
    await at(D3, changed(1, null, true));
    await at(D3 + HOUR, changed(1, D2));
    expect(await repo.remembered("nl")).toEqual(before);
    expect(await repo.passedRungs("nl")).toEqual(new Map([["card1", 1]]));
  });

  it("Good twice on a day is one day, and Again takes the day, before Good or after it", async () => {
    const { repo } = await withCards();
    const day = async (cardId: number, at: number, ...ratings: Rating[]) => {
      for (const [i, rating] of ratings.entries())
        await repo.append(says(cardId, at + i * HOUR, rating));
      const both = [];
      for (const keys of [undefined, [`card${cardId}`]])
        both.push((await repo.remembered("nl", keys)).get(`card${cardId}`));
      expect(both[1]).toEqual(both[0]);
      return both[0];
    };
    expect(await day(1, D1, 3, 3)).toMatchObject({ rightDays: 1, again: null });
    expect(await day(2, D1, 1, 3, 3)).toEqual({
      rightDays: 0,
      reachedAt: null,
      firstAt: D1,
      lastAt: D1 + 2 * HOUR,
      again: D1,
    });
    // The second day was reached, and is taken back.
    expect(await day(1, D2, 3, 1, 3)).toMatchObject({
      rightDays: 1,
      reachedAt: null,
      again: D2 + HOUR,
    });
    expect(await day(1, D3, 3, 3)).toMatchObject({ rightDays: 2, reachedAt: D3 });
    // A later day that is taken back leaves the time the second one was reached.
    expect(await day(1, D3 + DAY, 3, 1)).toMatchObject({ rightDays: 2, reachedAt: D3 });
  });

  it("an Undo of the Again gives the day back", async () => {
    const { repo } = await withCards();
    for (const at of [D1, D2]) await repo.append(says(1, at));
    const before = await repo.remembered("nl");
    const { id } = await repo.append(says(1, D2 + HOUR, 1));
    expect((await repo.remembered("nl")).get("card1")).toMatchObject({
      rightDays: 1,
      reachedAt: null,
    });
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 1, reviewId: id });
    expect(await repo.remembered("nl")).toEqual(before);
  });

  it("a study day starts at 4:00: 23:00 and 3:00 are one, 3:00 and 5:00 are two", async () => {
    const { repo } = await withCards();
    for (const at of [D1 + 19 * HOUR, D1 + 23 * HOUR]) await repo.append(says(1, at));
    for (const at of [D1 + 23 * HOUR, D2 + HOUR]) await repo.append(says(2, at));
    const days = await repo.remembered("nl");
    expect(days.get("card1")!.rightDays).toBe(1);
    expect(days.get("card2")).toMatchObject({ rightDays: 2, reachedAt: D2 + HOUR });
  });

  it("answers of lessons and of blanks in texts count, and a day goes by its first answer in time", async () => {
    const { repo } = await withCards();
    await repo.append(says(1, D1, 3, "practice"));
    await repo.append(says(1, D2 + HOUR, 3, "cloze"));
    // The first answer of that day came after it, from a clock that was behind.
    await repo.append(says(1, D2, 1));
    await repo.append(says(1, D3));
    expect((await repo.remembered("nl")).get("card1")).toEqual({
      rightDays: 2,
      reachedAt: D3,
      firstAt: D1,
      lastAt: D3,
      again: D2,
    });
  });

  it("a review taken back does not count, and what came after it does", async () => {
    const { repo } = await withCards();
    await repo.append(says(1, D1));
    const { id } = await repo.append(says(1, D2, 1));
    await repo.append(says(1, D2 + HOUR));
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 1, reviewId: id });
    expect((await repo.remembered("nl")).get("card1")).toMatchObject({
      rightDays: 2,
      reachedAt: D2 + HOUR,
      again: null,
    });
  });

  it("I know it and a card on hold count for nothing", async () => {
    const { repo } = await withCards();
    await repo.append(says(2, D1));
    const before = await repo.remembered("nl");
    const later = { ...schedule(D2), due: D2 + 30 * DAY };
    await repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [
        { cardId: 1, schedule: later },
        { cardId: 2, schedule: later },
        { cardId: 3, suspended: true },
      ],
    });
    await repo.append({ type: "WordStateSet", lang: "nl", key: "card3", state: "known" });
    expect(await repo.remembered("nl")).toEqual(before);
    expect([...before.keys()]).toEqual(["card2"]);
    expect(await repo.passedRungs("nl")).toEqual(new Map());
  });

  it("two cards of one word count together by day, a meaning has its own days", async () => {
    const { repo } = await device();
    const keys = [
      [1, "bank"],
      [3, "bank~bench"],
    ] as const;
    await repo.append({
      ...added([]),
      notes: keys.map(([id, key]) => ({ id, notetypeId: "t", fields: ["x"], tags: [], key })),
      cards: [card(1), { ...card(2), noteId: 1, ord: 1 }, card(3)],
    } as AppEvent);
    for (const event of [says(1, D1), says(2, D1 + HOUR), says(2, D2), says(3, D1)])
      await repo.append(event);
    const days = await repo.remembered("nl");
    expect([...days].map(([key, d]) => [key, d.rightDays])).toEqual([
      ["bank", 2],
      ["bank~bench", 1],
    ]);
  });

  it("of two cards answered at one moment the order of their ids decides, in both reads", async () => {
    const days = [];
    // Hard in a blank is a hint: the first answer decides, and Again takes the day in any place.
    for (const ratings of [
      [2, 3],
      [3, 2],
      [1, 3],
      [3, 1],
    ] as const) {
      const { repo } = await device();
      await repo.append({
        ...added([]),
        notes: [{ id: 1, notetypeId: "t", fields: ["x"], tags: [], key: "bank" }],
        cards: [card(1), { ...card(2), noteId: 1, ord: 1 }],
      } as AppEvent);
      for (const [i, rating] of ratings.entries())
        await repo.append(says(i + 1, D1, rating, rating === 2 ? "cloze" : undefined));
      for (const id of [1, 2]) await repo.append(says(id, D2));
      const all = await repo.remembered("nl");
      expect(await repo.remembered("nl", ["bank"])).toEqual(all);
      days.push(all.get("bank")!.rightDays);
    }
    expect(days).toEqual([1, 2, 1, 1]);
  });

  it("reads only the words asked, by the index", async () => {
    const { repo, driver } = await withCards();
    for (const id of [1, 2]) await repo.append(says(id, D1));
    expect([...(await repo.remembered("nl", ["card2", "card3", "x"])).keys()]).toEqual(["card2"]);
    expect(await repo.remembered("nl", [])).toEqual(new Map());
    const plans: string[] = [];
    const watched = await createRepository({
      ...driver,
      exec: async (sql, params) => {
        if (sql.includes("native_reviews"))
          for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
            plans.push(String(r["detail"]));
        return driver.exec(sql, params);
      },
    });
    plans.length = 0;
    await watched.remembered("nl", ["card2"]);
    const plan = plans.join("\n");
    expect(plan).toContain("native_notes_lang (lang=? AND key=?)");
    expect(plan).toContain("native_cards_note (note_id=?)");
    expect(plan).toContain("native_reviews_card (card_id=?)");
  });

  it("two remembered days are Understand in both reads, and a harder step stays", async () => {
    const { repo } = await withCards();
    for (const id of [1, 2]) for (const at of [D1, D2]) await repo.append(says(id, at));
    await repo.append(says(3, D1));
    for (const at of [D2, D3]) await repo.append(exercise("card2", at, "scramble"));
    expect(await repo.passedRungs("nl")).toEqual(
      new Map([
        ["card1", 1],
        ["card2", 2],
      ]),
    );
    expect(await repo.passedRungs("nl", ["card1", "card3"])).toEqual(new Map([["card1", 1]]));
    expect(await repo.wordSteps("nl")).toEqual([
      { key: "card1", firstAt: D1, reachedAt: [D2, null, null] },
      { key: "card2", firstAt: D1, reachedAt: [D2, D3, null] },
      { key: "card3", firstAt: D1, reachedAt: [null, null, null] },
    ]);
  });

  it("Understand is reached at the first of the two ways, and nothing goes down", async () => {
    const { repo } = await withCards();
    for (const at of [D1, D2]) await repo.append(exercise("card1", at));
    for (const at of [D2, D3]) await repo.append(says(1, at));
    for (const at of [D1, D2]) await repo.append(says(2, at));
    for (const at of [D2, D3]) await repo.append(exercise("card2", at));
    // One day in each way is not two days in one.
    await repo.append(says(3, D1));
    await repo.append(exercise("card3", D2));
    expect((await repo.wordSteps("nl")).map((s) => [s.key, s.reachedAt[0]])).toEqual([
      ["card1", D2],
      ["card2", D2],
      ["card3", null],
    ]);
    expect([...(await repo.passedRungs("nl")).keys()].sort()).toEqual(["card1", "card2"]);
  });

  it("with words in Anki nothing changes, and back in Vuurtoren the days are there", async () => {
    const { repo } = await withCards();
    for (const at of [D1, D2]) await repo.append(says(1, at));
    await repo.append(exercise("card1", D3));
    await repo.append(profile("connected"));
    expect(await repo.remembered("nl")).toEqual(new Map());
    expect(await repo.passedRungs("nl")).toEqual(new Map());
    expect(await repo.wordSteps("nl")).toEqual([
      { key: "card1", firstAt: D3, reachedAt: [null, null, null] },
    ]);
    await repo.append(profile("native"));
    expect(await repo.passedRungs("nl")).toEqual(new Map([["card1", 1]]));
  });

  it("the days are of the time zone the device is in now", () =>
    inZone("Europe/Amsterdam", async () => {
      const { repo } = await withCards();
      // In Auckland 21:00, and 11:00 the next day.
      for (const hour of [9, 23]) await repo.append(says(1, new Date(2026, 10, 9, hour).getTime()));
      expect((await repo.remembered("nl")).get("card1")!.rightDays).toBe(1);
      process.env["TZ"] = "Pacific/Auckland";
      expect((await repo.remembered("nl")).get("card1")!.rightDays).toBe(2);
    }));

  it("the clock change adds no day", () =>
    inZone("Europe/Amsterdam", async () => {
      const { repo } = await withCards();
      // Summer time ended on 25 October 2026 at 3:00.
      const at = (day: number, hour: number) => new Date(2026, 9, day, hour, 30).getTime();
      for (const t of [at(24, 4), at(25, 3)]) await repo.append(says(1, t));
      for (const t of [at(25, 3), at(25, 4)]) await repo.append(says(2, t));
      const days = await repo.remembered("nl");
      expect([days.get("card1")!.rightDays, days.get("card2")!.rightDays]).toEqual([1, 2]);
    }));
});

describe("the kept answer of remembered", () => {
  const says = (cardId: number, at: number, rating = 3, via?: "practice" | "cloze"): AppEvent =>
    ({ ...reviewed(cardId, at, via), rating }) as AppEvent;
  const right = (cardId: number, at: number, id: string) => ({
    ...{ id, cardId, at, rating: 3 as const, kind: "review" as const, durationMs: 1 },
  });

  /** Cards 1 to 3 with answers on two days, on a driver that counts the reads of all answers. */
  async function read(deviceId = "d") {
    const d = await device(deviceId, D1);
    let all = 0;
    const driver: SqlDriver = {
      ...d.driver,
      exec: (sql, params) => {
        if (sql.includes("group_concat((r.at - ")) all += 1;
        return d.driver.exec(sql, params);
      },
    };
    const repo = await createRepository(driver, { deviceId, now: () => d.clock.t });
    const at = (when: number, ...events: AppEvent[]) => {
      d.clock.t = when;
      return repo.appendAll(events);
    };
    await at(D1, added([1, 2, 3]), says(1, D1), says(2, D1 + 1));
    d.clock.t = D2;
    await repo.remembered("nl");
    return {
      ...{ repo, driver: d.driver, clock: d.clock, at },
      reads: () => all,
      /** What the repository says is what a first read of the same data says, in the same order. */
      async isRight() {
        const { remembered } = studyQueries(d.driver, async () => true);
        const want = [...(await remembered("nl"))];
        expect([...(await repo.remembered("nl"))]).toEqual(want);
        const keys = ["card3", "card1", "x"];
        const some = [...(await repo.remembered("nl", keys))];
        expect(some).toEqual([...(await remembered("nl", keys))]);
        return new Map(want);
      },
    };
  }

  it("is given again without a read of all answers, until the next study day", async () => {
    const d = await read();
    await d.repo.append({ type: "SettingChanged", key: "x", value: 1 });
    await d.repo.append({ type: "WordLookedUp", lang: "nl", key: "card1", textId: "lesson" });
    await d.repo.setSyncState({ a: 1 });
    await d.repo.remembered("nl");
    const got = await d.repo.remembered("nl");
    got.clear();
    expect((await d.repo.remembered("nl")).size).toBe(2);
    expect(d.reads()).toBe(1);
    d.clock.t = D3;
    await d.repo.remembered("nl");
    expect(d.reads()).toBe(2);
  });

  it("is right after answers on cards and in exercises, which read only their words", async () => {
    const d = await read();
    await d.at(D2, says(1, D2));
    expect((await d.isRight()).get("card1")).toMatchObject({ rightDays: 2, reachedAt: D2 });
    await d.at(D2 + 1, says(2, D2 + 1, 1), says(3, D2 + 2));
    expect((await d.isRight()).get("card2")).toMatchObject({ rightDays: 1, again: D2 + 1 });
    // Half a right answer in a lesson, which the exercise after the card tells.
    const [answer] = await d.at(D2 + 3, says(3, D2 + DAY, 3, "practice"));
    expect((await d.isRight()).get("card3")).toMatchObject({ rightDays: 2 });
    const half = { kind: "scramble" as const, correct: true, grade: "hard" as const };
    await d.at(D2 + 4, answered({ key: "card3", at: D2 + DAY, ...half }));
    expect((await d.isRight()).get("card3")).toMatchObject({ rightDays: 1 });
    // "I said it right" gives the review of the lesson another rating.
    await d.at(D2 + 5, says(2, D3, 2, "practice"));
    await d.at(D2 + 6, { ...says(3, D3, 1, "practice"), corrects: answer!.id } as AppEvent);
    expect((await d.isRight()).get("card3")).toMatchObject({ again: D2 + DAY });
    expect(d.reads()).toBe(1);
  });

  it("is right after an Undo", async () => {
    const d = await read();
    const [answer] = await d.at(D2, says(1, D2));
    await d.isRight();
    await d.at(D2 + 1, {
      ...{ type: "CardReviewUndone", lang: "nl", cardId: 1, reviewId: answer!.id },
    });
    expect((await d.isRight()).get("card1")!.rightDays).toBe(1);
  });

  it("is right after Learn it again, a card that goes and one that comes with its answers", async () => {
    const d = await read();
    await d.at(D2, {
      ...{ type: "NativeCardsChanged", lang: "nl", reason: "undo", again: true },
      changes: [{ cardId: 1, schedule: null }],
    } as AppEvent);
    expect((await d.isRight()).has("card1")).toBe(false);
    await d.at(D2 + 1, { type: "NativeNotesRemoved", lang: "nl", noteIds: [2] });
    expect((await d.isRight()).has("card2")).toBe(false);
    await d.at(D2 + 2, {
      ...added([4]),
      origin: "apkg",
      reviews: [right(4, D1, "r1"), right(4, D2, "r2")],
    } as AppEvent);
    expect((await d.isRight()).get("card4")!.rightDays).toBe(2);
    await d.at(D2 + 3, {
      ...{ type: "NativeReviewsAdded", lang: "nl", origin: "apkg", schedules: [] },
      reviews: [right(3, D1, "r3")],
    } as AppEvent);
    expect((await d.isRight()).get("card3")!.rightDays).toBe(1);
  });

  it("is right after two words became one, and after answers to it", async () => {
    const d = await read();
    await d.at(D2, says(2, D2));
    await d.repo.remembered("nl");
    const before = [D1, D2].map((t) => ({ lastReview: t, due: t + 3 * DAY, stability: 3 }));
    await d.at(D2 + 1, {
      type: "NativeCardsMerged",
      lang: "nl",
      merges: [
        {
          ...{ keep: 1, from: [2], fill: {}, more: {}, moves: [] },
          cards: [{ card: 1, from: [2], before, schedule: schedule(D2), suspended: false }],
        },
      ],
    });
    const merged = await d.isRight();
    expect([...merged.keys()]).toEqual(["card1"]);
    expect(merged.get("card1")!.rightDays).toBe(2);
    // Another device still answers the card that went, and exercises the word that went.
    await d.at(D3 - 1, says(2, D3));
    expect((await d.isRight()).get("card1")!.lastAt).toBe(D3);
    await d.at(D3 - 1, says(1, D3 + DAY, 3, "practice"));
    await d.isRight();
    const half = { kind: "scramble" as const, correct: true, grade: "hard" as const };
    await d.at(D3 - 1, answered({ key: "card2", at: D3 + DAY, ...half }));
    await d.isRight();
  });

  it("is right after a sync, also when its events are older or wait for their replay", async () => {
    const d = await read();
    d.clock.t = D3;
    await d.repo.remembered("nl");
    await d.repo.importEvents([other(D3, says(3, D3))]);
    expect((await d.isRight()).get("card3")!.rightDays).toBe(1);
    await d.repo.importEvents([other(D2, says(1, D2))]);
    expect((await d.isRight()).get("card1")!.rightDays).toBe(2);
    await d.repo.importEvents([other(D2 + 1, says(2, D2 + 1))], { deferReplay: true });
    await d.isRight();
    await d.repo.importEvents([]);
    expect((await d.isRight()).get("card2")!.rightDays).toBe(2);
    await d.repo.rebuild();
    await d.isRight();
  });

  it("is right after another program wrote to the file, and in another time zone", async () => {
    const d = await read();
    const program = await createRepository(d.driver, { deviceId: "p", now: () => D2 });
    await program.append(says(1, D2));
    expect((await d.isRight()).get("card1")!.rightDays).toBe(2);
    await d.at(D2 + 5, says(3, new Date(2026, 10, 9, 9).getTime()));
    await d.at(D2 + 6, says(3, new Date(2026, 10, 9, 23).getTime()));
    await d.isRight();
    await inZone("Pacific/Auckland", async () => void (await d.isRight()));
  });

  it("is of its language, and empty with words in Anki", async () => {
    const d = await read();
    expect(await d.repo.remembered("de")).toEqual(new Map());
    const profile = (mode: "native" | "connected"): AppEvent => ({
      ...{ type: "LanguageProfileSet", profile: defaultProfile("nl", [], mode) },
    });
    await d.at(D2, profile("connected"));
    expect(await d.repo.remembered("nl")).toEqual(new Map());
    await d.at(D2 + 1, says(1, D2), profile("native"));
    expect((await d.isRight()).get("card1")!.rightDays).toBe(2);
  });
});

describe("cardPaceDays: how long the flashcards of a day took", () => {
  const took = (cardId: number, at: number, durationMs: number, via?: "practice" | "cloze") =>
    ({ ...reviewed(cardId, at, via), durationMs }) as AppEvent;

  it("the time of all answers on the cards of a day, each at most a minute", async () => {
    const { repo } = await device();
    await repo.append(added([1, 2]));
    await repo.append(took(1, D1, 5000));
    await repo.append(took(1, D1 + HOUR, 3000));
    // Not from Review: no time of a flashcard, and a day with only these is left out.
    await repo.append(took(2, D1, 9000, "practice"));
    await repo.append(took(2, D1 + 23 * HOUR, 200_000));
    await repo.append(took(2, D2, 9000, "cloze"));
    await repo.append(answered({ key: "kat", kind: "say", correct: true, at: D2 }));
    await repo.append(took(1, D3, 4000));
    expect(await repo.cardPaceDays("nl", D3 + DAY, 14)).toEqual([
      { cards: 1, ms: 4000 },
      { cards: 2, ms: 68_000 },
    ]);
    // Only the days before `before`, and the newest of them.
    expect(await repo.cardPaceDays("nl", D3, 14)).toEqual([{ cards: 2, ms: 68_000 }]);
    expect(await repo.cardPaceDays("nl", D3 + DAY, 1)).toEqual([{ cards: 1, ms: 4000 }]);
    expect(await repo.cardPaceDays("nl", D1, 14)).toEqual([]);
    expect(await repo.cardPaceDays("de", D3 + DAY, 14)).toEqual([]);
  });

  it("leaves out answers of Anki and the ones taken back", async () => {
    const { repo } = await device();
    const old = { cardId: 1, at: D1, rating: 3, kind: "learn", durationMs: 7000 } as const;
    await repo.append({ ...added([1]), origin: "anki", reviews: [old] } as AppEvent);
    const { id } = await repo.append(took(1, D2, 5000));
    await repo.append(took(1, D3, 4000));
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 1, reviewId: id });
    expect(await repo.cardPaceDays("nl", D3 + DAY, 14)).toEqual([{ cards: 1, ms: 4000 }]);
  });
});

describe("rungDays", () => {
  it("the days each word was right on in exercises, by step", async () => {
    const { repo } = await device();
    const right = (key: string, kind: Answered["kind"], at: number) =>
      repo.append(answered({ key, kind, correct: true, at }));
    await right("kat", "scramble", D3);
    for (const at of [D1, D2]) await right("kat", "meaning-choice", at);
    await right("hond", "dictation", D1);
    expect(await repo.rungDays("nl", ["kat", "vis"])).toEqual(
      new Map([
        [
          "kat",
          [
            { rung: 1, rightDays: 2, lastDay: D2 },
            { rung: 2, rightDays: 1, lastDay: D3 },
          ],
        ],
      ]),
    );
    expect(await repo.rungDays("nl", [])).toEqual(new Map());
    expect(await repo.rungDays("de", ["kat"])).toEqual(new Map());
  });
});

describe("topic_score", () => {
  const FIELDS = [
    "state",
    "answers",
    "window",
    "right",
    "percent",
    "lastAt",
    "refreshOn",
    "refreshDue",
    "inProgressSince",
  ] as const;
  const fresh = async (repo: VuurtorenRepository, topic: string, now: number) =>
    topicScore(
      (await repo.topicAnswers("nl")).filter((a) => a.topic === topic),
      now,
    );

  it("equals topicScore over the answers, field by field, also after a late answer", async () => {
    const { repo } = await device();
    for (const e of topicAnswers("separable-verbs", { right: 11, of: 16 })) await repo.append(e);
    const stored = (await repo.topicScores("nl", NOW))["separable-verbs"]!;
    const now = await fresh(repo, "separable-verbs", NOW);
    for (const f of FIELDS) expect(stored[f], f).toEqual(now[f]);
    await repo.importEvents([
      other(DAY0 - DAY, topicAnswer("separable-verbs", false, DAY0 - DAY), "Y"),
    ]);
    const after = (await repo.topicScores("nl", NOW))["separable-verbs"]!;
    expect(after.answers).toBe(17);
    expect(after).toEqual(await fresh(repo, "separable-verbs", NOW));
  });

  it("a stored Mastered topic is due for its refresh by the time asked", async () => {
    const { repo } = await device();
    for (const e of topicAnswers("negation", { right: 20, of: 20 })) await repo.append(e);
    expect((await repo.topicScores("nl", DAY0 + 29 * DAY))["negation"]!.refreshDue).toBe(false);
    expect((await repo.topicScores("nl", DAY0 + 31 * DAY))["negation"]!.refreshDue).toBe(true);
  });

  it("practiceItems: of the words asked", async () => {
    const { repo } = await device();
    for (const key of ["kat", "hond", "fiets"])
      await repo.append(answered({ key, kind: "say", correct: true, at: D1 }));
    expect((await repo.practiceItems("nl")).map((i) => i.key)).toEqual(["fiets", "hond", "kat"]);
    expect((await repo.practiceItems("nl", ["kat", "vis"])).map((i) => i.key)).toEqual(["kat"]);
    expect(await repo.practiceItems("nl", [])).toEqual([]);
    expect(await repo.practiceItems("de")).toEqual([]);
  });

  it("practiceDue: practiceItems with less of each", async () => {
    const { repo } = await device();
    const state = { due: D2, lastReview: D1, stability: 2.5, reps: 1 };
    const fresh = { due: D2, stability: 2.5 };
    for (const [key, s] of [
      ["kat", state],
      ["hond", fresh],
    ] as const)
      await repo.append(
        answered({
          key,
          kind: "say",
          correct: true,
          at: D1,
          state: { ...s, key, skill: "recall" } as never,
        }),
      );
    expect(await repo.practiceDue("nl")).toEqual([
      { key: "hond", skill: "recall", due: D2, stability: 2.5 },
      { key: "kat", skill: "recall", due: D2, stability: 2.5, lastReview: D1 },
    ]);
  });

  it("practiceDue reads an index, not the rows", async () => {
    const driver = await createNodeDriver();
    const plans: string[] = [];
    const repo = await createRepository({
      ...driver,
      exec: async (sql, params) => {
        if (sql.includes("FROM practice_items"))
          for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
            plans.push(String(r["detail"]));
        return driver.exec(sql, params);
      },
    });
    await repo.practiceDue("nl");
    expect(plans).toContainEqual(expect.stringContaining("COVERING INDEX practice_items_due"));
    await repo.close();
  });

  it("topicAnswers: those after a time", async () => {
    const { repo } = await device();
    for (const at of [D1, D2, D3]) await repo.append(topicAnswer("negation", true, at));
    expect((await repo.topicAnswers("nl", D2)).map((a) => a.at)).toEqual([D3]);
  });

  it("topicAnswers: those before a time", async () => {
    const { repo } = await device();
    for (const at of [D1, D2, D3]) await repo.append(topicAnswer("negation", true, at));
    expect((await repo.topicAnswers("nl", undefined, D2)).map((a) => a.at)).toEqual([D1]);
  });

  it("a word answer counts for the topic of its kind, a second go for none", async () => {
    const { repo } = await device();
    await repo.append(answered({ key: "huis", kind: "gender", correct: true, at: D1 }));
    await repo.append(
      answered({ key: "k", kind: "gender", correct: true, at: D1, fromTopic: true }),
    );
    expect(await repo.topicScores("nl", NOW)).toEqual({
      "de-het": await fresh(repo, "de-het", NOW),
    });
    expect(await repo.topicScores("de", NOW)).toEqual({});
  });
});

describe("study_day", () => {
  const day = (o: object = {}) => ({ day: D1, answers: 0, reviews: 0, pages: 0, ...o });
  const pace = async (driver: SqlDriver) =>
    (await driver.exec("SELECT ms, items FROM study_day ORDER BY day")).map((r) => ({ ...r }));

  it("sums a day's answers, reviews and pages", async () => {
    const { repo, at } = await device();
    await at(DAY0, added([7]));
    await at(DAY0, text("t1"));
    await at(
      D1 + HOUR,
      answered({ key: "kat", kind: "meaning-choice", correct: false, at: D1 + HOUR }),
    );
    await at(D1 + 2 * HOUR, reviewed(7, D1 + 2 * HOUR));
    await at(D1 + 3 * HOUR, page("t1", 0));
    expect(await repo.studyDays("nl", D1)).toEqual([day({ answers: 1, reviews: 1, pages: 1 })]);
    expect(await repo.studyDays("de", 0)).toEqual([]);
  });

  it("a day goes from 4:00 to 4:00, oldest first, from the day asked", async () => {
    const { repo } = await device();
    for (const at of [D2 - 1, D2, D1, DAY0])
      await repo.append(answered({ key: "kat", kind: "say", correct: true, at }));
    expect(await repo.studyDays("nl", D1)).toEqual([
      day({ answers: 2 }),
      day({ day: D2, answers: 1 }),
    ]);
  });

  it("answers: a grammar answer and its second go", async () => {
    const { repo, at } = await device();
    await at(D1, topicAnswer("negation", true, D1));
    await at(D1, answered({ key: "k", kind: "scramble", correct: true, at: D1, fromTopic: true }));
    expect(await repo.studyDays("nl", 0)).toEqual([day({ answers: 2 })]);
  });

  it("answers: not the kinds without a grade", async () => {
    const { repo, at } = await device();
    for (const kind of UNGRADED)
      await at(D1, answered({ key: "kat", kind, correct: true, at: D1 }));
    expect(await repo.studyDays("nl", 0)).toEqual([day()]);
  });

  it("answers: every question of an exam attempt", async () => {
    const { repo, at } = await device();
    await at(D1, exam(D1, 25));
    await at(D1, exam(D1, 4));
    expect(await repo.studyDays("nl", 0)).toEqual([day({ answers: 29 })]);
  });

  it("answers: each answer of a course exercise, also when the event names no language", async () => {
    const { repo, at } = await device();
    await at(DAY0, course);
    await at(D1, bookAnswer(D1, 1, "nl"));
    await at(D1, bookAnswer(D1 + 1, 1, "nl"));
    await at(D1, bookAnswer(D1, 2));
    expect(await repo.studyDays("nl", 0)).toEqual([day({ answers: 3 })]);
  });

  it("reviews: only those of the Review screen, and an undone one goes", async () => {
    const { repo, at } = await device();
    await at(DAY0, added([7, 8]));
    await at(D1, reviewed(7, D1, "practice"));
    await at(D1, reviewed(7, D1, "cloze"));
    const { id } = await at(D1 + HOUR, reviewed(8, D1 + HOUR));
    await at(D1 + HOUR, reviewed(7, D1 + HOUR));
    expect(await repo.studyDays("nl", 0)).toEqual([day({ reviews: 2 })]);
    const undo: AppEvent = { type: "CardReviewUndone", lang: "nl", cardId: 8, reviewId: id };
    // Taken back the day after: the review's own day has one less, and once only.
    await at(D2, undo);
    await at(D2, undo);
    expect(await repo.studyDays("nl", 0)).toEqual([day({ reviews: 1 })]);
  });

  it("reviews: a card taken out later leaves the day as it was", async () => {
    const { repo, at } = await device();
    await at(DAY0, added([7]));
    await at(D1, reviewed(7, D1));
    await at(D2, { type: "NativeNotesRemoved", lang: "nl", noteIds: [7] });
    expect(await repo.studyDays("nl", 0)).toEqual([day({ reviews: 1 })]);
  });

  it("pages: not one passed unseen", async () => {
    const { repo, at } = await device();
    await at(DAY0, text("t1"));
    await at(D1, page("t1", 0));
    await at(D1, page("t1", 1, true));
    await at(D1, page("gone", 0));
    expect(await repo.studyDays("nl", 0)).toEqual([day({ pages: 1 })]);
    // The text goes, the day stays.
    await at(D2, { type: "TextDeleted", textId: "t1" });
    expect(await repo.studyDays("nl", 0)).toEqual([day({ pages: 1 })]);
  });

  it("holds every day lastActiveAt knows: a Talk message, a seen range, a reader blank", async () => {
    const { repo, at } = await device();
    await at(DAY0, talk);
    await at(DAY0, text("t1"));
    await at(D1, said(1));
    await at(D2, { type: "TextRangeSeen", textId: "t1", start: 0, end: 5, at: D2 });
    await at(D3, {
      type: "ClozeAnswered",
      lang: "nl",
      key: "kat",
      correct: true,
      hinted: false,
      at: D3,
    } as AppEvent);
    await at(D3 + DAY, said(2, "assistant"));
    expect(await repo.studyDays("nl", 0)).toEqual([day(), day({ day: D2 }), day({ day: D3 })]);
  });

  it("ms: each answer counts at most a minute", async () => {
    const { repo, driver } = await device();
    for (const ms of [5_000, 90_000, -3])
      await repo.append(answered({ key: "kat", kind: "say", correct: true, at: D1, ms }));
    expect(await pace(driver)).toEqual([{ ms: 65_000, items: 1 }]);
  });

  it("items: a word in a skill once, a grammar exercise by its plan refs, a second go never", async () => {
    const { repo, driver } = await device();
    const refs: ItemRef[] = [ref.grammar("negation", 0), ref.grammar("negation", 1)];
    for (const e of [
      answered({ key: "kat", kind: "say", correct: false, at: D1 }),
      answered({ key: "kat", kind: "say", correct: true, at: D1 + 1 }),
      answered({ key: "kat", kind: "say", correct: true, at: D1 + 2, skill: "listening" }),
      { ...topicAnswer("negation", true, D1 + 3), planRefs: refs },
      { ...topicAnswer("negation", true, D1 + 4), planRefs: [refs[1]!] },
      topicAnswer("negation", true, D1 + 5),
      topicAnswer("negation", true, D1 + 6),
      answered({ key: "k", kind: "say", correct: true, at: D1 + 7, fromTopic: true }),
    ])
      await repo.append(e);
    expect(await pace(driver)).toEqual([{ ms: 7_200, items: 6 }]);
  });

  it("paceDays: the newest days with lesson answers before a day, newest first", async () => {
    const { repo, at } = await device();
    for (const [i, d] of [DAY0, D1, D2, D3].entries())
      await at(d, answered({ key: "kat", kind: "say", correct: true, at: d, ms: 1000 * (i + 1) }));
    await at(D2 + DAY / 2, exam(D2 + DAY / 2, 40));
    await at(D1 - DAY, exam(D1 - DAY, 40));
    expect(await repo.paceDays("nl", D3, 2)).toEqual([
      { ms: 3000, items: 1 },
      { ms: 2000, items: 1 },
    ]);
    expect(await repo.paceDays("nl", D3, 14)).toHaveLength(3);
  });
});

describe("the tables and the log", () => {
  /** With the rows of the language first, SQLite read all the days again for each of them. */
  it("a rebuild finds each study day by its key", async () => {
    const { repo, driver } = await device();
    for (const at of [D1, D2, D3])
      await repo.append(answered({ key: "kat", kind: "say", correct: true, at }));
    const plans: string[] = [];
    const watched = await createRepository({
      ...driver,
      exec: async (sql, params) => {
        if (/^\s*(INSERT INTO|UPDATE) study_day/.test(sql))
          for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
            plans.push(String(r["detail"]));
        return driver.exec(sql, params);
      },
    });
    await watched.rebuild();
    expect(plans.some((p) => p.startsWith("SCAN"))).toBe(true);
    expect(plans.filter((p) => p.includes("study_day") && !p.includes("day=?"))).toEqual([]);
  });

  it("an event with an unusable time is left out, and the database still opens", async () => {
    const { repo, driver } = await device();
    const bad = [1e20, Number.NaN, "x" as never];
    const events = bad.flatMap((at) => [
      other(NOW - 5, answered({ key: "kat", kind: "say", correct: true, at })),
      other(NOW - 4, exam(at, 5)),
    ]);
    events.push(other(NOW - 3, exam(D1, Number.NaN)), other(NOW - 2, exam(D1, -4)));
    await repo.importEvents(events);
    await repo.append(answered({ key: "kat", kind: "say", correct: true, at: D1 }));
    await repo.rebuild();
    expect(await repo.studyDays("nl", 0)).toEqual([{ day: D1, answers: 1, reviews: 0, pages: 0 }]);
    expect(await driver.exec("SELECT right_days FROM word_rung")).toEqual([{ right_days: 1 }]);
    expect(await repo.eventCount()).toBe(events.length + 1);
  });

  it("an event that names no language is left out, also when the log has one already", async () => {
    const { repo, driver } = await device();
    const nameless = [undefined, null, {}, 5].map((lang) => ({ ...exam(D1, 5), lang }) as AppEvent);
    const good = answered({ key: "kat", kind: "say", correct: true, at: D1 });
    const result = await repo.importEvents(
      [...nameless, good].map((e, i) => other(NOW - 9 + i, e)),
    );
    expect(result).toMatchObject({ added: 5, invalid: 0, failed: [] });
    const days = [{ day: D1, answers: 1, reviews: 0, pages: 0 }];
    expect(await repo.studyDays("nl", 0)).toEqual(days);
    const live = await dump(driver);
    await driver.exec("DELETE FROM meta WHERE key = 'projection_version'");
    const again = await createRepository(driver, { now: () => NOW });
    expect(await again.studyDays("nl", 0)).toEqual(days);
    expect(await dump(driver)).toEqual(live);
    expect(await driver.exec("SELECT DISTINCT lang FROM last_active")).toEqual([{ lang: "nl" }]);
  });

  it("an event that fails leaves nothing behind in them", async () => {
    const { repo, driver } = await device();
    const broken = answered({ key: "kat", kind: "say", correct: true, at: D1 });
    // Its evidence cannot be written: after the answer itself was.
    const events = [
      other(NOW - 9, { ...broken, used: [{}] } as never),
      other(NOW - 8, answered({ key: "hond", kind: "say", correct: true, at: D1 })),
    ];
    const result = await repo.importEvents(events);
    expect(result.failed).toHaveLength(1);
    const live = await dump(driver);
    expect(await repo.studyDays("nl", 0)).toEqual([{ day: D1, answers: 1, reviews: 0, pages: 0 }]);
    await repo.rebuild();
    expect(await dump(driver)).toEqual(live);
  });

  it("a trip with the app left open: the days are right again after the next start", async () => {
    const zone = process.env["TZ"];
    const travel = (to: string) => void (process.env["TZ"] = to);
    const timeZone = () => process.env["TZ"]!;
    try {
      travel("Europe/Amsterdam");
      const driver = await createNodeDriver();
      const keep: SqlDriver = { ...driver, close: async () => undefined };
      const start = async () => {
        let rebuilds = 0;
        const probe = { replayed: () => void rebuilds++ };
        const repo = await createRepository(keep, { now: () => NOW, timeZone, probe });
        return { repo, rebuilds };
      };
      const answer = (at: number) => answered({ key: "kat", kind: "say", correct: true, at });
      const noon = new Date(2026, 10, 9, 12).getTime();
      for (const write of [
        (repo: VuurtorenRepository) => repo.append(answer(noon)),
        (repo: VuurtorenRepository) => repo.appendAll([answer(noon + 1)]),
        (repo: VuurtorenRepository) => repo.importEvents([other(NOW + 5, answer(noon + 2))]),
        // Older than the log's end: the whole log is replayed there.
        (repo: VuurtorenRepository) => repo.importEvents([other(noon, answer(noon + 3))]),
        (repo: VuurtorenRepository) => repo.rebuild(),
      ]) {
        const { repo } = await start();
        travel("America/New_York");
        await write(repo);
        travel("Europe/Amsterdam");
        const home = await start();
        expect(home.rebuilds).toBe(1);
        const days = (await home.repo.studyDays("nl", 0)).map((d) => d.day);
        expect(days).toEqual([studyDayStart(noon)]);
        const rungs = await driver.exec("SELECT DISTINCT last_day FROM word_rung");
        expect(rungs).toEqual([{ last_day: studyDayStart(noon) }]);
        // At home the days stay, whatever is written.
        await home.repo.append(answer(noon + 4));
        expect((await start()).rebuilds).toBe(0);
      }
      await driver.close();
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });

  it("days counted in another time zone are counted again at the start", async () => {
    const zone = process.env["TZ"];
    try {
      process.env["TZ"] = "Europe/Amsterdam";
      const driver = await createNodeDriver();
      const keep: SqlDriver = { ...driver, close: async () => undefined };
      const start = (timeZone?: string) => {
        let rebuilds = 0;
        return createRepository(keep, {
          now: () => NOW,
          ...(timeZone ? { timeZone: () => timeZone } : {}),
          probe: { replayed: () => void rebuilds++ },
        }).then((repo) => ({ repo, rebuilds: () => rebuilds }));
      };
      const { repo } = await start("Europe/Amsterdam");
      const noon = new Date(2026, 10, 9, 12).getTime();
      await repo.append(answered({ key: "kat", kind: "say", correct: true, at: noon }));
      expect((await repo.studyDays("nl", 0))[0]!.day).toBe(studyDayStart(noon));
      expect((await start("Europe/Amsterdam")).rebuilds()).toBe(0);
      process.env["TZ"] = "America/New_York";
      // A tool that names no zone leaves the days alone.
      expect((await start()).rebuilds()).toBe(0);
      const there = await start("America/New_York");
      expect(there.rebuilds()).toBe(1);
      expect((await there.repo.studyDays("nl", 0))[0]!.day).toBe(studyDayStart(noon));
      expect((await start("America/New_York")).rebuilds()).toBe(0);
      await driver.close();
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });
});

/** Numbers from 0 to 1, the same for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("random histories of two devices", () => {
  const KEYS = ["kat", "hond", "fiets"];
  const KINDS = ["meaning-choice", "gender", "scramble", "separable", "dictation", "use", "meet"];
  const TOPICS = ["negation", "de-het"];

  /** What the tables must say, worked out from the answers and the log without them. */
  async function expected(repo: VuurtorenRepository, driver: SqlDriver) {
    const answers = await repo.practiceAnswers("nl");
    const elo = answers.filter((a) => a.kind in STEP_OF) as unknown as EloAnswer[];
    const rungs = new Map(
      KEYS.flatMap((k) => {
        const r = passedRung(elo, k);
        return r ? [[k, r] as const] : [];
      }),
    );
    const byTopic = new Map<string, { correct: boolean; at: number }[]>();
    for (const a of await repo.topicAnswers("nl"))
      byTopic.set(a.topic, [...(byTopic.get(a.topic) ?? []), a]);
    const scores = Object.fromEntries([...byTopic].map(([t, l]) => [t, topicScore(l, NOW)]));

    const reviews = await driver.exec(
      "SELECT at FROM native_reviews WHERE source = 'vuurtoren' AND rating > 0",
    );
    const rows = await driver.exec("SELECT type, payload, created_at FROM events");
    const days = new Map<number, { answers: number; reviews: number; pages: number }>();
    const count = (at: number, o: { answers?: number; reviews?: number; pages?: number } = {}) => {
      const d = studyDayStart(at);
      const was = days.get(d) ?? { answers: 0, reviews: 0, pages: 0 };
      days.set(d, {
        answers: was.answers + (o.answers ?? 0),
        reviews: was.reviews + (o.reviews ?? 0),
        pages: was.pages + (o.pages ?? 0),
      });
    };
    for (const r of rows) {
      const e = JSON.parse(String(r["payload"])) as AppEvent;
      if (e.type === "ExerciseAnswered") count(e.at, { answers: UNGRADED.has(e.kind) ? 0 : 1 });
      if (e.type === "ExamAttempt") count(e.at, { answers: e.total });
      if (e.type === "BookExerciseAnswered") count(e.at, { answers: 1 });
      if (e.type === "ReadingProgress" && !e.unseen) count(Number(r["created_at"]), { pages: 1 });
      if (e.type === "MessageAdded") count(Number(r["created_at"]));
      if (e.type === "CardReviewed") count(e.at);
    }
    for (const r of reviews) count(Number(r["at"]), { reviews: 1 });
    // As the plan says it: the first answer of a study day on the word's card.
    const cards = await driver.exec(
      "SELECT card_id, at, rating, source FROM native_reviews WHERE rating > 0 ORDER BY at, id",
    );
    const helped = new Set(
      answers.filter((a) => a.result === 0.5).map((a) => `${studyDayStart(a.at)} ${a.key}`),
    );
    const remembered = new Map<string, Remembered>();
    for (const id of [1, 2, 3]) {
      const list = cards
        .filter((r) => Number(r["card_id"]) === id)
        .map((r) => ({
          at: Number(r["at"]),
          rating: Number(r["rating"]),
          source: String(r["source"]),
        }));
      if (list.length === 0) continue;
      const day = (i: number) => (list[i] ? studyDayStart(list[i].at) : null);
      // Hard is a right answer only on the flashcard itself. In a lesson, neither is one with a hint.
      const right = list.filter(
        (r, i) =>
          day(i) !== day(i - 1) &&
          r.rating > (r.source === "vuurtoren" ? 1 : 2) &&
          !(r.source === "practice" && helped.has(`${day(i)} card${id}`)),
      );
      remembered.set(`card${id}`, {
        rightDays: right.length,
        reachedAt: right[1]?.at ?? null,
        firstAt: list[0]!.at,
        lastAt: list.at(-1)!.at,
        again: list.findLast((r) => r.rating === 1)?.at ?? null,
      });
      if (right.length > 1) rungs.set(`card${id}`, 1);
    }
    return {
      rungs,
      remembered,
      scores,
      days: [...days].sort(([a], [b]) => a - b).map(([day, c]) => ({ day, ...c })),
    };
  }

  /** The days for the pace as they were worked out before the table: from the answers. */
  async function paceFromAnswers(repo: VuurtorenRepository) {
    const byDay = new Map<number, { ms: number; done: Set<string> }>();
    for (const [i, a] of (await repo.answersBetween("nl", 0, NOW * 2)).entries()) {
      const d = byDay.get(studyDayStart(a.at)) ?? { ms: 0, done: new Set() };
      byDay.set(studyDayStart(a.at), d);
      d.ms += Math.min(60_000, Math.max(0, a.ms));
      if (!a.fromTopic) d.done.add(`${a.key}\0${a.skill}`);
      else if (a.topic) for (const x of a.planRefs ?? [`answer ${i}`]) d.done.add(x);
    }
    return [...byDay]
      .sort(([a], [b]) => b - a)
      .map(([, d]) => ({ ms: d.ms, items: d.done.size }))
      .filter((d) => d.items > 0);
  }

  it.each(Array.from({ length: 25 }, (_, i) => i + 1))("seed %i", async (seed) => {
    const random = randomFrom(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const [a, b] = [await device("A", DAY0), await device("B", DAY0)];
    await a.at(DAY0, { type: "LanguageProfileSet", profile: defaultProfile("nl", [], "native") });
    await a.at(DAY0, added([1, 2, 3]));
    await a.at(DAY0, text("t1"));
    await a.at(DAY0, course);
    await a.at(DAY0, talk);
    const all = async (d: typeof a) =>
      (
        await Promise.all(
          (await d.repo.eventDevices()).map((id) => d.repo.exportEvents(undefined, 9999, id)),
        )
      ).flat();
    /** `to` gets what `from` holds, in one or several parts, sometimes with a replay put off. */
    const send = async (from: typeof a, to: typeof a) => {
      const events = (await all(from)).filter((e) => e.deviceId !== to.repo.deviceId);
      if (random() < 0.3) events.reverse();
      const half = Math.floor(random() * events.length);
      const deferReplay = random() < 0.3;
      for (const part of [events.slice(0, half), events.slice(half)])
        expect(await to.repo.importEvents(part, { deferReplay })).toMatchObject({
          invalid: 0,
          failed: [],
        });
      if (deferReplay) await to.repo.importEvents([]);
    };
    await send(a, b);

    let t = DAY0;
    const givenReviews: { cardId: number; id: string }[] = [];
    for (let i = 0; i < 70; i++) {
      t += Math.floor(random() * 9 * HOUR);
      // The clock of the second device is up to half an hour behind.
      a.clock.t = t;
      b.clock.t = t - Math.floor(random() * HOUR * 0.5);
      const d = pick([a, b]);
      // A clock that is wrong by up to two days, for some answers.
      const at = random() < 0.1 ? t - Math.floor(random() * 2 * DAY) : t;
      const topic = random() < 0.4;
      const kind = pick(KINDS) as Answered["kind"];
      await pick([
        () =>
          d.at(
            t,
            answered({
              key: pick(KEYS),
              kind,
              correct: random() < 0.8,
              at,
              ms: Math.floor(random() * 80_000),
              skill: pick(["recall", "listening"] as const),
              ...(topic ? { topic: pick(TOPICS), fromTopic: true as const } : {}),
              ...(topic && random() < 0.5 ? { planRefs: [ref.grammar("negation", i % 4)] } : {}),
            }),
          ),
        () => d.at(t, answered({ key: pick(KEYS), kind: "meaning-choice", correct: true, at })),
        async () => {
          const cardId = pick([1, 2, 3]);
          const { id } = await d.at(t, {
            ...reviewed(cardId, t, pick([undefined, undefined, "practice", "cloze"] as const)),
            rating: pick([1, 2, 3]),
          } as AppEvent);
          givenReviews.push({ cardId, id });
        },
        // A lesson's answer with a hint, as 0.5.2 saved it.
        async () => {
          const cardId = pick([1, 2, 3]);
          const key = `card${cardId}`;
          await d.at(t, answered({ key, kind: "scramble", correct: true, grade: "hard", at: t }));
          await d.at(t, reviewed(cardId, t, "practice"));
        },
        async () => {
          const r = givenReviews.length ? pick(givenReviews) : null;
          if (r)
            await d.at(t, {
              type: "CardReviewUndone",
              lang: "nl",
              cardId: r.cardId,
              reviewId: r.id,
            });
        },
        () => d.at(t, page("t1", i, random() < 0.3 ? true : undefined)),
        () => d.at(t, exam(at, 5)),
        () => d.at(t, bookAnswer(at, i, random() < 0.5 ? "nl" : undefined)),
        () => d.at(t, said(i)),
        () => send(a, b),
        () => send(b, a),
      ])();
      // What was kept of the reads before is what a first read says.
      for (const { repo, driver } of [a, b]) {
        const { remembered } = studyQueries(driver, async () => true);
        expect([...(await repo.remembered("nl"))]).toEqual([...(await remembered("nl"))]);
      }
    }
    a.clock.t = b.clock.t = NOW;
    // Before the devices meet, each has tables like a fresh build of its own log.
    for (const d of [a, b]) {
      const live = await dump(d.driver);
      await d.repo.rebuild();
      expect(await dump(d.driver)).toEqual(live);
    }
    await send(a, b);
    await send(b, a);
    const [ofA, ofB] = [await dump(a.driver), await dump(b.driver)];
    expect(ofB).toEqual(ofA);
    await a.repo.rebuild();
    expect(await dump(a.driver)).toEqual(ofA);

    const want = await expected(a.repo, a.driver);
    expect(await a.repo.passedRungs("nl")).toEqual(want.rungs);
    expect(await a.repo.remembered("nl")).toEqual(want.remembered);
    expect(await b.repo.remembered("nl")).toEqual(want.remembered);
    expect(await a.repo.topicScores("nl", NOW)).toEqual(want.scores);
    expect(await a.repo.studyDays("nl", 0)).toEqual(want.days);
    expect(await a.repo.paceDays("nl", NOW * 2, 999)).toEqual(await paceFromAnswers(a.repo));
  });
});

describe("studyDays", () => {
  const zone = process.env["TZ"];
  afterEach(() => {
    if (zone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = zone;
  });

  it.each(["Europe/Amsterdam", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"])(
    "finds the study day of each hour of a year in %s, with its clock changes",
    (tz) => {
      process.env["TZ"] = tz;
      const from = Date.UTC(2026, 0, 1);
      const hours = Array.from({ length: 366 * 24 * 2 }, (_, i) => from + i * 30 * 60_000);
      const dayOf = studyDays();
      expect(hours.map(dayOf)).toEqual(hours.map(studyDayStart));
      expect(hours.map((at) => studyDays()(at - 1))).toEqual(
        hours.map((at) => studyDayStart(at - 1)),
      );
      // The zone was in use: a day of 23 and one of 25 hours, but for India.
      const days = [...new Set(hours.map(dayOf))];
      const lengths = new Set(days.slice(1).map((d, i) => (d - days[i]!) / HOUR));
      expect([...lengths].sort()).toEqual(tz === "Asia/Kolkata" ? [24] : [23, 24, 25]);
    },
  );

  it("a time that no clock can show has no day", () => {
    expect(studyDays()(9e15)).toBeNaN();
  });
});
