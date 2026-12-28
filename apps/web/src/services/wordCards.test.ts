/** Words of the day's list without a card: Review shows them, and the first answer writes the card. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type DayPlan, type ItemRef, formatWait, knownSchedule, ref } from "@app/core";
import type { AppEvent } from "@app/db";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  MIN,
  type TodayKit,
  answered,
  cards,
  closeAll,
  dueCards,
  finishCard,
  joinWords,
  saved,
  starterList,
  stateSet,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";
import { createAsked } from "./asked.js";
import { timeLimit } from "./timeLimit.js";

afterEach(closeAll);

const tapped = (key: string): AppEvent => ({ type: "WordLookedUp", lang: "nl", key, textId: "t" });

/** A day whose flashcards are these refs. */
const planOf = (items: ItemRef[], day = DAY0): AppEvent => {
  const plan: DayPlan = {
    day,
    dayEnd: day + DAY,
    stop: "A1",
    minutes: 20,
    pace: 30,
    cardPace: 9,
    lessonSize: 10,
    steps: [{ kind: "words", items }],
    spread: 0,
    grammarSaved: 0,
  };
  return { type: "TodayPlanned", lang: "nl", day, dayEnd: day + DAY, plan };
};

/** Two due cards (100 and 101), and tapped words without a card. */
async function setup(items: ItemRef[], o: Kit = {}) {
  const kit = await todaySetup({
    starter: [],
    ...o,
    events: [
      ...usedApp(),
      dueCards(2),
      ...["gracht", "brug", "haven"].map((k) => tapped(k)),
      ...(o.events ?? []),
    ],
  });
  await kit.repo.append(planOf(items));
  return kit;
}
const DUE = [ref.card(100), ref.card(101)];
const NEW = ["gracht", "brug"].map(ref.newWord);

type Queue = Awaited<ReturnType<TodayKit["services"]["reviewQueue"]>>;
const wordsOf = (q: Queue) => q.cards.map((c) => c.word);
const idOf = (q: Queue, word: string) => q.cards.find((c) => c.word === word)!.cardId;
const head = async (kit: TodayKit) => (await kit.repo.head()).seq;
/** What the screens count, and how the words stand. */
const counts = async (kit: TodayKit) => ({
  overview: await kit.services.reviewOverview(),
  decks: await kit.services.nativeDecks(),
  states: (await kit.repo.words("nl")).map((w) => [w.key, w.state, w.noteIds]),
  waiting: await kit.services.savedWaiting(),
  due: await kit.todayWords(),
});

describe("a word of the list without a card", () => {
  it("is asked as an ordinary new flashcard, front first, between the due ones", async () => {
    const kit = await setup([...DUE, ...NEW]);
    const q = await kit.services.reviewQueue();
    expect(wordsOf(q)).toEqual(["card0", "gracht", "card1", "brug"]);
    expect(q).toMatchObject({ due: 2, fresh: 2, remaining: 4, waiting: 0, nextDue: null });
    const [, card] = q.cards;
    expect(card).toMatchObject({
      isNew: true,
      layout: "vocab",
      gloss: "gracht-en",
      newWord: "gracht",
      spoken: "gracht",
    });
    // The four buttons as on any new card.
    expect(card!.intervals).toEqual({ 1: "1m", 2: "6m", 3: "10m", 4: expect.any(String) });
    expect(q.cards[0]!.newWord).toBeUndefined();
  });

  it("says on its buttons what its first answer gives, and writes nothing for that (307)", async () => {
    const kit = await setup([...DUE, ...NEW]);
    const id = idOf(await kit.services.reviewQueue(), "gracht");
    const at = await head(kit);
    const says = (await kit.services.reviewIntervals!(id))!;
    expect(says).toMatchObject({ 1: "1m", 2: "6m", 3: "10m", 4: expect.stringMatching(/^\d+d$/) });
    expect(await head(kit)).toBe(at);
    await kit.services.answerReview(id, 4, 1000);
    const { due, lastReview } = (await kit.repo.nativeCard("nl", id))!.card.schedule!;
    expect(formatWait(due, lastReview)).toBe(says[4]);
  });

  it("opening Review writes nothing and changes no count, also twice at once", async () => {
    const kit = await setup([...DUE, ...NEW]);
    await kit.services.reviewQueue();
    const [seq, before] = [await head(kit), await counts(kit)];
    expect(before).toMatchObject({
      due: ["card0", "card1", "brug", "gracht"].map((key) => ({ key })),
    });
    const [a, b] = await Promise.all([kit.services.reviewQueue(), kit.services.reviewQueue()]);
    expect(a).toEqual(b);
    expect(await head(kit)).toBe(seq);
    expect(await counts(kit)).toEqual(before);
    expect(await kit.services.reviewOverview()).toMatchObject({ due: 2, fresh: 2 });
  });

  it("a word that was not asked is as before the next day: tapped, without a card", async () => {
    const kit = await setup([...DUE, ...NEW]);
    const q = await kit.services.reviewQueue();
    await kit.services.answerReview(idOf(q, "gracht"), 3, 2000);
    kit.clock.set(AT_9 + DAY);
    expect(await kit.repo.nativeKeyCards("nl", ["brug"], DAY0)).toEqual([]);
    expect((await kit.repo.word("nl", "brug"))!.state).toBe("seen");
    expect(await kit.services.savedWaiting()).toBeNull();
  });

  it("the first answer writes the card with it, in one write, and is the word's answer", async () => {
    const kit = await setup([...DUE, ...NEW]);
    const q = await kit.services.reviewQueue();
    const seq = await head(kit);
    const id = idOf(q, "gracht");
    const { reviewId } = await kit.services.answerReview(id, 3, 2000);
    expect((await kit.repo.events()).slice(seq).map((e) => e.event.type)).toEqual([
      "NativeNotesAdded",
      "CardReviewed",
    ]);
    const [held] = await kit.repo.nativeKeyCards("nl", ["gracht"], DAY0);
    expect(held!.card.id).toBe(id);
    // In its step of 10 minutes, and the others go first (307).
    expect(held!.card.schedule!.due).toBe(AT_9 + 10 * MIN);
    const next = await kit.services.reviewQueue();
    expect(wordsOf(next)).toEqual(["card0", "brug", "card1"]);
    expect(next).toMatchObject({ due: 2, fresh: 1, waiting: 1, steps: 1 });
    // Undo asks it again, as any other card.
    await kit.services.undoReview(id, reviewId);
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "gracht", "card1", "brug"]);
  });

  it("an answer that can't be saved leaves no card behind, and a second try writes both", async () => {
    let fails = false;
    const kit = await setup(NEW, {
      driver: (d) => ({
        ...d,
        exec: (sql, params) =>
          fails && sql.includes("INTO native_reviews")
            ? Promise.reject(new Error("disk full"))
            : d.exec(sql, params),
      }),
    });
    const id = idOf(await kit.services.reviewQueue(), "gracht");
    const seq = await head(kit);
    fails = true;
    await expect(kit.services.answerReview(id, 3, 2000)).rejects.toThrow("disk full");
    // Neither of the two is written: they are one write.
    expect(await head(kit)).toBe(seq);
    expect(await kit.repo.nativeKeyCards("nl", ["gracht"], DAY0)).toEqual([]);
    fails = false;
    await kit.services.answerReview(id, 3, 2000);
    const [held] = await kit.repo.nativeKeyCards("nl", ["gracht"], DAY0);
    expect(held).toMatchObject({ card: { id }, answeredToday: true });
  });

  it("I know it on its first flashcard takes the word off the list, and Undo brings it back", async () => {
    const kit = await setup([...DUE, ...NEW]);
    const { newWord, cardId } = (await kit.services.reviewQueue()).cards[1]!;
    const { undo } = await kit.services.markKnown!(await kit.services.inspectWord(newWord!));
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "brug", "card1"]);
    // An answer that was still on its way changes nothing.
    expect(await kit.services.answerReview(cardId, 3, 1000)).toMatchObject({ elsewhere: true });
    await kit.services.undoKnown!(undo!);
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "gracht", "card1", "brug"]);
  });

  it("a missed one comes back in its minute, and not before while others are left", async () => {
    const kit = await setup(NEW);
    const [first] = (await kit.services.reviewQueue()).cards;
    await kit.services.answerReview(first!.cardId, 1, 2000);
    const retries = { day: DAY0, ids: [first!.cardId] };
    const soon = await kit.services.reviewQueue(undefined, retries);
    expect([wordsOf(soon), soon.waiting]).toEqual([["brug"], 1]);
    kit.clock.set(AT_9 + 2 * MIN);
    expect(wordsOf(await kit.services.reviewQueue(undefined, retries))).toEqual(["gracht", "brug"]);
  });

  it("the last missed one comes forward when nothing else is left", async () => {
    const kit = await setup([NEW[0]!]);
    const [first] = (await kit.services.reviewQueue()).cards;
    await kit.services.answerReview(first!.cardId, 1, 2000);
    const q = await kit.services.reviewQueue(undefined, { day: DAY0, ids: [first!.cardId] });
    expect(wordsOf(q)).toEqual(["gracht"]);
  });

  it("the app closes before the answer is saved: the next start writes card and answer", async () => {
    const kit = await setup(NEW, { asked: true });
    const [first] = (await kit.services.reviewQueue()).cards;
    const seq = await head(kit);
    // Kept with the press, and the page goes before the save has its turn.
    void kit.services.keepReview!(first!.cardId, 3, 2000, AT_9);
    expect(await head(kit)).toBe(seq);
    kit.clock.set(AT_9 + MIN);
    const next = createAsked(kit.storage, kit.repo.deviceId);
    await next.again({ review: kit.reviewAgain });
    const [held] = await kit.repo.nativeKeyCards("nl", ["gracht"], DAY0);
    expect(held!.card).toMatchObject({ id: first!.cardId, schedule: { lastReview: AT_9 } });
    expect(kit.storage.getItem("vuurtoren.asked")).toBeNull();
  });

  it("a due word practiced before, in two skills, is one flashcard that does both", async () => {
    const kit = await setup([ref.item("vis", "recall"), ref.item("vis", "recognition"), ...DUE], {
      events: [
        answered("vis", DAY0 - 3 * DAY, { due: DAY0 - DAY }),
        answered("vis", DAY0 - 3 * DAY + 1, { skill: "recognition", due: DAY0 - DAY }),
      ],
    });
    const q = await kit.services.reviewQueue();
    expect(wordsOf(q)).toEqual(["vis", "card0", "card1"]);
    // It is due, not new.
    expect(q).toMatchObject({ due: 3, fresh: 0 });
    expect(q.cards[0]!.newWord).toBeUndefined();
    await finishCard(kit, q.cards[0]!.cardId);
    expect((await kit.today.reviewPlan())!.open).toEqual(DUE);
    expect(await kit.services.reviewOverview()).toMatchObject({ due: 2, fresh: 0 });
  });

  it("a due word whose card was never answered counts as due", async () => {
    const kit = await setup([ref.item("vis", "recall")], {
      events: [
        answered("vis", DAY0 - 3 * DAY, { due: DAY0 - DAY }),
        cards([{ key: "vis", id: 900 }]),
      ],
    });
    expect(await kit.services.reviewQueue()).toMatchObject({
      due: 1,
      fresh: 0,
      cards: [{ cardId: 900 }],
    });
    expect(await kit.services.reviewOverview()).toMatchObject({ due: 1, fresh: 0 });
  });

  it("another meaning is a word of its own (68)", async () => {
    const kit = await setup([ref.newWord("bank"), ref.newWord("bank~bench")], {
      events: [tapped("bank"), tapped("bank~bench")],
      wordCards: {
        dictionaryHere: async () => ({
          found: { bank: [{ pos: "noun", glosses: ["bank", "bench"], article: "de" }] },
          pack: true,
        }),
      },
    });
    const q = await kit.services.reviewQueue();
    expect(q.cards.map((c) => [c.word, c.gloss])).toEqual([
      ["de bank", "bank"],
      ["de bank", "bench"],
    ]);
  });

  it("a word of the starter list has the starter's own card, so its level skips it", async () => {
    const starter = starterList(1, 500, { 7: "gracht" });
    const kit = await setup(NEW, {
      wordCards: { starterWords: async () => starter },
    });
    const q = await kit.services.reviewQueue();
    expect(q.cards[0]).toMatchObject({ word: "gracht", gloss: "english 7" });
    await kit.services.answerReview(q.cards[0]!.cardId, 3, 2000);
    const [held] = await kit.repo.nativeKeyCards("nl", ["gracht"], DAY0);
    expect(held!.card.noteId).toBe(1_000_000_000_000 + 14);
  });
});

describe("a word that changed meanwhile", () => {
  it("got a card by hand: that one is asked, and answered from an open screen", async () => {
    const kit = await setup(NEW);
    const [open] = (await kit.services.reviewQueue()).cards;
    await kit.repo.append(saved(["gracht"], 7000));
    const now = await kit.services.reviewQueue();
    expect(idOf(now, "gracht")).toBe(7000);
    const { reviewId } = await kit.services.answerReview(open!.cardId, 1, 2000);
    const held = await kit.repo.nativeKeyCards("nl", ["gracht"], DAY0);
    expect(held.map((h) => [h.card.id, h.answeredToday])).toEqual([[7000, true]]);
    // The missed card comes back, and Undo finds it, by the id that the screen has.
    const retries = { day: DAY0, ids: [open!.cardId] };
    kit.clock.set(AT_9 + 2 * MIN);
    expect((await kit.services.reviewQueue(undefined, retries)).cards[0]!.cardId).toBe(7000);
    await kit.services.undoReview(open!.cardId, reviewId);
    expect((await kit.repo.nativeCard("nl", 7000))!.card.schedule).toBeUndefined();
  });

  it("was put on hold: it is not asked, no second card is made, and the day can end", async () => {
    const kit = await setup([NEW[0]!, ...DUE], {
      events: [cards([{ key: "gracht", id: 7000, suspended: true }])],
    });
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "card1"]);
    expect(kit.today.notAskedOn(DAY0)).toEqual(new Set([NEW[0]]));
  });

  it("went into another word: one card, under the word that stayed", async () => {
    const kit = await setup([ref.newWord("grachten"), ref.card(7000)], {
      events: [
        cards([{ key: "gracht", id: 7000, due: DAY0 - DAY }]),
        cards([{ key: "grachten", id: 7100 }]),
        {
          type: "NativeCardsMerged",
          lang: "nl",
          merges: [
            {
              keep: 7_000_000,
              from: [7_100_000],
              fill: {},
              more: {},
              cards: [],
              moves: [{ from: 7100, to: 7000 }],
            } as never,
          ],
        },
      ],
    });
    expect((await kit.services.reviewQueue()).cards.map((c) => c.cardId)).toEqual([7000]);
  });

  it.each([
    ["a new word and a due card", ref.newWord("grachten"), { due: DAY0 - DAY }, []],
    ["a new word and a card without an answer", ref.newWord("grachten"), {}, []],
    [
      "a word to check and a due card",
      ref.known("grachten"),
      { due: DAY0 - DAY },
      [stateSet("grachten", "known")],
    ],
  ])("%s became one word: one flashcard, which does both", async (_, other, card, more) => {
    const kit = await setup([other, ref.card(7000)], {
      events: [
        cards([{ key: "gracht", id: 7000, ...card }]),
        cards([{ key: "grachten", id: 7100 }]),
        ...more,
      ],
    });
    await joinWords(kit.repo, "gracht", "grachten");
    const q = await kit.services.reviewQueue();
    expect(q.cards.map((c) => c.cardId)).toEqual([7000]);
    expect([q.due + q.fresh, q.remaining]).toEqual([1, 1]);
    await finishCard(kit, 7000);
    expect((await kit.today.reviewPlan())!.open).toEqual([]);
    expect((await kit.services.reviewQueue()).cards).toEqual([]);
  });

  it("got another English by a sync: the next opening has it", async () => {
    let gloss = "canal";
    const kit = await setup(NEW, {
      wordCards: {
        dictionaryHere: async (lemmas) => ({
          found: Object.fromEntries(
            lemmas.map((l) => [l, [{ pos: "noun", glosses: [gloss], article: null }]]),
          ),
          pack: true,
        }),
      },
    });
    const glosses = async () => (await kit.services.reviewQueue()).cards.map((c) => c.gloss);
    expect(await glosses()).toEqual(["canal", "canal"]);
    gloss = "moat";
    // Kept until something comes in.
    expect(await glosses()).toEqual(["canal", "canal"]);
    kit.dropCaches();
    expect(await glosses()).toEqual(["moat", "moat"]);
  });

  describe("has an id that another word's card has", () => {
    /** "sluis" on the id of the card of "gracht", away for a month. */
    const other = (id: number) =>
      cards([
        { key: "sluis", id, noteId: id - 1, due: DAY0 + 30 * DAY, lastReview: DAY0 - 3 * DAY },
      ]);
    const keysOf = async (kit: TodayKit, key: string) =>
      (await kit.repo.nativeKeyCards("nl", [key], DAY0)).map((h) => h.card);

    it("since it was shown: the answer is for its own word, on a free id, and Undo finds it", async () => {
      const kit = await setup([NEW[0]!, ...DUE]);
      const id = idOf(await kit.services.reviewQueue(), "gracht");
      await kit.repo.append(other(id));
      kit.dropCaches();
      const before = await keysOf(kit, "sluis");
      const { reviewId } = await kit.services.answerReview(id, 1, 1000, undefined, 0);
      expect(reviewId).not.toBe("");
      expect(await keysOf(kit, "sluis")).toEqual(before);
      const [card, ...more] = await keysOf(kit, "gracht");
      expect(more).toEqual([]);
      expect(card).toMatchObject({ schedule: { lastReview: AT_9 } });
      expect(card!.id).not.toBe(id);
      expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "card1"]);
      // The screen still has the id that it was shown with.
      kit.clock.set(AT_9 + 2 * MIN);
      const retries = { day: DAY0, ids: [id] };
      expect(wordsOf(await kit.services.reviewQueue(undefined, retries))[0]).toBe("gracht");
      await kit.services.undoReview(id, reviewId);
      expect((await keysOf(kit, "gracht"))[0]!.schedule).toBeUndefined();
      expect(await keysOf(kit, "sluis")).toEqual(before);
    });

    it("before it was shown: two devices give it the same free id and make one card", async () => {
      const [a, b] = await twoDevices();
      const id = idOf(await a.services.reviewQueue(), "gracht");
      await a.repo.append(other(id));
      await sync(a, b);
      const [onA, onB] = [await a.services.reviewQueue(), await b.services.reviewQueue()];
      const free = idOf(onA, "gracht");
      expect(free).not.toBe(id);
      expect(idOf(onB, "gracht")).toBe(free);
      await a.services.answerReview(free, 3, 1000);
      b.clock.set(AT_9 + MIN);
      await b.services.answerReview(free, 3, 1000);
      await sync(a, b);
      expect((await keysOf(a, "gracht")).map((c) => c.id)).toEqual([free]);
      expect(await keysOf(b, "gracht")).toEqual(await keysOf(a, "gracht"));
      expect(await a.repo.nativeCardReviews("nl", [free])).toHaveLength(2);
      expect((await a.repo.nativeCard("nl", id))!.note.key).toBe("sluis");
    });

    it("the starter's own id: the word gets one of its own, with the starter's text", async () => {
      const kit = await setup(NEW, {
        wordCards: { starterWords: async () => starterList(1, 500, { 7: "gracht" }) },
      });
      const id = 1_000_000_000_000 + 15;
      await kit.repo.append(other(id));
      const q = await kit.services.reviewQueue();
      expect(q.cards[0]).toMatchObject({ word: "gracht", gloss: "english 7" });
      expect(q.cards[0]!.cardId).toBeLessThan(1_000_000_000_000);
    });
  });

  /** Both have the same list, begun on the first, so that neither makes it again. */
  const twoDevices = async () => {
    const a = await setup([DUE[0]!, ...NEW], { deviceId: "a" });
    const b = await todaySetup({ deviceId: "b", starter: [] });
    await a.services.answerReview(100, 3, 1000);
    await sync(a, b);
    return [a, b] as const;
  };

  it("two devices make the same card offline, and both answers count after a sync", async () => {
    const [a, b] = await twoDevices();
    const [onA, onB] = [await a.services.reviewQueue(), await b.services.reviewQueue()];
    expect(idOf(onA, "gracht")).toBe(idOf(onB, "gracht"));
    await a.services.answerReview(idOf(onA, "gracht"), 3, 2000);
    b.clock.set(AT_9 + MIN);
    await b.services.answerReview(idOf(onB, "gracht"), 1, 2000);
    await sync(a, b);
    const cardOn = async (k: TodayKit) => k.repo.nativeKeyCards("nl", ["gracht"], DAY0);
    const [ca, cb] = [await cardOn(a), await cardOn(b)];
    expect(ca).toHaveLength(1);
    expect(cb).toEqual(ca);
    expect(await a.repo.nativeCardReviews("nl", [ca[0]!.card.id])).toHaveLength(2);
    // Both screens still open: the word has its answer of today.
    expect(wordsOf(await a.services.reviewQueue())).toEqual(["brug"]);
    expect(wordsOf(await b.services.reviewQueue())).toEqual(["brug"]);
  });

  it("answered on another device while its card is on the screen: nothing is stored twice", async () => {
    const [a, b] = await twoDevices();
    const q = await a.services.reviewQueue();
    await b.services.reviewQueue();
    await b.services.answerReview(q.cards[0]!.cardId, 3, 2000);
    await sync(a, b);
    expect(await a.services.answerReview(q.cards[0]!.cardId, 1, 2000)).toMatchObject({
      elsewhere: true,
    });
  });
});

describe("English", () => {
  /** A device without a pack, whose server says `english` or does not answer. */
  const noPack = (english: Record<string, string>, server: () => Promise<unknown>) =>
    ({
      wordCards: {
        dictionaryHere: async () => ({ found: {}, pack: false }),
        searchDictionary: async (lemmas: string[]) => {
          await server();
          return Object.fromEntries(
            lemmas.flatMap((l) =>
              english[l] ? [[l, [{ pos: "noun", glosses: [english[l]!], article: null }]]] : [],
            ),
          );
        },
      },
    }) satisfies Kit;

  it("a word without any gets no card, leaves the list for the day, and its part can end", async () => {
    const kit = await setup(NEW, {
      wordCards: {
        dictionaryHere: async () => ({
          found: { gracht: [{ pos: "noun", glosses: ["canal"], article: "de" }] },
          pack: true,
        }),
      },
    });
    const q = await kit.services.reviewQueue();
    expect(wordsOf(q)).toEqual(["de gracht"]);
    expect(kit.today.notAskedOn(DAY0)).toEqual(new Set([ref.newWord("brug")]));
    expect(await kit.services.reviewOverview()).toMatchObject({ fresh: 1 });
    await kit.services.answerReview(q.cards[0]!.cardId, 3, 2000);
    // Its step is all that is left of the part.
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["de gracht"]);
    await kit.services.answerReview(q.cards[0]!.cardId, 3, 2000);
    expect((await kit.services.reviewQueue()).cards).toEqual([]);
    expect((await kit.today.reviewPlan())!.open).toEqual([]);
  });

  it("no internet: Review opens at once with the cards that are there, the words come later", async () => {
    let answer!: () => void;
    const kit = await setup(
      [...DUE, ...NEW],
      noPack({ gracht: "canal", brug: "bridge" }, () => new Promise<void>((r) => (answer = r))),
    );
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "card1"]);
    expect(kit.today.notAskedOn(DAY0).size).toBe(0);
    answer();
    await new Promise((r) => setTimeout(r, 0));
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["card0", "gracht", "card1", "brug"]);
  });

  it("only words that wait for the server: Review waits its usual limit and opens empty", async () => {
    let on = false;
    const kit = await setup(NEW, {
      ...noPack({ gracht: "canal", brug: "bridge" }, async () => {
        if (!on) throw new Error("no internet");
      }),
    });
    const q = await kit.services.reviewQueue();
    expect(q.cards).toEqual([]);
    // Not noted as impossible: the next opening has them.
    expect(kit.today.notAskedOn(DAY0).size).toBe(0);
    on = true;
    kit.clock.set(AT_9 + MIN);
    expect(wordsOf(await kit.services.reviewQueue())).toEqual(["gracht", "brug"]);
  });

  it("a silent server holds Review no longer than the limit", async () => {
    const waits: number[] = [];
    const kit = await setup(NEW, {
      ...noPack({}, () => new Promise(() => undefined)),
      practice: {},
      serverLimit: (ms: number) => {
        waits.push(ms);
        return { over: () => false, wait: async (_ask: unknown, late: unknown) => late } as never;
      },
    });
    expect((await kit.services.reviewQueue()).cards).toEqual([]);
    expect(waits).toEqual([10_000]);
  });
});

it("Today only asks which words can have a card: it reads no ids, and Review has them after it", async () => {
  const kit = await setup(NEW);
  const ids = vi.spyOn(kit.repo, "nativeMerged");
  expect(await kit.wordCards.make(["gracht", "brug"], { look: true })).toMatchObject({
    without: [],
    later: [],
  });
  expect(ids).not.toHaveBeenCalled();
  expect([...(await kit.wordCards.make(["gracht", "brug"])).made.keys()]).toEqual([
    "gracht",
    "brug",
  ]);
});

describe("words that wait for the server", () => {
  /** The server says something `after` ms, when Review waits no longer than 20. */
  const slow = async (server: () => Promise<Record<string, never[]>>) => {
    const came: boolean[] = [];
    const kit = await setup(NEW, {
      wordCards: {
        dictionaryHere: async () => ({ found: {}, pack: false }),
        searchDictionary: async () => {
          await new Promise((r) => setTimeout(r, 60));
          return server();
        },
      },
      serverLimit: () => timeLimit(20, (late) => void late.then((yes) => came.push(yes))),
    });
    expect((await kit.services.reviewQueue()).cards).toEqual([]);
    expect(came).toEqual([]);
    await expect.poll(() => came).toHaveLength(1);
    return came[0];
  };

  it("a late answer counts as one, so that lessons don't take the server for silent", async () => {
    expect(await slow(async () => ({ gracht: [], brug: [] }))).toBe(true);
  });

  it("a late failure does not", async () => {
    expect(await slow(() => Promise.reject(new Error("no internet")))).toBe(false);
  });

  describe("asked again", () => {
    const TODAY = { today: true } as const;
    /** A server that is away until `on`; `hold` keeps its answers back. */
    const failing = async () => {
      const at = { on: false, asked: 0, open: 0, most: 0, hold: null as Promise<void> | null };
      const kit = await setup(NEW, {
        wordCards: {
          dictionaryHere: async () => ({ found: {}, pack: false }),
          searchDictionary: async (lemmas) => {
            at.asked++;
            at.most = Math.max(at.most, ++at.open);
            await at.hold;
            at.open--;
            if (!at.on) throw new Error("no internet");
            const entry = { pos: "noun", glosses: ["canal"], article: null };
            return Object.fromEntries(lemmas.map((l) => [l, [entry]]));
          },
        },
      });
      const read = (o: { today: true; pressed?: true } = { today: true }) =>
        kit.services.reviewQueue(undefined, undefined, o);
      const after = (ms: number) => kit.clock.set(kit.clock.now() + ms);
      expect(await read()).toMatchObject({ cards: [], waits: 2 });
      expect(at.asked).toBe(1);
      return { kit, at, read, after };
    };

    it("Try again asks at once, a look that nobody pressed only after 10 seconds", async () => {
      const { kit, at, read, after } = await failing();
      after(1000);
      await read();
      await kit.services.today();
      expect(at.asked).toBe(1);
      // One question for one press, also when it fails.
      expect(await read({ ...TODAY, pressed: true })).toMatchObject({ cards: [], waits: 2 });
      expect(at.asked).toBe(2);
      // The 10 seconds count from the press.
      after(9999);
      await read();
      expect(at.asked).toBe(2);
      at.on = true;
      expect(wordsOf(await read({ ...TODAY, pressed: true }))).toEqual(NEW.map((r) => r.slice(2)));
      expect(at.asked).toBe(3);
    });

    it("pressed twice while the server is still asked: one question", async () => {
      const { at, read, after } = await failing();
      let answer = () => {};
      at.hold = new Promise((r) => (answer = r));
      at.on = true;
      after(1000);
      const both = [read({ ...TODAY, pressed: true }), read({ ...TODAY, pressed: true })];
      await vi.waitFor(() => expect(at.open).toBe(1));
      await new Promise((r) => setTimeout(r, 50));
      answer();
      for (const q of await Promise.all(both)) expect(q.cards).toHaveLength(2);
      expect([at.asked, at.most]).toEqual([2, 1]);
    });

    it("the press asks when Today asked long ago too, and only once", async () => {
      const { at, read, after } = await failing();
      after(MIN);
      await read({ ...TODAY, pressed: true });
      expect(at.asked).toBe(2);
    });
  });

  it("Review says how many: they are not shown, and not taken for words without English", async () => {
    let on = false;
    const kit = await setup([DUE[0]!, ...NEW, ref.newWord("haven")], {
      wordCards: {
        dictionaryHere: async (lemmas) => ({
          found: lemmas.includes("haven")
            ? { haven: [{ pos: "noun", glosses: ["harbor"], article: "de" }] }
            : {},
          pack: false,
        }),
        searchDictionary: async (lemmas) => {
          if (!on) throw new Error("no internet");
          // It knows one of the two.
          return Object.fromEntries(
            lemmas.map((l) => [
              l,
              l === "gracht" ? [{ pos: "noun", glosses: ["canal"], article: null }] : [],
            ]),
          );
        },
      },
    });
    const first = await kit.services.reviewQueue();
    expect([wordsOf(first), first.waits]).toEqual([["card0", "de haven"], 2]);
    await kit.services.answerReview(100, 3, 1000);
    await finishCard(kit, idOf(first, "de haven"));
    // Nothing but these two is left of the list.
    expect(await kit.services.reviewQueue()).toMatchObject({ cards: [], waits: 2 });
    on = true;
    kit.clock.set(AT_9 + MIN);
    const then = await kit.services.reviewQueue();
    expect([wordsOf(then), then.waits]).toEqual([["gracht"], 0]);
  });
});

describe("a check of I know it on Review", () => {
  /** "huis" remembered on two days, marked I know it yesterday, its check on today's list. */
  const checked = async (o: Kit = {}) => {
    const kit = await setup([...DUE, ref.known("huis")], {
      ...o,
      events: [
        { type: "SettingChanged", key: "start:nl", value: DAY0 - 20 * DAY },
        cards([{ key: "huis", id: 7000, due: DAY0 - 9 * DAY, lastReview: DAY0 - 19 * DAY }]),
      ],
    });
    const at = async (when: number, work: () => Promise<unknown>) => {
      kit.clock.set(when);
      await work();
    };
    await at(AT_9 - 9 * DAY, () => kit.services.answerReview(7000, 3, 1000));
    await at(AT_9 - 5 * DAY, () => kit.services.answerReview(7000, 3, 1000));
    await at(AT_9 - DAY, async () => {
      const { schedule } = (await kit.repo.nativeCard("nl", 7000))!.card;
      await kit.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "known",
        notSooner: true,
        changes: [{ cardId: 7000, schedule: knownSchedule(schedule, AT_9 - DAY, () => 0.5) }],
      });
    });
    kit.clock.set(AT_9);
    // A list that was begun is not made again.
    await kit.services.answerReview(100, 3, 1000);
    return kit;
  };
  /** The other due cards came in with a date, which marks them too, long before the start day. */
  const marks = async (kit: TodayKit, of = "huis") =>
    (await kit.repo.knownMarks("nl")).flatMap((m) => (m.key === of ? [m.key] : []));
  const card = async (kit: TodayKit) => (await kit.repo.nativeCard("nl", 7000))!.card.schedule!;

  it("stands where the list has it, although its card is not due", async () => {
    const kit = await checked();
    const q = await kit.services.reviewQueue();
    expect(q.cards.map((c) => c.cardId)).toEqual([101, 7000]);
    expect(q).toMatchObject({ due: 2, fresh: 0 });
  });

  it("Again takes the mark back and the word comes in 10 minutes; Undo gives both back", async () => {
    const kit = await checked();
    const before = await card(kit);
    const seq = await head(kit);
    const { reviewId } = await kit.services.answerReview(7000, 1, 1000);
    expect((await kit.repo.events()).slice(seq).map((e) => e.event.type)).toEqual([
      "CardReviewed",
      "WordStateSet",
    ]);
    expect(await marks(kit)).toEqual([]);
    expect((await kit.repo.word("nl", "huis"))!.state).toBe("learning");
    expect((await card(kit)).due).toBe(AT_9 + 10 * MIN);
    await kit.services.undoReview(7000, reviewId);
    expect(await marks(kit)).toEqual(["huis"]);
    expect(await card(kit)).toEqual(before);
    expect((await kit.repo.word("nl", "huis"))!.state).toBe("known");
    // Still to ask today, and on the lists that follow.
    expect((await kit.today.reviewPlan())!.open).toContain(ref.known("huis"));
  });

  it("the word's other cards come tomorrow, as after a miss in a lesson (239)", async () => {
    const kit = await checked();
    const second = { key: "huis", id: 7001, due: DAY0 + 30 * DAY, lastReview: DAY0 - 9 * DAY };
    await kit.repo.append(cards([second]));
    await kit.services.answerReview(7000, 1, 1000);
    const other = (await kit.repo.nativeCard("nl", 7001))!.card.schedule!;
    expect([(await card(kit)).due, other.due]).toEqual([AT_9 + 10 * MIN, DAY0 + DAY]);
  });

  describe("Undo and the word's other card", () => {
    const second = {
      key: "huis",
      id: 7001,
      due: DAY0 + 30 * DAY,
      lastReview: DAY0 - 9 * DAY,
      stability: 28,
    };
    const other = async (kit: TodayKit) => (await kit.repo.nativeCard("nl", 7001))!.card.schedule!;

    it("gives it its date and memory back with the mark, and it is not on tomorrow's list", async () => {
      const kit = await checked();
      await kit.repo.append(cards([second]));
      const before = [await card(kit), await other(kit)];
      const { reviewId } = await kit.services.answerReview(7000, 1, 1000);
      expect((await other(kit)).due).toBe(DAY0 + DAY);
      expect((await other(kit)).stability).toBeLessThan(5);
      await kit.services.undoReview(7000, reviewId);
      expect([await card(kit), await other(kit)]).toEqual(before);
      expect(await marks(kit)).toEqual(["huis"]);
      kit.clock.set(AT_9 + DAY);
      const items = (await kit.services.today())!.plan.steps.flatMap((s) => s.items);
      expect(items).not.toContain(ref.card(7001));
    });

    it("named by its time, as the screen does before the answer is saved", async () => {
      const kit = await checked({ asked: true });
      await kit.repo.append(cards([second]));
      const before = await other(kit);
      const save = kit.services.keepReview!(7000, 1, 1000, AT_9);
      const undo = kit.services.keepUndo!(7000, AT_9);
      await save();
      await undo();
      expect(await other(kit)).toEqual(before);
      expect(await marks(kit)).toEqual(["huis"]);
    });

    /** The second device has the word and its check too. */
    const pair = async () => {
      const a = await checked({ deviceId: "a" });
      await a.repo.append(cards([second]));
      const b = await todaySetup({ deviceId: "b", starter: [] });
      await sync(a, b);
      return [a, b] as const;
    };

    it("on both devices after a sync", async () => {
      const [a, b] = await pair();
      const before = await other(a);
      const { reviewId } = await a.services.answerReview(7000, 1, 1000);
      await sync(a, b);
      expect((await other(b)).due).toBe(DAY0 + DAY);
      a.clock.set(AT_9 + MIN);
      await a.services.undoReview(7000, reviewId);
      await sync(a, b);
      for (const kit of [a, b]) {
        expect(await other(kit)).toEqual(before);
        expect(await marks(kit)).toEqual(["huis"]);
      }
    });

    it.each(["before", "after"])(
      "an answer of another device that comes in %s the Undo stays",
      async (when) => {
        const [a, b] = await pair();
        const { reviewId } = await a.services.answerReview(7000, 1, 1000);
        await sync(a, b);
        b.clock.set(AT_9 + MIN);
        await b.services.answerReview(7001, 3, 1000);
        const answeredThere = await other(b);
        if (when === "before") await sync(a, b);
        a.clock.set(AT_9 + 2 * MIN);
        await a.services.undoReview(7000, reviewId);
        await sync(a, b);
        for (const kit of [a, b]) {
          expect(await other(kit)).toEqual(answeredThere);
          expect(await marks(kit)).toEqual(["huis"]);
        }
      },
    );
  });

  it("the day after a miss one Good sends it away for a few days (278)", async () => {
    const kit = await checked();
    await kit.services.answerReview(7000, 1, 1000);
    kit.clock.set(AT_9 + DAY);
    await kit.services.answerReview(7000, 3, 1000);
    const days = ((await card(kit)).due - AT_9 - DAY) / DAY;
    expect(days).toBeGreaterThan(1);
    expect(days).toBeLessThan(6);
  });

  it("a missed check keeps the remembered days, and is an Again of today: no sentence", async () => {
    const kit = await checked();
    const read = async () => (await kit.repo.remembered("nl", ["huis"])).get("huis")!;
    const before = await read();
    expect(before).toMatchObject({ rightDays: 2, again: null });
    const { reviewId } = await kit.services.answerReview(7000, 1, 1000);
    expect(await read()).toMatchObject({ rightDays: 2, again: AT_9 });
    // Good in its ten minutes: the day's first answer was Again.
    kit.clock.set(AT_9 + 10 * MIN);
    const second = await kit.services.answerReview(7000, 3, 1000);
    expect((await read()).rightDays).toBe(2);
    await kit.services.undoReview(7000, second.reviewId);
    await kit.services.undoReview(7000, reviewId);
    expect(await read()).toEqual(before);
    expect(await marks(kit)).toEqual(["huis"]);
  });

  it.each([2, 3, 4] as const)("answer %i leaves the mark", async (rating) => {
    const kit = await checked();
    const { reviewId } = await kit.services.answerReview(7000, rating, 1000);
    expect(await marks(kit)).toEqual(["huis"]);
    await kit.services.undoReview(7000, reviewId);
    expect(await marks(kit)).toEqual(["huis"]);
  });

  it("a mark whose check was done stays when its card is missed later, as now", async () => {
    const kit = await checked();
    await kit.services.answerReview(7000, 3, 1000);
    kit.clock.set(AT_9 + 40 * DAY);
    await kit.services.answerReview(7000, 1, 1000);
    expect(await marks(kit)).toEqual(["huis"]);
  });

  it("Undo gives no mark to a word that had none", async () => {
    const kit = await checked();
    await kit.repo.append(stateSet("card1", "learning"));
    kit.clock.set(AT_9 + MIN);
    const { reviewId } = await kit.services.answerReview(101, 1, 1000);
    await kit.services.undoReview(101, reviewId);
    expect(await marks(kit, "card1")).toEqual([]);
  });
});

describe("rounds (304)", () => {
  /** The list as Task 4 gives it: `part` is what Continue on Today opens. */
  const rounds = (part: ItemRef[], more: boolean): Kit => ({
    reviewPlan: async (o) => {
      const event = planOf([...DUE, ...NEW]) as Extract<AppEvent, { type: "TodayPlanned" }>;
      const open = [...DUE, ...NEW];
      return o?.part ? { plan: event.plan, open: part, more } : { plan: event.plan, open };
    },
  });

  it("from Today only the cards of the open round, from Words all of the list", async () => {
    const kit = await setup([], rounds([ref.card(100), NEW[0]!], true));
    const today = await kit.services.reviewQueue(undefined, undefined, { today: true });
    expect(wordsOf(today)).toEqual(["card0", "gracht"]);
    expect(today).toMatchObject({ due: 1, fresh: 1, remaining: 2 });
    expect(wordsOf(await kit.services.reviewQueue())).toHaveLength(4);
    expect(await kit.services.reviewOverview()).toMatchObject({ due: 2, fresh: 2 });
  });

  it("nothing while the round's exercises come next", async () => {
    const kit = await setup([], rounds([], true));
    const q = await kit.services.reviewQueue(undefined, undefined, { today: true });
    expect(q).toMatchObject({ cards: [], due: 0, fresh: 0, remaining: 0 });
  });

  it.each([true, false])(
    "a missed card still waiting, a later round has cards: %s",
    async (more) => {
      const kit = await setup([], rounds([], more));
      await kit.services.answerReview(100, 1, 1000);
      // It comes forward at the end of its own round (307).
      const q = await kit.services.reviewQueue(undefined, undefined, { today: true });
      expect(wordsOf(q)).toEqual(["card0"]);
      expect(q).toMatchObject({ waiting: 0, steps: 1 });
    },
  );
});

it("with words in Anki nothing is asked or made (197)", async () => {
  const kit = await setup(NEW, { profile: { mode: "connected" } });
  const seq = await head(kit);
  expect((await kit.services.reviewQueue()).cards).toEqual([]);
  expect(await kit.services.moreNewCards()).toEqual([]);
  expect(await kit.services.metCards()).toEqual([]);
  expect(await head(kit)).toBe(seq);
});
