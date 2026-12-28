/**
 * Pieces shared by every driver: a synchronous-engine interface, the generic transaction
 * logic that turns an `exec` function into a full `SqlDriver`, and chunked inserts.
 */
import type { SqlDriver, SqlValue } from "./types.js";

export type SqlRow = Record<string, SqlValue>;

/** A synchronous SQLite handle (node:sqlite, or sqlite-wasm inside the worker). */
export interface SyncDb {
  exec(sql: string, params?: readonly SqlValue[]): SqlRow[];
  close(): void;
}

/**
 * Build a `SqlDriver` from a raw exec/close pair. `transaction` issues BEGIN/COMMIT and
 * ROLLBACK on throw. Nested calls join the outer transaction. Callers must not run
 * concurrent transactions on one driver (the repository runs each write alone).
 * `extra` properties are merged onto the driver (e.g. `persistent`).
 */
export function makeDriver(
  exec: SqlDriver["exec"],
  close: () => Promise<void>,
  extra: object = {},
): SqlDriver {
  let depth = 0;
  return {
    exec,
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      if (depth > 0) return fn();
      await exec("BEGIN IMMEDIATE");
      depth++;
      try {
        const result = await fn();
        await exec("COMMIT");
        return result;
      } catch (err) {
        await exec("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        depth--;
      }
    },
    close,
    ...extra,
  };
}

/**
 * The columns of many rows, read as one JSON text: thousands of rows take long to come over from
 * the database worker one by one. `columns` and `order` are SQL; `from` starts at FROM.
 */
export async function packedRows(
  driver: SqlDriver,
  columns: string,
  order: string,
  from: string,
  params: readonly SqlValue[],
): Promise<unknown[][]> {
  const [row] = await driver.exec(
    `SELECT json_group_array(json_array(${columns}) ORDER BY ${order}) AS list ${from}`,
    params,
  );
  return JSON.parse(String(row?.["list"] ?? "[]")) as unknown[][];
}

/** The page let go of the database: a write that was under way did not arrive. */
export class DatabaseTerminatedError extends Error {
  override readonly name = "DatabaseTerminatedError";
  constructor() {
    super("Driver terminated");
  }
}

/** Wrap a synchronous engine as an async driver. */
export function driverFromSync(db: SyncDb): SqlDriver {
  return makeDriver(
    (sql, params) => {
      try {
        return Promise.resolve(db.exec(sql, params));
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    },
    () => {
      db.close();
      return Promise.resolve();
    },
  );
}

const INSERT_CHUNK = 100;

/** Multi-row INSERT in chunks (keeps worker round trips low for big Anki snapshots). */
export async function insertMany(
  driver: SqlDriver,
  head: string,
  cols: number,
  rows: readonly SqlValue[][],
): Promise<void> {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK);
    const ph = `(${Array(cols).fill("?").join(",")})`;
    await driver.exec(`${head} VALUES ${Array(chunk.length).fill(ph).join(",")}`, chunk.flat());
  }
}
