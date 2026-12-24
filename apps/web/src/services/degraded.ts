/**
 * One shared "degraded" signal: optional parts of the app (language server, Anki,
 * AI provider, translation, sync) report here when they stop answering, and
 * clear their entry when they answer again. The shell shows a quiet indicator in the top bar;
 * nothing here raises toasts. Real errors of a user action still go to the screen's
 * ErrorNotice; this is only for "works, but with less".
 */

import { type PlaceKind, placeName } from "@app/db";
import { errorText, NO_LANGUAGE_SERVER_SAID, SCAN_AGAIN } from "./errors.js";
import type { SyncStatus } from "./syncTypes.js";

export type DegradedSource = "nlp" | "anki" | "ai" | "translate" | "sync";

export interface DegradedEntry {
  source: DegradedSource;
  /** Plain-language summary, e.g. "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.". */
  message: string;
  /** Technical detail of the last failure (shown in the details popover). */
  detail?: string;
  /** When this source first failed (ms since epoch); kept while it keeps failing. */
  since: number;
  /**
   * Sync stopped by itself (`SyncStatus.stopped`). Try again does not fix it, so the popover opens
   * Your devices.
   */
  stopped?: boolean;
}

type Listener = () => void;

let entries: readonly DegradedEntry[] = [];
const listeners = new Set<Listener>();
const retryListeners = new Set<Listener>();

function emit(next: readonly DegradedEntry[]): void {
  entries = next;
  for (const l of listeners) l();
}

/**
 * The line under a source's message, only for an AI error and in our words. No other source has
 * one: its error is technical, and the message above it says what is wrong.
 */
function detailOf(source: DegradedSource, e: unknown): string | undefined {
  if (e === undefined) return undefined;
  if (source === "ai" || (e instanceof Error && e.name === "AIError")) return errorText(e);
  return undefined;
}

/** Report that `source` works in a degraded way; repeated reports keep the first `since`. */
export function reportDegraded(
  source: DegradedSource,
  message: string,
  cause?: unknown,
  now: number = Date.now(),
  opts: { stopped?: boolean } = {},
): void {
  const prev = entries.find((e) => e.source === source);
  const detail = detailOf(source, cause);
  const stopped = opts.stopped === true;
  if (prev && prev.message === message && prev.detail === detail && !!prev.stopped === stopped)
    return;
  const entry: DegradedEntry = {
    source,
    message,
    since: prev?.since ?? now,
    ...(detail ? { detail } : {}),
    ...(stopped ? { stopped } : {}),
  };
  emit([...entries.filter((e) => e.source !== source), entry]);
}

/** `source` answered again. */
export function clearDegraded(source: DegradedSource): void {
  if (entries.some((e) => e.source === source)) {
    emit(entries.filter((e) => e.source !== source));
  }
}

/** Current entries (a stable array until the next change; usable with useSyncExternalStore). */
export function degradedEntries(): readonly DegradedEntry[] {
  return entries;
}

export function subscribeDegraded(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * "Try again" in the shell: forget every entry and tell listeners (the shell refetches its
 * queries); sources that still fail report themselves again.
 */
export function retryDegraded(): void {
  emit([]);
  for (const l of retryListeners) l();
}

export function onDegradedRetry(listener: Listener): () => void {
  retryListeners.add(listener);
  return () => retryListeners.delete(listener);
}

/** Tests: start from a clean slate. */
export function resetDegraded(): void {
  emit([]);
}

/** Messages of the shared sources (one wording everywhere). */
export const DEGRADED_MESSAGES = {
  nlp: NO_LANGUAGE_SERVER_SAID,
  translate:
    "Translations are unavailable, so some meanings and sentence translations may be missing.",
  anki: "Anki is not reachable, so card status and adding cards don't work.",
  ai: "The AI provider is not answering, so AI features are limited.",
} as const satisfies Record<Exclude<DegradedSource, "sync">, string>;

/** Sync's message names the place the user chose. */
export const syncUnreachable = (kind: PlaceKind): string =>
  `Sync can't reach ${placeName(kind)}. Your changes stay on this device.`;

/**
 * Wrap a client so that every async method reports to the degraded signal: a resolved call
 * clears `source`, a rejection for which `isOutage` holds reports it. The rejection still
 * reaches the caller unchanged (it decides whether it is a real error for the user).
 */
export function watchClient<T extends object>(
  client: T,
  source: Exclude<DegradedSource, "sync">,
  isOutage: (e: unknown) => boolean,
  message: string = DEGRADED_MESSAGES[source],
): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const out: unknown = (value as (...a: unknown[]) => unknown).apply(target, args);
        if (out instanceof Promise) {
          out.then(
            () => clearDegraded(source),
            (e: unknown) => {
              if (isOutage(e)) reportDegraded(source, message, e);
            },
          );
        }
        return out;
      };
    },
  });
}

/** Sync's message when the place answered, but not as it should (a full sync space, a crash). */
const syncUnfinished = (kind: PlaceKind): string =>
  `Sync with ${placeName(kind)} did not finish. Your changes stay on this device.`;

/** True when `error` says no answer came at all (`SyncPlaceError.unreachable`). */
const unreachable = (error: unknown): boolean =>
  error instanceof Error && (error as { unreachable?: unknown }).unreachable === true;

/** Why a sync stopped, with the next step (`SyncStatus.stopped`). */
function syncStopped(kind: PlaceKind, stopped: NonNullable<SyncStatus["stopped"]>): string {
  const place = placeName(kind, "The");
  switch (stopped) {
    case "loggedOut":
      return "The server logged this device out, so sync stopped. Open Settings → Your devices, press Stop syncing, and connect this device again.";
    case "refused":
      return kind === "computer"
        ? `Your computer did not accept this device, so sync stopped. ${SCAN_AGAIN}`
        : `${place} did not accept ${kind === "webdav" ? "the username or password" : "this device"}, so sync stopped. Open Settings → Your devices, press Stop syncing, and connect this device again.`;
    // True for a place with different sync data and for one with none.
    case "otherData":
      return kind === "computer"
        ? `Your computer no longer holds this device's sync data, so sync stopped. ${SCAN_AGAIN}`
        : `${place} no longer holds this device's sync data, so sync stopped. Open Settings → Your devices, press Stop syncing, and set up sync again.`;
  }
}

/**
 * The message for a failed sync: why it stopped, that the place can't be reached, or that it
 * answered and the sync did not finish.
 */
export const syncFailed = (
  kind: PlaceKind,
  stopped: SyncStatus["stopped"],
  error?: unknown,
  restoredOn?: "this phone" | "this computer",
): string => {
  // Only a server or a computer is joined with a pairing code.
  if (restoredOn && stopped !== "otherData" && (kind === "server" || kind === "computer"))
    return `You restored a backup, so ${restoredOn} has to be connected again. Open Settings → Your devices, press Stop syncing, then connect ${restoredOn} again with a new pairing code.`;
  if (stopped) return syncStopped(kind, stopped);
  return unreachable(error) ? syncUnreachable(kind) : syncUnfinished(kind);
};

/**
 * Report a failed sync. A sync that stopped carries no detail: its reason would repeat the
 * message, and Your devices shows it in full.
 */
export function reportSyncFailed(
  kind: PlaceKind,
  error: unknown,
  stopped: SyncStatus["stopped"],
  now: number = Date.now(),
  restoredOn?: "this phone" | "this computer",
): void {
  const message = syncFailed(kind, stopped, error, restoredOn);
  if (stopped) reportDegraded("sync", message, undefined, now, { stopped: true });
  else reportDegraded("sync", message, error, now);
}
