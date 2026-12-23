/** A restored backup and the other devices: what it had not sent reaches them, once, in order. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CardRating,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNotetype,
  answerCard,
  defaultProfile,
  ref,
  studyDayStart,
} from "@app/core";
import { gzipSync } from "fflate";
import { prepareImported } from "./backup.js";
import type { SyncDb } from "./driver-core.js";
import { contentHash } from "./hash.js";
import { isHlc } from "./ids.js";
import { createNodeDriver, createNodeSyncDb } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { PROJECTION_TABLES } from "./schema.js";
import { openVault, syncOnce } from "./sync/engine.js";
import type { SyncStore } from "./sync/store.js";
import { type SyncKey, seal } from "./sync/crypto.js";
import { LIGHT_ARGON2, memoryStore } from "./testing.js";
import type { AppEvent, SqlDriver } from "./types.js";

let dir: string;
let files = 0;
let clock: number;
let store: ReturnType<typeof memoryStore>;
let key: SyncKey;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "vuurtoren-restore-sync-"));
  clock = Date.UTC(2026, 10, 1, 12);
  store = memoryStore();
  key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Device {
  repo: VuurtorenRepository;
  driver: SqlDriver;
}

async function open(file: string, deviceId?: string): Promise<Device> {
  const driver = await createNodeDriver(file);
  const repo = await createRepository(driver, {
    now: () => (clock += 7),
    ...(deviceId ? { deviceId } : {}),
  });
  return { repo, driver };
}

const device = (id: string) => open(join(dir, `${files++}.sqlite`), id);

async function backupOf(d: Device): Promise<string> {
  const file = join(dir, `backup-${files++}.sqlite`);
  await d.driver.exec(`VACUUM INTO '${file}'`);
  return file;
}

/** Restore a backup file as a device with the id `id`. */
async function restore(
  backup: string,
  id: string,
  prepare: (db: SyncDb, id: string) => string = prepareImported,
): Promise<Device> {
  const file = join(dir, `${files++}.sqlite`);
  const db = createNodeSyncDb(backup);
  db.exec(`VACUUM INTO '${file}'`);
  db.close();
  const copy = createNodeSyncDb(file);
  prepare(copy, id);
  copy.close();
  return open(file);
}

const sync = (d: Device, to: SyncStore = store) =>
  syncOnce(d.repo, to, key, { deviceName: d.repo.deviceId, now: () => clock });

const mark = (d: Device, word: string, state: "known" | "learning" = "known") =>
  d.repo.append({ type: "WordStateSet", lang: "nl", key: word, state });

const DAY = 86_400_000;
const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss", "Sentence"],
  templates: [{ name: "Recognition", front: "{{Word}}", back: "{{FrontSide}}<hr>{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss", sentence: "Sentence" },
};

const addWord = (d: Device, id: number, word: string) =>
  d.repo.append({
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "vuurtoren",
    notetypes: [WORD],
    decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
    notes: [{ id, notetypeId: WORD.id, fields: [word, `${word} (en)`, ""], tags: [], key: word }],
    cards: [{ id: id * 10, noteId: id, ord: 0, deck: "Dutch", position: id }],
  });

/** Answer a word's card as the review screen does, from the schedule this device has. */
async function answer(d: Device, id: number, rating: CardRating) {
  const at = (clock += DAY);
  const previous = (await d.repo.nativeCard("nl", id * 10))?.card.schedule;
  const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
  await d.repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId: id * 10,
    rating,
    at,
    durationMs: 900,
    schedule: answerCard(previous, rating, at, ctx),
    ...(previous ? { previous } : {}),
  });
}

/** The log in the order it is applied, without which device sent an event. */
async function log(d: Device) {
  return (
    await d.driver.exec("SELECT id, type, payload, created_at, v FROM events ORDER BY hlc, id")
  ).map((r) => ({ ...r }));
}

/** Every table made from the log. Clocks without their device: a restored event has a new one. */
async function made(d: Device) {
  const out: Record<string, unknown> = {};
  for (const t of PROJECTION_TABLES) {
    out[t] = (await d.driver.exec(`SELECT * FROM ${t}`))
      .map((r) => JSON.stringify(r).replace(/(\d{15}-\d{5})-\w+/g, "$1"))
      .sort();
  }
  return out;
}

async function same(a: Device, ...others: Device[]) {
  await a.repo.rebuild();
  for (const b of others) {
    expect(await log(b)).toEqual(await log(a));
    const synced = await made(b);
    expect(synced).toEqual(await made(a));
    await b.repo.rebuild();
    expect(await made(b)).toEqual(synced);
  }
}

describe("a restored backup and the other devices", () => {
  it("sends what it had not sent, at once", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await mark(a, "fiets");
    await sync(a);
    await sync(b);
    await mark(a, "huis");
    await mark(a, "boom", "learning");
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
    await mark(r, "gracht");

    expect(await sync(r)).toMatchObject({ sent: 3, problems: [] });
    expect(await sync(b)).toMatchObject({ received: 3, problems: [] });
    expect((await b.repo.word("nl", "boom"))?.state).toBe("learning");
    await same(r, b);
    expect(await sync(r)).toMatchObject({ sent: 0, received: 0 });
    expect(await sync(b)).toMatchObject({ sent: 0, received: 0 });
  });

  it("every event it sends has the clock of the device that sends it, and no file waits", async () => {
    // What 0.4.9 and older ask of an event and of a device's first file.
    const a = await device("aaaaaaaaaaaa");
    await mark(a, "fiets");
    await sync(a);
    await mark(a, "huis");
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
    const sent = await r.repo.exportEvents();
    expect(sent.map((e) => e.deviceId)).toEqual(["rrrrrrrrrrrr"]);
    expect(sent.every((e) => isHlc(e.hlc, "rrrrrrrrrrrr"))).toBe(true);
    expect(await r.repo.syncState()).not.toHaveProperty("sent");
  });

  it("sends the whole log of a backup that never synced", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await addWord(a, 1, "fiets");
    await answer(a, 1, 3);
    await answer(a, 1, 2);
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
    await sync(r);
    expect(await sync(b)).toMatchObject({ received: 3, problems: [] });
    await same(a, r, b);
  });

  it("nothing arrives twice when the old device sends the same events, before or after", async () => {
    for (const oldFirst of [true, false]) {
      store = memoryStore();
      key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
      const a = await device("aaaaaaaaaaaa");
      const b = await device("bbbbbbbbbbbb");
      const c = await device("cccccccccccc");
      await addWord(a, 1, "fiets");
      await sync(a);
      await sync(b);
      await answer(a, 1, 3);
      await answer(a, 1, 1);
      const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
      await answer(r, 1, 4);
      await answer(a, 1, 2);
      const [first, second] = oldFirst ? [a, r] : [r, a];
      await sync(first);
      await sync(b);
      await sync(second);
      for (const d of [a, b, c, r, a, b]) expect((await sync(d)).problems).toEqual([]);
      expect(await b.repo.nativeCardReviews("nl", [10])).toHaveLength(4);
      await same(a, b, c, r);
    }
  });

  it("two devices that restore the same backup send its events once between them", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await addWord(a, 1, "fiets");
    await sync(a);
    await answer(a, 1, 3);
    const backup = await backupOf(a);
    const r = await restore(backup, "rrrrrrrrrrrr");
    const s = await restore(backup, "ssssssssssss");
    await answer(r, 1, 2);
    await answer(s, 1, 4);
    for (const d of [r, s, b, r, s, b]) expect((await sync(d)).problems).toEqual([]);
    expect(await b.repo.nativeCardReviews("nl", [10])).toHaveLength(3);
    await same(b, r, s);
  });

  it("an old backup among devices far ahead: its events take their old place in the order", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await addWord(a, 1, "fiets");
    await addWord(a, 2, "huis");
    await sync(a);
    await sync(b);
    await answer(a, 1, 1);
    await mark(a, "boom", "learning");
    const backup = await backupOf(a);
    // The computer with the backup is gone; the others go on for months.
    for (let i = 0; i < 40; i++) await answer(b, 1 + (i % 2), i % 7 ? 3 : 1);
    await mark(b, "boom", "known");
    await sync(b);
    const r = await restore(backup, "rrrrrrrrrrrr");
    for (const d of [r, b, r, b]) expect((await sync(d)).problems).toEqual([]);
    // The later mark still wins over the older one that arrived after it.
    expect((await b.repo.word("nl", "boom"))?.state).toBe("known");
    expect(await b.repo.nativeCardReviews("nl", [10, 20])).toHaveLength(41);
    await same(b, r);
  });

  it("a restore of a restored backup sends too", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await mark(a, "fiets");
    await sync(a);
    await mark(a, "huis");
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
    await mark(r, "boom");
    const s = await restore(await backupOf(r), "ssssssssssss");
    await sync(s);
    expect(await sync(b)).toMatchObject({ received: 3, problems: [] });
    await same(s, b);
  });

  it("a text deleted after the restore does not stop the sync over the old device's file", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    const content = "De kat slaapt.";
    await a.repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Kat",
      lang: "nl",
      source: { kind: "paste" },
      content,
    });
    await a.repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(content),
      tokens: [],
      analyzerVersion: "v1",
    });
    clock += DAY;
    await sync(a);
    const bundle = [...store.files.keys()].find((p) => p.includes("/analyses/"))!;
    expect(bundle).toContain("/aaaaaaaaaaaa/");
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
    await r.repo.append({ type: "TextDeleted", textId: "t1" });
    // As a server does with a sync token: only its own device's folder may change.
    const own: SyncStore = {
      ...store,
      remove: (p) =>
        p.startsWith("vuurtoren/devices/rrrrrrrrrrrr/")
          ? store.remove(p)
          : Promise.reject(Object.assign(new Error("Not your folder."), { forbidden: true })),
    };
    expect(await sync(r, own)).toMatchObject({ sent: 1, problems: [] });
    expect(await sync(r, own)).toMatchObject({ sent: 0, problems: [] });
    expect(await sync(b)).toMatchObject({ problems: [] });
    await same(r, b);
  });

  it("the restore itself changes no word, date or answer", async () => {
    const a = await device("aaaaaaaaaaaa");
    await addWord(a, 1, "fiets");
    await answer(a, 1, 3);
    await sync(a);
    await answer(a, 1, 2);
    await mark(a, "huis", "learning");
    await same(a, await restore(await backupOf(a), "rrrrrrrrrrrr"));
  });
});

/** The restore of 0.4.9 and older: the clocks keep the old device, and `sent` stays. */
function prepare049(db: SyncDb, id: string): string {
  const meta = (k: string) =>
    JSON.parse(
      String(db.exec("SELECT value FROM meta WHERE key = ?", [k])[0]!["value"]),
    ) as unknown;
  const old = meta("device_id") as string;
  const state = meta("sync_state") as { sent: string; received: Record<string, string> };
  db.exec("CREATE TEMP TABLE unsent AS SELECT * FROM events WHERE device_id = ? AND id > ?", [
    old,
    state.sent,
  ]);
  db.exec("DELETE FROM events WHERE id IN (SELECT id FROM temp.unsent)");
  db.exec("UPDATE temp.unsent SET device_id = ?", [id]);
  db.exec("INSERT INTO events SELECT * FROM temp.unsent");
  db.exec("DROP TABLE temp.unsent");
  state.received[old] = state.sent;
  db.exec("UPDATE meta SET value = ? WHERE key = 'sync_state'", [JSON.stringify(state)]);
  db.exec("UPDATE meta SET value = ? WHERE key = 'device_id'", [JSON.stringify(id)]);
  db.exec("DELETE FROM meta WHERE key = 'projection_version'");
  return id;
}

/** A sync of 0.4.9 and older: the events go as they are in the log. */
async function sync049(d: Device) {
  const repo = new Proxy(d.repo, {
    get(target, prop, receiver) {
      if (prop === "refusedEvents") return () => Promise.resolve([]);
      if (prop !== "exportEvents") return Reflect.get(target, prop, receiver) as unknown;
      return async (...args: Parameters<VuurtorenRepository["exportEvents"]>) => {
        const clocks = new Map((await target.events()).map((e) => [e.id, e.hlc]));
        return (await target.exportEvents(...args)).map((e) => ({ ...e, hlc: clocks.get(e.id)! }));
      };
    },
  });
  const before = ((await d.repo.syncState()) as Record<string, unknown> | null)?.["refusedSent"];
  const r = await sync({ ...d, repo });
  // 0.4.9 keeps the fields it does not know, so what a newer version wrote stays.
  const state = (await d.repo.syncState()) as Record<string, unknown>;
  if (before === undefined) delete state["refusedSent"];
  else state["refusedSent"] = before;
  await d.repo.setSyncState(state);
  return r;
}

/** A file of refused events with any content, sealed for its place as a device seals one. */
const sealedRefused = (path: string, file: object) =>
  seal(key, gzipSync(new TextEncoder().encode(JSON.stringify(file))), path);

describe("a backup restored with 0.4.9 or older", () => {
  /** `r` restored a backup of `a` with an answer and a mark not sent; `b` refused them. */
  async function refused() {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await addWord(a, 1, "fiets");
    await sync(a);
    await sync(b);
    await answer(a, 1, 3);
    await mark(a, "huis");
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr", prepare049);
    await sync049(r);
    // The file waits a day for one that never comes; then its events are refused.
    expect((await sync(b)).problems).toHaveLength(1);
    clock += DAY + 1;
    expect(await sync(b)).toMatchObject({ received: 0 });
    expect((await sync(b)).problems).toEqual([]);
    return { a, b, r };
  }

  it("the refused events come through once both devices are updated, once", async () => {
    const { a, b, r } = await refused();
    await answer(r, 1, 2);
    const before = new Set(store.files.keys());
    await sync(r);
    // A sync token writes only its own device's folder.
    const wrote = [...store.files.keys()].filter((p) => !before.has(p));
    expect(wrote).toHaveLength(2);
    expect(wrote.every((p) => p.startsWith("vuurtoren/devices/rrrrrrrrrrrr/"))).toBe(true);
    expect(await sync(b)).toMatchObject({ received: 3, problems: [] });
    await same(r, b);

    expect(await sync(r)).toMatchObject({ sent: 0, received: 0 });
    expect(await sync(b)).toMatchObject({ sent: 0, received: 0 });
    // The old device still lives and sends the same events; a new device joins. Both wait a day
    // for the file that 0.4.9 left out.
    const c = await device("cccccccccccc");
    await sync(a);
    await sync(c);
    clock += DAY + 1;
    expect(await sync(a)).toMatchObject({ received: 1 });
    expect(await sync(b)).toMatchObject({ received: 0 });
    await sync(c);
    await same(a, b, c, r);
  });

  it("the refused events are sent once, also when that sync stops right after them", async () => {
    const { r } = await refused();
    await mark(r, "boom");
    let sent = 0;
    let down = true;
    const place: SyncStore = {
      ...store,
      put: (path, bytes) => {
        if (path.includes("refused")) sent++;
        else if (down) return Promise.reject(new Error("no answer"));
        return store.put(path, bytes);
      },
    };
    await expect(sync(r, place)).rejects.toThrow("no answer");
    expect(sent).toBe(1);
    expect(await r.repo.syncState()).toMatchObject({ refusedSent: "rrrrrrrrrrrr" });
    down = false;
    expect(await sync(r, place)).toMatchObject({ sent: 1, problems: [] });
    expect(sent).toBe(1);
  });

  it("a backup made on an updated device and restored with 0.4.9 is repaired too", async () => {
    // `true` is what a test build left in the sync state.
    for (const mark049 of [undefined, true]) {
      store = memoryStore();
      key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
      const a = await device("aaaaaaaaaaaa");
      const b = await device("bbbbbbbbbbbb");
      await addWord(a, 1, "fiets");
      await sync(a);
      await sync(b);
      if (mark049 !== undefined) {
        const state = (await a.repo.syncState()) as object;
        await a.repo.setSyncState({ ...state, refusedSent: mark049 });
      }
      await answer(a, 1, 3);
      await mark(a, "huis");
      const r = await restore(await backupOf(a), "rrrrrrrrrrrr", prepare049);
      await sync049(r);
      await sync(b);
      clock += DAY + 1;
      expect(await sync(b)).toMatchObject({ received: 0 });
      await sync(r);
      expect(await sync(b)).toMatchObject({ received: 2, problems: [] });
      await same(r, b);
      const files = store.files.size;
      expect(await sync(r)).toMatchObject({ sent: 0, received: 0 });
      expect(await sync(b)).toMatchObject({ sent: 0, received: 0 });
      expect(store.files.size).toBe(files);
    }
  });

  it("a file of refused events from a newer format is waited on, never left out", async () => {
    const { b, r } = await refused();
    await sync(r);
    const path = [...store.files.keys()].find((p) => p.includes("refused"))!;
    const good = store.files.get(path)!;
    store.files.set(path, await sealedRefused(path, { format: 3, events: [] }));
    await sync(b);
    clock += DAY;
    expect((await sync(b)).problems).toMatchObject([{ what: path, leftOut: false }]);
    store.files.set(path, good);
    expect(await sync(b)).toMatchObject({ received: 2, problems: [] });
  });

  it("an entry that is no event in a file of refused events does not stop the sync", async () => {
    const { b, r } = await refused();
    await sync(r);
    const path = [...store.files.keys()].find((p) => p.includes("refused"))!;
    const events = await r.repo.refusedEvents();
    store.files.set(
      path,
      await sealedRefused(path, { format: 2, events: [null, 7, {}, ...events] }),
    );
    expect(await sync(b)).toMatchObject({ received: 2, problems: [] });
    await same(r, b);
  });

  it("events that still wait to be sent go out with a clock the others take", async () => {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await mark(a, "fiets");
    await sync(a);
    await mark(a, "huis");
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr", prepare049);
    await sync(r);
    expect([...store.files.keys()].filter((p) => p.includes("refused"))).toEqual([]);
    await sync(b);
    clock += DAY + 1;
    await sync(b);
    await same(r, b);
  });

  it("a file of refused events that is damaged is tried again, then left out", async () => {
    const { b, r } = await refused();
    await sync(r);
    const path = [...store.files.keys()].find((p) => p.includes("refused"))!;
    const good = store.files.get(path)!;
    store.files.set(path, good.slice(0, 40));
    expect((await sync(b)).problems).toMatchObject([{ what: path, leftOut: false }]);
    store.files.set(path, good);
    expect(await sync(b)).toMatchObject({ received: 2, problems: [] });
    await same(r, b);

    const c = await device("cccccccccccc");
    clock += DAY + 1;
    store.files.set(path, good.slice(0, 40));
    await sync(c);
    clock += 3_600_001;
    expect((await sync(c)).problems).toContainEqual(
      expect.objectContaining({ what: path, leftOut: true }),
    );
    expect((await sync(c)).problems.map((p) => p.what)).not.toContain(path);
  });

  it("a place that does not answer never costs the refused events", async () => {
    const { b, r } = await refused();
    await sync(r);
    const down: SyncStore = {
      ...store,
      get: (p) => (p.includes("refused") ? Promise.reject(new Error("no answer")) : store.get(p)),
    };
    await expect(sync(b, down)).rejects.toThrow("no answer");
    clock += DAY;
    await expect(sync(b, down)).rejects.toThrow("no answer");
    expect(await sync(b)).toMatchObject({ received: 2, problems: [] });
  });
});

/** What a day of 0.5.0 writes: the plan and its answers, the route, and words from Anki. */
async function dayOf050(d: Device) {
  const day = studyDayStart(clock);
  const at = clock;
  await d.repo.append({ type: "SettingChanged", key: "start:nl", value: day });
  await d.repo.append({
    type: "TodayPlanned",
    lang: "nl",
    day,
    dayEnd: day + DAY,
    plan: {
      day,
      dayEnd: day + DAY,
      stop: "A1",
      minutes: 20,
      pace: 30,
      steps: [{ kind: "words", items: [ref.item("huis", "recall"), ref.card(10)] }],
      spread: 0,
      grammarSaved: 0,
    },
  });
  const given = (grade: "again" | "good"): Extract<AppEvent, { type: "ExerciseAnswered" }> => ({
    type: "ExerciseAnswered",
    lang: "nl",
    key: "huis",
    skill: "recall",
    kind: "meaning-choice",
    grade,
    correct: grade === "good",
    at,
    ms: 900,
    planRefs: [ref.item("huis", "recall")],
    state: {
      key: "huis",
      skill: "recall",
      stability: 2,
      difficulty: 5,
      due: at + 2 * DAY,
      lastReview: at,
      elapsedDays: 0,
      scheduledDays: 2,
      reps: 1,
      lapses: 0,
      state: 2,
    },
  });
  const { id } = await d.repo.append(given("again"));
  await d.repo.append({ ...given("good"), corrects: [id] });
  await d.repo.append({ type: "RouteMovedOn", lang: "nl", from: "A1", to: "A2", at });
  await d.repo.append({ type: "RouteStopReached", lang: "nl", stop: "A1", at });
  await d.repo.append({ type: "RouteStopSheetSeen", lang: "nl", stop: "A1", at });
  const schedule = (await d.repo.nativeCard("nl", 10))!.card.schedule!;
  const before = {
    lastReview: schedule.lastReview,
    due: schedule.due,
    stability: schedule.stability,
  };
  await d.repo.append({
    type: "NativeReviewsAdded",
    lang: "nl",
    origin: "apkg",
    reviews: [
      { cardId: 10, at: at - 40 * DAY, rating: 3, kind: "learn", durationMs: 0 },
    ] as Extract<AppEvent, { type: "NativeReviewsAdded" }>["reviews"],
    schedules: [{ card: 10, schedule, before: { ...before, answers: 1 } }],
  });
  const now = (await d.repo.nativeCard("nl", 10))!.card.schedule!;
  await d.repo.append({
    type: "NativeCardsMerged",
    lang: "nl",
    merges: [
      {
        keep: 1,
        from: [2],
        fill: {},
        more: {},
        tags: [],
        cards: [
          {
            card: 10,
            from: [20],
            before: [{ lastReview: now.lastReview, due: now.due, stability: now.stability }, null],
            schedule: now,
            suspended: false,
          },
        ],
        moves: [],
      },
    ],
  });
}

describe("the events of 0.5.0 in a restored backup", () => {
  async function setup() {
    const a = await device("aaaaaaaaaaaa");
    const b = await device("bbbbbbbbbbbb");
    await addWord(a, 1, "fiets");
    await addWord(a, 2, "rijwiel");
    await answer(a, 1, 3);
    await sync(a);
    await sync(b);
    const held = (await log(a)).length;
    await dayOf050(a);
    return { a, b, unsent: (await log(a)).length - held };
  }

  /** The new tables have the day on both devices, and the tables are those of the log. */
  async function there(r: Device, b: Device) {
    await same(r, b);
    const { today_plans: plans } = await made(b);
    expect(plans).toHaveLength(1);
    expect(await b.repo.startDay("nl")).toBe(studyDayStart(clock));
    expect((await b.repo.nativeCardReviews("nl", [10])).length).toBeGreaterThan(1);
    expect(await b.repo.nativeCard("nl", 20)).toBeNull();
    expect((await b.repo.practiceAnswers("nl", "huis")).map((x) => x.result)).toEqual([1]);
  }

  it("reach the other devices", async () => {
    const { a, b, unsent } = await setup();
    expect(unsent).toBe(9);
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr");
    expect(await sync(r)).toMatchObject({ sent: unsent, problems: [] });
    expect(await sync(b)).toMatchObject({ received: unsent, problems: [] });
    await there(r, b);
  });

  it("come through the file of refused events", async () => {
    const { a, b, unsent } = await setup();
    const day = studyDayStart(clock);
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr", prepare049);
    await sync049(r);
    await sync(b);
    clock += DAY + 1;
    expect(await sync(b)).toMatchObject({ received: 0 });
    expect(await r.repo.refusedEvents()).toHaveLength(unsent);
    await sync(r);
    expect(await sync(b)).toMatchObject({ received: unsent, problems: [] });
    clock = day + DAY / 2;
    await there(r, b);
  });

  it("keep a joining device from sending its own profile while a refused file waits", async () => {
    const profile = (mode: "native" | "connected"): AppEvent => ({
      type: "LanguageProfileSet",
      profile: defaultProfile("nl", [], mode),
    });
    const a = await device("aaaaaaaaaaaa");
    await mark(a, "fiets");
    await sync(a);
    await a.repo.append(profile("connected"));
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr", prepare049);
    await sync049(r);
    await sync(r);
    const path = [...store.files.keys()].find((p) => p.includes("refused"))!;
    const good = store.files.get(path)!;
    store.files.set(path, await sealedRefused(path, { format: 3, events: [] }));

    const c = await device("cccccccccccc");
    await c.repo.append(profile("native"));
    await mark(c, "boom");
    expect(await sync(c)).toMatchObject({ sent: 0 });
    // The day for the file that 0.4.9 left out is over; the refused file alone waits now.
    clock += DAY + 1;
    expect(await sync(c)).toMatchObject({ sent: 0 });
    store.files.set(path, good);
    expect(await sync(c)).toMatchObject({ sent: 1 });
    await sync(r);
    for (const d of [c, r]) expect((await d.repo.languageProfile("nl"))?.mode).toBe("connected");
  });

  /** `r` sent its refused events, with `event`, and its first file still waits its day for `c`. */
  async function joins(event: AppEvent) {
    const a = await device("aaaaaaaaaaaa");
    await mark(a, "fiets");
    await sync(a);
    await a.repo.append(event);
    const r = await restore(await backupOf(a), "rrrrrrrrrrrr", prepare049);
    await sync049(r);
    await sync(r);
    const c = await device("cccccccccccc");
    await c.repo.append({
      type: "LanguageProfileSet",
      profile: defaultProfile("nl", [], "native"),
    });
    await mark(c, "boom");
    return { r, c };
  }
  const mode = async (d: Device) => (await d.repo.languageProfile("nl"))?.mode;

  it("a joining device takes the profile of a refused file at once, while the first file waits", async () => {
    const { r, c } = await joins({
      type: "LanguageProfileSet",
      profile: defaultProfile("nl", [], "connected"),
    });
    const first = await sync(c);
    expect(first.problems).toMatchObject([{ leftOut: false }]);
    expect(first).toMatchObject({ sent: 1 });
    expect(await mode(c)).toBe("connected");
    await sync(r);
    expect((await r.repo.word("nl", "boom"))?.state).toBe("known");
    expect(await mode(r)).toBe("connected");
  });

  it("a refused file without a profile, or a damaged one, lets no profile of a joining device through", async () => {
    for (const damaged of [false, true]) {
      store = memoryStore();
      key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
      const { r, c } = await joins({
        type: "WordStateSet",
        lang: "nl",
        key: "huis",
        state: "known",
      });
      const path = [...store.files.keys()].find((p) => p.includes("refused"))!;
      if (damaged) store.files.set(path, store.files.get(path)!.slice(0, 40));
      expect(await sync(c)).toMatchObject({ sent: 0 });
      // A damaged file is left out after an hour, and then counts as taken.
      clock += 3_600_001;
      expect(await sync(c)).toMatchObject({ sent: 0 });
      expect(await c.repo.syncState()).toMatchObject({ joining: true, refusedTaken: [path] });
      await sync(r);
      expect(await r.repo.languageProfile("nl")).toBeNull();
    }
  });
});
