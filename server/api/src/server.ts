/**
 * HTTP surface of the Vuurtoren API (node:http, no framework). A Vuurtoren server holds no learner
 * data: it signs you in and is a sync place for your devices.
 *
 *   GET  /api/health   open; { ok, service, authRequired, authMethods }
 *   *    /api/auth/*   sign-in, sign-out, session check, sync tokens (see auth/index.ts)
 *
 * The sync files of your devices (see sync.ts). A session, a sync token or the server's own
 * token reads these:
 *   GET    /api/sync/list?dir=    names in a sync folder
 *   GET    /api/sync/file?path=   a sync file
 * A sync token (or the server's own token) writes them; a session is refused with 403:
 *   PUT    /api/sync/file?path=   write one (raw body)
 *   DELETE /api/sync/file?path=   remove one
 *   POST   /api/sync/archive      move the sync data aside
 *   POST   /api/sync/restore?name=[&replace=1]  put it back
 *   These two take the server's own token, or the sync token that made vault.json. While no
 *   token holds that right (after Start new sync or Put back), any sync token may, and the
 *   first to write the vault takes it.
 *   A sync token writes only its own device's folder and images; the token that made the vault
 *   also writes the folders no token owns. With sign-in off, anyone who reaches the server may
 *   read and write them, but /api/sync refuses a request from another site. A site in
 *   VUURTOREN_ALLOWED_ORIGINS passes only when the browser does not send
 *   `Sec-Fetch-Site: cross-site`.
 *   DELETE /api/sync/token        Stop syncing: the sync token that sends it is revoked, so the
 *                                 page no longer lists the device; anything else changes nothing
 *
 * The server's page (signed in, never a sync token):
 *   POST   /api/sync/pair-code         a one-time pairing code for a phone
 *   GET    /api/sync/archived          the earlier sync data: { archives: {name, at, bytes}[] }
 *   POST   /api/sync/start-new         move the sync data aside and log every device out
 *   POST   /api/sync/put-back?name=    put earlier sync data back, the same way
 *   DELETE /api/sync/archived?name=    delete earlier sync data for good
 *   start-new and put-back answer { moved, loggedOut }; loggedOut is null with sign-in off.
 *
 * Open, because the code is the credential:
 *   POST   /api/sync/pair              {code, name}: the phone trades the code for its own sync token
 *
 * When auth is on (password and/or token) every endpoint except health and the sign-in routes
 * needs a session cookie or `Authorization: Bearer <token>`. State-changing requests are
 * CSRF-checked in every mode.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type Auth, type Identity, createAuth } from "./auth/index.js";
import { HttpFail, json, readBody } from "./http-util.js";
import {
  MAX_SYNC_FILE_BYTES,
  SyncFiles,
  TOKEN_IN_USE,
  VAULT_NOT_YOURS,
  syncPath,
  syncWriteProblem,
} from "./sync.js";

export interface ApiOptions {
  /** Folder of the sync files. */
  syncDir: string;
  /** Sign-in layer; defaults to bearer-only auth from `token` (or none). */
  auth?: Auth;
  /** Bearer token when `auth` is not given; empty or undefined disables authentication. */
  token?: string | undefined;
  /** Most bytes all sync files together may take (VUURTOREN_SYNC_QUOTA_MB; default 2 GB). */
  syncQuotaBytes?: number | undefined;
}

/**
 * Cross-origin access to `/api/sync` with a token (no cookies): browsers syncing from elsewhere.
 * With auth off there is no token to ask for, so only the allowed origins are answered.
 */
function syncCors(req: IncomingMessage, auth: Auth): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin) return {};
  if (!auth.enabled && !auth.allowedOrigins.includes(origin.replace(/\/$/, ""))) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-vuurtoren",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

/** Create (not yet listening) the API server. */
export function createApiServer(opts: ApiOptions): Server {
  const auth = opts.auth ?? createAuth({ token: opts.token });
  const sync = new SyncFiles(opts.syncDir, opts.syncQuotaBytes);

  async function handleSync(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    method: string,
    who: Identity,
    headers: Record<string, string | string[]>,
  ): Promise<void> {
    const q = new URL(req.url ?? "/", "http://x").searchParams;
    if (path === "/api/sync/list" && method === "GET") {
      return json(res, 200, { ok: true, names: sync.list(syncPath(q.get("dir"), true)) }, headers);
    }
    if (path === "/api/sync/file") {
      const parts = syncPath(q.get("path"));
      if (method === "GET") {
        const bytes = sync.get(parts);
        if (!bytes) throw new HttpFail(404, "No such file.");
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": bytes.length,
          "cache-control": "no-store",
          ...headers,
        });
        res.end(bytes);
        return;
      }
      if (method === "PUT" || method === "DELETE") {
        const { done, makesVault, takesVault, fills } = mayWrite(who, parts, method);
        if (method === "PUT") {
          const moves = sync.moves();
          const bytes = new Uint8Array(await readBody(req, MAX_SYNC_FILE_BYTES));
          // Start new sync or Put back moved the data while the body arrived (with sign-in off
          // nobody is logged out): the file belongs to the data that is gone.
          if (sync.moves() !== moves) {
            throw new HttpFail(
              409,
              "The sync data on your server changed while this device was sending. Try again.",
            );
          }
          // The body took time: Start new sync or Put back may have logged this token out since.
          if (who.via === "sync" && !auth.syncTokens.get(who.tokenId)) {
            throw new HttpFail(401, "Sign-in required.");
          }
          // The folder's own device connected again since: the folder is its own now.
          if (fills && auth.syncTokens.deviceOwner(fills) !== null) {
            throw new HttpFail(403, TOKEN_IN_USE);
          }
          // Two devices took the vault at once: the first one owns it.
          if (
            takesVault &&
            who.via === "sync" &&
            !auth.syncTokens.get(who.tokenId)?.vault &&
            auth.syncTokens.vaultHeld()
          ) {
            throw new HttpFail(403, VAULT_NOT_YOURS);
          }
          // A new vault (If-None-Match: *, or a token's first one): only when there is none
          // yet, also when two devices press Start at the same moment.
          if (makesVault || req.headers["if-none-match"] === "*") {
            if (!sync.create(parts, bytes)) {
              throw new HttpFail(409, "This server already holds Vuurtoren sync data.");
            }
          } else sync.put(parts, bytes);
        } else sync.remove(parts);
        done();
        return json(res, 200, { ok: true }, headers);
      }
    }
    // Stop syncing on a device: its token is given back. A token can give back only itself.
    if (path === "/api/sync/token" && method === "DELETE") {
      if (who.via === "sync" && auth.syncTokens.revoke(who.tokenId)) {
        console.log(`[vuurtoren-api] sync token ${who.tokenId} given back (Stop syncing)`);
      }
      return json(res, 200, { ok: true }, headers);
    }
    // Start again on this server: the old data moves aside, never deleted.
    if (path === "/api/sync/archive" && method === "POST") {
      mayReplace(who);
      const archive = sync.archive();
      // The data it made moved aside: it fills folders again only in a vault it makes.
      if (who.via === "sync") auth.syncTokens.dropMadeVault(who.tokenId);
      console.log(
        `[vuurtoren-api] ${caller(who)} started sync again (moved aside: ${archive ?? "nothing"})`,
      );
      return json(res, 200, { ok: true, archive }, headers);
    }
    if (path === "/api/sync/restore" && method === "POST") {
      mayReplace(who);
      const name = q.get("name") ?? "";
      const moved = sync.restore(name, q.get("replace") === "1");
      // The data put back is not a vault this token made.
      if (who.via === "sync") auth.syncTokens.dropMadeVault(who.tokenId);
      console.log(
        `[vuurtoren-api] ${caller(who)} put earlier sync data ${name} back (moved aside: ${moved ?? "nothing"})`,
      );
      return json(res, 200, { ok: true }, headers);
    }
    throw new HttpFail(
      404,
      "The server did not understand what this device asked. Check that the server and this device run the same version of Vuurtoren.",
    );
  }

  /**
   * The server's page: list, start new, put back, delete. Routed like pair-code ("api" scope), so
   * a sync token gets a 401. Returns false for any other path.
   */
  function pageAction(req: IncomingMessage, res: ServerResponse, path: string, method: string) {
    const archived = path === "/api/sync/archived";
    if (
      !(archived && (method === "GET" || method === "DELETE")) &&
      !((path === "/api/sync/start-new" || path === "/api/sync/put-back") && method === "POST")
    ) {
      return false;
    }
    const who = auth.require(req);
    const headers = auth.responseHeaders(who);
    const name = new URL(req.url ?? "/", "http://x").searchParams.get("name") ?? "";
    if (archived && method === "GET") {
      json(res, 200, { ok: true, archives: sync.archiveList() }, headers);
      return true;
    }
    if (archived) {
      sync.deleteArchive(name);
      console.log(`[vuurtoren-api] earlier sync data ${name} deleted`);
      json(res, 200, { ok: true }, headers);
      return true;
    }
    const putBack = path === "/api/sync/put-back";
    const moved = putBack ? sync.restore(name, true) : sync.archive();
    const revoked = auth.syncTokens.revokeAll();
    console.log(
      putBack
        ? `[vuurtoren-api] earlier sync data ${name} put back (moved aside: ${moved ?? "nothing"}, ${revoked} sync tokens revoked)`
        : `[vuurtoren-api] start new sync (moved aside: ${moved ?? "nothing"}, ${revoked} sync tokens revoked)`,
    );
    // With sign-in off no device needs a token, so nobody was logged out.
    json(res, 200, { ok: true, moved, loggedOut: auth.enabled ? revoked : null }, headers);
    return true;
  }

  /** Who made a request, for the log. */
  const caller = (who: Identity): string =>
    who.via === "sync"
      ? `sync token ${who.tokenId}`
      : who.via === "token"
        ? "the server's token"
        : "a device";

  /**
   * Moving the sync data aside or back: a sync token that may replace the vault, or any sync
   * token when none may (after Start new sync or Put back). A signed-in browser uses the page's
   * Start new sync and Put back instead.
   */
  function mayReplace(who: Identity): void {
    if (who.via === "session") {
      throw new HttpFail(
        403,
        "Only a device that syncs may move the sync data here. On your server's page, use Start new sync or Put back.",
      );
    }
    if (who.via !== "sync") return;
    if (!auth.syncTokens.get(who.tokenId)?.vault && auth.syncTokens.vaultHeld()) {
      throw new HttpFail(
        403,
        "This sync token may not replace the sync data. Use the device that started it.",
      );
    }
  }

  /**
   * Refuse (403) a write a session makes, and a write a sync token may not make. The server's
   * own token and an open server may write anything. A token's first device folder becomes its
   * own here; the returned function notes, once the write went through, that the token made
   * the vault.
   */
  function mayWrite(
    who: Identity,
    parts: string[],
    method: "PUT" | "DELETE",
  ): { done: () => void; makesVault: boolean; takesVault: boolean; fills: string | null } {
    if (who.via === "session") {
      throw new HttpFail(
        403,
        "A signed-in browser cannot change sync files. Use a device's sync token.",
      );
    }
    if (who.via !== "sync")
      return { done: () => undefined, makesVault: false, takesVault: false, fills: null };
    const rights = auth.syncTokens.get(who.tokenId);
    if (!rights) throw new HttpFail(401, "Sign-in required.");
    const vaultWrite = parts.length === 2 && parts[0] === "vuurtoren" && parts[1] === "vault.json";
    const verdict = syncWriteProblem(
      parts,
      method,
      rights,
      sync.exists(parts),
      vaultWrite && auth.syncTokens.vaultHeld(),
      (device) => auth.syncTokens.deviceOwner(device) !== null,
    );
    if ("problem" in verdict) throw new HttpFail(403, verdict.problem);
    if (verdict.claim) {
      // Two first writes at once to different folders: one of them wins.
      if (!auth.syncTokens.claimDevice(who.tokenId, verdict.claim)) {
        throw new HttpFail(403, TOKEN_IN_USE);
      }
      console.log(`[vuurtoren-api] sync token ${who.tokenId} is now device ${verdict.claim}`);
    }
    return {
      done: () => {
        if (verdict.madeVault || verdict.takesVault)
          auth.syncTokens.allowVault(who.tokenId, verdict.madeVault === true);
      },
      makesVault: verdict.madeVault === true,
      takesVault: verdict.takesVault === true,
      fills: verdict.fills ?? null,
    };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const method = req.method ?? "GET";

    if (path === "/api/health" && method === "GET") {
      return json(res, 200, {
        ok: true,
        service: "vuurtoren-api",
        authRequired: auth.enabled,
        authMethods: auth.methods,
      });
    }
    if (!path.startsWith("/api/")) throw new HttpFail(404, "Not found.");
    const isSync = path.startsWith("/api/sync/");
    if (isSync) {
      // With auth off nothing tells a device from a page on another site: only this site and
      // the allowed origins may sync.
      const foreign = auth.enabled ? null : auth.foreignOrigin(req);
      if (foreign) {
        // The setting is for the owner: the log names it, the screen gets a sentence.
        console.warn(
          `[vuurtoren-api] sync from another site refused (${foreign}, origin ${req.headers.origin ?? "none"}): turn sign-in on, or list the site in VUURTOREN_ALLOWED_ORIGINS`,
        );
        throw new HttpFail(403, "Sync from another site needs sign-in on this server.");
      }
      if (method === "OPTIONS") {
        res.writeHead(204, syncCors(req, auth));
        res.end();
        return;
      }
    }

    // The pairing code is the credential (no cookie is read), so it may come from anywhere.
    if (path === "/api/sync/pair" && method === "POST") {
      const cors = syncCors(req, auth);
      try {
        return await auth.pair(req, res, cors);
      } catch (e) {
        if (e instanceof HttpFail)
          throw new HttpFail(e.status, e.message, { ...e.headers, ...cors });
        throw e;
      }
    }
    const csrf = auth.csrf(req, isSync ? "sync" : "api");
    if (csrf) {
      // The reason goes to the log only: the person gets a sentence.
      console.warn(`[vuurtoren-api] request refused (${csrf})`);
      throw new HttpFail(
        403,
        csrf.startsWith("missing")
          ? "The server refused this request because it did not come from Vuurtoren."
          : "The server refused this because it came from another address.",
      );
    }
    if (await auth.route(req, res, path)) return;

    // Signed in: a session or the server's token, never a sync token.
    if (path === "/api/sync/pair-code" && method === "POST") return auth.pairCode(req, res);
    if (pageAction(req, res, path, method)) return;
    if (isSync) {
      const cors = syncCors(req, auth);
      try {
        const who = auth.require(req, "sync");
        return await handleSync(req, res, path, method, who, {
          ...cors,
          ...auth.responseHeaders(who),
        });
      } catch (e) {
        if (e instanceof HttpFail)
          throw new HttpFail(e.status, e.message, { ...e.headers, ...cors });
        throw e;
      }
    }

    auth.require(req);
    throw new HttpFail(404, "Not found.");
  }

  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (err instanceof HttpFail) {
        return json(res, err.status, { ok: false, error: err.message }, err.headers);
      }
      // The details go to the log only: a raw error can name files on the server.
      console.error("[vuurtoren-api]", err);
      json(res, 500, {
        ok: false,
        error: "The server could not do this. Try again later.",
      });
    });
  });
}
