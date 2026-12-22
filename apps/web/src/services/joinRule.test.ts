/**
 * S67, one join rule: a device that syncs for the first time takes the profile the account has.
 * Devices in memory, with the real sync and profile code.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { type VuurtorenRepository, createRepository, toBase64 } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { LIGHT_ARGON2 } from "@app/db/testing";
import { fakeServer } from "../sync/fake-places.test-util.js";
import { createLiveProfile } from "./liveProfile.js";
import { DEFAULT_SETTINGS } from "./liveSettings.js";
import { createLiveSync } from "./liveSync.js";
import type { SyncPlace } from "./syncTypes.js";

const PASS = "lange zinnen lezen";
const TOKEN = "ksync_t";
const HOME = "https://192.168.1.20:47120";
const PLACE: SyncPlace = { kind: "server", url: HOME, token: TOKEN };

const ANKI: LanguageProfile = {
  ...defaultProfile("nl", [{ deck: "Dutch::Core 2k", modelName: "Basic" }], "connected"),
  starterFrom: 3,
};
const OTHER_ANKI = defaultProfile("nl", [{ deck: "Nederlands" }], "connected");
const NATIVE = defaultProfile("nl");

const repos: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of repos.splice(0)) await r.close();
});

/** One place with a clock that moves on by itself, so every event has its own time. */
function account() {
  const files = new Map<string, Uint8Array>();
  const server = fakeServer(files, TOKEN);
  const clock = { t: Date.UTC(2026, 11, 22, 9) };
  const now = () => clock.t++;
  let letters = 0;

  async function device(over: Partial<Parameters<typeof createLiveSync>[0]> = {}) {
    const id = "abcdefgh"[letters++]!.repeat(12);
    const repo = await createRepository(await createNodeDriver(), { deviceId: id, now });
    repos.push(repo);
    const storage = new Map<string, string>();
    let raw: Uint8Array | null = null;
    let token: string | null = null;
    /** Runs before each request; one that throws is a lost connection. */
    const line: { before?: (method: string, path: string) => void | Promise<void> } = {};
    /** Runs after each file this device put in the place. */
    const put: { after?: () => Promise<void> } = {};
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? "GET";
      await line.before?.(method, url.searchParams.get("path") ?? url.pathname);
      const res = await server(input, init);
      if (method === "PUT") await put.after?.();
      return res;
    }) as typeof globalThis.fetch;
    const profile = createLiveProfile({
      repo,
      settings: async () => DEFAULT_SETTINGS,
      anki: () => Promise.reject(new Error("No Anki here")),
      nlp: () => Promise.reject(new Error("No language server here")),
      changed: () => {},
    });
    const sync = createLiveSync({
      repo,
      storage: {
        getItem: (k) => storage.get(k) ?? null,
        setItem: (k, v) => void storage.set(k, v),
        removeItem: (k) => void storage.delete(k),
      },
      keys: {
        save: async (r) => void (raw = r.slice()),
        load: async () => raw,
        forget: async () => void (raw = null),
      },
      tokens: {
        save: async (t) => void (token = t),
        load: async () => token,
        forget: async () => void (token = null),
      },
      fetch,
      changed: () => profile.invalidate(),
      now,
      cost: LIGHT_ARGON2,
      ...over,
    });
    return {
      repo,
      line,
      put,
      key: () => raw!,
      sync: sync.services,
      save: (p: LanguageProfile) => profile.services.saveLanguageProfile(p),
      /** What the app on this device uses. */
      profile: () => profile.services.languageProfile(),
      start: () => sync.services.setUpSync(PLACE, "start", PASS, id),
      join: () => sync.services.setUpSync(PLACE, "join", PASS, id),
    };
  }
  type Device = Awaited<ReturnType<typeof device>>;
  /** `watcher` syncs after every file `d` sends: every profile it ever sees. */
  function watch(d: Device, watcher: Device) {
    const seen: (string | undefined)[] = [];
    d.put.after = async () => {
      await watcher.sync.syncNow();
      seen.push((await watcher.profile())?.mode);
    };
    return seen;
  }
  /** Every device syncs until nothing is left to send. */
  async function settle(...devices: Device[]) {
    for (let i = 0; i < 2; i++) for (const d of devices) await d.sync.syncNow();
  }
  return { files, server, clock, device, watch, settle };
}

describe("a device that joins takes the account's profile (S67)", () => {
  it("a phone in its first visit does not move the computer's words, not for a moment", async () => {
    const { device, watch, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const phone = await device();
    await phone.save(NATIVE);
    // More than one file's worth, so the computer can sync in the middle of the phone's sending.
    await phone.repo.appendAll(
      Array.from({ length: 2500 }, (_, i) => ({
        type: "WordStateSet" as const,
        lang: "nl",
        key: `w${i}`,
        state: "known" as const,
      })),
    );
    const seen = watch(phone, computer);
    await phone.join();
    expect(seen.length).toBeGreaterThan(2);
    expect(new Set(seen)).toEqual(new Set(["connected"]));
    await settle(phone, computer);
    expect(await phone.profile()).toEqual(ANKI);
    expect(await computer.profile()).toEqual(ANKI);
    // The rest of what the phone made did arrive.
    expect((await computer.repo.word("nl", "w2499"))?.state).toBe("known");
  });

  it("Not now while the computer has not said yes: the late yes does not move the words", async () => {
    const { server, device, watch, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    let sayYes = () => {};
    const yes = new Promise<void>((r) => (sayYes = r));
    // The computer hands its key over once it says yes.
    const desktop = {
      fetch: async (req: {
        url: string;
        method: string;
        headers: Record<string, string>;
        body?: Uint8Array;
      }) => {
        let r: Response;
        if (req.url.endsWith("/api/sync/pair")) {
          await yes;
          r = Response.json({
            ok: true,
            token: TOKEN,
            handover: { key: toBase64(computer.key()) },
          });
        } else {
          r = await server(req.url, {
            method: req.method,
            headers: req.headers,
            ...(req.body ? { body: req.body as BodyInit } : {}),
          });
          if (req.method === "PUT") await phone.put.after?.();
        }
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: new Uint8Array(await r.arrayBuffer()),
        };
      },
    } as unknown as NonNullable<Parameters<typeof createLiveSync>[0]["desktop"]>;
    const phone = await device({ phone: true, desktop });
    const seen = watch(phone, computer);
    const pairing = phone.sync.connectServer(
      { server: HOME, code: "ABCDE-FGHJK", pinned: "ab".repeat(32) },
      "Phone",
    );
    // Not now: the first visit goes on and saves its profile.
    await phone.save(NATIVE);
    sayYes();
    expect(await pairing).toMatchObject({ error: null, place: { computer: true } });
    expect(new Set(seen)).toEqual(new Set(["connected"]));
    await settle(phone, computer);
    expect(await phone.profile()).toEqual(ANKI);
    expect(await computer.profile()).toEqual(ANKI);
  });

  it("a phone that joins from Settings a day later takes it too", async () => {
    const { clock, device, watch, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const phone = await device();
    await phone.save(NATIVE);
    clock.t += 86_400_000;
    // It changed its settings meanwhile: still its own choice from before it joined.
    await phone.save({ ...NATIVE, starterFrom: 2 });
    const seen = watch(phone, computer);
    await phone.join();
    await settle(phone, computer);
    expect(new Set(seen)).toEqual(new Set(["connected"]));
    expect(await phone.profile()).toEqual(ANKI);
    expect(await computer.profile()).toEqual(ANKI);
  });

  it.each([
    ["words in Vuurtoren", { ...NATIVE, starterFrom: 4 }],
    ["words in other decks in Anki", ANKI],
  ])("a computer with Anki that joins a computer with %s takes its profile", async (_, theirs) => {
    const { device, settle } = account();
    const first = await device();
    await first.save(theirs);
    await first.start();
    const second = await device();
    await second.save(OTHER_ANKI);
    await second.join();
    await settle(second, first);
    expect(await first.profile()).toEqual(theirs);
    expect(await second.profile()).toEqual(theirs);
  });

  it("an empty account takes the profile of the device that joins", async () => {
    const { device, settle } = account();
    const first = await device();
    await first.start();
    const second = await device();
    await second.save(ANKI);
    await second.join();
    await settle(first, second);
    expect(await first.profile()).toEqual(ANKI);
    expect(await second.profile()).toEqual(ANKI);
  });

  it("two new devices that join at once both take it", async () => {
    const { device, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const [phone, tablet] = [await device(), await device()];
    await phone.save(NATIVE);
    await tablet.save(OTHER_ANKI);
    await Promise.all([phone.join(), tablet.join()]);
    await settle(phone, tablet, computer);
    for (const d of [phone, tablet, computer]) expect(await d.profile()).toEqual(ANKI);
  });

  it("two devices that join an empty account at once end with the same profile", async () => {
    const { device, settle } = account();
    const first = await device();
    await first.start();
    const [phone, tablet] = [await device(), await device()];
    await phone.save(NATIVE);
    await tablet.save(OTHER_ANKI);
    await Promise.all([phone.join(), tablet.join()]);
    await settle(phone, tablet, first);
    const kept = await phone.profile();
    expect(kept).not.toBeNull();
    for (const d of [tablet, first]) expect(await d.profile()).toEqual(kept);
  });

  it("a real move in Settings after joining holds, also when the phone pairs again", async () => {
    const { device, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const phone = await device();
    await phone.save(NATIVE);
    await phone.join();
    // The move is made while the phone is not connected, then it joins again.
    await phone.sync.stopSync();
    await phone.save({ ...ANKI, mode: "native" });
    await phone.join();
    await settle(phone, computer);
    expect(await phone.profile()).toEqual({ ...ANKI, mode: "native" });
    expect(await computer.profile()).toEqual({ ...ANKI, mode: "native" });
  });

  it.each([
    ["before anything came in", "GET", 1],
    ["between two files of the computer", "GET", 2],
    ["before it sent anything", "PUT", 1],
  ])("a first sync that stops %s and is tried again", async (_, method, nth) => {
    const { device, watch, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    await computer.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
    await computer.sync.syncNow();
    const phone = await device();
    await phone.save(NATIVE);
    await phone.repo.append({ type: "WordStateSet", lang: "nl", key: "fiets", state: "known" });
    const seen = watch(phone, computer);
    let count = 0;
    phone.line.before = (m, path) => {
      if (m === method && /\/[0-9A-Z]{26}\.kev$/.test(path) && ++count >= nth)
        throw new TypeError("Failed to fetch");
    };
    expect((await phone.join()).error).not.toBeNull();
    expect(count).toBe(nth);
    delete phone.line.before;
    await phone.sync.syncNow();
    expect(new Set(seen)).toEqual(new Set(["connected"]));
    expect(await phone.profile()).toEqual(ANKI);
    await settle(phone, computer);
    expect(await computer.profile()).toEqual(ANKI);
    // Joined now: a move made here counts.
    await phone.save({ ...ANKI, mode: "native" });
    await settle(phone, computer);
    expect(await computer.profile()).toEqual({ ...ANKI, mode: "native" });
  });

  it("holds its profile back while a file of the account waits", async () => {
    const { files, device, watch, settle } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const path = [...files.keys()].find((k) => /\/[0-9A-Z]{26}\.kev$/.test(k))!;
    const whole = files.get(path)!;
    // Still being copied: it does not open yet.
    files.set(path, whole.slice(0, 40));
    const phone = await device();
    await phone.save(NATIVE);
    const seen = watch(phone, computer);
    expect((await phone.join()).problems).toHaveLength(1);
    expect(await phone.profile()).toEqual(NATIVE);
    files.set(path, whole);
    await settle(phone, computer);
    expect(seen).not.toContain("native");
    expect(await phone.profile()).toEqual(ANKI);
    expect(await computer.profile()).toEqual(ANKI);
  });

  describe("with a 0.4.9 device in the account", () => {
    /** 0.4.9 sent first, whatever was there: a sync state of another place does that too. */
    const as049 = (d: { repo: VuurtorenRepository }) =>
      d.repo.setSyncState({ vault: "", received: {} });

    it("a new phone takes the profile of a 0.4.9 computer, which never sees another", async () => {
      const { device, watch, settle } = account();
      const computer = await device();
      await as049(computer);
      await computer.save(ANKI);
      await computer.start();
      const phone = await device();
      await phone.save(NATIVE);
      const seen = watch(phone, computer);
      await phone.join();
      await settle(phone, computer);
      expect(new Set(seen)).toEqual(new Set(["connected"]));
      expect(await phone.profile()).toEqual(ANKI);
    });

    it("words a 0.4.9 phone moved already stay as they are, and no new device moves them back", async () => {
      const { device, settle } = account();
      const computer = await device();
      await computer.save(ANKI);
      await computer.start();
      const old = await device();
      await as049(old);
      await old.save(NATIVE);
      await old.join();
      const tablet = await device();
      await tablet.save(OTHER_ANKI);
      await tablet.join();
      await settle(old, tablet, computer);
      for (const d of [old, tablet, computer]) expect(await d.profile()).toEqual(NATIVE);
    });
  });
});
