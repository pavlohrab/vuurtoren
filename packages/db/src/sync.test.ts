/**
 * The log between devices: export, import in clock order, merged reviews, events from a newer
 * app, compaction.
 */
import {
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNotetype,
  answerCard,
} from "@app/core";
import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import type { AppEvent, SyncEvent } from "./types.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1, 12);

async function device(id: string, start: number) {
  let t = start;
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: id, now: () => t++ });
  return { repo, driver, at: (ms: number) => (t = ms) };
}

/** Everything one device wrote that the other has not seen. */
async function send(from: VuurtorenRepository, to: VuurtorenRepository) {
  return to.importEvents(await from.exportEvents());
}

const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss"],
  templates: [{ name: "R", front: "{{Word}}", back: "{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss" },
};
const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const learned = answerCard(answerCard(undefined, 3, T0 - 20 * DAY, ctx), 3, T0 - 10 * DAY, ctx);
const cardAdded: AppEvent = {
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notetypes: [WORD],
  decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
  notes: [{ id: 1, notetypeId: WORD.id, fields: ["huis", "house"], tags: [], key: "huis" }],
  cards: [{ id: 11, noteId: 1, ord: 0, deck: "Dutch", position: 0, schedule: learned }],
};

const TRAIN: AppEvent = {
  type: "TextImported",
  textId: "t1",
  title: "Trein",
  lang: "nl",
  source: { kind: "paste" },
  content: "De trein is laat.",
};
const HIGHLIGHT: AppEvent = {
  type: "AnnotationAdded",
  annId: "a1",
  textId: "t1",
  kind: "highlight",
  start: 3,
  end: 8,
  segment: 0,
  quote: "trein",
  color: "yellow",
};

describe("sync between devices", () => {
  it("exports this device's events and imports them once, at the end of the log", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 1000);
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const out = await a.repo.exportEvents();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ deviceId: "A", v: 1, event: { type: "WordStateSet" } });
    const done = { invalid: 0, rebuilt: false, failed: [] };
    expect(await b.repo.importEvents(out)).toEqual({ added: 1, ...done });
    expect(await b.repo.importEvents(out)).toEqual({ added: 0, ...done });
    expect((await b.repo.word("nl", "fiets"))?.state).toBe("known");
    // B only exports its own events; A's are not sent back.
    expect(await b.repo.exportEvents()).toEqual([]);
    // A cursor: only what comes after.
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    expect(await a.repo.exportEvents(out[0]!.id)).toHaveLength(1);
  });

  it("replays in clock order when older events arrive: the latest change wins on both", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 5000);
    // A marks the word earlier, B later; B's import of A's older event replays the log.
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await b.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "learning" });
    expect((await send(a.repo, b.repo)).rebuilt).toBe(true);
    expect((await send(b.repo, a.repo)).rebuilt).toBe(false);
    expect((await a.repo.word("nl", "fiets"))?.state).toBe("learning");
    expect((await b.repo.word("nl", "fiets"))?.state).toBe("learning");
    // Their clocks moved past what they received.
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "unknown" });
    expect((await send(a.repo, b.repo)).rebuilt).toBe(false);
    expect((await b.repo.word("nl", "fiets"))?.state).not.toBe("learning");
  });

  it("merges answers to the same card given on two devices", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 1);
    await a.repo.append(cardAdded);
    await send(a.repo, b.repo);
    // Both answer the card as it was: A says Good first, B says Again later.
    const good = answerCard(learned, 3, T0 + DAY, ctx);
    a.at(T0 + DAY);
    await a.repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 11,
      rating: 3,
      at: T0 + DAY,
      durationMs: 1000,
      schedule: good,
      previous: learned,
    });
    b.at(T0 + DAY + 3_600_000);
    await b.repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: 11,
      rating: 1,
      at: T0 + DAY + 3_600_000,
      durationMs: 1000,
      schedule: answerCard(learned, 1, T0 + DAY + 3_600_000, ctx),
      previous: learned,
    });
    await send(a.repo, b.repo);
    await send(b.repo, a.repo);
    const expected = answerCard(good, 1, T0 + DAY + 3_600_000, ctx);
    for (const r of [a.repo, b.repo]) {
      expect((await r.nativeCard("nl", 11))?.card.schedule).toEqual(expected);
      expect((await r.nativeReviews("nl")).map((x) => x.rating)).toEqual([3, 1]);
    }
  });

  it("keeps events of a newer app unapplied, and sends them on", async () => {
    const a = await device("A", T0);
    const future = {
      id: "01JZZZZZZZZZZZZZZZZZZZZZZZ",
      deviceId: "Z",
      hlc: `${String(T0 + 10).padStart(15, "0")}-00000-Z`,
      createdAt: T0 + 10,
      v: 1,
      event: { type: "FromTheFuture", lang: "nl" },
    } as unknown as SyncEvent;
    const newer = {
      ...future,
      id: "01JZZZZZZZZZZZZZZZZZZZZZZY",
      v: 99,
      event: { type: "WordStateSet", lang: "nl", key: "x", state: "known" },
    } as unknown as SyncEvent;
    const highlight = {
      ...future,
      id: "01JZZZZZZZZZZZZZZZZZZZZZZX",
      v: 99,
      event: {
        type: "AnnotationAdded",
        annId: "a1",
        textId: "t1",
        kind: "highlight",
        start: 0,
        end: 3,
        segment: 0,
        quote: "Een",
        color: "yellow",
      },
    } as unknown as SyncEvent;
    await a.repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Een",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een tekst.",
    });
    expect(
      await a.repo.importEvents([future, newer, highlight, { bad: 1 } as unknown as SyncEvent]),
    ).toMatchObject({
      added: 3,
      invalid: 1,
    });
    // Not applied: the word stays unmarked, no highlight; the events stay in the log.
    expect(await a.repo.word("nl", "x")).toBeNull();
    expect(await a.repo.annotations("t1")).toEqual([]);
    expect(await a.repo.eventCount()).toBe(4);
  });

  it("an older app keeps a topic answer unapplied and sends it on", async () => {
    const a = await device("A", T0);
    const answer = {
      id: "01JZZZZZZZZZZZZZZZZZZZZZZW",
      deviceId: "Z",
      hlc: `${String(T0 + 10).padStart(15, "0")}-00000-Z`,
      createdAt: T0 + 10,
      v: 3,
      event: {
        type: "ExerciseAnswered",
        lang: "nl",
        key: "fiets",
        skill: "form",
        kind: "topic-cloze",
        grade: "good",
        correct: true,
        ms: 900,
        at: T0 + 10,
        topic: "word-order",
        fromTopic: true,
      },
    } as unknown as SyncEvent;
    expect(await a.repo.importEvents([answer])).toMatchObject({ added: 1, invalid: 0 });
    expect(await a.repo.eventCount()).toBe(1);
    expect(await a.repo.practiceAnswers("nl")).toEqual([]);
    expect(await a.repo.word("nl", "fiets")).toBeNull();
    expect(await a.driver.exec("SELECT value FROM meta WHERE key = 'unapplied_events'")).toEqual([
      { value: "true" },
    ]);
    // Relayed as it came: the same version and payload.
    expect(await a.repo.exportEvents("", 100, "Z")).toEqual([answer]);
  });

  it("says it holds events of a newer app, until a version that knows them opens the data", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 1000);
    expect(await a.repo.hasNewerEvents()).toBe(false);
    await b.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await send(b.repo, a.repo);
    expect(await a.repo.hasNewerEvents()).toBe(false);
    const from = (id: string, v: number, event: object) =>
      ({
        id,
        deviceId: "Z",
        hlc: `${String(T0 + 10).padStart(15, "0")}-00000-Z`,
        createdAt: T0 + 10,
        v,
        event,
      }) as unknown as SyncEvent;
    await a.repo.importEvents([
      from("01JZZZZZZZZZZZZZZZZZZZZZZZ", 1, { type: "FromTheFuture", lang: "nl" }),
    ]);
    expect(await a.repo.hasNewerEvents()).toBe(true);

    const c = await device("C", T0);
    await c.repo.importEvents([
      from("01JZZZZZZZZZZZZZZZZZZZZZZY", 99, {
        type: "WordStateSet",
        lang: "nl",
        key: "huis",
        state: "known",
      }),
    ]);
    expect(await c.repo.hasNewerEvents()).toBe(true);
    // Opened again by the same version: still there.
    const same = await createRepository(c.driver, { deviceId: "C" });
    expect(await same.hasNewerEvents()).toBe(true);
    // A version that knows the event: here the stored version is one this code knows.
    await c.driver.exec("DROP TRIGGER IF EXISTS events_no_update");
    await c.driver.exec("UPDATE events SET v = 1 WHERE v = 99");
    const newer = await createRepository(c.driver, { deviceId: "C" });
    expect(await newer.hasNewerEvents()).toBe(false);
    expect((await newer.word("nl", "huis"))?.state).toBe("known");
  });

  it("compacts older Anki snapshots and the contents of deleted texts, projections unchanged", async () => {
    const a = await device("A", T0);
    const snap = (state: "known" | "learning"): AppEvent => ({
      type: "AnkiSnapshotImported",
      lang: "nl",
      entries: [{ key: "huis", state, pKnown: 0.9, noteIds: [1], decks: ["Dutch"] }],
      sources: ["Dutch"],
    });
    await a.repo.append(snap("learning"));
    await a.repo.append(snap("known"));
    await a.repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Weg",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een lange tekst.",
    });
    await a.repo.append({ type: "TextDeleted", textId: "t1" });
    const before = await a.repo.word("nl", "huis");
    expect(await a.repo.compact()).toEqual({ removed: 1, emptied: 1 });
    expect(await a.repo.compact()).toEqual({ removed: 0, emptied: 0 });
    await a.repo.rebuild();
    expect(await a.repo.word("nl", "huis")).toEqual(before);
    expect(await a.repo.listTexts()).toEqual([]);
    const sent = await a.repo.exportEvents();
    expect(sent.map((e) => e.event.type)).toEqual([
      "AnkiSnapshotImported",
      "TextImported",
      "TextDeleted",
    ]);
    expect((sent[1]!.event as { content: string }).content).toBe("");
  });

  it("a highlight removed and compacted on A is gone on B too", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 1000);
    await a.repo.append(TRAIN);
    await a.repo.append(HIGHLIGHT);
    await send(a.repo, b.repo);
    expect(await b.repo.annotations("t1")).toHaveLength(1);
    await a.repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "te laat" });
    await a.repo.append({ type: "AnnotationRemoved", annId: "a1" });
    expect((await a.repo.compact()).removed).toBe(2);
    await send(a.repo, b.repo);
    expect(await b.repo.annotations("t1")).toEqual([]);
    expect(await a.repo.annotations("t1")).toEqual([]);
  });

  it("a text that stays deleted loses an analysis and a highlight dated after its delete", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 10);
    await a.repo.append(TRAIN);
    await send(a.repo, b.repo);
    a.at(T0 + 100);
    await a.repo.append({ type: "TextDeleted", textId: "t1" });
    // B (an older app) analyzed and highlighted the text before it saw the delete.
    b.at(T0 + 200);
    await b.repo.append({ type: "TextAnalyzed", textId: "t1", contentHash: "h", tokens: [] });
    await b.repo.append(HIGHLIGHT);
    await b.repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "te laat" });
    await send(b.repo, a.repo);
    expect(await a.repo.compact()).toEqual({ removed: 3, emptied: 1 });
    expect((await a.repo.exportEvents()).map((e) => e.event.type)).toEqual([
      "TextImported",
      "TextDeleted",
    ]);
    expect(await a.repo.compact()).toEqual({ removed: 0, emptied: 0 });
  });

  it("two devices set one note offline: the newest clock wins on both, also after compaction", async () => {
    for (const [ta, tb] of [
      [T0 + 100, T0 + 200],
      [T0 + 300, T0 + 200],
    ] as const) {
      const a = await device("A", T0);
      const b = await device("B", T0 + 10);
      await a.repo.append(TRAIN);
      await a.repo.append(HIGHLIGHT);
      await send(a.repo, b.repo);
      a.at(ta);
      b.at(tb);
      await a.repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "A" });
      await b.repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "B" });
      await b.repo.append({ type: "AnnotationColorSet", annId: "a1", color: "blue" });
      await send(b.repo, a.repo);
      await send(a.repo, b.repo);
      const want = ta > tb ? "A" : "B";
      for (const r of [a.repo, b.repo]) {
        expect(await r.annotations("t1")).toMatchObject([{ note: want, color: "blue" }]);
        await r.compact();
        await r.rebuild();
        expect(await r.annotations("t1")).toMatchObject([{ note: want, color: "blue" }]);
      }
    }
  });

  it("Undo after the removal was synced and compacted brings the highlight back everywhere", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 10);
    await a.repo.append(TRAIN);
    await a.repo.append({ ...HIGHLIGHT, note: "n" });
    await send(a.repo, b.repo);
    await a.repo.append({ type: "AnnotationRemoved", annId: "a1" });
    await send(a.repo, b.repo);
    expect(await b.repo.annotations("t1")).toEqual([]);
    await b.repo.compact();
    await a.repo.compact();
    await a.repo.append({ ...HIGHLIGHT, note: "n" });
    await send(a.repo, b.repo);
    for (const r of [a.repo, b.repo])
      expect(await r.annotations("t1")).toMatchObject([{ annId: "a1", note: "n" }]);
    // A new device gets what is left after compaction.
    const c = await device("C", T0 + 20);
    await send(a.repo, c.repo);
    expect(await c.repo.annotations("t1")).toMatchObject([{ annId: "a1", note: "n" }]);
  });

  it("refuses events with ids or clocks this app would not make", async () => {
    const a = await device("A", T0);
    const hlcOf = (ms: number, dev: string) => `${String(ms).padStart(15, "0")}-00000-${dev}`;
    const ok: SyncEvent = {
      id: "01JZZZZZZZZZZZZZZZZZZZZZZZ",
      deviceId: "B",
      hlc: hlcOf(T0, "B"),
      createdAt: T0,
      v: 1,
      event: { type: "WordStateSet", lang: "nl", key: "x", state: "known" },
    };
    const day = 86_400_000;
    const bad: SyncEvent[] = [
      // Ids past any time a ULID can hold, or far ahead of this device's clock.
      { ...ok, id: "8ZZZZZZZZZZZZZZZZZZZZZZZZZ" },
      { ...ok, id: "7ZZZZZZZZZZZZZZZZZZZZZZZZZ" },
      // Clocks: not padded, of another device, far ahead.
      { ...ok, hlc: `${T0}-0-B` },
      { ...ok, hlc: hlcOf(T0, "C") },
      { ...ok, hlc: hlcOf(T0 + 2 * day, "B") },
      // Claiming to be this device.
      { ...ok, deviceId: "A", hlc: hlcOf(T0, "A") },
    ];
    expect(await a.repo.importEvents(bad)).toMatchObject({ added: 0, invalid: bad.length });
    expect(await a.repo.importEvents([ok])).toMatchObject({ added: 1, invalid: 0 });
    // This device's clock did not move a day ahead: its next change sorts after B's.
    const next = await a.repo.append({ type: "SettingChanged", key: "k", value: 1 });
    expect(next.hlc < hlcOf(T0 + 3_600_000, "A")).toBe(true);
  });

  it("makes new ids after its own, whatever another device's look like", async () => {
    const driver = await createNodeDriver();
    const a = await createRepository(driver, { deviceId: "A", now: () => T0 });
    await a.append({ type: "SettingChanged", key: "k", value: 1 });
    // An id at the very end of the ULID range, stored before such ids were refused.
    await driver.exec(
      "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)",
      [
        "7ZZZZZZZZZZZZZZZZZZZZZZZZZ",
        "B",
        `${String(T0).padStart(15, "0")}-00000-B`,
        "SettingChanged",
        JSON.stringify({ type: "SettingChanged", key: "k", value: 2 }),
        T0,
        1,
      ],
    );
    const again = await createRepository(driver, { deviceId: "A", now: () => T0 + 1 });
    const e = await again.append({ type: "SettingChanged", key: "k", value: 3 });
    expect(e.id.startsWith("0")).toBe(true);
    expect(await again.exportEvents()).toHaveLength(2);
  });

  it("replays once for many out-of-order imports, also after a restart", async () => {
    const driver = await createNodeDriver();
    let t = T0 + 10_000;
    const b = await createRepository(driver, { deviceId: "B", now: () => t++ });
    const a = await device("A", T0);
    const c = await device("C", T0 + 1);
    await b.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "learning" });
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await c.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    // Both older than B's log end: noted, not replayed.
    for (const from of [a.repo, c.repo]) {
      expect(await b.importEvents(await from.exportEvents(), { deferReplay: true })).toMatchObject({
        added: 1,
        rebuilt: false,
      });
    }
    expect(await b.word("nl", "huis")).toBeNull();
    // The one replay: an empty import is enough.
    expect(await b.importEvents([])).toMatchObject({ added: 0, rebuilt: true });
    expect((await b.word("nl", "huis"))?.state).toBe("known");
    expect((await b.word("nl", "fiets"))?.state).toBe("learning");
    expect((await b.importEvents([])).rebuilt).toBe(false);

    // Stopped before the replay: opening the repository does it.
    const d = await device("D", T0 + 2);
    await d.repo.append({ type: "WordStateSet", lang: "nl", key: "boom", state: "known" });
    await b.importEvents(await d.repo.exportEvents(), { deferReplay: true });
    const reopened = await createRepository(driver, { deviceId: "B", now: () => t++ });
    expect((await reopened.word("nl", "boom"))?.state).toBe("known");
  });

  it("keeps an event a projection cannot apply, and applies the others", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 1000);
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const out = await a.repo.exportEvents();
    // A text without a source (from a broken app): the texts projection throws on it.
    out[0]!.event = {
      type: "TextImported",
      textId: "t1",
      title: "Kapot",
      lang: "nl",
      source: null,
      content: "x",
    } as unknown as AppEvent;
    const r = await b.repo.importEvents(out);
    expect(r).toMatchObject({ added: 2, rebuilt: false });
    expect(r.failed.map((f) => f.id)).toEqual([out[0]!.id]);
    expect((await b.repo.word("nl", "fiets"))?.state).toBe("known");
    expect(await b.repo.eventCount()).toBe(2);
    // A replay does not stop at it either.
    await b.repo.rebuild();
    expect((await b.repo.word("nl", "fiets"))?.state).toBe("known");
    expect(await b.repo.listTexts()).toEqual([]);
  });

  it("keeps per-device bookkeeping out of the log", async () => {
    const a = await device("A", T0);
    expect(await a.repo.syncState()).toBeNull();
    await a.repo.setSyncState({ out: "x" });
    expect(await a.repo.syncState()).toEqual({ out: "x" });
    expect(await a.repo.eventCount()).toBe(0);
  });
});
