/**
 * Settings that were changed and are not in the database yet, kept in the device's storage. A page
 * that is reloaded or closed takes a write that is under way with it; the next start makes it then.
 */
import type { Settings } from "./types.js";

const KEY = "vuurtoren.settings.onTheWay";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** By setting: its newest value, and the save that brings it. */
type OnTheWay = Record<string, { value: unknown; save: string }>;

function read(storage: Store): OnTheWay {
  try {
    return (JSON.parse(storage.getItem(KEY) ?? "null") as OnTheWay | null) ?? {};
  } catch {
    // Storage blocked, or a value that can't be read: nothing waits.
    return {};
  }
}

function write(storage: Store, all: OnTheWay): void {
  try {
    if (Object.keys(all).length) storage.setItem(KEY, JSON.stringify(all));
    else storage.removeItem(KEY);
  } catch {
    // Storage full or blocked: the save itself still runs.
  }
}

/** Keeps the change of one save, at once. The answer ends it: the save is done, or has failed. */
export function keepOnTheWay(storage: Store, patch: Partial<Settings>): () => void {
  const save = `${Date.now()}-${Math.random()}`;
  const added = Object.entries(patch).map(([k, value]) => [k, { value, save }] as const);
  write(storage, { ...read(storage), ...Object.fromEntries(added) });
  return () => {
    const all = read(storage);
    const rest = Object.entries(all).filter(([, waiting]) => waiting.save !== save);
    // A newer change of the same setting is of another save.
    if (rest.length < Object.keys(all).length) write(storage, Object.fromEntries(rest));
  };
}

/** What an earlier page could not write, or null. */
export function leftOnTheWay(storage: Store): Partial<Settings> | null {
  const all = Object.entries(read(storage));
  return all.length ? Object.fromEntries(all.map(([k, waiting]) => [k, waiting.value])) : null;
}

/** The data was replaced by a backup, which has its own settings. */
export function forgetOnTheWay(storage: Store): void {
  write(storage, {});
}
