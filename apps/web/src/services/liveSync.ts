/**
 * Sync on this device: the place, its credentials and the key stay in this device's storage,
 * never in the synced data. One thing runs at a time (setting up, a sync, unlocking, a
 * passphrase change, stopping).
 *
 * While the app is open, `auto` syncs: once at start, when the app comes back into view, every
 * 15 s while it is visible, and about 5 s after the last local change (the log's head is
 * watched every few seconds). `syncBeforeLeaving` sends what is not sent yet when the app is
 * hidden or closed.
 */
import type { KeyValueStorage } from "@app/ai";
import {
  type Argon2Cost,
  type PlaceKind,
  type SyncKey,
  type SyncProblem,
  type SyncStore,
  type VuurtorenRepository,
  OtherDataError,
  SealedFileError,
  WrongPassphraseError,
  changePassphrase,
  checkKey,
  createVault,
  fromBase64,
  holdsVuurtorenData,
  isForbidden,
  isRefused,
  keyFromRaw,
  listDevices,
  seedSyncData,
  toBase64,
  newRecoveryKey,
  placeName,
  readVault,
  syncOnce,
  unlockVault,
  writeVault,
} from "@app/db";
import type { DesktopSync } from "../desktop/bridge.js";
import {
  pairWithServer,
  pairedLabel,
  parseConnectLink,
  proveComputer,
  typedComputer,
} from "../sync/connect.js";
import { desktopFetch, folderStore } from "../sync/desktopStore.js";
import {
  forgetSyncKey,
  forgetSyncToken,
  loadSyncKey,
  loadSyncToken,
  saveSyncKey,
  saveSyncToken,
} from "../sync/keyStore.js";
import { placeLabel } from "../sync/labels.js";
import { LoggedOutError, SyncPlaceError, cannotReach } from "../sync/errors.js";
import { serverStore } from "../sync/serverStore.js";
import { webdavStore } from "../sync/webdavStore.js";
import type { AutoSync, SetUpHow, SyncPlace, SyncServices, SyncStatus } from "./syncTypes.js";
import { COMPUTER_NO_TOKEN, OurError, describeError } from "./errors.js";
import { syncFailed } from "./degraded.js";
import { GRAMMAR_VERSION } from "./liveGrammar.js";
import { SYNC_KEY } from "./restored.js";

const STORAGE_KEY = SYNC_KEY;
/**
 * The server connected with a pairing code, until sync is set up with it: its address, the name
 * this device paired with, and whether the server held no sync data then.
 */
const PAIRED_KEY = "vuurtoren.sync.paired";
/** This device's name after Stop syncing, offered when it connects again. */
const NAME_KEY = "vuurtoren.sync.name";
/**
 * Connect links already used or canceled, as hashes. Android hands the launching link over again
 * when the app is opened from recent apps; a spent one is not asked about again.
 */
const SPENT_KEY = "vuurtoren.sync.spentLinks";
const SPENT_MAX = 20;

/** A short hash of a link (cyrb53): enough to know it again, without keeping its code. */
function linkHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
/** The timer pulls at most this often; after a failed sync nothing runs sooner. */
const PULL_EVERY_MS = 15_000;
/** Coming back into view right after a sync does not sync again. */
const MIN_GAP_MS = 5_000;
/** Local changes go out once the log has been quiet this long. */
const QUIET_MS = 5_000;
/** Problems listed in Settings. */
const PROBLEMS_KEPT = 20;
/**
 * A phone's way to its computer's language server (`computerLanguageServer`), or why it is
 * paired but can't use it.
 */
export type ComputerLink =
  | {
      url: string;
      token: string;
      fetch: typeof globalThis.fetch;
      /** For the check whether the computer is there: its request ends after 5 s. */
      check?: typeof globalThis.fetch;
      /**
       * The computer's sync health (`/api/health`): 200 for a paired phone. With a 404 from
       * `/nlp`, it tells a computer older than `/nlp` (0.4.3) from one that forgot this phone.
       */
      syncHealth?: string;
    }
  | { unusable: string };
/**
 * Whether the paired computer's answer turns this phone away, so its new code pairs it again: a
 * refused or forbidden token, other sync data there, or a key that does not open it. Anything
 * else (a 503 while it starts, a 429) passes, and the phone stays paired.
 */
const turnedAway = (e: unknown): boolean =>
  isRefused(e) ||
  isForbidden(e) ||
  e instanceof OtherDataError ||
  e instanceof WrongPassphraseError ||
  e instanceof SealedFileError;

/** How long the check whether a phone's computer is there waits for it, in seconds. Longer than
 * the computer's own wait on its language server (`PHONE_HEALTH_WAIT` in proxy.rs, 2 s). */
export const COMPUTER_CHECK_SECS = 5;
/**
 * How long a phone waits for its computer to add a text, in seconds: OCR of a scanned PDF, or
 * the computer's language server starting first (`proxy.rs` waits 2 min for it, then 10 min).
 */
export const IMPORT_TIMEOUT_SECS = 900;

interface Saved {
  place: SyncPlace;
  deviceName: string;
  last: SyncStatus["last"];
  error: string | null;
  /** Since when `error` stands (ms); the same reason again keeps it. */
  errorSince?: number;
  /**
   * A backup was restored here (`markRestored`), and "refused" once the place turned the restored
   * device away (`SyncStatus.restored`). Your devices and the line in the shell read it.
   */
  restored?: "marked" | "refused";
  /** The key store had no key for this place. */
  needsKey?: boolean;
  devices: SyncStatus["devices"];
  problems?: SyncProblem[];
  /** Devices this one replaces (the same phone before a reinstall). */
  replaces?: string[];
  /**
   * This device started the sync data and has not written all it holds yet (`seedSyncData`):
   * the other devices' events too, so a device that joins later gets them. Kept until done.
   */
  fill?: true;
  /**
   * The sync data was started on this device, not taken over (`SyncStatus.began`). It goes when
   * the data moved aside and came back (`replaceSyncData`): the server no longer counts it as made
   * here.
   */
  began?: true;
  /** It joined, and the others have no language profile (`SyncStatus.noProfile`). */
  noProfile?: true;
  /**
   * Why this device no longer syncs by itself (`SyncStatus.stopped`). After a refused sign-in each
   * try would count as a failed sign-in there. Stop syncing ends it. With `otherData` the app also
   * looks once when it starts.
   */
  stopped?: NonNullable<SyncStatus["stopped"]>;
}

/** Where this device keeps the sync key (the OS keychain, or protected browser storage). */
interface SyncKeys {
  save(raw: Uint8Array): Promise<unknown>;
  /** The key, or null when there is none; throws when the key store itself fails. */
  load(): Promise<Uint8Array | null>;
  forget(): Promise<void>;
}

/** Where this device keeps a server's sync token (connected with a pairing code). */
interface TokenKeeper {
  save(token: string): Promise<unknown>;
  load(): Promise<string | null>;
  forget(): Promise<void>;
}

export interface LiveSyncDeps {
  repo: VuurtorenRepository;
  /** Where the sync key is kept (default: the key store). */
  keys?: SyncKeys;
  storage: KeyValueStorage;
  fetch: typeof globalThis.fetch;
  /** The app's file and fetch bridge (folders and WebDAV on a computer, requests and keys). */
  desktop?: DesktopSync | undefined;
  /** The places this device can use (default: every place in the app, else a server). */
  places?: readonly SyncPlace["kind"][];
  /** The app brings its own language server (default: in the app). */
  bundledLanguageServer?: boolean;
  /** A phone: the token is listed as "Phone (<model>)". */
  phone?: boolean;
  /** The camera's QR scanner (phones). */
  scanQr?: (() => Promise<string | null>) | null | undefined;
  cancelScan?: (() => Promise<void>) | null | undefined;
  /** Android App Links that opened the app (phones). */
  links?: { take(): Promise<string[]> } | null | undefined;
  /** Where a paired server's token is kept (default: the key store). */
  tokens?: TokenKeeper;
  /** Changes came in from another device: drop what is derived from the data. */
  changed: () => void;
  /** Whether another device's newer bundle of a text may replace its extras here (liveExtras). */
  newerBundle?: ((textId: string) => Promise<boolean>) | undefined;
  /**
   * A computer that shares its folder with phones (Connect a phone): it left that folder, so
   * its phones must be told (one sync place per device).
   */
  lanMoved?: (() => Promise<void>) | undefined;
  now?: () => number;
  /** How hard the passphrase is to guess by trying (tests use a light one). */
  cost?: Argon2Cost;
}

/** This device has no sync key: the passphrase brings it back. */
class MissingKeyError extends Error {
  override readonly name = "MissingKeyError";
  constructor() {
    super("This device does not have its sync key. Type your passphrase to unlock sync.");
  }
}

/** A name for this device until the learner gives one. */
function defaultName(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Android|iPhone|iPad/i.test(ua)) return "Phone";
  if (/Mac/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows computer";
  if (/Linux/i.test(ua)) return "Linux computer";
  return "This device";
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What was left out stays listed; what waits is replaced by this sync's view. */
function mergeProblems(before: SyncProblem[] = [], now: SyncProblem[]): SyncProblem[] {
  const kept = before.filter((p) => p.leftOut && !now.some((q) => q.what === p.what));
  return [...kept, ...now].slice(-PROBLEMS_KEPT);
}

/** The sync option a place is: a server place pinned to its certificate is the user's computer. */
const placeKind = (p: SyncPlace): PlaceKind =>
  p.kind === "server" && p.pinned ? "computer" : p.kind;

/**
 * Whether `error` stops sync on this device. A refused sign-in does: on a server that synced
 * with this device before, the server logged it out (its owner removed it, started new sync or
 * put earlier sync data back); anywhere else, or before a first sync, the sign-in is refused.
 * A place without this device's sync data does too (`OtherDataError`): with sign-in off that is
 * how a device finds out about Start new sync or Put back.
 */
function stoppedBy(saved: Saved, error: unknown): Saved["stopped"] {
  if (error instanceof OtherDataError) return "otherData";
  if (!isRefused(error)) return undefined;
  return placeKind(saved.place) === "server" && saved.last ? "loggedOut" : "refused";
}

export function createLiveSync(deps: LiveSyncDeps) {
  const now = deps.now ?? Date.now;
  const { repo } = deps;
  const keyDeps = { desktop: deps.desktop };
  const keys: SyncKeys = deps.keys ?? {
    save: (raw) => saveSyncKey(raw, keyDeps),
    load: () => loadSyncKey(keyDeps),
    forget: () => forgetSyncKey(keyDeps),
  };
  const tokens: TokenKeeper = deps.tokens ?? {
    save: (t) => saveSyncToken(t, keyDeps),
    load: () => loadSyncToken(keyDeps),
    forget: () => forgetSyncToken(keyDeps),
  };
  const places = deps.places ?? (deps.desktop ? ["server", "folder", "webdav"] : ["server"]);
  const bundledNlp = deps.bundledLanguageServer ?? !!deps.desktop;
  /** The kept token once read (the key store is asked once per start). */
  let keptToken: string | null = null;
  /** A connect link that opened the app, until connecting with it succeeds. */
  let pendingLink: string | null = null;
  let running: Promise<unknown> | null = null;
  /** Counts Stop syncing: a sync that started before a stop writes nothing after it. */
  let stops = 0;
  /** Counts setups asked for: a stop clears what ran before it, not a setup asked after it. */
  let setups = 0;
  let lastAttempt = 0;
  let lastFailed = false;
  /**
   * The place asked to wait (a 429's Retry-After, a WebDAV 403): nothing is sent by itself before
   * this, also not on leaving. `waitError` is why, said again when Try again asks during the wait.
   */
  let waitUntil = 0;
  let waitError: unknown = null;
  /** A start may go past the wait (a WebDAV 403 the person may have fixed); a 429's never. */
  let startSkipsWait = false;
  /** The log's head after the last finished sync sent it all: unchanged means nothing to send. */
  let syncedAt: number | null = null;
  /** The head as last watched, and since when it is so (`auto("local")`). */
  let watched: { seq: number; since: number } | null = null;
  /** The leave-sync in progress. */
  let leaving: Promise<void> | null = null;
  /** The place's store, made once per place. */
  let built: { id: string; store: SyncStore } | null = null;

  const read = (): Saved | null => {
    try {
      const raw = deps.storage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Saved) : null;
    } catch {
      return null;
    }
  };
  const write = (s: Saved | null) =>
    s ? deps.storage.setItem(STORAGE_KEY, JSON.stringify(s)) : deps.storage.removeItem(STORAGE_KEY);
  type Pairing = { url: string; name?: string; empty?: boolean };
  const readPairing = (): Pairing | null => {
    try {
      const raw = deps.storage.getItem(PAIRED_KEY);
      const p = raw ? (JSON.parse(raw) as Partial<Pairing>) : null;
      return p?.url ? (p as Pairing) : null;
    } catch {
      return null;
    }
  };
  const readSpent = (): string[] => {
    try {
      const list: unknown = JSON.parse(deps.storage.getItem(SPENT_KEY) ?? "[]");
      return Array.isArray(list) ? list.filter((h): h is string => typeof h === "string") : [];
    } catch {
      return [];
    }
  };
  /** The link is used or canceled: forget it here, and don't take it again when it comes back. */
  const spend = (link: string | null) => {
    if (!link) return;
    if (pendingLink === link) pendingLink = null;
    const hash = linkHash(link.trim());
    const spent = readSpent().filter((h) => h !== hash);
    deps.storage.setItem(SPENT_KEY, JSON.stringify([...spent, hash].slice(-SPENT_MAX)));
  };
  const readPaired = (): string | null => readPairing()?.url ?? null;
  const writePaired = (p: Pairing | null) =>
    p ? deps.storage.setItem(PAIRED_KEY, JSON.stringify(p)) : deps.storage.removeItem(PAIRED_KEY);

  /** The place with its secret: a kept token or WebDAV password comes from the key store. */
  async function withToken(place: SyncPlace): Promise<SyncPlace> {
    if (place.kind === "webdav" && place.kept) {
      keptToken ??= await tokens.load();
      if (!keptToken) {
        throw new OurError(
          "This device no longer has the WebDAV password. Stop syncing, then set up WebDAV again (Settings → Your devices).",
        );
      }
      return { ...place, password: keptToken };
    }
    if (place.kind !== "server" || !place.kept) return place;
    keptToken ??= await tokens.load();
    if (!keptToken) {
      throw new OurError(
        "This device no longer has its sync token for the server. Stop syncing, then connect to the server again (Settings → Your devices).",
      );
    }
    return { ...place, token: keptToken };
  }

  /**
   * The place with its secret (a typed server token, a WebDAV password) moved to the key store,
   * where the paired token already is: the app's storage is plain JSON on disk. A device has one
   * place, so one slot is enough. A key store that can't save leaves it as it was.
   */
  async function keepSecret(place: SyncPlace): Promise<SyncPlace> {
    const secret =
      place.kind === "server" && !place.kept && place.token
        ? place.token
        : place.kind === "webdav" && !place.kept && place.password
          ? place.password
          : null;
    if (!secret) return place;
    try {
      await tokens.save(secret);
    } catch {
      return place;
    }
    keptToken = secret;
    return place.kind === "server"
      ? { ...place, token: "", kept: true, typed: true }
      : place.kind === "webdav"
        ? { ...place, password: "", kept: true }
        : place;
  }

  /** Run one thing at a time: a call waits for the one running, then runs. */
  async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    while (running) await running.catch(() => undefined);
    const p = fn();
    running = p;
    try {
      return await p;
    } finally {
      if (running === p) running = null;
    }
  }

  /** The place's store (made once per place), with a kept token read first. */
  async function storeOf(place: SyncPlace): Promise<SyncStore> {
    return storeFor(await withToken(place));
  }

  function storeFor(place: SyncPlace): SyncStore {
    const id = JSON.stringify(place);
    if (built?.id === id) return built.store;
    // In the desktop app requests go through the app: WebDAV servers rarely allow CORS.
    const pinned = place.kind === "server" ? place.pinned : undefined;
    if (pinned && !deps.desktop)
      throw new Error(
        "Syncing with your computer works only in the Vuurtoren desktop app, not in a browser.",
      );
    const fetch = deps.desktop ? desktopFetch(deps.desktop, pinned) : deps.fetch;
    let store: SyncStore;
    switch (place.kind) {
      case "server":
        store = serverStore(
          place.url,
          place.token,
          fetch,
          pinned ? "computer" : "server",
          place.typed === true || (!place.kept && !!place.token),
        );
        break;
      case "webdav":
        if (!deps.desktop || !places.includes("webdav"))
          throw new Error("WebDAV can be chosen in the desktop app.");
        store = webdavStore(place.url, place.user, place.password, fetch);
        break;
      case "folder":
        if (!deps.desktop || !places.includes("folder"))
          throw new Error("A folder can be chosen in the desktop app.");
        store = folderStore(deps.desktop, place.path);
        break;
    }
    built = { id, store };
    return store;
  }

  function status(s: Saved | null): SyncStatus {
    const pairing = s ? null : readPairing();
    return {
      desktop: places.includes("folder") || places.includes("webdav"),
      places: [...places],
      scan: !!deps.scanQr,
      paired: pairing?.url ?? null,
      pairedEmpty: pairing ? (pairing.empty ?? null) : false,
      place: s
        ? {
            kind: s.place.kind,
            label: placeLabel(s.place),
            ...(s.place.kind === "server" && s.place.pinned
              ? { computer: true, pinned: s.place.pinned }
              : {}),
            ...(s.place.kind === "server" && s.place.kept && !s.place.typed ? { code: true } : {}),
          }
        : null,
      deviceName: s?.deviceName ?? pairing?.name ?? deps.storage.getItem(NAME_KEY) ?? defaultName(),
      last: s?.last ?? null,
      error: s?.error ?? null,
      ...(s?.place.kind === "server" &&
      s.error === cannotReach(s.place.pinned ? "computer" : "server")
        ? { unreachable: true }
        : {}),
      needsKey: s?.needsKey ?? false,
      stopped: s?.stopped ?? null,
      devices: s?.devices ?? [],
      problems: s?.problems ?? [],
      // 0.4.7 to 0.4.9 kept only `fill`, until the first sync was done.
      ...(s?.began || s?.fill ? { began: true } : {}),
      ...(s?.noProfile ? { noProfile: true } : {}),
      ...(s?.error && s.errorSince ? { errorSince: s.errorSince } : {}),
      ...(s?.restored === "refused" ? { restored: true } : {}),
    };
  }

  /** One sync. Whatever came in drops the caches, also when the sync fails after it. */
  async function run(saved: Saved, key: SyncKey, onProgress?: (m: string) => void) {
    lastAttempt = now();
    const stopsAtStart = stops;
    // Stopped while this ran (a phone waiting for an unreachable computer): it saves nothing.
    const save = (s: Saved) => {
      if (stops === stopsAtStart) write(s);
    };
    const before = (await repo.head()).seq;
    let applied = 0;
    // Also counts texts that became readable (an analysis bundle came in, no new events).
    let received = 0;
    /** Profiles of this device that the account's took the place of (its first sync). */
    let replaced = 0;
    /** Another device's profile came in, or a join looked for one: did it find one? */
    let theirProfile: boolean | null = null;
    /** `s` with what this sync learned of it, once the join has read every file. */
    const withProfile = async (s: Saved): Promise<Saved> => {
      if (theirProfile === null) return s;
      const next = { ...s };
      delete next.noProfile;
      // A state that can't be read says nothing, and must not hide the error of the sync.
      const state = (await repo.syncState().catch(() => ({ joining: true }))) as {
        joining?: true;
      } | null;
      if (!theirProfile && !s.began && !state?.joining) next.noProfile = true;
      return next;
    };
    // Count what is imported as it happens: a sync can fail after some files came in.
    const counting = new Proxy(repo, {
      get(target, prop, receiver) {
        if (prop === "takeJoinedProfiles")
          return async (...args: Parameters<VuurtorenRepository["takeJoinedProfiles"]>) => {
            const r = await target.takeJoinedProfiles(...args);
            replaced += r.replaced;
            theirProfile = r.found > 0;
            // At once, not after the sending: a screen that saves the profile it has cached would
            // bring the old one back, and one that cached "no profile" would save its own.
            if (r.replaced > 0 || r.found > 0) deps.changed();
            return r;
          };
        if (prop !== "importEvents") return Reflect.get(target, prop, receiver) as unknown;
        return async (...args: Parameters<VuurtorenRepository["importEvents"]>) => {
          const r = await target.importEvents(...args);
          applied += r.added;
          if (args[0].some((e) => e.event.type === "LanguageProfileSet")) theirProfile = true;
          return r;
        };
      },
    });
    try {
      const store = await storeOf(saved.place);
      let filled = 0;
      if (saved.fill) {
        ({ events: filled } = await seedSyncData(repo, store, key, {
          deviceName: saved.deviceName,
          announceOthers: false,
          now,
          ...(onProgress ? { onProgress } : {}),
        }));
        saved = { ...saved };
        delete saved.fill;
        save(saved);
      }
      const r = await syncOnce(counting, store, key, {
        deviceName: saved.deviceName,
        grammarVersion: GRAMMAR_VERSION,
        ...(saved.replaces?.length ? { replaces: saved.replaces } : {}),
        // Connected again, the database still knows that it read the names within the hour, but
        // Stop syncing took them.
        ...(saved.last ? {} : { withDevices: true }),
        ...(deps.newerBundle ? { newerBundle: deps.newerBundle } : {}),
        now,
        ...(onProgress ? { onProgress } : {}),
      });
      received = r.received;
      const kept: Saved = { ...(await withProfile(saved)) };
      delete kept.stopped;
      delete kept.errorSince;
      delete kept.restored;
      const next: Saved = {
        ...kept,
        last: { at: now(), sent: filled + r.sent, received: r.received },
        error: null,
        needsKey: false,
        devices: r.devices ?? saved.devices,
        problems: mergeProblems(saved.problems, r.problems),
      };
      save(next);
      // What came in moved the head too; a change made during the sync may not have gone out.
      const after = (await repo.head()).seq;
      // An event that left the log can lower the head: then the next look sends again.
      syncedAt = replaced > 0 ? null : after === before + applied ? after : before;
      lastFailed = false;
      waitUntil = 0;
      return { status: status(next), applied, changed: applied + replaced > 0 || received > 0 };
    } catch (caught) {
      lastFailed = true;
      waitUntil = now() + ((caught as { retryAfterMs?: number }).retryAfterMs ?? 0);
      waitError = caught;
      startSkipsWait = (caught as { startSkipsWait?: boolean }).startSkipsWait === true;
      const stopped = stoppedBy(saved, caught);
      const e = stopped === "loggedOut" ? new LoggedOutError() : caught;
      const error = messageOf(e);
      const next: Saved = {
        ...(await withProfile(saved)),
        error,
        ...(stopped ? { stopped } : {}),
        ...(saved.restored && isForbidden(caught) ? { restored: "refused" as const } : {}),
      };
      // An error kept by 0.4.10 has no time, and gets none: it began before now.
      if (saved.error !== error) next.errorSince = now();
      // The place did not say again that its data is another: it is only out of reach for now.
      if (!stopped && saved.stopped === "otherData") delete next.stopped;
      save(next);
      throw Object.assign(e instanceof Error ? e : new Error(messageOf(e)), {
        applied: applied + replaced,
      });
    } finally {
      if (applied > 0 || received > 0) deps.changed();
    }
  }

  /** The kept key, or MissingKeyError (noted, so Settings asks for the passphrase). */
  async function loadKey(saved: Saved): Promise<SyncKey> {
    let raw: Uint8Array | null;
    try {
      raw = await keys.load();
    } catch (e) {
      lastFailed = true;
      lastAttempt = now();
      throw new Error(`The sync key could not be read on this device: ${messageOf(e)}`, {
        cause: e,
      });
    }
    if (!raw) {
      const missing = new MissingKeyError();
      write({ ...saved, error: missing.message, needsKey: true });
      throw missing;
    }
    return keyFromRaw(raw);
  }

  /** A sync with the saved place and key (inside `exclusive`). */
  async function once(onProgress?: (m: string) => void) {
    let saved = read();
    if (!saved) throw new Error("Sync is not set up on this device.");
    // A place saved by an older version with its secret in plain storage: moved to the key store now.
    const place = await keepSecret(saved.place);
    if (place !== saved.place) {
      saved = { ...saved, place };
      write(saved);
    }
    return run(saved, await loadKey(saved), onProgress);
  }

  /** The place and its vault and key, after `secret` (passphrase or recovery key) opened it. */
  async function opened(secret: string) {
    const saved = read();
    if (!saved) throw new Error("Sync is not set up on this device.");
    const store = await storeOf(saved.place);
    const vault = await readVault(store);
    if (!vault)
      throw new Error(`${placeName(store.kind, "The")} no longer holds this device's sync data.`);
    const key = await unlockVault(vault, secret);
    return { saved, store, vault, key };
  }

  /**
   * Open the data in a place (join) or start new data there (start). The key is kept on this
   * device before a new vault is written, so no vault exists that no device can open.
   */
  async function connect(store: SyncStore, how: SetUpHow, passphrase: string | null) {
    const vault = await readVault(store);
    if (how === "join") {
      if (!vault) {
        const slow =
          store.kind === "folder"
            ? " A synced folder can take a few minutes to bring the files."
            : "";
        throw new OurError(
          `There is no sync data ${placeName(store.kind, "in")} yet.${slow} To start sync from this device, press Back and choose Start syncing from this device.`,
        );
      }
      if (passphrase === null) throw new Error("Type the passphrase of your synced data.");
      const key = await unlockVault(vault, passphrase);
      await keys.save(key.raw);
      return { key, recoveryKey: null };
    }
    if (vault) {
      throw new Error(
        `${placeName(store.kind, "This")} already holds Vuurtoren sync data. Choose Join your synced data and type its passphrase.`,
      );
    }
    if (await holdsVuurtorenData(store)) {
      throw new Error(
        `${placeName(store.kind, "This")} already holds files from other devices, but not yet the file that opens them. If they sync here, wait until everything has arrived and choose Join your synced data. To start over, remove the vuurtoren folder there first.`,
      );
    }
    const made = await createVault(passphrase, deps.cost);
    await keys.save(made.key.raw);
    try {
      await writeVault(store, made.vault, true);
    } catch (e) {
      await keys.forget().catch(() => undefined);
      throw e;
    }
    return { key: made.key, recoveryKey: made.recoveryKey };
  }

  const services: SyncServices = {
    async syncStatus() {
      const saved = read();
      const now = status(saved);
      const place = saved?.place;
      if (!now.place || place?.kind !== "server" || now.place.code) return now;
      const token = place.kept
        ? (keptToken ?? (await tokens.load().catch(() => null)))
        : place.token;
      // The server's own token takes any device, and starts otherwise.
      return token?.startsWith("ksync_")
        ? { ...now, place: { ...now.place, syncToken: true } }
        : now;
    },

    // Asks the database, so it can wait behind an import. `syncStatus` must not.
    async newerSynced() {
      return repo.hasNewerEvents();
    },

    async setUpSync(place, how, passphrase, deviceName, onProgress) {
      setups++;
      return exclusive(async () => {
        const name = deviceName.trim().slice(0, 60) || defaultName();
        const kept = await keepSecret(place);
        const store = await storeOf(kept);
        onProgress?.(how === "join" ? "Opening your synced data" : "Setting up sync");
        const { key, recoveryKey } = await connect(store, how, passphrase);
        // One place per device: a computer leaving the folder it shares with its phones tells them
        // so.
        if (read()?.place.kind === "folder" && kept.kind !== "folder")
          await deps.lanMoved?.().catch(() => undefined);
        const saved: Saved = {
          place: kept,
          deviceName: name,
          last: null,
          error: null,
          devices: [],
          ...(how === "start" ? { fill: true as const, began: true as const } : {}),
        };
        write(saved);
        writePaired(null);
        // Sync is set up from here on: a first sync that does not finish is kept as the error
        // (it tries again by itself), and a new recovery key is still shown.
        try {
          await run(saved, key, onProgress);
        } catch {
          // Kept in the saved status.
        }
        return { ...status(read()), created: recoveryKey !== null, recoveryKey };
      });
    },

    async replaceSyncData(place, passphrase, deviceName, onProgress) {
      setups++;
      return exclusive(async () => {
        const name = deviceName.trim().slice(0, 60) || defaultName();
        const kept = await keepSecret(place);
        const store = await storeOf(kept);
        if (!store.archive)
          throw new Error(`Sync cannot start again ${placeName(store.kind, "in")}.`);
        // The other devices' names, when this device can still read the old data.
        let names: Record<string, string> = {};
        const before = read();
        // The key this device has now: back in place if starting again fails.
        let oldKey: SyncKey | null = null;
        if (before) oldKey = await loadKey(before).catch(() => null);
        if (before && placeLabel(before.place) === placeLabel(kept)) {
          try {
            const old = oldKey ?? (await loadKey(before));
            names = Object.fromEntries(
              (await listDevices(store, old, deps.repo.deviceId)).map((d) => [d.id, d.name]),
            );
          } catch {
            // Without them the devices are called "A device" until they join again.
          }
        }
        onProgress?.("Moving the earlier sync data aside");
        const backup = await store.archive();
        onProgress?.("Setting up sync");
        let started: Awaited<ReturnType<typeof connect>>;
        try {
          started = await connect(store, "start", passphrase);
          await seedSyncData(deps.repo, store, started.key, {
            deviceName: name,
            names,
            ...(onProgress ? { onProgress } : {}),
          });
        } catch (e) {
          // Halfway is worse than not at all. The old data and this device's key go back.
          let back = false;
          if (backup && store.restore) {
            try {
              await store.restore(backup);
              back = true;
              // A server lets this device fill other folders only in data it made, and forgets
              // that when the data moves. A restored backup may be refused from here on.
              const saved = read();
              if (saved?.began && placeLabel(saved.place) === placeLabel(kept)) {
                const next = { ...saved };
                delete next.began;
                write(next);
              }
            } catch {
              // The backup stays where it is, under its name.
            }
          }
          if (oldKey) await keys.save(oldKey.raw).catch(() => undefined);
          throw new Error(
            back
              ? `Sync didn't start again. ${describeError(e).message} Your earlier sync data is back as it was.`
              : `Sync didn't start again. ${describeError(e).message} Your earlier sync data is kept as ${backup ?? "it was"}.`,
            { cause: e },
          );
        }
        const { key, recoveryKey } = started;
        const saved: Saved = {
          place: kept,
          deviceName: name,
          last: null,
          error: null,
          devices: [],
          began: true,
        };
        write(saved);
        writePaired(null);
        try {
          await run(saved, key, onProgress);
        } catch {
          // Kept in the saved status.
        }
        return { ...status(read()), created: true, recoveryKey, backup };
      });
    },

    async syncNow(onProgress) {
      return (await exclusive(() => once(onProgress))).status;
    },

    async replaceDevice(deviceId) {
      return exclusive(async () => {
        const saved = read();
        if (!saved) throw new Error("Sync is not set up on this device.");
        const next: Saved = {
          ...saved,
          replaces: [...new Set([...(saved.replaces ?? []), deviceId])],
        };
        write(next);
        return (await run(next, await loadKey(next))).status;
      });
    },

    async unlockSync(secret) {
      return exclusive(async () => {
        const { saved, key } = await opened(secret);
        await keys.save(key.raw);
        const back: Saved = { ...saved, needsKey: false, error: null };
        write(back);
        try {
          return (await run(back, key)).status;
        } catch {
          return status(read());
        }
      });
    },

    async changeSyncPassphrase(current, next) {
      await exclusive(async () => {
        const { store, vault, key } = await opened(current);
        await writeVault(store, await changePassphrase(vault, key, next, deps.cost));
      });
    },

    async newSyncRecoveryKey(current) {
      return exclusive(async () => {
        const { store, vault, key } = await opened(current);
        const made = await newRecoveryKey(vault, key, deps.cost);
        await writeVault(store, made.vault);
        return made.recoveryKey;
      });
    },

    async stopSync() {
      // At once, without waiting for a sync that runs (it can hang on an unreachable computer):
      // that sync saves nothing afterwards (`stops`). What was running (a setup too) is cleared
      // again when it ends, unless sync was set up again since.
      const mine = ++stops;
      const setupsBefore = setups;
      const name = read()?.deviceName ?? readPairing()?.name;
      if (name) deps.storage.setItem(NAME_KEY, name);
      await giveBack();
      const forget = async () => {
        await keys.forget();
        const place = read()?.place;
        // Its phones are told it stopped, not left with a folder nobody updates.
        if (place?.kind === "folder") await deps.lanMoved?.().catch(() => undefined);
        if (((place?.kind === "server" || place?.kind === "webdav") && place.kept) || readPaired())
          await tokens.forget();
        keptToken = null;
        writePaired(null);
        write(null);
        syncedAt = null;
        watched = null;
        built = null;
      };
      const before = running;
      await forget();
      // Not waited for: Stop is done now, whatever still runs.
      if (before)
        void before
          .catch(() => undefined)
          .then(() => (stops === mine && setups === setupsBefore ? forget() : undefined))
          .catch(() => undefined);
    },

    async phoneHandover() {
      if (!read()) return null;
      const raw = await keys.load();
      return raw ? toBase64(raw) : null;
    },

    async startForPhones(folder, deviceName) {
      return exclusive(async () => {
        const now = read();
        if (now) {
          // A folder already (this one, or Syncthing's): the phones join it.
          if (now.place.kind === "folder")
            return { ...status(now), recoveryKey: null, folder: now.place.path };
          throw new OurError(
            `This computer syncs through ${placeName(placeKind(now.place))}. On your phone, choose ${placeName(placeKind(now.place))} too in Settings → Your devices.`,
          );
        }
        const place: SyncPlace = { kind: "folder", path: folder };
        const store = storeFor(place);
        const { key, recoveryKey } = await connect(store, "start", null);
        const saved: Saved = {
          place,
          deviceName: deviceName.trim().slice(0, 60) || defaultName(),
          last: null,
          error: null,
          devices: [],
          fill: true,
          began: true,
        };
        write(saved);
        try {
          await run(saved, key);
        } catch {
          // Kept in the saved status.
        }
        return { ...status(read()), recoveryKey, folder };
      });
    },

    async connectServer(typed, deviceName, onProgress) {
      return exclusive(async () => {
        const invitation = pendingLink && parseConnectLink(pendingLink);
        const handling =
          invitation &&
          "code" in typed &&
          invitation.code === typed.code &&
          invitation.server === typed.server &&
          invitation.pinned === typed.pinned
            ? pendingLink
            : null;
        let link = typed;
        // The typed code: the user's computer typed by its home address, no QR code. It proves it
        // knows the code before anything is sent, then is trusted like a scanned one.
        const home =
          "code" in link && !("pinned" in link && link.pinned) ? typedComputer(link.server) : null;
        if (home && "code" in link && deps.desktop?.probe) {
          onProgress?.("Checking that it's your computer…");
          const pinned = await proveComputer(home, link.code, deps.desktop.probe);
          if (pinned) link = { server: home, code: link.code, pinned };
        }
        const now = read();
        /** The same computer pairs this phone again: its place is replaced once that worked. */
        let repairing = false;
        const there = placeName("pinned" in link && link.pinned ? "computer" : "server");
        onProgress?.(`Reaching ${there}…`);
        // The same computer at a new address (its certificate is the same): only the address
        // changes, the phone stays paired.
        if (
          now?.place.kind === "server" &&
          now.place.pinned &&
          "pinned" in link &&
          link.pinned === now.place.pinned
        ) {
          const moved: Saved = {
            ...now,
            place: { ...now.place, url: link.server.replace(/\/+$/, "") },
          };
          write(moved);
          const key = await keys.load();
          let synced = false;
          if (key) {
            try {
              await run(moved, await keyFromRaw(key), onProgress);
              synced = true;
            } catch (e) {
              // Out of reach for now (a firewall, the Wi-Fi), or busy (a 503 while it starts, a
              // 429): the new address stays saved and sync tries it again. Only an answer that
              // turns this phone away pairs again, below.
              if (!turnedAway(e)) throw e;
            }
          }
          if (synced) {
            if (pendingLink === handling) spend(handling);
            return status(read());
          }
          // The computer doesn't take this phone any more (it was removed there, or the key is
          // gone): pair again with the new code. The data here and this device stay the same,
          // and so does the place until the new pairing has worked.
          repairing = true;
        }
        // One place per device. A phone linked to its computer takes only that computer's code
        // (the move above): another computer's code, even one that works there, waits for Stop
        // syncing, so a QR code someone else made can't move the phone's data.
        if (now && !repairing)
          throw new Error(
            now.place.kind === "server" && now.place.pinned && "pinned" in link && link.pinned
              ? "This is a different computer. To connect to it, choose Stop syncing first."
              : "Stop syncing first, then connect to another server.",
          );
        // In the app the request goes through it (no CORS setup on the server).
        const pinned = "pinned" in link ? link.pinned : undefined;
        const fetch = deps.desktop ? desktopFetch(deps.desktop, pinned) : deps.fetch;
        // The name the app shows for this device; the server's page lists it under this name.
        // Your computer asks "Is this your phone?" with the phone's model instead.
        const name = (deviceName.trim() || defaultName()).slice(0, 60);
        const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
        const label = pinned ? pairedLabel(name, ua, deps.phone ?? false) : name;
        const paired = await pairWithServer(link, label, fetch, () =>
          onProgress?.("Say yes on your computer: it asks whether this is your phone."),
        );
        onProgress?.(`Connected to ${there}. Checking the key…`);
        await tokens.save(paired.token);
        keptToken = paired.token;
        if (pendingLink === handling) spend(handling);
        if (!pinned || !paired.key) {
          // A server that holds no sync data yet (new, or after Start new sync): this device
          // starts it. Unknown when the check fails: the first visit still offers joining.
          let empty: boolean | undefined;
          try {
            // Your computer answers only with its certificate pinned.
            const place: SyncPlace = {
              kind: "server",
              url: paired.url,
              token: "",
              kept: true,
              ...(pinned ? { pinned } : {}),
            };
            empty = !(await readVault(await storeOf(place)));
          } catch {
            // Ignored here: setting up reads the server again (`connect`) and shows the error.
          }
          if (repairing) write(null);
          writePaired({ url: paired.url, name, ...(empty === undefined ? {} : { empty }) });
          return status(null);
        }
        // "Connect a phone": the computer handed over the key, so the phone joins at once.
        const place: SyncPlace = {
          kind: "server",
          url: paired.url,
          token: "",
          kept: true,
          pinned,
        };
        const store = await storeOf(place);
        const vault = await readVault(store);
        if (!vault) throw new Error("Your computer has no sync data yet. Show the QR code again.");
        const key = await keyFromRaw(fromBase64(paired.key));
        await checkKey(vault, key);
        await keys.save(key.raw);
        const saved: Saved = {
          place,
          deviceName: name,
          last: null,
          error: null,
          devices: [],
        };
        write(saved);
        writePaired(null);
        onProgress?.("Bringing your data over…");
        try {
          await run(saved, key, onProgress);
        } catch {
          // Kept in the saved status; it tries again by itself.
        }
        return status(read());
      });
    },

    async scanConnectLink() {
      return deps.scanQr ? deps.scanQr() : null;
    },

    async cancelScan() {
      await deps.cancelScan?.();
    },

    async pendingConnectLink() {
      const links = (await deps.links?.take()) ?? [];
      const spent = readSpent();
      const fresh = links.filter((l) => parseConnectLink(l) && !spent.includes(linkHash(l.trim())));
      pendingLink = fresh.at(-1) ?? pendingLink;
      return pendingLink;
    },

    dismissConnectLink(link) {
      if (pendingLink === link) spend(link);
    },

    async pickSyncFolder() {
      return deps.desktop ? deps.desktop.pickFolder() : null;
    },

    syncBeforeLeaving() {
      // Hidden, then closed: both ask, one sync answers.
      leaving ??= leave().finally(() => (leaving = null));
      return leaving;
    },
  };

  /**
   * Stop syncing on a server: it forgets this device's token, so its page lists the device no
   * more and the passphrase right is free again. The request is sent, not waited for: offline,
   * or on a server that does not know it, the token stays there until Remove. Your computer
   * forgets a phone with its own Remove.
   */
  async function giveBack(): Promise<void> {
    const saved = read();
    // The server dropped or refused the token already.
    if (saved?.stopped === "loggedOut" || saved?.stopped === "refused") return;
    const paired = saved ? null : readPaired();
    const place: SyncPlace | undefined =
      saved?.place ?? (paired ? { kind: "server", url: paired, token: "", kept: true } : undefined);
    if (place?.kind !== "server" || place.pinned) return;
    let token: string;
    try {
      token = ((await withToken(place)) as { token: string }).token;
    } catch {
      return;
    }
    const fetch = deps.desktop ? desktopFetch(deps.desktop) : deps.fetch;
    void serverStore(place.url, token, fetch)
      .giveBack()
      .catch(() => undefined);
  }

  /** Send what is not sent yet, if anything (never throws). */
  async function leave(): Promise<void> {
    const saved = read();
    if (!saved || saved.needsKey || saved.stopped || now() < waitUntil) return;
    if (syncedAt !== null && (await repo.head()).seq === syncedAt) return;
    try {
      await exclusive(() => once());
    } catch {
      // Kept in the saved status; the next sync tries again.
    }
  }

  /** Should `why` sync now? */
  async function due(why: AutoSync): Promise<boolean> {
    const since = now() - lastAttempt;
    if (now() < waitUntil && !(why === "start" && startSkipsWait)) return false;
    if (lastFailed && since < PULL_EVERY_MS) return false;
    switch (why) {
      case "start":
        return true;
      case "focus":
        return since >= MIN_GAP_MS;
      case "timer":
        return since >= PULL_EVERY_MS;
      case "local": {
        const seq = (await repo.head()).seq;
        if (seq === syncedAt) {
          watched = null;
          return false;
        }
        if (watched?.seq !== seq) {
          watched = { seq, since: now() };
          return false;
        }
        return now() - watched.since >= QUIET_MS;
      }
    }
  }

  /**
   * Sync by itself when `why` makes it due. `ran`: a sync ran; `changed`: changes came in (also
   * when the sync failed after them); `error`: why it failed, or null.
   */
  async function auto(why: AutoSync): Promise<{
    ran: boolean;
    changed: boolean;
    applied: number;
    error: unknown;
    /** The place this device syncs through, for the message when it failed. */
    place: PlaceKind | null;
    /** Sync stopped by itself (`SyncStatus.stopped`). */
    stopped: SyncStatus["stopped"];
    /** A restored backup is why the place turned this device away (`SyncStatus.restored`). */
    restored?: true;
  }> {
    const saved = read();
    const place = saved ? placeKind(saved.place) : null;
    // Its own data may be back: one look when the app starts. A refused sign-in is not tried.
    const again = saved?.stopped === "otherData" && why === "start" && (await due(why));
    if (saved?.stopped && !again) {
      const error =
        saved.stopped === "loggedOut"
          ? new LoggedOutError()
          : new SyncPlaceError(saved.error ?? "", { refused: saved.stopped === "refused" });
      const restored = saved.restored === "refused" ? { restored: true as const } : {};
      const idle = { ran: false, changed: false, applied: 0 };
      return { ...idle, error, place, stopped: saved.stopped, ...restored };
    }
    // The place asked to wait: Try again gets the reason again and nothing is sent, unless the wait
    // lets a start go first.
    const waiting = now() < waitUntil && !(why === "start" && startSkipsWait);
    if (saved && waiting) {
      return { ran: false, changed: false, applied: 0, error: waitError, place, stopped: null };
    }
    if (!saved || saved.needsKey || running || !(await due(why))) {
      return { ran: false, changed: false, applied: 0, error: null, place, stopped: null };
    }
    try {
      const r = await exclusive(() => once());
      return {
        ran: true,
        changed: r.changed,
        applied: r.applied,
        error: null,
        place,
        stopped: null,
      };
    } catch (e) {
      const applied = (e as { applied?: number }).applied ?? 0;
      const after = read();
      const stopped = after?.stopped ?? null;
      const restored = after?.restored === "refused" ? { restored: true as const } : {};
      return { ran: true, changed: applied > 0, applied, error: e, place, stopped, ...restored };
    }
  }

  /**
   * The language server of the server this device syncs with, for a device without one of its
   * own: the place's `/nlp` and its sync token. Null for other places and for the user's own
   * computer (a phone linked to its computer asks it only to add texts: `computerLanguageServer`).
   */
  async function languageServer(opts: { evenWithOwn?: boolean } = {}): Promise<{
    url: string;
    token: string;
    fetch?: typeof globalThis.fetch;
  } | null> {
    if (bundledNlp && !opts.evenWithOwn) return null;
    // The server logged this device out or refused its token, so the token is not sent there. A
    // server with different sync data still accepts it.
    const stopped = read()?.stopped;
    if (stopped === "loggedOut" || stopped === "refused") return null;
    const saved = read()?.place;
    const pairedUrl = saved ? null : readPaired();
    const place: SyncPlace | undefined =
      saved ?? (pairedUrl ? { kind: "server", url: pairedUrl, token: "", kept: true } : undefined);
    if (place?.kind !== "server" || place.pinned) return null;
    let token: string;
    try {
      token = place.kept ? ((await withToken(place)) as { token: string }).token : place.token;
    } catch {
      return null;
    }
    return {
      url: `${place.url.replace(/\/+$/, "")}/nlp`,
      token,
      // In the app the requests go through it, like sync's (no CORS setup on the server).
      ...(deps.desktop ? { fetch: desktopFetch(deps.desktop) } : {}),
    };
  }

  /**
   * The language server of the computer this phone is paired with, for adding texts only: the
   * computer's `/nlp`, the phone's sync token, and a fetch that trusts only the computer's pinned
   * certificate. `unusable` when the phone is paired but can't use it (sync stopped, the token
   * can't be read): what to do instead. Null for any other place.
   */
  async function computerLanguageServer(): Promise<ComputerLink | null> {
    const saved = read();
    const place = saved?.place;
    if (place?.kind !== "server" || !place.pinned || !deps.desktop) return null;
    // The computer refused this phone's token, so it is not sent there again.
    if (saved?.stopped === "loggedOut" || saved?.stopped === "refused")
      return { unusable: syncFailed("computer", saved.stopped) };
    let token: string;
    try {
      token = place.kept ? ((await withToken(place)) as { token: string }).token : place.token;
    } catch {
      token = "";
    }
    if (!token) return { unusable: COMPUTER_NO_TOKEN };
    const base = place.url.replace(/\/+$/, "");
    return {
      url: `${base}/nlp`,
      token,
      syncHealth: `${base}/api/health`,
      fetch: desktopFetch(deps.desktop, place.pinned, IMPORT_TIMEOUT_SECS),
      check: desktopFetch(deps.desktop, place.pinned, COMPUTER_CHECK_SECS),
    };
  }

  return {
    services,
    auto,
    languageServer,
    computerLanguageServer,
    configured: () => read() !== null,
    /** Sync is set up and no sync has finished yet, so what the others wrote is not here. */
    firstSyncPending: () => {
      const saved = read();
      return saved !== null && !saved.last;
    },
  };
}
