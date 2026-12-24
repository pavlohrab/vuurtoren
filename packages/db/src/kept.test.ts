/** What was asked just before the page went is in the data after the next start. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type LanguageProfile,
  answerCard,
  defaultProfile,
} from "@app/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareImported } from "./backup.js";
import { DatabaseTerminatedError } from "./driver-core.js";
import type { KeptStore } from "./kept.js";
import { createNodeDriver, createNodeSyncDb } from "./node.js";
import { createRepository } from "./repository.js";
import type { AppEvent, SqlDriver } from "./types.js";

const T0 = Date.UTC(2026, 11, 1, 12);
let dir: string;
let file: string;
let t: number;
const now = () => t++;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kept-"));
  file = join(dir, "a.sqlite");
  t = T0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function memory(): KeptStore & { acts: Map<string, string> } {
  const acts = new Map<string, string>();
  return {
    acts,
    keep: (id, act) => void acts.set(id, act),
    drop: (id) => void acts.delete(id),
    all: () => [...acts].sort(([a], [b]) => (a < b ? -1 : 1)),
  };
}

/** One page over the file. `leave` lets go of the database: nothing it sends arrives after that. */
async function page(kept: KeptStore, wrap: (d: SqlDriver) => SqlDriver = (d) => d) {
  const raw = await createNodeDriver(file);
  let gone = false;
  const exec: SqlDriver["exec"] = (sql, params) =>
    gone ? Promise.reject(new DatabaseTerminatedError()) : raw.exec(sql, params);
  const driver = wrap({
    ...raw,
    exec,
    async transaction(fn) {
      await exec("BEGIN IMMEDIATE");
      try {
        const done = await fn();
        await exec("COMMIT");
        return done;
      } catch (e) {
        await exec("ROLLBACK").catch(() => undefined);
        throw e;
      }
    },
  });
  const repo = await createRepository(driver, { now, kept });
  return {
    repo,
    leave: async () => {
      gone = true;
      await raw.close();
    },
  };
}

const setting = (key: string, value: unknown): AppEvent => ({ type: "SettingChanged", key, value });
const known = (key: string): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state: "known",
});

/** `events` asked for and the page gone before any of it was written. */
async function lost(kept: KeptStore, ...acts: AppEvent[][]) {
  const p = await page(kept);
  const asked = acts.map((act) => p.repo.appendAll(act));
  await p.leave();
  for (const a of asked) await expect(a).rejects.toThrow(DatabaseTerminatedError);
}

describe("saves kept until they are in the data", () => {
  it("writes them at the next start with the id and time they had", async () => {
    const kept = memory();
    await lost(kept, [known("huis"), setting("a", 1)], [setting("b", 2)]);
    const were = [...kept.acts.values()].flatMap((a) => JSON.parse(a) as { id: string }[]);
    expect(were).toHaveLength(3);
    t += 60_000;

    const { repo } = await page(kept);
    expect(kept.acts.size).toBe(0);
    expect(await repo.exportEvents()).toEqual(were);
    expect((await repo.word("nl", "huis"))?.state).toBe("known");
    expect(await repo.setting("b")).toBe(2);
    await repo.close();
  });

  it("is empty after a save, and an act already in the data is not written twice", async () => {
    const kept = memory();
    const p = await page(kept);
    const saved = p.repo.append(known("huis"));
    const copy = kept.all();
    expect(copy).toHaveLength(1);
    await saved;
    expect(kept.acts.size).toBe(0);
    await p.leave();
    // The page went between COMMIT and the end of the save.
    for (const [id, act] of copy) kept.keep(id, act);
    const { repo } = await page(kept);
    expect(await repo.eventCount()).toBe(1);
    expect(kept.acts.size).toBe(0);
    await repo.close();
  });

  it("gives an answer the schedule it would have had", async () => {
    const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
    const schedule = answerCard(undefined, 3, T0, ctx);
    const add: AppEvent = {
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [
        {
          id: "vuurtoren-word",
          name: "Vuurtoren Word",
          kind: "standard",
          fields: ["Word", "Gloss"],
          templates: [{ name: "R", front: "{{Word}}", back: "{{Gloss}}" }],
          css: "",
          vocab: { word: "Word", gloss: "Gloss" },
        },
      ],
      decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
      notes: [
        { id: 1, notetypeId: "vuurtoren-word", fields: ["huis", "house"], tags: [], key: "huis" },
      ],
      cards: [{ id: 2, noteId: 1, ord: 0, deck: "Dutch", position: 0 }],
    };
    const answer: AppEvent = {
      type: "CardReviewed",
      lang: "nl",
      cardId: 2,
      rating: 3,
      at: T0,
      durationMs: 5,
      schedule,
    };
    const kept = memory();
    const first = await page(kept);
    await first.repo.append(add);
    await first.leave();
    await lost(kept, [answer]);
    const next = await page(kept);
    expect((await next.repo.nativeCard("nl", 2))?.card.schedule).toMatchObject(schedule);

    // An Undo that was asked for is made too, also when both were lost.
    const [review] = (await next.repo.events()).filter((e) => e.event.type === "CardReviewed");
    await next.leave();
    await lost(kept, [{ type: "CardReviewUndone", lang: "nl", cardId: 2, reviewId: review!.id }]);
    const last = await page(kept);
    expect((await last.repo.nativeCard("nl", 2))?.card.schedule).toBeUndefined();
    await last.repo.close();
  });

  it("reaches the other devices when later events were sent before it", async () => {
    const kept = memory();
    // Another tab took the database; the old one still asked for something.
    await lost(kept, [setting("old", 1)]);
    const waiting = kept.all();
    const mid = await page(memory());
    await mid.repo.append(setting("later", 2));
    const sent = (await mid.repo.exportEvents()).at(-1)!.id;
    await mid.leave();
    for (const [id, act] of waiting) kept.keep(id, act);

    const next = await page(kept);
    const more = await next.repo.exportEvents(sent);
    expect(more.map((e) => e.event)).toEqual([setting("old", 1)]);
    // Its time is still its own.
    expect(more[0]!.hlc).toBe((JSON.parse(waiting[0]![1]) as { hlc: string }[])[0]!.hlc);
    await next.leave();

    const other = await createRepository(await createNodeDriver(), { deviceId: "b", now });
    const { repo } = await page(kept);
    await other.importEvents(await repo.exportEvents());
    expect(await other.setting("old")).toBe(1);
    expect(await other.eventCount()).toBe(2);
    await repo.close();
  });

  it("lets a later choice win, of this device and of another one", async () => {
    const kept = memory();
    const first = await page(kept);
    const mine = first.repo.append(setting("x", "kept"));
    const waiting = kept.all();
    await first.leave();
    await mine.catch(() => undefined);
    kept.acts.clear();

    const other = await createRepository(await createNodeDriver(), { deviceId: "b", now });
    await other.append(setting("x", "newer"));
    const mid = await page(kept);
    await mid.repo.importEvents(await other.exportEvents());
    await mid.leave();
    for (const [id, act] of waiting) kept.keep(id, act);

    const { repo } = await page(kept);
    expect(await repo.eventCount()).toBe(2);
    expect(await repo.setting("x")).toBe("newer");
    await repo.close();
  });

  it("orders a save that waited for a sync after what the sync brought", async () => {
    const p = await page(memory());
    const other = await createRepository(await createNodeDriver(), {
      deviceId: "b",
      now: () => T0 + 3_600_000,
    });
    await other.append(setting("x", "theirs"));
    const theirs = await other.exportEvents();
    const sync = p.repo.importEvents(theirs);
    const mine = p.repo.append(setting("x", "mine"));
    await Promise.all([sync, mine]);
    expect(await p.repo.setting("x")).toBe("mine");
    await p.repo.rebuild();
    expect(await p.repo.setting("x")).toBe("mine");
    await p.repo.close();
  });

  it("does not bring back a save that failed for a reason", async () => {
    const kept = memory();
    const p = await page(kept, (d) => ({
      ...d,
      exec: (sql, params) =>
        sql.startsWith("INSERT INTO events")
          ? Promise.reject(new Error("database or disk is full"))
          : d.exec(sql, params),
    }));
    await expect(p.repo.append(setting("x", 1))).rejects.toThrow("disk is full");
    expect(kept.acts.size).toBe(0);
    await p.leave();
  });

  it("opens and writes the others when one can't be written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const kept = memory();
    await lost(kept, [setting("bad", 1)], [setting("good", 2)]);
    kept.keep("0-unreadable", "{");
    const fails = (reason: string) => (d: SqlDriver) => ({
      ...d,
      exec: ((sql, params) =>
        sql.startsWith("INSERT INTO events") && String(params?.[4]).includes('"bad"')
          ? Promise.reject(new Error(reason))
          : d.exec(sql, params)) as SqlDriver["exec"],
    });
    // A full disk can be over at the next start, so that one waits.
    const full = await page(kept, fails("database or disk is full"));
    expect(await full.repo.setting("good")).toBe(2);
    expect(kept.acts.size).toBe(1);
    await full.leave();
    const never = await page(kept, fails("CHECK constraint failed"));
    expect(kept.acts.size).toBe(0);
    await never.leave();
    warn.mockRestore();
  });

  it("belongs to one database: another one and a restored backup do not get it", async () => {
    const kept = memory();
    await lost(kept, [setting("x", 1)]);
    const db = createNodeSyncDb(file);
    prepareImported(db);
    db.close();
    const { repo } = await page(kept);
    expect(await repo.eventCount()).toBe(0);
    expect(kept.acts.size).toBe(0);
    await repo.close();
  });

  it("keeps an event of a newer version for the update", async () => {
    const kept = memory();
    await lost(kept, [setting("x", 1)]);
    const [[id, text]] = kept.all() as [[string, string]];
    kept.keep(id, text.replace('"v":1', '"v":99'));
    const { repo } = await page(kept);
    expect(await repo.setting("x")).toBeUndefined();
    expect(await repo.hasNewerEvents()).toBe(true);
    expect(await repo.eventCount()).toBe(1);
    await repo.close();
  });

  it("saves when the store is full or blocked, and leaves big events out", async () => {
    const blocked = (): never => {
      throw new Error("QuotaExceededError");
    };
    const p = await page({ keep: blocked, drop: blocked, all: blocked });
    await p.repo.append(setting("x", 1));
    expect(await p.repo.setting("x")).toBe(1);
    await p.leave();

    const kept = memory();
    const keep = vi.spyOn(kept, "keep");
    const q = await page(kept);
    await q.repo.append(setting("big", "a".repeat(200_000)));
    await q.repo.append({
      type: "TextImported",
      textId: "t1",
      title: "T",
      lang: "nl",
      content: "Een zin.",
      source: { kind: "paste" },
    } as unknown as AppEvent);
    expect(keep).not.toHaveBeenCalled();
    // One write for an act of two events.
    await q.repo.appendAll([known("een"), known("twee")]);
    expect(keep).toHaveBeenCalledTimes(1);
    await q.repo.close();
  });

  it("makes a setting from what the data holds when its turn comes", async () => {
    const kept = memory();
    const p = await page(kept);
    await p.repo.append(setting("s", { a: 1, b: 1 }));
    const add = (now: { a?: number; b?: number } | undefined) => ({ ...now, a: 2 });
    const before = p.repo.append(setting("s", { a: 1, b: 9 }));
    await p.repo.changeSetting("s", { a: 1, b: 1 }, add);
    await before;
    expect(await p.repo.setting("s")).toEqual({ a: 2, b: 9 });
    // Lost: made from what the page knew.
    const asked = p.repo.changeSetting("s", { a: 1, b: 9 }, () => ({ a: 3, b: 9 }));
    await p.leave();
    await expect(asked).rejects.toThrow(DatabaseTerminatedError);
    const next = await page(kept);
    expect(await next.repo.setting("s")).toEqual({ a: 3, b: 9 });
    const profile = (patch: object): LanguageProfile => ({
      ...defaultProfile("nl", [], "native"),
      ...patch,
    });
    await next.repo.append({ type: "LanguageProfileSet", profile: profile({ starterFrom: 2 }) });
    await next.repo.changeProfile("nl", null, (now) => profile({ starterFrom: now?.starterFrom }));
    expect((await next.repo.languageProfile("nl"))?.starterFrom).toBe(2);
    await next.repo.close();
  });

  it.each(["setting", "profile"])(
    "a %s that a sync changed is not taken back by the one kept before it",
    async (what) => {
      const kept = memory();
      let stopped = false;
      const p = await page(kept, (d) => ({
        ...d,
        exec: (sql, params) =>
          stopped && sql.startsWith("BEGIN")
            ? Promise.reject(new DatabaseTerminatedError())
            : d.exec(sql, params),
        async transaction(fn) {
          if (stopped) throw new DatabaseTerminatedError();
          return d.transaction(fn);
        },
      }));
      const profile = (patch: Partial<LanguageProfile>): LanguageProfile => ({
        ...defaultProfile("nl", [], "native"),
        ...patch,
      });
      const first =
        what === "setting"
          ? setting("s", { rate: 1, voice: "f" })
          : ({ type: "LanguageProfileSet", profile: profile({ starterFrom: 1 }) } as const);
      const theirs =
        what === "setting"
          ? setting("s", { rate: 0.8, voice: "f" })
          : ({ type: "LanguageProfileSet", profile: profile({ starterFrom: 4 }) } as const);
      await p.repo.append(first);
      const other = await createRepository(await createNodeDriver(), { deviceId: "b", now });
      await other.importEvents(await p.repo.exportEvents());
      await other.append(theirs);
      const sent = (await other.exportEvents()).filter((e) => e.deviceId === "b");
      // Pressed while the sync that brings the other device's choice is written.
      const sync = p.repo.importEvents(sent);
      const mine =
        what === "setting"
          ? p.repo.changeSetting<object>("s", { rate: 1, voice: "f" }, (s) => ({
              ...s,
              voice: "m",
            }))
          : p.repo.changeProfile("nl", profile({ starterFrom: 1 }), (was) => ({
              ...was!,
              tags: ["m"],
            }));
      const failed = expect(mine).rejects.toThrow(DatabaseTerminatedError);
      await sync;
      stopped = true;
      await failed;
      await p.leave();

      const { repo } = await page(kept);
      if (what === "setting") expect(await repo.setting("s")).toEqual({ rate: 0.8, voice: "m" });
      else expect(await repo.languageProfile("nl")).toMatchObject({ starterFrom: 4, tags: ["m"] });
      expect(await repo.eventCount()).toBe(3);
      await repo.close();
    },
  );

  describe("with a big log", () => {
    /** A log that takes long to replay, and a save of before its newest event. */
    async function older(...lostActs: AppEvent[][]) {
      const kept = memory();
      await lost(kept, ...lostActs);
      const waiting = kept.all();
      const mid = await page(memory());
      await mid.repo.appendAll(Array.from({ length: 1_001 }, (_, i) => known(`w${i}`)));
      await mid.repo.append(setting("later", { theirs: 1 }));
      await mid.leave();
      for (const [id, act] of waiting) kept.keep(id, act);
      return kept;
    }
    const replays = (d: SqlDriver, seen: { n: number }): SqlDriver => ({
      ...d,
      exec: (sql, params) => {
        if (sql.includes("DELETE FROM meta WHERE key = 'replay_pending'")) seen.n++;
        return d.exec(sql, params);
      },
    });

    it("opens before the replay, and replays once when it is asked to", async () => {
      const kept = await older([known("huis")], [known("boom")]);
      const seen = { n: 0 };
      const { repo, leave } = await page(kept, (d) => replays(d, seen));
      expect(seen.n).toBe(0);
      expect(kept.acts.size).toBe(0);
      expect(await repo.eventCount()).toBe(1_004);
      expect((await repo.word("nl", "w1"))?.state).toBe("known");
      expect(await repo.replayDue()).toBe("long");
      // Left before the replay: the next start still has it to do, and writes nothing twice.
      await leave();
      const next = await page(kept, (d) => replays(d, seen));
      expect(await next.repo.replayDue()).toBe("long");
      expect(seen.n).toBe(0);
      expect((await next.repo.importEvents([])).rebuilt).toBe(true);
      expect(seen.n).toBe(1);
      expect(await next.repo.replayDue()).toBe("none");
      expect((await next.repo.word("nl", "huis"))?.state).toBe("known");
      expect(await next.repo.eventCount()).toBe(1_004);
      await next.repo.close();
    });

    it("makes a setting on what was kept, before the replay", async () => {
      const kept = await older([setting("s", { a: 1 })]);
      const { repo } = await page(kept);
      const put = (b: number) => (now: object | undefined) => ({ ...now, b });
      await repo.changeSetting("s", undefined, put(2));
      expect(await repo.setting("s")).toEqual({ a: 1, b: 2 });
      await repo.importEvents([]);
      expect(await repo.setting("s")).toEqual({ a: 1, b: 2 });
      await repo.close();
    });

    it("replays at the opening when the profile is only in the log", async () => {
      const profile = defaultProfile("nl", [], "native");
      const kept = await older([{ type: "LanguageProfileSet", profile }]);
      const { repo } = await page(kept);
      expect(await repo.languageProfile("nl")).toEqual(profile);
      expect(await repo.replayDue()).toBe("none");
      await repo.close();
    });
  });

  it("writes in the opening what fits in a moment, and the rest in its place", async () => {
    const kept = memory();
    await lost(kept, [setting("s", { a: 1 })], [setting("s", { a: 1, b: 1 })], [known("huis")]);
    const slow = (d: SqlDriver): SqlDriver => ({
      ...d,
      exec: async (sql, params) => {
        if (sql.startsWith("INSERT INTO events")) await new Promise((r) => setTimeout(r, 600));
        return d.exec(sql, params);
      },
    });
    const { repo } = await page(kept, slow);
    expect(kept.acts.size).toBe(2);
    // A new choice comes after what is still kept.
    await repo.changeSetting<object>("s", { a: 1 }, (now) => ({ ...now, c: 1 }));
    expect(await repo.setting("s")).toEqual({ a: 1, b: 1, c: 1 });
    await repo.writeKept();
    expect(kept.acts.size).toBe(0);
    expect((await repo.exportEvents()).map((e) => e.event.type)).toEqual([
      "SettingChanged",
      "SettingChanged",
      "WordStateSet",
      "SettingChanged",
    ]);
    await repo.importEvents([]);
    expect(await repo.setting("s")).toEqual({ a: 1, b: 1, c: 1 });
    await repo.close();
  });
});
