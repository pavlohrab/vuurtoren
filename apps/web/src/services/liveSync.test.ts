/** Sync as a device sees it: set up, a second device joins, sync by itself, leave, stop. */
import { markRestored } from "./restored.js";
import { describe, expect, it, vi } from "vitest";
import type { KeyValueStorage } from "@app/ai";
import { contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { LIGHT_ARGON2 } from "@app/db/testing";
import { fakeDav, fakeServer } from "../sync/fake-places.test-util.js";
import { LoggedOutError, TokenRefusedError } from "../sync/errors.js";
import { createLiveSync } from "./liveSync.js";
import { syncFailed } from "./degraded.js";
import { SCAN_AGAIN } from "./errors.js";
import type { SyncPlace } from "./syncTypes.js";

function memStorage(): KeyValueStorage & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

/** The key store in memory (the real one uses the OS keychain or IndexedDB). */
function memKeys() {
  let raw: Uint8Array | null = null;
  return {
    get raw() {
      return raw;
    },
    save: async (r: Uint8Array) => void (raw = r.slice()),
    load: async () => raw,
    forget: async () => void (raw = null),
  };
}

const PASS = "lange zinnen lezen";
async function device(
  id: string,
  fetch: typeof globalThis.fetch,
  clock: { t: number },
  over: Partial<Parameters<typeof createLiveSync>[0]> = {},
) {
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: id });
  const storage = memStorage();
  const changed = vi.fn();
  const keys = memKeys();
  const deps = { repo, storage, fetch, changed, now: () => clock.t, cost: LIGHT_ARGON2, keys };
  const sync = createLiveSync({ ...deps, ...over });
  /** The app opened again: the same data, storage and key store, nothing in memory. */
  const reopen = () => createLiveSync({ ...deps, ...over });
  return { repo, driver, storage, changed, sync, keys, reopen };
}

/** This device's segment files in the place. */
const segments = (files: Map<string, Uint8Array>, id: string) =>
  [...files.keys()].filter((k) => new RegExp(`devices/${id}/[0-9A-Z]+\\.kev$`).test(k)).length;

describe("sync on a device", () => {
  it("starts new data, a second device joins with the passphrase, changes travel both ways", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const fetch = fakeServer(new Map(), "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);

    expect(await laptop.sync.services.syncStatus()).toMatchObject({ desktop: false, place: null });
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const first = await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(first).toMatchObject({
      created: true,
      place: { kind: "server", label: "Vuurtoren server · vuurtoren.example" },
      last: { sent: 1, received: 0 },
      error: null,
    });
    // Only the key is kept, never the passphrase.
    expect([...laptop.storage.m.values()].join()).not.toContain(PASS);

    await expect(
      phone.sync.services.setUpSync(place, "join", "verkeerd wachtwoord", "Phone"),
    ).rejects.toThrow(/passphrase/);
    const joined = await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    expect(joined).toMatchObject({ created: false, last: { received: 1 } });
    expect(joined.devices.map((d) => d.name)).toEqual(["Phone", "Laptop"]);
    expect(phone.changed).toHaveBeenCalled();
    expect((await phone.repo.word("nl", "fiets"))?.state).toBe("known");

    // Sync by itself: the timer pulls every 15 s; changed when changes came in.
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await phone.sync.services.syncNow();
    clock.t += 16_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({
      ran: true,
      changed: true,
      error: null,
    });
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false });
    expect((await laptop.repo.word("nl", "huis"))?.state).toBe("known");
    // Coming back into view pulls too, unless a sync just ran.
    expect(await laptop.sync.auto("focus")).toMatchObject({ ran: false });
    clock.t += 6_000;
    expect(await laptop.sync.auto("focus")).toMatchObject({ ran: true, changed: false });
  });

  it("says when a newer Vuurtoren's changes arrived, with sync on and off", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const fetch = fakeServer(new Map(), "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    expect(await laptop.sync.services.newerSynced()).toBe(false);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");

    // A kind of change this version does not know, as a newer laptop writes it into its log.
    await laptop.driver.exec(
      "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        "01JZZZZZZZZZZZZZZZZZZZZZZZ",
        "aaaaaaaaaaaa",
        `${String(clock.t).padStart(15, "0")}-00000-aaaaaaaaaaaa`,
        "FromTheFuture",
        JSON.stringify({ type: "FromTheFuture", lang: "nl" }),
        clock.t,
        1,
      ],
    );
    await laptop.sync.services.syncNow();
    clock.t += 16_000;
    // Sync by itself reports changes, so the screens ask again.
    expect(await phone.sync.auto("timer")).toMatchObject({ ran: true, changed: true });
    expect(await phone.sync.services.newerSynced()).toBe(true);
    await phone.sync.services.stopSync();
    expect(await phone.sync.services.newerSynced()).toBe(true);
  });

  it("answers the sync status while the database is busy", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const phone = await device("bbbbbbbbbbbb", fakeServer(new Map(), "ksync_t"), clock);
    let release = () => {};
    const busy = phone.repo.exclusive(() => new Promise<void>((done) => (release = done)));
    const late = new Promise((done) => setTimeout(() => done("late"), 500));
    expect(await Promise.race([phone.sync.services.syncStatus(), late])).toMatchObject({
      place: null,
    });
    release();
    await busy;
  });

  it("a text that becomes readable refreshes the screens, also with no new events", async () => {
    // From feedback: an AI story made on the phone synced, but the phone's screen never updated
    // when the computer's analysis arrived later (no new events, only the bundle).
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const fetch = fakeServer(new Map(), "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    const content = "De kat slaapt.";
    await phone.repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Een verhaal",
      lang: "nl",
      source: { kind: "paste" },
      content,
    });
    await phone.sync.services.setUpSync(place, "start", PASS, "Phone");
    await laptop.sync.services.setUpSync(place, "join", PASS, "Laptop");
    // The computer prepares the text; only its analysis travels (a bundle, not an event).
    await laptop.repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(content),
      tokens: [{ i: 0, text: "De", lemma: "de", is_word: true } as never],
      analyzerVersion: "test",
    });
    // An analysis without grammar is sent after a short wait: past it.
    clock.t = Date.now() + 86_400_000;
    await laptop.sync.services.syncNow();
    phone.changed.mockClear();
    clock.t += 16_000;
    expect(await phone.sync.auto("timer")).toMatchObject({ ran: true, changed: true });
    expect(phone.changed).toHaveBeenCalled();
    expect((await phone.repo.listTexts())[0]?.analyzed).toBe(true);
  });

  it("the AI English made on the computer after its offline English reaches the phone", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const fetch = fakeServer(new Map(), "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock, { newerBundle: async () => true });
    const content = "De kat slaapt.";
    const hash = contentHash(content);
    await laptop.repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Een verhaal",
      lang: "nl",
      source: { kind: "paste" },
      content,
    });
    await laptop.repo.saveTextAnalysis({
      textId: "t1",
      contentHash: hash,
      tokens: [{ i: 0, text: "De", lemma: "de", is_word: true, sent: 0 } as never],
      analyzerVersion: "test",
    });
    await laptop.repo.saveTextGrammar({ textId: "t1", contentHash: hash, version: 1, hits: [] });
    const extras = (english: string, englishBy: "offline" | "offline+ai", madeAt: number) =>
      laptop.repo.saveTextExtras({
        textId: "t1",
        contentHash: hash,
        analyzerVersion: "test",
        madeAt,
        englishBy,
        sentences: [{ sent: 0, english, pairs: [], align: [] }],
      });
    await extras("The cat is sleeping.", "offline", clock.t);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    expect((await phone.repo.textExtras("t1"))?.englishBy).toBe("offline");

    await extras("The cat sleeps.", "offline+ai", clock.t + 1000);
    await laptop.sync.services.syncNow();
    clock.t += 16 * 60_000;
    phone.changed.mockClear();
    expect(await phone.sync.auto("timer")).toMatchObject({ ran: true, changed: true });
    const got = await phone.repo.textExtras("t1");
    expect(got?.englishBy).toBe("offline+ai");
    expect(got?.sentences[0]?.english).toBe("The cat sleeps.");
  });

  it("keeps the key in the key store, and forgets it on stop", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const fetch = fakeServer(new Map(), "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(laptop.keys.raw?.length).toBe(64);
    // The key is not in local storage.
    const saved = JSON.parse(laptop.storage.m.get("vuurtoren.sync")!) as Record<string, unknown>;
    expect(saved["key"]).toBeUndefined();

    await laptop.sync.services.stopSync();
    expect(laptop.keys.raw).toBeNull();
  });

  it("remembers that the sync began here, also when its first run fails", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const server = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      // The vault is written, everything after it fails.
      if (init?.method === "PUT" && !String(input).includes("vault"))
        throw new TypeError("offline");
      return server(input, init);
    }) as typeof globalThis.fetch;
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const first = await phone.sync.services.setUpSync(place, "start", PASS, "Phone");
    expect(first).toMatchObject({ began: true, last: null });
    // 0.4.7 to 0.4.9 did not write that down, only that the first sync still has to send all.
    const saved = JSON.parse(phone.storage.m.get("vuurtoren.sync")!) as Record<string, unknown>;
    expect(saved).toMatchObject({ fill: true, began: true });
    delete saved.began;
    phone.storage.m.set("vuurtoren.sync", JSON.stringify(saved));
    expect(await phone.reopen().services.syncStatus()).toMatchObject({ began: true, last: null });
    const laptop = await device("aaaaaaaaaaaa", server as typeof globalThis.fetch, clock);
    const joined = await laptop.sync.services.setUpSync(place, "join", PASS, "Laptop");
    expect(joined.began).toBeUndefined();
  });

  it("keeps why a sync failed, and stops without touching the data", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    let up = true;
    const server = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!up) throw new TypeError("offline");
      return server(input, init);
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    up = false;
    clock.t += 16_000;
    const failed = await laptop.sync.auto("timer");
    expect(failed.ran).toBe(true);
    expect(String(failed.error)).toMatch(/Cannot reach your server/);
    expect(failed.place).toBe("server");
    expect((await laptop.sync.services.syncStatus()).error).toMatch(/Cannot reach your server/);
    expect((await laptop.sync.services.syncStatus()).unreachable).toBe(true);
    // After a failure nothing runs by itself for a while.
    clock.t += 6_000;
    expect(await laptop.sync.auto("focus")).toMatchObject({ ran: false });
    up = true;
    expect((await laptop.sync.services.syncNow()).error).toBeNull();
    await laptop.sync.services.stopSync();
    expect((await laptop.sync.services.syncStatus()).place).toBeNull();
    expect(await laptop.sync.auto("start")).toMatchObject({ ran: false });
  });

  it("a place that answered with an error is not one that cannot be reached", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    let broken = false;
    const server = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      broken ? new Response("", { status: 500 }) : server(input, init)) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    broken = true;
    clock.t += 16_000;
    await laptop.sync.auto("timer");
    const status = await laptop.sync.services.syncStatus();
    expect(status.error).not.toBeNull();
    expect(status.unreachable).toBeUndefined();
  });

  it("a folder and WebDAV need the desktop app", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const { sync } = await device("aaaaaaaaaaaa", globalThis.fetch, clock);
    await expect(
      sync.services.setUpSync({ kind: "folder", path: "/x" }, "start", PASS, "Laptop"),
    ).rejects.toThrow(/desktop app/);
    await expect(
      sync.services.setUpSync(
        { kind: "webdav", url: "https://dav.example", user: "a", password: "b" },
        "start",
        PASS,
        "Laptop",
      ),
    ).rejects.toThrow(/desktop app/);
    expect(await sync.services.pickSyncFolder()).toBeNull();
  });
});

describe("starting sync again", () => {
  it("keeps the old data as a backup, and a clean device gets the whole library", async () => {
    const clock = { t: Date.UTC(2026, 11, 1, 9) };
    const files = new Map<string, Uint8Array>();
    const fetch = fakeServer(files, "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });

    const NEW = "nieuwe zinnen lezen";
    const again = await phone.sync.services.replaceSyncData!(place, NEW, "Phone");
    expect(again).toMatchObject({ created: true, backup: "vuurtoren-replaced-1", error: null });
    expect(again.recoveryKey).toBeTruthy();
    // The old data is still there, aside.
    expect(files.has("vuurtoren-replaced-1/vault.json")).toBe(true);

    const tablet = await device("cccccccccccc", fetch, clock);
    const joined = await tablet.sync.services.setUpSync(place, "join", NEW, "Tablet");
    expect(joined.devices.map((d) => d.name).sort()).toEqual(["Laptop", "Phone", "Tablet"]);
    expect((await tablet.repo.word("nl", "fiets"))?.state).toBe("known");
    expect((await tablet.repo.word("nl", "huis"))?.state).toBe("known");
    // The old passphrase no longer opens it.
    const late = await device("dddddddddddd", fetch, clock);
    await expect(late.sync.services.setUpSync(place, "join", PASS, "Late")).rejects.toThrow(
      /passphrase/,
    );
  });

  it("a failed try that put the old data back no longer says the sync began here", async () => {
    // The server lets a device fill other folders only in data it made, and forgets that when the
    // data moves, also when it comes back.
    const clock = { t: Date.UTC(2026, 11, 24, 9) };
    const server = fakeServer(new Map(), "ksync_t");
    const line = { cut: false };
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (line.cut && init?.method === "PUT" && url.includes("devices"))
        throw new TypeError("offline");
      return server(input, init);
    }) as typeof globalThis.fetch;
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const first = await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(first.began).toBe(true);
    const { began, ...rest } = JSON.parse(laptop.storage.m.get("vuurtoren.sync")!) as Record<
      string,
      unknown
    >;
    expect(began).toBe(true);

    line.cut = true;
    await expect(
      laptop.sync.services.replaceSyncData!(place, "nieuwe zinnen lezen", "Laptop"),
    ).rejects.toThrow(/Your earlier sync data is back as it was/);
    // Nothing else of what is saved changes, and sync goes on.
    expect(JSON.parse(laptop.storage.m.get("vuurtoren.sync")!)).toEqual(rest);
    line.cut = false;
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    const after = await laptop.sync.services.syncNow();
    expect(after.error).toBeNull();
    expect(after.began).toBeUndefined();
    expect((await laptop.reopen().services.syncStatus()).began).toBeUndefined();
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    expect((await phone.repo.word("nl", "fiets"))?.state).toBe("known");
    expect((await phone.repo.word("nl", "huis"))?.state).toBe("known");

    // A new sync that works began here again.
    const again = await laptop.sync.services.replaceSyncData!(place, "nieuwe zinnen", "Laptop");
    expect(again).toMatchObject({ error: null, began: true });
  });
});

const SERVER_URL = "https://vuurtoren.example";

/** The server page's Start new sync: the live data moves aside. */
function startNewSync(files: Map<string, Uint8Array>, prefix = "") {
  for (const k of [...files.keys()].filter((k) => k.startsWith(`${prefix}vuurtoren/`))) {
    files.set(
      `${prefix}vuurtoren-replaced-x/${k.slice(`${prefix}vuurtoren/`.length)}`,
      files.get(k)!,
    );
    files.delete(k);
  }
}

describe("starting after Start new sync", () => {
  it("a device that joins later gets what came from a device that did not join again", async () => {
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const files = new Map<string, Uint8Array>();
    const fetch = fakeServer(files, "ksync_t");
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const a = await device("aaaaaaaaaaaa", fetch, clock);
    const c = await device("cccccccccccc", fetch, clock);
    await a.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await a.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await c.sync.services.setUpSync(place, "join", PASS, "Tablet");
    await c.repo.append({
      type: "TextImported",
      textId: "tc",
      title: "Van C",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een tekst van C.",
    });
    await c.repo.append({ type: "WordStateSet", lang: "nl", key: "gracht", state: "known" });
    await c.sync.services.syncNow();
    await a.sync.services.syncNow();
    expect((await a.repo.listTexts()).map((t) => t.title)).toEqual(["Van C"]);

    // C is lost. Start new sync; A connects again and starts.
    startNewSync(files);
    await a.sync.services.stopSync();
    await a.sync.services.setUpSync(place, "start", "nieuwe zinnen lezen", "Laptop");

    const d = await device("dddddddddddd", fetch, clock);
    await d.sync.services.setUpSync(place, "join", "nieuwe zinnen lezen", "New phone");
    expect((await d.repo.listTexts()).map((t) => t.title)).toEqual(["Van C"]);
    expect((await d.repo.word("nl", "gracht"))?.state).toBe("known");
    expect((await d.repo.word("nl", "fiets"))?.state).toBe("known");
    // Only the devices that sync here are listed; C shows up when it joins.
    expect((await d.sync.services.syncStatus()).devices.map((x) => x.name)).toEqual([
      "New phone",
      "Laptop",
    ]);
  });

  /** A and C synced in `place`; C knows a word A got. A then stops syncing. */
  async function cLeft(
    place: SyncPlace,
    fetch: typeof globalThis.fetch,
    over: Partial<Parameters<typeof createLiveSync>[0]> = {},
  ) {
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const a = await device("aaaaaaaaaaaa", fetch, clock, over);
    const c = await device("cccccccccccc", fetch, clock, over);
    await a.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await c.sync.services.setUpSync(place, "join", PASS, "Tablet");
    await c.repo.append({ type: "WordStateSet", lang: "nl", key: "gracht", state: "known" });
    await c.sync.services.syncNow();
    await a.sync.services.syncNow();
    await a.sync.services.stopSync();
    return { a, c, clock };
  }
  const SERVER_PLACE: SyncPlace = { kind: "server", url: SERVER_URL, token: "ksync_t" };

  it("a server that lets this device write only its own folder: Start still works", async () => {
    // An older server, or your computer: another device's folder answers 403.
    const files = new Map<string, Uint8Array>();
    const inner = fakeServer(files, "ksync_t");
    let strict = false;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).searchParams.get("path") ?? "";
      if (strict && init?.method === "PUT" && /^vuurtoren\/devices\/(?!aaaa)/.test(path))
        return Response.json(
          { ok: false, error: "Two devices use the same connection to your server." },
          { status: 403 },
        );
      return inner(input, init);
    }) as typeof globalThis.fetch;
    const { a, clock } = await cLeft(SERVER_PLACE, fetch);
    startNewSync(files);
    strict = true;
    const started = await a.sync.services.setUpSync(SERVER_PLACE, "start", PASS, "Laptop");
    expect(started).toMatchObject({ error: null, last: { sent: 0 } });
    strict = false;
    const d = await device("dddddddddddd", fetch, clock);
    await d.sync.services.setUpSync(SERVER_PLACE, "join", PASS, "New phone");
    expect(await d.repo.word("nl", "gracht")).toBeNull();
    expect((await a.sync.services.syncNow()).error).toBeNull();
  });

  it("a Start that stops halfway fills the rest on the next sync", async () => {
    const files = new Map<string, Uint8Array>();
    const inner = fakeServer(files, "ksync_t");
    let down = false;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).searchParams.get("path") ?? "";
      if (down && init?.method === "PUT" && path.startsWith("vuurtoren/devices/cccc"))
        return new Response("{}", { status: 500 });
      return inner(input, init);
    }) as typeof globalThis.fetch;
    const { a, clock } = await cLeft(SERVER_PLACE, fetch);
    startNewSync(files);
    down = true;
    const started = await a.sync.services.setUpSync(SERVER_PLACE, "start", PASS, "Laptop");
    expect(started.error).toBe("Your server returned an error (500). Try again later.");
    down = false;
    expect((await a.sync.services.syncNow()).error).toBeNull();
    const d = await device("dddddddddddd", fetch, clock);
    await d.sync.services.setUpSync(SERVER_PLACE, "join", PASS, "New phone");
    expect((await d.repo.word("nl", "gracht"))?.state).toBe("known");
  });

  it("in a folder and on WebDAV, Start brings what came from the other devices too", async () => {
    const folderFiles = new Map<string, Uint8Array>();
    const desktop = fakeDesktop(folderFiles);
    const never = (async () => new Response("{}", { status: 500 })) as typeof globalThis.fetch;
    const folder: SyncPlace = { kind: "folder", path: "/sync" };
    const inFolder = await cLeft(folder, never, { desktop });
    startNewSync(folderFiles, "/sync/");
    await inFolder.a.sync.services.setUpSync(folder, "start", PASS, "Laptop");
    const d = await device("dddddddddddd", never, inFolder.clock, { desktop });
    await d.sync.services.setUpSync(folder, "join", PASS, "New phone");
    expect((await d.repo.word("nl", "gracht"))?.state).toBe("known");

    const davFiles = new Map<string, Uint8Array>();
    const dirs = new Set<string>();
    const viaApp = davBridge(fakeDav(davFiles, dirs));
    const webdav: SyncPlace = {
      kind: "webdav",
      url: "https://dav.example/files/anna",
      user: "anna",
      password: "pw",
    };
    const onDav = await cLeft(webdav, never, { desktop: viaApp, tokens: memTokens() });
    for (const k of [...davFiles.keys()].filter((k) => k.startsWith("vuurtoren/")))
      davFiles.delete(k);
    for (const x of [...dirs].filter((x) => x.startsWith("vuurtoren"))) dirs.delete(x);
    await onDav.a.sync.services.setUpSync(webdav, "start", PASS, "Laptop");
    const e = await device("eeeeeeeeeeee", never, onDav.clock, {
      desktop: viaApp,
      tokens: memTokens(),
    });
    await e.sync.services.setUpSync(webdav, "join", PASS, "New phone");
    expect((await e.repo.word("nl", "gracht"))?.state).toBe("known");
  });
});

/** The desktop app's fetch, passing requests to `inner` (WebDAV goes through the app). */
function davBridge(inner: typeof globalThis.fetch) {
  return {
    ...fakeDesktop(new Map()),
    fetch: async (req: {
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: Uint8Array;
    }) => {
      const r = await inner(req.url, {
        method: req.method,
        headers: req.headers,
        body: (req.body ?? null) as BodyInit | null,
      });
      return {
        status: r.status,
        headers: Object.fromEntries(r.headers),
        body: new Uint8Array(await r.arrayBuffer()),
      };
    },
  } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
}

describe("starting sync again writes this device's folder first", () => {
  it("also when this device holds no events of its own", async () => {
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const files = new Map<string, Uint8Array>();
    const inner = fakeServer(files, "ksync_t");
    const puts: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).searchParams.get("path") ?? "";
      if (init?.method === "PUT" && path.startsWith("vuurtoren/devices/")) puts.push(path);
      return inner(input, init);
    }) as typeof globalThis.fetch;
    const place: SyncPlace = { kind: "server", url: SERVER_URL, token: "ksync_t" };
    const c = await device("cccccccccccc", fetch, clock);
    const b = await device("bbbbbbbbbbbb", fetch, clock);
    await c.repo.append({ type: "WordStateSet", lang: "nl", key: "gracht", state: "known" });
    await c.sync.services.setUpSync(place, "start", PASS, "Tablet");
    // B holds only C's events.
    await b.sync.services.setUpSync(place, "join", PASS, "Phone");
    puts.length = 0;
    await b.sync.services.replaceSyncData!(place, "nieuwe zinnen lezen", "Phone");
    // On a server, the first folder a new token writes becomes its own.
    expect(puts[0]).toBe("vuurtoren/devices/bbbbbbbbbbbb/device.kev");
  });
});

/** A folder on this computer in memory; devices share it by root and path, as a shared folder. */
function fakeDesktop(files: Map<string, Uint8Array>, withMove = true) {
  const move = async (root: string, from: string, to: string) => {
    const keys = [...files.keys()].filter((k) => k.startsWith(`${root}/${from}/`));
    if (keys.length === 0) return false;
    if ([...files.keys()].some((k) => k.startsWith(`${root}/${to}/`))) throw new Error("exists");
    for (const k of keys) {
      files.set(`${root}/${to}/${k.slice(`${root}/${from}/`.length)}`, files.get(k)!);
      files.delete(k);
    }
    return true;
  };
  return {
    ...(withMove ? { move } : {}),
    pickFolder: async () => "/sync",
    list: async (root: string, dir: string) => [
      ...new Set(
        [...files.keys()]
          .filter((k) => k.startsWith(`${root}/${dir}/`))
          .map((k) => k.slice(`${root}/${dir}/`.length).split("/")[0]!),
      ),
    ],
    get: async (root: string, path: string) => files.get(`${root}/${path}`) ?? null,
    put: async (root: string, path: string, bytes: Uint8Array) =>
      void files.set(`${root}/${path}`, bytes),
    remove: async (root: string, path: string) => void files.delete(`${root}/${path}`),
    fetch: async () => ({ status: 404, headers: {}, body: new Uint8Array() }),
  } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
}

describe("starting sync again in a folder", () => {
  it("a folder: replaced, joined with the new passphrase, the old data aside", async () => {
    const clock = { t: Date.UTC(2026, 11, 1, 9) };
    const files = new Map<string, Uint8Array>();
    const desktop = fakeDesktop(files);
    const place: SyncPlace = { kind: "folder", path: "/sync" };
    const never = (async () => new Response("{}", { status: 500 })) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", never, clock, { desktop });
    const phone = await device("bbbbbbbbbbbb", never, clock, { desktop });
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });

    const NEW = "nieuwe zinnen lezen";
    const again = await phone.sync.services.replaceSyncData!(place, NEW, "Phone");
    expect(again).toMatchObject({ created: true, error: null });
    expect(again.backup).toMatch(/^vuurtoren-replaced-/);
    expect(again.recoveryKey).toBeTruthy();
    expect(files.has(`/sync/${again.backup}/vault.json`)).toBe(true);

    const tablet = await device("cccccccccccc", never, clock, { desktop });
    const joined = await tablet.sync.services.setUpSync(place, "join", NEW, "Tablet");
    expect(joined.devices.map((d) => d.name).sort()).toEqual(["Laptop", "Phone", "Tablet"]);
    expect((await tablet.repo.word("nl", "fiets"))?.state).toBe("known");
    expect((await tablet.repo.word("nl", "huis"))?.state).toBe("known");
    const late = await device("dddddddddddd", never, clock, { desktop });
    await expect(late.sync.services.setUpSync(place, "join", PASS, "Late")).rejects.toThrow(
      /passphrase/,
    );
  });

  it("a folder: the messages name the folder", async () => {
    const clock = { t: Date.UTC(2026, 11, 1, 9) };
    const desktop = fakeDesktop(new Map());
    const place: SyncPlace = { kind: "folder", path: "/sync" };
    const never = (async () => new Response("{}", { status: 500 })) as typeof globalThis.fetch;
    const phone = await device("bbbbbbbbbbbb", never, clock, { desktop });
    await expect(phone.sync.services.setUpSync(place, "join", PASS, "Phone")).rejects.toThrow(
      "There is no sync data in this folder yet. A synced folder can take a few minutes to bring the files. To start sync from this device, press Back and choose Start syncing from this device.",
    );
    const laptop = await device("aaaaaaaaaaaa", never, clock, { desktop });
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await expect(phone.sync.services.setUpSync(place, "start", PASS, "Phone")).rejects.toThrow(
      /^This folder already holds Vuurtoren sync data\./,
    );
  });
});

describe("starting sync again fails halfway", () => {
  it("puts the old data and this device's key back", async () => {
    const clock = { t: Date.UTC(2026, 11, 1, 9) };
    const files = new Map<string, Uint8Array>();
    const real = fakeServer(files, "ksync_t");
    let failPuts = false;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (failPuts && init?.method === "PUT" && String(input).includes("devices"))
        return new Response("{}", { status: 500 });
      return real(input, init);
    }) as typeof globalThis.fetch;
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    const vault = files.get("vuurtoren/vault.json");

    failPuts = true;
    await expect(
      laptop.sync.services.replaceSyncData!(place, "nieuwe zinnen lezen", "Laptop"),
    ).rejects.toThrow(
      "Sync didn't start again. Your server returned an error (500). Try again later. Your earlier sync data is back as it was.",
    );
    failPuts = false;
    expect(files.get("vuurtoren/vault.json")).toEqual(vault);
    // The old key still opens it: syncing goes on as before.
    expect((await laptop.sync.services.syncNow()).error).toBeNull();
  });
});

describe("joining or starting", () => {
  const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
  const start = () => ({ t: Date.UTC(2026, 10, 20, 9) });

  it("joining never makes new data: before the first device's files arrive it waits", async () => {
    const files = new Map<string, Uint8Array>();
    const phone = await device("bbbbbbbbbbbb", fakeServer(files, "ksync_t"), start());
    await expect(phone.sync.services.setUpSync(place, "join", PASS, "Phone")).rejects.toThrow(
      /^There is no sync data on this server yet\. To start sync from this device, press Back and choose Start syncing from this device\.$/,
    );
    expect(files.size).toBe(0);
    expect(phone.sync.configured()).toBe(false);
  });

  it("starting refuses a place that already holds sync data or device folders", async () => {
    const files = new Map<string, Uint8Array>();
    const fetch = fakeServer(files, "ksync_t");
    const laptop = await device("aaaaaaaaaaaa", fetch, start());
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    const phone = await device("bbbbbbbbbbbb", fetch, start());
    await expect(phone.sync.services.setUpSync(place, "start", PASS, "Phone")).rejects.toThrow(
      "This server already holds Vuurtoren sync data. Choose Join your synced data and type its passphrase.",
    );
    // The device folders arrived, the vault not yet (a synced folder still copying).
    files.delete("vuurtoren/vault.json");
    await expect(phone.sync.services.setUpSync(place, "start", PASS, "Phone")).rejects.toThrow(
      /^This server already holds files from other devices/,
    );
    expect(files.has("vuurtoren/vault.json")).toBe(false);
    expect(phone.sync.configured()).toBe(false);
  });

  it("checks the new vault was kept before it shows a recovery key", async () => {
    const server = fakeServer(new Map(), "ksync_t");
    // A place that answers a write but does not keep it.
    const forgetful = (async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? Response.json({ ok: true }) : server(input, init)) as typeof fetch;
    const laptop = await device("aaaaaaaaaaaa", forgetful, start());
    await expect(laptop.sync.services.setUpSync(place, "start", PASS, "Laptop")).rejects.toThrow(
      /^Your server did not keep the file just written/,
    );
    expect(laptop.sync.configured()).toBe(false);
    // The key was kept before the vault was written, and goes again with the failed vault.
    expect(laptop.keys.raw).toBeNull();
  });

  it("a device that starts at the same moment as another is told to join", async () => {
    const server = fakeServer(new Map(), "ksync_t");
    // Another device's vault landed between this device's look and its write.
    const raced = (async (input: RequestInfo | URL, init?: RequestInit) =>
      new Headers(init?.headers).get("if-none-match") === "*"
        ? Response.json({ ok: false, error: "already" }, { status: 409 })
        : server(input, init)) as typeof fetch;
    const phone = await device("bbbbbbbbbbbb", raced, start());
    await expect(phone.sync.services.setUpSync(place, "start", PASS, "Phone")).rejects.toThrow(
      "Another device started sync data on this server at the same moment. Choose Join your synced data instead.",
    );
    expect(phone.sync.configured()).toBe(false);
    expect(phone.keys.raw).toBeNull();
  });

  it("keeps the new key before it writes the vault: no vault that no device can open", async () => {
    const files = new Map<string, Uint8Array>();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(files, "ksync_t"), start(), {
      keys: {
        save: () => Promise.reject(new Error("The keychain is locked.")),
        load: async () => null,
        forget: async () => undefined,
      },
    });
    await expect(laptop.sync.services.setUpSync(place, "start", PASS, "Laptop")).rejects.toThrow(
      /keychain is locked/,
    );
    expect(files.size).toBe(0);
  });

  it("keeps the recovery key and sync set up when the first sync fails", async () => {
    const server = fakeServer(new Map(), "ksync_t");
    // vault.json goes in; the first segment does not.
    const failing = (async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" && String(input).includes("devices")
        ? new Response('{"ok":false,"error":"Disk full."}', { status: 507 })
        : server(input, init)) as typeof fetch;
    const laptop = await device("aaaaaaaaaaaa", failing, start());
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const r = await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(r.created).toBe(true);
    expect(r.recoveryKey).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4})+$/);
    expect(r.error).toBeTruthy();
    expect(r.place).not.toBeNull();
    expect(laptop.sync.configured()).toBe(true);
  });

  it("drops the caches when a sync fails after some changes came in", async () => {
    const clock = start();
    const server = fakeServer(new Map(), "ksync_t");
    let failDevices = false;
    // Listing the devices (the last step, after importing) fails.
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      failDevices && !init?.method && String(input).includes("device.kev")
        ? new Response('{"ok":false,"error":"Gone for a moment."}', { status: 503 })
        : server(input, init)) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    phone.changed.mockClear();
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await laptop.sync.services.syncNow();
    failDevices = true;
    await expect(phone.sync.services.syncNow()).rejects.toThrow();
    expect((await phone.repo.word("nl", "huis"))?.state).toBe("known");
    expect(phone.changed).toHaveBeenCalledTimes(1);
  });

  it("runs setup alone, and Stop during setup stays stopped", async () => {
    const clock = start();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(new Map(), "ksync_t"), clock);
    const setting = laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    const stopping = laptop.sync.services.stopSync();
    // A sync by itself does not run next to the setup.
    clock.t += 61_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false });
    await setting;
    await stopping;
    await vi.waitFor(async () =>
      expect((await laptop.sync.services.syncStatus()).place).toBeNull(),
    );
  });

  it("Stop doesn't wait for a sync that hangs, and that sync can't turn sync back on", async () => {
    const clock = start();
    const waiting: (() => void)[] = [];
    const release = () => waiting.splice(0).forEach((r) => r());
    const base = fakeServer(new Map(), "ksync_t");
    let hang = false;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (hang) await new Promise<void>((r) => waiting.push(r));
      return base(input, init);
    };
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    hang = true;
    const syncing = laptop.sync.services.syncNow().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    await laptop.sync.services.stopSync();
    expect((await laptop.sync.services.syncStatus()).place).toBeNull();
    hang = false;
    release();
    await syncing;
    await new Promise((r) => setTimeout(r, 0));
    expect((await laptop.sync.services.syncStatus()).place).toBeNull();
  });
});

describe("while the app is open", () => {
  const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
  const start = () => ({ t: Date.UTC(2026, 10, 20, 9) });

  it("syncs once when the app opens", async () => {
    const clock = start();
    const fetch = fakeServer(new Map(), "ksync_t");
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await phone.sync.services.syncNow();
    // The laptop opens again: right away, with nothing in memory.
    const again = laptop.reopen();
    expect(await again.auto("start")).toMatchObject({ ran: true, changed: true, error: null });
    expect((await laptop.repo.word("nl", "fiets"))?.state).toBe("known");
  });

  it("sends a local change once the log has been quiet for a few seconds", async () => {
    const clock = start();
    const files = new Map<string, Uint8Array>();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(files, "ksync_t"), clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    // Nothing changed: the head is looked at, nothing runs.
    expect(await laptop.sync.auto("local")).toMatchObject({ ran: false });
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    clock.t += 5_000;
    expect(await laptop.sync.auto("local")).toMatchObject({ ran: false });
    // Another change: the quiet time starts again.
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    clock.t += 5_000;
    expect(await laptop.sync.auto("local")).toMatchObject({ ran: false });
    clock.t += 3_000;
    expect(await laptop.sync.auto("local")).toMatchObject({ ran: false });
    clock.t += 2_000;
    expect(await laptop.sync.auto("local")).toMatchObject({ ran: true });
    expect(segments(files, "aaaaaaaaaaaa")).toBe(1);
    expect((await laptop.sync.services.syncStatus()).last).toMatchObject({ sent: 2 });
    clock.t += 5_000;
    expect(await laptop.sync.auto("local")).toMatchObject({ ran: false });
  });

  it("sends what is not sent when the app is left, also right after a sync", async () => {
    const clock = start();
    const files = new Map<string, Uint8Array>();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(files, "ksync_t"), clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(segments(files, "aaaaaaaaaaaa")).toBe(0);
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    // Hidden, then closed: both ask, one sync answers.
    await Promise.all([
      laptop.sync.services.syncBeforeLeaving!(),
      laptop.sync.services.syncBeforeLeaving!(),
    ]);
    expect(segments(files, "aaaaaaaaaaaa")).toBe(1);
    const at = (await laptop.sync.services.syncStatus()).last!.at;
    clock.t += 1_000;
    // Nothing new: nothing runs.
    await laptop.sync.services.syncBeforeLeaving!();
    expect((await laptop.sync.services.syncStatus()).last!.at).toBe(at);
  });

  it("keeps what did not sync in the status", async () => {
    const clock = start();
    const files = new Map<string, Uint8Array>();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(files, "ksync_t"), clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    files.set("vuurtoren/devices/bbbbbbbbbbbb/01J0000000000000000000000A.kev", new Uint8Array([1]));
    const s = await laptop.sync.services.syncNow();
    expect(s.problems).toEqual([
      expect.objectContaining({
        what: "vuurtoren/devices/bbbbbbbbbbbb/01J0000000000000000000000A.kev",
      }),
    ]);
    expect((await laptop.sync.services.syncStatus()).problems).toHaveLength(1);
  });
});

describe("passphrase, recovery key and a lost key", () => {
  const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
  const start = () => ({ t: Date.UTC(2026, 10, 20, 9) });

  it("a new passphrase opens the data on a new device; the others keep syncing", async () => {
    const clock = start();
    const fetch = fakeServer(new Map(), "ksync_t");
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    await expect(
      laptop.sync.services.changeSyncPassphrase("verkeerd wachtwoord", "nieuwe lange zin"),
    ).rejects.toThrow();
    await laptop.sync.services.changeSyncPassphrase(PASS, "nieuwe lange zin");
    // The phone keeps its key: no file changed.
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await laptop.sync.services.syncNow();
    expect((await phone.sync.services.syncNow()).error).toBeNull();
    expect((await phone.repo.word("nl", "fiets"))?.state).toBe("known");
    // A new device: only the new passphrase opens it.
    const tablet = await device("cccccccccccc", fetch, clock);
    await expect(tablet.sync.services.setUpSync(place, "join", PASS, "Tablet")).rejects.toThrow();
    const joined = await tablet.sync.services.setUpSync(
      place,
      "join",
      "nieuwe lange zin",
      "Tablet",
    );
    expect(joined.error).toBeNull();
    expect((await tablet.repo.word("nl", "fiets"))?.state).toBe("known");
  });

  it("joins with the recovery key, and a new recovery key replaces the old one", async () => {
    const clock = start();
    const fetch = fakeServer(new Map(), "ksync_t");
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    const first = await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    const recovery = first.recoveryKey!;
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    expect(
      (await phone.sync.services.setUpSync(place, "join", recovery, "Phone")).error,
    ).toBeNull();
    const next = await laptop.sync.services.newSyncRecoveryKey(recovery);
    expect(next).not.toBe(recovery);
    const tablet = await device("cccccccccccc", fetch, clock);
    await expect(
      tablet.sync.services.setUpSync(place, "join", recovery, "Tablet"),
    ).rejects.toThrow();
    expect((await tablet.sync.services.setUpSync(place, "join", next, "Tablet")).error).toBeNull();
  });

  it("asks for the passphrase when the key is gone, and unlocks with it", async () => {
    const clock = start();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(new Map(), "ksync_t"), clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await laptop.keys.forget();
    const missing = await laptop.sync.auto("start");
    expect(String(missing.error)).toMatch(/does not have its sync key/);
    expect(await laptop.sync.services.syncStatus()).toMatchObject({ needsKey: true });
    // Nothing runs by itself until it is unlocked.
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false });
    await expect(laptop.sync.services.unlockSync("verkeerd wachtwoord")).rejects.toThrow();
    const back = await laptop.sync.services.unlockSync(PASS);
    expect(back).toMatchObject({ needsKey: false, error: null });
    expect(laptop.keys.raw?.length).toBe(64);
  });
});

describe("the language server of a sync server", () => {
  it("is the place's /nlp with its token in a browser, never in the desktop app", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const fetch = fakeServer(new Map(), "ksync_t");
    const place: SyncPlace = {
      kind: "server",
      url: "https://vuurtoren.example/",
      token: "ksync_t",
    };
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    expect(await phone.sync.languageServer()).toBeNull();
    await phone.sync.services.setUpSync(place, "start", PASS, "Phone");
    expect(await phone.sync.languageServer()).toEqual({
      url: "https://vuurtoren.example/nlp",
      token: "ksync_t",
    });
  });
});

/** A Vuurtoren server that pairs: one code, used once, buys the token `token`. */
function pairingServer(files: Map<string, Uint8Array>, token: string, code: string) {
  const sync = fakeServer(files, token);
  const paired: { name: string }[] = [];
  let used = false;
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/sync/pair") {
      const body = JSON.parse(String(init.body)) as { code: string; name: string };
      if (used || body.code !== code) {
        return Response.json(
          { ok: false, error: "This pairing code does not work." },
          { status: 403 },
        );
      }
      used = true;
      paired.push({ name: body.name });
      return Response.json({ ok: true, token, id: "abc", label: body.name });
    }
    return sync(input, init);
  }) as typeof globalThis.fetch;
  return { fetch, paired };
}

/** The token keeper in memory (the real one is the key store). */
function memTokens() {
  let token: string | null = null;
  return {
    get token() {
      return token;
    },
    save: async (t: string) => void (token = t),
    load: async () => token,
    forget: async () => void (token = null),
  };
}

const SERVER = "https://vuurtoren.example";

describe("connecting to a server with a pairing code", () => {
  it("does not ask again about a link the user canceled, after the app opens again", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const link = `https://vuurtoren.app/connect#server=${encodeURIComponent(SERVER)}&code=ABCDE-FGHJK`;
    const other = `https://vuurtoren.app/connect#server=${encodeURIComponent(SERVER)}&code=QQQQQ-QQQQQ`;
    const links = { take: vi.fn(async () => [link]) };
    const phone = await device("bbbbbbbbbbbb", fakeServer(new Map(), "t"), clock, {
      links,
      phone: true,
      scanQr: async () => null,
    });
    expect(await phone.sync.services.pendingConnectLink()).toBe(link);
    phone.sync.services.dismissConnectLink(link);
    expect(await phone.reopen().services.pendingConnectLink()).toBeNull();
    // A new code still asks.
    links.take.mockResolvedValue([other]);
    expect(await phone.reopen().services.pendingConnectLink()).toBe(other);
    // Only a hash is kept, never the code.
    expect([...phone.storage.m.values()].join()).not.toContain("ABCDE");
  });

  it("keeps the token in the key store, joins with the passphrase, and uses the server's /nlp", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const files = new Map<string, Uint8Array>();
    const server = pairingServer(files, "ksync_phone", "ABCDE-FGHJK");
    const laptopPlace: SyncPlace = { kind: "server", url: SERVER, token: "ksync_phone" };
    const laptop = await device("aaaaaaaaaaaa", server.fetch, clock);
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await laptop.sync.services.setUpSync(laptopPlace, "start", PASS, "Laptop");

    const tokens = memTokens();
    const link = `https://vuurtoren.app/connect#server=${encodeURIComponent(SERVER)}&code=ABCDE-FGHJK`;
    const links = { take: vi.fn(async () => [link]) };
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens,
      links,
      phone: true,
      scanQr: async () => null,
    });
    const before = await phone.sync.services.syncStatus();
    expect(before).toMatchObject({ scan: true, paired: null, places: ["server"] });
    expect(await phone.sync.services.pendingConnectLink()).toBe(link);
    // Taken from the app once, kept until connecting succeeds.
    links.take.mockResolvedValue([]);
    expect(await phone.sync.services.pendingConnectLink()).toBe(link);

    await expect(
      phone.sync.services.connectServer({ server: SERVER, code: "ZZZZZ-ZZZZZ" }, "Phone"),
    ).rejects.toThrow(/does not work/);
    const connected = await phone.sync.services.connectServer(
      { server: SERVER, code: "ABCDE-FGHJK" },
      "Phone",
    );
    expect(connected.paired).toBe(SERVER);
    expect(server.paired[0]!.name).toMatch(/^Phone/);
    expect(tokens.token).toBe("ksync_phone");
    // The token is in the key store, never in the device's storage.
    expect([...phone.storage.m.values()].join()).not.toContain("ksync_phone");
    expect(await phone.sync.services.pendingConnectLink()).toBeNull();
    // Opened again from recent apps, Android hands over the same link: it is spent.
    links.take.mockResolvedValue([link]);
    expect(await phone.reopen().services.pendingConnectLink()).toBeNull();
    // The server is the language server already, before sync is set up.
    expect(await phone.sync.languageServer()).toEqual({
      url: `${SERVER}/nlp`,
      token: "ksync_phone",
    });

    const joined = await phone.sync.services.setUpSync(
      { kind: "server", url: connected.paired!, token: "", kept: true },
      "join",
      PASS,
      "Phone",
    );
    expect(joined).toMatchObject({ error: null, paired: null, last: { received: 1 } });
    expect((await phone.repo.word("nl", "fiets"))?.state).toBe("known");
    // Settings → Data asks differently before a restore on a device connected with a code.
    expect(joined.place).toMatchObject({ code: true });
    expect([...phone.storage.m.values()].join()).not.toContain("ksync_phone");

    // Opened again: the token comes from the key store.
    const again = phone.reopen();
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    expect((await again.services.syncNow()).error).toBeNull();
    await laptop.sync.services.syncNow();
    expect((await laptop.repo.word("nl", "huis"))?.state).toBe("known");

    await again.services.stopSync();
    expect(tokens.token).toBeNull();
    expect(await again.services.syncStatus()).toMatchObject({ place: null, paired: null });
  });

  it("asks to connect again when the key store lost the token", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const tokens = memTokens();
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, { tokens });
    await phone.sync.services.connectServer({ server: SERVER, code: "ABCDE-FGHJK" }, "Phone");
    await phone.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "", kept: true },
      "start",
      PASS,
      "Phone",
    );
    await tokens.forget();
    await expect(phone.reopen().services.syncNow()).rejects.toThrow(/connect to the server again/);
  });

  it("Stop syncing gives the token back, keeps the name, and stops also offline", async () => {
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const given: string[] = [];
    let answer: "ok" | "offline" | "old" | "hang" = "ok";
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname === "/api/sync/token") {
        given.push(`${init?.method} ${new Headers(init?.headers).get("authorization")}`);
        if (answer === "offline") throw new TypeError("Failed to fetch");
        if (answer === "old") return new Response("{}", { status: 404 });
        if (answer === "hang") return new Promise<Response>(() => undefined);
        return Response.json({ ok: true });
      }
      return server.fetch(input, init);
    }) as typeof globalThis.fetch;
    const tokens = memTokens();
    const phone = await device("bbbbbbbbbbbb", fetch, clock, { tokens });
    const connect = async () => {
      await tokens.save("ksync_phone");
      await phone.sync.services.setUpSync(
        { kind: "server", url: SERVER, token: "", kept: true },
        "join",
        PASS,
        "Anna's phone",
      );
    };
    await phone.sync.services.connectServer(
      { server: SERVER, code: "ABCDE-FGHJK" },
      "Anna's phone",
    );
    await phone.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "", kept: true },
      "start",
      PASS,
      "Anna's phone",
    );
    await phone.sync.services.stopSync();
    expect(given).toEqual(["DELETE Bearer ksync_phone"]);
    expect(tokens.token).toBeNull();
    // The name stays for connecting again.
    expect(await phone.sync.services.syncStatus()).toMatchObject({
      place: null,
      deviceName: "Anna's phone",
    });

    // Offline, or a server that does not know the route: Stop still stops.
    for (const how of ["offline", "old"] as const) {
      answer = how;
      await connect();
      await phone.sync.services.stopSync();
      expect(await phone.sync.services.syncStatus()).toMatchObject({ place: null });
      expect(tokens.token).toBeNull();
    }
    // A server that never answers does not hold Stop up.
    answer = "hang";
    await connect();
    await phone.sync.services.stopSync();
    expect(await phone.sync.services.syncStatus()).toMatchObject({ place: null });
    expect(given).toHaveLength(4);
  });

  it("a paired token the server refuses says the server did not accept this device", async () => {
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    let refuse = false;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      refuse && new URL(String(input)).pathname !== "/api/sync/pair"
        ? new Response("{}", { status: 401 })
        : server.fetch(input, init)) as typeof globalThis.fetch;
    const phone = await device("bbbbbbbbbbbb", fetch, clock, { tokens: memTokens() });
    await phone.sync.services.connectServer({ server: SERVER, code: "ABCDE-FGHJK" }, "Phone");
    refuse = true;
    await expect(
      phone.sync.services.setUpSync(
        { kind: "server", url: SERVER, token: "", kept: true },
        "start",
        PASS,
        "Phone",
      ),
    ).rejects.toThrow(/^Your server did not accept this device\.$/);
  });

  it("after Start new sync the first device is offered Start", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    // Start new sync emptied the server: no sync data.
    const files = new Map<string, Uint8Array>();
    const empty = pairingServer(files, "ksync_a", "ABCDE-FGHJK");
    const a = await device("aaaaaaaaaaaa", empty.fetch, clock, { tokens: memTokens() });
    const first = await a.sync.services.connectServer(
      { server: SERVER, code: "ABCDE-FGHJK" },
      "Computer A",
    );
    expect(first).toMatchObject({ paired: SERVER, pairedEmpty: true });
    // Kept when the app opens again.
    expect(await a.reopen().services.syncStatus()).toMatchObject({ pairedEmpty: true });
    await a.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "", kept: true },
      "start",
      PASS,
      first.deviceName,
    );

    // The next device finds A's sync data there.
    const held = pairingServer(files, "ksync_a", "KLMNP-QRSTV");
    const b = await device("bbbbbbbbbbbb", held.fetch, clock, { tokens: memTokens() });
    const second = await b.sync.services.connectServer(
      { server: SERVER, code: "KLMNP-QRSTV" },
      "Phone B",
    );
    expect(second).toMatchObject({ paired: SERVER, pairedEmpty: false });
  });

  it("a server that could not be read when pairing is neither empty nor full", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const server = pairingServer(new Map(), "ksync_a", "ABCDE-FGHJK");
    const fetch: typeof server.fetch = async (input, init) => {
      if (init?.method !== "POST") throw new TypeError("offline");
      return server.fetch(input, init);
    };
    const a = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    const paired = await a.sync.services.connectServer(
      { server: SERVER, code: "ABCDE-FGHJK" },
      "Computer A",
    );
    expect(paired).toMatchObject({ paired: SERVER, pairedEmpty: null });
  });

  it("the pairing sends the name the app shows", async () => {
    const clock = { t: Date.UTC(2026, 10, 20, 9) };
    const files = new Map<string, Uint8Array>();
    const server = pairingServer(files, "ksync_phone", "ABCDE-FGHJK");
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens: memTokens(),
      phone: true,
    });
    const connected = await phone.sync.services.connectServer(
      { server: SERVER, code: "ABCDE-FGHJK" },
      "Phone B",
    );
    // The server's page lists the device by this name, and the app keeps it for setup.
    expect(server.paired).toEqual([{ name: "Phone B" }]);
    expect(connected.deviceName).toBe("Phone B");
    expect((await phone.reopen().services.syncStatus()).deviceName).toBe("Phone B");
    const on = await phone.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "", kept: true },
      "start",
      PASS,
      connected.deviceName,
    );
    expect(on.devices.map((d) => d.name)).toEqual(["Phone B"]);
    // Stop syncing forgets the pairing and its name.
    await phone.sync.services.stopSync();
    expect((await phone.sync.services.syncStatus()).pairedEmpty).toBe(false);
  });
});

describe("a phone and its computer at home", () => {
  it("scanning the computer's code again at a new address only moves it", async () => {
    const clock = { t: Date.UTC(2026, 10, 25, 9) };
    const files = new Map<string, Uint8Array>();
    const server = pairingServer(files, "ksync_phone", "ABCDE-FGHJK");
    const [OLD, NEW, FP] = [
      "https://192.168.1.20:47120",
      "https://192.168.1.31:47120",
      "ab".repeat(32),
    ];
    const laptop = await device("aaaaaaaaaaaa", server.fetch, clock);
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    await laptop.sync.services.setUpSync(
      { kind: "server", url: OLD, token: "ksync_phone" },
      "start",
      PASS,
      "Laptop",
    );
    // The phone reaches the computer through the app, at the computer's address of the moment.
    let home = OLD;
    const asked: { url: string; pinned?: string | undefined; timeoutSecs?: number }[] = [];
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
        pinned?: string;
        timeoutSecs?: number;
      }) => {
        asked.push({
          url: req.url,
          pinned: req.pinned,
          ...(req.timeoutSecs ? { timeoutSecs: req.timeoutSecs } : {}),
        });
        if (!req.url.startsWith(home)) throw new Error("No route to host");
        const r = await server.fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: (req.body ?? null) as BodyInit | null,
        });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const tokens = memTokens();
    await tokens.save("ksync_phone");
    const links = { take: vi.fn(async (): Promise<string[]> => []) };
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens,
      links,
      phone: true,
      desktop,
    });
    const joined = await phone.sync.services.setUpSync(
      { kind: "server", url: OLD, token: "", kept: true, pinned: FP },
      "join",
      PASS,
      "Phone",
    );
    expect(joined).toMatchObject({ error: null, place: { computer: true, pinned: FP } });
    // Linked to its computer, the phone asks no language server there for glosses and packs.
    expect(await phone.sync.languageServer()).toBeNull();
    // Adding a text goes to the computer's language server, over the pinned certificate.
    const computer = await phone.sync.computerLanguageServer();
    // Its sync health tells a computer older than /nlp from one that no longer knows this phone.
    expect(computer).toMatchObject({
      url: `${OLD}/nlp`,
      token: "ksync_phone",
      syncHealth: `${OLD}/api/health`,
    });
    asked.length = 0;
    await (computer as { fetch: typeof fetch }).fetch(`${OLD}/nlp/health`).catch(() => undefined);
    // OCR, or the computer's language server starting first, can take longer than sync's 2 min.
    expect(asked).toEqual([{ url: `${OLD}/nlp/health`, pinned: FP, timeoutSecs: 900 }]);
    // The 15 s check whether the computer is there ends its own request after 5 s.
    asked.length = 0;
    await (computer as { check: typeof fetch }).check(`${OLD}/nlp/health`).catch(() => undefined);
    expect(asked).toEqual([{ url: `${OLD}/nlp/health`, pinned: FP, timeoutSecs: 5 }]);

    home = NEW;
    await expect(phone.sync.services.syncNow()).rejects.toThrow(/Cannot reach your computer/);
    // Settings shows the error, and with it Scan the code again.
    expect((await phone.sync.services.syncStatus()).error).toMatch(/Cannot reach your computer/);
    const invitation = `https://vuurtoren.app/connect#lan=192.168.1.31%3A47120&cert=${FP}&code=QQQQQ-QQQQQ`;
    links.take.mockResolvedValueOnce([invitation]);
    expect(await phone.sync.services.pendingConnectLink()).toBe(invitation);
    const moved = await phone.sync.services.connectServer(
      { server: NEW, code: "QQQQQ-QQQQQ", pinned: FP },
      "",
    );
    expect(moved).toMatchObject({ error: null, place: { computer: true } });
    expect(await phone.sync.services.pendingConnectLink()).toBeNull();
    // No new pairing: the same token, the code not even used.
    expect(server.paired).toEqual([]);
    expect(tokens.token).toBe("ksync_phone");

    // Another computer's code (another certificate) is not a move. Even with a code that works
    // there (a QR code someone else put on the network), the phone does not pair or leave its
    // computer: that waits for Stop syncing.
    await expect(
      phone.sync.services.connectServer(
        { server: NEW, code: "ABCDE-FGHJK", pinned: "cd".repeat(32) },
        "",
      ),
    ).rejects.toThrow("This is a different computer. To connect to it, choose Stop syncing first.");
    expect(server.paired).toEqual([]);
    expect(phone.keys.raw?.length).toBe(64);
    expect(tokens.token).toBe("ksync_phone");
    expect(await phone.sync.services.syncStatus()).toMatchObject({
      place: { computer: true, pinned: FP },
    });

    // Paired, but the computer can't be used: the phone says why instead of trying.
    await tokens.save("ksync_wrong");
    const refused = phone.reopen();
    await refused.services.syncNow().catch(() => undefined);
    expect((await refused.services.syncStatus()).stopped).toBe("refused");
    expect(await refused.computerLanguageServer()).toEqual({
      unusable: syncFailed("computer", "refused"),
    });
  });

  it("the same computer's new code pairs again only when the computer refused this phone", async () => {
    const clock = { t: Date.UTC(2026, 10, 25, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const [OLD, NEW, FP] = [
      "https://192.168.1.20:47120",
      "https://192.168.1.31:47120",
      "ab".repeat(32),
    ];
    const laptop = await device("aaaaaaaaaaaa", server.fetch, clock);
    await laptop.sync.services.setUpSync(
      { kind: "server", url: OLD, token: "ksync_phone" },
      "start",
      PASS,
      "Laptop",
    );
    let home = OLD;
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        if (!req.url.startsWith(home)) throw new Error("No route to host");
        const r = await server.fetch(req.url, {
          method: req.method,
          headers: req.headers,
          // The pairing server reads its JSON as text.
          body: req.body ? new TextDecoder().decode(req.body) : null,
        });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const tokens = memTokens();
    await tokens.save("ksync_phone");
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens,
      phone: true,
      desktop,
    });
    await phone.sync.services.setUpSync(
      { kind: "server", url: OLD, token: "", kept: true, pinned: FP },
      "join",
      PASS,
      "Phone",
    );
    // The new code is scanned while the computer's port is still blocked: the new address is
    // kept and sync tries it again by itself. No new pairing, no second entry on the computer.
    home = "https://nowhere";
    await expect(
      phone.sync.services.connectServer({ server: NEW, code: "ABCDE-FGHJK", pinned: FP }, ""),
    ).rejects.toThrow(/Cannot reach your computer/);
    expect(await phone.sync.services.syncStatus()).toMatchObject({
      place: { computer: true, pinned: FP },
    });
    expect(server.paired).toEqual([]);
    expect(tokens.token).toBe("ksync_phone");
    home = NEW;
    expect((await phone.sync.services.syncNow()).error).toBeNull();
    // The computer removed this phone (its token is refused): the code pairs it again.
    await tokens.save("ksync_removed");
    const again = await phone
      .reopen()
      .services.connectServer({ server: NEW, code: "ABCDE-FGHJK", pinned: FP }, "");
    // (This computer hands over no key, so the phone then joins with the passphrase.)
    expect(again).toMatchObject({ error: null });
    expect(server.paired).toHaveLength(1);
    expect(tokens.token).toBe("ksync_phone");
  });

  it("the same computer's new code pairs again when the computer answers but turns this phone away", async () => {
    const clock = { t: Date.UTC(2026, 10, 25, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const [HOME, FP] = ["https://192.168.1.20:47120", "ab".repeat(32)];
    const laptop = await device("aaaaaaaaaaaa", server.fetch, clock);
    await laptop.sync.services.setUpSync(
      { kind: "server", url: HOME, token: "ksync_phone" },
      "start",
      PASS,
      "Laptop",
    );
    let forbidden = false;
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        const r =
          forbidden && !req.url.endsWith("/api/sync/pair")
            ? Response.json({ ok: false, error: "Not for this device." }, { status: 403 })
            : await server.fetch(req.url, {
                method: req.method,
                headers: req.headers,
                body: req.body ? new TextDecoder().decode(req.body) : null,
              });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const tokens = memTokens();
    await tokens.save("ksync_phone");
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens,
      phone: true,
      desktop,
    });
    await phone.sync.services.setUpSync(
      { kind: "server", url: HOME, token: "", kept: true, pinned: FP },
      "join",
      PASS,
      "Phone",
    );
    // An answer that is not "out of reach" (here a 403): the code pairs the phone again.
    forbidden = true;
    await phone.sync.services
      .connectServer({ server: HOME, code: "ABCDE-FGHJK", pinned: FP }, "")
      .catch(() => undefined);
    expect(server.paired).toHaveLength(1);
  });

  /** A phone joined to its computer at HOME; `answer` stands in for the computer's sync answers. */
  async function phoneAtHome() {
    const clock = { t: Date.UTC(2026, 10, 25, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const [HOME, FP] = ["https://192.168.1.20:47120", "ab".repeat(32)];
    const laptop = await device("aaaaaaaaaaaa", server.fetch, clock);
    await laptop.sync.services.setUpSync(
      { kind: "server", url: HOME, token: "ksync_phone" },
      "start",
      PASS,
      "Laptop",
    );
    const state: { answer: (() => Response) | null; pair: (() => Response) | null } = {
      answer: null,
      pair: null,
    };
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        const pairing = req.url.endsWith("/api/sync/pair");
        const r =
          pairing && state.pair
            ? state.pair()
            : !pairing && state.answer
              ? state.answer()
              : await server.fetch(req.url, {
                  method: req.method,
                  headers: req.headers,
                  body: req.body ? new TextDecoder().decode(req.body) : null,
                });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const tokens = memTokens();
    await tokens.save("ksync_phone");
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens,
      phone: true,
      desktop,
    });
    await phone.sync.services.setUpSync(
      { kind: "server", url: HOME, token: "", kept: true, pinned: FP },
      "join",
      PASS,
      "Phone",
    );
    const scan = (services = phone.sync.services) =>
      services.connectServer({ server: HOME, code: "ABCDE-FGHJK", pinned: FP }, "");
    return { server, phone, tokens, state, scan, FP };
  }

  it.each([
    [503, { ok: false, error: "The server is starting. Try again in a moment." }],
    [429, { ok: false, error: "Too many tries. Wait a minute." }],
  ])(
    "a %i to the same computer's new code keeps the place and does not pair",
    async (status, body) => {
      const { server, phone, tokens, state, scan, FP } = await phoneAtHome();
      state.answer = () => Response.json(body, { status, headers: { "retry-after": "1" } });
      await expect(scan()).rejects.toThrow();
      expect(server.paired).toEqual([]);
      expect(tokens.token).toBe("ksync_phone");
      expect(await phone.sync.services.syncStatus()).toMatchObject({
        place: { computer: true, pinned: FP },
      });
    },
  );

  it("a refused token pairs again; a pairing the computer never says yes to keeps the place", async () => {
    const { server, phone, tokens, state, scan, FP } = await phoneAtHome();
    await tokens.save("ksync_removed");
    const { services } = phone.reopen();
    state.pair = () =>
      Response.json({ ok: false, error: "Nobody said yes on the computer." }, { status: 403 });
    await expect(scan(services)).rejects.toThrow(/Nobody said yes/);
    expect(server.paired).toEqual([]);
    expect(await services.syncStatus()).toMatchObject({
      place: { computer: true, pinned: FP },
    });
    // Now someone says yes: the phone is paired again.
    state.pair = null;
    expect(await scan(services)).toMatchObject({ error: null });
    expect(server.paired).toHaveLength(1);
    expect(tokens.token).toBe("ksync_phone");
  });

  it("a phone that lost its token for the computer says so", async () => {
    const clock = { t: Date.UTC(2026, 10, 25, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const HOME = "https://192.168.1.20:47120";
    const laptop = await device("aaaaaaaaaaaa", server.fetch, clock);
    await laptop.sync.services.setUpSync(
      { kind: "server", url: HOME, token: "ksync_phone" },
      "start",
      PASS,
      "Laptop",
    );
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        const r = await server.fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: (req.body ?? null) as BodyInit | null,
        });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const tokens = memTokens();
    await tokens.save("ksync_phone");
    const phone = await device("bbbbbbbbbbbb", server.fetch, clock, {
      tokens,
      phone: true,
      desktop,
    });
    await phone.sync.services.setUpSync(
      { kind: "server", url: HOME, token: "", kept: true, pinned: "ab".repeat(32) },
      "join",
      PASS,
      "Phone",
    );
    await tokens.forget();
    expect(await phone.reopen().computerLanguageServer()).toEqual({
      unusable: `This phone no longer has its sync token for your computer. ${SCAN_AGAIN}`,
    });
  });

  it("paired with a computer that has no sync data yet, the phone is offered Start", async () => {
    const clock = { t: Date.UTC(2026, 10, 25, 9) };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const [HOME, FP] = ["https://192.168.1.20:47120", "ab".repeat(32)];
    // Only the app reaches the computer, and only with its certificate pinned.
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
        pinned?: string;
      }) => {
        if (req.pinned !== FP) throw new Error("The computer's certificate is not trusted.");
        // The pairing request is JSON, read as text by the fake server.
        const r = await server.fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body ? new TextDecoder().decode(req.body) : null,
        });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const plain = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof globalThis.fetch;
    const phone = await device("bbbbbbbbbbbb", plain, clock, {
      tokens: memTokens(),
      phone: true,
      desktop,
    });
    const paired = await phone.sync.services.connectServer(
      { server: HOME, code: "ABCDE-FGHJK", pinned: FP },
      "Phone B",
    );
    expect(paired).toMatchObject({ paired: HOME, pairedEmpty: true });
  });
});

describe("one sync place per device", () => {
  it("a computer that leaves the folder it shares with its phones tells them", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const folder = new Map<string, Uint8Array>();
    const server = fakeServer(new Map(), "ksync_t");
    const desktop = {
      pickFolder: async () => "/home/me/Sync",
      list: async (root: string, dir: string) => [
        ...new Set(
          [...folder.keys()]
            .filter((k) => k.startsWith(`${root}/${dir}/`))
            .map((k) => k.slice(`${root}/${dir}/`.length).split("/")[0]!),
        ),
      ],
      get: async (root: string, path: string) => folder.get(`${root}/${path}`) ?? null,
      put: async (root: string, path: string, bytes: Uint8Array) =>
        void folder.set(`${root}/${path}`, bytes),
      remove: async (root: string, path: string) => void folder.delete(`${root}/${path}`),
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        const r = await server(req.url, {
          method: req.method,
          headers: req.headers,
          body: (req.body ?? null) as BodyInit | null,
        });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const lanMoved = vi.fn(async () => undefined);
    const laptop = await device("aaaaaaaaaaaa", server, clock, { desktop, lanMoved });
    await laptop.sync.services.setUpSync(
      { kind: "folder", path: "/home/me/Sync" },
      "start",
      PASS,
      "Laptop",
    );
    expect(lanMoved).not.toHaveBeenCalled();
    await laptop.sync.services.setUpSync(
      { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    expect(lanMoved).toHaveBeenCalledTimes(1);
    // Stopping sync on a server place: no folder was shared any more, nothing more to say.
    await laptop.sync.services.stopSync();
    expect(lanMoved).toHaveBeenCalledTimes(1);
  });
});

/** The server's page: `what` is Start new sync, or Put back of the archive `name`. */
const onServer = (fetch: typeof globalThis.fetch, what: string) =>
  fetch(`${SERVER}/api/sync/${what}`, {
    method: "POST",
    headers: { authorization: "Bearer ksync_t" },
  });

describe("a place that holds other sync data, or none (sign-in off: nobody is logged out)", () => {
  const place: SyncPlace = { kind: "server", url: SERVER, token: "ksync_t" };
  const known = (key: string) =>
    ({ type: "WordStateSet", lang: "nl", key, state: "known" }) as const;

  /** A server that counts its requests, can be `down`, and a laptop that synced with it. */
  async function synced() {
    const clock = { t: Date.UTC(2026, 11, 13, 9) };
    const files = new Map<string, Uint8Array>();
    const net = { calls: 0, down: null as null | (() => Response) };
    const server = fakeServer(files, "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      net.calls++;
      return net.down ? net.down() : server(input, init);
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    await laptop.repo.append(known("fiets"));
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    clock.t += 60_000;
    return { clock, files, net, server, fetch, laptop };
  }

  /** Other sync data started there by another device. */
  async function startedElsewhere({ server, fetch, clock }: Awaited<ReturnType<typeof synced>>) {
    await onServer(server, "archive");
    const phone = await device("bbbbbbbbbbbb", fetch, clock, { tokens: memTokens() });
    await phone.sync.services.setUpSync(place, "start", "nieuwe zinnen lezen", "Phone");
  }

  /** Stopped: it says so, and nothing the app does by itself sends a request. */
  async function staysStopped({ laptop, clock, net }: Awaited<ReturnType<typeof synced>>) {
    expect(await laptop.sync.auto("timer")).toMatchObject({
      ran: true,
      stopped: "otherData",
      place: "server",
    });
    expect((await laptop.sync.services.syncStatus()).stopped).toBe("otherData");
    await laptop.repo.append(known("huis"));
    const tried = net.calls;
    for (const why of ["timer", "focus", "local", "local"] as const) {
      clock.t += 60_000;
      const r = await laptop.sync.auto(why);
      expect(r).toMatchObject({ ran: false, stopped: "otherData" });
      expect(r.error).toBeInstanceOf(Error);
    }
    await laptop.sync.services.syncBeforeLeaving!();
    expect(net.calls).toBe(tried);
  }

  it("a device whose place holds other sync data stops and says so", async () => {
    const s = await synced();
    await startedElsewhere(s);
    await staysStopped(s);
    // The server still accepts this device, so a phone can go on adding texts with it.
    expect(await s.laptop.sync.languageServer()).toMatchObject({ url: `${SERVER}/nlp` });
  });

  it("a device whose place was emptied stops and says so", async () => {
    const s = await synced();
    await onServer(s.server, "archive");
    await staysStopped(s);
    const gone = "Your server no longer holds this device's sync data.";
    expect((await s.laptop.sync.services.syncStatus()).error).toBe(gone);
    await expect(
      s.laptop.sync.services.changeSyncPassphrase(PASS, "nieuwe lange zin"),
    ).rejects.toThrow(gone);
  });

  it("after its own data is put back, opening the app again goes on and sends what waited", async () => {
    const s = await synced();
    await startedElsewhere(s);
    await staysStopped(s);
    // Opened while the other data is still there: asked once, stopped again.
    const still = s.laptop.reopen();
    s.clock.t += 60_000;
    expect(await still.auto("start")).toMatchObject({ ran: true, stopped: "otherData" });
    s.clock.t += 60_000;
    expect(await still.auto("timer")).toMatchObject({ ran: false, stopped: "otherData" });

    await onServer(s.server, "restore?name=vuurtoren-replaced-1");
    const app = s.laptop.reopen();
    s.clock.t += 60_000;
    expect(await app.auto("start")).toMatchObject({ ran: true, error: null, stopped: null });
    expect(await app.services.syncStatus()).toMatchObject({
      stopped: null,
      error: null,
      last: { sent: 1 },
    });
    const tablet = await device("cccccccccccc", s.fetch, s.clock, { tokens: memTokens() });
    await tablet.sync.services.setUpSync(place, "join", PASS, "Tablet");
    for (const word of ["fiets", "huis"])
      expect((await tablet.repo.word("nl", word))?.state).toBe("known");
  });

  it("after its own data is put back, Stop syncing and joining goes on and loses nothing", async () => {
    const s = await synced();
    await startedElsewhere(s);
    await staysStopped(s);
    await onServer(s.server, "restore?name=vuurtoren-replaced-1");
    await s.laptop.sync.services.stopSync();
    expect(await s.laptop.sync.services.setUpSync(place, "join", PASS, "Laptop")).toMatchObject({
      stopped: null,
      error: null,
      last: { sent: 1 },
    });
  });

  it("Stop syncing and joining the other data brings this device's words along", async () => {
    const s = await synced();
    await startedElsewhere(s);
    await staysStopped(s);
    await s.laptop.sync.services.stopSync();
    expect(
      await s.laptop.sync.services.setUpSync(place, "join", "nieuwe zinnen lezen", "Laptop"),
    ).toMatchObject({ stopped: null, error: null, last: { sent: 2 } });
  });

  it("opened again while the server can't be reached, it keeps trying until the server answers", async () => {
    const s = await synced();
    await startedElsewhere(s);
    await staysStopped(s);
    s.net.down = () => {
      throw new TypeError("Failed to fetch");
    };
    const app = s.laptop.reopen();
    s.clock.t += 60_000;
    expect(await app.auto("start")).toMatchObject({ ran: true, stopped: null });
    expect(await app.services.syncStatus()).toMatchObject({
      stopped: null,
      error: "Cannot reach your server.",
    });
    await onServer(s.server, "restore?name=vuurtoren-replaced-1");
    s.net.down = null;
    s.clock.t += 60_000;
    expect(await app.auto("timer")).toMatchObject({ ran: true, error: null, stopped: null });
  });

  it("a proxy's 404 and a damaged file are not this state: sync keeps trying", async () => {
    const s = await synced();
    s.net.down = () => new Response("404 page not found", { status: 404 });
    for (let i = 0; i < 2; i++) {
      s.clock.t += 60_000;
      expect(await s.laptop.sync.auto("timer")).toMatchObject({ ran: true, stopped: null });
    }
    s.net.down = null;
    const vault = s.files.get("vuurtoren/vault.json")!;
    s.files.set("vuurtoren/vault.json", vault.slice(0, 40));
    for (let i = 0; i < 2; i++) {
      s.clock.t += 60_000;
      expect(await s.laptop.sync.auto("timer")).toMatchObject({ ran: true, stopped: null });
    }
    s.files.set("vuurtoren/vault.json", vault);
    s.clock.t += 60_000;
    expect(await s.laptop.sync.auto("timer")).toMatchObject({ ran: true, error: null });
  });

  it("a folder that is still copying is not this state: sync goes on when the files are there", async () => {
    const clock = { t: Date.UTC(2026, 11, 13, 9) };
    const files = new Map<string, Uint8Array>();
    const never = (async () => new Response("{}", { status: 500 })) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", never, clock, { desktop: fakeDesktop(files) });
    await laptop.sync.services.setUpSync(
      { kind: "folder", path: "/sync" },
      "start",
      PASS,
      "Laptop",
    );
    const there = new Map(files);
    files.clear();
    for (let i = 0; i < 2; i++) {
      clock.t += 60_000;
      expect(await laptop.sync.auto("timer")).toMatchObject({ ran: true, stopped: null });
    }
    for (const [path, bytes] of there) files.set(path, bytes);
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: true, error: null });
  });
});

describe("secrets in the key store, not in plain storage", () => {
  it("a typed server token goes to the key store, and sync still works", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const tokens = memTokens();
    const laptop = await device("aaaaaaaaaaaa", fakeServer(new Map(), "ksync_t"), clock, {
      tokens,
    });
    await laptop.sync.services.setUpSync(
      { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    expect([...laptop.storage.m.values()].join()).not.toContain("ksync_t");
    expect(tokens.token).toBe("ksync_t");
    expect((await laptop.sync.services.syncNow()).error).toBeNull();
  });

  it("a token that never synced is refused, not logged out", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    // A typo in the token at setup: refused before anything is saved.
    const typo = await device("aaaaaaaaaaaa", fakeServer(new Map(), "ksync_t"), clock, {
      tokens: memTokens(),
    });
    const setup = typo.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "ksync_typo" },
      "start",
      PASS,
      "Laptop",
    );
    await expect(setup).rejects.toThrow("Your server did not accept the sync token.");
    await expect(setup).rejects.not.toBeInstanceOf(LoggedOutError);

    // The token opened the place, then was refused before a first sync finished: the setup
    // reads the vault back once after writing it, and every request after that is refused.
    const gone = { written: false, on: false, calls: 0 };
    const inner = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (gone.on) {
        gone.calls++;
        return new Response("{}", { status: 401 });
      }
      const res = await inner(input, init);
      if (String(input).includes("vault.json")) {
        if (init?.method === "PUT") gone.written = true;
        else if (gone.written) gone.on = true;
      }
      return res;
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    const set = await laptop.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    expect(set).toMatchObject({
      last: null,
      stopped: "refused",
      error: "Your server did not accept the sync token.",
    });
    const tried = gone.calls;
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false, stopped: "refused" });
    // Also not when the app is closed with a change that was not sent.
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await laptop.sync.services.syncBeforeLeaving!();
    expect(gone.calls).toBe(tried);
  });

  it("a device the server logged out stops syncing by itself until it connects again", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const gone = { on: false, calls: 0 };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!gone.on) return server.fetch(input, init);
      gone.calls++;
      return new Response("{}", { status: 401 });
    }) as typeof globalThis.fetch;
    const phone = await device("bbbbbbbbbbbb", fetch, clock, { tokens: memTokens() });
    await phone.sync.services.connectServer({ server: SERVER, code: "ABCDE-FGHJK" }, "Phone");
    await phone.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "", kept: true },
      "start",
      PASS,
      "Phone",
    );
    gone.on = true;
    clock.t += 60_000;
    const first = await phone.sync.auto("timer");
    expect(first).toMatchObject({ ran: true, stopped: "loggedOut" });
    expect(first.error).toBeInstanceOf(LoggedOutError);
    const tried = gone.calls;
    expect(tried).toBeGreaterThan(0);
    // Every later try would count as a failed sign-in on the server: none is made.
    for (const why of ["timer", "focus", "start"] as const) {
      clock.t += 60_000;
      const r = await phone.sync.auto(why);
      expect(r).toMatchObject({ ran: false, stopped: "loggedOut" });
    }
    // Also not when the app is closed with a change that was not sent.
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await phone.sync.services.syncBeforeLeaving!();
    expect(gone.calls).toBe(tried);
    expect(await phone.sync.services.syncStatus()).toMatchObject({
      stopped: "loggedOut",
      error: expect.stringMatching(/logged this device out/),
    });
    // Its revoked token does not go to the server's language server either.
    expect(await phone.sync.languageServer()).toBeNull();
    // Stop syncing clears it; the device connects again from the start. Its token is gone
    // already, so nothing is sent for it.
    await phone.sync.services.stopSync();
    expect(gone.calls).toBe(tried);
    expect(await phone.sync.auto("timer")).toMatchObject({
      ran: false,
      error: null,
      stopped: null,
    });
  });

  it("a place saved before this branch is logged out after a reset", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const gone = { on: false, calls: 0 };
    const server = pairingServer(new Map(), "ksync_phone", "ABCDE-FGHJK");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!gone.on) return server.fetch(input, init);
      gone.calls++;
      return new Response("{}", { status: 401 });
    }) as typeof globalThis.fetch;
    const phone = await device("bbbbbbbbbbbb", fetch, clock, { tokens: memTokens() });
    await phone.sync.services.connectServer({ server: SERVER, code: "ABCDE-FGHJK" }, "Phone");
    await phone.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "", kept: true },
      "start",
      PASS,
      "Phone",
    );
    // As main saved it: the token kept, no flag of any kind, and a sync that finished.
    const saved = JSON.parse(phone.storage.m.get("vuurtoren.sync")!) as {
      place: Record<string, unknown>;
      last: unknown;
    };
    expect(saved.place).toEqual({ kind: "server", url: SERVER, token: "", kept: true });
    expect(saved.last).not.toBeNull();
    // The owner pressed Start new sync on the server's page: every token is revoked.
    gone.on = true;
    clock.t += 60_000;
    const first = await phone.reopen().auto("timer");
    expect(first).toMatchObject({ ran: true, stopped: "loggedOut", place: "server" });
    const tried = gone.calls;
    clock.t += 60_000;
    expect(await phone.reopen().auto("start")).toMatchObject({ ran: false, stopped: "loggedOut" });
    expect(gone.calls).toBe(tried);
    expect(await phone.reopen().services.syncStatus()).toMatchObject({
      stopped: "loggedOut",
      error: new LoggedOutError().message,
    });
  });

  it("Try again goes past a WebDAV 403's wait, never past a 429's", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const dav = { status: 0, calls: 0 };
    const inner = fakeDav(new Map(), new Set());
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        if (dav.status) {
          dav.calls++;
          return {
            status: dav.status,
            headers: dav.status === 429 ? { "retry-after": "600" } : {},
            body: new Uint8Array(),
          };
        }
        const r = await inner(req.url, {
          method: req.method,
          headers: req.headers,
          body: (req.body ?? null) as BodyInit | null,
        });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const laptop = await device("aaaaaaaaaaaa", globalThis.fetch, clock, {
      tokens: memTokens(),
      desktop,
    });
    await laptop.sync.services.setUpSync(
      { kind: "webdav", url: "https://dav.example/files/anna", user: "anna", password: "pw" },
      "start",
      PASS,
      "Laptop",
    );
    // The share does not let this user change files: the timer waits 15 minutes.
    dav.status = 403;
    clock.t += 60_000;
    await laptop.sync.auto("timer");
    expect(dav.calls).toBe(1);
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false });
    expect(dav.calls).toBe(1);
    // The person fixed the share and presses Try again: one try now.
    await laptop.sync.auto("start");
    expect(dav.calls).toBe(2);
    // A 429 asks the app to wait: Try again sends nothing and says why again.
    dav.status = 429;
    clock.t += 16 * 60_000;
    await laptop.sync.auto("timer");
    expect(dav.calls).toBe(3);
    clock.t += 60_000;
    const retried = await laptop.sync.auto("start");
    expect(retried).toMatchObject({ ran: false });
    expect(retried.error).toBeTruthy();
    expect(dav.calls).toBe(3);
  });

  it("WebDAV and the computer stop on a refused sign-in", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    /** The desktop app's bridge over a fetch; `refuse` answers every request with a 401. */
    const bridge = (inner: typeof globalThis.fetch, state: { refuse: boolean; calls: number }) =>
      ({
        fetch: async (req: {
          url: string;
          method: string;
          headers: Record<string, string>;
          body?: Uint8Array;
        }) => {
          if (state.refuse) {
            state.calls++;
            return { status: 401, headers: {}, body: new Uint8Array() };
          }
          const r = await inner(req.url, {
            method: req.method,
            headers: req.headers,
            body: (req.body ?? null) as BodyInit | null,
          });
          return {
            status: r.status,
            headers: Object.fromEntries(r.headers),
            body: new Uint8Array(await r.arrayBuffer()),
          };
        },
      }) as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;

    const dav = { refuse: false, calls: 0 };
    const laptop = await device("aaaaaaaaaaaa", globalThis.fetch, clock, {
      tokens: memTokens(),
      desktop: bridge(fakeDav(new Map(), new Set()), dav),
    });
    await laptop.sync.services.setUpSync(
      { kind: "webdav", url: "https://dav.example/files/anna", user: "anna", password: "pw" },
      "start",
      PASS,
      "Laptop",
    );
    const computer = { refuse: false, calls: 0 };
    const tokens = memTokens();
    await tokens.save("ksync_phone");
    const phone = await device("bbbbbbbbbbbb", globalThis.fetch, clock, {
      tokens,
      phone: true,
      desktop: bridge(fakeServer(new Map(), "ksync_phone"), computer),
    });
    await phone.sync.services.setUpSync(
      {
        kind: "server",
        url: "https://192.168.1.20:47120",
        token: "",
        kept: true,
        pinned: "ab".repeat(32),
      },
      "start",
      PASS,
      "Phone",
    );

    for (const [d, state, place] of [
      [laptop, dav, "webdav"],
      [phone, computer, "computer"],
    ] as const) {
      state.refuse = true;
      clock.t += 60_000;
      expect(await d.sync.auto("timer")).toMatchObject({ ran: true, stopped: "refused", place });
      const tried = state.calls;
      for (const why of ["timer", "focus", "start"] as const) {
        clock.t += 60_000;
        expect(await d.sync.auto(why)).toMatchObject({ ran: false, stopped: "refused" });
      }
      expect(state.calls).toBe(tried);
      expect((await d.sync.services.syncStatus()).stopped).toBe("refused");
      // The place takes the sign-in again: a Sync now that works ends it.
      state.refuse = false;
      expect(await d.sync.services.syncNow()).toMatchObject({ error: null, stopped: null });
    }
  });

  it("a network failure and a 5xx keep retrying", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const down = { how: null as null | "offline" | "500", calls: 0 };
    const inner = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!down.how) return inner(input, init);
      down.calls++;
      if (down.how === "offline") throw new TypeError("Failed to fetch");
      return Response.json({ ok: false, error: "Server error." }, { status: 500 });
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    await laptop.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    for (const how of ["offline", "500"] as const) {
      down.how = how;
      for (let i = 0; i < 3; i++) {
        clock.t += 60_000;
        const calls = down.calls;
        const r = await laptop.sync.auto("timer");
        expect(r).toMatchObject({ ran: true, stopped: null });
        expect(r.error).toBeTruthy();
        expect(down.calls).toBeGreaterThan(calls);
      }
      expect((await laptop.sync.services.syncStatus()).stopped).toBeNull();
    }
  });

  it("a server that answers 429 gets no request until its Retry-After has passed", async () => {
    // A logged-out device behind a busy address: the sign-in limit answers before the 401 can.
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const busy = { on: false, calls: 0, until: 0 };
    const inner = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!busy.on) return inner(input, init);
      busy.calls++;
      if (clock.t < busy.until) {
        return Response.json(
          { ok: false, error: "Too many sign-in attempts. Wait a moment and try again." },
          { status: 429, headers: { "retry-after": "600" } },
        );
      }
      return new Response("{}", { status: 401 });
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    await laptop.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    busy.on = true;
    busy.until = clock.t + 60_000 + 600_000;
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: true, stopped: null });
    expect(busy.calls).toBe(1);
    // Every 15 s for ten minutes: nothing is sent.
    for (let waited = 15_000; waited < 600_000; waited += 15_000) {
      clock.t += 15_000;
      expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false });
    }
    expect(busy.calls).toBe(1);
    // Then the server answers with the 401, and the device knows it was logged out.
    clock.t += 15_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: true, stopped: "loggedOut" });
    expect(busy.calls).toBe(2);
  });

  it("while a 429's wait runs, leaving sends nothing and Try again says the reason again", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const busy = { on: false, calls: 0 };
    const inner = fakeServer(new Map(), "ksync_t");
    const said = "Too many sign-in attempts. Wait a moment and try again.";
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!busy.on) return inner(input, init);
      busy.calls++;
      return Response.json(
        { ok: false, error: said },
        { status: 429, headers: { "retry-after": "600" } },
      );
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    await laptop.sync.services.setUpSync(
      { kind: "server", url: SERVER, token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    busy.on = true;
    clock.t += 60_000;
    await laptop.sync.auto("timer");
    expect(busy.calls).toBe(1);
    // A change waits to go out, and the app is left.
    await laptop.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    clock.t += 30_000;
    await laptop.sync.services.syncBeforeLeaving!();
    expect(busy.calls).toBe(1);
    // Try again in the top bar's popover runs as a start: it sends nothing and gives the reason again.
    const retried = await laptop.sync.auto("start");
    expect(retried).toMatchObject({ ran: false, place: "server", stopped: null });
    expect((retried.error as Error).message).toBe(said);
    expect(busy.calls).toBe(1);
  });

  it("a typed token the server refuses stops automatic sync until Sync now works", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const refused = { on: false, calls: 0 };
    const server = fakeServer(new Map(), "ksync_t");
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!refused.on) return server(input, init);
      refused.calls++;
      return new Response("{}", { status: 401 });
    }) as typeof globalThis.fetch;
    const laptop = await device("aaaaaaaaaaaa", fetch, clock);
    await laptop.sync.services.setUpSync(
      { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    refused.on = true;
    clock.t += 60_000;
    expect((await laptop.sync.auto("timer")).error).toBeInstanceOf(TokenRefusedError);
    const tried = refused.calls;
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ ran: false });
    expect(refused.calls).toBe(tried);
    // The server takes the token again: a manual Sync now works and automatic sync comes back.
    refused.on = false;
    expect((await laptop.sync.services.syncNow()).error).toBeNull();
    clock.t += 60_000;
    expect(await laptop.sync.auto("timer")).toMatchObject({ error: null });
  });

  it("a place saved before moves its secret on the next sync", async () => {
    const clock = { t: Date.UTC(2026, 10, 26, 9) };
    const tokens = memTokens();
    const fetch = fakeServer(new Map(), "ksync_t");
    const first = await device("aaaaaaaaaaaa", fetch, clock, { tokens: memTokens() });
    await first.sync.services.setUpSync(
      { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" },
      "start",
      PASS,
      "Laptop",
    );
    // As an older build saved it: the token in plain storage.
    const raw = JSON.parse(first.storage.m.get("vuurtoren.sync")!) as {
      place: Record<string, unknown>;
    };
    raw.place = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    first.storage.m.set("vuurtoren.sync", JSON.stringify(raw));
    const again = createLiveSync({
      repo: first.repo,
      storage: first.storage,
      fetch,
      changed: () => {},
      now: () => clock.t,
      cost: LIGHT_ARGON2,
      keys: first.keys,
      tokens,
    });
    expect((await again.services.syncNow()).error).toBeNull();
    expect([...first.storage.m.values()].join()).not.toContain("ksync_t");
    expect(tokens.token).toBe("ksync_t");
  });
});

describe("what Your devices says about a sync that fails", () => {
  const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
  const start = async () => {
    const clock = { t: Date.UTC(2026, 11, 24, 9) };
    const server = fakeServer(new Map(), "ksync_t");
    const answer: { with?: (method: string) => Response | null } = {};
    const fetch = (async (url: RequestInfo | URL, init: RequestInit = {}) =>
      answer.with?.(init.method ?? "GET") ?? server(url, init)) as typeof globalThis.fetch;
    const phone = await device("aaaaaaaaaaaa", fetch, clock);
    await phone.sync.services.setUpSync(place, "start", PASS, "Phone");
    const again = async () => {
      clock.t += 60_000;
      const at = clock.t;
      await phone.sync.services.syncNow().catch(() => undefined);
      return { at, status: await phone.sync.services.syncStatus() };
    };
    return { phone, answer, again, clock };
  };
  const lost = () => {
    throw new TypeError("offline");
  };
  const forbidden = (method: string) =>
    method === "PUT" ? Response.json({ ok: false, error: "Not yours." }, { status: 403 }) : null;

  it("keeps since when the same reason stands, and another reason has its own time", async () => {
    const { answer, again } = await start();
    answer.with = lost;
    const first = await again();
    expect(first.status.errorSince).toBeGreaterThanOrEqual(first.at);
    expect((await again()).status.errorSince).toBe(first.status.errorSince);
    // Another reason has a time of its own: the log-out did not come when the Wi-Fi went.
    answer.with = () => new Response("", { status: 401 });
    const out = await again();
    expect(out.status.stopped).toBe("loggedOut");
    expect(out.status.errorSince).toBeGreaterThanOrEqual(out.at);
  });

  it("an error kept by a version without the time gets none when it comes again", async () => {
    const { phone, answer, again } = await start();
    answer.with = lost;
    await again();
    const saved = JSON.parse(phone.storage.getItem("vuurtoren.sync")!) as { errorSince?: number };
    delete saved.errorSince;
    phone.storage.setItem("vuurtoren.sync", JSON.stringify(saved));
    expect((await again()).status.errorSince ?? null).toBeNull();
  });

  it("a sync that works again has no time of a failure", async () => {
    const { answer, again } = await start();
    answer.with = lost;
    await again();
    delete answer.with;
    expect((await again()).status.errorSince ?? null).toBeNull();
  });

  it("a restored backup is told once the server turns the device away, not before", async () => {
    const { phone, answer, again, clock } = await start();
    markRestored(phone.storage);
    expect((await phone.sync.services.syncStatus()).restored ?? false).toBe(false);
    answer.with = lost;
    expect((await again()).status.restored ?? false).toBe(false);
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    answer.with = forbidden;
    expect((await again()).status.restored).toBe(true);
    // The line in the shell is told too, so that it can name the restore.
    clock.t += 3_600_000;
    expect((await phone.sync.auto("start")).restored).toBe(true);
    // Also while the server is out of reach after that.
    answer.with = lost;
    expect((await again()).status.restored).toBe(true);
  });

  it("a restored device that syncs all the same loses the mark", async () => {
    const { phone, answer, again } = await start();
    markRestored(phone.storage);
    await again();
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    answer.with = forbidden;
    expect((await again()).status.restored ?? false).toBe(false);
  });

  it("the mark needs a sync, and changes nothing else that is saved", async () => {
    const { phone } = await start();
    const before = JSON.parse(phone.storage.m.get("vuurtoren.sync")!) as object;
    markRestored(phone.storage);
    expect(JSON.parse(phone.storage.m.get("vuurtoren.sync")!)).toEqual({
      ...before,
      restored: "marked",
    });
    await phone.sync.services.stopSync();
    markRestored(phone.storage);
    expect(phone.storage.m.has("vuurtoren.sync")).toBe(false);
  });
});

describe("the names of the other devices", () => {
  /** A laptop and a phone that synced in one place, and what the phone asks of it. */
  async function two() {
    const clock = { t: Date.UTC(2026, 11, 24, 9) };
    const server = fakeServer(new Map(), "ksync_t");
    const asked: string[] = [];
    const line = { cut: false };
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).searchParams.get("path") ?? "";
      asked.push(`${init?.method ?? "GET"} ${path}`);
      if (line.cut && path !== "vuurtoren/vault.json") throw new TypeError("offline");
      return server(input, init);
    }) as typeof globalThis.fetch;
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const laptop = await device("aaaaaaaaaaaa", server as typeof globalThis.fetch, clock);
    const phone = await device("bbbbbbbbbbbb", fetch, clock);
    await laptop.sync.services.setUpSync(place, "start", PASS, "Laptop");
    await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    await phone.sync.services.syncNow();
    return { phone, place, asked, line };
  }
  const NAMES = ["Phone", "Laptop"];

  it("are there at once after connecting again, with nothing to send or receive", async () => {
    const { phone, place, asked } = await two();
    asked.length = 0;
    await phone.sync.services.syncNow();
    const quiet = [...asked];

    await phone.sync.services.stopSync();
    const again = await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    expect(again.last).toMatchObject({ sent: 0, received: 0 });
    expect(again.devices.map((d) => d.name)).toEqual(NAMES);

    // Read once: the next sync asks what it asked before.
    asked.length = 0;
    expect((await phone.sync.services.syncNow()).devices.map((d) => d.name)).toEqual(NAMES);
    expect(asked).toEqual(quiet);
  });

  it("come with the first sync that finishes, also after the app was closed", async () => {
    const { phone, place, line } = await two();
    await phone.sync.services.stopSync();
    line.cut = true;
    const again = await phone.sync.services.setUpSync(place, "join", PASS, "Phone");
    expect(again).toMatchObject({ last: null, devices: [] });
    line.cut = false;
    const later = await phone.reopen().services.syncNow();
    expect(later.error).toBeNull();
    expect(later.devices.map((d) => d.name)).toEqual(NAMES);
  });
});

describe("only a place connected with a pairing code says so", () => {
  // The code's own case: "the link from the camera pairs the phone" above.
  const never = (async () => new Response("{}", { status: 500 })) as typeof globalThis.fetch;

  it("not a sync token that was typed", async () => {
    const fetch = fakeServer(new Map(), "ksync_t");
    const a = await device("aaaaaaaaaaaa", fetch, { t: Date.UTC(2026, 11, 14, 9) });
    const place: SyncPlace = { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" };
    const status = await a.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(status.error).toBeNull();
    expect(status.place).toMatchObject({ kind: "server" });
    expect(status.place?.code).toBeUndefined();
    expect((await a.reopen().services.syncStatus()).place?.code).toBeUndefined();
  });

  it("a typed token that a server takes from one device only is told apart", async () => {
    const place = (token: string): SyncPlace => ({
      kind: "server",
      url: "https://vuurtoren.example",
      token,
    });
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const started = async (token: string, id: string) => {
      const d = await device(id, fakeServer(new Map(), token), clock, { tokens: memTokens() });
      await d.sync.services.setUpSync(place(token), "start", PASS, "Laptop");
      return [
        (await d.sync.services.syncStatus()).place?.syncToken,
        // Opened again, the token is only in the key store.
        (await d.reopen().services.syncStatus()).place?.syncToken,
      ];
    };
    expect(await started("ksync_t", "aaaaaaaaaaaa")).toEqual([true, true]);
    expect(await started("the-server-token", "bbbbbbbbbbbb")).toEqual([undefined, undefined]);
  });

  it("not WebDAV, whose password is in the key store too", async () => {
    const desktop = davBridge(fakeDav(new Map(), new Set()));
    const clock = { t: Date.UTC(2026, 11, 14, 9) };
    const a = await device("aaaaaaaaaaaa", never, clock, { desktop, tokens: memTokens() });
    const place: SyncPlace = {
      kind: "webdav",
      url: "https://dav.example/files/anna",
      user: "anna",
      password: "pw",
    };
    const status = await a.sync.services.setUpSync(place, "start", PASS, "Laptop");
    expect(status.error).toBeNull();
    expect(status.place).toMatchObject({ kind: "webdav" });
    expect(status.place?.code).toBeUndefined();
  });
});
