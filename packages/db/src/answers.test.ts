import { DEFAULT_DECK_OPTIONS, DEFAULT_FSRS_PARAMS, answerCard } from "@app/core";
import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { PROJECTION_VERSION, createRepository } from "./repository.js";
import { MIGRATIONS, SCHEMA_VERSION, migrate } from "./schema.js";
import type { AppEvent } from "./types.js";

const T = 1_700_000_000_000;

describe("practice lessons data (algorithms.md 5.7)", () => {
  it("keeps every practice answer in order, a hinted right one as half", async () => {
    const clock = { t: T };
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: "d",
      now: () => clock.t,
    });
    const answer = (key: string, kind: string, grade: "again" | "hard" | "good", at: number) =>
      repo.append({
        type: "ExerciseAnswered",
        lang: "nl",
        key,
        skill: "form",
        kind: kind as never,
        grade,
        correct: grade !== "again",
        ms: 900,
        at,
        state: { key, skill: "form" } as never,
      });
    await answer("huis", "scramble", "good", T + 2);
    await answer("fiets", "gender", "again", T + 1);
    await answer("huis", "cloze-typed", "hard", T + 3);
    expect(await repo.practiceAnswers("nl")).toEqual([
      { key: "fiets", kind: "gender", result: 0, at: T + 1, topic: "de-het" },
      { key: "huis", kind: "scramble", result: 1, at: T + 2, topic: "word-order-v2" },
      { key: "huis", kind: "cloze-typed", result: 0.5, at: T + 3 },
    ]);
  });

  it("reads the answers of one word as the full read has them", async () => {
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: "d",
      now: () => T,
    });
    const keys = ["huis", "Huis", "fiets", "Nederland", "op de hoogte"];
    await repo.appendAll(
      keys.flatMap((key, i) =>
        (["cloze-typed", "scramble"] as const).map((kind, n) => ({
          type: "ExerciseAnswered" as const,
          lang: n === 1 && i === 0 ? "de" : "nl",
          key,
          skill: "form" as const,
          kind,
          grade: "good" as const,
          correct: true,
          ms: 900,
          at: T + 10 * n + i,
          state: { key, skill: "form" } as never,
        })),
      ),
    );
    const all = await repo.practiceAnswers("nl");
    for (const key of [...keys, "nederland", "boom"])
      expect(await repo.practiceAnswers("nl", key)).toEqual(all.filter((a) => a.key === key));
    expect(await repo.practiceAnswers("nl", "Huis")).toHaveLength(2);
    expect(await repo.practiceAnswers("nl", "huis")).toHaveLength(1);
  });

  it("remembers when a word was last tapped", async () => {
    const clock = { t: T };
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: "d",
      now: () => clock.t,
    });
    await repo.append({ type: "WordLookedUp", lang: "nl", key: "gracht", textId: "t1" });
    clock.t = T + 5000;
    await repo.append({ type: "WordLookedUp", lang: "nl", key: "gracht", textId: "t1" });
    const w = await repo.word("nl", "gracht");
    expect(w).toMatchObject({ lookups: 2, lastLookupAt: T + 5000 });
  });

  it("keeps the newest Anki review of a word from the sync", async () => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "d", now: () => T });
    await repo.append({
      type: "AnkiSnapshotImported",
      lang: "nl",
      sources: ["D"],
      entries: [
        {
          key: "brug",
          state: "learning",
          pKnown: 0.5,
          noteIds: [1],
          decks: ["D"],
          lastReviewMs: T - 60_000,
        },
        { key: "trap", state: "learning", pKnown: 0.5, noteIds: [2], decks: ["D"] },
      ],
    });
    expect((await repo.word("nl", "brug"))?.ankiLastReview).toBe(T - 60_000);
    expect((await repo.word("nl", "trap"))?.ankiLastReview).toBeUndefined();
  });

  it("a review answered in a lesson is not a review in the activity", async () => {
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: "d",
      now: () => T,
    });
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [],
      notes: [{ id: 1, notetypeId: "w", fields: ["kat"], tags: [], key: "kat" }],
      cards: [101, 102].map((id) => ({ id, noteId: 1, ord: id - 101, deck: "D", position: id })),
    });
    const reviewed = (cardId: number, at: number, via?: "practice"): AppEvent => ({
      type: "CardReviewed",
      lang: "nl",
      cardId,
      rating: 3,
      at,
      durationMs: 1000,
      schedule: answerCard(undefined, 3, at, {
        options: DEFAULT_DECK_OPTIONS,
        params: DEFAULT_FSRS_PARAMS,
      }),
      ...(via ? { via } : {}),
    });
    await repo.append(reviewed(101, T + 1, "practice"));
    await repo.append(reviewed(102, T + 2));
    expect(await repo.nativeReviews("nl")).toHaveLength(2);
    expect((await repo.activity(T)).filter((a) => a.kind === "review")).toEqual([
      { kind: "review", at: T + 2 },
    ]);
  });

  describe("grammar topic answers (ExerciseAnswered v2)", () => {
    const word: AppEvent = {
      type: "ExerciseAnswered",
      lang: "nl",
      key: "huis",
      skill: "form",
      kind: "scramble",
      grade: "good",
      correct: true,
      ms: 900,
      at: T + 1,
      state: { key: "huis", skill: "form" } as never,
    };
    const topic: AppEvent = {
      type: "ExerciseAnswered",
      lang: "nl",
      key: "fiets",
      skill: "form",
      kind: "scramble",
      grade: "good",
      correct: true,
      ms: 900,
      at: T + 2,
      topic: "word-order",
      fromTopic: true,
    };

    it("a topic answer is written at v2 and a word answer at v1", async () => {
      const driver = await createNodeDriver();
      const repo = await createRepository(driver, { deviceId: "d", now: () => T });
      const [w, t] = await repo.appendAll([word, topic]);
      const v = async (id: string) =>
        Number((await driver.exec("SELECT v FROM events WHERE id = ?", [id]))[0]?.["v"]);
      expect(await v(w!.id)).toBe(1);
      expect(await v(t!.id)).toBe(2);
    });

    it("a topic answer adds a practice answer and nothing else", async () => {
      const driver = await createNodeDriver();
      const repo = await createRepository(driver, { deviceId: "d", now: () => T });
      await repo.append(topic);
      expect(await repo.practiceAnswers("nl")).toEqual([
        {
          key: "fiets",
          kind: "scramble",
          result: 1,
          at: T + 2,
          topic: "word-order",
          fromTopic: true,
        },
      ]);
      expect(await repo.practiceItems("nl")).toEqual([]);
      expect(await driver.exec("SELECT key FROM word_evidence")).toEqual([]);
      expect(await repo.word("nl", "fiets")).toBeNull();
    });

    it("an answer of an unknown kind at v1 is stored and skipped by the replay", async () => {
      // Late enough for the sample ULID's time.
      const repo = await createRepository(await createNodeDriver(), {
        deviceId: "d",
        now: () => Date.UTC(2027, 0, 1),
      });
      const result = await repo.importEvents([
        {
          id: "01JZZZZZZZZZZZZZZZZZZZZZZA",
          deviceId: "Z",
          hlc: `${String(T + 3).padStart(15, "0")}-00000-Z`,
          createdAt: T + 3,
          v: 1,
          event: { ...word, kind: "from-the-future" as never, at: T + 3 },
        },
      ]);
      expect(result).toMatchObject({ added: 1, failed: [] });
      expect(await repo.eventCount()).toBe(1);
      await repo.rebuild();
      expect(await repo.practiceAnswers("nl")).toEqual([
        { key: "huis", kind: "from-the-future", result: 1, at: T + 3 },
      ]);
    });

    it("a 0.4.7 database opens on this version and is rebuilt once", async () => {
      // 0.4.7: 22 migrations, projection 17, with a read text and a word answer in its log.
      const driver = await createNodeDriver();
      for (const step of MIGRATIONS.slice(0, 22)) for (const sql of step) await driver.exec(sql);
      await driver.exec(`PRAGMA user_version = 22`);
      const content = "Een zin. Nog een zin.";
      const log: AppEvent[] = [
        {
          type: "TextImported",
          textId: "t1",
          title: "Zinnen",
          lang: "nl",
          source: { kind: "paste" },
          content,
        },
        {
          type: "ReadingProgress",
          textId: "t1",
          segment: 0,
          clozeAccuracy: null,
          lookupsPer100: 0,
          rangesRecorded: true,
        },
        { type: "TextRangeSeen", textId: "t1", start: 0, end: content.length, at: T + 1 },
        word,
      ];
      let n = 0;
      for (const event of log) {
        n++;
        await driver.exec(
          "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,1)",
          [
            `01JZZZZZZZZZZZZZZZZZZZZZZ${"ABCD"[n - 1]}`,
            "Z",
            `${String(T + n).padStart(15, "0")}-00000-Z`,
            event.type,
            JSON.stringify(event),
            T + n,
          ],
        );
      }
      await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', '17')");

      const repo = await createRepository(driver, {
        deviceId: "d",
        now: () => Date.UTC(2027, 0, 1),
      });
      expect(await driver.exec("PRAGMA user_version")).toEqual([{ user_version: SCHEMA_VERSION }]);
      const pv = (await driver.exec("SELECT value FROM meta WHERE key = 'projection_version'"))[0];
      expect(Number(pv?.["value"])).toBe(PROJECTION_VERSION);
      expect(await repo.practiceAnswers("nl")).toEqual([
        { key: "huis", kind: "scramble", result: 1, at: T + 1, topic: "word-order-v2" },
      ]);
      expect(await repo.word("nl", "huis")).not.toBeNull();
      expect(await repo.readPages("t1")).toEqual([0]);
      const text = (await repo.listTexts()).find((t) => t.id === "t1");
      expect(text?.seenShare).toBe(1);
      expect(text?.finishedAt).toBe(T + 1);
      await repo.close();
    });

    it("old answers have from_topic 0", async () => {
      const driver = await createNodeDriver();
      // The schema before this release (0.4.7): every migration before the topic columns (the
      // 23rd).
      for (const step of MIGRATIONS.slice(0, 22)) for (const sql of step) await driver.exec(sql);
      await driver.exec(`PRAGMA user_version = 22`);
      await driver.exec(
        "INSERT INTO practice_answers (id, lang, key, kind, result, at) VALUES ('a', 'nl', 'huis', 'scramble', 1, ?)",
        [T],
      );
      await migrate(driver);
      expect(await driver.exec("SELECT topic, from_topic FROM practice_answers")).toEqual([
        { topic: null, from_topic: 0 },
      ]);
    });
  });
});
