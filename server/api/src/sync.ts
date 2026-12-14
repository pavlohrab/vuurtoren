/**
 * Sync files on a Vuurtoren server: the place devices that keep their own data sync through
 * (`/api/sync`). The server only stores files: they are sealed on the devices, and it cannot
 * read them. Each device writes its own files; a file is replaced as a whole.
 *
 * A sync token writes only its own device's folder and the shared images (`syncWriteProblem`).
 * The token that made the vault may also write a device folder no token owns. All files together
 * stay within a size quota.
 */
import {
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { HttpFail } from "./http-util.js";

/** One path part: letters, digits, dot, dash, underscore; never "." or "..". */
const PART = /^[A-Za-z0-9._-]+$/;
/** Largest synced file (a device's folded events with an analysed book stay well below). */
export const MAX_SYNC_FILE_BYTES = 64 * 1024 * 1024;
/** All sync files together, unless VUURTOREN_SYNC_QUOTA_MB says otherwise. */
const DEFAULT_SYNC_QUOTA_BYTES = 2048 * 1024 * 1024;
const TMP = ".tmp-";
/** The sync data's folder, and the prefix of its archives. */
const ROOT = "vuurtoren";
const ARCHIVE_PREFIX = "vuurtoren-replaced-";

/** An archive's name: `vuurtoren-replaced-20261212T101500Z`, maybe with `-2`, `-3`… */
const ARCHIVE_NAME = /^vuurtoren-replaced-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-(\d+))?$/;

/** The ISO time in an archive's name, or "". */
function stampToIso(name: string): string {
  const m = ARCHIVE_NAME.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : "";
}

/** Sorts archives oldest first: by the time, then by the `-n` suffix as a number. */
function archiveOrder(a: string, b: string): number {
  const time = stampToIso(a).localeCompare(stampToIso(b));
  if (time !== 0) return time;
  const n = (name: string) => Number(ARCHIVE_NAME.exec(name)?.[7] ?? 1);
  return n(a) - n(b) || a.localeCompare(b);
}

/** The answer when a sync token may not replace vault.json. */
export const VAULT_NOT_YOURS =
  "Only the device that started the sync can change the passphrase or recovery key.";

/** The answer when a sync token writes to another device's folder: two devices share it. */
export const TOKEN_IN_USE =
  "Two devices use the same connection to your server. Press Stop syncing, then connect this device again with a new pairing code.";

/** The parts of a relative sync path, or a 400 for anything else. */
export function syncPath(path: string | null, allowEmpty = false): string[] {
  if (path === null || path === "") {
    if (allowEmpty) return [];
    throw new HttpFail(400, "A path is needed.");
  }
  const parts = path.split("/");
  if (parts.length > 8 || parts.some((p) => !PART.test(p) || p === "." || p === "..")) {
    throw new HttpFail(400, "Not a valid sync path.");
  }
  return parts;
}

/** What a sync token may do, as far as writing goes. */
export interface SyncTokenRights {
  /** The device folder it writes to; null until its first write there. */
  device: string | null;
  /** It may replace vault.json. */
  vault: boolean;
  /** It made vault.json. */
  madeVault: boolean;
}

/**
 * Why a sync token may not write (PUT) or remove (DELETE) `parts`, or null. A token writes:
 *  - its own device's folder, vuurtoren/devices/<device>/… (the first folder it writes becomes
 *    its own: `claim` is then set);
 *  - with PUT, a device folder no token owns, when it made the vault (`fills` is then set): Start
 *    sends the events of the devices that did not connect again (`owned` says whether a token
 *    owns a folder);
 *  - images, vuurtoren/blobs/<name> (named by content; never removed);
 *  - vuurtoren/vault.json when there is none yet (the first device; `madeVault` is then set),
 *    when the token may replace it, or when no token may (`takesVault` is then set).
 */
export function syncWriteProblem(
  parts: string[],
  method: "PUT" | "DELETE",
  rights: SyncTokenRights,
  vaultExists: boolean,
  vaultHeld: boolean,
  owned: (device: string) => boolean = () => true,
):
  | { problem: string }
  | { claim?: string; fills?: string; madeVault?: boolean; takesVault?: boolean } {
  const [root, area, device] = parts;
  if (root === "vuurtoren" && area === "devices" && device && parts.length >= 4) {
    if (rights.device === device) return {};
    if (rights.device === null && method === "PUT") return { claim: device };
    if (rights.madeVault && method === "PUT" && !owned(device)) return { fills: device };
    return { problem: TOKEN_IN_USE };
  }
  if (root === "vuurtoren" && area === "blobs" && parts.length === 3 && method === "PUT") return {};
  if (root === "vuurtoren" && area === "vault.json" && parts.length === 2 && method === "PUT") {
    if (!vaultExists) return { madeVault: true };
    if (rights.vault) return {};
    // After Start new sync or Put back, the first device to write the vault owns it.
    if (!vaultHeld) return { takesVault: true };
    return { problem: VAULT_NOT_YOURS };
  }
  return { problem: "A sync token may not change this file." };
}

/**
 * True when a file system error says the path is not there. Any other error (no permission, a
 * broken mount) is passed on: a folder that can't be read is not an empty server.
 */
const missing = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

export class SyncFiles {
  /** Bytes in use (null until first counted). */
  private used: number | null = null;
  /** The full sync space was logged; it is said again only after a write fits. */
  private fullSaid = false;
  /** How often the sync data moved aside or back (`moves`). */
  private moved = 0;

  constructor(
    readonly root: string,
    readonly quotaBytes: number = DEFAULT_SYNC_QUOTA_BYTES,
  ) {}

  private file(parts: string[]): string {
    return join(this.root, ...parts);
  }

  /** Total size of the files, counted once; half-written files left by a crash go. */
  private usage(): number {
    if (this.used !== null) return this.used;
    this.used = this.sizeUnder(this.root, true);
    return this.used;
  }

  /**
   * Sum of the file sizes under `root`; with `clean`, half-written files are deleted. A folder
   * below the sync folder that can't be read is left out and logged, so one bad folder does not
   * stop every write; the sync folder itself that can't be read is an error.
   */
  private sizeUnder(root: string, clean = false): number {
    let total = 0;
    const walk = (dir: string) => {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch (e) {
        if (missing(e)) return;
        if (dir === this.root) throw e;
        console.warn(
          `[vuurtoren-api] ${dir} could not be read, so its files are left out of the sizes (${(e as NodeJS.ErrnoException).code ?? String(e)})`,
        );
        return;
      }
      for (const n of names) {
        const p = join(dir, n);
        const st = lstatSync(p);
        if (st.isDirectory()) walk(p);
        else if (n.startsWith(TMP)) {
          if (clean) rmSync(p, { force: true });
        } else if (st.isFile()) total += st.size;
      }
    };
    walk(root);
    return total;
  }

  private sizeOf(path: string): number {
    try {
      const st = statSync(path);
      return st.isFile() ? st.size : 0;
    } catch (e) {
      if (missing(e)) return 0;
      throw e;
    }
  }

  /** Bytes in use after writing `bytes` to `target`, or a 507 past the quota. */
  private roomFor(target: string, bytes: Uint8Array): number {
    const after = this.usage() - this.sizeOf(target) + bytes.length;
    if (after > this.quotaBytes) {
      const mb = Math.round(this.quotaBytes / 1024 / 1024);
      // The setting is for the owner: the log names it once, the device's screen gets a sentence.
      if (!this.fullSaid) {
        console.warn(
          `[vuurtoren-api] sync space full (${mb} MB): delete earlier sync data, or raise VUURTOREN_SYNC_QUOTA_MB`,
        );
        this.fullSaid = true;
      }
      throw new HttpFail(
        507,
        this.archives().length > 0
          ? `The sync space on this server is full (${mb} MB). On your server's page, open Start new sync and press Delete next to earlier sync data.`
          : `The sync space on this server is full (${mb} MB). The person who runs your server can make it larger.`,
      );
    }
    this.fullSaid = false;
    return after;
  }

  list(dir: string[]): string[] {
    try {
      return readdirSync(this.file(dir))
        .filter((n) => PART.test(n) && !n.startsWith(TMP))
        .sort();
    } catch (e) {
      if (missing(e)) return [];
      throw e;
    }
  }

  get(path: string[]): Buffer | null {
    try {
      if (!statSync(this.file(path)).isFile()) return null;
      return readFileSync(this.file(path));
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  }

  exists(path: string[]): boolean {
    try {
      return statSync(this.file(path)).isFile();
    } catch (e) {
      if (missing(e)) return false;
      throw e;
    }
  }

  /**
   * Write through a temporary file and a rename, so a reader never sees half a file. Refused
   * (507) past the quota; the temporary file never stays behind.
   */
  put(path: string[], bytes: Uint8Array): void {
    const target = this.file(path);
    const after = this.roomFor(target, bytes);
    mkdirSync(dirname(target), { recursive: true });
    const tmp = join(dirname(target), `${TMP}${randomBytes(6).toString("hex")}`);
    try {
      writeFileSync(tmp, bytes);
      renameSync(tmp, target);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    this.used = after;
  }

  /**
   * Write a file only when there is none yet (false when one exists): the hard link fails
   * when the name is taken, so two first writes at once never both win.
   */
  create(path: string[], bytes: Uint8Array): boolean {
    if (this.exists(path)) return false;
    const target = this.file(path);
    const after = this.roomFor(target, bytes);
    mkdirSync(dirname(target), { recursive: true });
    const tmp = join(dirname(target), `${TMP}${randomBytes(6).toString("hex")}`);
    writeFileSync(tmp, bytes);
    try {
      linkSync(tmp, target);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    } finally {
      rmSync(tmp, { force: true });
    }
    this.used = after;
    return true;
  }

  /**
   * Move the whole sync data aside: `vuurtoren` becomes `vuurtoren-replaced-<time>`, never deleted,
   * so it can be restored. Returns the archive's name, or null when there was
   * nothing to move.
   */
  archive(at: Date = new Date()): string | null {
    const live = this.file([ROOT]);
    if (!this.isDir(live)) return null;
    const stamp = at
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d+Z$/, "Z");
    let name = `${ARCHIVE_PREFIX}${stamp}`;
    for (let n = 2; this.isDir(this.file([name])); n++) name = `${ARCHIVE_PREFIX}${stamp}-${n}`;
    renameSync(live, this.file([name]));
    this.moved++;
    return name;
  }

  /**
   * How often the sync data moved aside or back so far: a write that began before a move must
   * not land in the data that came after it.
   */
  moves(): number {
    return this.moved;
  }

  /** The archived sync data folders, newest first. */
  archives(): string[] {
    return this.list([])
      .filter((n) => n.startsWith(ARCHIVE_PREFIX))
      .sort(archiveOrder)
      .reverse();
  }

  /**
   * Put an archive back as the live sync data. Refused (409) when live data exists, unless
   * `replace`: then the live data is archived first, so nothing is lost either way.
   */
  restore(name: string, replace = false): string | null {
    if (!name.startsWith(ARCHIVE_PREFIX) || !PART.test(name) || !this.isDir(this.file([name]))) {
      throw new HttpFail(404, "This earlier sync data is gone. Reload this page.");
    }
    let moved: string | null = null;
    if (this.isDir(this.file([ROOT]))) {
      if (!replace) throw new HttpFail(409, "This server already holds Vuurtoren sync data.");
      moved = this.archive();
    }
    renameSync(this.file([name]), this.file([ROOT]));
    this.moved++;
    return moved;
  }

  /** The archives with their time (from the name) and size, newest first. */
  archiveList(): { name: string; at: string; bytes: number }[] {
    return this.archives().map((name) => ({
      name,
      at: stampToIso(name),
      bytes: this.sizeUnder(this.file([name])),
    }));
  }

  /** Delete one archived copy for good; 404 for anything that is not one. */
  deleteArchive(name: string): void {
    if (!name.startsWith(ARCHIVE_PREFIX) || !PART.test(name) || !this.isDir(this.file([name]))) {
      throw new HttpFail(404, "This earlier sync data is gone. Reload this page.");
    }
    rmSync(this.file([name]), { recursive: true, force: true });
    this.used = null;
  }

  private isDir(path: string): boolean {
    try {
      return statSync(path).isDirectory();
    } catch (e) {
      if (missing(e)) return false;
      throw e;
    }
  }

  remove(path: string[]): void {
    const target = this.file(path);
    const size = this.sizeOf(target);
    rmSync(target, { force: true });
    if (this.used !== null) this.used = Math.max(0, this.used - size);
  }
}
