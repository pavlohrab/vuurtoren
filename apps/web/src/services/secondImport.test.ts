/**
 * Anki words imported a second time (S66): the answers given in Anki since then come along, and
 * nothing newer in Vuurtoren is lost.
 */
import { DEFAULT_DECK_OPTIONS, DEFAULT_FSRS_PARAMS, replayReviews } from "@app/core";
import { type AppEvent, newInImport } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import {
  NOW,
  closeAll,
  collection,
  deckFile,
  importFile,
  manyWords,
  setup,
  sync,
  wordsOf,
} from "./wordsInTestKit.js";
import {
  AT_9,
  DAY0,
  HOUR,
  cards,
  closeAll as closeToday,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";
import { summaryText } from "../screens/settings/cards/imported.js";

const DAY = 86_400_000;
afterEach(async () => {
  await closeAll();
  await closeToday();
});

type Kit = Awaited<ReturnType<typeof setup>>;
const types = async ({ repo }: Kit) => (await repo.exportEvents()).map((e) => e.event.type);
const word = async ({ repo }: Kit, key: string) =>
  (await wordsOf(repo)).find((w) => w.key === key)!;
const state = async ({ repo }: Kit) => ({
  words: await wordsOf(repo),
  reviews: await repo.nativeReviews("nl"),
});

describe("the move from Anki once more", () => {
  it("three months in Anki come back with their answers and dates", async () => {
    const s = await setup({ anki: collection({ kat: 12, hond: 2 }), starter: ["kat"] });
    await s.live.moveFromAnki();
    const hond = await word(s, "hond");
    await s.live.moveToAnki(false);
    s.anki.answered("kat", [NOW + 30 * DAY, NOW + 60 * DAY], { interval: 90 });
    s.tick(100 * DAY);
    expect(await s.live.moveFromAnki()).toMatchObject({ changed: true, merged: 0 });
    const kat = await word(s, "kat");
    expect(kat.answers).toBe(14);
    expect(kat.cards.map((c) => c.schedule!.due)).toEqual([NOW + 150 * DAY]);
    const all = (await s.repo.nativeReviews("nl")).filter((r) => r.cardId === kat.cards[0]!.id);
    expect(kat.cards[0]!.schedule!.stability).toBe(
      replayReviews(all, { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS })!.stability,
    );
    expect(await word(s, "hond")).toEqual(hond);
  });

  it("nothing new in Anki writes nothing about the cards", async () => {
    const s = await setup({ anki: collection({ kat: 3, hond: 2, huis: 0 }), mode: "native" });
    await s.live.moveFromAnki();
    const before = [await state(s), await types(s)];
    expect(await s.live.moveFromAnki()).toMatchObject({ alreadyHad: 3, changed: false });
    expect([await state(s), await types(s)]).toEqual(before);
  });

  it("a card on hold follows Anki, with new answers and without", async () => {
    const s = await setup({ anki: collection({ kat: 3, hond: 2, huis: 0 }), starter: ["kat"] });
    const [kat, hond, huis] = s.anki.col.notes;
    kat!.suspended = true;
    await s.live.moveFromAnki();
    const onHold = async () =>
      (await wordsOf(s.repo)).flatMap((w) => (w.cards.some((c) => c.suspended) ? [w.key] : []));
    expect(await onHold()).toEqual(["kat"]);
    await s.live.moveToAnki(false);
    kat!.suspended = false;
    s.anki.answered("kat", [NOW + 30 * DAY], { interval: 20 });
    hond!.suspended = huis!.suspended = true;
    s.tick(40 * DAY);
    expect(await s.live.moveFromAnki()).toMatchObject({ changed: true });
    expect(await onHold()).toEqual(["hond", "huis"]);
    expect((await word(s, "kat")).cards[0]!.schedule!.due).toBe(NOW + 50 * DAY);
  });

  it("a word that is twice in Anki gets the answers of both", async () => {
    const s = await setup({
      anki: collection({
        kat: [
          ["cat", 3],
          ["pussy cat", 6],
        ],
      }),
      mode: "native",
    });
    await s.live.moveFromAnki();
    expect((await word(s, "kat")).answers).toBe(9);
    s.anki.answered("kat", [NOW + DAY], { interval: 7 });
    s.anki.col.notes[1]!.since = [{ at: NOW + 2 * DAY, ease: 1 }];
    s.tick(3 * DAY);
    await s.live.moveFromAnki();
    expect(await wordsOf(s.repo)).toHaveLength(1);
    expect((await word(s, "kat")).answers).toBe(11);
  });

  it("answers given in Anki between a stop and the second run come along", async () => {
    const all = { ...manyWords(400), kat: 5 };
    const whole = await setup({ anki: collection(all) });
    const start = (await types(whole)).length;
    await whole.live.moveFromAnki();
    const events = (await types(whole)).length - start;
    for (let n = 0; n < events; n++) {
      const s = await setup({ anki: collection(all), failAfterEvents: n });
      await expect(s.live.moveFromAnki()).rejects.toThrow();
      s.failAfter(Infinity);
      s.anki.answered("kat", [NOW + DAY, NOW + 5 * DAY], { interval: 12 });
      s.tick(6 * DAY);
      await s.live.moveFromAnki();
      const kat = await word(s, "kat");
      expect([kat.answers, kat.cards[0]!.schedule!.due]).toEqual([7, NOW + 17 * DAY]);
    }
  });

  it("stopped anywhere, the next run or the next start gives the same", async () => {
    const make = async () => {
      const anki = collection({ ...manyWords(320), kat: 5, hond: 1 });
      const s = await setup({ anki, starter: ["kat"], mode: "native" });
      await s.live.moveFromAnki();
      s.anki.answered("kat", [NOW + DAY], { interval: 12 });
      s.anki.answered("woord1", [NOW + DAY], { interval: 3 });
      // Later in Anki than the first import: a new word that is also a starter word.
      anki.notes.push({
        id: 1_700_000_000_000,
        model: "word",
        fields: ["huis", "house", "", ""],
        tags: [],
        answers: [2],
      });
      s.tick(2 * DAY);
      return s;
    };
    const whole = await make();
    const start = (await types(whole)).length;
    await whole.live.moveFromAnki();
    const end = await state(whole);
    const steps = (await types(whole)).slice(start);
    expect(steps.slice(0, 2)).toEqual(["NativeReviewsAdded", "NativeNotesAdded"]);
    for (let n = 0; n < steps.length; n++) {
      const s = await make();
      const before = [await state(s), await types(s)];
      s.failAfter(n);
      await expect(s.live.moveFromAnki()).rejects.toThrow();
      s.failAfter(Infinity);
      // The answers and the new words go in together, so a stop leaves both or neither.
      if (n < 2) {
        await s.live.finishWords();
        expect([await state(s), await types(s)]).toEqual(before);
      }
      // Everything was stored before the stop: the next start does the rest by itself.
      if (n >= 2) await s.live.finishWords();
      else await s.live.moveFromAnki();
      expect(await state(s)).toEqual(end);
    }
  });
});

describe("a first import beside words that are here", () => {
  it("is stored whole or not at all, wherever it stops", async () => {
    const make = () =>
      setup({ anki: collection(manyWords(700)), starter: ["kat"], mode: "native" });
    const whole = await make();
    const start = (await types(whole)).length;
    await whole.live.moveFromAnki();
    const end = await state(whole);
    const steps = (await types(whole)).slice(start);
    const added = steps.filter((t) => t === "NativeNotesAdded").length;
    expect(added).toBeGreaterThan(1);
    for (let n = 0; n < steps.length; n++) {
      const s = await make();
      const before = await state(s);
      s.failAfter(n);
      await expect(s.live.moveFromAnki()).rejects.toThrow();
      s.failAfter(Infinity);
      await s.live.finishWords();
      expect(await state(s)).toEqual(n < added ? before : end);
    }
  }, 60_000);
});

describe("a deck file once more", () => {
  const FIRST = () => collection({ kat: 3, hond: 2 });
  const LATER = () => {
    const col = collection({ kat: 3, hond: 2 });
    col.notes[0]!.since = [NOW + DAY, NOW + 9 * DAY].map((at) => ({ at, ease: 3 }));
    col.notes[0]!.interval = 30;
    return col;
  };
  const native = (deviceId = "a") => setup({ mode: "native", deviceId });

  it("a newer file brings its answers; the same and an older one change nothing", async () => {
    const [first, later] = [await deckFile(FIRST()), await deckFile(LATER())];
    const s = await native();
    await importFile(s, first);
    s.tick(10 * DAY);
    expect(await importFile(s, later)).toMatchObject({ alreadyHad: 2, changed: true });
    const kat = await word(s, "kat");
    expect(kat.answers).toBe(5);
    await s.live.answerReview(kat.cards[0]!.id, 3, 2000);
    const end = [await state(s), await types(s)];
    for (const f of [later, first]) {
      expect(await importFile(s, f)).toMatchObject({ alreadyHad: 2, changed: false });
      expect([await state(s), await types(s)]).toEqual(end);
    }
  });

  it("a card put on hold in Anki since is on hold, and an older file does not undo it", async () => {
    const held = LATER();
    held.notes[0]!.suspended = true;
    const [first, later] = [await deckFile(FIRST()), await deckFile(held)];
    const s = await native();
    await importFile(s, first);
    s.tick(10 * DAY);
    for (const f of [later, first, later]) {
      await importFile(s, f);
      expect((await word(s, "kat")).cards[0]!.suspended).toBe(true);
    }
  });

  it("an older file does not take newer answers away", async () => {
    const file = await deckFile(FIRST());
    const s = await native();
    await importFile(s, file);
    const { id } = (await word(s, "kat")).cards[0]!;
    await s.live.answerReview(id, 3, 2000);
    const before = await state(s);
    await importFile(s, file);
    expect(await state(s)).toEqual(before);
  });

  it("the words of a file exported here are not doubled by it", async () => {
    const s = await native();
    await importFile(s, await deckFile(FIRST()));
    const { id } = (await word(s, "kat")).cards[0]!;
    await s.live.answerReview(id, 3, 2000);
    const { bytes, fileName } = await s.live.exportPackage([]);
    const before = await state(s);
    await importFile(s, new File([bytes as BlobPart], fileName));
    expect(await state(s)).toEqual(before);
  });

  it.each([true, false])(
    "one device imports while the other answers (import first: %s)",
    async (importFirst) => {
      const [first, later] = [await deckFile(FIRST()), await deckFile(LATER())];
      const [a, b] = [await native("a"), await native("b")];
      await importFile(a, first);
      await sync(a, b);
      const { id } = (await word(b, "kat")).cards[0]!;
      for (const s of [a, b]) s.tick(10 * DAY);
      const answer = async () => {
        b.tick(60_000);
        await b.live.answerReview(id, 1, 1000);
      };
      if (!importFirst) await answer();
      a.tick(120_000);
      await importFile(a, later);
      if (importFirst) {
        b.tick(180_000);
        await answer();
      }
      await sync(a, b);
      const got = await state(a);
      expect(await state(b)).toEqual(got);
      for (const s of [a, b]) {
        await s.repo.rebuild();
        expect(await state(s)).toEqual(got);
      }
      const kat = await word(a, "kat");
      expect(kat.answers).toBe(6);
      // The miss of today is the newest answer.
      expect(kat.cards[0]!.schedule!.lastReview).toBe(Math.max(...got.reviews.map((r) => r.at)));
      expect(kat.cards[0]!.schedule!.lapses).toBe(1);
    },
  );
});

describe("a card of today's list that was answered in Anki today", () => {
  it.each([
    ["the card itself", false, 9 * DAY],
    ["the card itself, missed and due again in Anki", false, 6 * HOUR],
    ["a new word of the list", true, 9 * DAY],
    ["a new word of the list, missed", true, 6 * HOUR],
  ])("is done, so the list can be finished (%s)", async (_, isNew, wait) => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        cards([{ key: "kat", id: 1, ...(isNew ? {} : { due: DAY0 - HOUR }) }], { origin: "apkg" }),
        cards([{ key: "hond", id: 2, due: DAY0 - HOUR }]),
      ],
    });
    const left = async () => (await kit.services.today())!.progress.left;
    expect(await left()).toBe(2);
    const file = cards([{ key: "kat", id: 1, due: DAY0 + wait, lastReview: AT_9 }], {
      origin: "apkg",
    }) as Extract<AppEvent, { type: "NativeNotesAdded" }>;
    file.reviews = [{ cardId: 1, at: AT_9, rating: 3, kind: "review", durationMs: 1000 }];
    await kit.repo.appendAll(await newInImport(kit.repo, "nl", [file]));
    kit.clock.set(AT_9 + HOUR);
    expect(await left()).toBe(1);
    const { exercises } = (await kit.services.startToday())!;
    expect(new Set(exercises.map((e) => e.key))).toEqual(new Set(["hond"]));
  });

  it.each([
    ["not due again today", 9 * DAY],
    ["missed and due again today", 6 * HOUR],
  ])("before the first look, it is on no list, at any look (%s)", async (_, wait) => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        cards([
          { key: "kat", id: 1, due: DAY0 - HOUR },
          { key: "hond", id: 2, due: DAY0 - HOUR },
          // The other side of the same word, not started: the word had its answer today.
          { key: "kat", id: 3, noteId: 1000 },
        ]),
      ],
    });
    const file = cards([{ key: "kat", id: 1, due: DAY0 + wait, lastReview: DAY0 + HOUR }], {
      origin: "apkg",
    }) as Extract<AppEvent, { type: "NativeNotesAdded" }>;
    file.reviews = [{ cardId: 1, at: DAY0 + HOUR, rating: 1, kind: "review", durationMs: 1000 }];
    await kit.repo.appendAll(await newInImport(kit.repo, "nl", [file]));
    const first = (await kit.services.today())!;
    expect(first.plan.steps.flatMap((s) => s.items)).toEqual(["c:2"]);
    expect((await kit.services.today())!.progress).toEqual(first.progress);
  });
});

describe("what a second import says (texts 22 to 25)", () => {
  const file = (change: (notes: ReturnType<typeof collection>["notes"]) => void = () => {}) => {
    const col = collection({ kat: 3, hond: 2, huis: 0 });
    change(col.notes);
    return deckFile(col);
  };
  const answeredInAnki =
    (...days: number[]) =>
    (notes: ReturnType<typeof collection>["notes"]) => {
      notes[0]!.since = days.map((d) => ({ at: NOW + d * DAY, ease: 3 }));
      notes[0]!.interval = 30;
    };
  const onHold =
    (...which: number[]) =>
    (notes: ReturnType<typeof collection>["notes"]) => {
      for (const i of which) notes[i]!.suspended = true;
    };
  /** `first` imported, and then `later` ten days after it. */
  const twice = async (first: File, later: File) => {
    const s = await setup({ mode: "native" });
    await importFile(s, first);
    s.tick(10 * DAY);
    return { s, said: summaryText(await importFile(s, later)) };
  };
  const ALL = "You already have all 3 cards of this file.";

  it("nothing new", async () => {
    const same = await file();
    expect((await twice(same, same)).said).toBe(ALL);
  });

  it.each([
    [[1, 9], "They got 2 new reviews from Anki."],
    [[1], "They got 1 new review from Anki."],
  ])("only reviews are new, on days %j", async (days, got) => {
    const later = await file(answeredInAnki(...days));
    const { s, said } = await twice(await file(), later);
    expect(said).toBe(`${ALL} ${got}`);
    // The same file once more brings none.
    expect(summaryText(await importFile(s, later))).toBe(ALL);
  });

  it("some were there", async () => {
    const first = await deckFile(collection({ kat: 3, hond: 2 }));
    const { said } = await twice(first, await file(answeredInAnki(1, 9)));
    expect(said).toContain("You already had 2 of these cards. They got 2 new reviews from Anki.");
  });

  it.each([
    [[0], "1 card is suspended in Anki, so Vuurtoren suspended it too."],
    [[0, 1], "2 cards are suspended in Anki, so Vuurtoren suspended them too."],
  ])("on hold: %j, and back again", async (which, held) => {
    const s = await setup({ anki: collection({ kat: 3, hond: 2, huis: 0 }), mode: "native" });
    await s.live.moveFromAnki();
    onHold(...which)(s.anki.col.notes);
    s.tick(10 * DAY);
    expect(summaryText(await s.live.moveFromAnki())).toBe(`${ALL} ${held}`);
    expect(summaryText(await s.live.moveFromAnki())).toBe(ALL);
    for (const n of s.anki.col.notes) n.suspended = false;
    s.tick(10 * DAY);
    const back =
      which.length === 1
        ? "1 card is no longer suspended in Anki, so it comes back in Vuurtoren too."
        : "2 cards are no longer suspended in Anki, so they come back in Vuurtoren too.";
    expect(summaryText(await s.live.moveFromAnki())).toBe(`${ALL} ${back}`);
  });

  it("a change of the date by hand in Anki is no review", async () => {
    const later = await file((notes) => {
      notes[0]!.since = [
        { at: NOW + DAY, ease: 0 },
        { at: NOW + 2 * DAY, ease: 3 },
      ];
    });
    expect((await twice(await file(), later)).said).toBe(`${ALL} They got 1 new review from Anki.`);
  });

  it("two together: new reviews and a card on hold", async () => {
    const later = await file((notes) => {
      answeredInAnki(1)(notes);
      onHold(1)(notes);
    });
    expect((await twice(await file(), later)).said).toBe(
      `${ALL} They got 1 new review from Anki. 1 card is suspended in Anki, so Vuurtoren suspended it too.`,
    );
  });

  it("an import that stops says nothing, and the next run counts what it wrote", async () => {
    const later = await file(answeredInAnki(1));
    const s = await setup({ mode: "native" });
    await importFile(s, await file());
    s.tick(10 * DAY);
    s.failAfter(0);
    await expect(importFile(s, later)).rejects.toThrow();
    s.failAfter(Infinity);
    // Nothing of the stopped run was stored, so the cards that were here are named as such.
    const done = await importFile(s, later);
    expect(done).toMatchObject({ newReviews: 1, onHold: 0, back: 0 });
    expect(summaryText(done)).toBe(`${ALL} They got 1 new review from Anki.`);
    expect(summaryText(await importFile(s, later))).toBe(ALL);
  });
});
