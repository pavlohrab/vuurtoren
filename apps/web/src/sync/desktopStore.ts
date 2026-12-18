/**
 * Sync places through the desktop app: a folder you already sync (Syncthing, Dropbox, iCloud
 * Drive), and a fetch sent by the app for places the page cannot reach because of CORS.
 */
import { type SyncStore, placeName } from "@app/db";
import { abortable, type DesktopSync } from "../desktop/bridge.js";
import { archiveStamp } from "./archiveName.js";
import { SyncPlaceError } from "./errors.js";
import { placeLabel } from "./labels.js";

/**
 * The app's words when the chosen folder itself can't be opened. sync.rs `inside` writes them,
 * and its test `a_folder_that_is_not_there_says_it_cannot_be_opened` pins them.
 */
const FOLDER_GONE = /^The folder .* cannot be opened: /;

/** A folder that is not there (an unplugged drive, a renamed folder) can't be reached. */
const reach = <T>(p: Promise<T>): Promise<T> =>
  p.catch((e: unknown) => {
    if (FOLDER_GONE.test(String(e))) {
      throw new SyncPlaceError(`Cannot reach ${placeName("folder")}.`, { unreachable: true });
    }
    throw e;
  });

/** A synced folder on this computer as a sync place. */
export function folderStore(
  sync: DesktopSync,
  root: string,
  now: () => Date = () => new Date(),
): SyncStore {
  const mv = sync.move?.bind(sync);
  const move = mv && ((from: string, to: string) => reach(mv(root, from, to)));
  return {
    label: placeLabel({ kind: "folder", path: root }),
    kind: "folder",
    list: (dir) => reach(sync.list(root, dir)),
    get: (path) => reach(sync.get(root, path)),
    put: (path, bytes) => reach(sync.put(root, path, bytes)),
    remove: (path) => reach(sync.remove(root, path)),
    // Start sync again: the vuurtoren folder is renamed aside, never deleted.
    ...(move && {
      async archive() {
        const name = `vuurtoren-replaced-${archiveStamp(now())}`;
        return (await move("vuurtoren", name)) ? name : null;
      },
      // What a failed start left moves aside too, then the backup goes back.
      async restore(name: string) {
        await move("vuurtoren", `vuurtoren-failed-${archiveStamp(now())}`);
        if (!(await move(name, "vuurtoren"))) {
          throw new Error(`No backup named ${name} in this folder.`);
        }
      },
    }),
  };
}

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

interface WireRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: Uint8Array;
}

/**
 * The request as the app sends it: method, headers and body bytes. It goes through one `Request`
 * built from the caller's input and init, so the headers a body makes for itself (a FormData's
 * `multipart/form-data; boundary=…`, a Blob's type, URLSearchParams) travel with its bytes.
 */
async function wireRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<WireRequest> {
  const url = urlOf(input);
  // The signal stays with `desktopFetch`, which asks the app to stop the request.
  const req = new Request(input instanceof Request ? input : url, { ...init, signal: null });
  const method = req.method.toUpperCase();
  const headers = Object.fromEntries(req.headers.entries());
  if (req.body === null) return { url, method, headers };
  return { url, method, headers, body: new Uint8Array(await req.arrayBuffer()) };
}

/** Addresses the app already allowed in this session, per bridge (one question per address). */
const allowed = new WeakMap<DesktopSync, Map<string, Promise<void>>>();

/**
 * Ask the app to allow requests to the address of `url` (it asks the user the first time).
 * A refusal is not remembered here, so the next sync gets the app's own answer again.
 */
function allowHost(sync: DesktopSync, url: string): Promise<void> {
  if (!sync.allowHost) return Promise.resolve();
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    // Not an address: the app refuses the request itself with a readable message.
    return Promise.resolve();
  }
  const known = allowed.get(sync) ?? new Map<string, Promise<void>>();
  allowed.set(sync, known);
  const asked = known.get(origin);
  if (asked) return asked;
  const p = sync.allowHost(url);
  known.set(origin, p);
  p.catch(() => known.delete(origin));
  return p;
}

/** Names for requests the app may be asked to stop: unique while the page is open. */
const run = Math.random().toString(36).slice(2, 10);
let sent = 0;

/**
 * A `fetch` sent by the desktop app, only to addresses the user allowed. Failures of the bridge
 * (no network, a refused address) surface as a `TypeError`, like a failed browser fetch.
 * `timeoutSecs`: how long the app waits for an answer (its default is 2 min). An aborted signal
 * (Cancel, a time limit), in `init` or on a `Request`, stops the app's request and fails with
 * the signal's reason, so the caller does not send it again.
 */
export function desktopFetch(
  sync: DesktopSync,
  pinned?: string,
  timeoutSecs?: number,
): typeof fetch {
  return async (input, init) => {
    // A Request carries its own signal; one in `init` wins, as in `fetch`.
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    let method: string;
    let res: Awaited<ReturnType<DesktopSync["fetch"]>>;
    let cancel: string | undefined;
    try {
      signal?.throwIfAborted();
      await allowHost(sync, urlOf(input));
      const req = await wireRequest(input, init);
      method = req.method;
      signal?.throwIfAborted();
      if (signal && sync.cancelFetch) cancel = `${run}-${++sent}`;
      // "Connect a phone": only the computer's certificate from the QR code is trusted.
      res = await abortable(
        sync.fetch({
          ...req,
          ...(pinned ? { pinned } : {}),
          ...(timeoutSecs ? { timeoutSecs } : {}),
          ...(cancel ? { cancel } : {}),
        }),
        signal,
      );
    } catch (e) {
      if (signal?.aborted) {
        if (cancel) sync.cancelFetch?.(cancel).catch(() => undefined);
        throw signal.reason;
      }
      throw new TypeError(e instanceof Error ? e.message : String(e), { cause: e });
    }
    // A Response cannot carry a body for these statuses.
    const empty = method === "HEAD" || [101, 204, 205, 304].includes(res.status);
    return new Response(empty ? null : (res.body as BodyInit), {
      status: res.status,
      headers: res.headers,
    });
  };
}
