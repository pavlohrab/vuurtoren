/**
 * The saves that are not in the database yet (kept.ts in the database package), in localStorage: one
 * entry for each act, so a save writes and removes only its own.
 */
import type { KeptStore } from "@app/db";

const PREFIX = "vuurtoren.kept.";

/** `localStorage` is asked for at each call: where site data is blocked, reading it throws. */
export const keptSaves: KeptStore = {
  keep: (id, act) => localStorage.setItem(PREFIX + id, act),
  drop: (id) => localStorage.removeItem(PREFIX + id),
  all: () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .sort()
      .map((key) => [key.slice(PREFIX.length), localStorage.getItem(key) ?? ""]),
};
