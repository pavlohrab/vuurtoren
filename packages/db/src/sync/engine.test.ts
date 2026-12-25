/** Sync end to end: devices on one place, encrypted files, blobs, folding, a wrong passphrase. */
import { gzipSync } from "fflate";
import { argon2id } from "hash-wasm";
import { describe, expect, it } from "vitest";
import { defaultProfile } from "@app/core";
import { toBase64 } from "../base64.js";
import { createNodeDriver } from "../node.js";
import { type ImportResult, type VuurtorenRepository, createRepository } from "../repository.js";
import type { SyncEvent } from "../types.js";
import {
  SealedFileError,
  type SyncKey,
  type VaultFile,
  WrongPassphraseError,
  createVault,
  hiddenName,
  keyFromRaw,
  parseRecovery,
  seal,
  unseal,
} from "./crypto.js";
import {
  NoVaultError,
  OtherDataError,
  VAULT_PATH,
  changeVaultPassphrase,
  holdsVuurtorenData,
  listDevices,
  openVault,
  renewRecoveryKey,
  seedSyncData,
  syncOnce,
  toImport,
  writeVault,
} from "./engine.js";
import { LIGHT_ARGON2, memoryStore } from "../testing.js";
import { type PlaceKind, placeName } from "./place.js";
import type { SyncStore } from "./store.js";

const T0 = Date.UTC(2026, 10, 1, 12);
const PASS = "lange zinnen lezen";

async function device(id: string, start: number) {
  let t = start;
  return createRepository(await createNodeDriver(), { deviceId: id, now: () => t++ });
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe("sync engine", () => {
  it("carries changes, covers and device names between devices, encrypted", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const b = await device("bbbbbbbbbbbb", T0 + 1000);
    await expect(openVault(store, PASS, false)).rejects.toBeInstanceOf(NoVaultError);
    const keyA = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    await expect(openVault(store, "something else", false)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
    const keyB = (await openVault(store, PASS, false)).key;

    await a.append({
      type: "TextImported",
      textId: "t1",
      title: "De verloren fiets",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een oude man wijst naar de gracht.",
    });
    const cover = await a.putBlob(PNG, "image/png");
    await a.append({ type: "TextCoverSet", textId: "t1", blobId: cover });
    const first = await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    expect(first).toMatchObject({ sent: 2, received: 0 });

    // Nothing in the place is readable without the key.
    for (const [path, bytes] of store.files) {
      if (path === VAULT_PATH) continue;
      expect(new TextDecoder().decode(bytes)).not.toContain("gracht");
      expect(path).not.toContain(cover);
    }

    const got = await syncOnce(b, store, keyB, { deviceName: "Phone" });
    expect(got).toMatchObject({ sent: 0, received: 2 });
    expect((await b.listTexts()).map((t) => t.title)).toEqual(["De verloren fiets"]);
    expect((await b.getBlob(cover))?.bytes).toEqual(PNG);
    expect(got.devices!.map((d) => [d.name, d.self])).toEqual([
      ["Phone", true],
      ["Laptop", false],
    ]);

    // Back the other way; a second sync has nothing to do.
    await b.append({ type: "WordStateSet", lang: "nl", key: "gracht", state: "known" });
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    expect(await syncOnce(a, store, keyA, { deviceName: "Laptop" })).toMatchObject({
      sent: 0,
      received: 1,
    });
    expect((await a.word("nl", "gracht"))?.state).toBe("known");
    expect(await syncOnce(a, store, keyA, { deviceName: "Laptop" })).toMatchObject({
      sent: 0,
      received: 0,
    });
  });

  it("folds a device's many files into one base; a new device still gets everything", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const opts = { deviceName: "Laptop", testLimits: { segmentEvents: 2, foldAfter: 3 } };
    for (let i = 0; i < 10; i++) {
      await a.append({ type: "WordStateSet", lang: "nl", key: `w${i}`, state: "known" });
      if (i % 2 === 1) await syncOnce(a, store, key, opts);
    }
    const files = (await store.list("vuurtoren/devices/aaaaaaaaaaaa")).filter(
      (n) => n !== "device.kev",
    );
    expect(files.some((n) => n.endsWith(".base.kev"))).toBe(true);
    expect(files.length).toBeLessThanOrEqual(4);

    const c = await device("cccccccccccc", T0 + 99_000);
    expect(await syncOnce(c, store, key, { deviceName: "Tablet" })).toMatchObject({ received: 10 });
    expect((await c.word("nl", "w9"))?.state).toBe("known");
  });

  it("a device that joins never sends the profile the account's replaces, only the others", async () => {
    const store = memoryStore();
    const [a, b] = [await device("aaaaaaaaaaaa", T0), await device("bbbbbbbbbbbb", T0 + 60_000)];
    const { key } = await openVault(store, PASS, true, LIGHT_ARGON2);
    const profile = (lang: string, mode: "native" | "connected") => ({
      type: "LanguageProfileSet" as const,
      profile: defaultProfile(lang, [], mode),
    });
    await a.append(profile("nl", "connected"));
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    await b.append(profile("nl", "native"));
    await b.append(profile("de", "native"));
    expect(await syncOnce(b, store, key, { deviceName: "Phone" })).toMatchObject({
      sent: 1,
      received: 1,
    });
    expect((await b.exportEvents()).map((e) => e.event)).toEqual([profile("de", "native")]);
    expect((await b.languageProfile("nl"))?.mode).toBe("connected");
    // The same from the log alone.
    await b.rebuild();
    expect((await b.languageProfile("nl"))?.mode).toBe("connected");
    // Joined: from now on its own profile counts, also in new sync data.
    await b.append(profile("nl", "native"));
    const again = memoryStore();
    const other = await openVault(again, PASS, true, LIGHT_ARGON2);
    await syncOnce(a, again, other.key, { deviceName: "Laptop" });
    await syncOnce(b, again, other.key, { deviceName: "Phone" });
    await syncOnce(a, again, other.key, { deviceName: "Laptop" });
    for (const d of [a, b]) expect((await d.languageProfile("nl"))?.mode).toBe("native");
  });

  it("starts over when the place holds another vault", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    await a.append({ type: "WordStateSet", lang: "nl", key: "x", state: "known" });
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    expect((await syncOnce(a, store, key, { deviceName: "L" })).sent).toBe(1);
    // The place was emptied and set up again: everything goes up again.
    store.files.clear();
    const fresh = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    expect((await syncOnce(a, store, fresh, { deviceName: "L" })).sent).toBe(1);
    // The old key no longer opens it: to a device that has it, this is other sync data.
    await expect(syncOnce(a, store, key, { deviceName: "L" })).rejects.toBeInstanceOf(
      OtherDataError,
    );
  });

  it("ignores what a synced folder adds: markers, temporary files, conflict copies, late files", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const b = await device("bbbbbbbbbbbb", T0 + 1000);
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    await a.append({ type: "WordStateSet", lang: "nl", key: "x", state: "known" });
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    const junk = new Uint8Array([1, 2, 3]);
    await store.put(".stfolder/.keep", junk);
    await store.put("vuurtoren/devices/.stfolder", junk);
    const [seg] = (await store.list("vuurtoren/devices/aaaaaaaaaaaa")).filter(
      (n) => n.endsWith(".kev") && n !== "device.kev",
    );
    await store.put(`vuurtoren/devices/aaaaaaaaaaaa/.syncthing.${seg}.tmp`, junk);
    await store.put(
      `vuurtoren/devices/aaaaaaaaaaaa/${seg!.replace(".kev", ".sync-conflict-20261120-120000-ABCDEFG.kev")}`,
      junk,
    );
    const got = await syncOnce(b, store, key, { deviceName: "Phone" });
    expect(got.received).toBe(1);
    expect(got.devices!.map((d) => d.name)).toEqual(["Phone", "Laptop"]);
    // A segment listed before it has arrived (still being copied) comes next time.
    await a.append({ type: "WordStateSet", lang: "nl", key: "y", state: "known" });
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    const real = store.get.bind(store);
    store.get = async (path) =>
      path.endsWith(".kev") && !path.endsWith("device.kev") ? null : real(path);
    expect((await syncOnce(b, store, key, { deviceName: "Phone" })).received).toBe(0);
    store.get = real;
    expect((await syncOnce(b, store, key, { deviceName: "Phone" })).received).toBe(1);
  });

  it("reads the files after the cursor in order, a segment before a part that ends with it", () => {
    const id = (n: number) => `01J${String(n).padStart(23, "0")}`;
    const names = [
      `${id(1)}.kev`,
      `${id(2)}.base.kev`,
      `${id(2)}.kev`,
      `${id(3)}.kev`,
      "device.kev",
      "notes.txt",
    ];
    expect(toImport(names, "")).toEqual([
      `${id(1)}.kev`,
      `${id(2)}.kev`,
      `${id(2)}.base.kev`,
      `${id(3)}.kev`,
    ]);
    expect(toImport(names, id(2))).toEqual([`${id(3)}.kev`]);
  });
});

describe("sync crypto", () => {
  it("a cover whose download failed comes on a later sync, and counts as a change (reliability)", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const b = await device("bbbbbbbbbbbb", T0 + 1000);
    const keyA = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const keyB = (await openVault(store, PASS, false)).key;
    await a.append({
      type: "TextImported",
      textId: "t1",
      title: "De verloren fiets",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een oude man wijst naar de gracht.",
    });
    const cover = await a.putBlob(PNG, "image/png");
    await a.append({ type: "TextCoverSet", textId: "t1", blobId: cover });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });

    // The first download of the cover fails (the place doesn't answer).
    let failing = true;
    const flaky: SyncStore = {
      ...store,
      get: async (path) => {
        if (failing && path.includes("/blobs/")) throw new Error("network down");
        return store.get(path);
      },
    };
    await syncOnce(b, flaky, keyB, { deviceName: "Phone" });
    expect(await b.getBlob(cover)).toBeNull();

    failing = false;
    const later = await syncOnce(b, flaky, keyB, { deviceName: "Phone" });
    expect((await b.getBlob(cover))?.bytes).toEqual(PNG);
    expect(later.received).toBeGreaterThan(0);
  });

  it("a cover download the place refuses (its token was revoked) stops the sync", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const b = await device("bbbbbbbbbbbb", T0 + 1000);
    const keyA = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const keyB = (await openVault(store, PASS, false)).key;
    await a.append({
      type: "TextImported",
      textId: "t1",
      title: "De verloren fiets",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een oude man wijst naar de gracht.",
    });
    const cover = await a.putBlob(PNG, "image/png");
    await a.append({ type: "TextCoverSet", textId: "t1", blobId: cover });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });

    const revoked: SyncStore = {
      ...store,
      get: async (path) => {
        if (path.includes("/blobs/")) {
          throw Object.assign(new Error("The server logged this device out."), { refused: true });
        }
        return store.get(path);
      },
    };
    await expect(syncOnce(b, revoked, keyB, { deviceName: "Phone" })).rejects.toThrow(
      "The server logged this device out.",
    );
  });

  it("seals and opens, names blobs without revealing them, refuses other keys", async () => {
    const { key, vault } = await createVault(PASS, LIGHT_ARGON2);
    expect(vault).toMatchObject({
      format: 2,
      locks: [{ kind: "passphrase", kdf: { name: "argon2id" } }, { kind: "recovery" }],
    });
    const sealed = await seal(key, new TextEncoder().encode("hallo"));
    expect(new TextDecoder().decode(await unseal(key, sealed))).toBe("hallo");
    const other = await keyFromRaw(new Uint8Array(64).fill(7));
    await expect(unseal(other, sealed)).rejects.toBeInstanceOf(SealedFileError);
    expect(await hiddenName(key, "abc")).toBe(await hiddenName(key, "abc"));
    expect(await hiddenName(key, "abc")).not.toBe(await hiddenName(other, "abc"));
    // The remembered key opens what the passphrase sealed.
    expect(new TextDecoder().decode(await unseal(await keyFromRaw(key.raw), sealed))).toBe("hallo");
    await expect(createVault("short")).rejects.toThrow(/8 characters/);
  });

  it("opens with the recovery key, written any way, and the passphrase changes without touching files", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const made = await openVault(store, PASS, true, LIGHT_ARGON2);
    expect(made.recoveryKey).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    await a.append({ type: "WordStateSet", lang: "nl", key: "x", state: "known" });
    await syncOnce(a, store, made.key, { deviceName: "Laptop" });
    const before = new Map(store.files);

    const sloppy = made.recoveryKey!.toLowerCase().replace(/-/g, " ");
    expect((await openVault(store, sloppy, false)).key.raw).toEqual(made.key.raw);

    await changeVaultPassphrase(store, made.key, "een nieuwe zin", LIGHT_ARGON2);
    await expect(openVault(store, PASS, false)).rejects.toBeInstanceOf(WrongPassphraseError);
    expect((await openVault(store, "een nieuwe zin", false)).key.raw).toEqual(made.key.raw);
    // The recovery key still works, no synced file changed, devices keep their key.
    expect((await openVault(store, made.recoveryKey!, false)).key.raw).toEqual(made.key.raw);
    for (const [path, bytes] of before)
      if (path !== VAULT_PATH) expect(store.files.get(path)).toEqual(bytes);
    expect(await syncOnce(a, store, made.key, { deviceName: "Laptop" })).toMatchObject({ sent: 0 });

    // A new recovery key: the old one stops working.
    const fresh = await renewRecoveryKey(store, made.key, LIGHT_ARGON2);
    await expect(openVault(store, made.recoveryKey!, false)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
    expect((await openVault(store, fresh, false)).key.raw).toEqual(made.key.raw);
    expect(parseRecovery("not a key")).toBeNull();
  });
});

const A = "aaaaaaaaaaaa";
const B = "bbbbbbbbbbbb";
const C = "cccccccccccc";
const dirOf = (id: string) => `vuurtoren/devices/${id}`;
const eventFiles = async (store: SyncStore, id: string) =>
  (await store.list(dirOf(id))).filter((n) => n !== "device.kev");

/** A store that counts what is asked of it. */
function counted(store: ReturnType<typeof memoryStore>) {
  const calls: string[] = [];
  const counting: SyncStore = {
    label: store.label,
    kind: store.kind,
    list: (dir) => (calls.push(`list ${dir}`), store.list(dir)),
    get: (path) => (calls.push(`get ${path}`), store.get(path)),
    put: (path, bytes) => (calls.push(`put ${path}`), store.put(path, bytes)),
    remove: (path) => (calls.push(`remove ${path}`), store.remove(path)),
  };
  return { calls, store: counting };
}

/** A file without a range, sealed with `path` or without one. */
async function rangelessFile(key: SyncKey, device: string, events: SyncEvent[], path?: string) {
  const json = new TextEncoder().encode(JSON.stringify({ format: 1, device, events }));
  return seal(key, gzipSync(json), path);
}

const mark = (repo: VuurtorenRepository, key: string) =>
  repo.append({ type: "WordStateSet", lang: "nl", key, state: "known" });

describe("sync engine, when things go wrong", () => {
  it("brings in many files with one replay", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    const b = await device(B, T0 + 50_000);
    for (let i = 0; i < 4; i++) await mark(a, `a${i}`);
    await syncOnce(a, store, key, { deviceName: "Laptop", testLimits: { segmentEvents: 1 } });
    expect(await eventFiles(store, A)).toHaveLength(4);
    // B's own change is newer than all of A's: A's events land before the log's end.
    await b.append({ type: "WordStateSet", lang: "nl", key: "a0", state: "learning" });
    const results: ImportResult[] = [];
    const real = b.importEvents.bind(b);
    b.importEvents = async (events, opts) => {
      const r = await real(events, opts);
      results.push(r);
      return r;
    };
    const got = await syncOnce(b, store, key, { deviceName: "Phone" });
    expect(got).toMatchObject({ received: 4, rebuilt: true });
    expect(results.filter((r) => r.rebuilt)).toHaveLength(1);
    expect((await b.word("nl", "a0"))?.state).toBe("learning");
    expect((await b.word("nl", "a3"))?.state).toBe("known");
  });

  it("caps segments by size", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    for (let i = 0; i < 5; i++) {
      await a.append({
        type: "TextImported",
        textId: `t${i}`,
        title: `Tekst ${i}`,
        lang: "nl",
        source: { kind: "paste" },
        content: "Een zin over de gracht. ".repeat(100),
      });
    }
    await syncOnce(a, store, key, { deviceName: "Laptop", testLimits: { segmentBytes: 5000 } });
    expect((await eventFiles(store, A)).length).toBeGreaterThanOrEqual(3);
    const b = await device(B, T0 + 50_000);
    expect(await syncOnce(b, store, key, { deviceName: "Phone" })).toMatchObject({ received: 5 });
  });

  it("an error of the place while tidying up is passed on, unless it may not remove there", async () => {
    const store = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const { key } = await openVault(store, PASS, true, LIGHT_ARGON2);
    const run = async (over: Partial<SyncStore>) => {
      for (let i = 0; i < 4; i++) {
        await a.append({ type: "WordStateSet", lang: "nl", key: `w${i}`, state: "known" });
        await syncOnce(a, { ...store, ...over }, key, {
          deviceName: "Laptop",
          testLimits: { foldAfter: 2 },
        });
      }
    };
    const refuse = (mark: object) => () => Promise.reject(Object.assign(new Error("No."), mark));
    let asked = 0;
    await run({ remove: () => (asked++, refuse({ forbidden: true })()) });
    // The first refusal ends the removing, at each of the two times it tidied.
    expect(asked).toBeLessThanOrEqual(2);
    expect(asked).toBeGreaterThan(0);
    await expect(run({ remove: refuse({}) })).rejects.toThrow("No.");
    await expect(run({ remove: refuse({ refused: true }) })).rejects.toThrow("No.");
    // A place that lets nothing be written says so too.
    await expect(
      run({
        put: (p, bytes) =>
          p.endsWith(".base.kev") ? refuse({ forbidden: true })() : store.put(p, bytes),
      }),
    ).rejects.toThrow("No.");
  });

  it("folds only what is new; a device that keeps up never downloads a folded part", async () => {
    const base = memoryStore();
    const { store, calls } = counted(base);
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    const b = await device(B, T0 + 500_000);
    const opts = { deviceName: "Laptop", testLimits: { foldAfter: 3, baseBytes: 1 } };
    const early = new Map<string, Uint8Array>();
    for (let i = 0; i < 12; i++) {
      await mark(a, `w${i}`);
      await syncOnce(a, store, key, opts);
      await syncOnce(b, store, key, { deviceName: "Phone" });
      if (i === 5) {
        for (const n of await eventFiles(base, A)) {
          if (n.endsWith(".base.kev")) early.set(n, base.files.get(`${dirOf(A)}/${n}`)!);
        }
      }
    }
    // The first fold's parts are still there, unchanged: later folds added to them.
    expect(early.size).toBeGreaterThan(0);
    for (const [n, bytes] of early) expect(base.files.get(`${dirOf(A)}/${n}`)).toEqual(bytes);
    const segs = (await eventFiles(base, A)).filter((n) => !n.endsWith(".base.kev"));
    expect(segs.length).toBeLessThanOrEqual(4);
    const partReads = calls.filter(
      (c) => c.startsWith(`get ${dirOf(A)}`) && c.endsWith(".base.kev"),
    );
    expect(partReads).toEqual([]);
    expect((await b.word("nl", "w11"))?.state).toBe("known");
    // A new device reads the parts and the segments after them.
    const c = await device(C, T0 + 900_000);
    expect(await syncOnce(c, base, key, { deviceName: "Tablet" })).toMatchObject({ received: 12 });
  });

  it("leaves out a file that does not open for an hour, and goes on", async () => {
    const store = memoryStore();
    let t = T0 + 60_000;
    const later = { deviceName: "Phone", now: () => t };
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    const c = await device(C, T0 + 1);
    await mark(a, "eerste");
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    await mark(a, "tweede");
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    await mark(c, "derde");
    await syncOnce(c, store, key, { deviceName: "Tablet" });
    const [first] = await eventFiles(store, A);
    const path = `${dirOf(A)}/${first}`;
    store.files.set(path, new TextEncoder().encode("KSY2 this is not what was written"));

    const b = await device(B, T0 + 50_000);
    for (const wait of [0, 59 * 60_000]) {
      t += wait;
      const r = await syncOnce(b, store, key, later);
      // The other device's changes still come.
      expect(r.received).toBe(wait === 0 ? 1 : 0);
      expect(r.problems).toEqual([expect.objectContaining({ what: path, leftOut: false })]);
    }
    t += 2 * 60_000;
    const r = await syncOnce(b, store, key, later);
    expect(r.problems).toEqual([expect.objectContaining({ what: path, leftOut: true })]);
    expect(r.received).toBe(1);
    expect((await b.word("nl", "tweede"))?.state).toBe("known");
    expect(await b.word("nl", "eerste")).toBeNull();
    expect(await b.syncState()).toMatchObject({ problems: [{ what: path, leftOut: true }] });
    expect((await syncOnce(b, store, key, later)).problems).toEqual([]);
  });

  it("binds files to their path, and opens only files with their range", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    const b = await device(B, T0 + 50_000);
    await mark(a, "eerste");
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    expect(await syncOnce(b, store, key, { deviceName: "Phone" })).toMatchObject({ received: 1 });

    // A file copied into another device's folder does not open there.
    const [name] = await eventFiles(store, A);
    await store.put(`${dirOf(C)}/${name}`, (await store.get(`${dirOf(A)}/${name}`))!);
    const r = await syncOnce(b, store, key, { deviceName: "Phone" });
    expect(r.problems).toEqual([
      expect.objectContaining({
        what: `${dirOf(C)}/${name}`,
        error: expect.stringMatching(/moved/),
      }),
    ]);

    // A file sealed without its path, or without a range, is not a sync file.
    const D = "dddddddddddd";
    const d = await device(D, T0 + 2);
    await mark(d, "vierde");
    const events = await d.exportEvents();
    const unbound = `${dirOf(D)}/${events[0]!.id}.kev`;
    await store.put(unbound, await rangelessFile(key, D, events));
    const E = "eeeeeeeeeeee";
    const rangeless = `${dirOf(E)}/${events[0]!.id}.kev`;
    await store.put(rangeless, await rangelessFile(key, E, events, rangeless));
    expect((await syncOnce(b, store, key, { deviceName: "Phone" })).problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ what: unbound, error: expect.stringMatching(/not a Vuurtoren/) }),
        expect.objectContaining({ what: rangeless, error: expect.stringMatching(/damaged/) }),
      ]),
    );
    expect(await b.word("nl", "vierde")).toBeNull();
  });

  it("reads the devices' names only when something came in or went out, or hourly", async () => {
    const { store, calls } = counted(memoryStore());
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    let t = T0;
    const opts = { deviceName: "Laptop", now: () => t };
    await mark(a, "eerste");
    expect((await syncOnce(a, store, key, opts)).devices).toHaveLength(1);
    const reads = () => calls.filter((c) => c.endsWith("/device.kev") && c.startsWith("get"));
    const before = reads().length;
    expect((await syncOnce(a, store, key, opts)).devices).toBeNull();
    expect(reads()).toHaveLength(before);
    t += 3_600_000;
    expect((await syncOnce(a, store, key, opts)).devices).toHaveLength(1);
  });

  it("refuses a file that unpacks to more than it may", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const path = `${dirOf(A)}/01JAAAAAAAAAAAAAAAAAAAAAAA.kev`;
    await store.put(path, await seal(key, gzipSync(new Uint8Array(70 * 1024 * 1024)), path));
    const b = await device(B, T0 + 50_000);
    expect((await syncOnce(b, store, key, { deviceName: "Phone" })).problems).toEqual([
      expect.objectContaining({ what: path, error: expect.stringMatching(/more than/) }),
    ]);
  });

  it("waits for a file that has not arrived before taking the ones after it", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    await mark(a, "eerste");
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    await mark(a, "tweede");
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    const [first] = await eventFiles(store, A);
    const path = `${dirOf(A)}/${first}`;
    const bytes = (await store.get(path))!;
    await store.remove(path);
    const b = await device(B, T0 + 50_000);
    expect((await syncOnce(b, store, key, { deviceName: "Phone" })).received).toBe(0);
    await store.put(path, bytes);
    expect((await syncOnce(b, store, key, { deviceName: "Phone" })).received).toBe(2);
    expect(await b.syncState()).toMatchObject({ retries: {} });
  });

  it("writes its name when it sent something or an hour passed; lists blobs only when needed", async () => {
    const { store, calls } = counted(memoryStore());
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    let t = T0;
    const opts = { deviceName: "L".repeat(500), now: () => t };
    await a.append({
      type: "TextImported",
      textId: "t1",
      title: "Fiets",
      lang: "nl",
      source: { kind: "paste" },
      content: "Een fiets.",
    });
    const cover = await a.putBlob(PNG, "image/png");
    await a.append({ type: "TextCoverSet", textId: "t1", blobId: cover });
    await syncOnce(a, store, key, opts);
    const named = () => calls.filter((c) => c === `put ${dirOf(A)}/device.kev`).length;
    const blobLists = () => calls.filter((c) => c === "list vuurtoren/blobs").length;
    expect([named(), blobLists()]).toEqual([1, 1]);
    await syncOnce(a, store, key, opts);
    expect(named()).toBe(1);
    // The same cover again: known to be there, so blobs are not listed.
    await a.append({ type: "TextCoverSet", textId: "t1", blobId: cover });
    await syncOnce(a, store, key, opts);
    expect([named(), blobLists()]).toEqual([2, 1]);
    t += 2 * 3_600_000;
    await syncOnce(a, store, key, opts);
    expect(named()).toBe(3);
    // Names stay short.
    const [self] = await listDevices(store, key, A);
    expect(self!.name).toHaveLength(64);
  });

  it("a reinstalled phone replaces its old self: the old one stays in the place, unlisted", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const old = await device(A, T0);
    await syncOnce(old, store, key, { deviceName: "Pixel" });
    const again = await device(B, T0 + 60_000);
    await syncOnce(again, store, key, { deviceName: "Pixel" });
    expect((await listDevices(store, key, B)).map((d) => d.name)).toEqual(["Pixel", "Pixel"]);
    const r = await syncOnce(again, store, key, { deviceName: "Pixel", replaces: [A] });
    expect(r.devices?.map((d) => d.id)).toEqual([B]);
    expect((await listDevices(store, key, A)).map((d) => d.id)).toEqual([A, B]);
    expect((await listDevices(store, key, "C".repeat(26))).map((d) => d.id)).toEqual([B]);
  });

  it("asks only for blobs with a real id", async () => {
    const store = memoryStore();
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const a = await device(A, T0);
    await a.append({ type: "TextCoverSet", textId: "t1", blobId: "../../vault.json" });
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    const b = await device(B, T0 + 50_000);
    expect(await syncOnce(b, store, key, { deviceName: "Phone" })).toMatchObject({ received: 1 });
    expect(await b.syncState()).toMatchObject({ missing: {} });
  });
});

describe("sync vault", () => {
  it("refuses a vault.json that asks too much or is not one", async () => {
    const store = memoryStore();
    const { vault } = await createVault(PASS, LIGHT_ARGON2);
    const put = (v: unknown) => store.put(VAULT_PATH, new TextEncoder().encode(JSON.stringify(v)));
    const v2 = vault as Extract<VaultFile, { format: 2 }>;
    await put({
      ...v2,
      locks: v2.locks.map((l) => ({ ...l, kdf: { ...l.kdf, memoryKiB: 4_000_000_000 } })),
    });
    await expect(openVault(store, PASS, false)).rejects.toThrow(/cannot use/);
    await put({
      format: 1,
      kdf: { name: "PBKDF2-SHA256", iterations: 1e9, salt: "AAAA" },
      check: "AAAA",
    });
    await expect(openVault(store, PASS, false)).rejects.toThrow(/cannot use/);
    await store.put(VAULT_PATH, new TextEncoder().encode("not json"));
    await expect(openVault(store, PASS, false)).rejects.toThrow(/cannot use/);
    await put({ format: 3 });
    await expect(openVault(store, PASS, false)).rejects.toThrow(/newer Vuurtoren/);
  });

  it("never mixes up a passphrase and a recovery key", async () => {
    const odd = "abcd efgh jkmn pqrs tvwx yz01 2345 6789";
    await expect(createVault(odd, LIGHT_ARGON2)).rejects.toThrow(/recovery key/);
    // A vault from before such passphrases were refused: its passphrase lock opens with it.
    const made = await createVault(PASS, LIGHT_ARGON2);
    const vault = made.vault as Extract<VaultFile, { format: 2 }>;
    const salt = new Uint8Array(16).fill(5);
    const lockKey = await keyFromRaw(
      await argon2id({
        password: odd,
        salt,
        parallelism: 1,
        iterations: 1,
        memorySize: 64,
        hashLength: 64,
        outputType: "binary",
      }),
    );
    const locks = [
      {
        kind: "passphrase",
        kdf: { name: "argon2id", salt: toBase64(salt), ...LIGHT_ARGON2 },
        sealed: toBase64(await seal(lockKey, made.key.raw)),
      },
      ...vault.locks.filter((l) => l.kind === "recovery"),
    ];
    const store = memoryStore();
    await store.put(VAULT_PATH, new TextEncoder().encode(JSON.stringify({ ...vault, locks })));
    expect((await openVault(store, odd, false)).key.raw).toEqual(made.key.raw);
    expect((await openVault(store, made.recoveryKey, false)).key.raw).toEqual(made.key.raw);
  });

  it("takes the passphrase without the spaces around it", async () => {
    const store = memoryStore();
    const made = await openVault(store, `  ${PASS} `, true, LIGHT_ARGON2);
    expect((await openVault(store, PASS, false)).key.raw).toEqual(made.key.raw);
    expect((await openVault(store, `${PASS}\n`, false)).key.raw).toEqual(made.key.raw);
  });

  it("starting sync again (SY-R): a clean device gets every device's events; a rejoining one sends only what's new", async () => {
    const old = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const b = await device("bbbbbbbbbbbb", T0 + 1000);
    const c = await device("cccccccccccc", T0 + 2000);
    const keyOld = (await openVault(old, PASS, true, LIGHT_ARGON2)).key;
    const text = (r: VuurtorenRepository, id: string) =>
      r.append({
        type: "TextImported",
        textId: id,
        title: id,
        lang: "nl",
        source: { kind: "paste" },
        content: `Tekst ${id}.`,
      });
    await text(a, "ta");
    const cover = await b.putBlob(PNG, "image/png");
    await text(b, "tb");
    await b.append({ type: "TextCoverSet", textId: "tb", blobId: cover });
    await text(c, "tc");
    for (const [r, name] of [
      [a, "Laptop"],
      [b, "Phone"],
      [c, "Tablet"],
    ] as const)
      await syncOnce(r, old, keyOld, { deviceName: name });
    await syncOnce(a, old, keyOld, { deviceName: "Laptop" });
    // B keeps working without syncing: A never sees this one.
    await text(b, "tb2");

    // A starts again on a new place (the old one moved aside) with a new passphrase.
    const fresh = memoryStore();
    const keyNew = (await openVault(fresh, "nieuwe zinnen lezen", true, LIGHT_ARGON2)).key;
    const names = Object.fromEntries(
      (await listDevices(old, keyOld, a.deviceId)).map((d) => [d.id, d.name]),
    );
    const seeded = await seedSyncData(a, fresh, keyNew, { names });
    expect(seeded.devices).toBe(3);
    // A's own sync goes on from there: nothing to send again, nothing to receive.
    expect(await syncOnce(a, fresh, keyNew, { deviceName: "Laptop" })).toMatchObject({
      sent: 0,
      received: 0,
    });

    // A clean device gets the whole library, the cover too, and every device's events.
    const d = await device("dddddddddddd", T0 + 5000);
    const keyD = (await openVault(fresh, "nieuwe zinnen lezen", false)).key;
    await syncOnce(d, fresh, keyD, { deviceName: "New phone" });
    expect((await d.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tb", "tc"]);
    expect((await d.getBlob(cover))?.bytes).toEqual(PNG);
    for (const dev of [a, b, c].map((r) => r.deviceId))
      expect((await d.exportEvents("", 10_000, dev)).length).toBe(
        (await a.exportEvents("", 10_000, dev)).length,
      );
    expect((await listDevices(fresh, keyD, d.deviceId)).map((x) => x.name).sort()).toEqual([
      "Laptop",
      "New phone",
      "Phone",
      "Tablet",
    ]);

    // With its old key, B is told what happened, not that a passphrase is wrong.
    await expect(syncOnce(b, fresh, keyOld, { deviceName: "Phone" })).rejects.toThrow(
      / now holds different sync data\.$/,
    );
    // B joins with the new passphrase: only its unsent change goes up, after what A wrote.
    const before = (await fresh.list("vuurtoren/devices/bbbbbbbbbbbb")).length;
    const keyB = (await openVault(fresh, "nieuwe zinnen lezen", false)).key;
    expect(await syncOnce(b, fresh, keyB, { deviceName: "Phone" })).toMatchObject({ sent: 1 });
    expect((await fresh.list("vuurtoren/devices/bbbbbbbbbbbb")).length).toBe(before + 1);
    await syncOnce(d, fresh, keyD, { deviceName: "New phone" });
    expect((await d.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tb", "tb2", "tc"]);
    // C was offline: joining later it has nothing new to send and gets B's change.
    const keyC = (await openVault(fresh, "nieuwe zinnen lezen", false)).key;
    expect(await syncOnce(c, fresh, keyC, { deviceName: "Tablet" })).toMatchObject({ sent: 0 });
    expect((await c.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tb", "tb2", "tc"]);
  });
});

/** A place that records every write, and refuses folders a token does not own, as a server does. */
function guarded(owner: string | null) {
  const store = memoryStore("Memory", "server");
  const writes: string[] = [];
  let mine: string | null = owner;
  const put = store.put.bind(store);
  store.put = async (path, bytes) => {
    const dev = /^vuurtoren\/devices\/([^/]+)\//.exec(path)?.[1];
    if (dev && owner !== null) {
      mine ??= dev;
      if (dev !== mine)
        throw Object.assign(new Error("This phone may only change its own folder."), {
          forbidden: true,
        });
    }
    writes.push(path);
    await put(path, bytes);
  };
  return { store, writes };
}

describe("Start fills the place with everything this device holds", () => {
  const text = (r: VuurtorenRepository, id: string) =>
    r.append({
      type: "TextImported",
      textId: id,
      title: id,
      lang: "nl",
      source: { kind: "paste" },
      content: `Tekst ${id}.`,
    });
  /** A and C synced in an old place; C then worked on without syncing. */
  async function twoDevices() {
    const old = memoryStore();
    const a = await device("aaaaaaaaaaaa", T0);
    const c = await device("cccccccccccc", T0 + 2000);
    const keyOld = (await openVault(old, PASS, true, LIGHT_ARGON2)).key;
    await text(a, "ta");
    await text(c, "tc");
    await c.append({ type: "WordStateSet", lang: "nl", key: "gracht", state: "known" });
    await syncOnce(c, old, keyOld, { deviceName: "Tablet" });
    await syncOnce(a, old, keyOld, { deviceName: "Laptop" });
    await text(c, "tc2");
    return { a, c };
  }

  it("writes its own folder first, and other devices' folders without naming them", async () => {
    const { a } = await twoDevices();
    const { store, writes } = guarded(null);
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const r = await seedSyncData(a, store, key, { deviceName: "Laptop", announceOthers: false });
    expect(r).toMatchObject({ devices: 2, events: 3 });
    expect(writes.find((w) => w.includes("/devices/"))).toBe(
      "vuurtoren/devices/aaaaaaaaaaaa/device.kev",
    );
    expect(writes.filter((w) => w.startsWith("vuurtoren/devices/cccccccccccc/"))).toHaveLength(1);
    expect(store.files.has("vuurtoren/devices/cccccccccccc/device.kev")).toBe(false);

    // A new device gets C's text and word; only the devices that sync here are listed.
    const d = await device("dddddddddddd", T0 + 5000);
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    const got = await syncOnce(d, store, key, { deviceName: "New phone" });
    expect((await d.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tc"]);
    expect((await d.word("nl", "gracht"))?.state).toBe("known");
    expect(got.devices!.map((x) => x.name)).toEqual(["New phone", "Laptop"]);
  });

  it("a place that lets it write only its own folder still starts, with its own data", async () => {
    const { a } = await twoDevices();
    const { store, writes } = guarded("aaaaaaaaaaaa");
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    const r = await seedSyncData(a, store, key, { deviceName: "Laptop", announceOthers: false });
    expect(r).toMatchObject({ devices: 1, events: 1 });
    expect(writes.some((w) => w.includes("cccccccccccc"))).toBe(false);
    expect(await syncOnce(a, store, key, { deviceName: "Laptop" })).toMatchObject({ sent: 0 });
    // Its own folder refused is no folder of another device: Start fails.
    const other = guarded("zzzzzzzzzzzz");
    const keyZ = (await openVault(other.store, PASS, true, LIGHT_ARGON2)).key;
    await expect(seedSyncData(a, other.store, keyZ, { deviceName: "Laptop" })).rejects.toThrow(
      "This phone may only change its own folder.",
    );
  });

  it("the device that did not join joins later: nothing lost, nothing doubled, no file of A replaced", async () => {
    const { a, c } = await twoDevices();
    const store = memoryStore("Memory", "server");
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    await seedSyncData(a, store, key, { deviceName: "Laptop", announceOthers: false });
    await syncOnce(a, store, key, { deviceName: "Laptop" });
    const byA = new Map([...store.files].filter(([p]) => p.includes("/devices/")));

    // C joins with unsent work: only that goes up, and A's files stay as A wrote them.
    expect(await syncOnce(c, store, key, { deviceName: "Tablet" })).toMatchObject({ sent: 1 });
    for (const [path, bytes] of byA) expect(store.files.get(path), path).toEqual(bytes);
    expect(await syncOnce(a, store, key, { deviceName: "Laptop" })).toMatchObject({
      received: 1,
    });
    expect((await a.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tc", "tc2"]);
    expect((await a.exportEvents("", 100, c.deviceId)).length).toBe(3);
    const d = await device("dddddddddddd", T0 + 5000);
    await syncOnce(d, store, key, { deviceName: "New phone" });
    expect((await d.exportEvents("", 100, c.deviceId)).length).toBe(3);
    expect((await d.listTexts()).map((t) => t.title).sort()).toEqual(["ta", "tc", "tc2"]);
  });

  it("a restored backup starts with the events it holds under its old device id", async () => {
    // A restored backup keeps the events it had sent under the old id (backup.ts).
    const old = memoryStore();
    const keyOld = (await openVault(old, PASS, true, LIGHT_ARGON2)).key;
    const before = await device("oldoldoldold", T0);
    await text(before, "t-old");
    await syncOnce(before, old, keyOld, { deviceName: "Laptop" });
    const restored = await device("newnewnewnew", T0 + 3000);
    await restored.importEvents(await before.exportEvents());
    await text(restored, "t-new");

    const store = memoryStore("Memory", "server");
    const key = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
    await seedSyncData(restored, store, key, { deviceName: "Laptop", announceOthers: false });
    await syncOnce(restored, store, key, { deviceName: "Laptop" });
    const d = await device("dddddddddddd", T0 + 5000);
    await syncOnce(d, store, key, { deviceName: "New phone" });
    expect((await d.listTexts()).map((t) => t.title).sort()).toEqual(["t-new", "t-old"]);
  });
});

/**
 * The vault is written one way, the app's (create, then read back), so these tests check what the
 * app runs.
 */
describe("writing the vault", () => {
  it("a new vault doesn't overwrite one another device made at the same moment", async () => {
    const store = memoryStore("Memory", "server");
    const theirs = await createVault("their passphrase", LIGHT_ARGON2);
    const racing: SyncStore = {
      ...store,
      async create(path, bytes) {
        // The other device's vault lands first.
        store.files.set(path, new TextEncoder().encode(JSON.stringify(theirs.vault)));
        void bytes;
        return false;
      },
    };
    await expect(openVault(racing, PASS, true, LIGHT_ARGON2)).rejects.toThrow(
      "Another device started sync data on this server at the same moment. Choose Join your synced data instead.",
    );
  });

  it("a place that doesn't keep the file says so", async () => {
    const store = memoryStore("Memory", "webdav");
    // A place that takes the write and keeps nothing.
    const forgetful: SyncStore = {
      ...store,
      async put() {},
      async get() {
        return null;
      },
    };
    const { vault } = await createVault(PASS, LIGHT_ARGON2);
    await expect(writeVault(forgetful, vault)).rejects.toThrow(
      /^The WebDAV address did not keep the file just written/,
    );
  });

  it("names the place whose data is gone or damaged", async () => {
    const store = memoryStore("Memory", "computer");
    const a = await device(A, T0);
    const { key } = await openVault(store, PASS, true, LIGHT_ARGON2);
    store.files.set(VAULT_PATH, new TextEncoder().encode("{}"));
    await expect(syncOnce(a, store, key, { deviceName: "Laptop" })).rejects.toThrow(
      "Your computer holds sync data Vuurtoren cannot use. It may be damaged.",
    );
    store.files.delete(VAULT_PATH);
    await expect(syncOnce(a, store, key, { deviceName: "Laptop" })).rejects.toThrow(
      "Your computer no longer holds this device's sync data.",
    );
  });

  it("tells other sync data, or none, from a place that may still bring this device's data", async () => {
    const synced = async (kind: PlaceKind) => {
      const store = memoryStore("Memory", kind);
      const repo = await device(A, T0);
      const { key } = await openVault(store, PASS, true, LIGHT_ARGON2);
      await syncOnce(repo, store, key, { deviceName: "Laptop" });
      const fails = (place: SyncStore = store) =>
        syncOnce(repo, place, key, { deviceName: "Laptop" }).catch((e: unknown) => e);
      return { store, fails };
    };
    const other = await createVault("other passphrase", LIGHT_ARGON2);
    const theirs = new TextEncoder().encode(JSON.stringify(other.vault));

    for (const kind of ["server", "computer", "folder", "webdav"] as const) {
      const { store, fails } = await synced(kind);
      // A whole vault that this device's key does not open: other sync data, on any place.
      const mine = store.files.get(VAULT_PATH)!;
      store.files.set(VAULT_PATH, theirs);
      const different = await fails();
      expect(different, kind).toBeInstanceOf(OtherDataError);
      expect((different as Error).message).toBe(
        `${placeName(kind, "The")} now holds different sync data.`,
      );
      // Half a file is damaged or still being copied, not other data.
      store.files.set(VAULT_PATH, theirs.slice(0, 40));
      expect(await fails(), kind).not.toBeInstanceOf(OtherDataError);
      // No vault: only a server knows that it holds none. Files are copied into a folder by
      // another program, and WebDAV and a computer can serve such a folder.
      store.files.delete(VAULT_PATH);
      const gone = await fails();
      expect(gone, kind).toBeInstanceOf(Error);
      expect(gone instanceof OtherDataError, kind).toBe(kind === "server");
      store.files.set(VAULT_PATH, mine);
      expect(await fails(), kind).not.toBeInstanceOf(Error);
    }

    // "Not found" for every request comes from a proxy whose server is down, not from a server
    // without sync data: the list fails too.
    const { store, fails } = await synced("server");
    const proxy: SyncStore = {
      ...store,
      get: async () => null,
      list: async () => {
        throw new Error("Your server returned an error (404). Try again later.");
      },
    };
    const said = await fails(proxy);
    expect(said).not.toBeInstanceOf(OtherDataError);
    expect((said as Error).message).toBe("Your server returned an error (404). Try again later.");
    // The vault came back between the two requests.
    expect(await fails({ ...store, get: async () => null })).not.toBeInstanceOf(OtherDataError);
  });

  it("other sync data is told by this device's key, also when its first sync never finished", async () => {
    const store = memoryStore("Memory", "server");
    const repo = await device(A, T0);
    const first = await openVault(store, PASS, true, LIGHT_ARGON2);
    await syncOnce(repo, store, first.key, { deviceName: "Laptop" });
    const mine = store.files.get(VAULT_PATH)!;
    // Set up again with new data whose first sync did not finish, then the earlier data came back.
    store.files.clear();
    const second = await openVault(store, "nieuwe zinnen lezen", true, LIGHT_ARGON2);
    store.files.set(VAULT_PATH, mine);
    for (const r of [repo, await device("bbbbbbbbbbbb", T0)])
      await expect(syncOnce(r, store, second.key, { deviceName: "Laptop" })).rejects.toBeInstanceOf(
        OtherDataError,
      );
  });

  it("a passphrase change reads the vault back", async () => {
    const store = memoryStore();
    const { key } = await openVault(store, PASS, true, LIGHT_ARGON2);
    // Another device's change lands between the write and the read.
    const other = await createVault("other passphrase", LIGHT_ARGON2);
    const overwritten: SyncStore = {
      ...store,
      async put(path, bytes) {
        await store.put(path, bytes);
        store.files.set(path, new TextEncoder().encode(JSON.stringify(other.vault)));
      },
    };
    await expect(
      changeVaultPassphrase(overwritten, key, "new passphrase", LIGHT_ARGON2),
    ).rejects.toThrow();
  });

  it("holds Vuurtoren data: device folders or images without a vault", async () => {
    const store = memoryStore();
    expect(await holdsVuurtorenData(store)).toBe(false);
    store.files.set("vuurtoren/devices/phone/seg-1.kan", new Uint8Array([1]));
    expect(await holdsVuurtorenData(store)).toBe(true);
  });
});
