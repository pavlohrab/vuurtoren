/** The route's events: moving on, a lighthouse reached and its sheet seen (spec S37, S38, 5.1). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { prepareImported } from "./backup.js";
import { createNodeDriver, createNodeSyncDb } from "./node.js";
import { PROJECTION_VERSION, type VuurtorenRepository, createRepository } from "./repository.js";
import { type AppEvent, type SyncEvent, canApply, eventVersion } from "./types.js";

const T1 = Date.UTC(2026, 11, 14, 9);
const T2 = T1 + 86_400_000;
const NOW = T2 + 86_400_000;

type Stop = "A1" | "A2" | "B1" | "B2";

const moved = (from: Stop, to: Stop, at: number, lang = "nl"): AppEvent => ({
  type: "RouteMovedOn",
  lang,
  from,
  to,
  at,
});
const reached = (stop: Stop, at: number, lang = "nl"): AppEvent => ({
  type: "RouteStopReached",
  lang,
  stop,
  at,
});
const sheetSeen = (stop: Stop, at: number, lang = "nl"): AppEvent => ({
  type: "RouteStopSheetSeen",
  lang,
  stop,
  at,
});

/** A repository whose clock stands at NOW and goes on 1 ms per read. */
async function memRepo(deviceId: string) {
  let t = NOW;
  return createRepository(await createNodeDriver(), { deviceId, now: () => t++ });
}

/** An event of device `dev`, `n` ms after T1. Ids and clocks follow `n`. */
const from = (n: number, event: AppEvent, dev = "Z"): SyncEvent => ({
  id: `01JZZZZZZZZZZZZZZZZZZZZ${String(n).padStart(3, "0")}`,
  deviceId: dev,
  hlc: `${String(T1 + n).padStart(15, "0")}-00000-${dev}`,
  createdAt: T1 + n,
  v: eventVersion(event),
  event,
});

const route = async (repo: VuurtorenRepository, lang = "nl") => ({
  moves: await repo.routeMoves(lang),
  reached: await repo.routeReached(lang),
  sheets: [...(await repo.routeSheetsSeen(lang))].sort(),
});

/** Both devices take in each other's log. */
async function sync(a: VuurtorenRepository, b: VuurtorenRepository) {
  await a.importEvents(await b.exportEvents());
  await b.importEvents(await a.exportEvents());
}

/** The route of both, live and after a rebuild. */
async function both(a: VuurtorenRepository, b: VuurtorenRepository) {
  const out = [await route(a), await route(b)];
  await a.rebuild();
  await b.rebuild();
  return [...out, await route(a), await route(b)];
}

describe("the route's events", () => {
  it("moves of two devices give one list, in the same order, on both", async () => {
    const [a, b] = [await memRepo("a"), await memRepo("b")];
    await a.append(moved("A2", "B1", T2));
    await b.append(moved("A1", "A2", T1));
    // The same moment on both.
    await a.append(moved("B1", "B2", T2 + 1));
    await b.append(moved("A2", "B1", T2 + 1));
    await sync(a, b);
    const all = await both(a, b);
    expect(all[0]!.moves.slice(0, 2)).toEqual([
      { from: "A1", to: "A2", at: T1 },
      { from: "A2", to: "B1", at: T2 },
    ]);
    expect(all[0]!.moves).toHaveLength(4);
    for (const r of all) expect(r).toEqual(all[0]);
  });

  it("moves come by their time, and by id at the same time, however they were written", async () => {
    // The clock order is the order here. It is not the order of the ids, nor of the times.
    const ids = [1, 9, 8];
    const steps = [moved("B1", "B2", T2), moved("A2", "B1", T1 + 5), moved("A1", "A2", T1 + 5)];
    const log = steps.map((e, i) => ({ ...from(i + 1, e), id: from(ids[i]!, e).id }));
    const repo = await memRepo("d");
    await repo.importEvents(log);
    const wanted = ["A1", "A2", "B1"];
    expect((await repo.routeMoves("nl")).map((m) => m.from)).toEqual(wanted);
    await repo.rebuild();
    expect((await repo.routeMoves("nl")).map((m) => m.from)).toEqual(wanted);
  });

  it("a rebuild takes out what no event wrote", async () => {
    const driver = await createNodeDriver();
    const repo = await createRepository(driver, { deviceId: "d", now: () => NOW });
    await repo.append(moved("A1", "A2", T1));
    const right = await route(repo);
    await driver.exec("INSERT INTO route_moves VALUES ('x', 'nl', 'A2', 'B1', 1)");
    await driver.exec("INSERT INTO route_reached VALUES ('nl', 'B1', 1)");
    await driver.exec("INSERT INTO route_sheets VALUES ('nl', 'B1')");
    expect(await route(repo)).toMatchObject({ reached: { B1: 1 }, sheets: ["B1"] });
    await repo.rebuild();
    expect(await route(repo)).toEqual(right);
  });

  it("a lighthouse keeps its earliest time, whatever arrives first", async () => {
    const events = [from(1, reached("A2", T2)), from(2, reached("A2", T1), "Y")];
    for (const order of [events, [...events].reverse()]) {
      const repo = await memRepo("d");
      // One by one, and each a second time.
      for (const e of [...order, ...order]) await repo.importEvents([e]);
      expect((await route(repo)).reached).toEqual({ A2: T1 });
      await repo.rebuild();
      expect((await route(repo)).reached).toEqual({ A2: T1 });
    }
  });

  it("reached on one device stays reached after the other device writes", async () => {
    const [a, b] = [await memRepo("a"), await memRepo("b")];
    await a.append(reached("A2", T1));
    await b.append(reached("A2", T2));
    await sync(a, b);
    for (const r of await both(a, b)) expect(r.reached).toEqual({ A2: T1 });
  });

  it("a seen sheet stays seen on both devices", async () => {
    const [a, b] = [await memRepo("a"), await memRepo("b")];
    await a.append(sheetSeen("A2", T1));
    await b.append(sheetSeen("A2", T2));
    await b.append(sheetSeen("B1", T2));
    await sync(a, b);
    for (const r of await both(a, b)) expect(r.sheets).toEqual(["A2", "B1"]);
  });

  it("each language has its own route", async () => {
    const repo = await memRepo("d");
    await repo.appendAll([
      moved("A1", "A2", T1),
      reached("A1", T1),
      sheetSeen("A1", T1),
      reached("A1", T2, "de"),
    ]);
    expect(await route(repo, "de")).toEqual({ moves: [], reached: { A1: T2 }, sheets: [] });
    expect((await route(repo)).reached).toEqual({ A1: T1 });
  });

  it("an unknown level or a broken field is left out and stops nothing", async () => {
    const good = [moved("A1", "A2", T1), reached("A1", T1), sheetSeen("A1", T1)];
    const broken = good.flatMap((e) =>
      [
        { lang: undefined },
        { lang: { no: "text" } },
        { at: undefined },
        { at: "soon" },
        { at: null },
        ...("stop" in e
          ? [{ stop: "C1" }, { stop: undefined }, { stop: 2 }]
          : [{ to: "C1" }, { to: undefined }, { from: "C1" }, { from: {} }]),
      ].map((field) => ({ ...e, ...field }) as unknown as AppEvent),
    );
    const log = [...broken, ...good].map((e, i) => from(i + 1, e));
    const repo = await memRepo("d");
    // In clock order, so applied as they come.
    await expect(repo.importEvents(log)).resolves.toMatchObject({ invalid: 0, failed: [] });
    const wanted = {
      moves: [{ from: "A1", to: "A2", at: T1 }],
      reached: { A1: T1 },
      sheets: ["A1"],
    };
    expect(await route(repo)).toEqual(wanted);
    await repo.rebuild();
    expect(await route(repo)).toEqual(wanted);
    expect(await repo.eventCount()).toBe(log.length);
  });

  it("a restored backup has the route", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vuurtoren-route-"));
    try {
      const file = join(dir, "vuurtoren.sqlite");
      const driver = await createNodeDriver(file);
      const repo = await createRepository(driver, { deviceId: "oldoldoldold", now: () => NOW });
      await repo.appendAll([moved("A1", "A2", T1), reached("A1", T1), sheetSeen("A1", T1)]);
      const wanted = await route(repo);
      await driver.close();
      const db = createNodeSyncDb(file);
      prepareImported(db, "newnewnewnew");
      db.close();
      const restored = await createRepository(await createNodeDriver(file));
      expect(await route(restored)).toEqual(wanted);
      await restored.rebuild();
      expect(await route(restored)).toEqual(wanted);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an older app keeps them without applying them", () => {
    for (const t of ["RouteMovedOn", "RouteStopReached", "RouteStopSheetSeen"]) {
      expect(canApply(t, 1)).toBe(true);
      expect(canApply(t, 2)).toBe(false);
    }
  });

  it("the projection version is 25", () => expect(PROJECTION_VERSION).toBe(25));
});
