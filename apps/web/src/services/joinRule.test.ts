/**
 * S67, one join rule: a device that syncs for the first time takes the profile the account has.
 * Devices in memory, with the real sync and profile code.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { type VuurtorenRepository, toBase64 } from "@app/db";
import { createLiveNative } from "./liveNative.js";
import type { createLiveSync } from "./liveSync.js";
import { memoryStorage } from "./todayTestKit.js";
import { HOME, TOKEN, account, closeDevices } from "./twoDevices.test-util.js";
import { closeAll, collection, deckFile, fakeAnki, nodeSqlite } from "./wordsInTestKit.js";

const ANKI: LanguageProfile = {
  ...defaultProfile("nl", [{ deck: "Dutch::Core 2k", modelName: "Basic" }], "connected"),
  starterFrom: 3,
};
const OTHER_ANKI = defaultProfile("nl", [{ deck: "Nederlands" }], "connected");
const NATIVE = defaultProfile("nl");

afterEach(async () => {
  await closeDevices();
  await closeAll();
});

type Device = Awaited<ReturnType<ReturnType<typeof account>["device"]>>;
/** The app's own cards on a device, without a language server. */
function cardsOn(
  d: Device,
  clock: { t: number },
  during: { nlp?: () => Promise<void>; anki?: () => Promise<void> } = {},
) {
  return createLiveNative({
    repo: d.repo,
    storage: memoryStorage(),
    now: () => clock.t++,
    plan: async () => null,
    lang: async () => "nl",
    profile: async () => (await d.profile())!,
    saveProfile: d.save,
    anki: async () => {
      await during.anki?.();
      return fakeAnki(collection({})).client;
    },
    nlp: async () => {
      await during.nlp?.();
      throw new Error("No language server here");
    },
    changed: () => {},
    optimizer: () => Promise.reject(new Error("No optimizer here")),
    sqlite: nodeSqlite,
  }).services;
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

describe("a device that joins takes the account's minutes a day", () => {
  const KEY = "settings050.minutesPerDay";
  const choose = (d: Device, value: number) =>
    d.repo.append({ type: "SettingChanged", key: KEY, value });
  const all = (devices: Device[]) => Promise.all(devices.map((d) => d.repo.setting(KEY)));

  /** An account of a computer with `theirs` minutes, and a phone that chose 20 and then joins. */
  async function joining(theirs?: number) {
    const acc = account();
    const computer = await acc.device();
    await computer.save(NATIVE);
    if (theirs) await choose(computer, theirs);
    await computer.start();
    const phone = await acc.device();
    await phone.save(NATIVE);
    await choose(phone, 20);
    return { ...acc, computer, phone };
  }

  it("the minutes chosen before the join give way on every device", async () => {
    const { computer, phone, device, settle } = await joining(45);
    await phone.join();
    expect(await phone.repo.setting(KEY)).toBe(45);
    await settle(phone, computer);
    const tablet = await device();
    await tablet.join();
    expect(await all([phone, computer, tablet])).toEqual([45, 45, 45]);
  });

  it("a choice on the computer that it has not sent yet wins over the account's older one", async () => {
    const { computer, phone, settle } = await joining(45);
    await choose(computer, 30);
    await phone.join();
    await settle(phone, computer);
    expect(await all([phone, computer])).toEqual([30, 30]);
  });

  it("an account without minutes takes those of the person who joins", async () => {
    const { computer, phone, settle } = await joining();
    await phone.join();
    await settle(phone, computer);
    expect(await all([phone, computer])).toEqual([20, 20]);
  });

  it.each(["phone", "computer"] as const)("a later choice on the %s wins", async (which) => {
    const v = await joining(45);
    await v.phone.join();
    await v.settle(v.phone, v.computer);
    await choose(v[which], 30);
    await v.settle(v.phone, v.computer);
    expect(await all([v.phone, v.computer])).toEqual([30, 30]);
  });

  it("minutes chosen between leaving the sync and pairing again hold", async () => {
    const { computer, phone, settle } = await joining(45);
    await phone.join();
    await phone.sync.stopSync();
    await choose(phone, 30);
    await phone.join();
    await settle(phone, computer);
    expect(await all([phone, computer])).toEqual([30, 30]);
  });

  it("are held back while the file with the account's waits", async () => {
    const { computer, phone, files, settle } = await joining(45);
    const path = [...files.keys()].find((k) => /\/[0-9A-Z]{26}\.kev$/.test(k))!;
    const whole = files.get(path)!;
    files.set(path, whole.slice(0, 40));
    await phone.join();
    await computer.sync.syncNow();
    expect(await computer.repo.setting(KEY)).toBe(45);
    files.set(path, whole);
    await settle(phone, computer);
    expect(await all([phone, computer])).toEqual([45, 45]);
  });
});

describe("an account that has no profile (`noProfile`)", () => {
  const said = async (d: Device) => (await d.sync.syncStatus()).noProfile;

  it("is said once the join is done, and no more when another device's profile comes", async () => {
    const { device, settle } = account();
    const computer = await device();
    await computer.start();
    const phone = await device();
    expect(await said(phone)).toBeUndefined();
    await phone.join();
    expect(await said(phone)).toBe(true);
    await phone.sync.syncNow();
    expect(await said(phone)).toBe(true);
    await computer.save(ANKI);
    await settle(computer, phone);
    expect(await said(phone)).toBeUndefined();
  });

  it("is said of the first sync that brought everything in, also when its sending fails", async () => {
    const { device } = account();
    await (await device()).start();
    const phone = await device();
    await phone.save(NATIVE);
    phone.line.before = (method) => {
      if (method === "PUT") throw new TypeError("Failed to fetch");
    };
    expect((await phone.join()).error).not.toBeNull();
    delete phone.line.before;
    await phone.sync.syncNow();
    expect(await said(phone)).toBe(true);
  });

  it("is not said with a profile there, nor while a file of the account waits", async () => {
    const { files, device } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const path = [...files.keys()].find((k) => /\/[0-9A-Z]{26}\.kev$/.test(k))!;
    const whole = files.get(path)!;
    files.set(path, whole.slice(0, 40));
    const phone = await device();
    await phone.join();
    expect(await said(phone)).toBeUndefined();
    files.set(path, whole);
    await phone.sync.syncNow();
    expect(await phone.profile()).toEqual(ANKI);
    expect(await said(phone)).toBeUndefined();
  });
});

describe("a deck file imported while the join comes through (S67)", () => {
  it.each(["during the import", "between opening the file and Import"] as const)(
    "%s: the computer's words stay in Anki and the cards are kept",
    async (when) => {
      const file = await deckFile(collection({ kat: 2, hond: 2 }));
      const { device, settle, clock } = account();
      const computer = await device();
      await computer.save(ANKI);
      await computer.start();
      const phone = await device();
      await phone.save(NATIVE);
      let joined = false;
      const join = async () => {
        if (joined) return;
        joined = true;
        await phone.join();
      };
      const live = cardsOn(phone, clock, when === "during the import" ? { nlp: join } : {});
      const { token, decks } = await live.openPackage(file);
      if (when === "between opening the file and Import") await join();
      await live.importPackage(
        token,
        decks.map((d) => d.name),
      );
      expect(joined).toBe(true);
      await settle(phone, computer);
      expect(await phone.profile()).toEqual(ANKI);
      expect(await computer.profile()).toEqual(ANKI);
      expect((await computer.repo.nativeStats("nl")).cards).toBe(2);
    },
  );
});

describe("a device that looked for a profile before it joined", () => {
  it("has the account's as soon as it is there, before the first sync has ended", async () => {
    const { device } = account();
    const computer = await device();
    await computer.save(ANKI);
    await computer.start();
    const second = await device();
    // What the first visit reads at its start, and keeps.
    expect(await second.profile()).toBeNull();
    const seen: (LanguageProfile | null)[] = [];
    second.line.before = async (method) => {
      if (method === "PUT") seen.push(await second.profile());
    };
    await second.join();
    expect(seen.at(-1)).toEqual(ANKI);
  });
});

describe("a move to Anki that another device's change comes into", () => {
  it("keeps that change in the profile", async () => {
    const { device, settle, clock } = account();
    const computer = await device();
    await computer.save(NATIVE);
    await computer.start();
    const phone = await device();
    await phone.join();
    const elsewhere = { ...NATIVE.destinations, default: "Elders" };
    const live = cardsOn(computer, clock, {
      anki: async () => {
        await phone.save({ ...NATIVE, destinations: elsewhere });
        await settle(phone, computer);
      },
    });
    await live.moveToAnki(false);
    expect(await computer.profile()).toMatchObject({ mode: "connected", destinations: elsewhere });
  });
});
