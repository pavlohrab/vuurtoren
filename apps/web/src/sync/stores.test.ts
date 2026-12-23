/**
 * The places behind fake servers: the same behaviour from each, and two devices syncing
 * through each with the real engine.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type SyncStore,
  createRepository,
  isRefused,
  openVault,
  prepareImported,
  syncOnce,
} from "@app/db";
import { createNodeDriver, createNodeSyncDb } from "@app/db/node";
import { LIGHT_ARGON2 } from "@app/db/testing";
import { propfindNames, webdavStore } from "./webdavStore.js";
import { serverStore } from "./serverStore.js";
import { fakeDav, fakeServer } from "./fake-places.test-util.js";
import { LoggedOutError, TokenRefusedError } from "./errors.js";
import { describeError } from "../services/errors.js";

const places: [string, () => SyncStore][] = [
  [
    "Vuurtoren server",
    () => serverStore("https://vuurtoren.example/", "ksync_t", fakeServer(new Map(), "ksync_t")),
  ],
  [
    "WebDAV",
    () =>
      webdavStore(
        "https://dav.example/files/anna",
        "anna",
        "app-password",
        fakeDav(new Map(), new Set()),
      ),
  ],
];

describe.each(places)("%s", (_name, make) => {
  it("lists, reads, writes, replaces and removes files", async () => {
    const store = make();
    expect(await store.list("vuurtoren/devices")).toEqual([]);
    expect(await store.get("vuurtoren/vault.json")).toBeNull();
    await store.put("vuurtoren/devices/abc/1.kev", new Uint8Array([1, 2]));
    await store.put("vuurtoren/devices/abc/1.kev", new Uint8Array([3]));
    await store.put("vuurtoren/devices/def/2.kev", new Uint8Array([4]));
    expect(await store.list("vuurtoren/devices")).toEqual(["abc", "def"]);
    expect(await store.list("vuurtoren/devices/abc")).toEqual(["1.kev"]);
    expect(await store.get("vuurtoren/devices/abc/1.kev")).toEqual(new Uint8Array([3]));
    await store.remove("vuurtoren/devices/abc/1.kev");
    await store.remove("vuurtoren/devices/abc/1.kev");
    expect(await store.get("vuurtoren/devices/abc/1.kev")).toBeNull();
  });

  it("moves its Vuurtoren data aside, never deleting it", async () => {
    const store = make();
    expect(await store.archive!()).toBeNull();
    await store.put("vuurtoren/vault.json", new Uint8Array([1]));
    await store.put("vuurtoren/devices/abc/1.kev", new Uint8Array([2]));
    const name = await store.archive!();
    expect(name).toMatch(/^vuurtoren-replaced-/);
    expect(await store.get("vuurtoren/vault.json")).toBeNull();
    expect(await store.get(`${name}/vault.json`)).toEqual(new Uint8Array([1]));
    expect(await store.get(`${name}/devices/abc/1.kev`)).toEqual(new Uint8Array([2]));
    // The place is free for new sync data.
    await store.put("vuurtoren/vault.json", new Uint8Array([3]));
    expect(await store.get("vuurtoren/vault.json")).toEqual(new Uint8Array([3]));
  });

  it("carries two devices' changes with the sync engine", async () => {
    const store = make();
    const a = await createRepository(await createNodeDriver(), { deviceId: "aaaaaaaaaaaa" });
    const b = await createRepository(await createNodeDriver(), { deviceId: "bbbbbbbbbbbb" });
    const key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
    await a.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    expect(await syncOnce(b, store, key, { deviceName: "Phone" })).toMatchObject({ received: 1 });
    expect((await b.word("nl", "fiets"))?.state).toBe("known");
  });

  it("carries what a restored backup had not sent", async () => {
    const store = make();
    const key = (await openVault(store, "lange zinnen lezen", true, LIGHT_ARGON2)).key;
    const file = join(mkdtempSync(join(tmpdir(), "vuurtoren-stores-")), "vuurtoren.sqlite");
    const a = await createRepository(await createNodeDriver(file), { deviceId: "aaaaaaaaaaaa" });
    const b = await createRepository(await createNodeDriver(), { deviceId: "bbbbbbbbbbbb" });
    await a.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    await syncOnce(b, store, key, { deviceName: "Phone" });
    await a.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await a.close();
    const backup = createNodeSyncDb(file);
    prepareImported(backup, "rrrrrrrrrrrr");
    backup.close();
    const r = await createRepository(await createNodeDriver(file));
    expect(await syncOnce(r, store, key, { deviceName: "Laptop" })).toMatchObject({ sent: 1 });
    expect(await syncOnce(b, store, key, { deviceName: "Phone" })).toMatchObject({
      received: 1,
      problems: [],
    });
    expect((await b.word("nl", "huis"))?.state).toBe("known");
  });
});

describe("a Vuurtoren server", () => {
  it("never asks the browser cache", async () => {
    const caches: (RequestCache | undefined)[] = [];
    const fake = fakeServer(new Map(), "ksync_t");
    const store = serverStore("https://vuurtoren.example", "ksync_t", (async (input, init) => {
      caches.push(init?.cache);
      return fake(input, init);
    }) as typeof fetch);
    await store.put("vuurtoren/blobs/a.kbl", new Uint8Array([9]));
    expect(await store.get("vuurtoren/blobs/a.kbl")).toEqual(new Uint8Array([9]));
    expect(await store.list("vuurtoren/blobs")).toEqual(["a.kbl"]);
    expect(caches).toEqual(["no-store", "no-store", "no-store"]);
  });

  it("the user's computer that moved to another place says where to go", async () => {
    const said = "This computer syncs through another place now. On your phone, scan its new code.";
    const store = serverStore(
      "https://192.168.1.20:47120",
      "ksync_t",
      (async () =>
        new Response(JSON.stringify({ ok: false, error: said }), { status: 410 })) as typeof fetch,
    );
    await expect(store.list("vuurtoren")).rejects.toThrow(said);
  });

  it("our server's own sentence shows as it is, a foreign one with the place in front", async () => {
    const said = async (body: object, kind: "server" | "computer" | "webdav" = "server") => {
      const fetch = (async () => Response.json(body, { status: 507 })) as typeof globalThis.fetch;
      const store =
        kind === "webdav"
          ? webdavStore("https://dav.example/x", "a", "b", fetch)
          : serverStore("https://vuurtoren.example", "t", fetch, kind);
      return ((await store.get("a").catch((e: unknown) => e)) as Error).message;
    };
    const full = "The sync space on this server is full (2048 MB).";
    expect(await said({ ok: false, error: full })).toBe(full);
    expect(await said({ ok: false, error: full }, "computer")).toBe(full);
    // A proxy in front of the server, and any WebDAV server, write their own sentences.
    expect(await said({ error: "Storage limit reached." })).toBe(
      "Your server returned an error: Storage limit reached.",
    );
    expect(await said({ message: "Storage limit reached." })).toBe(
      "Your server returned an error: Storage limit reached.",
    );
    expect(await said({ ok: false, error: "Storage limit reached." }, "webdav")).toBe(
      "The WebDAV address returned an error: Storage limit reached.",
    );
  });

  it("the server's own 403 on moving the sync data aside shows as it is", async () => {
    const said = "This sync token may not replace the sync data. Use the device that started it.";
    for (const kind of ["server", "computer"] as const) {
      const store = serverStore(
        "https://vuurtoren.example",
        "ksync_t",
        (async () => Response.json({ ok: false, error: said }, { status: 403 })) as typeof fetch,
        kind,
      );
      await expect(store.archive!()).rejects.toThrow(said);
    }
  });

  it("a raw server error stays hidden", async () => {
    const crashed = serverStore(
      "https://vuurtoren.example",
      "ksync_t",
      (async () =>
        new Response(
          JSON.stringify({ ok: false, error: "ENOENT: no such file or directory, open '/data/x'" }),
          { status: 500 },
        )) as typeof fetch,
    );
    const raw = await crashed.list("vuurtoren").catch((e: unknown) => e);
    expect(describeError(raw).message).toBe(
      "Your server returned an error (500). Try again later.",
    );
  });
});

describe("messages name the place you chose", () => {
  const offline = (async () => {
    throw new TypeError("network");
  }) as typeof fetch;
  const answers = (status: number, body = "") =>
    (async () => new Response(body, { status })) as typeof fetch;

  it("your server", async () => {
    const store = serverStore("https://vuurtoren.example", "t", offline);
    await expect(store.list("")).rejects.toThrow("Cannot reach your server.");
    // No answer at all is the only failure that is "can't reach".
    expect(await store.list("").catch((e) => e)).toMatchObject({ unreachable: true });
    expect(
      await serverStore("https://vuurtoren.example", "t", answers(507))
        .list("")
        .catch((e) => e),
    ).toMatchObject({ unreachable: false });
    const failing = serverStore("https://vuurtoren.example", "t", answers(500));
    await expect(failing.list("")).rejects.toThrow(
      "Your server returned an error (500). Try again later.",
    );
  });

  it("your computer", async () => {
    const store = serverStore("https://192.168.1.20:47120", "t", offline, "computer");
    await expect(store.list("")).rejects.toThrow("Cannot reach your computer.");
    const moved = serverStore("https://192.168.1.20:47120", "t", answers(410), "computer");
    await expect(moved.list("")).rejects.toThrow(
      "Your computer syncs through another sync option now.",
    );
  });

  it("a proxy's 502-504 means the place did not answer, as on the server's page", async () => {
    for (const status of [502, 503, 504]) {
      const proxied = serverStore(
        "https://vuurtoren.example",
        "t",
        answers(status, "<html>Bad Gateway</html>"),
      );
      const e = await proxied.list("").catch((x: unknown) => x);
      expect((e as Error).message).toBe("Cannot reach your server.");
      expect(e).toMatchObject({ unreachable: true });
      const dav = webdavStore("https://dav.example/x", "a", "b", answers(status));
      expect(await dav.get("a").catch((x: unknown) => x)).toMatchObject({
        message: "Cannot reach the WebDAV address.",
        unreachable: true,
      });
    }
    // Our own sentence in a 503 is an answer, and shows as it is.
    const said = (async () =>
      Response.json(
        { ok: false, error: "The server is starting." },
        { status: 503 },
      )) as typeof fetch;
    const ours = await serverStore("https://vuurtoren.example", "t", said)
      .list("")
      .catch((x: unknown) => x);
    expect(ours).toMatchObject({ message: "The server is starting.", unreachable: false });
  });

  it("the WebDAV address", async () => {
    const failing = webdavStore("https://dav.example/x", "a", "b", answers(500));
    await expect(failing.get("a")).rejects.toThrow(
      "The WebDAV address returned an error (500). Try again later.",
    );
  });
});

describe("credentials refused", () => {
  it("says so in plain words", async () => {
    // A token a person typed is named; a paired one is this device.
    const wrong = serverStore(
      "https://vuurtoren.example",
      "nope",
      fakeServer(new Map(), "ksync_t"),
      "server",
      true,
    );
    await expect(wrong.list("")).rejects.toThrow("Your server did not accept the sync token.");
    await expect(wrong.list("")).rejects.toBeInstanceOf(TokenRefusedError);
    const paired = serverStore(
      "https://vuurtoren.example",
      "nope",
      fakeServer(new Map(), "ksync_t"),
    );
    await expect(paired.list("")).rejects.toThrow("Your server did not accept this device.");
    // Every 401 is the same refusal: with no token, and from your computer.
    const page = serverStore("https://vuurtoren.example", "", fakeServer(new Map(), "ksync_t"));
    await expect(page.list("")).rejects.toBeInstanceOf(TokenRefusedError);
    const computer = serverStore(
      "https://192.168.1.20:47120",
      "nope",
      fakeServer(new Map(), "ksync_t"),
      "computer",
    );
    await expect(computer.list("")).rejects.toBeInstanceOf(TokenRefusedError);
    await expect(computer.list("")).rejects.toThrow(
      "Your computer did not accept this device. Press Scan the code again and scan the QR code on your computer.",
    );
    // Each 401 stops a sync that is under way, also in the middle of downloading files.
    for (const store of [wrong, page])
      expect(isRefused(await store.list("").catch((e) => e))).toBe(true);
    // The store does not say "logged out": liveSync decides that from whether the place synced.
    await expect(wrong.list("")).rejects.not.toBeInstanceOf(LoggedOutError);
    const offline = webdavStore("https://dav.example/x", "a", "b", (async () => {
      throw new TypeError("network");
    }) as typeof fetch);
    await expect(offline.get("a")).rejects.toThrow("Cannot reach the WebDAV address.");
    expect(await offline.get("a").catch((e) => e)).toMatchObject({ unreachable: true });
    expect(isRefused(await offline.get("a").catch((e) => e))).toBe(false);
  });

  it("a WebDAV 403 is no refused sign-in: it says what to check, and the next try waits long", async () => {
    const forbidden = webdavStore(
      "https://dav.example/x",
      "a",
      "b",
      (async () => new Response("", { status: 403 })) as typeof fetch,
    );
    const said = await forbidden.get("a").catch((e: unknown) => e);
    expect((said as Error).message).toBe(
      "The WebDAV address did not let your account read or change the sync files. Check that account's access to the folder.",
    );
    // Not refused: one analysis or image it may not read is skipped, and sync goes on.
    expect(isRefused(said)).toBe(false);
    expect(said).toMatchObject({ retryAfterMs: 15 * 60_000 });
    // A 401 is the refused sign-in.
    const wrong = webdavStore(
      "https://dav.example/x",
      "a",
      "b",
      (async () => new Response("", { status: 401 })) as typeof fetch,
    );
    expect(isRefused(await wrong.get("a").catch((e: unknown) => e))).toBe(true);
  });

  it("WebDAV's 429 waits as long as its Retry-After asks", async () => {
    const busy = webdavStore(
      "https://dav.example/x",
      "a",
      "b",
      (async () =>
        new Response("", { status: 429, headers: { "retry-after": "120" } })) as typeof fetch,
    );
    expect(await busy.get("a").catch((e: unknown) => e)).toMatchObject({ retryAfterMs: 120_000 });
  });

  it("reads Nextcloud's PROPFIND answer", () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/remote.php/dav/files/anna/Vuurtoren/</d:href></d:response><d:response><d:href>/remote.php/dav/files/anna/Vuurtoren/vuurtoren/</d:href></d:response><d:response><d:href>/remote.php/dav/files/anna/Vuurtoren/vault%20file.json</d:href></d:response></d:multistatus>`;
    expect(
      propfindNames(xml, "https://cloud.example/remote.php/dav/files/anna/Vuurtoren/"),
    ).toEqual(["vault file.json", "vuurtoren"]);
  });
});
