/**
 * A restore the browser kills. The real worker and the real sqlite-wasm run on a fake browser
 * storage that remembers its files after every write, and halfway each write. Each of those
 * moments is then opened by a new worker, as the next page does.
 */
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { inspectBackup, prepareImported } from "../backup.js";
import { createRepository } from "../repository.js";
import { createNodeDriver } from "../node.js";
import { type WebDriver, type WorkerLike, createWorkerDriver } from "./driver.js";
import type { WorkerRequest, WorkerResponse } from "./protocol.js";
import type { SqlRow } from "../driver-core.js";
import type { SqlValue } from "../types.js";

const WASM = new URL("../../node_modules/@sqlite.org/sqlite-wasm/dist/", import.meta.url);

// Node gets a build of sqlite-wasm without browser storage; this is the one browsers get.
vi.mock("@sqlite.org/sqlite-wasm", async () => {
  const init = (await import(new URL("index.mjs", WASM).href)) as {
    default: (opts: object) => Promise<unknown>;
  };
  const wasm = await WebAssembly.compile(await readFile(new URL("sqlite3.wasm", WASM)));
  return {
    default: () =>
      (
        init.default({
          instantiateWasm: (
            imports: WebAssembly.Imports,
            done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void,
          ) => {
            void WebAssembly.instantiate(wasm, imports).then((i) => done(i, wasm));
            return {};
          },
        }) as Promise<Sqlite3>
      ).then((sqlite3) => {
        // A test turns this on: the worker's memory is used up.
        const alloc = sqlite3.wasm.allocFromTypedArray.bind(sqlite3.wasm);
        sqlite3.wasm.allocFromTypedArray = (bytes) => {
          if (noMemory.on) throw new sqlite3.WasmAllocError("Allocation failed.");
          return alloc(bytes);
        };
        const exportDb = sqlite3.capi.sqlite3_js_db_export.bind(sqlite3.capi);
        sqlite3.capi.sqlite3_js_db_export = (db, schema) => {
          if (noMemory.onExport) throw new sqlite3.WasmAllocError("Allocation failed.");
          return exportDb(db, schema);
        };
        return sqlite3;
      }),
  };
});

type Sqlite3 = Awaited<ReturnType<typeof import("@sqlite.org/sqlite-wasm").default>>;
const noMemory = vi.hoisted(() => ({ on: false, onExport: false }));

/**
 * A restore here has about 700 moments, and opening one takes about 40 ms. The first and last 20
 * are all opened (the journal starts, the new data counts), and of the rest one in so many.
 */
const STEP = 11;

/** Every file of the storage: its path and what is in it. Contents are replaced, never changed. */
type Files = Map<string, Uint8Array>;

/** Fake browser storage (OPFS), as far as opfs-sahpool uses it. */
class Storage {
  /** Called with the files after each change, and with a write that is half done. */
  onChange: ((files: Files) => void) | null = null;
  /** Bytes all files together may hold. */
  quota = Infinity;

  constructor(readonly files: Files = new Map()) {}

  size(): number {
    return [...this.files.values()].reduce((n, f) => n + f.length, 0);
  }

  /**
   * Files this storage may change in place: made by it while nobody keeps snapshots, with room to
   * grow. Every other file is copied before a change, so a snapshot never changes.
   */
  private readonly own = new WeakSet<Uint8Array>();

  private put(path: string, at: number, bytes: Uint8Array): void {
    const old = this.files.get(path)!;
    const length = Math.max(old.length, at + bytes.length);
    if (length > old.length && this.size() - old.length + length > this.quota)
      throw new DOMException("No space", "QuotaExceededError");
    let next: Uint8Array;
    if (this.own.has(old) && old.buffer.byteLength >= length) {
      next = length === old.length ? old : new Uint8Array(old.buffer, 0, length);
    } else {
      const room = this.onChange ? length : Math.max(length, 2 * old.length, 1 << 16);
      next = new Uint8Array(new ArrayBuffer(room), 0, length);
      next.set(old);
    }
    next.set(bytes, at);
    if (!this.onChange) this.own.add(next);
    this.files.set(path, next);
    this.onChange?.(this.files);
  }

  private handle(path: string) {
    return {
      read: (into: ArrayBufferView, { at = 0 } = {}): number => {
        const part = this.files.get(path)!.subarray(at, at + into.byteLength);
        new Uint8Array(into.buffer, into.byteOffset, into.byteLength).set(part);
        return part.length;
      },
      write: (from: ArrayBufferView, { at = 0 } = {}): number => {
        const bytes = new Uint8Array(from.buffer, from.byteOffset, from.byteLength);
        if (this.onChange) this.put(path, at, bytes.subarray(0, bytes.length >> 1));
        this.put(path, at, bytes);
        return bytes.length;
      },
      truncate: (size: number): void => {
        const next = new Uint8Array(size);
        next.set(this.files.get(path)!.subarray(0, size));
        this.files.set(path, next);
        this.onChange?.(this.files);
      },
      getSize: () => this.files.get(path)!.length,
      flush: () => undefined,
      close: () => undefined,
    };
  }

  directory(path = ""): object {
    const entries = () =>
      [...this.files.keys()]
        .filter((f) => f.startsWith(`${path}/`) && !f.slice(path.length + 1).includes("/"))
        .map((f) => [f.slice(path.length + 1), this.file(f)] as const);
    return {
      getDirectoryHandle: (name: string) => Promise.resolve(this.directory(`${path}/${name}`)),
      getFileHandle: (name: string) => {
        const file = `${path}/${name}`;
        if (!this.files.has(file)) this.files.set(file, new Uint8Array());
        return Promise.resolve(this.file(file));
      },
      removeEntry: (name: string) => Promise.resolve(void this.files.delete(`${path}/${name}`)),
      async *values() {
        for (const [, f] of entries()) yield await Promise.resolve(f);
      },
      async *[Symbol.asyncIterator]() {
        for (const e of entries()) yield await Promise.resolve(e);
      },
    };
  }

  private file(path: string): object {
    return {
      kind: "file",
      getFile: () => Promise.resolve({ size: this.files.get(path)!.length }),
      createSyncAccessHandle: () => Promise.resolve(this.handle(path)),
    };
  }
}

/**
 * A page that opens this storage: a new worker (packages/db/src/web/worker.ts) and its driver.
 * Without storage the page has the worker's database in memory.
 */
async function openPage(storage: Storage | null): Promise<WebDriver> {
  const listeners: ((ev: { data: WorkerResponse }) => void)[] = [];
  const scope = {
    location: { href: "http://localhost/worker.js" },
    postMessage: (data: WorkerResponse) => listeners.forEach((l) => l({ data })),
    onmessage: null as ((ev: { data: WorkerRequest }) => void) | null,
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("location", scope.location);
  vi.stubGlobal("navigator", {
    storage: {
      getDirectory: () =>
        storage ? Promise.resolve(storage.directory()) : Promise.reject(new Error("no storage")),
    },
  });
  vi.resetModules();
  await import("./worker.js");
  const worker: WorkerLike = {
    // Structured clone, like a real worker boundary, with what the page hands over.
    postMessage: (data, transfer) =>
      scope.onmessage!({ data: structuredClone(data, transfer ? { transfer } : {}) }),
    addEventListener(type: string, fn: never) {
      if (type === "message") listeners.push(fn);
    },
    terminate() {},
  };
  const driver = await createWorkerDriver(worker, "t");
  expect(driver.persistent).toBe(storage !== null);
  return driver;
}

/** What tells one database from another, after SQLite has checked every page of it. */
async function contents(driver: WebDriver): Promise<string> {
  expect(await driver.exec("PRAGMA integrity_check")).toEqual([{ integrity_check: "ok" }]);
  const meta = await driver.exec(
    "SELECT key, value FROM meta WHERE key IN ('device_id', 'projection_version') ORDER BY key",
  );
  const events = await driver.exec("SELECT id, device_id, payload FROM events ORDER BY id");
  const blobs = await driver.exec("SELECT id, length(bytes) AS n FROM blobs ORDER BY id");
  return JSON.stringify({ meta, events, blobs });
}

/** A backup file with `events` settings and an image of `kb` kB in it. */
async function backup(events: number, kb: number, before?: string): Promise<Uint8Array> {
  const driver = await createNodeDriver();
  if (before) await driver.exec(before);
  const repo = await createRepository(driver);
  for (let i = 0; i < events; i++)
    await repo.append({ type: "SettingChanged", key: `backup-${i}`, value: "x".repeat(300) });
  await repo.putBlob(new Uint8Array(kb * 1024).fill(7), "image/webp");
  const file = `${await mkdtemp(`${tmpdir()}/vuurtoren-r-`)}/b.sqlite`;
  await driver.exec(`VACUUM INTO '${file}'`);
  return new Uint8Array(await readFile(file));
}

/** A storage with a saved database in it, as a closed page leaves it. */
async function savedStorage(): Promise<{ files: Files; before: string }> {
  const storage = new Storage();
  const driver = await openPage(storage);
  const repo = await createRepository(driver);
  for (let i = 0; i < 40; i++)
    await repo.append({ type: "SettingChanged", key: `saved-${i}`, value: "y".repeat(300) });
  await repo.putBlob(new Uint8Array(60 * 1024).fill(9), "image/webp");
  return { files: new Map(storage.files), before: await contents(driver) };
}

beforeAll(() => {
  // What the library asks for before it uses the browser's storage.
  vi.stubGlobal("FileSystemHandle", class {});
  vi.stubGlobal("FileSystemDirectoryHandle", class {});
  vi.stubGlobal(
    "FileSystemFileHandle",
    class {
      createSyncAccessHandle() {}
    },
  );
  return () => vi.unstubAllGlobals();
});

describe("a restore the browser kills", () => {
  let saved: { files: Files; before: string };
  beforeAll(async () => {
    saved = await savedStorage();
  });

  /** Restore `bytes` over the saved data, and open every moment of it in a new page. */
  async function killedAnywhere(bytes: Uint8Array, prepare?: string): Promise<void> {
    const storage = new Storage(new Map(saved.files));
    const driver = await openPage(storage);
    if (prepare) await driver.exec(prepare);
    const moments: Files[] = [];
    storage.onChange = (files) => moments.push(new Map(files));
    await driver.importFile(bytes);
    storage.onChange = null;
    const after = await contents(driver);
    expect(after).not.toBe(saved.before);

    const found: string[] = [];
    for (const files of moments.filter(
      (_, i) => i < 20 || i >= moments.length - 20 || i % STEP === 0,
    )) {
      const opened = await openPage(new Storage(files)).then(contents).catch(String);
      found.push(
        opened === saved.before
          ? "old"
          : opened === after
            ? "new"
            : opened.startsWith("{")
              ? "mixed"
              : opened,
      );
    }
    // First the old data, then the new, and never back.
    const inOrder = found.filter((f, i) => f !== found[i - 1]);
    expect(inOrder).toEqual(["old", "new"]);
  }

  it("opens the whole old or the whole new database (a bigger backup)", async () => {
    await killedAnywhere(await backup(80, 120));
  }, 120_000);

  it("opens the whole old or the whole new database (a smaller backup)", async () => {
    await killedAnywhere(await backup(3, 4));
  }, 120_000);

  it("opens the whole old or the whole new database (more data than fits in memory)", async () => {
    // With a small cache SQLite writes to the saved file long before the end.
    await killedAnywhere(await backup(80, 120), "PRAGMA cache_size = 10");
  }, 120_000);

  it("opens the whole old or the whole new database (a backup with small pages)", async () => {
    // The saved database has the library's 8192-byte pages, the other backups 4096.
    await killedAnywhere(await backup(20, 40, "PRAGMA page_size = 1024"));
  }, 120_000);

  it("leaves the saved data when there is no space for the backup, and says what to do", async () => {
    const storage = new Storage(new Map(saved.files));
    const driver = await openPage(storage);
    // Enough for a small backup, not for the old data and this one.
    storage.quota = storage.size() + 100 * 1024;
    await expect(driver.importFile(await backup(80, 120))).rejects.toThrow(
      "The backup could not be restored on this device. Your data has not changed. Free some space on the device and restore the backup again.",
    );
    expect(await contents(driver)).toBe(saved.before);
    // Still writable here once there is space, and the next page finds the same data.
    storage.quota = Infinity;
    await driver.exec("INSERT INTO meta (key, value) VALUES ('still', '1')");
    const next = await openPage(new Storage(new Map(storage.files)));
    expect(await next.exec("SELECT value FROM meta WHERE key = 'still'")).toEqual([{ value: "1" }]);
    expect(await contents(next)).toBe(saved.before);
  });

  it("writes nothing over the saved data for a backup that fails the checks", async () => {
    const storage = new Storage(new Map(saved.files));
    const driver = await openPage(storage);
    const good = await backup(80, 120);
    const noEvents = await createNodeDriver();
    await noEvents.exec("CREATE TABLE meta (key, value); PRAGMA user_version = 1");
    const file = `${await mkdtemp(`${tmpdir()}/vuurtoren-r-`)}/b.sqlite`;
    await noEvents.exec(`VACUUM INTO '${file}'`);
    let writes = 0;
    storage.onChange = () => writes++;
    await expect(driver.importFile(good.slice(0, good.length >> 1))).rejects.toThrow();
    await expect(driver.importFile(new Uint8Array(await readFile(file)))).rejects.toThrow(
      /not a Vuurtoren backup/,
    );
    expect(writes).toBe(0);
    expect(await contents(driver)).toBe(saved.before);
  });

  it("takes a backup in WAL mode", async () => {
    const bytes = await backup(5, 4);
    bytes.set([2, 2], 18);
    const driver = await openPage(new Storage(new Map(saved.files)));
    await driver.importFile(bytes);
    expect(await driver.exec("SELECT count(*) AS n FROM events")).toEqual([{ n: 5 }]);
  });

  it("says so in plain words when the memory runs out, and keeps the data", async () => {
    const driver = await openPage(new Storage(new Map(saved.files)));
    noMemory.on = true;
    try {
      await expect(driver.importFile(await backup(5, 4))).rejects.toThrow(
        "There is not enough memory to restore this backup. Your data has not changed. Close other tabs and apps, and restore the backup again.",
      );
    } finally {
      noMemory.on = false;
    }
    expect(await contents(driver)).toBe(saved.before);
  });

  it("restores a backup with other pages into the database in memory (no storage)", async () => {
    for (const pages of [1024, 4096, 16384]) {
      const driver = await openPage(null);
      await createRepository(driver);
      await driver.importFile(await backup(5, 4, `PRAGMA page_size = ${pages}`));
      expect(await driver.exec("SELECT count(*) AS n FROM events")).toEqual([{ n: 5 }]);
      expect(await driver.exec("PRAGMA integrity_check")).toEqual([{ integrity_check: "ok" }]);
    }
  });

  it("hands the backup to the worker without a copy", async () => {
    const driver = await openPage(new Storage(new Map(saved.files)));
    const bytes = await backup(5, 4);
    await driver.importFile(bytes);
    expect(bytes.byteLength).toBe(0);
  });

  it("says so in plain words when the memory runs out in the database in memory", async () => {
    const driver = await openPage(null);
    await createRepository(driver);
    noMemory.onExport = true;
    try {
      await expect(driver.importFile(await backup(5, 4))).rejects.toThrow(
        "There is not enough memory to restore this backup. Your data has not changed. Close other tabs and apps, and restore the backup again.",
      );
    } finally {
      noMemory.onExport = false;
    }
  });

  it("takes at most 3 times as long as the restore before this one (8 MB)", async () => {
    // The restore of v0.4.1: the backup written over the saved file, then opened and checked.
    // Both run on this storage in memory, so this measures SQLite's work, and both took about
    // 40 ms here (medians of 5). In Chromium each write to the browser's storage costs more, and
    // a restore there took about 5 times as long as before.
    const sqlite3 = await (await import("@sqlite.org/sqlite-wasm")).default();
    const bytes = await backup((8 * 1024 * 1024) / 1300, 1024);
    const before = async (): Promise<number> => {
      const storage = new Storage(new Map(saved.files));
      vi.stubGlobal("navigator", {
        storage: { getDirectory: () => Promise.resolve(storage.directory()) },
      });
      const pool = await sqlite3.installOpfsSAHPoolVfs({ name: "opfs-sahpool-t" });
      let db = new pool.OpfsSAHPoolDb("/t.sqlite3");
      const t0 = performance.now();
      pool.exportFile("/t.sqlite3");
      db.close();
      await pool.importDb("/t.sqlite3", bytes);
      db = new pool.OpfsSAHPoolDb("/t.sqlite3");
      const sync = {
        exec: (sql: string, bind: readonly SqlValue[] = []) =>
          db.exec({
            sql,
            bind: [...bind],
            rowMode: "object",
            returnValue: "resultRows",
          }) as SqlRow[],
        close: () => db.close(),
      };
      inspectBackup(sync);
      prepareImported(sync);
      const ms = performance.now() - t0;
      db.close();
      await pool.removeVfs();
      return ms;
    };
    const now = async (): Promise<number> => {
      const driver = await openPage(new Storage(new Map(saved.files)));
      const copy = bytes.slice();
      const t0 = performance.now();
      await driver.importFile(copy);
      return performance.now() - t0;
    };
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1]!;
    const old: number[] = [];
    const ours: number[] = [];
    for (let i = 0; i < 5; i++) {
      old.push(await before());
      ours.push(await now());
    }
    expect(median(ours)).toBeLessThan(3 * median(old));
  }, 120_000);
});
