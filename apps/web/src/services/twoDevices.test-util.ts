/**
 * Devices in memory that sync through one place, with the real sync and profile code.
 */
import { type LanguageProfile } from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { LIGHT_ARGON2 } from "@app/db/testing";
import { fakeServer } from "../sync/fake-places.test-util.js";
import { createLiveProfile } from "./liveProfile.js";
import { DEFAULT_SETTINGS } from "./liveSettings.js";
import { createLiveSync } from "./liveSync.js";
import type { SyncPlace } from "./syncTypes.js";

export const PASS = "lange zinnen lezen";
export const TOKEN = "ksync_t";
export const HOME = "https://192.168.1.20:47120";
export const PLACE: SyncPlace = { kind: "server", url: HOME, token: TOKEN };

const repos: VuurtorenRepository[] = [];
/** Closes the databases of every device made so far. */
export async function closeDevices(): Promise<void> {
  for (const r of repos.splice(0)) await r.close();
}

/** One place with a clock that moves on by itself, so every event has its own time. */
export function account() {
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
