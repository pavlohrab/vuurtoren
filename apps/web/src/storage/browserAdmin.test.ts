/** A restore while a sync runs: nothing of the old session reaches the restored data. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type SqlDriver, createRepository, openVault, prepareImported, syncOnce } from "@app/db";
import { createNodeDriver, createNodeSyncDb } from "@app/db/node";
import { LIGHT_ARGON2, memoryStore } from "@app/db/testing";
import { createBrowserAdmin } from "./browserAdmin.js";

/** A database file with the restore of the browser worker (and of the desktop app). */
async function fileDriver(file: string) {
  let db = await createNodeDriver(file);
  let dead = false;
  const alive = () => {
    if (dead) throw new Error("Driver terminated");
    return db;
  };
  const driver: SqlDriver & {
    exportFile(): Promise<Uint8Array>;
    importFile(bytes: Uint8Array): Promise<void>;
    terminate(): void;
  } = {
    exec: (sql, params) => alive().exec(sql, params),
    transaction: (fn) => alive().transaction(fn),
    close: () => alive().close(),
    exportFile: () => Promise.resolve(new Uint8Array(readFileSync(file))),
    async importFile(bytes) {
      await alive().close();
      writeFileSync(file, bytes);
      const raw = createNodeSyncDb(file);
      prepareImported(raw);
      raw.close();
      db = await createNodeDriver(file);
    },
    terminate: () => void (dead = true),
  };
  return driver;
}

/** What is saved in the file now. */
function saved(file: string) {
  const db = createNodeSyncDb(file, { readOnly: true });
  try {
    const meta = db.exec("SELECT key, value FROM meta WHERE key IN ('device_id', 'sync_state')");
    const events = db.exec("SELECT id, device_id FROM events ORDER BY id");
    return JSON.stringify({ meta, events });
  } finally {
    db.close();
  }
}

describe("restoring a backup while a sync runs", () => {
  it("leaves the restored sync state and device id as the restore wrote them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vuurtoren-admin-"));
    const file = join(dir, "vuurtoren.sqlite");
    const store = memoryStore();
    const { key } = await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2);

    // Another device sends a word.
    const other = await createRepository(await createNodeDriver(), { deviceId: "bbbbbbbbbbbb" });
    await other.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await syncOnce(other, store, key, { deviceName: "Phone" });

    // This device: a word, a backup, a sync that takes the other's word.
    const driver = await fileDriver(file);
    const repo = await createRepository(driver, { deviceId: "aaaaaaaaaaaa" });
    await repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await syncOnce(repo, store, key, { deviceName: "Laptop" });
    const backup = await repo.exclusive(() => driver.exportFile());
    await repo.append({ type: "WordStateSet", lang: "nl", key: "boom", state: "known" });

    // A sync stops halfway, between reading the place and writing what it read.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = { ...store, list: async (d: string) => (await gate, store.list(d)) };
    const syncing = syncOnce(repo, slow, key, { deviceName: "Laptop" }).catch(() => null);
    await new Promise((r) => setTimeout(r, 20));

    localStorage.setItem("vuurtoren.sync", JSON.stringify({ deviceName: "Laptop" }));
    await createBrowserAdmin(repo, driver).importBackup(backup);
    // Your devices can say why this device has to be connected again (D5).
    expect(JSON.parse(localStorage.getItem("vuurtoren.sync")!)).toEqual({
      deviceName: "Laptop",
      restored: "marked",
    });
    const restored = saved(file);
    release();
    await Promise.race([syncing, new Promise((r) => setTimeout(r, 200))]);
    // Also what the page does before it reloads.
    void repo.append({ type: "WordStateSet", lang: "nl", key: "gracht", state: "known" });
    await new Promise((r) => setTimeout(r, 50));
    expect(saved(file)).toBe(restored);
  });
});
