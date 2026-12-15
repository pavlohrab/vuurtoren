/** Helpers for tests ("@app/db/testing"): a sync store in memory and a light Argon2id cost. */
import type { Argon2Cost } from "./sync/crypto.js";
import type { PlaceKind } from "./sync/place.js";
import type { SyncStore } from "./sync/store.js";
import type { SqlDriver } from "./types.js";

/** A light Argon2id cost, so tests that make or open a vault stay fast. */
export const LIGHT_ARGON2: Argon2Cost = { memoryKiB: 64, iterations: 1, parallelism: 1 };

/** A sync store in memory, named in messages as the place `kind`. */
export function memoryStore(
  label = "Memory",
  kind: PlaceKind = "folder",
): SyncStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    label,
    kind,
    files,
    async list(dir) {
      const prefix = dir ? `${dir.replace(/\/$/, "")}/` : "";
      const names = new Set<string>();
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue;
        names.add(path.slice(prefix.length).split("/")[0]!);
      }
      return [...names].sort();
    },
    async get(path) {
      const b = files.get(path);
      return b ? b.slice() : null;
    },
    async put(path, bytes) {
      files.set(path, bytes.slice());
    },
    async remove(path) {
      files.delete(path);
    },
  };
}

/**
 * `driver` on a disk that fails once: the first event that `fails` picks is refused with
 * "Disk is full". Tests use it to try an action again after a save that failed halfway.
 */
export function failOnce(
  driver: SqlDriver,
  fails: (type: string, payload: Record<string, unknown>) => boolean,
): SqlDriver {
  let failed = false;
  return {
    ...driver,
    exec: (sql, params) => {
      if (
        !failed &&
        sql.startsWith("INSERT INTO events") &&
        fails(String(params?.[3]), JSON.parse(String(params?.[4])) as Record<string, unknown>)
      ) {
        failed = true;
        return Promise.reject(new Error("Disk is full"));
      }
      return driver.exec(sql, params);
    },
  };
}
