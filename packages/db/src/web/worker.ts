/**
 * Dedicated worker hosting sqlite-wasm. Opens an OPFS database via the opfs-sahpool VFS
 * (needs no COOP/COEP headers); in a browser without storage, uses an in-memory database.
 */
import sqlite3InitModule, {
  type Database,
  type SqlValue as WasmValue,
} from "@sqlite.org/sqlite-wasm";
import { BackupError } from "../backup.js";
import type { SqlRow, SyncDb } from "../driver-core.js";
import type { SqlValue } from "../types.js";
import { openOnce } from "./open.js";
import {
  type OpenedDb,
  type WorkerRequest,
  collectTransferables,
  createRequestHandler,
} from "./protocol.js";

/** Adapt an oo1 database to the shared `SyncDb` interface. */
function wrap(db: Database): SyncDb {
  return {
    exec(sql: string, params: readonly SqlValue[] = []): SqlRow[] {
      return db.exec({
        sql,
        ...(params.length > 0 ? { bind: [...params] as WasmValue[] } : {}),
        rowMode: "object",
        returnValue: "resultRows",
      }) as SqlRow[];
    },
    close: () => db.close(),
  };
}

/** Run `step`, which takes memory; when there is none, say so in the person's words. */
function noMemory<T>(sqlite3: Sqlite3, step: () => T): T {
  try {
    return step();
  } catch (e) {
    const out =
      e instanceof sqlite3.WasmAllocError ||
      e instanceof RangeError ||
      (e instanceof sqlite3.SQLite3Error && /SQLITE_NOMEM/.test(e.message));
    throw out ? new BackupError(NO_MEMORY) : e;
  }
}

/** Put a database file into `db`, which is in memory, in place of what it holds. */
function load(sqlite3: Sqlite3, db: Database, bytes: Uint8Array): void {
  const { capi, wasm } = sqlite3;
  const p = noMemory(sqlite3, () => wasm.allocFromTypedArray(bytes));
  // Out of WAL mode, which a database in memory does not have.
  wasm.heap8u().set([1, 1], Number(p) + 18);
  const rc = capi.sqlite3_deserialize(
    db.pointer as number,
    "main",
    p,
    bytes.length,
    bytes.length,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
  );
  if (rc === capi.SQLITE_NOMEM) throw new BackupError(NO_MEMORY);
  if (rc !== 0) throw new Error(`Could not load the backup (SQLite error ${rc}).`);
}

/** A backup file opened in memory, apart from the saved database. */
function openBackup(sqlite3: Sqlite3, bytes: Uint8Array): Database {
  const db = new sqlite3.oo1.DB(":memory:", "c");
  try {
    load(sqlite3, db, bytes);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/**
 * Replace everything in `live` with a backup. The backup is checked and prepared in memory, and
 * then copied over in one SQLite transaction (the backup API, which VACUUM uses too). SQLite
 * writes the old pages to its journal before it changes them, so after a kill the next open of
 * the same file, also by an older version of the app, puts the old data back.
 */
function restore(
  sqlite3: Sqlite3,
  live: Database,
  bytes: Uint8Array,
  prepare: (backup: SyncDb) => void,
): void {
  const { capi } = sqlite3;
  const backup = openBackup(sqlite3, bytes);
  try {
    prepare(wrap(backup));
    // No saved database (no storage in this browser): the one in memory takes the backup as it
    // is. A copy would need the same page size, which a database in memory cannot change.
    if (!capi.sqlite3_db_filename(live.pointer as number, "main")) {
      const prepared = noMemory(sqlite3, () => capi.sqlite3_js_db_export(backup.pointer as number));
      load(sqlite3, live, prepared);
      return;
    }
    const copy = capi.sqlite3_backup_init(live, "main", backup, "main");
    if (!copy) throw new Error(capi.sqlite3_errmsg(live));
    const rc = capi.sqlite3_backup_step(copy, -1);
    capi.sqlite3_backup_finish(copy);
    if (rc === capi.SQLITE_IOERR || rc === capi.SQLITE_FULL) throw new BackupError(NO_SPACE);
    if (rc === capi.SQLITE_NOMEM) throw new BackupError(NO_MEMORY);
    if (rc !== capi.SQLITE_DONE) {
      throw new Error(`Could not restore the backup (SQLite error ${rc}).`);
    }
  } finally {
    backup.close();
  }
}

/** A write failed. The browser does not say why, and no space is the cause a person can fix. */
const NO_SPACE =
  "The backup could not be restored on this device. Your data has not changed. Free some space on the device and restore the backup again.";

const NO_MEMORY =
  "There is not enough memory to restore this backup. Your data has not changed. Close other tabs and apps, and restore the backup again.";

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;

/** Bytes of a pool file before the data: a file this size or smaller holds nothing. */
const POOL_HEADER = 4096;

/** Has the pool a file with data in it? (No storage, or no pool yet: no.) */
async function hasSaved(pool: string): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory();
    const files = await (await root.getDirectoryHandle(`.${pool}`)).getDirectoryHandle(".opaque");
    for await (const f of files.values()) {
      if (f.kind === "file" && (await f.getFile()).size > POOL_HEADER) return true;
    }
  } catch {
    // Nothing saved here.
  }
  return false;
}

/** Degraded mode: the driver says `persistent: false` and the shell shows that data is not saved. */
function openInMemory(sqlite3: Sqlite3, cause: unknown): OpenedDb {
  // The warning keeps the cause for bug reports.
  console.warn("[@app/db] OPFS unavailable, using in-memory database:", cause);
  const db = new sqlite3.oo1.DB(":memory:", "c");
  return {
    db: wrap(db),
    persistent: false,
    exportFile: () => sqlite3.capi.sqlite3_js_db_export(db.pointer as number),
    restore: (bytes, prepare) => restore(sqlite3, db, bytes, prepare),
  };
}

let loading: Promise<Sqlite3> | null = null;

async function open(name: string): Promise<OpenedDb> {
  const sqlite3 = await (loading ??= sqlite3InitModule());
  return openOnce(
    {
      install: (opts) => sqlite3.installOpfsSAHPoolVfs(opts),
      hasSaved,
      use: (pool) => {
        const path = `/${name}.sqlite3`;
        const db = new pool.OpfsSAHPoolDb(path);
        return {
          db: wrap(db),
          persistent: true,
          exportFile: () => pool.exportFile(path),
          restore: (bytes, prepare) => restore(sqlite3, db, bytes, prepare),
        };
      },
      memory: (cause) => openInMemory(sqlite3, cause),
    },
    name,
  );
}

const handle = createRequestHandler(open);
const scope = self as unknown as {
  postMessage(msg: unknown, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
};
scope.onmessage = (ev) => {
  void handle(ev.data).then((res) =>
    scope.postMessage(res, res.ok ? collectTransferables(res.result) : []),
  );
};
