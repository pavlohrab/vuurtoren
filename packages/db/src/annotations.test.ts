/** Highlights, notes and bookmarks: the annotations projection. */
import { afterEach, describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { PROJECTION_VERSION, createRepository, type VuurtorenRepository } from "./repository.js";
import { MIGRATIONS, migrate } from "./schema.js";
import type { AppEvent } from "./types.js";

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close().catch(() => undefined);
});

const T0 = Date.UTC(2026, 11, 1, 12);

async function device(id: string, start = T0) {
  let t = start;
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: id, now: () => t++ });
  open.push(repo);
  return { repo, driver };
}

const imported: AppEvent = {
  type: "TextImported",
  textId: "t1",
  title: "Trein",
  lang: "nl",
  source: { kind: "paste" },
  content: "De trein is laat.\n\nWe wachten op het perron.",
};

const added: AppEvent = {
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

describe("annotations", () => {
  it("adds, recolors, notes and removes a highlight", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    const [row] = await driver.exec("SELECT created_at FROM events WHERE type = 'AnnotationAdded'");
    expect(await repo.annotations("t1")).toEqual([
      {
        annId: "a1",
        textId: "t1",
        kind: "highlight",
        start: 3,
        end: 8,
        segment: 0,
        quote: "trein",
        color: "yellow",
        createdAt: Number(row?.["created_at"]),
      },
    ]);
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "green" });
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "te laat" });
    expect(await repo.annotations("t1")).toMatchObject([{ color: "green", note: "te laat" }]);
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "" });
    expect((await repo.annotations("t1"))[0]?.note).toBeUndefined();
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    expect(await repo.annotations("t1")).toEqual([]);
  });

  it("undo adds the same annotation back with its color and note", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append({ ...added, color: "pink", note: "kijk" });
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    await repo.append({ ...added, color: "pink", note: "kijk" });
    expect(await repo.annotations("t1")).toMatchObject([
      { annId: "a1", color: "pink", note: "kijk" },
    ]);
  });

  it("orders by start, then created_at, and skips a text that does not exist", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append({ ...added, annId: "late", start: 19, end: 21, quote: "We" });
    await repo.append({ ...added, annId: "b", kind: "bookmark", start: 0, end: 0, quote: "De" });
    await repo.append({ ...added, annId: "c", start: 0, end: 2, quote: "De" });
    await repo.append({ ...added, annId: "x", textId: "nope" });
    expect((await repo.annotations("t1")).map((a) => a.annId)).toEqual(["b", "c", "late"]);
    expect(await repo.annotations("nope")).toEqual([]);
  });

  it("a note set on another device before the add arrives applies after replay", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 5000);
    const c = await device("C", T0 + 10000);
    await a.repo.append(imported);
    await a.repo.append(added);
    await b.repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "van B" });
    await c.repo.importEvents(await b.repo.exportEvents());
    expect(await c.repo.annotations("t1")).toEqual([]);
    const result = await c.repo.importEvents(await a.repo.exportEvents());
    expect(result.rebuilt).toBe(true);
    expect(await c.repo.annotations("t1")).toMatchObject([{ annId: "a1", note: "van B" }]);
  });

  it("deleting a text removes its annotations", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "TextDeleted", textId: "t1" });
    expect(await repo.annotations("t1")).toEqual([]);
    expect(await driver.exec("SELECT count(*) AS c FROM annotations")).toEqual([{ c: 0 }]);
  });

  it("mark as not read keeps highlights, notes and bookmarks", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append({ ...added, note: "kijk" });
    await repo.append({ ...added, annId: "b", kind: "bookmark", start: 19, end: 19, quote: "We" });
    await repo.append({ type: "ReadingReset", textId: "t1" });
    await repo.rebuild();
    expect(await repo.annotations("t1")).toMatchObject([
      { annId: "a1", note: "kijk" },
      { annId: "b", kind: "bookmark" },
    ]);
  });

  it("writes no learning evidence", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "blue" });
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "n" });
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    expect(await driver.exec("SELECT count(*) AS c FROM word_lookups")).toEqual([{ c: 0 }]);
    expect(await driver.exec("SELECT count(*) AS c FROM word_evidence")).toEqual([{ c: 0 }]);
  });

  it("compaction keeps the newest note and color and drops a removed highlight's content", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    // a1: two colors and two notes, only the newest of each matters.
    await repo.append(added);
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "green" });
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "eerst" });
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "blue" });
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "later" });
    // b: removed last, so only the removal stays.
    await repo.append({ ...added, annId: "b", start: 19, end: 21, quote: "We" });
    await repo.append({ type: "AnnotationNoteSet", annId: "b", note: "weg" });
    await repo.append({ type: "AnnotationRemoved", annId: "b" });
    // c: removed and added back, the first add and the removal go.
    await repo.append({ ...added, annId: "c", start: 0, end: 2, quote: "De" });
    await repo.append({ type: "AnnotationRemoved", annId: "c" });
    await repo.append({ ...added, annId: "c", start: 0, end: 2, quote: "De", color: "pink" });
    // d: a note set after the removal keeps the removal.
    await repo.append({ ...added, annId: "d", start: 25, end: 32, quote: "wachten" });
    await repo.append({ type: "AnnotationRemoved", annId: "d" });
    await repo.append({ type: "AnnotationNoteSet", annId: "d", note: "te laat" });
    const before = await repo.annotations("t1");
    expect(before.map((a) => a.annId)).toEqual(["c", "a1"]);
    expect(await repo.compact()).toEqual({ removed: 6, emptied: 0 });
    const kept = await driver.exec(
      "SELECT type, json_extract(payload, '$.annId') AS ann FROM events WHERE type LIKE 'Annotation%' ORDER BY hlc",
    );
    expect(kept.map((r) => `${String(r["ann"])} ${String(r["type"])}`)).toEqual([
      "a1 AnnotationAdded",
      "a1 AnnotationColorSet",
      "a1 AnnotationNoteSet",
      "b AnnotationRemoved",
      "c AnnotationAdded",
      "d AnnotationAdded",
      "d AnnotationRemoved",
      "d AnnotationNoteSet",
    ]);
    await repo.rebuild();
    expect(await repo.annotations("t1")).toEqual(before);
  });

  it("compaction run twice removes nothing the second time", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "green" });
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "blue" });
    await repo.append({ ...added, annId: "b" });
    await repo.append({ type: "AnnotationRemoved", annId: "b" });
    expect((await repo.compact()).removed).toBe(2);
    expect(await repo.compact()).toEqual({ removed: 0, emptied: 0 });
  });

  it("compaction drops every annotation event of a deleted text", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "kijk" });
    await repo.append({ ...added, annId: "b" });
    await repo.append({ type: "AnnotationRemoved", annId: "b" });
    await repo.append({ ...imported, textId: "t2" });
    await repo.append({ ...added, annId: "k", textId: "t2" });
    await repo.append({ type: "TextDeleted", textId: "t1" });
    expect(await repo.compact()).toEqual({ removed: 4, emptied: 1 });
    const kept = await driver.exec(
      "SELECT json_extract(payload, '$.annId') AS ann FROM events WHERE type LIKE 'Annotation%'",
    );
    expect(kept).toEqual([{ ann: "k" }]);
    expect((await repo.annotations("t2")).map((a) => a.annId)).toEqual(["k"]);
  });

  it("a story deleted, opened again and highlighted keeps its text and highlight after compaction", async () => {
    const { repo, driver } = await device("d");
    const story: AppEvent = { ...imported, textId: "story:nl:trein", source: { kind: "paste" } };
    await repo.append(story);
    await repo.append({ ...added, annId: "old", textId: "story:nl:trein" });
    await repo.append({ type: "AnnotationNoteSet", annId: "old", note: "weg" });
    await repo.append({ type: "TextDeleted", textId: "story:nl:trein" });
    await repo.append(story);
    await repo.append({ ...added, annId: "new", textId: "story:nl:trein" });
    // Only what came before the delete goes: the old highlight and the old content.
    expect(await repo.compact()).toEqual({ removed: 2, emptied: 1 });
    const imports = await driver.exec(
      "SELECT json_extract(payload, '$.content') AS c FROM events WHERE type = 'TextImported' ORDER BY hlc",
    );
    expect(imports.map((r) => r["c"])).toEqual(["", (story as { content: string }).content]);
    await repo.rebuild();
    const [text] = await repo.getTexts(["story:nl:trein"]);
    expect(text?.content).toBe((story as { content: string }).content);
    expect((await repo.annotations("story:nl:trein")).map((a) => a.annId)).toEqual(["new"]);
    expect(await repo.compact()).toEqual({ removed: 0, emptied: 0 });
  });

  it("compaction twice in a row with a text deleted, opened again and deleted again", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "x" });
    await repo.append({ type: "TextDeleted", textId: "t1" });
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    await repo.append(imported);
    await repo.append({ ...added, annId: "a2" });
    await repo.append({ type: "AnnotationRemoved", annId: "a2" });
    await repo.append({ type: "TextDeleted", textId: "t1" });
    await repo.append(imported);
    await repo.append({ ...added, annId: "a3" });
    const before = await repo.annotations("t1");
    expect(before.map((a) => a.annId)).toEqual(["a3"]);
    await repo.compact();
    expect(await repo.compact()).toEqual({ removed: 0, emptied: 0 });
    await repo.rebuild();
    expect(await repo.annotations("t1")).toEqual(before);
  });

  it("a 0.4.5 database opens: the table is added and kept annotation events apply", async () => {
    const driver = await createNodeDriver();
    // The schema of 0.4.5: every migration but this release's.
    for (const step of MIGRATIONS.slice(0, -1)) for (const sql of step) await driver.exec(sql);
    await driver.exec(`PRAGMA user_version = ${MIGRATIONS.length - 1}`);
    const row = (id: string, ms: number, event: AppEvent) =>
      driver.exec(
        "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)",
        [
          id,
          "Z",
          `${String(ms).padStart(15, "0")}-00000-Z`,
          event.type,
          JSON.stringify(event),
          ms,
          1,
        ],
      );
    await row("01JZZZZZZZZZZZZZZZZZZZZZZA", T0, imported);
    // Received from a 0.4.6 device and kept unapplied by 0.4.5.
    await row("01JZZZZZZZZZZZZZZZZZZZZZZB", T0 + 1, added);
    await driver.exec("INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', '14')");
    const repo = await createRepository(driver, { deviceId: "d", now: () => T0 + 10 });
    open.push(repo);
    expect(await repo.annotations("t1")).toMatchObject([{ annId: "a1" }]);
    const [pv] = await driver.exec("SELECT value FROM meta WHERE key = 'projection_version'");
    expect(Number(pv?.["value"])).toBe(PROJECTION_VERSION);
    await repo.append({ ...added, annId: "a2", start: 0, end: 2, quote: "De" });
    expect((await repo.annotations("t1")).map((a) => a.annId)).toEqual(["a2", "a1"]);
  });

  it("annotation events an older app kept unapplied apply once it is updated", async () => {
    const driver = await createNodeDriver();
    await migrate(driver);
    const row = (id: string, ms: number, event: AppEvent) =>
      driver.exec(
        "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)",
        [
          id,
          "Z",
          `${String(ms).padStart(15, "0")}-00000-Z`,
          event.type,
          JSON.stringify(event),
          ms,
          1,
        ],
      );
    await row("01JZZZZZZZZZZZZZZZZZZZZZZA", T0, imported);
    await row("01JZZZZZZZZZZZZZZZZZZZZZZB", T0 + 1, added);
    await driver.exec("INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', ?)", [
      JSON.stringify(PROJECTION_VERSION),
    ]);
    const repo = await createRepository(driver, { deviceId: "d", now: () => T0 + 10 });
    open.push(repo);
    expect(await repo.annotations("t1")).toMatchObject([{ annId: "a1", quote: "trein" }]);
    expect(await driver.exec("SELECT 1 AS x FROM meta WHERE key = 'unapplied_events'")).toEqual([]);
  });
});
