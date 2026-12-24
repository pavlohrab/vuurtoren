/**
 * The sync engine: this device's new events go up as sealed files, the other devices' files
 * come down and are imported in clock order (`importEvents`), with at most one replay per
 * sync. Images and sounds the events refer to travel as sealed blobs under names that do not
 * reveal them.
 *
 * Layout under the place's root:
 *
 *   vuurtoren/vault.json                         the data key under the passphrase and recovery locks
 *   vuurtoren/devices/<device>/<lastId>.kev      events of one device, oldest first
 *   vuurtoren/devices/<device>/<lastId>.base.kev a part of the device's folded events
 *   vuurtoren/devices/<device>/<lastId>.refused.kev  events the other devices refused, sent again
 *   vuurtoren/devices/<device>/device.kev        the device's name and when it last wrote
 *   vuurtoren/blobs/<hmac>.kbl                   an image or sound
 *   vuurtoren/devices/<device>/analyses/<hmac>.kan  a text's analysis, as this device made it
 *
 * Each file holds a device's events after one id up to another (`after`, `last`), and every
 * file is sealed with its path, so a file moved or renamed by the place does not open. A
 * device only writes its own folder and blobs, so places that copy files around (Syncthing,
 * Dropbox) never see two devices write the same file.
 *
 * Text bundles: a text's analysis, grammar hits and per-sentence extras are derived data, never
 * events. A device that made them (it has a language server) puts them in its own `analyses`
 * folder; a device with a text it has no analysis of looks there, so a phone without a language
 * server reads what the computer analysed. Their names hide the text (HMAC of its id and content
 * hash), and like everything else they are sealed with the passphrase.
 */
import { Gunzip, gzipSync } from "fflate";
import { compareHlc, isUlid } from "../ids.js";
import { isBlobId } from "../library.js";
import type { VuurtorenRepository } from "../repository.js";
import type { AppEvent, SyncEvent, TextAnalysisState, TextBundle } from "../types.js";
import {
  type SyncKey,
  type Argon2Cost,
  type VaultFile,
  changePassphrase,
  checkKey,
  createVault,
  newRecoveryKey,
  hiddenName,
  DamagedVaultError,
  parseVault,
  seal,
  unlockVault,
  unseal,
  vaultId,
} from "./crypto.js";
import { placeName } from "./place.js";
import { type SyncStore, isForbidden, isRefused } from "./store.js";

const ROOT = "vuurtoren";
export const VAULT_PATH = `${ROOT}/vault.json`;
const DEVICES = `${ROOT}/devices`;
const BLOBS = `${ROOT}/blobs`;
const MiB = 1024 * 1024;
/** Events per segment file. */
const SEGMENT_EVENTS = 2000;
/** JSON bytes per segment file (a single larger event goes alone). */
const SEGMENT_BYTES = 4 * MiB;
/** A folded part closes at the first file end past this many JSON bytes. */
const BASE_BYTES = 8 * MiB;
/** No part grows past this, even inside one old file. */
const BASE_MAX_BYTES = 16 * MiB;
/**
 * The most JSON one file may hold. Sealed and gzipped it stays under the 64 MiB a Vuurtoren
 * server and the desktop app accept; reading stops past 64 MiB.
 */
const MAX_FILE_BYTES = 60 * MiB;
const MAX_READ_BYTES = 64 * MiB;
/** A device's segment files are folded past this many. */
const FOLD_AFTER = 100;
/** Folds between two refolds of everything (only when compaction removed something). */
const REFOLD_EVERY = 10;
/** device.kev is written when something was sent, else at most this often. */
const ANNOUNCE_MS = 3_600_000;
/** The devices' names are read when something came in or went out, else at most this often. */
const DEVICES_EVERY_MS = 3_600_000;
/** How long a file that does not open is tried again before it is left out. */
const RETRY_FOR_MS = 3_600_000;
/** How long a file waits for the one before it (still being copied) before it is taken anyway. */
const GAP_WAIT_MS = 86_400_000;
/** Missing blobs: how many are remembered, how long, and how many are fetched per sync. */
const MISSING_MAX = 1000;
const MISSING_MS = 30 * 86_400_000;
const MISSING_PER_SYNC = 200;
/** Text bundles sent and fetched per sync, so a sync stays quick; the rest come next time. */
const BUNDLES_OUT_PER_SYNC = 20;
const BUNDLES_IN_PER_SYNC = 20;
/** A text with an analysis but no extras looks for another device's at most this often. */
const EXTRAS_RETRY_MS = 15 * 60_000;
/**
 * A text whose grammar is older than the app's, after a bundle brought no newer grammar: asked
 * again this often (the other device may update its language server later).
 */
const GRAMMAR_RETRY_MS = 24 * 3_600_000;
/**
 * A bundle without its grammar or extras waits this long after the analysis before it's sent:
 * they are made right after, and then it goes once, full. After that it goes as it is (a phone
 * can't read the text at all without it) and the rest follows.
 */
const PARTIAL_BUNDLE_WAIT_MS = 2 * 60_000;
/** Blob ids known to be in the place, remembered so blobs are not listed every sync. */
const KNOWN_BLOBS = 1000;
const PROBLEMS_KEPT = 50;
const NAME_MAX = 64;
const SEGMENT = /^([0-7][0-9A-HJKMNP-TV-Z]{25})(\.base)?\.kev$/;
/** Not a name of `SEGMENT`, so 0.4.9 and older leave the file alone. */
const REFUSED = /^[0-7][0-9A-HJKMNP-TV-Z]{25}\.refused\.kev$/;
const DEVICE_ID = /^[0-9A-Za-z_]{1,64}$/;

interface SegmentFile {
  format: 2;
  device: string;
  /** This device's events after this id ("" from the start)… */
  after: string;
  /** …up to this one, the file's name. */
  last: string;
  events: SyncEvent[];
}

/** A device that syncs to this place. */
export interface SyncDevice {
  id: string;
  name: string;
  /** When it last wrote its name (ms): its last sync, give or take an hour. */
  at: number;
  /** This device. */
  self: boolean;
}

/** Something sync left out or is waiting on. */
export interface SyncProblem {
  /** A file of the place, or an event id. */
  what: string;
  /** Why, in plain words. */
  error: string;
  /**
   * Left out for good (a file that never opened, a change too big to send), or kept but not
   * applied (an event a projection cannot apply). Else it is tried again next sync.
   */
  leftOut: boolean;
}

/** Bookkeeping kept on this device only (`repo.syncState`). */
interface SyncState {
  /** The vault this state belongs to (`vaultId`): another vault starts over. */
  vault: string;
  /** This device never finished joining: its profile and minutes wait for the account's. */
  joining?: true;
  /** Last own event id sent. */
  sent?: string;
  /** Last event id imported, per other device. */
  received: Record<string, string>;
  /** Blobs the events referred to that were not in the place yet, with when first missed. */
  missing?: Record<string, number>;
  /** Blob ids known to be in the place, newest last. */
  blobs?: string[];
  /** The name and time last written to device.kev. */
  announced?: { name: string; at: number; replaces?: string[] };
  /** Folds so far, and events compaction removed since the last refold. */
  folds?: number;
  compacted?: number;
  /** When the devices' names were last read. */
  listedAt?: number;
  /** Files that did not open yet or wait for an earlier file, by path, with since when. */
  retries?: Record<string, { error: string; since: number }>;
  /** What was left out, newest last. */
  problems?: SyncProblem[];
  /**
   * The device that sent again what the other devices refused, if there was any (`sendRefused`).
   * A backup takes this along, so a device restored from it looks once more. `true` is from a
   * test build.
   */
  refusedSent?: string | true;
  /** The other devices' files of refused events taken here, by path. */
  refusedTaken?: string[];
  /** Per text, the bundle sent from or taken into this device (`bundleStamp`). */
  bundles?: Record<string, string>;
  /**
   * Per text, the path of the bundle file this device put in its folder: removed when the text
   * is deleted, or replaced when the text changed (a new content hash gives a new name).
   */
  sentBundles?: Record<string, string>;
  /** Texts with an analysis but no extras, with when another device's bundle was last asked. */
  extrasAsked?: Record<string, number>;
  /** Texts with extras whose newer bundle may still come, with when it was last asked. */
  newerAsked?: Record<string, number>;
  /** Texts with older grammar whose last bundle brought no newer grammar, with when. */
  grammarKept?: Record<string, number>;
}

export interface SyncSummary {
  sent: number;
  received: number;
  /** The log was replayed because some events were older than its end. */
  rebuilt: boolean;
  /**
   * Every device of the place, read when something came in or went out and at least hourly;
   * null when this sync did not read them.
   */
  devices: SyncDevice[] | null;
  /** What this sync left out or is waiting on. */
  problems: SyncProblem[];
}

/** File sizes the engine works with; tests make them small. */
export interface SyncLimits {
  /** Events per segment file. */
  segmentEvents: number;
  /** JSON bytes per segment file (a single larger event goes alone). */
  segmentBytes: number;
  /** A folded part closes at the first file end past this many JSON bytes. */
  baseBytes: number;
  /** A device's segment files are folded past this many. */
  foldAfter: number;
}

const LIMITS: SyncLimits = {
  segmentEvents: SEGMENT_EVENTS,
  segmentBytes: SEGMENT_BYTES,
  baseBytes: BASE_BYTES,
  foldAfter: FOLD_AFTER,
};

export interface SyncOptions {
  /** This device's name, shown on the others ("Laptop", "Phone"). */
  deviceName: string;
  /**
   * Devices this one replaces (the same phone before a reinstall): they stay in the place, with
   * their history, but no device lists them any more.
   */
  replaces?: string[];
  now?: () => number;
  onProgress?: (message: string) => void;
  /**
   * The app's grammar version: a text whose stored hits are older is asked for again, so a device
   * without a language server gets the newer hits another device made.
   */
  grammarVersion?: number;
  /** Tests only: smaller files. */
  testLimits?: Partial<SyncLimits>;
  /**
   * Whether a text whose extras this device has may still take another device's newer bundle
   * (its English from AI came after the offline English this device took). Asked again now and
   * then, and once more before the newer bundle is stored. Without it, a bundle is taken once.
   */
  newerBundle?: (textId: string) => Promise<boolean>;
}

/** The place holds no Vuurtoren data (yet). */
export class NoVaultError extends Error {
  override readonly name = "NoVaultError";
  constructor() {
    super("There is no Vuurtoren data here yet.");
  }
}

/**
 * The place answered, and this device's sync data is not there: it holds different sync data, or a
 * server holds none. Trying again does not help until the data is put back.
 */
export class OtherDataError extends Error {
  override readonly name = "OtherDataError";
}

/** A file written by a newer Vuurtoren: waited on, never left out. */
class NewerFileError extends Error {
  override readonly name = "NewerFileError";
}

const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const decode = <T>(b: Uint8Array): T => JSON.parse(new TextDecoder().decode(b)) as T;
const jsonBytes = (v: unknown) => encode(v).length;
const deviceDir = (id: string) => `${DEVICES}/${id}`;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function readVault(store: SyncStore): Promise<VaultFile | null> {
  const bytes = await store.get(VAULT_PATH);
  if (!bytes) return null;
  try {
    return parseVault(bytes);
  } catch (e) {
    if (!(e instanceof DamagedVaultError)) throw e;
    throw new Error(
      `${placeName(store.kind, "The")} holds sync data Vuurtoren cannot use. It may be damaged.`,
      { cause: e },
    );
  }
}

/** Said when two devices start sync data in one place at once. */
const startedElsewhere = (store: SyncStore) =>
  `Another device started sync data ${placeName(store.kind, "in")} at the same moment. Choose Join your synced data instead.`;

/**
 * Write vault.json, then read it back: a place that did not keep it, or another device that
 * wrote its own at the same moment, shows here and not later as a lost recovery key. `isNew`:
 * a first vault, written with `create` where the place has it, so it never overwrites one.
 * The one way the vault is written.
 */
export async function writeVault(store: SyncStore, vault: VaultFile, isNew = false): Promise<void> {
  if (isNew && store.create) {
    if (!(await store.create(VAULT_PATH, encode(vault)))) throw new Error(startedElsewhere(store));
  } else await store.put(VAULT_PATH, encode(vault));
  const back = await readVault(store);
  if (!back) {
    throw new Error(
      `${placeName(store.kind, "The")} did not keep the file just written. Check that Vuurtoren may write there, then try again.`,
    );
  }
  if (JSON.stringify(back) !== JSON.stringify(vault)) {
    throw new Error(
      vaultId(back) === vaultId(vault)
        ? "Another device changed the passphrase or recovery key at the same moment. Try again."
        : startedElsewhere(store),
    );
  }
}

/** Anything Vuurtoren left in the place: device folders, images, a vault (or a copy of one). */
export async function holdsVuurtorenData(store: SyncStore): Promise<boolean> {
  const top = await store.list("vuurtoren");
  if (top.some((n) => n.startsWith("vault"))) return true;
  if (top.includes("devices") && (await store.list("vuurtoren/devices")).length > 0) return true;
  return top.includes("blobs") && (await store.list("vuurtoren/blobs")).length > 0;
}

/**
 * The key for a place: unlock its vault with the passphrase (or a recovery key), or, with
 * `create`, make a new vault when the place has none. `recoveryKey` is set only for a new vault:
 * it is shown once.
 */
export async function openVault(
  store: SyncStore,
  secret: string,
  create: boolean,
  cost?: Argon2Cost,
): Promise<{ key: SyncKey; recoveryKey: string | null }> {
  const vault = await readVault(store);
  if (vault) return { key: await unlockVault(vault, secret), recoveryKey: null };
  if (!create) throw new NoVaultError();
  const made = await createVault(secret, cost);
  await writeVault(store, made.vault, true);
  return { key: made.key, recoveryKey: made.recoveryKey };
}

/** Give the place's vault a new passphrase (the data key and every file stay as they are). */
export async function changeVaultPassphrase(
  store: SyncStore,
  key: SyncKey,
  passphrase: string,
  cost?: Argon2Cost,
): Promise<void> {
  const vault = await readVault(store);
  if (!vault) throw new NoVaultError();
  await writeVault(store, await changePassphrase(vault, key, passphrase, cost));
}

/** A new recovery key for the place's vault (the old one stops working). */
export async function renewRecoveryKey(
  store: SyncStore,
  key: SyncKey,
  cost?: Argon2Cost,
): Promise<string> {
  const vault = await readVault(store);
  if (!vault) throw new NoVaultError();
  const made = await newRecoveryKey(vault, key, cost);
  await writeVault(store, made.vault);
  return made.recoveryKey;
}

/** Blob ids an event refers to (a text's cover, the media of imported cards). */
export function blobRefs(e: AppEvent): string[] {
  const refs =
    e.type === "TextCoverSet"
      ? [e.blobId]
      : e.type === "NativeNotesAdded"
        ? Object.values(e.media ?? {})
        : [];
  return refs.filter(isBlobId);
}

/** Gunzip, refusing more than `max` bytes of output (a small file that unpacks to gigabytes). */
function gunzipAtMost(bytes: Uint8Array, max: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  const gunzip = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > max) throw new Error("A synced file unpacks to more than Vuurtoren reads.");
    parts.push(chunk);
  });
  // Small steps: one step unpacks to at most about a thousand times its size.
  const STEP = 4096;
  for (let i = 0; i < bytes.length; i += STEP) {
    gunzip.push(bytes.subarray(i, i + STEP), i + STEP >= bytes.length);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function pack(key: SyncKey, path: string, file: SegmentFile): Promise<Uint8Array> {
  return seal(key, gzipSync(encode(file), { level: 6 }), path);
}

async function unpack(key: SyncKey, path: string, bytes: Uint8Array): Promise<SegmentFile> {
  return decode<SegmentFile>(gunzipAtMost(await unseal(key, bytes, path), MAX_READ_BYTES));
}

async function packBlob(
  key: SyncKey,
  path: string,
  type: string,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const head = new TextEncoder().encode(type).slice(0, 255);
  const plain = new Uint8Array(2 + head.length + bytes.length);
  plain[0] = head.length >> 8;
  plain[1] = head.length & 0xff;
  plain.set(head, 2);
  plain.set(bytes, 2 + head.length);
  return seal(key, plain, path);
}

async function unpackBlob(
  key: SyncKey,
  path: string,
  sealed: Uint8Array,
): Promise<{ type: string; bytes: Uint8Array }> {
  const plain = await unseal(key, sealed, path);
  const n = plain.length >= 2 ? (plain[0]! << 8) + plain[1]! : -1;
  if (n < 0 || n > 255 || 2 + n > plain.length) throw new Error("A synced image is damaged.");
  return {
    type: new TextDecoder().decode(plain.slice(2, 2 + n)),
    bytes: plain.slice(2 + n),
  };
}

interface Segment {
  name: string;
  lastId: string;
  base: boolean;
}

/** A device's event files, by last id; on the same id the smaller segment comes first. */
function segments(names: string[]): Segment[] {
  return names
    .flatMap((name) => {
      const m = SEGMENT.exec(name);
      return m ? [{ name, lastId: m[1]!, base: !!m[2] }] : [];
    })
    .sort((a, b) =>
      a.lastId < b.lastId ? -1 : a.lastId > b.lastId ? 1 : Number(a.base) - Number(b.base),
    );
}

/**
 * The files of another device that may hold events after `cursor`, in the order to read them.
 * Reading skips a file that ends at or before what was read so far, so a device reads the
 * small segment files while they are there, and the folded parts only for what is gone.
 */
export function toImport(names: string[], cursor: string): string[] {
  return segments(names)
    .filter((s) => s.lastId > cursor)
    .map((s) => s.name);
}

/** A file's events, checked against its device and its name. Throws with the reason. */
function checkFile(
  file: SegmentFile,
  dev: string,
  seg: Segment,
): { after: string; last: string; events: SyncEvent[] } {
  if (!file || typeof file !== "object") throw new Error("This file is damaged.");
  if (typeof file.format === "number" && file.format > 2) {
    throw new NewerFileError("This file was written by a newer Vuurtoren. Update Vuurtoren.");
  }
  if (file.format !== 2) throw new Error("This file is damaged.");
  if (file.device !== dev) throw new Error("This file belongs to another device.");
  if (!Array.isArray(file.events)) throw new Error("This file is damaged.");
  const events = file.events.filter(
    (e): e is SyncEvent => !!e && typeof e === "object" && (e as SyncEvent).deviceId === dev,
  );
  const after = file.after;
  if (file.last !== seg.lastId || typeof after !== "string" || (after && !isUlid(after))) {
    throw new Error("This file does not hold what its name says.");
  }
  if (after >= seg.lastId || events.some((e) => !(e.id > after && e.id <= seg.lastId))) {
    throw new Error("This file does not hold what its name says.");
  }
  return { after, last: seg.lastId, events };
}

/** Every device of the place, with its name and when it last wrote it. */
export async function listDevices(
  store: SyncStore,
  key: SyncKey,
  self: string,
): Promise<SyncDevice[]> {
  const out: SyncDevice[] = [];
  const replaced = new Set<string>();
  for (const id of await store.list(DEVICES)) {
    if (!DEVICE_ID.test(id)) continue;
    const path = `${deviceDir(id)}/device.kev`;
    const bytes = await store.get(path);
    // An empty or foreign folder (some places keep folders whose files are gone) is no device.
    if (!bytes) continue;
    let info = { name: "A device", at: 0 };
    try {
      const raw = decode<{ name?: unknown; at?: unknown; replaces?: unknown }>(
        await unseal(key, bytes, path),
      );
      if (Array.isArray(raw.replaces))
        for (const r of raw.replaces) if (typeof r === "string") replaced.add(r);
      info = {
        name:
          typeof raw.name === "string" && raw.name.trim()
            ? raw.name.trim().slice(0, NAME_MAX)
            : "A device",
        at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0,
      };
    } catch {
      // Unreadable: listed without a name.
    }
    out.push({ id, name: info.name, at: info.at, self: id === self });
  }
  return out
    .filter((d) => d.self || !replaced.has(d.id))
    .sort((a, b) => Number(b.self) - Number(a.self) || b.at - a.at);
}

/**
 * One sync: send what is new here, then bring in what is new elsewhere. The first sync of a device
 * goes the other way around: the account's language profile takes the place of its own, which is
 * then never sent, so no other device sees it. The account's minutes a day win over its own too.
 */
export async function syncOnce(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  opts: SyncOptions,
): Promise<SyncSummary> {
  const now = opts.now ?? Date.now;
  const progress = opts.onProgress ?? (() => undefined);
  const limits = { ...LIMITS, ...opts.testLimits };
  const vault = await readVault(store);
  if (!vault) {
    const gone = `${placeName(store.kind, "The")} no longer holds this device's sync data.`;
    // Only a Vuurtoren server knows that it holds none, and it has to say so twice: a proxy whose
    // server is down answers 404 to everything, so its list fails. A folder may still be copying
    // or its drive is not there, and WebDAV or a computer can serve such a folder.
    if (store.kind === "server" && !(await store.list(ROOT)).includes("vault.json"))
      throw new OtherDataError(gone);
    throw new Error(gone);
  }
  const saved = (await repo.syncState()) as SyncState | null;
  const fresh = !(saved && saved.vault === vaultId(vault));
  try {
    await checkKey(vault, key);
  } catch (err) {
    // A whole vault that this device's key does not open: the place holds different sync data now.
    throw new OtherDataError(`${placeName(store.kind, "The")} now holds different sync data.`, {
      cause: err,
    });
  }
  const state: SyncState = fresh ? { vault: vaultId(vault), received: {} } : saved;
  // Pairing again keeps the old state, so it is no first sync.
  if (!saved || saved.joining) state.joining = true;
  const me = repo.deviceId;
  // Joining sync data started again from another device, which wrote this device's events for it:
  // go on after its last file there, not from the start (the importers would skip the
  // repeats, but they'd be sent and stored twice).
  if (fresh) {
    const mine = segments(await store.list(deviceDir(me))).at(-1);
    if (mine) state.sent = mine.lastId;
  }
  const problems: SyncProblem[] = [];
  const leaveOut = (p: SyncProblem) => {
    problems.push(p);
    const others = (state.problems ?? []).filter((q) => q.what !== p.what);
    state.problems = [...others, p].slice(-PROBLEMS_KEPT);
  };
  const retries = (state.retries ??= {});

  const known = new Set(state.blobs ?? []);
  const told = state.announced;
  const replaces = [...new Set(opts.replaces ?? [])].filter(
    (id) => DEVICE_ID.test(id) && id !== me,
  );
  const sameReplaces = (told?.replaces ?? []).join() === replaces.join();
  let sent = 0;
  const send = async () => {
    if (state.refusedSent !== me) {
      await sendRefused(repo, store, key, state.sent ?? "", limits);
      state.refusedSent = me;
      await repo.setSyncState(state);
    }

    // Send: blobs first, so a device that reads a segment finds what it refers to. Blobs known
    // to be in the place are remembered; the place's blobs are listed only for one that is not.
    let listed: Set<string> | null = null;
    const segmentBytes = limits.segmentBytes;
    for (;;) {
      const page = await repo.exportEvents(state.sent, limits.segmentEvents);
      if (page.length === 0) break;
      let events: SyncEvent[] = [];
      let bytes = 0;
      for (const e of page) {
        const size = jsonBytes(e);
        if (events.length > 0 && bytes + size > segmentBytes) break;
        events.push(e);
        bytes += size;
      }
      const last = events[events.length - 1]!.id;
      if (bytes > MAX_FILE_BYTES) {
        // One change bigger than any place takes: an empty file keeps the files in a row.
        leaveOut({
          what: last,
          error: "This change is too big to sync. It stays on this device.",
          leftOut: true,
        });
        events = [];
      }
      progress(`Sending ${sent + events.length} changes`);
      for (const id of new Set(events.flatMap((e) => blobRefs(e.event)))) {
        if (known.has(id)) continue;
        const name = `${await hiddenName(key, id)}.kbl`;
        listed ??= new Set(await store.list(BLOBS));
        if (!listed.has(name)) {
          const blob = await repo.getBlob(id);
          if (!blob) continue;
          const path = `${BLOBS}/${name}`;
          const sealed = await packBlob(key, path, blob.type, blob.bytes);
          if (sealed.length > MAX_FILE_BYTES) continue;
          await store.put(path, sealed);
          listed.add(name);
        }
        known.add(id);
      }
      const path = `${deviceDir(me)}/${last}.kev`;
      await store.put(
        path,
        await pack(key, path, { format: 2, device: me, after: state.sent ?? "", last, events }),
      );
      state.sent = last;
      state.blobs = [...known].slice(-KNOWN_BLOBS);
      sent += events.length;
      await repo.setSyncState(state);
    }
    const name = opts.deviceName.trim().slice(0, NAME_MAX) || "A device";
    if (
      sent > 0 ||
      !told ||
      told.name !== name ||
      !sameReplaces ||
      Math.abs(now() - told.at) >= ANNOUNCE_MS
    ) {
      const path = `${deviceDir(me)}/device.kev`;
      const info = replaces.length ? { name, at: now(), replaces } : { name, at: now() };
      await store.put(path, await seal(key, encode(info), path));
      state.announced = { name, at: now(), ...(replaces.length ? { replaces } : {}) };
      await repo.setSyncState(state);
    }
    await sendBundles(repo, store, key, state, leaveOut, now());
  };

  let received = 0;
  let rebuilt = false;
  /** A file is there and could not be taken yet, so more of its device is to come. */
  let waiting = false;
  const missing = missingOf(state, now());
  const receive = async () => {
    // Receive: every new file of every device, imported without a replay; one replay at the
    // end when some events were older than the log's end.
    const noteFailed = (failed: { id: string; error: string }[]) => {
      for (const f of failed) {
        leaveOut({ what: f.id, error: `A change could not be applied: ${f.error}`, leftOut: true });
      }
    };
    try {
      for (const dev of await store.list(DEVICES)) {
        if (dev === me || !DEVICE_ID.test(dev)) continue;
        let cursor = state.received[dev] ?? "";
        const names = await store.list(deviceDir(dev));
        for (const fileName of toImport(names, cursor)) {
          const seg = segments([fileName])[0]!;
          if (seg.lastId <= cursor) continue;
          const path = `${deviceDir(dev)}/${fileName}`;
          const bytes = await store.get(path);
          // Folded away since the listing: what replaced it comes next time.
          if (!bytes) {
            waiting = true;
            break;
          }
          let file: ReturnType<typeof checkFile>;
          try {
            file = checkFile(await unpack(key, path, bytes), dev, seg);
          } catch (err) {
            if (err instanceof NewerFileError) {
              waiting = true;
              problems.push({ what: path, error: err.message, leftOut: false });
              break;
            }
            // Tried again on the next syncs (it may still be arriving); after an hour, left out.
            const r = (retries[path] = {
              error: message(err),
              since: retries[path]?.since ?? now(),
            });
            if (now() - r.since < RETRY_FOR_MS) {
              waiting = true;
              problems.push({ what: path, error: r.error, leftOut: false });
              break;
            }
            delete retries[path];
            leaveOut({ what: path, error: r.error, leftOut: true });
            cursor = seg.lastId;
            state.received[dev] = cursor;
            await repo.setSyncState(state);
            continue;
          }
          if (file.after > cursor) {
            // A file before this one has not arrived yet. A later folded part may cover it;
            // else this one waits, and after a day it is taken anyway.
            const r = (retries[path] = {
              error: "Waiting for an earlier file of this device.",
              since: retries[path]?.since ?? now(),
            });
            if (now() - r.since < GAP_WAIT_MS) {
              waiting = true;
              problems.push({ what: path, error: r.error, leftOut: false });
              continue;
            }
            leaveOut({
              what: path,
              error: "Some changes of this device never arrived; the later ones were taken.",
              leftOut: true,
            });
          }
          delete retries[path];
          const events = file.events.filter((e) => e.id > cursor);
          progress(`Receiving ${received + events.length} changes`);
          for (const e of events) {
            for (const id of blobRefs(e.event)) if (!(id in missing)) missing[id] = now();
          }
          const r = await repo.importEvents(events, { deferReplay: true });
          received += r.added;
          noteFailed(r.failed);
          cursor = file.last;
          state.received[dev] = cursor;
          // The files these events need are saved with the checkpoint: a sync that stops before
          // fetching them still fetches them next time (a cover that failed once came back never).
          state.missing = missing;
          await repo.setSyncState(state);
        }
        // Files waited on that what was read since has passed.
        for (const path of Object.keys(retries)) {
          const m = path.startsWith(`${deviceDir(dev)}/`) && SEGMENT.exec(path.split("/").pop()!);
          if (m && m[1]! <= cursor) delete retries[path];
        }
        for (const name of names.filter((n) => REFUSED.test(n))) {
          const path = `${deviceDir(dev)}/${name}`;
          if (state.refusedTaken?.includes(path)) continue;
          const events = await readRefused(store, key, path, retries, problems, leaveOut, now());
          if (!events) {
            waiting = true;
            continue;
          }
          for (const e of events) {
            for (const id of blobRefs(e.event)) if (!(id in missing)) missing[id] = now();
          }
          // Events held already (the old device sent them itself) are skipped.
          const r = await repo.importEvents(events, { deferReplay: true });
          received += r.added;
          noteFailed(r.failed);
          (state.refusedTaken ??= []).push(path);
          state.missing = missing;
          await repo.setSyncState(state);
        }
      }
    } finally {
      // The one replay of this sync, also when it stopped early.
      const r = await repo.importEvents([]);
      rebuilt = r.rebuilt;
      noteFailed(r.failed);
    }
  };

  if (state.joining) {
    await receive();
    // A device's file of refused events can be taken while its first file still waits.
    const refusedOf = (state.refusedTaken ?? []).map((path) => path.split("/").at(-2)!);
    const taken = [...Object.keys(state.received), ...refusedOf];
    // Before the profiles: whoever listens for those reads the settings again too.
    const ownMinutes = await takeJoinedMinutes(repo, taken, state.sent);
    const profiles = await repo.takeJoinedProfiles(taken, state.sent);
    const unsent = profiles.unsent > 0 || ownMinutes;
    // The account's profile can be in a file that waits: this device's own is not sent till then.
    if (!waiting || (profiles.found > 0 && !unsent)) {
      delete state.joining;
      await repo.setSyncState(state);
    }
    if (!state.joining || !unsent) await send();
  } else {
    await send();
    await receive();
  }

  // A file that arrives on its own (its event came in an earlier sync) counts, so its screen
  // refreshes; with this sync's events it is already counted with them.
  const fetched = await fetchMissing(repo, store, key, missing, known, now());
  if (received === 0) received += fetched;
  state.missing = missing;
  state.blobs = [...known].slice(-KNOWN_BLOBS);
  await repo.setSyncState(state);
  // Texts that became readable count as received, so the screens refresh.
  received += await fetchBundles(
    repo,
    store,
    key,
    state,
    now(),
    opts.grammarVersion,
    opts.newerBundle,
  );

  await foldOwn(repo, store, key, state, progress, limits);
  let devices: SyncDevice[] | null = null;
  if (
    sent > 0 ||
    received > 0 ||
    !sameReplaces ||
    !state.listedAt ||
    now() - state.listedAt >= DEVICES_EVERY_MS
  ) {
    devices = await listDevices(store, key, me);
    state.listedAt = now();
    await repo.setSyncState(state);
  }
  return { sent, received, rebuilt, devices, problems };
}

/** The minutes a day, as the app stores them (`KEYS_050` in its liveSettings.ts). */
const MINUTES_KEY = "settings050.minutesPerDay";

/** The newest choice of minutes a day that `device` made after the event `after`. */
async function newestMinutes(repo: VuurtorenRepository, device: string, after = "") {
  let newest: { hlc: string; value: unknown } | null = null;
  for (;;) {
    const page = await repo.exportEvents(after, undefined, device);
    if (page.length === 0) return newest;
    for (const { hlc, event } of page)
      if (event.type === "SettingChanged" && event.key === MINUTES_KEY)
        if (!newest || compareHlc(hlc, newest.hlc) > 0) newest = { hlc, value: event.value };
    after = page.at(-1)!.id;
  }
}

/**
 * A device that joins: the minutes a day it chose before (after `sent`, so never sent) give way to
 * the account's, which are written again on top of them. True when `devices` have none, so its own
 * stay and are still to be sent.
 */
async function takeJoinedMinutes(
  repo: VuurtorenRepository,
  devices: string[],
  sent?: string,
): Promise<boolean> {
  const own = await newestMinutes(repo, repo.deviceId, sent);
  if (!own) return false;
  let theirs: typeof own | null = null;
  for (const device of new Set(devices)) {
    const found = await newestMinutes(repo, device);
    if (found && (!theirs || compareHlc(found.hlc, theirs.hlc) > 0)) theirs = found;
  }
  if (!theirs) return true;
  if (compareHlc(own.hlc, theirs.hlc) > 0 && own.value !== theirs.value)
    await repo.append({ type: "SettingChanged", key: MINUTES_KEY, value: theirs.value });
  return false;
}

/**
 * Send again, once, what the other devices refused. A backup restored with 0.4.9 or older sent its
 * events with the old device's name in their clocks. The other devices refused them and read on,
 * and an id before what they have read never comes again as an ordinary file, so these go in files
 * of their own, in this device's folder. This device's events after `sent` go the ordinary way.
 */
async function sendRefused(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  sent: string,
  limits: SyncLimits,
): Promise<void> {
  const me = repo.deviceId;
  let after = "";
  for (;;) {
    const page = await repo.refusedEvents(after, limits.segmentEvents);
    if (page.length === 0) return;
    const events: SyncEvent[] = [];
    let bytes = 0;
    let last = after;
    for (const e of page) {
      const size = jsonBytes(e);
      if (events.length > 0 && bytes + size > limits.segmentBytes) break;
      last = e.id;
      if (size > MAX_FILE_BYTES || (e.deviceId === me && e.id > sent)) continue;
      events.push(e);
      bytes += size;
    }
    if (events.length > 0) {
      const path = `${deviceDir(me)}/${last}.refused.kev`;
      await store.put(path, await pack(key, path, { format: 2, device: me, after, last, events }));
    }
    after = last;
  }
}

/**
 * The events of a file of `sendRefused`, or null when it is tried again on the next sync. One that
 * does not open for an hour is left out (no events); one of a newer format is waited on.
 */
async function readRefused(
  store: SyncStore,
  key: SyncKey,
  path: string,
  retries: NonNullable<SyncState["retries"]>,
  problems: SyncProblem[],
  leaveOut: (p: SyncProblem) => void,
  at: number,
): Promise<SyncEvent[] | null> {
  const bytes = await store.get(path);
  if (!bytes) return null;
  try {
    const file = await unpack(key, path, bytes);
    if (typeof file.format === "number" && file.format > 2) {
      throw new NewerFileError("This file was written by a newer Vuurtoren. Update Vuurtoren.");
    }
    if (file.format !== 2 || !Array.isArray(file.events)) throw new Error("This file is damaged.");
    delete retries[path];
    return file.events.filter((e) => !!e && typeof e === "object" && !!e.event);
  } catch (err) {
    if (err instanceof NewerFileError) {
      delete retries[path];
      problems.push({ what: path, error: err.message, leftOut: false });
      return null;
    }
    const since = retries[path]?.since ?? at;
    if (at - since < RETRY_FOR_MS) {
      retries[path] = { error: message(err), since };
      problems.push({ what: path, error: message(err), leftOut: false });
      return null;
    }
    delete retries[path];
    leaveOut({ what: path, error: message(err), leftOut: true });
    return [];
  }
}

/**
 * Format of a text bundle file. Format 2 (empty alignments as null, `extras.mtModel`, and since
 * 0.4.8 `extras.englishBy` and a `source` per sentence) only adds to format 1, so it is still
 * written as 1: older apps read it and skip what they don't know.
 * Readers take 1 and 2.
 */
interface BundleFile extends TextBundle {
  format: 1 | 2;
}

/**
 * Fill new sync data with everything this device holds: every device's events, each under that
 * device's own name, as ordinary files in their original order, with the blobs they use. Start
 * runs it after it made the vault, and so does starting sync again (SY-R) after the old data
 * moved aside. The importer stays as it is: a clean device that joins reads them as if each
 * device had written its own. This device's own events count as sent, the others' as received.
 * Events a device never sent here come when that device joins again, and it goes on after the
 * last file written for it (`syncOnce`).
 *
 * This device's folder is written first, so a server gives this device's token that folder. A
 * place may refuse another device's folder (an older server, your computer, a folder whose device
 * joined again meanwhile): that device is left out, and it brings its events when it joins.
 */
export async function seedSyncData(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  opts: {
    /** This device's name: its folder is written first, with it. */
    deviceName?: string;
    /** Names of the other devices (from the old data), else "A device". */
    names?: Record<string, string>;
    /**
     * Write the other devices' names too (default). Off, only the devices that sync here are
     * listed; their events still come.
     */
    announceOthers?: boolean;
    onProgress?: (message: string) => void;
    now?: () => number;
    testLimits?: Partial<SyncLimits>;
  } = {},
): Promise<{ devices: number; events: number }> {
  const vault = await readVault(store);
  if (!vault) throw new Error(`There is no sync data ${placeName(store.kind, "in")} to fill.`);
  await checkKey(vault, key);
  const limits = { ...LIMITS, ...opts.testLimits };
  const now = opts.now ?? Date.now;
  const me = repo.deviceId;
  const state: SyncState = { vault: vaultId(vault), received: {} };
  if (opts.deviceName !== undefined) {
    const name = opts.deviceName.trim().slice(0, NAME_MAX) || "A device";
    const path = `${deviceDir(me)}/device.kev`;
    await store.put(path, await seal(key, encode({ name, at: now() }), path));
    state.announced = { name, at: now() };
  }
  const known = new Set<string>();
  const listed = new Set(await store.list(BLOBS));
  let total = 0;
  let filled = 0;
  const others = (await repo.eventDevices()).filter((d) => d !== me && DEVICE_ID.test(d));
  for (const dev of [me, ...others]) {
    let after = "";
    try {
      for (;;) {
        const page = await repo.exportEvents(after, limits.segmentEvents, dev);
        if (page.length === 0) break;
        const events: SyncEvent[] = [];
        let bytes = 0;
        for (const e of page) {
          const size = jsonBytes(e);
          if (events.length > 0 && bytes + size > limits.segmentBytes) break;
          events.push(e);
          bytes += size;
        }
        for (const id of new Set(events.flatMap((e) => blobRefs(e.event)))) {
          if (known.has(id)) continue;
          const name = `${await hiddenName(key, id)}.kbl`;
          if (!listed.has(name)) {
            const blob = await repo.getBlob(id);
            if (!blob) continue;
            const path = `${BLOBS}/${name}`;
            const sealed = await packBlob(key, path, blob.type, blob.bytes);
            if (sealed.length > MAX_FILE_BYTES) continue;
            await store.put(path, sealed);
            listed.add(name);
          }
          known.add(id);
        }
        const last = events[events.length - 1]!.id;
        const path = `${deviceDir(dev)}/${last}.kev`;
        await store.put(
          path,
          await pack(key, path, { format: 2, device: dev, after, last, events }),
        );
        after = last;
        total += events.length;
        opts.onProgress?.(`Writing ${total} changes`);
      }
      if (dev !== me && opts.announceOthers !== false) {
        const name = (opts.names?.[dev] ?? "").trim().slice(0, NAME_MAX) || "A device";
        const path = `${deviceDir(dev)}/device.kev`;
        await store.put(path, await seal(key, encode({ name, at: now() }), path));
      }
    } catch (err) {
      if (dev === me || !isForbidden(err)) throw err;
    }
    if (dev === me) {
      if (after) state.sent = after;
    } else if (after) state.received[dev] = after;
    if (after || dev === me) filled++;
  }
  state.blobs = [...known].slice(-KNOWN_BLOBS);
  // Every event went out just now, with its own device in its clock.
  state.refusedSent = me;
  await repo.setSyncState(state);
  return { devices: filled, events: total };
}

/** What a bundle holds, in one string: a changed analysis, grammar or extras is sent again. */
export function bundleStamp(
  s: Pick<TextAnalysisState, "contentHash" | "analyzedAt" | "grammar" | "extrasAt">,
): string {
  return `${s.contentHash}:${s.analyzedAt}:${s.grammar ?? "-"}:${s.extrasAt ?? "-"}`;
}

const stampOf = (b: TextBundle) =>
  bundleStamp({
    contentHash: b.contentHash,
    analyzedAt: b.analyzedAt,
    grammar: b.grammar?.version ?? null,
    extrasAt: b.extras?.madeAt ?? null,
  });

async function bundleName(key: SyncKey, textId: string, hash: string): Promise<string> {
  return `${await hiddenName(key, `bundle:${textId}:${hash}`)}.kan`;
}

/**
 * Remove a bundle this device sent. A restored backup also lists the ones the device it was made
 * on sent, in that device's folder: where the place does not let this device remove one, it stays.
 */
async function removeSent(store: SyncStore, path: string): Promise<void> {
  try {
    await store.remove(path);
  } catch (err) {
    if (!isForbidden(err)) throw err;
  }
}

/**
 * Send the bundles of texts this device analysed (or whose grammar or extras it added) since it
 * last sent them. A bundle this device took from another is not sent back.
 */
async function sendBundles(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  state: SyncState,
  leaveOut: (p: SyncProblem) => void,
  at: number,
): Promise<void> {
  const done = (state.bundles ??= {});
  const sent = (state.sentBundles ??= {});
  // A deleted text's bundle leaves this device's folder (the place keeps nothing of it).
  const live = new Set((await repo.listTexts()).map((t) => t.id));
  for (const [textId, path] of Object.entries(sent)) {
    if (live.has(textId)) continue;
    await removeSent(store, path);
    delete sent[textId];
    delete done[textId];
    await repo.setSyncState(state);
  }
  const full = (s: TextAnalysisState) => s.grammar !== null && s.extrasAt !== null;
  const todo = (await repo.analysisStates())
    .filter((s) => done[s.textId] !== bundleStamp(s))
    .filter((s) => full(s) || at - s.analyzedAt >= PARTIAL_BUNDLE_WAIT_MS)
    .slice(0, BUNDLES_OUT_PER_SYNC);
  for (const s of todo) {
    const bundle = await repo.textBundle(s.textId);
    if (!bundle) continue;
    const json = encode({ format: 1, ...bundle } satisfies BundleFile);
    if (json.length > MAX_FILE_BYTES) {
      leaveOut({
        what: s.textId,
        error: "This text is too long to send its analysis. Other devices analyse it themselves.",
        leftOut: true,
      });
      done[s.textId] = bundleStamp(s);
      continue;
    }
    const path = `${deviceDir(repo.deviceId)}/analyses/${await bundleName(key, s.textId, s.contentHash)}`;
    await store.put(path, await seal(key, gzipSync(json, { level: 6 }), path));
    // The text changed since: its old bundle (another name) goes.
    const old = sent[s.textId];
    if (old && old !== path) await removeSent(store, old);
    sent[s.textId] = path;
    done[s.textId] = bundleStamp(s);
    await repo.setSyncState(state);
  }
}

/**
 * Take other devices' bundles of texts this device has no analysis of, then newer bundles of
 * texts `newer` lets change. Returns how many texts became readable or changed.
 */
async function fetchBundles(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  state: SyncState,
  at: number,
  grammarVersion = 0,
  newer?: (textId: string) => Promise<boolean>,
): Promise<number> {
  // Texts with no analysis, then texts whose analysis came without extras or grammar, or with
  // grammar older than the app's (asked again now and then: the other device may have made them
  // since).
  const asked = (state.extrasAsked ??= {});
  const states = await repo.analysisStates();
  const noExtras = states.filter(
    (s) => s.extrasAt === null || s.grammar === null || s.grammar < grammarVersion,
  );
  for (const id of Object.keys(asked)) {
    if (!noExtras.some((s) => s.textId === id)) delete asked[id];
  }
  // Texts that have a whole analysis and only older grammar: they keep the English they show.
  const oldGrammar = new Map(
    noExtras.filter((s) => s.extrasAt !== null && s.grammar !== null).map((s) => [s.textId, s]),
  );
  const kept = (state.grammarKept ??= {});
  for (const id of Object.keys(kept)) if (!oldGrammar.has(id)) delete kept[id];
  const wanted = [
    ...(await repo.unanalysedTexts()),
    ...noExtras.filter(
      (s) =>
        at - (asked[s.textId] ?? 0) >= EXTRAS_RETRY_MS &&
        at - (kept[s.textId] ?? -Infinity) >= GRAMMAR_RETRY_MS,
    ),
  ];
  for (const s of noExtras) if (wanted.includes(s)) asked[s.textId] = at;
  // Texts with extras: another device may have given them its English from AI since.
  const newerAsked = (state.newerAsked ??= {});
  const withExtras = new Map(states.filter((s) => !noExtras.includes(s)).map((s) => [s.textId, s]));
  for (const id of Object.keys(newerAsked)) if (!withExtras.has(id)) delete newerAsked[id];
  const again: TextAnalysisState[] = [];
  if (newer) {
    for (const s of withExtras.values()) {
      if (at - (newerAsked[s.textId] ?? 0) < EXTRAS_RETRY_MS) continue;
      newerAsked[s.textId] = at;
      if (await newer(s.textId)) again.push(s);
    }
  }
  if (wanted.length === 0 && again.length === 0) return 0;
  const me = repo.deviceId;
  const where = new Map<string, string>();
  for (const dev of await store.list(DEVICES)) {
    if (dev === me || !DEVICE_ID.test(dev)) continue;
    for (const name of await store.list(`${deviceDir(dev)}/analyses`)) {
      if (!where.has(name)) where.set(name, dev);
    }
  }
  if (where.size === 0) return 0;
  const done = (state.bundles ??= {});
  let took = 0;
  let tried = 0;
  for (const w of [...wanted, ...again]) {
    if (tried >= BUNDLES_IN_PER_SYNC) break;
    const isNewer = again.includes(w as TextAnalysisState);
    const name = await bundleName(key, w.textId, w.contentHash);
    const dev = where.get(name);
    if (!dev) continue;
    tried++;
    const path = `${deviceDir(dev)}/analyses/${name}`;
    try {
      const bytes = await store.get(path);
      if (!bytes) continue;
      const file = decode<BundleFile>(gunzipAtMost(await unseal(key, bytes, path), MAX_READ_BYTES));
      if (
        (file.format !== 1 && file.format !== 2) ||
        file.textId !== w.textId ||
        file.contentHash !== w.contentHash
      ) {
        continue;
      }
      const bundle: TextBundle = {
        textId: file.textId,
        contentHash: file.contentHash,
        analyzerVersion: file.analyzerVersion,
        analyzedAt: file.analyzedAt,
        tokens: file.tokens,
        grammar: file.grammar,
        extras: file.extras,
      };
      if (isNewer) {
        const mine = withExtras.get(w.textId)!;
        if (!bundle.extras || bundle.extras.madeAt <= mine.extrasAt!) continue;
        // Opened while the bundle came: the English shown stays.
        if (!(await newer!(w.textId))) continue;
      }
      const old = isNewer ? undefined : oldGrammar.get(w.textId);
      if (old) {
        // Newer grammar is taken; the English only as the newer-bundle rule allows.
        if (
          bundle.extras &&
          !(bundle.extras.madeAt > old.extrasAt! && newer && (await newer(w.textId)))
        ) {
          bundle.extras = null;
        }
        // Without its English the bundle is taken only for newer grammar on the same analysis,
        // which the English kept indexes.
        if (
          !bundle.extras &&
          (bundle.analyzerVersion !== old.analyzerVersion ||
            (bundle.grammar?.version ?? 0) <= old.grammar!)
        ) {
          kept[w.textId] = at;
          continue;
        }
      }
      if (await repo.saveTextBundle(bundle)) {
        // A text that kept its English is not sent back either.
        done[w.textId] =
          old && !bundle.extras
            ? bundleStamp({
                ...old,
                analyzedAt: bundle.analyzedAt,
                grammar: bundle.grammar?.version ?? old.grammar,
              })
            : stampOf(bundle);
        // Just taken: its newer bundle is not asked for before the next round.
        newerAsked[w.textId] = at;
        took++;
      }
    } catch (err) {
      // A refused sign-in refuses every file: sync stops.
      if (isRefused(err)) throw err;
      // A damaged or newer file: this device analyses the text itself when it can.
    }
  }
  await repo.setSyncState(state);
  return took;
}

/** The missing blobs of the state, without the oldest past the limits. */
function missingOf(state: SyncState, now: number): Record<string, number> {
  return Object.fromEntries(
    Object.entries(state.missing ?? {})
      .filter(([id, since]) => isBlobId(id) && now - since < MISSING_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MISSING_MAX),
  );
}

/** Bring in blobs the events referred to; a few hundred per sync. */
async function fetchMissing(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  missing: Record<string, number>,
  known: Set<string>,
  now: number,
): Promise<number> {
  let tries = 0;
  let fetched = 0;
  for (const id of Object.keys(missing)) {
    if (await repo.getBlob(id)) {
      delete missing[id];
      continue;
    }
    if (++tries > MISSING_PER_SYNC) break;
    const path = `${BLOBS}/${await hiddenName(key, id)}.kbl`;
    let bytes: Uint8Array | null;
    try {
      bytes = await store.get(path);
    } catch (err) {
      // A refused sign-in refuses every file: sync stops.
      if (isRefused(err)) throw err;
      // The place didn't answer: it stays missing and is tried on the next sync.
      continue;
    }
    if (!bytes) continue;
    try {
      const blob = await unpackBlob(key, path, bytes);
      if ((await repo.putBlob(blob.bytes, blob.type)) === id) {
        known.add(id);
        fetched++;
      }
    } catch {
      // Damaged, or not a kind of file this device keeps: left out.
    }
    delete missing[id];
  }
  // Ages out what never came.
  for (const [id, since] of Object.entries(missing)) {
    if (now - since >= MISSING_MS) delete missing[id];
  }
  return fetched;
}

/**
 * Past `foldAfter` segment files, this device's segments since its last folded part become a
 * few larger parts, and the segments go. The parts before stay as they are, so no device
 * downloads them again. Parts end where existing files end, so a device that has read up to
 * any file reads on from there. Only after compaction removed events, and at most every
 * tenth fold, everything is folded again, so what was removed leaves the place too.
 */
async function foldOwn(
  repo: VuurtorenRepository,
  store: SyncStore,
  key: SyncKey,
  state: SyncState,
  progress: (m: string) => void,
  opts: { foldAfter: number; baseBytes: number },
): Promise<void> {
  const me = repo.deviceId;
  const dir = deviceDir(me);
  const own = segments(await store.list(dir));
  const small = own.filter((s) => !s.base && (!state.sent || s.lastId <= state.sent));
  if (small.length <= opts.foldAfter) return;
  // The newest half stays: a device that keeps up reads those, never a folded part.
  const upTo = small[small.length - 1 - Math.floor(opts.foldAfter / 2)]!.lastId;
  progress("Tidying up the synced files");
  const c = await repo.compact();
  const compacted = (state.compacted ?? 0) + c.removed + c.emptied;
  const folds = state.folds ?? 0;
  const bases = own.filter((s) => s.base);
  const all = bases.length === 0 || (compacted > 0 && folds % REFOLD_EVERY === 0);
  const from = all ? "" : bases[bases.length - 1]!.lastId;
  const bounds = [...new Set(own.map((s) => s.lastId))].filter((id) => id > from && id <= upTo);
  const end = bounds[bounds.length - 1];
  if (!end) return;

  const written = new Set<string>();
  let chunk: SyncEvent[] = [];
  let bytes = 0;
  let after = from;
  let last = "";
  const flush = async () => {
    if (!last) return;
    const name = `${last}.base.kev`;
    const path = `${dir}/${name}`;
    await store.put(
      path,
      await pack(key, path, { format: 2, device: me, after, last, events: chunk }),
    );
    written.add(name);
    after = last;
    chunk = [];
    bytes = 0;
    last = "";
  };
  let b = 0;
  read: for (let cursor = from; ;) {
    const page = await repo.exportEvents(cursor, SEGMENT_EVENTS);
    if (page.length === 0) break;
    for (const e of page) {
      if (e.id > end) break read;
      // Close at file ends once the part is big enough.
      while (b < bounds.length && bounds[b]! < e.id) {
        last = bounds[b++]!;
        if (bytes >= opts.baseBytes) await flush();
      }
      const size = jsonBytes(e);
      // Too big for any place: it was left out when sent.
      if (size > MAX_FILE_BYTES) continue;
      if (bytes > 0 && bytes + size > Math.max(BASE_MAX_BYTES, opts.baseBytes * 2)) {
        const lastEvent = chunk[chunk.length - 1]!.id;
        last = last > lastEvent ? last : lastEvent;
        await flush();
      }
      chunk.push(e);
      bytes += size;
    }
    cursor = page[page.length - 1]!.id;
  }
  last = end;
  await flush();
  // Then the files the parts replace (a part never replaces the parts before it, unless all
  // were folded again).
  for (const s of own) {
    if (written.has(s.name) || s.lastId > end || (s.base && !all)) continue;
    await store.remove(`${dir}/${s.name}`);
  }
  state.folds = folds + 1;
  state.compacted = all ? 0 : compacted;
  await repo.setSyncState(state);
}
