/** What an answer in Sort new words writes and what its Undo writes back, in a real database. */
import { addStarterWords, starterBand, starterKey, starterLevelOfRank } from "@app/anki";
import {
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  defaultProfile,
  metMeaningEntry,
} from "@app/core";
import { type AppEvent, type SqlDriver, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveServices } from "../../services/live.js";
import { createMockServices } from "../../services/mock.js";
import { loadStarterWords } from "../../services/starterWords.js";
import { mergeWords, mergedEvents } from "../../services/mergeWords.js";
import { cards } from "../../services/todayTestKit.js";
import type { AppServices, InspectorEntry } from "../../services/types.js";
import { type StackAnswer, saveAnswer, takeBack } from "./sortAnswers.js";
import { loadPile, toSort } from "./wordPiles.js";

const DAY = 86_400_000;
const open: VuurtorenRepository[] = [];
beforeEach(() => void vi.stubGlobal("fetch", () => Promise.reject(new Error("offline"))));
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const repo of open.splice(0)) await repo.close();
});

interface Device {
  repo: VuurtorenRepository;
  driver: SqlDriver;
  services: AppServices;
}
async function device(deviceId = "one"): Promise<Device> {
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId });
  open.push(repo);
  return { repo, driver, services: createLiveServices(repo) };
}
const profile = { ...defaultProfile("nl", [], "native"), starterFrom: 3 };
const studied = { due: Date.now() + 40 * DAY, lastReview: Date.now() - DAY, stability: 60 };

/** A learner at A2 with a word of each kind. */
async function setup() {
  const d = await device();
  await d.repo.append({ type: "LanguageProfileSet", profile });
  await d.repo.append(
    cards([
      { key: "nieuw", id: 10, position: 10 },
      { key: "wachtend", id: 20, position: 20, suspended: true },
      { key: "geleerd", id: 30, position: 30, ...studied },
      { key: "gemerkt", id: 40, position: 40 },
      { key: "bank~bench", id: 50, position: 50 },
    ]),
  );
  await d.services.markKnown(await d.services.inspectWord("gemerkt"));
  const a2 = (await loadStarterWords()).filter(
    (w) => starterBand(starterLevelOfRank(w.rank)) === "A2",
  );
  const [held, bare] = a2;
  await addStarterWords((e) => d.repo.append(e), {
    lang: "nl",
    words: [held!],
    levels: [3],
    held: new Map(),
  });
  return { ...d, starter: starterKey(held!), bare: starterKey(bare!) };
}

/**
 * Every row about the words. `in_anki` is left out: it says when the card was last changed here,
 * for a later import from Anki, and every change writes it.
 */
async function rows({ driver }: Pick<Device, "driver">) {
  const read = (sql: string) => driver.exec(sql);
  return {
    cards: await read(
      `SELECT id, note_id, ord, deck, schedule, due, suspended, position, held, joined, again_at
         FROM native_cards ORDER BY id`,
    ),
    notes: await read("SELECT * FROM native_notes ORDER BY id"),
    marks: await read("SELECT * FROM known_marks ORDER BY key"),
    states: await read("SELECT * FROM word_overrides ORDER BY key"),
    reviews: await read("SELECT * FROM native_reviews ORDER BY id"),
  };
}
/** The numbers on Words and Today. */
const counts = async (s: AppServices) => ({
  sort: (await toSort(s))!.count,
  pile: (await loadPile(s, "stop:A2", { from: 0, size: 100_000 })).map((c) => c.key),
  goal: await s.wordsGoal(),
  kept: await s.keptForLearning(),
  waiting: await s.savedWaiting(),
  words: (await s.words({ limit: 100_000 })).map((w) => [w.key, w.state]).sort(),
});
const met = (e: InspectorEntry) =>
  metMeaningEntry(e, "money bank", "Ik ga naar de bank.", [15, 19]);

describe("Undo of answers", () => {
  it.each(["known", "learn"] as const)(
    "%s on every kind of word, and as many times Undo: every row and count is as it was",
    async (answer: StackAnswer) => {
      const d = await setup();
      const s = d.services;
      const kinds = [
        d.starter,
        d.bare,
        "nieuw",
        "wachtend",
        "geleerd",
        "gemerkt",
        "bank~money bank",
        "bank~bench",
      ];
      const before = [await rows(d), await counts(s)];
      const given = [];
      for (const key of kinds) {
        const e = await s.inspectWord(key);
        given.push(await saveAnswer(s, key === "bank~money bank" ? met(e) : e, answer, undefined));
      }
      expect(await rows(d)).not.toEqual(before[0]);
      for (const g of given.reverse()) expect(await takeBack(s, g)).toBe(true);
      expect([await rows(d), await counts(s)]).toEqual(before);
      await d.repo.rebuild();
      expect(await rows(d)).toEqual(before[0]);
    },
  );

  it("three answers, three times Undo, and every card is as it was", async () => {
    const d = await setup();
    const before = await rows(d);
    const one = await d.services.inspectWord("wachtend");
    const given = [
      await saveAnswer(d.services, await d.services.inspectWord("nieuw"), "learn", undefined),
      await saveAnswer(d.services, one, "known", undefined),
      await saveAnswer(d.services, await d.services.inspectWord(d.bare), "learn", undefined),
    ];
    for (const g of given.reverse()) expect(await takeBack(d.services, g)).toBe(true);
    expect(await rows(d)).toEqual(before);
    // Taken back, the same word takes another answer.
    await saveAnswer(d.services, one, "learn", undefined);
    expect((await d.repo.nativeCard("nl", 20))!.card.suspended).toBeFalsy();
  });

  it("a word added on Keep learning is gone again", async () => {
    const d = await setup();
    const saved = await saveAnswer(
      d.services,
      await d.services.inspectWord(d.bare),
      "learn",
      undefined,
    );
    expect((await d.services.inspectWord(d.bare)).anki.status).toBe("new");
    expect(await takeBack(d.services, saved)).toBe(true);
    expect((await d.services.inspectWord(d.bare)).anki.status).toBe("absent");
  });

  const kinds = ["nieuw", "wachtend", "new to the app"] as const;
  it.each(kinds.flatMap((k) => [["known", k] as const, ["learn", k] as const]))(
    "Undo does not touch a card that was answered since (%s, %s)",
    async (answer, kind) => {
      const d = await setup();
      const key = kind === "new to the app" ? d.bare : kind;
      const saved = await saveAnswer(
        d.services,
        await d.services.inspectWord(key),
        answer,
        undefined,
      );
      const [cardId] = (await d.services.inspectWord(key)).anki.cardIds;
      await d.services.answerReview(cardId!, 3, 1000, Date.now() + 1000);
      const now = await rows(d);
      expect(await takeBack(d.services, saved)).toBe(false);
      expect(await rows(d)).toEqual(now);
    },
  );

  it("Undo does not touch a card that another page put in front or on hold since", async () => {
    const d = await setup();
    const learn = await saveAnswer(
      d.services,
      await d.services.inspectWord("nieuw"),
      "learn",
      undefined,
    );
    await new Promise((r) => setTimeout(r, 5));
    await d.services.learnNext(await d.services.inspectWord("nieuw"));
    const now = await rows(d);
    expect(await takeBack(d.services, learn)).toBe(false);
    expect(await rows(d)).toEqual(now);
  });

  it.each(["nieuw", "wachtend", "new to the app"] as const)(
    "Undo of Keep learning says no after Learn it again on the word (%s)",
    async (kind) => {
      const d = await setup();
      const key = kind === "new to the app" ? d.bare : kind;
      const saved = await saveAnswer(
        d.services,
        await d.services.inspectWord(key),
        "learn",
        undefined,
      );
      await new Promise((r) => setTimeout(r, 5));
      await d.services.relearnWord!(await d.services.inspectWord(key));
      const now = await rows(d);
      expect(await takeBack(d.services, saved)).toBe(false);
      expect(await rows(d)).toEqual(now);
    },
  );

  it("an I know it that another device gave meanwhile stays, also its mark", async () => {
    const a = await setup();
    const b = await device("two");
    const pass = async (from: Device, to: Device) =>
      to.repo.importEvents(await from.repo.exportEvents());
    const learn = await saveAnswer(
      a.services,
      await a.services.inspectWord("nieuw"),
      "learn",
      undefined,
    );
    await pass(a, b);
    await b.services.markKnown(await b.services.inspectWord("nieuw"));
    const known = (await b.repo.nativeCard("nl", 10))!.card.schedule;
    // This device has not heard of it when the learner presses Undo.
    await new Promise((r) => setTimeout(r, 5));
    await takeBack(a.services, learn);
    await pass(a, b);
    await a.repo.importEvents(
      (await b.repo.exportEvents()).filter((e) => e.deviceId === b.repo.deviceId),
    );
    for (const d of [a, b]) {
      expect((await d.repo.nativeCard("nl", 10))!.card.schedule).toEqual(known);
      expect((await rows(d)).marks.map((m) => m["key"])).toContain("nieuw");
    }
  });

  it.each([
    ["known", "nieuw", "review"],
    ["known", "nieuw", "known"],
    ["learn", "nieuw", "review"],
    ["known", "wachtend", "known"],
    ["learn", "wachtend", "known"],
    ["learn", "bare", "review"],
    ["learn", "bare", "known"],
    ["known", "bare", "review"],
  ] as const)(
    "what another device did after the answer stays, heard of after the Undo (%s, %s, %s)",
    async (answer, kind, later) => {
      const a = await setup();
      const b = await device("two");
      const key = kind === "bare" ? a.bare : kind;
      const pass = async (from: Device, to: Device) =>
        to.repo.importEvents(await from.repo.exportEvents());
      const nap = () => new Promise((r) => setTimeout(r, 5));
      const saved = await saveAnswer(
        a.services,
        await a.services.inspectWord(key),
        answer,
        undefined,
      );
      await pass(a, b);
      await nap();
      const there = await b.services.inspectWord(key);
      if (later === "known") await b.services.markKnown(there);
      else await b.services.answerReview(there.anki.cardIds[0]!, 3, 1000, Date.now());
      const mine = (r: Awaited<ReturnType<typeof rows>>) => ({
        card: r.cards
          .filter((c) => c["id"] === there.anki.cardIds[0])
          .map((c) => [c["schedule"], c["suspended"]]),
        reviews: r.reviews.length,
        marked: r.marks.some((m) => m["key"] === key),
      });
      const decided = mine(await rows(b));
      await nap();
      await takeBack(a.services, saved);
      await pass(a, b);
      await pass(b, a);
      for (const d of [a, b]) expect(mine(await rows(d))).toEqual(decided);
      expect(await rows(a)).toEqual(await rows(b));
      const before = await rows(a);
      await a.repo.rebuild();
      expect(await rows(a)).toEqual(before);
    },
  );

  const NAP = () => new Promise((r) => setTimeout(r, 5));
  const pass = async (from: Device, to: Device) =>
    to.repo.importEvents(await from.repo.exportEvents());
  /** What the days plan and Progress read of the marks of `key`, oldest first. */
  const marksOf = async (d: Device, key: string, cardId: number) =>
    (await d.repo.practiceHistory("nl", { cards: [cardId], keys: [key], since: 0 })).marks.map(
      (m) => m.known,
    );

  it("a review and then I know it there, before the answer here, both stay after the Undo", async () => {
    const a = await setup();
    const b = await device("two");
    await pass(a, b);
    await b.services.answerReview(10, 3, 1000, Date.now());
    await NAP();
    await b.services.markKnown(await b.services.inspectWord("nieuw"));
    const there = await rows(b);
    const marks = await marksOf(b, "nieuw", 10);
    await NAP();
    const saved = await saveAnswer(
      a.services,
      await a.services.inspectWord("nieuw"),
      "known",
      undefined,
    );
    await NAP();
    expect(await takeBack(a.services, saved)).toBe(true);
    await pass(a, b);
    // In two parts, the later one first.
    const theirs = (await b.repo.exportEvents()).filter((e) => e.deviceId === "two");
    await a.repo.importEvents(theirs.slice(1));
    await a.repo.importEvents(theirs.slice(0, 1));
    const card = (r: Awaited<ReturnType<typeof rows>>) => {
      const s = JSON.parse(String(r.cards.find((c) => c["id"] === 10)!["schedule"]));
      return [s.lastReview, s.reps, s.stability > 20];
    };
    for (const d of [a, b]) {
      const now = await rows(d);
      expect(card(now)).toEqual(card(there));
      expect(now.marks).toEqual(there.marks);
      expect(now.reviews).toHaveLength(1);
      expect((await marksOf(d, "nieuw", 10)).at(-1)).toBe(marks.at(-1));
    }
    expect(await rows(a)).toEqual(await rows(b));
  });

  it.each([
    ["known", "learnNext", "nieuw", 10],
    ["learn", "learnNext", "nieuw", 10],
    ["learn", "learnNext", "wachtend", 20],
    ["known", "relearnWord", "wachtend", 20],
    ["learn", "relearnWord", "wachtend", 20],
  ] as const)(
    "%s here after %s there, not heard of: the Undo leaves %s as it was there",
    async (answer, there, key, id) => {
      const a = await setup();
      const b = await device("two");
      await pass(a, b);
      await b.services[there]!(await b.services.inspectWord(key));
      const card = async (d: Device) => {
        const { position, suspended, schedule } = (await d.repo.nativeCard("nl", id))!.card;
        return { position, suspended, schedule };
      };
      const decided = await card(b);
      await NAP();
      const saved = await saveAnswer(
        a.services,
        await a.services.inspectWord(key),
        answer,
        undefined,
      );
      await NAP();
      await takeBack(a.services, saved);
      await pass(b, a);
      await pass(a, b);
      expect([await card(a), await card(b)]).toEqual([decided, decided]);
    },
  );

  it.each(["learnNext", "relearnWord"] as const)(
    "a word that was added here stays when %s came there after it",
    async (there) => {
      const a = await setup();
      const b = await device("two");
      const saved = await saveAnswer(
        a.services,
        await a.services.inspectWord(a.bare),
        there === "learnNext" ? "known" : "learn",
        undefined,
      );
      await pass(a, b);
      await NAP();
      await b.services[there]!(await b.services.inspectWord(a.bare));
      await NAP();
      await takeBack(a.services, saved);
      await pass(b, a);
      expect((await a.services.inspectWord(a.bare)).anki.status).not.toBe("absent");
    },
  );

  it("a word on hold, known here and put in front there after it, is not on hold after the Undo", async () => {
    const a = await setup();
    const b = await device("two");
    const word = await a.services.inspectWord("wachtend");
    const saved = await saveAnswer(a.services, word, "known", undefined);
    await pass(a, b);
    await NAP();
    await b.services.learnNext(await b.services.inspectWord("wachtend"));
    await NAP();
    await takeBack(a.services, saved);
    await pass(b, a);
    const { card } = (await a.repo.nativeCard("nl", 20))!;
    expect([card.suspended ?? false, card.schedule, card.position < 0]).toEqual([
      false,
      undefined,
      true,
    ]);
  });

  it("a word on hold that was kept for learning there is not on hold after the Undo", async () => {
    const a = await setup();
    const b = await device("two");
    await pass(a, b);
    await b.services.learnNext(await b.services.inspectWord("wachtend"));
    await NAP();
    const saved = await saveAnswer(
      a.services,
      await a.services.inspectWord("wachtend"),
      "known",
      undefined,
    );
    await NAP();
    await takeBack(a.services, saved);
    await pass(b, a);
    const { card } = (await a.repo.nativeCard("nl", 20))!;
    expect([card.suspended ?? false, card.schedule]).toEqual([false, undefined]);
  });

  it.each(["known", "learn"] as const)(
    "%s here on a word whose second card the setting puts on hold there: the Undo still works",
    async (answer) => {
      const a = await setup();
      const b = await device("two");
      const second = cards([{ key: "nieuw", id: 11, noteId: 10_000, position: 11 }]);
      if (second.type !== "NativeNotesAdded") throw new Error("no cards");
      await a.repo.append({ ...second, notes: [] });
      const hold: AppEvent = {
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "reverse",
        changes: [{ cardId: 11, suspended: true }],
      };
      await a.repo.append(hold);
      const saved = await saveAnswer(
        a.services,
        await a.services.inspectWord("nieuw"),
        answer,
        undefined,
      );
      await pass(a, b);
      await NAP();
      // The setting is off there, so it puts the card on hold again by itself.
      await b.repo.append(hold);
      await NAP();
      expect(await takeBack(a.services, saved)).toBe(true);
      const undone = (await a.repo.nativeCard("nl", 10))!.card;
      await pass(b, a);
      await pass(a, b);
      for (const d of [a, b]) {
        expect((await d.repo.nativeCard("nl", 10))!.card).toEqual(undone);
        expect((await d.repo.nativeCard("nl", 11))!.card.suspended).toBe(true);
      }
      expect([undone.schedule, undone.position]).toEqual([undefined, 10]);
    },
  );

  /** Merge the words that are held twice, as the app does. */
  const mergeTwice = async ({ repo, driver }: Device) => {
    const decks = await driver.exec("SELECT DISTINCT deck FROM native_cards");
    const held = await repo.nativeCollection(
      "nl",
      decks.map((r) => String(r["deck"])),
    );
    const merges = mergeWords(
      await repo.nativeWordNotes("nl"),
      held.cards,
      new Map(held.cards.map((c) => [c.id, held.reviews.filter((r) => r.cardId === c.id)])),
      { options: () => DEFAULT_DECK_OPTIONS, params: [...DEFAULT_FSRS_PARAMS] },
    );
    expect(merges).toHaveLength(1);
    for (const e of mergedEvents("nl", merges)) await repo.append(e);
  };

  it("another place that a merge gave the card is not taken for a later decision", async () => {
    const a = await setup();
    const b = await device("two");
    const word = await a.services.inspectWord(a.bare);
    const saved = await saveAnswer(a.services, word, "known", undefined);
    await pass(a, b);
    await NAP();
    await b.repo.append(cards([{ key: a.bare, id: 60, position: 5 }], { origin: "vuurtoren" }));
    await mergeTwice(b);
    await NAP();
    expect(await takeBack(a.services, saved)).toBe(true);
    await pass(b, a);
    await pass(a, b);
    for (const d of [a, b]) {
      expect((await d.repo.nativeCard("nl", 60))!.card.position).toBe(5);
      expect(await d.driver.exec("SELECT * FROM undos_left")).toEqual([]);
    }
    expect(await rows(a)).toEqual(await rows(b));
  });

  it("a merged word that was kept for learning there after the answer here stays so", async () => {
    const a = await setup();
    const b = await device("two");
    const twice = cards([{ key: "wachtend", id: 61, position: 61, suspended: true }]);
    await a.repo.append({ ...twice, origin: "vuurtoren" } as AppEvent);
    await mergeTwice(a);
    const word = await a.services.inspectWord("wachtend");
    const saved = await saveAnswer(a.services, word, "learn", undefined);
    await pass(a, b);
    await NAP();
    await b.services.learnNext(await b.services.inspectWord("wachtend"));
    const there = (await b.repo.nativeCard("nl", word.anki.cardIds[0]!))!.card;
    await NAP();
    await takeBack(a.services, saved);
    await pass(b, a);
    await pass(a, b);
    for (const d of [a, b]) expect((await d.repo.nativeCard("nl", there.id))!.card).toEqual(there);
  });

  it("Learn it again on a device whose clock is ahead: the Undo here still works", async () => {
    const a = await setup();
    const ahead = await createRepository(await createNodeDriver(), {
      deviceId: "ahead",
      now: () => Date.now() + 180_000,
    });
    open.push(ahead);
    await ahead.importEvents(await a.repo.exportEvents());
    await createLiveServices(ahead).relearnWord!(await a.services.inspectWord("geleerd"));
    await a.repo.importEvents(await ahead.exportEvents());
    const before = (await a.repo.nativeCard("nl", 30))!.card;
    const word = await a.services.inspectWord("geleerd");
    const saved = await saveAnswer(a.services, word, "learn", undefined);
    expect((await a.repo.nativeCard("nl", 30))!.card).not.toEqual(before);
    expect(await takeBack(a.services, saved)).toBe(true);
    expect((await a.repo.nativeCard("nl", 30))!.card).toEqual(before);
  });

  it("Today and Progress keep the mark that an Undo left, and drop one it took", async () => {
    const a = await setup();
    const b = await device("two");
    const saved = await saveAnswer(
      a.services,
      await a.services.inspectWord("nieuw"),
      "known",
      undefined,
    );
    await pass(a, b);
    await NAP();
    await b.services.markKnown(await b.services.inspectWord("nieuw"));
    await NAP();
    await takeBack(a.services, saved);
    expect((await marksOf(a, "nieuw", 10)).at(-1)).toBe(false);
    await pass(a, b);
    await pass(b, a);
    for (const d of [a, b]) {
      expect(await marksOf(d, "nieuw", 10)).toEqual([true, true, true]);
      await d.repo.rebuild();
      expect(await marksOf(d, "nieuw", 10)).toEqual([true, true, true]);
    }
    expect([...(await a.repo.wordsMoved("nl", 0, Date.now() + DAY))]).toEqual([
      ...(await b.repo.wordsMoved("nl", 0, Date.now() + DAY)),
    ]);
  });

  it("the Undo of a word card on this device puts the card back whatever happened here since", async () => {
    const d = await setup();
    const { undo } = await d.services.markKnown(await d.services.inspectWord("nieuw"));
    await NAP();
    await d.services.answerReview(10, 3, 1000, Date.now());
    await d.services.undoKnown!(undo!);
    expect((await d.repo.nativeCard("nl", 10))!.card.schedule).toBeUndefined();
  });

  it("a word that could not go to the front is not left in your words", async () => {
    const d = await setup();
    const before = await rows(d);
    const s: AppServices = {
      ...d.services,
      learnNext: () => Promise.reject(new Error("disk full")),
    };
    const entry = await s.inspectWord(d.bare);
    await expect(saveAnswer(s, entry, "learn", undefined)).rejects.toThrow("disk full");
    expect(await rows(d)).toEqual(before);
  });

  it("Keep learning on a word that is learned already has nothing to take back", async () => {
    const d = await setup();
    const before = await rows(d);
    const saved = await saveAnswer(
      d.services,
      await d.services.inspectWord("geleerd"),
      "learn",
      undefined,
    );
    expect(saved).toEqual({ key: "geleerd" });
    expect(await takeBack(d.services, saved)).toBe(true);
    expect(await rows(d)).toEqual(before);
  });

  it("the demo takes both answers back", async () => {
    const s = createMockServices({ latencyMs: 0, native: true });
    const [w] = await s.wordsToDecide();
    for (const answer of ["known", "learn"] as const) {
      const { state, anki } = await s.inspectWord(w!.key);
      const saved = await saveAnswer(s, await s.inspectWord(w!.key), answer, undefined);
      expect((await s.inspectWord(w!.key)).anki.status).not.toBe("absent");
      expect(await takeBack(s, saved)).toBe(true);
      const now = await s.inspectWord(w!.key);
      expect({ state: now.state, anki: now.anki }).toEqual({ state, anki });
    }
  });
});
