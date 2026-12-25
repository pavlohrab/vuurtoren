/** Contract of sync: your data on every device, through a place you choose, encrypted. */
import type { SyncDevice, SyncProblem } from "@app/db";
import type { ServerAccess } from "../sync/connect.js";

/** Where synced files live, with what this device needs to reach it. */
export type SyncPlace =
  /** A Vuurtoren server's `/api/sync` with a sync token. */
  | {
      kind: "server";
      url: string;
      token: string;
      /**
       * The token is in this device's key store (connected with a pairing code or typed), not
       * here: the place keeps an empty `token`.
       */
      kept?: boolean;
      /** A person typed the token (not a pairing code): a refusal names the token. */
      typed?: boolean;
      /**
       * "Connect a phone": the place is the user's own computer on the home network, reached
       * over HTTPS with exactly this certificate (its SHA-256, from the QR code).
       */
      pinned?: string;
    }
  /**
   * WebDAV (the desktop app). With `kept` the password is in this device's key store, not here:
   * the place keeps an empty `password`.
   */
  | { kind: "webdav"; url: string; user: string; password: string; kept?: boolean }
  /** A folder you already sync (the desktop app). */
  | { kind: "folder"; path: string };

/**
 * How a device connects to a place: `start` makes new sync data there (the first device; the
 * place must hold none), `join` opens the data another device started (never makes any).
 */
export type SetUpHow = "start" | "join";

/** Why sync runs by itself: the app opened, it came back into view, the timer, a local change. */
export type AutoSync = "start" | "focus" | "timer" | "local";

export interface SyncStatus {
  /** The desktop app: a folder and WebDAV can be chosen. */
  desktop: boolean;
  /** The places this device can use (a phone: a server only). */
  places: SyncPlace["kind"][];
  /** This device can scan the QR code on a server's page. */
  scan: boolean;
  /**
   * The server this device connected to with a pairing code, while sync is not set up yet: the
   * passphrase joins it. Null otherwise.
   */
  paired: string | null;
  /**
   * The paired server held no sync data when this device connected (a new server, or after
   * Start new sync): Set up offers Start syncing from this device first. Null when the server
   * could not be read then.
   */
  pairedEmpty: boolean | null;
  /** The place in use, or null when sync is off. */
  place: {
    kind: SyncPlace["kind"];
    label: string;
    /** The place is this phone's own computer at home (Connect a phone). */
    computer?: boolean;
    /** That computer's certificate SHA-256 (hex): only its own code moves the phone. */
    pinned?: string;
    /** This device was connected with a pairing code. */
    code?: boolean;
    /** This device was connected with a typed sync token, which its server takes from one device. */
    syncToken?: boolean;
  } | null;
  /** This device's name, shown on the others. */
  deviceName: string;
  /** This device started the sync data itself, so it took over nothing. */
  began?: boolean;
  /** This device joined, and none of the others has brought a language profile so far. */
  noProfile?: boolean;
  /** The last sync that finished. */
  last: { at: number; sent: number; received: number } | null;
  /** Why the last attempt did not finish, or null. */
  error: string | null;
  /**
   * The last attempt got no answer from a server or computer (`error` says so). Worked out from
   * `error`, not stored.
   */
  unreachable?: boolean;
  /** Since when `error` stands (ms), as far as this device knows. */
  errorSince?: number | null;
  /**
   * A backup was restored here, and the place does not take the restored device: its connection
   * belongs to the device from before. Connecting again ends it.
   */
  restored?: boolean;
  /** This device does not have its sync key: the passphrase or recovery key brings it back. */
  needsKey: boolean;
  /**
   * Why sync stopped by itself, or null. The place refused this device's sign-in: `loggedOut` when
   * a server place that synced before refused it, `refused` for any other place or a token that
   * never synced. `otherData`: the place answered and holds different sync data, or none. Stop
   * syncing ends it. With `otherData` the app also looks once when it starts.
   */
  stopped: null | "loggedOut" | "refused" | "otherData";
  /** Every device that syncs to the place (after a sync). */
  devices: SyncDevice[];
  /** Files and changes sync left out or still waits for. */
  problems: SyncProblem[];
}

export interface SyncServices {
  syncStatus(): Promise<SyncStatus>;
  /**
   * A newer Vuurtoren sent changes this version keeps but cannot show, so the numbers here can
   * differ.
   */
  newerSynced(): Promise<boolean>;
  /**
   * Connect this device to a place (see `SetUpHow`), then sync once. Once the place is open,
   * sync stays set up even when that first sync does not finish: `error` says why, and a new
   * `recoveryKey` (start only; shown once) is returned all the same.
   */
  setUpSync(
    place: SyncPlace,
    how: SetUpHow,
    passphrase: string,
    deviceName: string,
    onProgress?: (msg: string) => void,
  ): Promise<SyncStatus & { created: boolean; recoveryKey: string | null }>;
  /**
   * SY-R, behind a flag: start sync again on a place that holds different sync data. The old data
   * moves aside as a backup (a server, WebDAV or a sync folder), new sync data is made with this
   * passphrase and filled with this device's whole library, every device's events under its
   * own name. Other devices join again with the new passphrase.
   */
  replaceSyncData?(
    place: SyncPlace,
    passphrase: string,
    deviceName: string,
    onProgress?: (msg: string) => void,
  ): Promise<SyncStatus & { created: boolean; recoveryKey: string | null; backup: string | null }>;
  /** Sync now (sync also runs by itself while the app is open). */
  syncNow(onProgress?: (msg: string) => void): Promise<SyncStatus>;
  /**
   * This device is `deviceId` from before (the same phone, reinstalled): that one stays in the
   * place with its history, but no device lists it any more. Then sync.
   */
  replaceDevice(deviceId: string): Promise<SyncStatus>;
  /** Bring back this device's sync key with the passphrase or the recovery key, then sync. */
  unlockSync(secret: string): Promise<SyncStatus>;
  /**
   * A new passphrase for the synced data, after `current` (the passphrase or the recovery key)
   * opened it. No file changes; other devices keep syncing.
   */
  changeSyncPassphrase(current: string, next: string): Promise<void>;
  /** A new recovery key (shown once; the old one stops working), after `current` opened the data. */
  newSyncRecoveryKey(current: string): Promise<string>;
  /** Stop syncing on this device; the data here and in the place stay. */
  stopSync(): Promise<void>;
  /**
   * Connect to a Vuurtoren server with a pairing code (scanned, from a link, or typed) or by
   * signing in with the server's username and password: the
   * server gives this device its own sync token, which goes into the device's key store. The
   * server becomes the place to join (`paired`) and, on a device without its own language
   * server, the language server. Set up then joins it with the passphrase.
   */
  connectServer(
    link: ServerAccess,
    deviceName: string,
    onProgress?: (msg: string) => void,
  ): Promise<SyncStatus>;
  /**
   * "Connect a phone" (computers): this device's sync key, base64, to hand to a phone that
   * shows the right code; null when this device does not sync yet.
   */
  phoneHandover?(): Promise<string | null>;
  /**
   * "Connect a phone" on a computer: the folder its phones sync through. A computer that syncs
   * through a folder already (Syncthing, Dropbox) gives that one; one that does not sync yet
   * starts sync data in `folder` with a recovery key only, no passphrase (shown once). A computer
   * on WebDAV or a server: an error saying to choose that place on the phone.
   */
  startForPhones?(
    folder: string,
    deviceName: string,
  ): Promise<SyncStatus & { recoveryKey: string | null; folder: string }>;
  /** Read a pairing link with the camera. Returns null when cancelled or unavailable. */
  scanConnectLink(): Promise<string | null>;
  /** Stop a running scan (Cancel on the scanner's frame); the scan then gives null. */
  cancelScan(): Promise<void>;
  /**
   * The newest pairing link that opened the app. Cleared on acceptance or dismissal.
   */
  pendingConnectLink(): Promise<string | null>;
  /** Ignore this invitation without consuming a newer one. */
  dismissConnectLink(link: string): void;
  /** Choose a folder (desktop app); null when cancelled or not available. */
  pickSyncFolder(): Promise<string | null>;
  /**
   * The app is being hidden or closed: send what this device has not sent yet, if anything
   * (best effort; never throws). Absent where nothing syncs.
   */
  syncBeforeLeaving?(): Promise<void>;
}
