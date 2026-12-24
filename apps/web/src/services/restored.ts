import type { KeyValueStorage } from "@app/ai";

/** Where liveSync keeps the place, the last sync and why one failed. Never a synced value. */
export const SYNC_KEY = "vuurtoren.sync";

/**
 * A backup was restored on a device that syncs. The restored data has a new device id, and a server
 * or a computer that connected this device with a code takes only the id from before. The mark lets
 * Your devices say so once the place turns the device away. Nothing about the sync changes.
 */
export function markRestored(storage: Pick<KeyValueStorage, "getItem" | "setItem">): void {
  try {
    const raw = storage.getItem(SYNC_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as object;
    storage.setItem(SYNC_KEY, JSON.stringify({ ...saved, restored: "marked" }));
  } catch {
    // The backup is restored all the same.
  }
}
