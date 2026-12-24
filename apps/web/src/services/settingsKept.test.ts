/** A setting that is changed just before the page goes is in the data after the next start. */
import {
  DatabaseTerminatedError,
  type KeptStore,
  type SqlDriver,
  type VuurtorenRepository,
  createRepository,
} from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { expect, it, vi } from "vitest";
import { createLiveSettings } from "./liveSettings.js";
import type { Settings } from "./types.js";

function memory(): KeptStore & { acts: Map<string, string> } {
  const acts = new Map<string, string>();
  return {
    acts,
    keep: (id, act) => void acts.set(id, act),
    drop: (id) => void acts.delete(id),
    all: () => [...acts],
  };
}

/** The settings of one start of the app over its data. */
const open = (repo: VuurtorenRepository) =>
  createLiveSettings({
    repo,
    platform: {
      fetch: (async () => new Response("{}")) as unknown as typeof fetch,
      storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    } as never,
    changed: () => undefined,
  });

/** A page over `data` that can be left: from then on `answer` is all it gets. */
async function page(data: SqlDriver, kept: KeptStore, answer: () => Promise<never>) {
  let gone = false;
  const repo = await createRepository(
    {
      ...data,
      exec: (sql, params) => (gone ? answer() : data.exec(sql, params)),
      transaction: (fn) => (gone ? answer() : data.transaction(fn)),
    },
    { kept },
  );
  const config = open(repo);
  // The app reads the settings when it opens.
  await config.settings();
  return { ...config, repo, leave: () => (gone = true) };
}

const never = () => new Promise<never>(() => undefined);

it.each([
  ["the write never ends", never],
  ["the page lets go of the data", () => Promise.reject(new DatabaseTerminatedError())],
])("a setting changed just before the app closes is kept: %s", async (_, answer) => {
  const data = await createNodeDriver();
  const kept = memory();
  const first = await page(data, kept, answer);
  first.leave();
  // Two pages of Settings, shortly after each other, and the first one changed back and forth.
  const patches: Partial<Settings>[] = [
    { grammarMarks: false },
    { lessonSize: 15 },
    { help: 0.3 },
    { help: 0.7 },
  ];
  for (const patch of patches) void first.services.saveSettings(patch).catch(() => undefined);

  // Nothing was waited for.
  const repo = await createRepository(data, { kept });
  const next = open(repo);
  const all = { grammarMarks: false, lessonSize: 15, help: 0.7 };
  expect(await next.settings()).toMatchObject(all);
  expect(await next.stored()).toMatchObject(all);
  // It is in the data now, once.
  expect(kept.acts.size).toBe(0);
  await next.services.saveSettings({ help: 0.1 });
  expect((await open(await createRepository(data, { kept })).settings()).help).toBe(0.1);
  await repo.close();
});

it("a save that failed is not made at the next start: the page said so", async () => {
  const data = await createNodeDriver();
  const kept = memory();
  const first = await page(data, kept, () => Promise.reject(new Error("disk full")));
  first.leave();
  await expect(first.services.saveSettings({ grammarMarks: false })).rejects.toThrow("disk full");
  const repo = await createRepository(data, { kept });
  expect((await open(repo).settings()).grammarMarks).toBe(true);
  await repo.close();
});

it("a change back at once is saved too, and what a sync brought meanwhile stays", async () => {
  const data = await createNodeDriver();
  const { repo, ...config } = await page(data, memory(), never);
  const other = await createRepository(await createNodeDriver(), {
    now: () => Date.now() + 60_000,
  });
  await other.append({ type: "SettingChanged", key: "settings", value: { voice: "male" } });
  const theirs = await other.exportEvents();
  const synced = repo.importEvents(theirs);
  const saves = [{ grammarMarks: false }, { help: 0.3 }, { grammarMarks: true }].map((patch) =>
    config.services.saveSettings(patch),
  );
  await Promise.all([synced, ...saves]);
  expect(await config.stored()).toEqual({ voice: "male", grammarMarks: true, help: 0.3 });
  await repo.close();
});

it("settings read while one is saved do not put the old value back", async () => {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "a" });
  const read = repo.setting.bind(repo);
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  vi.spyOn(repo, "setting").mockImplementationOnce((async (key: string) => {
    const old = await read(key);
    await held;
    return old;
  }) as typeof repo.setting);
  const config = open(repo);
  // The start of the app reads them, and is slow.
  const first = config.settings();
  await config.services.saveSettings({ grammarMarks: false });
  go();
  await first;
  expect((await config.settings()).grammarMarks).toBe(false);
  await repo.close();
});
