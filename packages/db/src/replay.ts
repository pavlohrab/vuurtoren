/**
 * The replay of the whole log into empty projection tables. It runs where the database is: in the
 * browser inside the database worker (web/protocol.ts), in the computer and phone app here, with
 * the writes sent in batches (`SqlDriver.execMany`). One message for each statement took most of
 * the time of a long log.
 */
import { type EventContext, applyOne } from "./projections.js";
import { PROJECTION_TABLES } from "./schema.js";
import { StudyFacts, writeStudyTables } from "./studyTables.js";
import type { AppEvent, Replayed, SqlDriver, SqlValue, SyncEvent } from "./types.js";

/** A row of `events`. */
export const toSync = (r: Record<string, SqlValue>): SyncEvent => ({
  id: String(r["id"]),
  deviceId: String(r["device_id"]),
  hlc: String(r["hlc"]),
  createdAt: Number(r["created_at"]),
  v: Number(r["v"] ?? 1),
  event: JSON.parse(String(r["payload"])) as AppEvent,
});

const contextOf = (e: SyncEvent): EventContext => ({
  id: e.id,
  hlc: e.hlc,
  createdAt: e.createdAt,
  v: e.v,
  event: e.event,
});

/**
 * Back to `savepoint` after `err`. A full disk can end the whole transaction, and the savepoint
 * with it: then `err` is thrown, the reason of it all.
 */
async function rollbackTo(driver: SqlDriver, savepoint: string, err: unknown): Promise<void> {
  try {
    await driver.exec(`ROLLBACK TO ${savepoint}`);
  } catch {
    throw err;
  }
}

/**
 * Apply one event inside a savepoint: when a projection throws, what it wrote so far is
 * undone and the reason returned. The event itself stays in the log. `flush` sends the writes a
 * `batched` driver still holds.
 */
export async function applyGuarded(
  driver: SqlDriver,
  e: SyncEvent,
  facts: StudyFacts,
  flush: () => Promise<unknown> = () => Promise.resolve(),
): Promise<string | null> {
  const before = facts.list.length;
  await driver.exec("SAVEPOINT apply_event");
  try {
    await applyOne(driver, contextOf(e), facts);
    await driver.exec("RELEASE apply_event");
    return null;
  } catch (thrown) {
    // A write that waited may have failed before this.
    const err: unknown = await flush().then(
      () => thrown,
      (earlier: unknown) => earlier,
    );
    facts.list.length = before;
    await rollbackTo(driver, "apply_event", err);
    await driver.exec("RELEASE apply_event");
    return err instanceof Error ? err.message : String(err);
  }
}

/** A batch goes when it has this many statements, or this many characters. */
const BATCH = 500;
const BATCH_CHARS = 1_000_000;

const WRITES = /^\s*(INSERT|UPDATE|DELETE)\b(?![^]*\bRETURNING\b)/i;

/**
 * `driver` with its writes kept back until something is read, and then sent with it. The error of
 * a write comes with that later call, so only for work that is undone as a whole, or for one event
 * in its savepoint: its RELEASE sends the last writes.
 */
function batched(
  driver: SqlDriver,
  many: NonNullable<SqlDriver["execMany"]>,
): { driver: SqlDriver; flush: () => Promise<Record<string, SqlValue>[]> } {
  let list: Parameters<typeof many>[0][number][] = [];
  let chars = 0;
  const flush = () => {
    const now = list;
    list = [];
    chars = 0;
    return now.length > 0 ? many(now) : Promise.resolve([]);
  };
  return {
    flush,
    driver: {
      ...driver,
      exec: async (sql, params = []) => {
        list.push([sql, params]);
        for (const p of params) if (typeof p === "string") chars += p.length;
        const wait = WRITES.test(sql) && list.length < BATCH && chars < BATCH_CHARS;
        return wait ? [] : flush();
      },
    },
  };
}

/**
 * Clear the projections and apply the whole log again, in clock order across devices. Run
 * inside a transaction. The fast way first; when an event throws, once more with each event
 * guarded, so one event a projection cannot apply does not stop the others. With `counted` it also
 * says how many statements each event took.
 */
export async function replayLog(driver: SqlDriver, counted: boolean): Promise<Replayed> {
  const pass = async (guarded: boolean): Promise<Replayed> => {
    // A batch that fails does not say at which statement, so the count of a guarded event needs
    // them one by one.
    const many = guarded && counted ? undefined : driver.execMany;
    const batch = many && batched(driver, many);
    const to = batch?.driver ?? driver;
    let execs = 0;
    const db: SqlDriver = counted
      ? {
          ...to,
          exec: (sql, params) => {
            execs += 1;
            return to.exec(sql, params);
          },
        }
      : to;
    const failed: Replayed["failed"] = [];
    const counts: Replayed["counts"] = [];
    for (const t of PROJECTION_TABLES) await db.exec(`DELETE FROM ${t}`);
    await db.exec("DELETE FROM meta WHERE key LIKE 'snapshot:%'");
    await db.exec("DELETE FROM meta WHERE key = 'replay_pending'");
    const facts = new StudyFacts();
    for (const r of await db.exec("SELECT * FROM events ORDER BY hlc, id")) {
      const e = toSync(r);
      const before = execs;
      if (!guarded) await applyOne(db, contextOf(e), facts);
      else {
        const error = await applyGuarded(db, e, facts, batch?.flush);
        if (error !== null) failed.push({ id: e.id, error });
      }
      if (counted) counts.push([e.event.type, execs - before]);
    }
    await writeStudyTables(db, facts);
    await batch?.flush();
    return { failed, counts };
  };
  await driver.exec("SAVEPOINT replay");
  try {
    const done = await pass(false);
    await driver.exec("RELEASE replay");
    return done;
  } catch (err) {
    await rollbackTo(driver, "replay", err);
    const done = await pass(true);
    await driver.exec("RELEASE replay");
    return done;
  }
}
