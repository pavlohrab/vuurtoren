import { MINUTES_DEFAULT } from "@app/core";
import { describe, expect, it } from "vitest";
import { carryOver050, forgetCarryOver } from "./carryOver.js";
import { DEFAULT_SETTINGS } from "./liveSettings.js";
import type { Settings } from "./types.js";

interface Device {
  /** 0.4.x's own lesson size on this device; `raw` is what else it may hold under that key. */
  local?: { size?: unknown; raw?: string };
  synced?: Partial<Settings>;
  /** What the first sync brings. */
  arrives?: Partial<Settings>;
}

function fakeDevice({ local, synced = {}, arrives }: Device) {
  const saved: Partial<Settings>[] = [];
  let data: Partial<Settings> = { ...synced };
  const items = new Map<string, string>();
  if (local)
    items.set("vuurtoren.practice.options", local.raw ?? JSON.stringify({ size: local.size }));
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  } as Storage;
  const deps = {
    settings: async (): Promise<Settings> => ({ ...DEFAULT_SETTINGS, ...data }),
    stored: async () => data,
    inTurn: (work: () => Promise<void>) => work(),
    save: async (s: Partial<Settings>) => {
      saved.push(s);
      data = { ...data, ...s };
    },
    storage,
    synced: async () => {
      data = { ...data, ...arrives };
    },
  };
  return { deps, saved, items };
}

const refuses = () => {
  throw new Error("blocked");
};

describe("settings carried over from 0.4.x", () => {
  it("the first device writes its lesson size, the second does not", async () => {
    const a = fakeDevice({ local: { size: 15 } });
    await carryOver050(a.deps);
    expect(a.saved).toContainEqual({ lessonSize: 15 });
    const b = fakeDevice({ local: { size: 5 }, synced: { lessonSize: 15 } });
    await carryOver050(b.deps);
    expect(b.saved).toEqual([]);
  });

  it("10 new words become 20 minutes, once", async () => {
    const a = fakeDevice({ synced: { newWordsPerDay: 10, lessonSize: 10 } });
    await carryOver050(a.deps);
    await carryOver050(a.deps);
    expect(a.saved).toEqual([{ minutesPerDay: 20, minutesNotice: "open" }]);
    expect((await a.deps.settings()).newWordsPerDay).toBe(10);
  });

  it("a restored backup of 0.4.x is carried over again", async () => {
    const a = fakeDevice({ synced: { minutesPerDay: 20 } });
    await carryOver050(a.deps);
    forgetCarryOver(a.deps.storage);
    const saved: Partial<Settings>[] = [];
    await carryOver050({
      ...a.deps,
      stored: async () => ({ newWordsPerDay: 20 }),
      save: async (s) => void saved.push(s),
    });
    expect(saved).toEqual([{ minutesPerDay: 45, minutesNotice: "open" }]);
  });

  it("a device that joins waits for the first sync", async () => {
    const b = fakeDevice({
      synced: { newWordsPerDay: 10 },
      arrives: { minutesPerDay: 45, lessonSize: 10 },
    });
    await carryOver050(b.deps);
    expect(b.saved).toEqual([]);
  });

  it("minutes chosen while it runs stay", async () => {
    const d = fakeDevice({ synced: { newWordsPerDay: 20 } });
    // The person's save is before it in the row.
    const inTurn = async (work: () => Promise<void>) => {
      await d.deps.save({ minutesPerDay: 5 });
      await work();
    };
    await carryOver050({ ...d.deps, inTurn });
    expect(d.saved).toEqual([{ minutesPerDay: 5 }]);
  });

  it("a new learner has no notice and 20 minutes", async () => {
    const d = fakeDevice({});
    await carryOver050(d.deps);
    expect(d.saved).toEqual([]);
    expect((await d.deps.settings()).minutesPerDay).toBe(MINUTES_DEFAULT);
  });

  // 10 is what Practice itself stored when it opened: nobody has to have chosen it.
  it.each([{ size: 10 }, { size: 7 }, { size: 20 }, { size: "15" }, { raw: "{" }, { raw: "null" }])(
    "a stored size that is no choice writes nothing (%o)",
    async (local) => {
      const d = fakeDevice({ local });
      await carryOver050(d.deps);
      expect(d.saved).toEqual([]);
    },
  );

  it("a stored 10 lets a later device's 15 in", async () => {
    const phone = fakeDevice({ local: { size: 10 } });
    await carryOver050(phone.deps);
    const laptop = fakeDevice({ local: { size: 15 }, synced: await phone.deps.stored() });
    await carryOver050(laptop.deps);
    expect(laptop.saved).toEqual([{ lessonSize: 15 }]);
  });

  it("closed before the save, it runs again at the next start", async () => {
    const d = fakeDevice({ local: { size: 15 }, synced: { newWordsPerDay: 20 } });
    await expect(
      carryOver050({ ...d.deps, save: async () => Promise.reject(new Error("closed")) }),
    ).rejects.toThrow("closed");
    await carryOver050(d.deps);
    expect(d.saved).toEqual([{ lessonSize: 15, minutesPerDay: 45, minutesNotice: "open" }]);
  });

  it("storage that refuses does not stop it, and nothing is written twice", async () => {
    const d = fakeDevice({ synced: { newWordsPerDay: 10 } });
    const storage = { getItem: refuses, setItem: refuses } as unknown as Storage;
    await carryOver050({ ...d.deps, storage });
    await carryOver050({ ...d.deps, storage });
    expect(d.saved).toEqual([{ minutesPerDay: 20, minutesNotice: "open" }]);
  });

  // Spec 5.6: the other rows keep their value.
  const SAMPLE: Partial<Settings> = {
    newWords: 3,
    help: 0.7,
    voice: "male",
    audioRate: 0.4,
    autoplayWord: false,
    autoplaySentence: false,
    reviewWeek: [1, 1, 1, 1, 1, 0.5, 0],
    reverseCards: true,
  };
  it.each(Object.keys(SAMPLE) as (keyof Settings)[])("%s keeps its value", async (key) => {
    const d = fakeDevice({ synced: { [key]: SAMPLE[key], newWordsPerDay: 10 } });
    await carryOver050(d.deps);
    expect((await d.deps.settings())[key]).toEqual(SAMPLE[key]);
    expect(d.saved.every((s) => !(key in s))).toBe(true);
  });
});
