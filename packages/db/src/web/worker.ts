/**
 * Dedicated worker hosting sqlite-wasm. Opens an OPFS database via the opfs-sahpool VFS
 * (needs no COOP/COEP headers); in a browser without storage, uses an in-memory database.
 */
import sqlite3InitModule, {
  type Database,
  type SqlValue as WasmValue,
} from "@sqlite.org/sqlite-wasm";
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

/** Open an in-memory database from serialized bytes (or empty). */
function memoryDb(sqlite3: Sqlite3, bytes?: Uint8Array): Database {
  const db = new sqlite3.oo1.DB(":memory:", "c");
  if (bytes) {
    const p = sqlite3.wasm.allocFromTypedArray(bytes);
    const flags =
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
    const rc = sqlite3.capi.sqlite3_deserialize(
      db.pointer as number,
      "main",
      p,
      bytes.length,
      bytes.length,
      flags,
    );
    if (rc !== 0) throw new Error(`Could not load the backup (SQLite error ${rc}).`);
  }
  return db;
}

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
  let current = memoryDb(sqlite3);
  return {
    db: wrap(current),
    persistent: false,
    exportFile: () => sqlite3.capi.sqlite3_js_db_export(current.pointer as number),
    importFile: (bytes) => {
      current = memoryDb(sqlite3, bytes);
      return Promise.resolve(wrap(current));
    },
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
        const openDb = (): SyncDb => wrap(new pool.OpfsSAHPoolDb(path));
        return {
          db: openDb(),
          persistent: true,
          exportFile: () => pool.exportFile(path),
          importFile: async (bytes) => {
            await pool.importDb(path, bytes);
            return openDb();
          },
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
