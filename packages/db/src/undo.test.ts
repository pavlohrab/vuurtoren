/** What an Undo reads of the log: the word's own earlier changes, found by the card. */
import { expect, it } from "vitest";
import { MIGRATIONS, type SqlDriver, createRepository } from "./index.js";
import { createNodeDriver } from "./node.js";
import type { AppEvent } from "./types.js";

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
