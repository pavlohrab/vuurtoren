/**
 * Sync through a Vuurtoren server's `/api/sync`, with a sync token made on that server. The
 * user's own computer (Connect a phone) answers the same way: `kind` "computer" names it so.
 */
import { type SyncStore, placeName } from "@app/db";
import { SyncPlaceError, TokenRefusedError, readError } from "./errors.js";
import { placeLabel } from "./labels.js";

export function serverStore(
  url: string,
  token: string,
  fetch: typeof globalThis.fetch,
  kind: "server" | "computer" = "server",
): SyncStore {
  const base = url.replace(/\/+$/, "");
  // X-Vuurtoren: a server with sign-in off has no token to check, and asks for it on writes.
  const auth = { authorization: `Bearer ${token}`, "x-vuurtoren": "1" };
  const call = async (path: string, init: RequestInit = {}) => {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        ...init,
        cache: "no-store",
        headers: { ...auth, ...init.headers },
      });
    } catch {
      throw new SyncPlaceError(`Cannot reach ${placeName(kind)}.`, { unreachable: true });
    }
    if (res.status === 401) {
      // A token the server refused stays refused, so sync stops trying it. Whether the server
      // logged this device out is for liveSync to say: it knows whether the place synced.
      if (kind === "server" && token) throw new TokenRefusedError(kind);
      throw new SyncPlaceError(`${placeName(kind, "The")} did not accept the sync token.`, {
        refused: true,
      });
    }
    // Too many sign-in attempts from this address: the next try waits as long as the server asks.
    if (res.status === 429) {
      const seconds = Number(res.headers.get("retry-after"));
      throw new SyncPlaceError((await readError(res, kind)).message, {
        retryAfterMs: (seconds > 0 ? seconds : 60) * 1000,
      });
    }
    // The user's computer moved to another place: it says where to go now.
    if (res.status === 410) {
      const said = (await res.json().catch(() => ({}))) as { error?: string };
      throw new SyncPlaceError(
        said.error ??
          "Your computer syncs through another sync option now. On your phone, scan its new code, or choose that sync option in Settings → Your devices.",
      );
    }
    return res;
  };
  const file = (path: string) => `/api/sync/file?path=${encodeURIComponent(path)}`;
  return {
    label: placeLabel({ kind: "server", url: base }),
    kind,
    async list(dir) {
      const res = await call(`/api/sync/list?dir=${encodeURIComponent(dir)}`);
      if (!res.ok) throw await readError(res, kind);
      return ((await res.json()) as { names: string[] }).names;
    },
    async get(path) {
      const res = await call(file(path));
      if (res.status === 404) return null;
      if (!res.ok) throw await readError(res, kind);
      return new Uint8Array(await res.arrayBuffer());
    },
    async put(path, bytes) {
      const res = await call(file(path), {
        method: "PUT",
        headers: { "content-type": "application/octet-stream" },
        body: bytes as BodyInit,
      });
      if (!res.ok) throw await readError(res, kind);
    },
    async create(path, bytes) {
      const res = await call(file(path), {
        method: "PUT",
        headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
        body: bytes as BodyInit,
      });
      if (res.status === 409) return false;
      if (!res.ok) throw await readError(res, kind);
      return true;
    },
    async remove(path) {
      const res = await call(file(path), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw await readError(res, kind);
    },
    async archive() {
      const res = await call("/api/sync/archive", { method: "POST" });
      if (!res.ok) throw await readError(res, kind);
      return ((await res.json()) as { archive: string | null }).archive;
    },
    async restore(name) {
      const res = await call(`/api/sync/restore?name=${encodeURIComponent(name)}&replace=1`, {
        method: "POST",
      });
      if (!res.ok) throw await readError(res, kind);
    },
  };
}
