/**
 * Two words made one (a word from Anki and ours) and what lessons and Practice do with them: the
 * word is counted and asked once, through the card that stayed, also when the merge comes in while
 * a lesson is open (spec S9, S65).
 */
import { type Exercise, type Skill, UNGRADED, ref } from "@app/core";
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
  answer,
  answered,
  cards,
  closeAll,
  itemsOf,
  joinWords,
  scheduleDue,
  starterList,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const SKILLS: Skill[] = ["recognition", "recall"];
const asked = (xs: readonly Exercise[]) =>
  xs.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key);
const reviewsToday = async (kit: TodayKit) =>
  (await kit.repo.nativeReviews("nl")).filter((r) => r.at >= DAY0);
/** Saved while reading, looked up and marked by hand: what the app keeps by word. */
const met = (key: string): AppEvent[] => [
  { type: "WordLookedUp", lang: "nl", key, textId: "t", at: DAY0 - 2 * DAY } as AppEvent,
  { type: "WordStateSet", lang: "nl", key, state: "learning" },
];
/** The word from Anki, by its own name or by the same one. */
const NAMES = ["fietsen", "fiets"];

/** Our card of "fiets" (1) and Anki's (2), both answered `last` days ago, with other words. */
const both = (anki: string, due: number, lastReview = due - 10 * DAY): AppEvent[] => [
  ...usedApp(),
  cards([
    // Due first, so a day with one card a word has this one. It goes: Anki's stays.
    { key: "fiets", id: 1, due: due - HOUR, lastReview },
    { key: "hond", id: 3, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY },
    { key: "boom", id: 4, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY },
  ]),
  cards([{ key: anki, id: 2, due, lastReview }], { origin: "apkg" }),
];

async function pair(events: AppEvent[], o: Kit = {}) {
  const phone = await todaySetup({ starter: [], events, ...o });
  await phone.services.today();
  const laptop = await todaySetup({ starter: [], deviceId: "e", ...o });
  await sync(phone, laptop);
  await phone.services.today();
  phone.clock.set(AT_9 + MIN);
  laptop.clock.set(AT_9 + MIN);
  return { phone, laptop };
}

describe.each(NAMES)("Practice after fiets went into %s from Anki", (anki) => {
  const history = (due: number) => [
    ...both(anki, DAY0 + 5 * DAY, DAY0 - DAY),
    ...met("fiets"),
    ...met(anki),
    answered("fiets", DAY0 - 3 * DAY, { due }),
    answered(anki, DAY0 - 2 * DAY, { due, skill: "listening", correct: false, kind: "dictation" }),
    ...met("vis"),
    answered("vis", DAY0 - 3 * DAY, { due }),
  ];

  it.each([DAY0 - HOUR, DAY0 + DAY + HOUR])("counts neither's exercises (due %d)", async (due) => {
    const kit = await todaySetup({ starter: [], events: history(due) });
    await joinWords(kit.repo, "fiets", anki);
    const o = await kit.services.practiceOverview();
    const soon = due < DAY0 + DAY;
    expect(o).toMatchObject({ due: soon ? 1 : 0, tomorrow: soon ? 0 : 1, newAvailable: 0 });
    expect(o.cardWords).toBe(3);
    expect((await kit.services.lessonSources!(null)).tomorrow).toEqual(soon ? [] : ["vis"]);
  });

  it.each([undefined, SKILLS])("asks neither by choice (skills: %s)", async (skills) => {
    const kit = await todaySetup({ starter: [], events: history(DAY0 - HOUR) });
    await joinWords(kit.repo, "fiets", anki);
    const lesson = await kit.services.startPractice({ size: 20, ...(skills ? { skills } : {}) });
    expect(new Set(asked(lesson))).toEqual(new Set(["vis"]));
  });

  it("is one of the mistakes until it is right", async () => {
    const kit = await todaySetup({ starter: [], events: history(DAY0 - HOUR) });
    await joinWords(kit.repo, "fiets", anki);
    expect((await kit.services.lessonSources!(null)).mistakes).toEqual([anki]);
    const [ex] = await kit.services.startPractice({ keys: ["fiets"], size: 5 });
    await answer(kit, ex!);
    expect((await kit.services.lessonSources!(null)).mistakes).toEqual([]);
    // An exercise by choice grades no card (S9).
    expect(await reviewsToday(kit)).toEqual([]);
  });

  it.each([undefined, SKILLS])("is asked once when named by both (skills: %s)", async (skills) => {
    const kit = await todaySetup({ starter: [], events: history(DAY0 - HOUR) });
    await joinWords(kit.repo, "fiets", anki);
    const keys = [...new Set([anki, "fiets"])];
    const o = { size: 5, ...(skills ? { skills } : {}) };
    const lesson = await kit.services.startPractice({ keys, ...o });
    expect(new Set(asked(lesson))).toEqual(new Set([anki]));
    // The word that went by itself: the lesson of the word that stayed.
    const alone = await kit.services.startPractice({ keys: ["fiets"], ...o });
    expect(asked(alone).length).toBeGreaterThan(0);
    expect(new Set(asked(alone))).toEqual(new Set([anki]));
  });

  it("the day's plan of the next day has it once, on its card", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...history(DAY0 - HOUR),
        cards([{ key: "tas", id: 9, deck: "Vuurtoren::Dutch 1–500" }]),
      ],
    });
    await joinWords(kit.repo, "fiets", anki);
    kit.clock.set(AT_9 + 6 * DAY);
    const plan = (await kit.services.today())!.plan;
    const mine = plan.steps.flatMap((s) => s.items).filter((r) => /fiets|^c:[12]$/.test(r));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatch(/^c:/);
  });
});

describe("a word that was only met, merged into a card", () => {
  it("is no new word of the day beside its card", async () => {
    const seen = { type: "WordLookedUp", lang: "nl", key: "fiets", textId: "t", at: DAY0 - DAY };
    const kit = await todaySetup({
      starter: starterList(1, 1, { 1: "tas" }),
      events: [...both("fietsen", DAY0 + 5 * DAY, DAY0 - DAY), seen as AppEvent],
    });
    await joinWords(kit.repo, "fiets", "fietsen");
    const items = (await kit.services.today())!.plan.steps.flatMap((s) => s.items);
    expect(items).toContain(ref.newWord("tas"));
    expect(items.filter((r) => r.includes("fiets"))).toEqual([]);
  });

  it("the words tapped in a text name it once", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [
        {
          type: "TextImported",
          textId: "t",
          title: "T",
          lang: "nl",
          source: { kind: "paste" },
          content: "Een fiets.",
        } as AppEvent,
        ...both("fietsen", DAY0 + 5 * DAY, DAY0 - DAY),
        ...met("fiets"),
        ...met("fietsen"),
      ],
    });
    await joinWords(kit.repo, "fiets", "fietsen");
    expect((await kit.services.lessonSources!("t")).page!.keys).toEqual(["fietsen"]);
  });
});

describe.each(NAMES)("a lesson that is open when fiets goes into %s from Anki", (anki) => {
  /** The exercise of the card that goes, and the card that stays. */
  async function openLesson(events: AppEvent[]) {
    const { phone, laptop } = await pair(events);
    const { exercises } = (await phone.services.startToday())!;
    const m = await joinWords(laptop.repo, "fiets", anki);
    const stays = m.cards[0]!.card;
    const gone = m.cards[0]!.from[0]!;
    return { phone, laptop, exercises, stays, gone };
  }
  const due = () => both(anki, DAY0 - DAY);

  it.each([true, false])(
    "the answer reaches the card that stays, once (right: %s)",
    async (right) => {
      const { phone, laptop, exercises, stays, gone } = await openLesson(due());
      await sync(phone, laptop);
      const ex = exercises.find((e) => e.cardId === gone)!;
      await answer(phone, ex, right);
      // Another name has an exercise of its own in this lesson: the card has its answer of the day.
      const other = exercises.find((e) => e.cardId === stays);
      if (other) await answer(phone, other, right);
      await sync(phone, laptop);
      for (const kit of [phone, laptop]) {
        expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([stays]);
        const [card] = await kit.repo.nativeKeyCards("nl", ["fiets"], DAY0);
        expect(card!.card.schedule!.lastReview).toBe(AT_9 + MIN);
        expect((await kit.services.today())!.progress).toMatchObject({ left: 0 });
      }
    },
  );

  it("is not graded again when the other device answered the card that stays", async () => {
    const { phone, laptop, exercises, stays, gone } = await openLesson(due());
    await laptop.services.answerReview(stays, 3, 1000);
    await sync(phone, laptop);
    phone.clock.set(AT_9 + 2 * MIN);
    await answer(
      phone,
      exercises.find((e) => e.cardId === gone)!,
    );
    await sync(phone, laptop);
    for (const kit of [phone, laptop]) expect(await reviewsToday(kit)).toHaveLength(1);
  });

  it("gives the same when the merge comes after the answer", async () => {
    const { phone, laptop, exercises, stays, gone } = await openLesson(due());
    await answer(
      phone,
      exercises.find((e) => e.cardId === gone)!,
    );
    await sync(phone, laptop);
    for (const kit of [phone, laptop])
      expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([stays]);
  });

  it.each([true, false])(
    "a new word's first answer reaches the started card (synced: %s)",
    async (first) => {
      const { phone, laptop } = await pair([
        ...usedApp(),
        cards([{ key: anki, id: 2 }]),
        cards([{ key: "hond", id: 3, due: DAY0 - DAY }]),
      ]);
      const { exercises } = (await phone.services.startToday())!;
      // The laptop has the word from Anki as well, with answers.
      await laptop.repo.append(
        cards([{ key: "fiets", id: 1, due: DAY0 + 3 * DAY, lastReview: DAY0 - 6 * DAY }], {
          origin: "apkg",
        }),
      );
      const stays = (await joinWords(laptop.repo, "fiets", anki)).cards[0]!.card;
      const ex = exercises.find((e) => e.startsCard)!;
      expect(ex.key).toBe(anki);
      if (first) await sync(phone, laptop);
      await answer(phone, ex);
      await sync(phone, laptop);
      for (const kit of [phone, laptop])
        expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([stays]);
    },
  );
});

describe.each([
  { due: DAY0 + 200 * DAY, lastReview: DAY0 - 10 * DAY, stability: 210 },
  // Not a word you know yet, so a miss on it would be Hard.
  { due: DAY0 + 12 * DAY, lastReview: DAY0 - 3 * DAY, stability: 15 },
])("a missed exercise whose card went into one that is not due ($stability days)", (card) => {
  const { due } = card;
  const started = cards([{ key: "fiets", id: 1, ...card }], { origin: "apkg" });

  /** The lesson has card 2; card 1, from Anki on the laptop, stays. */
  async function missed(mine: { due?: number }, order: "join" | "miss", right = false) {
    const { phone, laptop } = await pair([
      ...usedApp(),
      cards([{ key: "fiets", id: 2, ...mine }]),
      cards([{ key: "hond", id: 3, due: DAY0 - DAY }]),
    ]);
    const { exercises } = (await phone.services.startToday())!;
    const ex = exercises.find((e) => e.key === "fiets" && !UNGRADED.has(e.kind))!;
    await laptop.repo.append(started);
    expect((await joinWords(laptop.repo, "fiets")).cards[0]!.card).toBe(1);
    if (order === "join") await sync(phone, laptop);
    await answer(phone, ex, right);
    await sync(phone, laptop);
    for (const kit of [phone, laptop])
      expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([1]);
    const [review] = await reviewsToday(phone);
    const [stayed] = await laptop.repo.nativeKeyCards("nl", ["fiets"], DAY0);
    return { rating: review!.rating, due: stayed!.card.schedule!.due };
  }

  it.each([
    ["a new word", "join", {}, 1],
    ["a new word", "miss", {}, 2],
    ["a due card", "join", { due: DAY0 - DAY }, 1],
    ["a due card", "miss", { due: DAY0 - DAY }, 2],
  ] as const)("%s, %s first", async (_, order, mine, rating) => {
    const got = await missed(mine, order);
    expect(got.rating).toBe(rating);
    // Rated Again as a missed blank is, it comes back the next day.
    if (rating === 1) expect(got.due).toBeLessThan(DAY0 + 2 * DAY);
    // A due card missed before the join keeps the date that miss gave it (S65).
    if (!("due" in mine)) expect(got.due).toBeLessThan(due);
  });

  it("a right answer is Good and moves it on", async () => {
    const got = await missed({}, "join", true);
    expect(got.rating).toBe(3);
    expect(got.due).toBeGreaterThan(due);
  });
});

describe("exercises of words whose cards have not started", () => {
  const events = () => [
    ...usedApp(),
    cards([{ key: "fiets", id: 1 }]),
    cards([{ key: "fietsen", id: 2 }], { origin: "apkg" }),
    ...met("fiets"),
    ...met("fietsen"),
    // "fiets" is the one that goes: a word from Anki stays before ours.
    answered("fiets", DAY0 - 100 * DAY, { due: DAY0 - HOUR }),
  ];

  it("an open one goes on from the schedule it had", async () => {
    const stateAfter = async (merge: boolean) => {
      const { phone, laptop } = await pair(events());
      const ex = (await phone.services.startToday())!.exercises.find((e) => e.key === "fiets")!;
      await joinWords(laptop.repo, "fiets", "fietsen");
      if (merge) await sync(phone, laptop);
      return (await answer(phone, ex)).next!;
    };
    expect(await stateAfter(true)).toEqual({ ...(await stateAfter(false)), key: "fietsen" });
  });

  it("one that was due today is still due after a merge at noon", async () => {
    const kit = await todaySetup({ starter: [], events: events() });
    expect((await kit.services.practiceOverview()).due).toBe(1);
    await joinWords(kit.repo, "fiets", "fietsen");
    kit.practice.invalidate();
    expect((await kit.services.practiceOverview()).due).toBe(1);
  });
});

it("the stages follow a merge and an answer that a sync brings", async () => {
  const { phone, laptop } = await pair([
    ...both("fietsen", DAY0 + 5 * DAY, DAY0 - DAY),
    answered("fiets", DAY0 - 3 * DAY),
    answered("fietsen", DAY0 - 2 * DAY),
  ]);
  const words = async () => (await phone.services.practiceLadder()).at.reduce((a, b) => a + b, 0);
  // With the word of `usedApp`.
  expect(await words()).toBe(3);
  await joinWords(laptop.repo, "fiets", "fietsen");
  await sync(phone, laptop);
  expect(await words()).toBe(2);
  await laptop.repo.append(answered("hond", AT_9 + MIN));
  await sync(phone, laptop);
  expect(await words()).toBe(3);
});

describe("a planned exercise of a word that got a due card since", () => {
  it("is answered through the card, once", async () => {
    const { phone, laptop } = await pair([
      ...usedApp(),
      ...met("fiets"),
      answered("fiets", DAY0 - 3 * DAY, { due: DAY0 - HOUR }),
    ]);
    // A deck file with the word, imported on the laptop.
    await laptop.repo.append(cards([{ key: "fiets", id: 2, due: DAY0 - DAY }], { origin: "apkg" }));
    await sync(phone, laptop);
    const { exercises } = (await phone.services.startToday())!;
    expect(asked(exercises)).toEqual(["fiets"]);
    await answer(
      phone,
      exercises.find((e) => !UNGRADED.has(e.kind))!,
    );
    expect((await reviewsToday(phone)).map((r) => r.cardId)).toEqual([2]);
    expect((await phone.services.today())!.progress).toMatchObject({ left: 0 });
    phone.clock.set(AT_9 + DAY);
    const next = (await phone.services.today())!.plan.steps.flatMap((s) => s.items);
    expect(next.filter((r) => /fiets|c:2/.test(r))).toEqual([]);
  });
});

describe("a word on the list that was answered in Anki this morning", () => {
  it.each(["c", "n", "x"])("is not asked again when that card joins ours (%s)", async (type) => {
    const mine = {
      c: [cards([{ key: "fiets", id: 1, due: DAY0 - DAY }])],
      n: [cards([{ key: "fiets", id: 1 }])],
      x: [...met("fiets"), answered("fiets", DAY0 - 3 * DAY, { due: DAY0 - HOUR })],
    }[type]!;
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), ...mine, cards([{ key: "hond", id: 3, due: DAY0 - DAY }])],
    });
    expect((await kit.services.today())!.progress.total).toBe(2);
    await kit.repo.append(
      cards([{ key: "fiets", id: 2, due: DAY0 + 9 * DAY, lastReview: DAY0 + HOUR }], {
        origin: "apkg",
      }),
    );
    if (type !== "x") await joinWords(kit.repo, "fiets");
    expect((await kit.today.reviewPlan())!.open).toEqual(["c:3"]);
    expect(asked((await kit.services.startToday())!.exercises)).toEqual(["hond"]);
  });
});

describe("another meaning of a word has a card of its own (decisions 68 and 69)", () => {
  const overview = async (carded: string, practiced: string) => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        cards([{ key: carded, id: 1, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY }]),
        ...met(practiced),
        answered(practiced, DAY0 - 3 * DAY, { due: DAY0 - HOUR }),
      ],
    });
    const items = (await kit.services.today())!.plan.steps.flatMap((s) => s.items);
    return { due: (await kit.services.practiceOverview()).due, items };
  };

  it.each([
    ["bank~bench", "bank"],
    ["bank", "bank~bench"],
  ])("a started card of %s leaves the exercises of %s", async (carded, practiced) => {
    const { due, items } = await overview(carded, practiced);
    expect(due).toBe(1);
    expect(items).toContain(ref.item(practiced, "recall"));
  });

  it.each(["bank~bench", "bank"])("and takes those of %s itself", async (key) => {
    expect(await overview(key, key)).toEqual({ due: 0, items: [] });
  });
});

describe("a card whose meaning is named while its lesson is open", () => {
  /** The word of the card's note from Anki gets the name of one of our meanings. */
  async function nameIt(kit: TodayKit, key = "bank~bench") {
    const note = (await kit.repo.nativeWordNotes("nl")).find((n) => n.note.id === 1000)!.note;
    await kit.repo.append({
      type: "NativeNotesConverted",
      lang: "nl",
      notetypes: [],
      decks: [],
      notes: [{ ...note, key }],
      cards: [{ id: 1, deck: "Vuurtoren::Reading", position: 1 }],
    });
  }
  async function openLesson(due?: number, more: AppEvent[] = []) {
    const bank = { key: "bank", id: 1, ...(due === undefined ? {} : { due }) };
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), cards([bank], { origin: "apkg" }), ...more],
    });
    const { exercises } = (await kit.services.startToday())!;
    return { kit, ex: exercises.find((e) => !UNGRADED.has(e.kind))! };
  }
  const STARTS: [string, number | undefined][] = [
    ["due", DAY0 - DAY],
    ["new", undefined],
  ];

  it.each(STARTS)("keeps its answer (a %s card)", async (_, due) => {
    const { kit, ex } = await openLesson(due);
    await nameIt(kit);
    await answer(kit, ex);
    // Once: the card has its answer of the day.
    await answer(kit, ex);
    expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([1]);
    expect((await kit.services.today())!.progress).toMatchObject({ left: 0 });
    kit.clock.set(AT_9 + DAY);
    expect(itemsOf((await kit.services.today())!.plan)).not.toContain(ref.newWord("bank~bench"));
  });

  it("starts that card, also when the old name has another new card", async () => {
    const { kit, ex } = await openLesson();
    await nameIt(kit);
    await kit.repo.append(cards([{ key: "bank", id: 2 }]));
    await answer(kit, ex);
    expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([1]);
  });

  it("starts no other card of the old name when it has its answer already", async () => {
    const { kit, ex } = await openLesson();
    await nameIt(kit);
    await kit.services.answerReview(1, 3, 1000);
    await kit.repo.append(cards([{ key: "bank", id: 2 }]));
    await answer(kit, ex);
    expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([1]);
  });

  it.each(STARTS)(
    "and that then goes into another word keeps it too (a %s card)",
    async (_, due) => {
      const at = DAY0 - 6 * DAY;
      // The one with an answer stays.
      const { kit, ex } = await openLesson(due, [
        cards([{ key: "bankje", id: 2 }], { origin: "apkg" }),
        {
          type: "CardReviewed",
          lang: "nl",
          cardId: 2,
          rating: 3,
          at,
          durationMs: 1000,
          schedule: scheduleDue(DAY0 + 3 * DAY, at),
        },
      ]);
      await nameIt(kit);
      expect((await joinWords(kit.repo, "bank~bench", "bankje")).cards[0]!.card).toBe(2);
      await answer(kit, ex);
      expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([2]);
    },
  );

  it("is not started when another card of the word has the answer of the day", async () => {
    const { kit, ex } = await openLesson();
    await nameIt(kit);
    await kit.repo.append(cards([{ key: "bank~bench", id: 2, due: DAY0 - DAY }]));
    await kit.services.answerReview(2, 3, 1000);
    await answer(kit, ex);
    expect((await reviewsToday(kit)).map((r) => r.cardId)).toEqual([2]);
  });
});
