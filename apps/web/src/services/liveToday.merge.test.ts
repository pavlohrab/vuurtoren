/**
 * Two cards of one word become one (NativeCardsMerged) while a day's plan names them: the day
 * keeps its lessons, the word is one item and every device shows the same (spec S2, S3, S65).
 */
import {
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type ItemRef,
  answerCard,
  knownSchedule,
  nextStudyDayStart,
  ref,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  answerRef,
  answered,
  cards,
  closeAll,
  dueCards,
  itemsOf,
  joinWords,
  plansMade,
  refsOf,
  starterList,
  sync,
  todaySetup,
  usedApp,
  startAny,
} from "./todayTestKit.js";
import { missedCheck } from "./liveToday.js";

afterEach(closeAll);

const look = async (kit: TodayKit) => (await kit.services.today())!;
const open = async (kit: TodayKit) => (await kit.today.reviewPlan())!.open;

/** A phone and a laptop with the same words, and the phone's plan on both. */
async function pair(events: Kit["events"], o: Kit = {}) {
  const phone = await todaySetup({ starter: [], events: [...events!, ...usedApp()], ...o });
  await look(phone);
  const laptop = await todaySetup({ starter: [], deviceId: "e", ...o });
  await sync(phone, laptop);
  // The laptop's own events came after the plan: it was compared with them once.
  await look(phone);
  phone.clock.set(AT_9 + MIN);
  laptop.clock.set(AT_9 + MIN);
  return { phone, laptop };
}

/** Both devices show the same day, from one plan. */
async function agree(a: TodayKit, b: TodayKit) {
  await sync(a, b);
  const views = [await look(a), await look(b)];
  expect(views[1]).toEqual(views[0]);
  expect(await open(b)).toEqual(await open(a));
  return views[0]!;
}

/** Everything still open, one after the other, as the learner would. No word comes twice. */
async function finish(kit: TodayKit): Promise<ItemRef[]> {
  const did: ItemRef[] = [];
  for (let refs = await open(kit); refs.length; refs = await open(kit)) {
    expect(did).not.toContain(refs[0]);
    did.push(refs[0]!);
    kit.clock.set(kit.clock.now() + MIN);
    await answerRef(kit, refs[0]!);
  }
  return did;
}

const NEAR = [
  { key: "fiets", id: 1, due: DAY0 - DAY + HOUR },
  { key: "fietsen", id: 2, due: DAY0 - DAY },
  { key: "hond", id: 3, due: DAY0 - DAY + 2 * HOUR },
];

describe("a merge on a day with a plan", () => {
  it("two planned cards that become one are one question, and the day ends on both", async () => {
    const { phone, laptop } = await pair([cards(NEAR)]);
    expect(itemsOf((await look(phone)).plan)).toEqual(["c:2", "c:1", "c:3"]);
    const m = await joinWords(laptop.repo, "fiets", "fietsen");
    const stays = ref.card(m.cards[0]!.card);
    const view = await agree(phone, laptop);
    expect(view.progress).toMatchObject({ total: 2, done: 0, lessons: 1 });
    expect(await open(phone)).toEqual([stays, "c:3"]);
    // Review has the word once too.
    const queue = await phone.services.reviewQueue();
    expect(queue.cards.map((c) => ref.card(c.cardId)).sort()).toEqual([stays, "c:3"].sort());
    expect((await startAny(phone))!.lesson.refs).toEqual([stays, "c:3"]);

    await answerRef(phone, stays);
    expect((await agree(phone, laptop)).progress).toMatchObject({ total: 2, done: 1, left: 1 });
    expect(await finish(laptop)).toEqual(["c:3"]);
    expect((await agree(phone, laptop)).progress).toMatchObject({ done: 2, finished: true });
    expect(await plansMade(phone.repo)).toHaveLength(1);
  });

  it.each([1, 2])("card %i answered before the merge is not asked again", async (id) => {
    const { phone, laptop } = await pair([cards(NEAR)]);
    await answerRef(phone, ref.card(id));
    await sync(phone, laptop);
    await joinWords(laptop.repo, "fiets", "fietsen");
    expect((await agree(phone, laptop)).progress).toMatchObject({ total: 2, done: 1 });
    expect(await finish(phone)).toEqual(["c:3"]);
    // S3: the merged card waits for the next day.
    const [card] = await phone.repo.nativeKeyCards("nl", ["fiets"], DAY0);
    expect(card!.card.schedule!.due).toBeGreaterThanOrEqual(DAY0 + DAY);
  });

  it("an answer of a device that did not know of the merge does the item everywhere", async () => {
    const { phone, laptop } = await pair([cards(NEAR)]);
    const m = await joinWords(laptop.repo, "fiets", "fietsen");
    // As 0.4.9 writes it: on the card that went, without the next study day.
    const gone = m.cards[0]!.from[0]!;
    const previous = (await phone.repo.nativeCard("nl", gone))!.card.schedule!;
    const at = phone.clock.now();
    await phone.repo.append({
      type: "CardReviewed",
      lang: "nl",
      cardId: gone,
      rating: 3,
      at,
      durationMs: 1000,
      previous,
      schedule: answerCard(previous, 3, at, {
        options: DEFAULT_DECK_OPTIONS,
        params: [...DEFAULT_FSRS_PARAMS],
        fuzz: false,
      }),
    });
    expect((await agree(phone, laptop)).progress).toMatchObject({ total: 2, done: 1 });
    expect(await finish(laptop)).toEqual(["c:3"]);
  });

  it("two new words that become one are met once", async () => {
    const { phone, laptop } = await pair([
      cards([
        { key: "fiets", id: 1 },
        { key: "fietsen", id: 2 },
        { key: "hond", id: 3 },
      ]),
    ]);
    expect(refsOf((await look(phone)).plan, "n").sort()).toEqual(["fiets", "fietsen", "hond"]);
    await joinWords(phone.repo, "fiets", "fietsen");
    expect((await agree(phone, laptop)).progress).toMatchObject({ total: 2, done: 0 });
    expect((await phone.services.reviewQueue()).cards).toHaveLength(2);
    expect(await finish(laptop)).toHaveLength(2);
    expect((await agree(phone, laptop)).progress).toMatchObject({ done: 2, finished: true });
  });

  it("an exercise of a word that becomes a due card is asked on the card only", async () => {
    // "fietsen" was practiced before it had a card; the card came later and was never answered.
    const { phone, laptop } = await pair([
      cards([
        { key: "fiets", id: 1, due: DAY0 - DAY },
        { key: "fietsen", id: 2 },
      ]),
      answered("fietsen", DAY0 - 3 * DAY, { due: DAY0 - HOUR }),
    ]);
    const x = ref.item("fietsen", "recall");
    expect(itemsOf((await look(phone)).plan).sort()).toEqual(["c:1", x].sort());
    await joinWords(phone.repo, "fiets", "fietsen");
    const { progress } = await agree(phone, laptop);
    expect(progress.total).toBe(2);
    expect(await open(phone)).toEqual(["c:1"]);
    expect(await finish(laptop)).toEqual(["c:1"]);
    expect((await agree(phone, laptop)).progress.finished).toBe(true);
  });

  it("the next day asks the word once, without the old exercises of the word that went", async () => {
    const { phone, laptop } = await pair([
      cards(NEAR),
      answered("fietsen", DAY0 - 3 * DAY, { due: DAY0 + DAY }),
    ]);
    await joinWords(phone.repo, "fiets", "fietsen");
    await finish(phone);
    phone.clock.set(AT_9 + 200 * DAY);
    laptop.clock.set(AT_9 + 200 * DAY);
    const refs = itemsOf((await agree(phone, laptop)).plan);
    expect(refs.filter((r) => /fiets|c:[12]$/.test(r))).toHaveLength(1);
  });

  it("a new day after the merge takes a merged new word once, among the words of its level", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [
        cards([{ key: "fiets", id: 1, deck: "Vuurtoren::Dutch 1–500", position: 4 }]),
        cards([{ key: "fiets", id: 2, deck: "Vuurtoren::Dutch 1–500", position: 9 }], {
          origin: "apkg",
        }),
        cards([{ key: "hond", id: 3, deck: "Vuurtoren::Dutch 1–500", position: 5 }]),
        ...usedApp(),
      ],
    });
    await joinWords(kit.repo, "fiets");
    expect(refsOf((await look(kit)).plan, "n").sort()).toEqual(["fiets", "hond"]);
    expect(await finish(kit)).toHaveLength(2);
  });

  it("the word that went is no new word of a day, also when it was looked up", async () => {
    const kit = await todaySetup({
      starter: starterList(1, 3),
      events: [
        ...usedApp(),
        cards(NEAR),
        { type: "WordLookedUp", lang: "nl", key: "fietsen", textId: "t" },
        { type: "WordLookedUp", lang: "nl", key: "kade", textId: "t" },
      ],
    });
    await joinWords(kit.repo, "fiets", "fietsen");
    const { plan } = await look(kit);
    expect(refsOf(plan, "n").sort()).toEqual(["kade", "w1", "w2", "w3"]);
  });

  it("'I know it' on one of the two does the merged new word", async () => {
    const { phone, laptop } = await pair([
      cards([
        { key: "fiets", id: 1 },
        { key: "fietsen", id: 2 },
      ]),
    ]);
    await laptop.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [{ cardId: 2, schedule: knownSchedule(undefined, laptop.clock.now(), () => 0.5) }],
    });
    await joinWords(phone.repo, "fiets", "fietsen");
    expect((await agree(phone, laptop)).progress).toMatchObject({ total: 1, done: 1 });
    expect((await phone.repo.knownMarks("nl")).map((m) => m.key)).toEqual(["fiets"]);
  });

  it("a missed check on a device that did not know of the merge brings the card back", async () => {
    const { phone, laptop } = await pair([
      cards([
        { key: "fiets", id: 1, due: DAY0 + 9 * DAY },
        { key: "fietsen", id: 2, due: DAY0 + 3 * DAY },
      ]),
    ]);
    const { schedule } = (await laptop.repo.nativeCard("nl", 2))!.card;
    await laptop.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      notSooner: true,
      changes: [{ cardId: 2, schedule: knownSchedule(schedule, laptop.clock.now(), () => 0.5) }],
    });
    await sync(phone, laptop);
    phone.clock.set(AT_9 + DAY);
    laptop.clock.set(AT_9 + DAY + HOUR);
    await joinWords(phone.repo, "fiets", "fietsen");
    await laptop.repo.appendAll(
      await missedCheck(laptop.repo, "nl", "fietsen", laptop.clock.now()),
    );
    await sync(phone, laptop);
    for (const { repo } of [phone, laptop]) {
      const due = async () =>
        (await repo.nativeKeyCards("nl", ["fiets"], DAY0)).map((c) => c.card.schedule!.due);
      expect(await due()).toEqual([nextStudyDayStart(AT_9 + DAY)]);
      await repo.rebuild();
      expect(await due()).toEqual([nextStudyDayStart(AT_9 + DAY)]);
    }
  });
});

describe("a merge while a lesson or Review is open", () => {
  it("Review: the answer to the card that went counts for the word, and its Undo too", async () => {
    const { phone, laptop } = await pair([cards(NEAR)]);
    const shown = (await phone.services.reviewQueue()).cards.map((c) => c.cardId);
    const m = await joinWords(laptop.repo, "fiets", "fietsen");
    const gone = m.cards[0]!.from[0]!;
    expect(shown).toContain(gone);
    await sync(phone, laptop);

    const { reviewId } = await phone.services.answerReview(gone, 3, 2000);
    expect((await agree(phone, laptop)).progress).toMatchObject({ done: 1 });
    const [card] = await laptop.repo.nativeKeyCards("nl", ["fiets"], DAY0);
    expect(card!.card.schedule!.due).toBeGreaterThanOrEqual(nextStudyDayStart(AT_9));

    await phone.services.undoReview(gone, reviewId);
    expect((await agree(phone, laptop)).progress).toMatchObject({ done: 0 });
  });

  it("a lesson: the exercise that was open is answered for the word that stayed", async () => {
    const { phone, laptop } = await pair([
      cards([
        { key: "fiets", id: 1 },
        { key: "fietsen", id: 2 },
      ]),
      answered("fietsen", DAY0 - 3 * DAY, { due: DAY0 - HOUR }),
      dueCards(1),
    ]);
    const ex = (await startAny(phone))!.exercises.find((e) => e.key === "fietsen")!;
    await joinWords(laptop.repo, "fiets", "fietsen");
    await sync(phone, laptop);
    await phone.services.answerExercise(ex, {
      exerciseId: ex.id,
      answer: ex.answer,
      hintsUsed: 0,
      ms: 3000,
    });
    await agree(phone, laptop);
    expect(await open(phone)).toEqual(["c:100"]);
    expect((await phone.repo.practiceItems("nl")).map((i) => i.key)).not.toContain("fietsen");
  });

  it("an exercise on the word that went still answers its due card", async () => {
    const { phone, laptop } = await pair([cards(NEAR)]);
    await joinWords(laptop.repo, "fiets", "fietsen");
    await sync(phone, laptop);
    await phone.services.answerExercise(
      {
        id: "e",
        key: "fietsen",
        skill: "recall",
        kind: "cloze-typed",
        prompt: { text: "Wij ___ niet." },
        answer: "fietsen",
        // As the day's lesson gives it: a card is graded only by the exercise planned for it (S9).
        cardId: 2,
        askedRung: 3,
      } as never,
      { exerciseId: "e", answer: "fietsen", hintsUsed: 0, ms: 3000 },
    );
    expect((await agree(phone, laptop)).progress).toMatchObject({ total: 2, done: 1 });
  });
});

describe("words from Anki that come in on a day with a plan", () => {
  /** Notes as a deck file or 0.4.x stores them: Anki's own note type. */
  const fromAnki = (words: { key: string; gloss: string; id: number; due?: number }[]) => {
    const e = cards(words, { origin: "apkg" }) as Extract<AppEvent, { type: "NativeNotesAdded" }>;
    const type = {
      id: "anki:1",
      name: "Dutch",
      kind: "standard" as const,
      fields: ["Woord", "Betekenis"],
      templates: [{ name: "Card 1", front: "{{Woord}}", back: "{{Betekenis}}" }],
      css: "",
      vocab: { word: "Woord", gloss: "Betekenis" },
    };
    const notes = e.notes.map((n, i) => ({
      ...n,
      notetypeId: type.id,
      gloss: words[i]!.gloss,
      fields: [n.key!, words[i]!.gloss],
    }));
    return { ...e, notetypes: [type], notes };
  };

  it("keeps the day finishable, with no word asked twice", async () => {
    const anki = fromAnki([
      { key: "fiets", gloss: "bicycle", id: 11, due: DAY0 - DAY },
      // Another meaning than the level's card, so it gets a key of its own.
      { key: "bank", gloss: "bank", id: 12, due: DAY0 - DAY + HOUR },
      { key: "kat", gloss: "cat", id: 13 },
    ]);
    const kit = await todaySetup({
      starter: starterList(1, 4, { 1: "fiets", 2: "bank", 3: "kat", 4: "huis" }),
      events: [anki, ...usedApp()],
    });
    const before = itemsOf((await look(kit)).plan);
    expect(before).toEqual(expect.arrayContaining(["c:11", "c:12"]));
    kit.clock.set(AT_9 + MIN);
    expect(await kit.services.convertAnkiWords()).toBe(3);
    const words = (await kit.repo.nativeWordNotes("nl")).map((n) => n.note.key!);
    expect(words).toHaveLength(5);
    expect(new Set(words).size).toBe(5);
    await finish(kit);
    expect((await look(kit)).progress).toMatchObject({ left: 0, finished: true });
    // The words that were due had their one answer, and the new ones the two of their steps.
    const asked = (await kit.repo.nativeReviews("nl")).filter((r) => r.at >= DAY0);
    const times = (id: number) => asked.filter((r) => r.cardId === id).length;
    const ids = [...new Set(asked.map((r) => r.cardId))];
    expect(ids).toHaveLength(4);
    for (const id of ids) expect(times(id), `card ${id}`).toBe(id === 11 || id === 12 ? 1 : 2);
  });
});
