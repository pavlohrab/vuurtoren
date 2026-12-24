/** What an Undo reads of the log: the word's own earlier changes, found by the card. */
import type { CardSchedule } from "@app/core";
import { expect, it } from "vitest";
import { MIGRATIONS, type SqlDriver, createRepository } from "./index.js";
import { createNodeDriver } from "./node.js";
import { type AppEvent, EVENT_VERSIONS, type SyncEvent } from "./types.js";

const T = Date.UTC(2026, 5, 18);
const cards = (n: number): AppEvent => ({
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notetypes: [],
  notes: Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    notetypeId: "basic",
    fields: [`w${i}`],
    tags: [],
    key: `w${i}`,
  })),
  cards: Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    noteId: i + 1,
    ord: 0,
    deck: "D",
    position: i,
    suspended: true,
  })),
});
type Changed = Extract<AppEvent, { type: "NativeCardsChanged" }>;
const changed = (reason: Changed["reason"], changes: Changed["changes"]): AppEvent => ({
  type: "NativeCardsChanged",
  lang: "nl",
  reason,
  changes,
});
const learn = changed("first", [{ cardId: 1, position: -T, suspended: false }]);
const undo = changed("first", [
  {
    cardId: 1,
    position: 0,
    suspended: true,
    was: { cardId: 1, schedule: null, suspended: false, position: -T },
  },
]);

it("an Undo looks up the word's changes by its card and never reads all card changes", async () => {
  const driver = await createNodeDriver();
  const read: [string, readonly unknown[]][] = [];
  const watched: SqlDriver = {
    ...driver,
    exec: (sql, params) => {
      if (/^\s*SELECT/.test(sql) && /\bevents\b/.test(sql)) read.push([sql, params ?? []]);
      return driver.exec(sql, params);
    },
  };
  const repo = await createRepository(watched, { now: () => T });
  await repo.append(cards(3));
  await repo.append(learn);
  read.length = 0;
  await repo.append(undo);
  expect(read.length).toBeGreaterThan(0);
  for (const [sql, params] of read) {
    const plan = await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params as never);
    for (const step of plan.map((r) => String(r["detail"])))
      expect(step).not.toMatch(/SCAN (e|events)\b|(e|events) USING .*(type|hlc)/);
  }
  await repo.close();
});

it("the changes of a card are noted without the two reasons that list every card", async () => {
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { now: () => T });
  const memory = { stability: 3, difficulty: 4, lastReview: 1 };
  await repo.append(cards(3));
  await repo.append(changed("memory", [{ cardId: 1, memory }]));
  await repo.append(
    changed(
      "reverse",
      [2, 3].map((cardId) => ({ cardId, suspended: true })),
    ),
  );
  await repo.append(learn);
  const noted = () =>
    driver.exec(
      `SELECT c.card, c.ord, json_extract(e.payload, '$.reason') AS reason
         FROM card_changes c JOIN events e ON e.id = c.event ORDER BY c.card, e.hlc`,
    );
  const wanted = [
    { card: 1, ord: 0, reason: "first" },
    { card: 2, ord: 0, reason: "reverse" },
    { card: 3, ord: 1, reason: "reverse" },
  ];
  expect(await noted()).toEqual(wanted);
  await repo.rebuild();
  expect(await noted()).toEqual(wanted);
  await repo.close();
});

it("a database of a development build, at this projection already, notes the changes too", async () => {
  const driver = await createNodeDriver();
  const first = await createRepository(driver, { now: () => T });
  await first.append(cards(3));
  await first.append(learn);
  // Back to schema 27, with the log and the projection version of this one.
  for (const sql of MIGRATIONS[27]!) {
    const table = /^CREATE TABLE (\w+)/.exec(sql)?.[1];
    if (table) await driver.exec(`DROP TABLE ${table}`);
  }
  await driver.exec("PRAGMA user_version = 27");
  const repo = await createRepository(driver, { now: () => T });
  expect(await driver.exec("SELECT card FROM card_changes")).toEqual([{ card: 1 }]);
  await repo.close();
});

/** For a third device: these events of the devices "a" and "b", one second apart. */
async function withLog(log: readonly (readonly [string, AppEvent])[]) {
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: "c", now: () => T + 1_000_000 });
  const all = log.map(([deviceId, event], i): SyncEvent => {
    const at = T + i * 1000;
    const id = `01J${String(i).padStart(23, "0")}`;
    const hlc = `${String(at).padStart(15, "0")}-00000-${deviceId}`;
    return { id, deviceId, hlc, createdAt: at, v: EVENT_VERSIONS[event.type], event };
  });
  /** The card itself: a view of it needs a note type. */
  const card = async () =>
    (await driver.exec("SELECT schedule, suspended, position FROM native_cards WHERE id = 1"))[0]!;
  return { driver, repo, all, card };
}
const at = (i: number) => T + i * 1000;
const known = (i: number, days = 27): CardSchedule => ({
  due: at(i) + days * 86_400_000,
  stability: days,
  difficulty: 5,
  scheduledDays: days,
  learningSteps: 0,
  reps: 1,
  lapses: 0,
  state: 2,
  lastReview: at(i),
});
const mark = (i: number, days?: number): AppEvent => ({
  ...(changed("known", [{ cardId: 1, schedule: known(i, days), suspended: false }]) as Changed),
  notSooner: true,
});
/** Undo of the "I know it" of event `i`, on a word that was on hold. */
const unmark = (i: number): AppEvent =>
  changed("undo", [
    {
      cardId: 1,
      schedule: null,
      suspended: true,
      was: { cardId: 1, schedule: known(i), suspended: false, position: 0 },
    },
  ]);
const learnAt = (i: number): AppEvent =>
  changed("first", [{ cardId: 1, position: -at(i), suspended: false }]);
const unlearn = (i: number): AppEvent =>
  changed("first", [
    {
      cardId: 1,
      position: 0,
      suspended: true,
      was: { cardId: 1, schedule: null, suspended: false, position: -at(i) },
    },
  ]);
const left = (driver: SqlDriver) => driver.exec("SELECT id FROM undos_left");

it("a word that went on hold again there after Keep learning here is left as it is", async () => {
  const d = await withLog([
    ["a", cards(1)],
    ["b", mark(1)],
    ["a", learnAt(2)],
    // Its own mark taken back there, which puts the word on hold.
    ["b", changed("undo", [{ cardId: 1, schedule: null, suspended: true }])],
    ["a", unlearn(2)],
  ]);
  expect(await d.repo.importEvents(d.all)).toMatchObject({ added: d.all.length, failed: [] });
  expect(await left(d.driver)).toEqual([{ id: d.all[4]!.id }]);
  expect(await d.card()).toEqual({ schedule: null, suspended: 1, position: -at(2) });
  await d.repo.close();
});

it("a mark of another device holds again after a second Undo, when the first one left it", async () => {
  const d = await withLog([
    ["a", cards(1)],
    ["a", mark(1)],
    ["b", mark(2, 60)],
    ["a", unmark(1)],
    ["a", mark(4)],
    ["a", unmark(4)],
  ]);
  expect(await d.repo.importEvents(d.all)).toMatchObject({ added: d.all.length, failed: [] });
  expect(JSON.parse(String((await d.card())["schedule"]))).toMatchObject({
    stability: 60,
    lastReview: at(2),
  });
  expect(await d.repo.knownMarks("nl")).toEqual([{ key: "w0", at: at(2) }]);
  await d.repo.close();
});

it("an Undo that was left counts again when the other device's own Undo comes in later", async () => {
  const d = await withLog([
    ["a", cards(1)],
    ["a", learnAt(1)],
    ["b", mark(2)],
    ["b", changed("undo", [{ cardId: 1, schedule: null, suspended: false }])],
    ["a", unlearn(1)],
  ]);
  const late = d.all[3]!;
  await d.repo.importEvents(d.all.filter((e) => e !== late));
  expect(await left(d.driver)).toEqual([{ id: d.all[4]!.id }]);
  await d.repo.importEvents([late]);
  expect(await left(d.driver)).toEqual([]);
  expect(await d.card()).toEqual({ schedule: null, suspended: 1, position: 0 });
  await d.repo.close();
});
