/** What counts as read: seen ranges of a text's characters (TextRangeSeen) and the 90% finish. */
import { afterEach, describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { PROJECTION_VERSION, createRepository, type VuurtorenRepository } from "./repository.js";
import { MIGRATIONS } from "./schema.js";
import type { AppEvent, SyncEvent } from "./types.js";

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

/** A text of exactly 1000 characters. */
const CONTENT = "Een zin. ".repeat(111) + "x";
const imported: AppEvent = {
  type: "TextImported",
  textId: "t1",
  title: "Zinnen",
  lang: "nl",
  source: { kind: "paste" },
  content: CONTENT,
};
const seen = (start: number, end: number, at: number): AppEvent => ({
  type: "TextRangeSeen",
  textId: "t1",
  start,
  end,
  at,
});
const progress = (segment: number, rangesRecorded?: true): AppEvent => ({
  type: "ReadingProgress",
  textId: "t1",
  segment,
  clozeAccuracy: null,
  lookupsPer100: 0,
  ...(rangesRecorded ? { rangesRecorded } : {}),
});
const summary = async (repo: VuurtorenRepository) =>
  (await repo.listTexts()).find((t) => t.id === "t1")!;

describe("seen ranges", () => {
  it("keeps each range with the time it was seen, oldest first", async () => {
    expect(CONTENT).toHaveLength(1000);
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(seen(300, 500, T0 + 20));
    await repo.append(seen(0, 300, T0 + 10));
    expect(await repo.seenRanges("t1")).toEqual([
      { textId: "t1", start: 0, end: 300, at: T0 + 10 },
      { textId: "t1", start: 300, end: 500, at: T0 + 20 },
    ]);
    expect(await repo.seenRanges()).toHaveLength(2);
    expect((await summary(repo)).finishedAt).toBeUndefined();
  });

  it("finishes the text when its ranges first cover 90% of its characters", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(seen(0, 800, T0 + 10));
    expect((await summary(repo)).finishedAt).toBeUndefined();
    await repo.append(seen(800, 900, T0 + 20));
    expect((await summary(repo)).finishedAt).toBe(T0 + 20);
    // Reading it again does not move the moment it was finished.
    await repo.append(seen(0, 1000, T0 + 30));
    expect((await summary(repo)).finishedAt).toBe(T0 + 20);
    expect((await repo.getText("t1"))?.finishedAt).toBe(T0 + 20);
  });

  it("a jump to the end and Finish records every page but finishes nothing", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(seen(0, 200, T0 + 10));
    for (let k = 0; k < 7; k++) await repo.append(progress(k, true));
    const t = await summary(repo);
    expect(t.lastSegment).toBe(7);
    expect(t.finishedAt).toBeUndefined();
    expect(t.legacySegment ?? 0).toBe(0);
  });

  it("pages recorded by an app without seen ranges keep finishing the text the old way", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(progress(0));
    await repo.append(progress(1));
    await repo.append(progress(2, true));
    const t = await summary(repo);
    expect(t.lastSegment).toBe(3);
    expect(t.legacySegment).toBe(2);
  });

  it("ranges from two devices merge, so the same words never count twice", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0);
    await a.repo.append(imported);
    await b.repo.importEvents(await a.repo.exportEvents());
    await a.repo.append(seen(0, 500, T0 + 100));
    await b.repo.append(seen(400, 950, T0 + 200));
    await b.repo.append(seen(0, 450, T0 + 300));
    await a.repo.importEvents(await b.repo.exportEvents());
    await b.repo.importEvents(await a.repo.exportEvents());
    for (const r of [a.repo, b.repo]) expect((await summary(r)).finishedAt).toBe(T0 + 200);
  });

  it("Mark as not read and a deleted text drop the ranges and the finish", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(seen(0, 1000, T0 + 10));
    await repo.append(progress(0));
    await repo.append({ type: "ReadingReset", textId: "t1" });
    expect(await repo.seenRanges("t1")).toEqual([]);
    const t = await summary(repo);
    expect(t.finishedAt).toBeUndefined();
    expect(t.legacySegment ?? 0).toBe(0);
    await repo.append(seen(0, 1000, T0 + 20));
    await repo.append({ type: "TextDeleted", textId: "t1" });
    expect(await repo.seenRanges()).toEqual([]);
  });

  it("a page passed without being seen is no page in the stats", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(progress(0, true));
    await repo.append({ ...progress(1, true), unseen: true } as AppEvent);
    await repo.append(progress(2));
    expect((await repo.activity(0)).filter((e) => e.kind === "page")).toHaveLength(2);
    // The place still moves on.
    expect((await summary(repo)).lastSegment).toBe(3);
  });

  it("tells how much of the text was seen, and that this app records ranges", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    expect((await summary(repo)).seenShare).toBeUndefined();
    expect((await summary(repo)).rangesRecorded).toBeUndefined();
    await repo.append(seen(0, 250, T0 + 10));
    await repo.append(seen(200, 300, T0 + 20));
    expect((await summary(repo)).seenShare).toBe(0.3);
    await repo.append(progress(0));
    expect((await summary(repo)).rangesRecorded).toBeUndefined();
    await repo.append(progress(1, true));
    expect((await summary(repo)).rangesRecorded).toBe(true);
  });

  it("2000 ranges apply in well under a second", async () => {
    // CPU time of this process, so a loaded machine (the whole suite at once) does not count.
    const cpuMs = async (fn: () => Promise<unknown>) => {
      const before = process.cpuUsage();
      await fn();
      const used = process.cpuUsage(before);
      return (used.user + used.system) / 1000;
    };
    const { repo } = await device("d");
    const long = "a".repeat(20_000);
    await repo.append({ ...imported, content: long } as AppEvent);
    // Apart from each other, so none merge: the worst case.
    const many = Array.from({ length: 2000 }, (_, k) => seen(k * 10, k * 10 + 5, T0 + k));
    expect(await cpuMs(() => repo.appendAll(many))).toBeLessThan(1000);
    expect((await summary(repo)).seenShare).toBe(0.5);
    // A rebuild applies them again just as fast.
    expect(await cpuMs(() => repo.rebuild())).toBeLessThan(1000);
    expect((await summary(repo)).seenShare).toBe(0.5);
  });

  it("a finished text stays finished; a range seen earlier on another device moves it earlier", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0);
    await a.repo.append(imported);
    await b.repo.importEvents(await a.repo.exportEvents());
    await a.repo.append(seen(0, 950, T0 + 500));
    expect((await summary(a.repo)).finishedAt).toBe(T0 + 500);
    // Seen on B before A finished, synced after.
    await b.repo.append(seen(0, 900, T0 + 100));
    await a.repo.importEvents(await b.repo.exportEvents());
    expect((await summary(a.repo)).finishedAt).toBe(T0 + 100);
    await a.repo.append(seen(0, 10, T0 + 900));
    expect((await summary(a.repo)).finishedAt).toBe(T0 + 100);
  });

  it("a range for a text this device does not have is dropped", async () => {
    const { repo } = await device("d");
    await repo.append(seen(0, 10, T0));
    expect(await repo.seenRanges()).toEqual([]);
  });
});

describe("seen ranges and older apps", () => {
  const row = (id: string, ms: number, event: AppEvent, v = 1) => [
    id,
    "Z",
    `${String(ms).padStart(15, "0")}-00000-Z`,
    event.type,
    JSON.stringify(event),
    ms,
    v,
  ];
  const insert =
    "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)";

  it("an app that does not know the event keeps it and reads on", async () => {
    // A 0.4.6 app has no TextRangeSeen in EVENT_VERSIONS: canApply says no, as it does here for
    // a version above this app's. The same path: kept unapplied, flagged, the rest applies.
    const a = await device("A", T0);
    await a.repo.append(imported);
    const later = {
      id: "01JZZZZZZZZZZZZZZZZZZZZZZZ",
      deviceId: "Z",
      hlc: `${String(T0 + 10).padStart(15, "0")}-00000-Z`,
      createdAt: T0 + 10,
      v: 2,
      event: seen(0, 1000, T0 + 10),
    } as SyncEvent;
    const page = { ...later, id: "01JZZZZZZZZZZZZZZZZZZZZZZY", v: 1, event: progress(0, true) };
    expect(await a.repo.importEvents([later, page])).toMatchObject({ added: 2, failed: [] });
    expect(await a.repo.seenRanges()).toEqual([]);
    expect((await summary(a.repo)).lastSegment).toBe(1);
    expect((await a.repo.exportEvents()).length).toBe(1);
    expect(await a.repo.eventCount()).toBe(3);
  });

  it("a 0.4.6 database opens: kept ranges apply, and texts finished before stay finished", async () => {
    const driver = await createNodeDriver();
    // The schema of 0.4.6: its 19 migrations (0.4.7 adds annotations and seen ranges).
    for (const step of MIGRATIONS.slice(0, 19)) for (const sql of step) await driver.exec(sql);
    await driver.exec("PRAGMA user_version = 19");
    await driver.exec(insert, row("01JZZZZZZZZZZZZZZZZZZZZZZA", T0, imported));
    // Read to the end on 0.4.6 (two pages), and a range from a 0.4.7 device kept unapplied.
    await driver.exec(insert, row("01JZZZZZZZZZZZZZZZZZZZZZZB", T0 + 1, progress(0)));
    await driver.exec(insert, row("01JZZZZZZZZZZZZZZZZZZZZZZC", T0 + 2, progress(1)));
    await driver.exec(insert, row("01JZZZZZZZZZZZZZZZZZZZZZZD", T0 + 3, seen(0, 300, T0 + 3)));
    await driver.exec("INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', '14')");
    const repo = await createRepository(driver, { deviceId: "d", now: () => T0 + 10 });
    open.push(repo);
    const [pv] = await driver.exec("SELECT value FROM meta WHERE key = 'projection_version'");
    expect(Number(pv?.["value"])).toBe(PROJECTION_VERSION);
    expect(await repo.seenRanges("t1")).toMatchObject([{ start: 0, end: 300 }]);
    const t = await summary(repo);
    expect(t.legacySegment).toBe(2);
    expect(t.finishedAt).toBeUndefined();
  });
});

describe("the pages counted as read", () => {
  const unseen = (segment: number): AppEvent => ({
    type: "ReadingProgress",
    textId: "t1",
    segment,
    clozeAccuracy: null,
    lookupsPer100: 0,
    rangesRecorded: true,
    unseen: true,
  });

  it("are the pages recorded as seen; a page passed unseen counts once it is recorded as seen", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(progress(0));
    await repo.append(unseen(1));
    await repo.append(unseen(2));
    expect(await repo.readPages("t1")).toEqual([0]);
    await repo.append(progress(2, true));
    expect(await repo.readPages("t1")).toEqual([0, 2]);
    // Passed unseen again after it was read: it stays read.
    await repo.append(unseen(2));
    expect(await repo.readPages("t1")).toEqual([0, 2]);
  });

  it("start again after Mark as not read and are gone with the text", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append(progress(0, true));
    await repo.append({ type: "ReadingReset", textId: "t1" });
    expect(await repo.readPages("t1")).toEqual([]);
    await repo.append(progress(1, true));
    expect(await repo.readPages("t1")).toEqual([1]);
    await repo.append({ type: "TextDeleted", textId: "t1" });
    expect(await repo.readPages("t1")).toEqual([]);
  });

  it("are filled from the log when a 0.4.7 database opens on this version", async () => {
    const driver = await createNodeDriver();
    for (const step of MIGRATIONS.slice(0, 21)) for (const sql of step) await driver.exec(sql);
    await driver.exec("PRAGMA user_version = 21");
    const insert =
      "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,1)";
    const at = (n: number) => `${String(T0 + n).padStart(15, "0")}-00000-Z`;
    await driver.exec(insert, [
      "01JZZZZZZZZZZZZZZZZZZZZZZA",
      "Z",
      at(0),
      "TextImported",
      JSON.stringify(imported),
      T0,
    ]);
    await driver.exec(insert, [
      "01JZZZZZZZZZZZZZZZZZZZZZZB",
      "Z",
      at(1),
      "ReadingProgress",
      JSON.stringify(progress(0)),
      T0 + 1,
    ]);
    await driver.exec(insert, [
      "01JZZZZZZZZZZZZZZZZZZZZZZC",
      "Z",
      at(2),
      "ReadingProgress",
      JSON.stringify(unseen(1)),
      T0 + 2,
    ]);
    await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', '16')");
    const repo = await createRepository(driver, { deviceId: "d", now: () => T0 + 10 });
    open.push(repo);
    expect(await repo.readPages("t1")).toEqual([0]);
  });
});
