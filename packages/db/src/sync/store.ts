/**
 * Where synced files live: a folder you already sync, WebDAV or a Vuurtoren server. Paths are `/`-separated and relative to the place's root. Each device only writes its
 * own files (and blobs, named by content), so no two devices ever write the same path.
 */
import type { PlaceKind } from "./place.js";

export interface SyncStore {
  /** A short description for Settings, e.g. "WebDAV · cloud.example.org". */
  readonly label: string;
  /** Which sync option this place is: messages name it ("Cannot reach your server"). */
  readonly kind: PlaceKind;
  /** Names (files and folders) directly in `dir`; empty when `dir` does not exist. */
  list(dir: string): Promise<string[]>;
  /** A file's bytes, or null when it does not exist. */
  get(path: string): Promise<Uint8Array | null>;
  /** Write a file, creating folders as needed. */
  put(path: string, bytes: Uint8Array): Promise<void>;
  /**
   * Write a file only when there is none yet; false when one exists. Places that cannot do
   * this leave it out, and a written vault is read back instead.
   */
  create?(path: string, bytes: Uint8Array): Promise<boolean>;
  /** Remove a file; nothing happens when it does not exist. */
  remove(path: string): Promise<void>;
  /**
   * Move the place's Vuurtoren data aside (kept as a backup, never deleted), so sync can start
   * again there. The backup's name, or null when there was nothing. Places that can't
   * leave it out.
   */
  archive?(): Promise<string | null>;
  /**
   * Put the backup `name` back as the place's Vuurtoren data (what is there now is moved aside
   * first, never deleted). For a replace that failed halfway.
   */
  restore?(name: string): Promise<void>;
}

/**
 * True when a store's error says the place refused this device's sign-in (a 401, marked
 * `refused`). Sync then stops instead of skipping the file: every later request is refused too.
 */
export const isRefused = (e: unknown): boolean =>
  e instanceof Error && (e as { refused?: unknown }).refused === true;

/**
 * True when a store's error says the place does not let this device write there (a 403 from a
 * Vuurtoren server or your computer, marked `forbidden`): the folder belongs to another device.
 */
export const isForbidden = (e: unknown): boolean =>
  e instanceof Error && (e as { forbidden?: unknown }).forbidden === true;
