import { DatabaseTerminatedError, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { expect, it, vi } from "vitest";
import { createLiveSettings } from "./liveSettings.js";
import { forgetOnTheWay } from "./settingsOnTheWay.js";

function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    items,
  };
}

/** One start of the app over the data and the storage of this device. */
const open = (repo: VuurtorenRepository, storage: ReturnType<typeof memory>) =>
  createLiveSettings({
    repo,
    platform: {
      fetch: (async () => new Response("{}")) as unknown as typeof fetch,
      storage: storage as never,
    },
    changed: () => undefined,
  });

const data = async () => createRepository(await createNodeDriver(), { deviceId: "a" });

/** The page's own data after it is left: nothing it writes arrives. */
function left(repo: VuurtorenRepository, write: () => Promise<never>): VuurtorenRepository {
  return Object.assign(Object.create(repo) as VuurtorenRepository, {
    append: write,
    appendAll: write,
  });
}

it.each([
  ["the write never ends", () => new Promise<never>(() => undefined)],
  ["the page lets go of the data", () => Promise.reject(new DatabaseTerminatedError())],
])("a setting changed just before the app closes is kept: %s", async (_, write) => {
  const repo = await data();
  const storage = memory();
  const page = open(left(repo, write), storage);
  // Two pages of Settings, shortly after each other, and the first one changed back and forth.
  void page.services.saveSettings({ grammarMarks: false }).catch(() => undefined);
  void page.services.saveSettings({ lessonSize: 15 }).catch(() => undefined);
  void page.services.saveSettings({ help: 0.3 }).catch(() => undefined);
  void page.services.saveSettings({ help: 0.7 }).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 20));

  const next = open(repo, storage);
  const all = { grammarMarks: false, lessonSize: 15, help: 0.7 };
  expect(await next.settings()).toMatchObject(all);
  expect(await next.stored()).toMatchObject(all);
  // It is in the data now, once.
  expect(storage.items.size).toBe(0);
  await next.services.saveSettings({ help: 0.1 });
  expect((await open(repo, storage).settings()).help).toBe(0.1);
  await repo.close();
});

it("a save that failed is not made at the next start: the page said so", async () => {
  const repo = await data();
  const storage = memory();
  const page = open(
    left(repo, () => Promise.reject(new Error("disk full"))),
    storage,
  );
  await expect(page.services.saveSettings({ grammarMarks: false })).rejects.toThrow("disk full");
  expect((await open(repo, storage).settings()).grammarMarks).toBe(true);
  await repo.close();
});

it("a restored backup keeps its own settings", async () => {
  const repo = await data();
  const storage = memory();
  const page = open(
    left(repo, () => new Promise<never>(() => undefined)),
    storage,
  );
  void page.services.saveSettings({ grammarMarks: false });
  forgetOnTheWay(storage);
  expect((await open(repo, storage).settings()).grammarMarks).toBe(true);
  await repo.close();
});

it("settings read while one is saved do not put the old value back", async () => {
  const repo = await data();
  const read = repo.setting.bind(repo);
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  vi.spyOn(repo, "setting").mockImplementationOnce((async (key: string) => {
    const old = await read(key);
    await held;
    return old;
  }) as typeof repo.setting);
  const config = open(repo, memory());
  // The start of the app reads them, and is slow.
  const first = config.settings();
  await config.services.saveSettings({ grammarMarks: false });
  go();
  await first;
  expect((await config.settings()).grammarMarks).toBe(false);
  await repo.close();
});
