/** `/api/sync`: sealed files of devices, read with a session or a sync token, written with a sync token. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createAuth } from "./auth/index.js";
import { hashPassword, parsePasswordHash } from "./auth/password.js";
import { createApiServer } from "./server.js";
import { SyncFiles, syncPath, syncWriteProblem } from "./sync.js";
import {
  type SyncStore,
  type VuurtorenRepository,
  createRepository,
  openVault,
  prepareImported,
  seedSyncData,
  syncOnce,
} from "@app/db";
import { createNodeDriver, createNodeSyncDb } from "@app/db/node";
import { LIGHT_ARGON2 } from "@app/db/testing";

const PASSWORD = "correct horse battery";
/** The server's own token, next to the password; a signed-in browser cannot write sync files. */
const SERVER_TOKEN = "t0ken-t0ken-t0ken-t0ken";
let dir: string;
let server: ReturnType<typeof createApiServer>;
let auth: ReturnType<typeof createAuth>;
let base: string;
let hash: string;

interface Serve {
  /** Sign-in off. */
  open?: boolean;
  allowedOrigins?: string[];
  syncQuotaBytes?: number;
  /** The server's own token (VUURTOREN_TOKEN), without a password. */
  token?: string;
}

async function serve(opts: Serve = {}) {
  auth = createAuth({
    ...(opts.open || opts.token ? {} : { user: "anna", password: parsePasswordHash(hash) }),
    ...(opts.token || !opts.open ? { token: opts.token ?? SERVER_TOKEN } : {}),
    sessionDb: join(dir, "auth.sqlite"),
    limiter: { freeFailures: 100 },
    ...(opts.allowedOrigins ? { allowedOrigins: opts.allowedOrigins } : {}),
  });
  server = createApiServer({
    auth,
    syncDir: join(dir, "sync"),
    syncQuotaBytes: opts.syncQuotaBytes,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function stop() {
  await new Promise((r) => server.close(r));
  auth.close();
}

/** The same folders, another configuration. */
async function restart(opts: Serve) {
  await stop();
  await serve(opts);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "vuurtoren-sync-"));
  hash ??= await hashPassword(PASSWORD, { N: 2 ** 10, r: 8, p: 1 });
  await serve();
});
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

async function session(): Promise<string> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user: "anna", password: PASSWORD }),
  });
  return /vuurtoren_session=[^;]+/.exec(res.headers.get("set-cookie") ?? "")![0];
}

/** A device's sync token, as pairing makes it (pair.test.ts covers the pairing itself). */
function syncToken(vault = false): { token: string; id: string } {
  return auth.syncTokens.create("Phone", { vault });
}

const file = (path: string) => `${base}/api/sync/file?path=${encodeURIComponent(path)}`;

/** A call from the signed-in page. */
const asSession = (cookie: string, path: string, method = "POST") =>
  fetch(`${base}${path}`, { method, headers: { cookie, "x-vuurtoren": "1" } });

describe("/api/sync", () => {
  it("stores, lists, serves and removes files with a sync token", async () => {
    const cookie = await session();
    const { token, id } = syncToken();
    expect(token).toMatch(/^ksync_[A-Za-z0-9_-]{43}$/);
    const bearer = { authorization: `Bearer ${token}` };
    const bytes = new Uint8Array([1, 2, 3, 4]);

    const put = await fetch(file("vuurtoren/devices/abc/01J.kev"), {
      method: "PUT",
      headers: bearer,
      body: bytes,
    });
    expect(put.status).toBe(200);
    const list = await fetch(`${base}/api/sync/list?dir=vuurtoren/devices`, { headers: bearer });
    expect(await list.json()).toEqual({ ok: true, names: ["abc"] });
    const got = await fetch(file("vuurtoren/devices/abc/01J.kev"), { headers: bearer });
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    expect((await fetch(file("vuurtoren/vault.json"), { headers: bearer })).status).toBe(404);
    expect(
      (await fetch(file("vuurtoren/devices/abc/01J.kev"), { method: "DELETE", headers: bearer }))
        .status,
    ).toBe(200);
    expect(existsSync(join(dir, "sync", "vuurtoren", "devices", "abc", "01J.kev"))).toBe(false);

    // A sync token opens nothing else; a revoked one nothing at all.
    expect((await fetch(`${base}/api/auth/sync-tokens`, { headers: bearer })).status).toBe(401);
    expect((await fetch(`${base}/api/auth/me`, { headers: bearer })).status).toBe(401);
    const revoked = await fetch(`${base}/api/auth/sync-tokens/${id}`, {
      method: "DELETE",
      headers: { cookie, "x-vuurtoren": "1" },
    });
    expect(revoked.status).toBe(200);
    expect((await fetch(`${base}/api/sync/list?dir=`, { headers: bearer })).status).toBe(401);
  });

  it("a device that stops syncing gives its own token back, and only its own", async () => {
    const cookie = await session();
    const a = syncToken();
    const b = syncToken();
    const giveBack = (headers: Record<string, string>, query = "") =>
      fetch(`${base}/api/sync/token${query}`, {
        method: "DELETE",
        headers: { "x-vuurtoren": "1", ...headers },
      });
    const reads = (token: string) =>
      fetch(`${base}/api/sync/list?dir=`, { headers: { authorization: `Bearer ${token}` } }).then(
        (r) => r.status,
      );
    await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${a.token}` },
      body: "{1}",
    });
    expect(auth.syncTokens.vaultHeld()).toBe(true);
    // Naming another token changes nothing: a token gives back only itself.
    const res = await giveBack({ authorization: `Bearer ${a.token}` }, `?id=${b.id}`);
    expect(res.status).toBe(200);
    expect(await reads(a.token)).toBe(401);
    expect(await reads(b.token)).toBe(200);
    // The passphrase right was A's: the next device to write the vault takes it.
    expect(auth.syncTokens.vaultHeld()).toBe(false);
    // A session or the server's own token has no token to give back.
    expect((await giveBack({ cookie })).status).toBe(200);
    expect((await giveBack({ authorization: `Bearer ${SERVER_TOKEN}` })).status).toBe(200);
    expect(await reads(b.token)).toBe(200);
    expect(auth.syncTokens.list().map((t) => t.id)).toEqual([b.id]);
    // Given back once, the token is refused like any other that is gone.
    expect((await giveBack({ authorization: `Bearer ${a.token}` })).status).toBe(401);
  });

  it("a signed-in browser cannot write sync files", async () => {
    const cookie = await session();
    const { token } = syncToken(true);
    const bearer = { authorization: `Bearer ${token}` };
    const asPage = { cookie, "x-vuurtoren": "1" };
    await fetch(file("vuurtoren/vault.json"), { method: "PUT", headers: bearer, body: "{old}" });
    await fetch(file("vuurtoren/devices/aaa/a.kev"), { method: "PUT", headers: bearer, body: "a" });

    for (const [path, method] of [
      ["vuurtoren/vault.json", "PUT"],
      ["vuurtoren/devices/aaa/b.kev", "PUT"],
      ["vuurtoren/devices/aaa/a.kev", "DELETE"],
    ] as const) {
      const res = await fetch(file(path), {
        method,
        headers: asPage,
        body: method === "PUT" ? "x" : null,
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toMatch(/sync token/);
    }

    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{old}");
    expect(readFileSync(join(dir, "sync", "vuurtoren", "devices", "aaa", "a.kev"), "utf8")).toBe(
      "a",
    );
    expect(existsSync(join(dir, "sync", "vuurtoren", "devices", "aaa", "b.kev"))).toBe(false);
    const list = await fetch(`${base}/api/sync/list?dir=vuurtoren%2Fdevices%2Faaa`, {
      headers: asPage,
    });
    expect(list.status).toBe(200);
    expect((await fetch(file("vuurtoren/vault.json"), { headers: asPage })).status).toBe(200);
  });

  it("reads with a session on the same site, and refuses anyone else", async () => {
    const cookie = await session();
    const ok = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${SERVER_TOKEN}` },
      body: new TextEncoder().encode("{}"),
    });
    expect(ok.status).toBe(200);
    const read = await fetch(file("vuurtoren/vault.json"), { headers: { cookie } });
    expect(read.status).toBe(200);
    expect((await fetch(`${base}/api/sync/list?dir=vuurtoren`)).status).toBe(401);
    expect(
      (
        await fetch(`${base}/api/sync/list?dir=vuurtoren`, {
          headers: { authorization: "Bearer ksync_madeupmadeupmadeupmadeupmadeupmadeupmadeu" },
        })
      ).status,
    ).toBe(401);
  });

  it("opens the language server (nginx's /nlp/ gate) for a session or a sync token", async () => {
    const cookie = await session();
    const { token } = syncToken();
    const check = (uri: string, headers: Record<string, string>) =>
      fetch(`${base}/api/auth/check`, { headers: { "x-original-uri": uri, ...headers } }).then(
        (r) => r.status,
      );
    const bearer = { authorization: `Bearer ${token}` };
    expect(await check("/nlp/analyze/text", { cookie })).toBe(204);
    expect(await check("/nlp/analyze/text", bearer)).toBe(204);
    expect(await check("/nlp/course/ocr", bearer)).toBe(204);
    expect(await check("/api/sync/list?dir=", bearer)).toBe(204);
    expect(await check("/nlp/analyze/text", {})).toBe(401);
    expect(await check("/nlp/analyze/text", { authorization: "Bearer ksync_wrong" })).toBe(401);
    // A browser's preflight carries no token.
    expect(await check("/nlp/analyze/text", { "x-original-method": "OPTIONS" })).toBe(204);
    expect(await check("/api/sync/list?dir=", { "x-original-method": "OPTIONS" })).toBe(401);
    // Nothing else of the server.
    expect(await check("/api/auth/sync-tokens", bearer)).toBe(401);
    expect(await check("/nlpx", bearer)).toBe(401);
  });

  it("answers browsers elsewhere (CORS) and refuses paths outside its folder", async () => {
    const { token } = syncToken();
    const pre = await fetch(file("vuurtoren/vault.json"), {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173", "access-control-request-method": "PUT" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(pre.headers.get("access-control-allow-headers")).toContain("authorization");
    const res = await fetch(`${base}/api/sync/list?dir=`, {
      headers: { authorization: `Bearer ${token}`, origin: "http://localhost:5173" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    for (const bad of ["../x", "a/../../b", "/etc/passwd", "a//b", "a/.", "a b"]) {
      const r = await fetch(file(bad), { headers: { authorization: `Bearer ${token}` } });
      expect(r.status, bad).toBe(400);
    }
    expect(() => syncPath("vuurtoren/devices/a1/01J.base.kev")).not.toThrow();
  });

  it("carries two devices' changes with the real sync engine", async () => {
    const store = placeFor(syncToken().token);
    const other = placeFor(syncToken().token);
    const a = await createRepository(await createNodeDriver(), { deviceId: "aaaaaaaaaaaa" });
    const b = await createRepository(await createNodeDriver(), { deviceId: "bbbbbbbbbbbb" });
    const key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
    await a.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    expect(await syncOnce(a, store, key, { deviceName: "Laptop" })).toMatchObject({ sent: 1 });
    expect(await syncOnce(b, other, key, { deviceName: "Phone" })).toMatchObject({ received: 1 });
    expect((await b.word("nl", "fiets"))?.state).toBe("known");
    // One token, one device: the laptop's token cannot write as the phone.
    await b.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await expect(syncOnce(b, store, key, { deviceName: "Phone" })).rejects.toThrow("HTTP 403");
  });
});

/** Resolves once `ready()` holds; it polls, so no fixed wait decides the outcome. */
const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((r) => setTimeout(r, 5));
};
const PASS_A = "lange zinnen lezen";

describe("/api/sync: what a sync token may write", () => {
  const put = (token: string, path: string, body = "x") =>
    fetch(file(path), {
      method: "PUT",
      headers: { authorization: `Bearer ${token}` },
      body,
    }).then((r) => r.status);
  const del = (token: string, path: string) =>
    fetch(file(path), { method: "DELETE", headers: { authorization: `Bearer ${token}` } }).then(
      (r) => r.status,
    );

  it("writes its own device folder and images, and nothing of another device", async () => {
    const cookie = await session();
    const { token, id } = syncToken();
    // Not yet a device: removing anything in a device folder is refused.
    expect(await del(token, "vuurtoren/devices/aaa/01J.kev")).toBe(403);
    expect(await put(token, "vuurtoren/devices/aaa/01J.kev")).toBe(200);
    expect(await put(token, "vuurtoren/devices/aaa/device.kev")).toBe(200);
    expect(await del(token, "vuurtoren/devices/aaa/01J.kev")).toBe(200);
    expect(await put(token, "vuurtoren/devices/bbb/01J.kev")).toBe(403);
    expect(await del(token, "vuurtoren/devices/bbb/device.kev")).toBe(403);
    expect(await put(token, "vuurtoren/blobs/abc.kbl")).toBe(200);
    expect(await del(token, "vuurtoren/blobs/abc.kbl")).toBe(403);
    expect(await put(token, "elsewhere.txt")).toBe(403);
    expect(await put(token, "vuurtoren/devices")).toBe(403);
    // Settings shows which device a token belongs to.
    const list = (await (
      await fetch(`${base}/api/auth/sync-tokens`, { headers: { cookie } })
    ).json()) as { tokens: { id: string; device: string | null }[] };
    expect(list.tokens.find((t) => t.id === id)?.device).toBe("aaa");
  });

  it("tells a token of another device to connect again with a pairing code", () => {
    const verdict = syncWriteProblem(
      ["vuurtoren", "devices", "bbb", "01J.kev"],
      "PUT",
      { device: "aaa", vault: false, madeVault: false },
      false,
      true,
    );
    expect(verdict).toEqual({
      problem:
        "Two devices use the same connection to your server. Press Stop syncing, then connect this device again with a new pairing code.",
    });
  });

  it("creates vault.json when there is none; only its maker or the server's own token replaces it", async () => {
    const first = syncToken().token;
    const second = syncToken().token;
    expect(await put(first, "vuurtoren/vault.json", "{1}")).toBe(200);
    expect(await put(second, "vuurtoren/vault.json", "{2}")).toBe(403);
    expect(await del(second, "vuurtoren/vault.json")).toBe(403);
    expect(await put(first, "vuurtoren/vault.json", "{3}")).toBe(200);
    const byServer = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${SERVER_TOKEN}` },
      body: "{4}",
    });
    expect(byServer.status).toBe(200);
    // A token made for it may replace it too.
    const { token: allowed } = syncToken(true);
    expect(await put(allowed, "vuurtoren/vault.json", "{5}")).toBe(200);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{5}");
  });

  it("tells a device without the vault right to use the device that started the sync data", async () => {
    expect(await put(syncToken().token, "vuurtoren/vault.json", "{1}")).toBe(200);
    const res = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${syncToken().token}` },
      body: "{2}",
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(
      "Only the device that started the sync can change the passphrase or recovery key.",
    );
  });

  it("makes only one vault when two devices start at the same moment", async () => {
    // A new vault (If-None-Match: *) is written only when there is none, also with the server's token.
    const start = (body: string) =>
      fetch(file("vuurtoren/vault.json"), {
        method: "PUT",
        headers: { authorization: `Bearer ${SERVER_TOKEN}`, "if-none-match": "*" },
        body,
      }).then((r) => r.status);
    const both = await Promise.all([start("{a}"), start("{b}")]);
    expect(both.sort()).toEqual([200, 409]);
    const kept = readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8");
    expect(await start("{c}")).toBe(409);
    const again = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${SERVER_TOKEN}`, "if-none-match": "*" },
      body: "{d}",
    });
    expect(((await again.json()) as { error: string }).error).toBe(
      "This server already holds Vuurtoren sync data.",
    );
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe(kept);
  });

  it("the token that made the vault writes a device folder no token owns, never one another token owns", async () => {
    const a = syncToken();
    expect(await put(a.token, "vuurtoren/vault.json", "{1}")).toBe(200);
    expect(await put(a.token, "vuurtoren/devices/aaa/device.kev")).toBe(200);
    // C did not connect again: A fills its folder, and the folder stays nobody's.
    expect(await put(a.token, "vuurtoren/devices/ccc/01J.kev")).toBe(200);
    expect(await put(a.token, "vuurtoren/devices/ccc/device.kev")).toBe(200);
    expect(auth.syncTokens.get(a.id)?.device).toBe("aaa");
    // Removing is never part of filling.
    expect(await del(a.token, "vuurtoren/devices/ccc/01J.kev")).toBe(403);
    // C connects again: its token takes its folder over, and from then on A may not write there.
    const c = syncToken();
    expect(await put(c.token, "vuurtoren/devices/ccc/01K.kev")).toBe(200);
    expect(auth.syncTokens.get(c.id)?.device).toBe("ccc");
    expect(await put(a.token, "vuurtoren/devices/ccc/01M.kev")).toBe(403);
    expect(await put(a.token, "vuurtoren/devices/ccc/device.kev")).toBe(403);
    expect(readFileSync(join(dir, "sync", "vuurtoren/devices/ccc/01K.kev"), "utf8")).toBe("x");
  });

  it("a token that moves the sync data aside or back no longer fills folders there", async () => {
    const a = syncToken();
    expect(await put(a.token, "vuurtoren/vault.json", "{1}")).toBe(200);
    expect(await put(a.token, "vuurtoren/devices/aaa/device.kev")).toBe(200);
    const asA = (path: string) =>
      fetch(`${base}${path}`, { method: "POST", headers: { authorization: `Bearer ${a.token}` } });
    const { archive } = (await (await asA("/api/sync/archive")).json()) as { archive: string };
    expect(auth.syncTokens.get(a.id)?.madeVault).toBe(false);
    // Making the new vault gives the right again.
    expect(await put(a.token, "vuurtoren/vault.json", "{2}")).toBe(200);
    expect(auth.syncTokens.get(a.id)?.madeVault).toBe(true);
    // Putting back data it did not make takes it away.
    expect((await asA(`/api/sync/restore?name=${archive}&replace=1`)).status).toBe(200);
    expect(auth.syncTokens.get(a.id)?.madeVault).toBe(false);
    expect(await put(a.token, "vuurtoren/devices/ccc/01J.kev")).toBe(403);
  });

  it("a token that did not make the vault writes only its own folder", async () => {
    const a = syncToken();
    expect(await put(a.token, "vuurtoren/vault.json", "{1}")).toBe(200);
    // A second device's token.
    const b = syncToken();
    expect(await put(b.token, "vuurtoren/devices/bbb/device.kev")).toBe(200);
    expect(await put(b.token, "vuurtoren/devices/ccc/01J.kev")).toBe(403);
    // A token that took the vault right after Put back, but did not make the vault.
    auth.syncTokens.revokeAll();
    const t = syncToken();
    expect(await put(t.token, "vuurtoren/vault.json", "{2}")).toBe(200);
    expect(auth.syncTokens.get(t.id)?.vault).toBe(true);
    expect(await put(t.token, "vuurtoren/devices/ttt/device.kev")).toBe(200);
    expect(await put(t.token, "vuurtoren/devices/ccc/01J.kev")).toBe(403);
    // A token that made the vault but has no folder yet: its first folder is its own.
    rmSync(join(dir, "sync", "vuurtoren"), { recursive: true });
    auth.syncTokens.revokeAll();
    const m = syncToken();
    expect(await put(m.token, "vuurtoren/vault.json", "{3}")).toBe(200);
    expect(await put(m.token, "vuurtoren/devices/mmm/device.kev")).toBe(200);
    expect(auth.syncTokens.get(m.id)?.device).toBe("mmm");
  });

  it("refuses a fill that was still arriving when the folder's device connected again", async () => {
    const a = syncToken();
    expect(await put(a.token, "vuurtoren/vault.json", "{1}")).toBe(200);
    expect(await put(a.token, "vuurtoren/devices/aaa/device.kev")).toBe(200);
    // The server checks who owns the folder before it reads the body.
    const checked = vi.spyOn(auth.syncTokens, "deviceOwner");
    const status = new Promise<number>((resolve, reject) => {
      const req = request(
        file("vuurtoren/devices/ccc/01J.kev"),
        { method: "PUT", headers: { authorization: `Bearer ${a.token}`, "content-length": "4" } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.write("ab");
      // C takes its folder while A's file is still arriving.
      void until(() => checked.mock.calls.some(([d]) => d === "ccc"))
        .then(() => put(syncToken().token, "vuurtoren/devices/ccc/device.kev"))
        .then(() => req.end("cd"), reject);
    });
    expect(await status).toBe(403);
    expect(existsSync(join(dir, "sync", "vuurtoren/devices/ccc/01J.kev"))).toBe(false);
  });

  it("Start fills the folders of devices that did not join again, over the real rules", async () => {
    const text = (r: VuurtorenRepository, id: string) =>
      r.append({
        type: "TextImported",
        textId: id,
        title: id,
        lang: "nl",
        source: { kind: "paste" },
        content: `Tekst ${id}.`,
      });
    const a = await createRepository(await createNodeDriver(), { deviceId: "aaaaaaaaaaaa" });
    const c = await createRepository(await createNodeDriver(), { deviceId: "cccccccccccc" });
    const old = (await openVault(placeFor(syncToken().token), PASS_A, true, LIGHT_ARGON2)).key;
    await text(a, "ta");
    await text(c, "tc");
    const cOld = placeFor(syncToken().token);
    await syncOnce(c, cOld, old, { deviceName: "Tablet" });
    await syncOnce(a, placeFor(syncToken().token), old, { deviceName: "Laptop" });
    // C keeps working without syncing.
    await text(c, "tc2");

    rmSync(join(dir, "sync", "vuurtoren"), { recursive: true });
    auth.syncTokens.revokeAll();
    const aStore = placeFor(syncToken().token);
    const key = (await openVault(aStore, PASS_A, true, LIGHT_ARGON2)).key;
    await seedSyncData(a, aStore, key, { deviceName: "Laptop", announceOthers: false });
    await syncOnce(a, aStore, key, { deviceName: "Laptop" });

    const d = await createRepository(await createNodeDriver(), { deviceId: "dddddddddddd" });
    await syncOnce(d, placeFor(syncToken().token), key, { deviceName: "New phone" });
    expect((await d.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tc"]);

    // C connects again with a new token: it sends only what A did not have, and A gets it.
    const cFiles = () => readdirSync(join(dir, "sync", "vuurtoren/devices/cccccccccccc"));
    const filled = cFiles();
    expect(
      await syncOnce(c, placeFor(syncToken().token), key, { deviceName: "Tablet" }),
    ).toMatchObject({ sent: 1 });
    expect(cFiles().filter((f) => !filled.includes(f))).toHaveLength(2);
    await syncOnce(a, aStore, key, { deviceName: "Laptop" });
    expect((await a.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tc", "tc2"]);
    expect((await a.exportEvents("", 100, "cccccccccccc")).length).toBe(2);
  });

  it("a restored device that started the sync goes on past the tidying, over the real rules", async () => {
    const opts = { deviceName: "Laptop", testLimits: { foldAfter: 3 } };
    const learn = (r: VuurtorenRepository, key: string) =>
      r.append({ type: "WordStateSet", lang: "nl", key, state: "known" });
    const [first, restored] = [join(dir, "a.sqlite"), join(dir, "r.sqlite")];
    const driver = await createNodeDriver(first);
    const a = await createRepository(driver, { deviceId: "aaaaaaaaaaaa" });
    const place = placeFor(syncToken().token);
    const { key } = await openVault(place, PASS_A, true, LIGHT_ARGON2);
    await learn(a, "voor");
    await syncOnce(a, place, key, opts);
    const b = await createRepository(await createNodeDriver(), { deviceId: "bbbbbbbbbbbb" });
    const bPlace = placeFor(syncToken().token);
    await syncOnce(b, bPlace, key, { deviceName: "Phone" });

    // The backup is put back: the same token, another device id.
    await driver.exec(`VACUUM INTO '${restored}'`);
    const db = createNodeSyncDb(restored);
    prepareImported(db, "rrrrrrrrrrrr");
    db.close();
    const r = await createRepository(await createNodeDriver(restored));
    const folder = () => readdirSync(join(dir, "sync", "vuurtoren/devices/rrrrrrrrrrrr"));
    const parts = () => folder().filter((f) => f.endsWith(".base.kev")).length;
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      await learn(r, `na${i}`);
      await learn(b, `daar${i}`);
      expect(await syncOnce(r, place, key, opts), `sync ${i}`).toMatchObject({ sent: 1 });
      await syncOnce(b, bPlace, key, { deviceName: "Phone" });
      seen.push(parts());
    }
    // It tidied, and not at every sync although its files stay.
    expect(seen.at(-1)).toBeGreaterThan(1);
    expect(seen.at(-1)).toBeLessThan(7);
    // Nothing is lost: not here, not on the other device, not on a new one.
    await syncOnce(r, place, key, opts);
    const c = await createRepository(await createNodeDriver(), { deviceId: "cccccccccccc" });
    await syncOnce(c, placeFor(syncToken().token), key, { deviceName: "Tablet" });
    const all = ["voor", ...Array.from({ length: 12 }, (_, i) => [`na${i}`, `daar${i}`]).flat()];
    for (const d of [r, b, c])
      for (const w of all) expect((await d.word("nl", w))?.state, w).toBe("known");
  }, 20_000);

  it("moves the sync data aside and back; never deletes, and only with the right to", async () => {
    const cookie = await session();
    const vault = join(dir, "sync", "vuurtoren", "vault.json");
    expect(
      (
        await fetch(file("vuurtoren/vault.json"), {
          method: "PUT",
          headers: { authorization: `Bearer ${SERVER_TOKEN}` },
          body: "{old}",
        })
      ).status,
    ).toBe(200);
    // While a device holds the vault right, a token without it may not.
    const owner = syncToken(true).token;
    const { token } = syncToken();
    const byToken = await fetch(`${base}/api/sync/archive`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(byToken.status).toBe(403);
    const asOwner = (path: string) =>
      fetch(`${base}${path}`, { method: "POST", headers: { authorization: `Bearer ${owner}` } });

    const moved = (await (await asOwner("/api/sync/archive")).json()) as { archive: string };
    expect(moved.archive).toMatch(/^vuurtoren-replaced-\d{8}T\d{6}Z$/);
    expect(existsSync(vault)).toBe(false);
    expect(readFileSync(join(dir, "sync", moved.archive, "vault.json"), "utf8")).toBe("{old}");
    // New data starts; restoring over it asks first, and then keeps it as another archive.
    await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${SERVER_TOKEN}` },
      body: "{new}",
    });
    const over = await asOwner(`/api/sync/restore?name=${moved.archive}`);
    expect(over.status).toBe(409);
    expect(((await over.json()) as { error: string }).error).toBe(
      "This server already holds Vuurtoren sync data.",
    );
    expect((await asOwner(`/api/sync/restore?name=${moved.archive}&replace=1`)).status).toBe(200);
    expect(readFileSync(vault, "utf8")).toBe("{old}");
    const { archives } = (await (await asSession(cookie, "/api/sync/archived", "GET")).json()) as {
      archives: { name: string }[];
    };
    expect(archives).toHaveLength(1);
    expect(readFileSync(join(dir, "sync", archives[0]!.name, "vault.json"), "utf8")).toBe("{new}");
    expect((await asOwner("/api/sync/restore?name=../etc")).status).toBe(404);
  });

  it("keeps all files within the quota, and leaves no half-written file", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warned.mockRestore());
    await restart({ syncQuotaBytes: 10 });
    const { token } = syncToken();
    expect(await put(token, "vuurtoren/devices/aaa/a.kev", "12345678")).toBe(200);
    const full = await fetch(file("vuurtoren/devices/aaa/b.kev"), {
      method: "PUT",
      headers: { authorization: `Bearer ${token}` },
      body: "12345678",
    });
    expect(full.status).toBe(507);
    // The device's screen gets a sentence; the setting to raise is for the owner, in the log.
    // With no earlier sync data there is nothing to delete.
    expect(((await full.json()) as { error: string }).error).toBe(
      "The sync space on this server is full (0 MB). The person who runs your server can make it larger.",
    );
    mkdirSync(join(dir, "sync", "vuurtoren-replaced-20261201T000000Z"));
    const fullWithEarlier = await fetch(file("vuurtoren/devices/aaa/b.kev"), {
      method: "PUT",
      headers: { authorization: `Bearer ${token}` },
      body: "12345678",
    });
    expect(((await fullWithEarlier.json()) as { error: string }).error).toBe(
      "The sync space on this server is full (0 MB). On your server's page, open Start new sync and press Delete next to earlier sync data.",
    );
    expect(warned.mock.calls.flat().join(" ")).toMatch(/VUURTOREN_SYNC_QUOTA_MB/);
    // Said once while the space stays full, not on every device's every try.
    const fullSaid = (n: number) =>
      warned.mock.calls.filter((c) => String(c[0]).includes("sync space full")).length === n;
    expect(await put(token, "vuurtoren/devices/aaa/b.kev", "12345678")).toBe(507);
    expect(fullSaid(1)).toBe(true);
    // Replacing a file counts its new size only; removing one makes room.
    expect(await put(token, "vuurtoren/devices/aaa/a.kev", "1234567890")).toBe(200);
    expect(await del(token, "vuurtoren/devices/aaa/a.kev")).toBe(200);
    expect(await put(token, "vuurtoren/devices/aaa/b.kev", "12345678")).toBe(200);
    // Full again after a write that fit: said again.
    expect(await put(token, "vuurtoren/devices/aaa/c.kev", "12345678")).toBe(507);
    expect(fullSaid(2)).toBe(true);

    // A write that fails (a folder where the file should go) leaves no temporary file.
    await restart({});
    const failed = await fetch(file("vuurtoren/devices/aaa"), {
      method: "PUT",
      headers: { authorization: `Bearer ${SERVER_TOKEN}` },
      body: "x",
    });
    expect(failed.status).toBe(500);
    expect(readdirSync(join(dir, "sync", "vuurtoren", "devices"))).toEqual(["aaa"]);
  });

  it("with sign-in off answers this site only, and a made-up token skips no check", async () => {
    await restart({ open: true });
    const evil = { origin: "https://evil.example" };
    const pre = await fetch(file("vuurtoren/vault.json"), {
      method: "OPTIONS",
      headers: { ...evil, "access-control-request-method": "PUT" },
    });
    expect(pre.status).toBe(403);
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    expect((await fetch(`${base}/api/sync/list?dir=`, { headers: evil })).status).toBe(403);
    expect(
      (await fetch(`${base}/api/sync/list?dir=`, { headers: { "sec-fetch-site": "cross-site" } }))
        .status,
    ).toBe(403);
    // An Authorization header with nothing to verify does not skip the CSRF check.
    const forged = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: "Bearer anything" },
      body: "{}",
    });
    expect(forged.status).toBe(403);
    // A device (no Origin; the X-Vuurtoren header) syncs.
    const device = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: "Bearer ", "x-vuurtoren": "1" },
      body: "{}",
    });
    expect(device.status).toBe(200);

    await restart({ open: true, allowedOrigins: ["https://app.example"] });
    const listed = await fetch(file("vuurtoren/vault.json"), {
      method: "OPTIONS",
      headers: { origin: "https://app.example", "access-control-request-method": "PUT" },
    });
    expect(listed.status).toBe(204);
    expect(listed.headers.get("access-control-allow-origin")).toBe("https://app.example");
  });

  it("with sign-in off, a write or delete from another site is refused by two checks", async () => {
    await restart({ open: true });
    // `auth.foreignOrigin` refuses this request and so does `auth.csrf`, so the test fails only
    // when both are gone.
    const evil = { origin: "https://evil.example", "x-vuurtoren": "1" };
    for (const method of ["PUT", "DELETE"]) {
      const cross = await fetch(file("vuurtoren/vault.json"), {
        method,
        headers: evil,
        body: method === "PUT" ? "{}" : null,
      });
      expect(cross.status).toBe(403);
    }
    expect(existsSync(join(dir, "sync", "vuurtoren", "vault.json"))).toBe(false);
  });

  // Root reads every folder, so the folder can't be made unreadable for it.
  it.skipIf(process.getuid?.() === 0)(
    "an unreadable sync folder is an error (500), never an empty server",
    async () => {
      await restart({ open: true });
      const put = (path: string) =>
        fetch(file(path), { method: "PUT", headers: { "x-vuurtoren": "1" }, body: "{}" });
      expect((await put("vuurtoren/vault.json")).status).toBe(200);
      const vuurtoren = join(dir, "sync", "vuurtoren");
      const said = async (res: Response) => ({
        status: res.status,
        error: ((await res.json()) as { error: string }).error,
      });
      const error = {
        status: 500,
        error: "The server could not do this. Try again later.",
      };
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        // A file the server may not read (restored with the wrong owner).
        chmodSync(join(vuurtoren, "vault.json"), 0o000);
        expect(await said(await fetch(file("vuurtoren/vault.json")))).toEqual(error);
        // The whole folder (a mount that broke, or the wrong owner).
        chmodSync(join(vuurtoren, "vault.json"), 0o644);
        chmodSync(vuurtoren, 0o000);
        expect(await said(await fetch(file("vuurtoren/vault.json")))).toEqual(error);
        expect(await said(await fetch(`${base}/api/sync/list?dir=vuurtoren`))).toEqual(error);
        expect(await said(await put("vuurtoren/devices/phone/a.kev"))).toEqual(error);
      } finally {
        chmodSync(vuurtoren, 0o755);
        logged.mockRestore();
      }
      // A file or folder that is not there is still "not there".
      expect((await fetch(file("vuurtoren/nothing.json"))).status).toBe(404);
      expect((await fetch(file("vuurtoren/vault.json/x"))).status).toBe(404);
      expect(await (await fetch(`${base}/api/sync/list?dir=nothing`)).json()).toEqual({
        ok: true,
        names: [],
      });
    },
  );

  it("an address /api/sync does not know says so in a sentence", async () => {
    const res = await fetch(`${base}/api/sync/nothing`, {
      headers: { authorization: `Bearer ${SERVER_TOKEN}` },
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      "The server did not understand what this device asked. Check that the server and this device run the same version of Vuurtoren.",
    );
  });

  it("with sign-in on, a wrong token does not skip the CSRF check", async () => {
    const res = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: "Bearer ksync_wrong", origin: "https://evil.example" },
      body: "{}",
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(
      "The server refused this because it came from another address.",
    );
    // Without the header a form can't send, the request did not come from Vuurtoren.
    const form = await fetch(file("vuurtoren/vault.json"), { method: "PUT", body: "{}" });
    expect(form.status).toBe(403);
    expect(((await form.json()) as { error: string }).error).toBe(
      "The server refused this request because it did not come from Vuurtoren.",
    );
  });
});

/** A sync place over this server's /api/sync with `token`. */
function placeFor(token: string): SyncStore {
  const h = { authorization: `Bearer ${token}` };
  const ok = async (r: Response) => {
    // A 403 marks the error as the app's server store does: this folder is not this device's.
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { forbidden: r.status === 403 });
    return r;
  };
  return {
    label: "server",
    kind: "server",
    list: async (d) =>
      (
        (await (
          await ok(
            await fetch(`${base}/api/sync/list?dir=${encodeURIComponent(d)}`, { headers: h }),
          )
        ).json()) as { names: string[] }
      ).names,
    get: async (p) => {
      const r = await fetch(file(p), { headers: h });
      return r.status === 404 ? null : new Uint8Array(await (await ok(r)).arrayBuffer());
    },
    put: async (p, b) => {
      await ok(await fetch(file(p), { method: "PUT", headers: h, body: Buffer.from(b) }));
    },
    remove: async (p) => {
      await ok(await fetch(file(p), { method: "DELETE", headers: h }));
    },
  };
}

describe("/api/sync: start new sync from the page", () => {
  const writeFile = (path: string, body: string) =>
    fetch(file(path), {
      method: "PUT",
      headers: { authorization: `Bearer ${SERVER_TOKEN}` },
      body,
    });
  /** Status of a read with `token`. */
  const viaToken = (token: string) =>
    fetch(file("vuurtoren/devices/aaa/a.kev"), {
      headers: { authorization: `Bearer ${token}` },
    }).then((r) => r.status);
  const archived = async (cookie: string) =>
    (
      (await (await asSession(cookie, "/api/sync/archived", "GET")).json()) as {
        archives: { name: string; at: string; bytes: number }[];
      }
    ).archives;

  it("start-new moves the data aside and logs every device out", async () => {
    const cookie = await session();
    const a = syncToken();
    const b = syncToken();
    await writeFile("vuurtoren/vault.json", "{old}");
    const res = await asSession(cookie, "/api/sync/start-new");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { moved: string; loggedOut: number };
    expect(body.moved.startsWith("vuurtoren-replaced-")).toBe(true);
    expect(body.loggedOut).toBe(2);
    expect(await viaToken(a.token)).toBe(401);
    expect(await viaToken(b.token)).toBe(401);
    const list = await archived(cookie);
    expect(list).toHaveLength(1);
    expect(list[0]!.bytes).toBeGreaterThan(0);
    expect(list[0]!.name).toBe(body.moved);
    expect(Number.isNaN(Date.parse(list[0]!.at))).toBe(false);
  });

  it("refuses an upload that was still arriving when start-new logged the device out", async () => {
    const cookie = await session();
    const a = syncToken();
    const status = new Promise<number>((resolve, reject) => {
      const req = request(
        file("vuurtoren/devices/aaa/01J.kev"),
        { method: "PUT", headers: { authorization: `Bearer ${a.token}`, "content-length": "4" } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.write("ab");
      // The server gives the token its device folder before it reads the body: from then on the
      // write is past its first check.
      void until(() => auth.syncTokens.get(a.id)?.device === "aaa")
        .then(() => asSession(cookie, "/api/sync/start-new"))
        .then(() => req.end("cd"), reject);
    });
    expect(await status).toBe(401);
    expect(existsSync(join(dir, "sync", "vuurtoren", "devices"))).toBe(false);
  });

  it("start-new with nothing to move logs out and moves nothing", async () => {
    const cookie = await session();
    const a = syncToken();
    const body = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
      moved: string | null;
      loggedOut: number;
    };
    expect(body.moved).toBeNull();
    expect(body.loggedOut).toBe(1);
    expect(await viaToken(a.token)).toBe(401);
    expect(await archived(cookie)).toHaveLength(0);
  });

  it("put-back moves the live data aside first", async () => {
    const cookie = await session();
    await writeFile("vuurtoren/vault.json", "{first}");
    const first = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
      moved: string;
    };
    await writeFile("vuurtoren/vault.json", "{second}");
    const res = await asSession(cookie, `/api/sync/put-back?name=${first.moved}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { moved: string | null; loggedOut: number };
    expect(body.moved).not.toBeNull();
    expect(body.moved).not.toBe(first.moved);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{first}");
    const list = await archived(cookie);
    expect(list.map((c) => c.name)).toEqual([body.moved]);
    expect(readFileSync(join(dir, "sync", body.moved!, "vault.json"), "utf8")).toBe("{second}");
  });

  it("start-new also drops pairing codes that were not used yet", async () => {
    const cookie = await session();
    const made = await fetch(`${base}/api/sync/pair-code`, {
      method: "POST",
      headers: { cookie, "x-vuurtoren": "1", "content-type": "application/json" },
      body: "{}",
    });
    const { code } = (await made.json()) as { code: string };
    await asSession(cookie, "/api/sync/start-new");
    const paired = await fetch(`${base}/api/sync/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vuurtoren": "1" },
      body: JSON.stringify({ code, name: "Phone" }),
    });
    expect(paired.ok).toBe(false);
  });

  it("delete removes one archive for good", async () => {
    const cookie = await session();
    await writeFile("vuurtoren/vault.json", "{x}");
    const { moved } = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
      moved: string;
    };
    await writeFile("vuurtoren/vault.json", "{live}");
    for (const bad of ["vuurtoren", "../x", ""]) {
      const r = await asSession(
        cookie,
        `/api/sync/archived?name=${encodeURIComponent(bad)}`,
        "DELETE",
      );
      expect(r.status).toBe(404);
    }
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{live}");
    const ok = await asSession(cookie, `/api/sync/archived?name=${moved}`, "DELETE");
    expect(ok.status).toBe(200);
    expect(await archived(cookie)).toHaveLength(0);
    expect(existsSync(join(dir, "sync", moved))).toBe(false);
  });

  it("a sync token cannot reach the page actions", async () => {
    const { token } = syncToken(true);
    await writeFile("vuurtoren/vault.json", "{x}");
    const calls: [string, string][] = [
      ["/api/sync/archived", "GET"],
      ["/api/sync/start-new", "POST"],
      ["/api/sync/put-back?name=vuurtoren-replaced-x", "POST"],
      ["/api/sync/archived?name=vuurtoren-replaced-x", "DELETE"],
    ];
    for (const [path, method] of calls) {
      const r = await fetch(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(r.status, path).toBe(401);
      expect(((await r.json()) as { error: string }).error).toBe("Sign-in required.");
    }
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{x}");
  });

  it("after Put back a device can change the passphrase", async () => {
    const cookie = await session();
    const put = (token: string, body: string) =>
      fetch(file("vuurtoren/vault.json"), {
        method: "PUT",
        headers: { authorization: `Bearer ${token}` },
        body,
      }).then((r) => r.status);
    await writeFile("vuurtoren/vault.json", "{old}");
    const { moved } = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
      moved: string;
    };
    // The first device after start-new makes the new vault and gets the right.
    const first = syncToken();
    expect(await put(first.token, "{new}")).toBe(200);
    expect(auth.syncTokens.get(first.id)?.vault).toBe(true);
    expect((await asSession(cookie, `/api/sync/put-back?name=${moved}`)).status).toBe(200);
    // Every token went; the first device to write the restored vault owns it.
    const again = syncToken();
    const other = syncToken();
    expect(await put(again.token, "{old, new passphrase}")).toBe(200);
    expect(await put(other.token, "{other}")).toBe(403);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe(
      "{old, new passphrase}",
    );
  });

  it("with sign-in off, refuses an upload that was still arriving when the data moved aside", async () => {
    await restart({ open: true });
    mkdirSync(join(dir, "sync", "vuurtoren"), { recursive: true });
    writeFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "{old}");
    const asked = vi.spyOn(SyncFiles.prototype, "moves");
    const status = new Promise<number>((resolve, reject) => {
      const req = request(
        file("vuurtoren/devices/aaa/01J.kev"),
        { method: "PUT", headers: { "x-vuurtoren": "1", "content-length": "4" } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.write("ab");
      // The server notes how often the data moved before it reads the body.
      void until(() => asked.mock.calls.length > 0)
        .then(() =>
          fetch(`${base}/api/sync/start-new`, { method: "POST", headers: { "x-vuurtoren": "1" } }),
        )
        .then(() => req.end("cd"), reject);
    });
    expect(await status).toBe(409);
    expect(existsSync(join(dir, "sync", "vuurtoren", "devices"))).toBe(false);
  });

  it("with sign-in off nobody is reported logged out", async () => {
    await restart({ open: true });
    const res = await fetch(`${base}/api/sync/start-new`, {
      method: "POST",
      headers: { "x-vuurtoren": "1" },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { loggedOut: number | null }).loggedOut).toBeNull();
  });

  it("a cookie from another site cannot start new sync", async () => {
    const cookie = await session();
    await writeFile("vuurtoren/vault.json", "{live}");
    const res = await fetch(`${base}/api/sync/start-new`, {
      method: "POST",
      headers: { cookie, "x-vuurtoren": "1", origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{live}");
    expect(readdirSync(join(dir, "sync"))).toEqual(["vuurtoren"]);
  });

  it("a cookie without X-Vuurtoren or a JSON body cannot use a page action", async () => {
    const cookie = await session();
    await writeFile("vuurtoren/vault.json", "{live}");
    // What a plain form on another site could send: the cookie travels, the custom header does not.
    for (const [path, method] of [
      ["/api/sync/start-new", "POST"],
      ["/api/sync/put-back?name=vuurtoren-replaced-x", "POST"],
      ["/api/sync/archived?name=vuurtoren-replaced-x", "DELETE"],
    ] as const) {
      const res = await fetch(`${base}${path}`, { method, headers: { cookie } });
      expect(res.status, path).toBe(403);
    }
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{live}");
    expect(readdirSync(join(dir, "sync"))).toEqual(["vuurtoren"]);
  });

  it("put back refuses names that are not earlier sync data, and moves nothing", async () => {
    const cookie = await session();
    await writeFile("vuurtoren/vault.json", "{live}");
    // A folder next to the sync folder: `../x` would reach it if the name were not checked.
    mkdirSync(join(dir, "x"));
    writeFileSync(join(dir, "x", "vault.json"), "{outside}");
    for (const bad of ["../x", "vuurtoren", "", "vuurtoren-replaced-../x"]) {
      const r = await asSession(cookie, `/api/sync/put-back?name=${encodeURIComponent(bad)}`);
      expect(r.status, bad).toBe(404);
    }
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{live}");
    expect(readFileSync(join(dir, "x", "vault.json"), "utf8")).toBe("{outside}");
    expect(readdirSync(join(dir, "sync"))).toEqual(["vuurtoren"]);
  });

  it("with sign-in off a page action from another site is refused as sync from another site", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warned.mockRestore());
    await restart({ open: true });
    await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { "x-vuurtoren": "1" },
      body: "{live}",
    });
    const res = await fetch(`${base}/api/sync/start-new`, {
      method: "POST",
      headers: { "x-vuurtoren": "1", origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    const error = ((await res.json()) as { error: string }).error;
    expect(error).toBe("Sync from another site needs sign-in on this server.");
    // The setting that allows a site is for the owner, in the log.
    const log = warned.mock.calls.flat().join(" ");
    expect(log).toMatch(/VUURTOREN_ALLOWED_ORIGINS/);
    expect(log).toContain("https://evil.example");
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{live}");
    expect(readdirSync(join(dir, "sync"))).toEqual(["vuurtoren"]);
  });

  // Root reads every folder, so the folder can't be made unreadable for it.
  it.skipIf(process.getuid?.() === 0)(
    "an unreadable data folder makes Start new sync and Put back an error, and logs nobody out",
    async () => {
      const cookie = await session();
      await writeFile("vuurtoren/vault.json", "{live}");
      const moved = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
        moved: string;
      };
      await writeFile("vuurtoren/vault.json", "{new}");
      const a = syncToken();
      const folder = join(dir, "sync");
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        chmodSync(folder, 0o000);
        for (const action of ["/api/sync/start-new", `/api/sync/put-back?name=${moved.moved}`]) {
          const res = await asSession(cookie, action);
          expect(res.status, action).toBe(500);
          expect(((await res.json()) as { error: string }).error).toBe(
            "The server could not do this. Try again later.",
          );
        }
        chmodSync(folder, 0o755);
        expect(logged).toHaveBeenCalled();
      } finally {
        chmodSync(folder, 0o755);
        chmodSync(join(folder, moved.moved), 0o755);
        logged.mockRestore();
      }
      expect(auth.syncTokens.get(a.id)).toBeTruthy();
      expect(readdirSync(folder).sort()).toEqual([moved.moved, "vuurtoren"].sort());
    },
  );

  // Root reads every folder, so the folder can't be made unreadable for it.
  it.skipIf(process.getuid?.() === 0)(
    "a folder below the sync folder that can't be read is left out of the sizes and logged",
    async () => {
      const cookie = await session();
      await writeFile("vuurtoren/vault.json", "{live}");
      const { moved } = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
        moved: string;
      };
      const unreadable = join(dir, "sync", moved);
      const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      chmodSync(unreadable, 0o000);
      try {
        const res = await asSession(cookie, "/api/sync/archived", "GET");
        expect(res.status).toBe(200);
        expect(((await res.json()) as { archives: { name: string }[] }).archives).toHaveLength(1);
        expect(warned.mock.calls.flat().join(" ")).toContain(unreadable);
        // The quota is counted afresh, and a write beside the folder still works.
        const files = new SyncFiles(join(dir, "sync"));
        files.put(["vuurtoren", "vault.json"], new TextEncoder().encode("{new}"));
        expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{new}");
        // The sync folder itself that can't be read is an error.
        chmodSync(join(dir, "sync"), 0o000);
        expect(() =>
          new SyncFiles(join(dir, "sync")).put(["vuurtoren", "a"], new Uint8Array([1])),
        ).toThrow();
      } finally {
        chmodSync(join(dir, "sync"), 0o755);
        chmodSync(unreadable, 0o755);
        warned.mockRestore();
      }
    },
  );

  it("put back of an unknown name is 404", async () => {
    const cookie = await session();
    const res = await asSession(cookie, "/api/sync/put-back?name=vuurtoren-replaced-x");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      "This earlier sync data is gone. Reload this page.",
    );
  });

  it("after Put back the app can start sync again", async () => {
    const cookie = await session();
    const archive = (token: string) =>
      fetch(`${base}/api/sync/archive`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }).then((r) => r.status);
    await writeFile("vuurtoren/vault.json", "{old}");
    const { moved } = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
      moved: string;
    };
    const first = syncToken();
    await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${first.token}` },
      body: "{new}",
    });
    await asSession(cookie, `/api/sync/put-back?name=${moved}`);
    // No token holds the vault right now, so a device may start again.
    const again = syncToken();
    const other = syncToken();
    expect(await archive(again.token)).toBe(200);
    const made = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${again.token}` },
      body: "{again}",
    });
    expect(made.status).toBe(200);
    // Now one does, and another device may not.
    expect(await archive(other.token)).toBe(403);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{again}");
  });

  /** Half a vault.json PUT with `token`; `finish` sends the rest. */
  const half = (token: string, body: string) => {
    let finish = () => undefined as void;
    const status = new Promise<number>((resolve, reject) => {
      const req = request(
        file("vuurtoren/vault.json"),
        { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-length": "4" } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.write(body.slice(0, 2));
      finish = () => void req.end(body.slice(2));
    });
    return { status, finish: () => finish() };
  };

  /**
   * Counts the server's vault checks. The first check of a vault write asks `vaultHeld()` before
   * the body is read, so after `n` calls `n` writes are past it.
   */
  const countVaultChecks = () => {
    const tokens = auth.syncTokens;
    const held = tokens.vaultHeld.bind(tokens);
    let n = 0;
    tokens.vaultHeld = () => (n++, held());
    return () => n;
  };

  it("two devices that take the vault at once: one owns it", async () => {
    // A vault no token holds, as after Put back.
    await writeFile("vuurtoren/vault.json", "{old}");
    const a = syncToken();
    const b = syncToken();
    const checks = countVaultChecks();
    const one = half(a.token, "{aa}");
    const two = half(b.token, "{bb}");
    await until(() => checks() === 2);
    one.finish();
    two.finish();
    expect([await one.status, await two.status].sort()).toEqual([200, 403]);
    const held = [a.id, b.id].filter((id) => auth.syncTokens.get(id)?.vault);
    expect(held).toHaveLength(1);
    // The owner may change it again.
    const owner = held[0] === a.id ? a.token : b.token;
    const again = await fetch(file("vuurtoren/vault.json"), {
      method: "PUT",
      headers: { authorization: `Bearer ${owner}` },
      body: "{cc}",
    });
    expect(again.status).toBe(200);
  });

  it("one device that sends two vault writes at once has both written", async () => {
    await writeFile("vuurtoren/vault.json", "{old}");
    const a = syncToken();
    const checks = countVaultChecks();
    const one = half(a.token, "{aa}");
    const two = half(a.token, "{bb}");
    await until(() => checks() === 2);
    one.finish();
    expect(await one.status).toBe(200);
    two.finish();
    expect(await two.status).toBe(200);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{bb}");
  });

  /** Start new, list, put back and delete with `headers`; the page actions without a session. */
  const pageActions = async (headers: Record<string, string>) => {
    const call = (path: string, method = "POST") => fetch(`${base}${path}`, { method, headers });
    const list = async () =>
      ((await (await call("/api/sync/archived", "GET")).json()) as { archives: unknown[] })
        .archives;
    await fetch(file("vuurtoren/vault.json"), { method: "PUT", headers, body: "{a}" });
    const started = (await (await call("/api/sync/start-new")).json()) as {
      moved: string;
      loggedOut: number | null;
    };
    expect(await list()).toHaveLength(1);
    expect((await call(`/api/sync/put-back?name=${started.moved}`)).status).toBe(200);
    expect(readFileSync(join(dir, "sync", "vuurtoren", "vault.json"), "utf8")).toBe("{a}");
    const { moved } = (await (await call("/api/sync/start-new")).json()) as { moved: string };
    expect((await call(`/api/sync/archived?name=${moved}`, "DELETE")).status).toBe(200);
    expect(await list()).toHaveLength(0);
    return started.loggedOut;
  };

  it("the server's own token may use the page actions", async () => {
    await restart({ token: "server-token-for-scripts" });
    expect(await pageActions({ authorization: "Bearer server-token-for-scripts" })).toBe(0);
  });

  it("with sign-in off this site may use the page actions", async () => {
    await restart({ open: true });
    expect(await pageActions({ "x-vuurtoren": "1" })).toBeNull();
  });

  it("lists archives newest first, also past -9 within one second", () => {
    const files = new SyncFiles(join(dir, "sorted"));
    for (const name of [
      "vuurtoren-replaced-20261212T101500Z",
      "vuurtoren-replaced-20261212T101500Z-2",
      "vuurtoren-replaced-20261212T101500Z-10",
      "vuurtoren-replaced-20261211T090000Z",
    ]) {
      mkdirSync(join(dir, "sorted", name), { recursive: true });
    }
    expect(files.archives()).toEqual([
      "vuurtoren-replaced-20261212T101500Z-10",
      "vuurtoren-replaced-20261212T101500Z-2",
      "vuurtoren-replaced-20261212T101500Z",
      "vuurtoren-replaced-20261211T090000Z",
    ]);
  });

  it("a session cannot archive or restore", async () => {
    const cookie = await session();
    await writeFile("vuurtoren/vault.json", "{x}");
    const archive = await asSession(cookie, "/api/sync/archive");
    expect(archive.status).toBe(403);
    expect(((await archive.json()) as { error: string }).error).toMatch(/Start new sync/);
    expect(existsSync(join(dir, "sync", "vuurtoren", "vault.json"))).toBe(true);
    const { moved } = (await (await asSession(cookie, "/api/sync/start-new")).json()) as {
      moved: string;
    };
    expect((await asSession(cookie, `/api/sync/restore?name=${moved}`)).status).toBe(403);
    // A sync token with the vault right still may.
    const { token } = syncToken(true);
    const byToken = await fetch(`${base}/api/sync/restore?name=${moved}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(byToken.status).toBe(200);
    expect(
      (
        await fetch(`${base}/api/sync/archive`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(200);
  });

  it("makes no sync token on request: devices get theirs with a pairing code", async () => {
    const cookie = await session();
    const res = await fetch(`${base}/api/auth/sync-tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ label: "Tablet", vault: true }),
    });
    expect(res.status).toBe(404);
    expect(auth.syncTokens.list()).toEqual([]);
  });

  it("the app's archive and restore write a line in the log, as the page's actions do", async () => {
    const { token, id } = syncToken(true);
    await writeFile("vuurtoren/vault.json", "{x}");
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const call = (path: string) =>
        fetch(`${base}${path}`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
      const moved = (await (await call("/api/sync/archive")).json()) as { archive: string };
      expect(logged).toHaveBeenCalledWith(
        `[vuurtoren-api] sync token ${id} started sync again (moved aside: ${moved.archive})`,
      );
      expect((await call(`/api/sync/restore?name=${moved.archive}&replace=1`)).status).toBe(200);
      expect(logged).toHaveBeenCalledWith(
        `[vuurtoren-api] sync token ${id} put earlier sync data ${moved.archive} back (moved aside: nothing)`,
      );
    } finally {
      logged.mockRestore();
    }
  });

  it("the app's archive call keeps its token", async () => {
    const { token } = syncToken(true);
    await writeFile("vuurtoren/vault.json", "{x}");
    const res = await fetch(`${base}/api/sync/archive`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(await viaToken(token)).not.toBe(401);
  });
});
