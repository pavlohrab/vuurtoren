/**
 * The running day by its parts (300, 303, 304): the flashcards on Review, then one lesson with
 * sentences and grammar, or the same in rounds.
 */
import {
  type CardSchedule,
  type DayPlan,
  type Exercise,
  type ItemRef,
  UNGRADED,
  ref,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import type { LiveTodayDeps } from "./liveToday.js";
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
  dueItems,
  memoryStorage,
  plansMade,
  playCards,
  scheduleDue,
  stateSet,
  sync,
  todaySetup,
  topicAnswered,
  usedApp,
  finishCard,
} from "./todayTestKit.js";
import { doneAtEnd } from "./todayDone.js";

afterEach(closeAll);

/** Answers on a card on days before DAY0; each says what schedule the card had. */
function history(cardId: number, days: readonly number[], due: number): AppEvent[] {
  let had: CardSchedule | undefined;
  return days.map((ago) => {
    const at = DAY0 - ago * DAY + 5 * HOUR;
    const schedule = scheduleDue(due, at);
    const e = {
      ...{ type: "CardReviewed", lang: "nl", cardId, rating: 3, at, durationMs: 5000, schedule },
      ...(had ? { previous: had } : {}),
    } as AppEvent;
    had = schedule;
    return e;
  });
}
const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
/** `n` due cards of words that were remembered on one day, ids from `from`. */
const due = (n: number, from = 100, prefix = "due"): AppEvent[] => [
  cards(names(prefix, n).map((key, i) => ({ key, id: from + i }))),
  ...names(prefix, n).flatMap((_, i) => history(from + i, [4], DAY0 - DAY + i)),
];
/** `n` words that are not due and ready for a sentence, ids from `from`. */
const spare = (n: number, from = 500, prefix = "spare"): AppEvent[] => [
  cards(names(prefix, n).map((key, i) => ({ key, id: from + i }))),
  ...names(prefix, n).flatMap((_, i) => history(from + i, [9, 5], DAY0 + 5 * DAY + i)),
];
const START: AppEvent = { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY };
const KNOWN = ["wij", "zien", "niet"].map((key) => stateSet(key, "known"));

const sRefs = (n: number) => Array.from({ length: n }, (_, i) => ref.sentence(i));
const gRefs = (topic: string, n: number) =>
  Array.from({ length: n }, (_, i) => ref.grammar(topic, i));
const cRefs = (n: number, from = 100) => Array.from({ length: n }, (_, i) => ref.card(from + i));
function planOf(o: {
  words?: ItemRef[];
  sentences?: number;
  grammar?: Record<string, number>;
  old?: true;
}): DayPlan {
  const topics = Object.entries(o.grammar ?? {});
  return {
    ...{ day: DAY0, dayEnd: DAY0 + DAY, stop: "A1", minutes: 20, pace: 30, lessonSize: 10 },
    ...(o.old ? {} : { cardPace: 9 }),
    steps: [
      ...(o.words?.length ? [{ kind: "words" as const, items: o.words }] : []),
      ...(o.sentences ? [{ kind: "sentences" as const, items: sRefs(o.sentences) }] : []),
      ...topics.map(([topic, n]) => ({ kind: "grammar" as const, topic, items: gRefs(topic, n) })),
    ],
    ...{ spread: 0, grammarSaved: 0 },
  };
}
const TOPICS = { negation: 20, imperative: 20 };
async function withPlan(plan: DayPlan, events: AppEvent[], o: Kit = {}): Promise<TodayKit> {
  const kit = await todaySetup({
    ...{ starter: [], topicSentences: TOPICS, storage: memoryStorage() },
    ...o,
    events: [START, ...usedApp(), ...KNOWN, ...events],
  });
  const { day, dayEnd } = plan;
  await kit.repo.append({ type: "TodayPlanned", lang: "nl", day, dayEnd, plan });
  return kit;
}
const look = async (kit: TodayKit) => {
  const first = (await kit.services.today())!;
  if (!first.counting) return first;
  await kit.services.todayCounted();
  return (await kit.services.today())!;
};
const graded = (xs: readonly Exercise[]) => xs.filter((e) => !UNGRADED.has(e.kind));
const refsOf = (xs: readonly Exercise[]) => graded(xs).map((e) => e.planRefs![0]!);
/** Answers `n` of the flashcards that Continue opens now, `rate` for all. */
async function review(kit: TodayKit, n = Infinity, rate: 1 | 3 = 3): Promise<number> {
  const { open } = (await kit.today.reviewPlan({ part: true }))!;
  const some = open.slice(0, n);
  for (const r of some) {
    kit.clock.set(kit.clock.now() + 1000);
    await finishCard(kit, Number(r.slice(2)), rate === 3);
  }
  return some.length;
}
const kinds = (v: Awaited<ReturnType<typeof look>>) =>
  v.parts.map((p) => `${p.kind} ${p.done}/${p.total}`);

describe("the flashcards, then the lesson", () => {
  const DAY_OF = { words: cRefs(3), sentences: 3, grammar: { negation: 6 } };
  const events = [...due(3), ...spare(4)];

  it("Continue leads to Review while a flashcard is open, then to one lesson", async () => {
    const kit = await withPlan(planOf(DAY_OF), events);
    const before = await look(kit);
    expect(before.next).toEqual({ review: 3 });
    expect(kinds(before)).toEqual(["cards 0/3", "lesson 0/9"]);
    expect(await kit.services.startToday()).toBeNull();
    await review(kit, 2);
    expect((await look(kit)).next).toEqual({ review: 1 });
    await review(kit);
    const after = await look(kit);
    expect(after.next).toEqual({ index: 2, of: 2, left: 9, done: 0 });
    expect(after.holds[1]).toMatchObject({ sentences: 3, grammar: 6 });
    const lesson = (await kit.services.startToday())!;
    expect(lesson.stepName).toBe("Lesson");
    expect(lesson.lesson).toMatchObject({ index: 2, of: 2, planned: 9 });
    expect(refsOf(lesson.exercises)).toEqual([...sRefs(3), ...gRefs("negation", 6)]);
    // Today's words first.
    const asked = graded(lesson.exercises).slice(0, 3);
    expect(asked.map((e) => e.key).sort()).toEqual(["due0", "due1", "due2"]);
  });

  it("the minutes go by the speed of each part", async () => {
    const kit = await withPlan(planOf({ ...DAY_OF, words: cRefs(40) }), due(40));
    // 40 cards of 9 s and 9 exercises of 30 s.
    expect((await look(kit)).minutes).toBe(11);
    await review(kit, 20);
    expect((await look(kit)).minutesLeft).toBe(8);
  });

  it("a lesson made again after 3 answers has the rest and no word twice", async () => {
    const kit = await withPlan(planOf({ ...DAY_OF, sentences: 5 }), events);
    await review(kit);
    await look(kit);
    const first = graded((await kit.services.startToday())!.exercises);
    for (const e of first.slice(0, 3)) await answer(kit, e, e !== first[1]);
    const next = await look(kit);
    expect(next.next).toMatchObject({ index: 2, left: 8, done: 3 });
    const again = (await kit.services.startToday())!;
    expect(again.before).toEqual({ done: 3, right: 2 });
    expect(refsOf(again.exercises)).toEqual([...sRefs(5).slice(3), ...gRefs("negation", 6)]);
    const words = [...first.slice(0, 3), ...graded(again.exercises).slice(0, 2)].map((e) => e.key);
    expect(new Set(words).size).toBe(5);
    for (const e of graded(again.exercises)) await answer(kit, e);
    expect((await look(kit)).progress).toMatchObject({ total: 14, done: 14, finished: true });
  });

  it("a sentence changes no card: only the flashcard set the date (300)", async () => {
    const kit = await withPlan(planOf(DAY_OF), events);
    await review(kit);
    const dates = async () =>
      (await kit.repo.nativeCardFacts("nl")).map((c) => [c.id, c.schedule?.due]);
    const before = await dates();
    await look(kit);
    for (const e of graded((await kit.services.startToday())!.exercises))
      await answer(kit, e, false);
    expect(await dates()).toEqual(before);
  });

  it("20 cards on one device and the rest on the other: both open the lesson next", async () => {
    const plan = planOf({ ...DAY_OF, words: cRefs(30) });
    const a = await withPlan(plan, [...due(30), ...spare(4)], { deviceId: "a" });
    const b = await todaySetup({ deviceId: "b", starter: [], topicSentences: TOPICS });
    await review(a, 20);
    await sync(a, b);
    expect((await look(b)).next).toEqual({ review: 10 });
    await review(b);
    await sync(a, b);
    const [ofA, ofB] = [await look(a), await look(b)];
    expect(ofA.next).toEqual({ index: 2, of: 2, left: 9, done: 0 });
    expect([ofB.next, kinds(ofB)]).toEqual([ofA.next, kinds(ofA)]);
  });
});

describe("fewer words than places", () => {
  it("every word was forgotten: the lesson has only its grammar", async () => {
    const plan = planOf({ words: cRefs(3), sentences: 7, grammar: { negation: 6 } });
    const kit = await withPlan(plan, due(3));
    expect((await look(kit)).progress.total).toBe(16);
    await review(kit, 3, 1);
    const v = await look(kit);
    expect(kinds(v)).toEqual(["cards 3/3", "lesson 0/6"]);
    expect(refsOf((await kit.services.startToday())!.exercises)).toEqual(gRefs("negation", 6));
  });

  it("and without grammar the day is finished", async () => {
    const kit = await withPlan(planOf({ words: cRefs(3), sentences: 7 }), due(3));
    await review(kit, 3, 1);
    const v = await look(kit);
    expect([v.next, v.progress.finished, v.progress.total]).toEqual([null, true, 3]);
    expect(await kit.services.startToday()).toBeNull();
    expect(await kit.today.listNow()).toMatchObject({ finished: true });
  });

  it("4 words for 7 places: the total falls by 3", async () => {
    const plan = planOf({ words: cRefs(3), sentences: 7, grammar: { negation: 6 } });
    const kit = await withPlan(plan, [...due(3), ...spare(1)]);
    await review(kit);
    expect((await look(kit)).progress.total).toBe(13);
    const { exercises } = (await kit.services.startToday())!;
    expect(refsOf(exercises)).toEqual([...sRefs(4), ...gRefs("negation", 6)]);
  });

  it("words without a usable sentence: their places leave the day when the lesson opens", async () => {
    const data = {
      ...{ degraded: () => false, forms: async () => ({}), similar: async () => ({}) },
      sentences: async (_: string, lemmas: string[]) =>
        lemmas.includes("due1") ? { due1: [sentenceOf("due1")] } : {},
    } as never;
    const kit = await withPlan(planOf({ words: cRefs(3), sentences: 3 }), due(3), {
      practice: { data },
    });
    await review(kit);
    expect((await look(kit)).progress.total).toBe(6);
    const { exercises } = (await kit.services.startToday())!;
    expect(graded(exercises).map((e) => e.key)).toEqual(["due1"]);
    await answer(kit, graded(exercises)[0]!);
    expect((await look(kit)).progress).toMatchObject({ total: 4, done: 4, finished: true });
  });
});

/** Answers the ten that "Practice 10 more words that are due" opens, all right. */
async function moreDue(kit: TodayKit): Promise<number> {
  const ids = await kit.services.moreDueCards();
  for (const id of ids) {
    kit.clock.set(kit.clock.now() + 1000);
    await finishCard(kit, id);
  }
  return ids.length;
}
/** Answers the exercises of the lesson that Continue opens now. */
async function playLesson(kit: TodayKit): Promise<number> {
  const { exercises } = (await kit.services.startToday())!;
  for (const e of graded(exercises)) await answer(kit, e);
  return graded(exercises).length;
}

describe("more due words after the list (244)", () => {
  // 25 words are due: 10 are on the list and 15 wait.
  const list = { words: cRefs(10), sentences: 6 };

  it("a day whose places were cut stays finished, and the next due words are offered", async () => {
    const kit = await withPlan(planOf(list), due(25));
    await review(kit, 5, 1);
    await review(kit);
    await look(kit);
    expect(await playLesson(kit)).toBe(5);
    const finished = { total: 15, done: 15, finished: true };
    expect((await look(kit)).progress).toMatchObject(finished);
    expect((await kit.services.moreDue())!.left).toBe(15);
    expect(await moreDue(kit)).toBe(10);
    const v = await look(kit);
    expect([v.progress, v.next]).toMatchObject([finished, null]);
    expect((await kit.services.moreDue())!.left).toBe(5);
    expect(await moreDue(kit)).toBe(5);
    expect((await look(kit)).progress).toMatchObject(finished);
    expect(await kit.services.moreDue()).toBeNull();
  });

  it("also when every word of the list was forgotten, and nobody looked at Today", async () => {
    const kit = await withPlan(planOf(list), due(25));
    await review(kit, Infinity, 1);
    expect(await moreDue(kit)).toBe(10);
    expect((await look(kit)).progress).toMatchObject({ total: 10, done: 10, finished: true });
    expect((await kit.services.moreDue())!.left).toBe(5);
  });

  it("the places are open again when the last answer is taken back", async () => {
    const kit = await withPlan(planOf({ words: cRefs(3), sentences: 3 }), due(3));
    await review(kit, 2);
    const again = await kit.services.answerReview(102, 1, 2000);
    // In its step the card is open, and so are the places.
    expect((await look(kit)).progress).toMatchObject({ total: 6, done: 2 });
    kit.clock.set(kit.clock.now() + 1000);
    const good = await kit.services.answerReview(102, 3, 2000);
    expect((await look(kit)).progress).toMatchObject({ total: 5, done: 3 });
    for (const { reviewId } of [good, again]) {
      await kit.services.undoReview(102, reviewId);
      expect((await look(kit)).progress).toMatchObject({ total: 6, done: 2 });
    }
    await review(kit);
    expect((await look(kit)).progress).toMatchObject({ total: 6, done: 3 });
    expect(await playLesson(kit)).toBe(3);
  });
});

const sentenceOf = (l: string) => ({
  text: `Wij zien ${l} niet.`,
  translation: `We do not see ${l}.`,
  target: [9, 9 + l.length],
  source: "tatoeba",
});
/** A server that can go away. */
function server() {
  const at = { away: true };
  const data = {
    ...{ degraded: () => at.away, forms: async () => ({}), similar: async () => ({}) },
    sentences: async (_: string, lemmas: string[]) =>
      at.away ? {} : Object.fromEntries(lemmas.map((l) => [l, [sentenceOf(l)]])),
  } as never;
  return { at, practice: { data } };
}

describe("without internet", () => {
  it("the places of a day begun without it stay, and are asked when it is there", async () => {
    const { at, practice } = server();
    const kit = await withPlan(planOf({ words: cRefs(3), sentences: 3 }), due(3), { practice });
    await review(kit);
    expect((await look(kit)).progress.total).toBe(6);
    expect(await kit.services.startToday()).toBeNull();
    const v = await look(kit);
    expect(v.progress).toMatchObject({ total: 6, done: 3, finished: false });
    expect(v.next).toMatchObject({ index: 2, left: 3 });
    at.away = false;
    kit.practice.invalidate();
    const { exercises } = (await kit.services.startToday())!;
    expect(refsOf(exercises)).toEqual(sRefs(3));
  });

  it("a round without its sentences does not hold up the next one", async () => {
    const { at, practice } = server();
    const plan = planOf({ words: cRefs(40), sentences: 2 });
    const kit = await withPlan(plan, due(40), { practice, settings: { mixRounds: true } });
    await review(kit);
    expect((await look(kit)).next).toMatchObject({ index: 2 });
    expect(await kit.services.startToday()).toBeNull();
    expect((await look(kit)).next).toEqual({ review: 20 });
    expect((await kit.today.reviewPlan({ part: true }))!.open).toHaveLength(20);
    await review(kit);
    expect((await look(kit)).progress).toMatchObject({ done: 40, total: 42, finished: false });
    at.away = false;
    kit.practice.invalidate();
    expect(refsOf((await kit.services.startToday())!.exercises)).toHaveLength(1);
  });
});

/** No dictionary on the device, and a server that can't be reached until `at.away` is off. */
const noInternet = (at = { away: true }) => ({
  dictionaryHere: async () => ({ found: {}, pack: false }),
  searchDictionary: async (lemmas: string[]) => {
    if (at.away) throw new Error("no internet");
    const entry = { pos: "adj", glosses: ["strange"], article: null };
    return Object.fromEntries(lemmas.map((l) => [l, [entry]]));
  },
});

describe("only words that wait for the server", () => {
  for (const mixRounds of [false, true])
    it(`Review says how many, however soon after Today or Try again, rounds ${mixRounds}`, async () => {
      const words = [ref.newWord("raar"), ref.newWord("gek")];
      const kit = await withPlan(planOf({ words, grammar: { negation: 6 } }), [], {
        settings: { mixRounds },
        wordCards: noInternet(),
      });
      await look(kit);
      for (const s of [0, 1, 1, 15, 1]) {
        kit.clock.set(kit.clock.now() + s * 1000);
        const q = await kit.services.reviewQueue(undefined, undefined, { today: true });
        expect([s, q.cards.length, q.waits]).toEqual([s, 0, 2]);
      }
      expect((await look(kit)).next).toMatchObject({ left: 6 });
    });
});

describe("rounds (304)", () => {
  const plan = planOf({ words: cRefs(40), sentences: 2, grammar: { negation: 6 } });
  const setup = (o: Kit = {}) =>
    withPlan(plan, [...due(40)], { settings: { mixRounds: true }, ...o });

  it("the cards of a round, its exercises, then the next round", async () => {
    const kit = await setup();
    const v = await look(kit);
    expect(v.parts.map((p) => [p.kind, p.round, p.total])).toEqual([
      ["cards", 1, 20],
      ["lesson", 1, 2],
      ["cards", 2, 20],
      ["lesson", 2, 6],
    ]);
    expect(v.next).toEqual({ review: 20 });
    const first = (await kit.today.reviewPlan({ part: true }))!;
    expect([first.open, first.more]).toEqual([cRefs(20), true]);
    // Words' Review has all of the list.
    expect((await kit.today.reviewPlan())!.open).toHaveLength(48);
    await review(kit);
    expect((await look(kit)).next).toEqual({ index: 2, of: 4, left: 2, done: 0 });
    expect(await kit.today.reviewPlan({ part: true })).toMatchObject({ open: [], more: true });
    const lesson = (await kit.services.startToday())!;
    expect(refsOf(lesson.exercises)).toEqual(sRefs(2));
    for (const e of graded(lesson.exercises)) await answer(kit, e);
    expect((await look(kit)).next).toEqual({ review: 20 });
    const second = (await kit.today.reviewPlan({ part: true }))!;
    expect(second.open).toEqual(cRefs(20, 120));
    expect(second.more).toBeUndefined();
    await review(kit);
    expect((await look(kit)).next).toEqual({ index: 4, of: 4, left: 6, done: 0 });
    const last = (await kit.services.startToday())!;
    expect(refsOf(last.exercises)).toEqual(gRefs("negation", 6));
    for (const e of graded(last.exercises)) await answer(kit, e);
    expect((await look(kit)).progress).toMatchObject({ total: 48, done: 48, finished: true });
  });

  it("a round takes the words of the rounds before and its own, never a word still to come", async () => {
    const kit = await setup();
    await review(kit);
    await look(kit);
    const keys = graded((await kit.services.startToday())!.exercises).map((e) =>
      Number(e.key.slice(3)),
    );
    expect(keys.every((i) => i < 20)).toBe(true);
  });

  it("a round without a ready word is gone past, and its places are asked at the end", async () => {
    const kit = await setup();
    await review(kit, Infinity, 1);
    const v = await look(kit);
    expect(v.progress.total).toBe(48);
    expect(v.next).toEqual({ review: 20 });
    await review(kit);
    expect((await look(kit)).next).toMatchObject({ index: 2, left: 2 });
    expect(refsOf((await kit.services.startToday())!.exercises)).toEqual(sRefs(2));
  });

  it("the setting switched in the middle of the day loses nothing", async () => {
    const kit = await setup();
    await review(kit);
    await look(kit);
    const [one] = graded((await kit.services.startToday())!.exercises);
    await answer(kit, one!);
    const on = await look(kit);
    await kit.services.saveSettings({ mixRounds: false });
    const off = await look(kit);
    expect(kinds(off)).toEqual(["cards 20/40", "lesson 1/8"]);
    expect(off.next).toEqual({ review: 20 });
    expect([off.progress.done, off.progress.total]).toEqual([21, 48]);
    expect([off.minutes, off.minutesLeft]).toEqual([on.minutes, on.minutesLeft]);
    expect((await kit.today.reviewPlan({ part: true }))!.open).toHaveLength(20);
    await kit.services.saveSettings({ mixRounds: true });
    expect(kinds(await look(kit))).toEqual(kinds(on));
    expect(await plansMade(kit.repo)).toHaveLength(1);
  });

  it("words whose English the server could not say don't keep a round open", async () => {
    const words = [ref.newWord("raar"), ...cRefs(39)];
    const kit = await withPlan(planOf({ words }), due(39), {
      settings: { mixRounds: true },
      wordCards: {
        dictionaryHere: async () => ({ found: {}, pack: false }),
        searchDictionary: () => Promise.reject(new Error("no internet")),
      },
    });
    await look(kit);
    const first = await review(kit);
    expect((await look(kit)).next).toEqual({ review: 39 - first });
    expect((await kit.today.reviewPlan({ part: true }))!.open).toHaveLength(39 - first);
  });

  // Each look later than 10 seconds asks the server again.
  it("nor do they when the server is asked again on the way to Review", async () => {
    const words = [ref.newWord("raar"), ...cRefs(39)];
    const events = [...due(39), ...spare(4)];
    const kit = await withPlan(planOf({ words, grammar: { negation: 6, imperative: 6 } }), events, {
      settings: { mixRounds: true },
      wordCards: noInternet(),
    });
    const later = () => kit.clock.set(kit.clock.now() + 15_000);
    const queue = () => kit.services.reviewQueue(undefined, undefined, { today: true });
    /** Answers what Review shows. */
    const answerAll = async () => {
      const { cards } = await queue();
      for (const c of cards) await finishCard(kit, c.cardId);
      return cards.length;
    };
    await look(kit);
    later();
    const first = await answerAll();
    later();
    const { exercises } = (await kit.services.startToday())!;
    for (const e of graded(exercises)) await answer(kit, e);
    for (let i = 0; i < 2; i++) {
      later();
      expect((await look(kit)).next).toEqual({ review: 39 - first });
      later();
      expect(await queue()).toMatchObject({ remaining: 39 - first, waits: 0 });
    }
    later();
    expect(await answerAll()).toBe(39 - first);
    // The last flashcards are done: now Review says that a word waits, and the lesson is next.
    later();
    expect(await queue()).toMatchObject({ cards: [], waits: 1 });
    expect((await look(kit)).next).toMatchObject({ index: 4 });
  });

  it("a card on hold and one that nothing can ask don't keep a round open", async () => {
    const words = [...cRefs(39), ref.newWord("raar")];
    const kit = await withPlan(planOf({ words, sentences: 1 }), due(39), {
      settings: { mixRounds: true },
    });
    kit.today.noteNotAsked(DAY0, [ref.card(100)], new Set());
    expect((await kit.today.reviewPlan({ part: true }))!.open).toHaveLength(19);
    await review(kit);
    expect((await look(kit)).next).toMatchObject({ index: 2 });
  });
});

describe("a list of 0.5.2", () => {
  const old = planOf({
    words: [...cRefs(3), ref.item("item0", "recall")],
    grammar: { negation: 6, imperative: 6 },
    old: true,
  });
  const events = [...due(3), ...spare(6), ...dueItems(1, DAY0)];

  it("not begun: it is made again, once, on two devices too", async () => {
    const a = await withPlan(old, events, { deviceId: "a" });
    const b = await todaySetup({ deviceId: "b", starter: [], topicSentences: TOPICS });
    await sync(a, b);
    const made = (await look(a)).plan;
    expect(made.cardPace).toBeGreaterThan(0);
    await look(a);
    expect(await plansMade(a.repo)).toHaveLength(2);
    // The other device made its own before it knew.
    await look(b);
    await sync(a, b);
    const [ofA, ofB] = [await look(a), await look(b)];
    expect(ofA).toEqual(ofB);
    expect(ofA.plan.cardPace).toBeGreaterThan(0);
    expect(await plansMade(a.repo)).toHaveLength(3);
  });

  it("begun: it stays, its words are flashcards and each topic is a lesson", async () => {
    const kit = await withPlan(old, events);
    // This morning's lesson, in 0.5.2.
    await kit.repo.append(answered("item0", AT_9 - HOUR));
    const v = await look(kit);
    expect(v.plan).toEqual(old);
    expect(kinds(v)).toEqual(["cards 1/4", "lesson 0/6", "lesson 0/6"]);
    expect(v.next).toEqual({ review: 3 });
    await review(kit);
    expect((await look(kit)).next).toMatchObject({ index: 2, of: 3 });
    for (let i = 0; i < 2; i++) {
      const { exercises } = (await kit.services.startToday())!;
      expect(refsOf(exercises).every((r) => r.startsWith("g:"))).toBe(true);
      for (const e of graded(exercises)) await answer(kit, e);
      await look(kit);
    }
    expect((await look(kit)).progress).toMatchObject({ total: 16, done: 16, finished: true });
    expect(await plansMade(kit.repo)).toHaveLength(1);
  });

  it("half done on a device with 0.5.2: both say the same of it after a sync", async () => {
    const a = await withPlan(old, events, { deviceId: "a" });
    await a.repo.append(answered("due0", AT_9 - HOUR));
    await a.services.answerReview(100, 3, 2000);
    const b = await todaySetup({ deviceId: "b", starter: [], topicSentences: TOPICS });
    await sync(a, b);
    const [ofA, ofB] = [await look(a), await look(b)];
    expect(ofB.plan).toEqual(old);
    expect([kinds(ofB), ofB.next]).toEqual([kinds(ofA), ofA.next]);
  });

  it("a grammar lesson done first in 0.5.2 is not asked again", async () => {
    const kit = await withPlan(old, events);
    for (const r of gRefs("negation", 6))
      await kit.repo.append(topicAnswered("negation", AT_9 - HOUR, [r]));
    expect(kinds(await look(kit))).toEqual(["cards 0/4", "lesson 6/6", "lesson 0/6"]);
  });
});

describe("another device answers in the middle of a lesson", () => {
  const start = async () => {
    const plan = planOf({ words: cRefs(3), sentences: 6 });
    const a = await withPlan(plan, [...due(3), ...spare(5)], { deviceId: "a" });
    const b = await todaySetup({ deviceId: "b", starter: [], topicSentences: TOPICS });
    await review(a);
    await sync(a, b);
    for (const kit of [a, b]) await look(kit);
    const open = async (kit: TodayKit) => graded((await kit.services.startToday())!.exercises);
    return { a, b, open, ofA: await open(a), ofB: await open(b) };
  };

  it("the lesson opened again has the places and the words that are left, on both", async () => {
    const { a, b, open, ofA, ofB } = await start();
    expect(ofA.map((e) => e.key)).toEqual(ofB.map((e) => e.key));
    await answer(a, ofA[0]!);
    for (const e of ofB.slice(1, 4)) await answer(b, e);
    await sync(a, b);
    expect([(await look(a)).progress, (await look(b)).progress]).toMatchObject([
      { total: 9, done: 7 },
      { total: 9, done: 7 },
    ]);
    const [restA, restB] = [await open(a), await open(b)];
    expect(refsOf(restA)).toEqual(sRefs(6).slice(4));
    expect([refsOf(restB), restB.map((e) => e.key)]).toEqual([
      refsOf(restA),
      restA.map((e) => e.key),
    ]);
    const asked = [...ofA.slice(0, 4), ...restA].map((e) => e.key);
    expect(new Set(asked).size).toBe(6);
  });

  it("a lesson that stays open there is answered to its end, and the day ends on both", async () => {
    const { a, b, ofA, ofB } = await start();
    for (const e of ofB.slice(0, 2)) await answer(b, e);
    await sync(a, b);
    // It is still on the screen of the first device, with the two that the other one answered.
    for (const e of ofA) await answer(a, e);
    await sync(a, b);
    for (const kit of [a, b])
      expect((await look(kit)).progress).toMatchObject({ total: 9, done: 9, finished: true });
  });
});

it("a lesson opened before 4:00 and answered after it does the new day's places", async () => {
  const kit = await withPlan(planOf({ words: cRefs(10), sentences: 6 }), due(60));
  await review(kit);
  kit.clock.set(DAY0 + DAY - MIN);
  await look(kit);
  const late = graded((await kit.services.startToday())!.exercises);
  expect(late).toHaveLength(6);
  kit.clock.set(DAY0 + DAY + MIN);
  for (const e of late) await answer(kit, e);
  const v = await look(kit);
  expect(v.plan.day).toBe(DAY0 + DAY);
  const places = v.plan.steps.find((s) => s.kind === "sentences")!.items;
  expect(places.length).toBeGreaterThan(6);
  expect(v.progress.done).toBe(6);
  // Its flashcards are all there, and a word with a sentence in the night gets no second one.
  expect(v.next).toEqual({ review: v.parts[0]!.total });
  await playCards(kit);
  const words: string[] = [];
  for (let next; (next = await kit.services.startToday());)
    for (const e of graded(next.exercises)) {
      if (e.planRefs![0]!.startsWith("s:")) words.push(e.key);
      await answer(kit, e);
    }
  expect(words).toHaveLength(places.length - 6);
  expect(words.filter((key) => late.some((e) => e.key === key))).toEqual([]);
  expect((await look(kit)).progress.finished).toBe(true);
});

it("yesterday's open places read the same on every device", async () => {
  const plan = planOf({ words: cRefs(3), sentences: 3 });
  const a = await withPlan(plan, due(3), { deviceId: "a" });
  await review(a);
  await look(a);
  const [one] = graded((await a.services.startToday())!.exercises);
  await answer(a, one!);
  const b = await todaySetup({ deviceId: "b", starter: [] });
  await sync(a, b);
  for (const kit of [a, b]) kit.clock.set(AT_9 + DAY);
  const [ofA, ofB] = [await doneAtEnd(a.repo, "nl", [plan]), await doneAtEnd(b.repo, "nl", [plan])];
  expect(ofA).toEqual(ofB);
  expect([...ofA[0]!.planRefs]).toEqual([ref.sentence(0)]);
  expect([...ofA[0]!.cards]).toEqual([100, 101, 102]);
});

it("a grammar lesson that is not made yet is waited for", async () => {
  const kit = await withPlan(planOf({ sentences: 2, grammar: { negation: 6 } }), spare(2));
  // No look came first, as after a restart.
  expect(refsOf((await kit.services.startToday())!.exercises)).toHaveLength(8);
});

it("without a maker of sentences the places leave the day", async () => {
  const practice = { freshCount: async () => 0, lessonFromRefs: async () => [] };
  const deps: Partial<LiveTodayDeps> = { practice };
  const kit = await withPlan(planOf({ sentences: 2 }), spare(2), { deps });
  expect((await look(kit)).progress.total).toBe(2);
  expect(await kit.services.startToday()).toBeNull();
  expect((await look(kit)).progress).toMatchObject({ total: 0, finished: true });
});

describe("the answers that a day needs (180)", () => {
  const DAY_OF = { words: cRefs(3), sentences: 5 };
  const joined = async (a: TodayKit) => {
    const b = await todaySetup({
      ...{ deviceId: "b", starter: [], topicSentences: TOPICS, events: [] },
      storage: memoryStorage(),
    });
    await sync(a, b);
    return b;
  };

  it("places for sentences do not raise them, on any device", async () => {
    // Every word was forgotten, so this device finds no word for a place when it is asked. Each
    // card has Again and then Good (307), and the day counts when the three are done.
    const a = await withPlan(planOf(DAY_OF), due(3));
    expect(await a.services.todayCounts()).toEqual({ counts: false, answers: 0, size: 3 });
    await review(a, 2, 1);
    expect(await a.services.todayCounts()).toEqual({ counts: false, answers: 4, size: 3 });
    await review(a, 1, 1);
    const b = await joined(a);
    for (const kit of [a, b])
      expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 6, size: 3 });
  });

  it("the day counts with its flashcards, also while sentences are open", async () => {
    const a = await withPlan(planOf(DAY_OF), [...due(3), ...spare(4)]);
    await review(a);
    const b = await joined(a);
    for (const kit of [a, b]) {
      expect((await look(kit)).progress.finished).toBe(false);
      expect(await kit.services.todayCounts()).toEqual({ counts: true, answers: 3, size: 3 });
      kit.clock.set(DAY0 + DAY + 9 * HOUR);
      expect((await kit.services.todayHistory()).marks[DAY0]).toBe("counted");
    }
  });

  it("a day that is over says the same when no look of its own day saw it", async () => {
    const a = await withPlan(planOf(DAY_OF), due(3));
    await review(a, 3, 1);
    const b = await joined(a);
    b.clock.set(DAY0 + DAY + 9 * HOUR);
    expect((await b.services.todayHistory()).marks[DAY0]).toBe("counted");
  });

  it("an answer to a sentence is an answer, and a list of only sentences needs one", async () => {
    const a = await withPlan(planOf({ sentences: 5 }), spare(4));
    expect(await a.services.todayCounts()).toEqual({ counts: false, answers: 0, size: 1 });
    await answer(a, (await a.services.startToday())!.exercises[0]!);
    expect(await a.services.todayCounts()).toEqual({ counts: true, answers: 1, size: 1 });
    a.clock.set(DAY0 + DAY + 9 * HOUR);
    expect((await a.services.todayHistory()).marks[DAY0]).toBe("counted");
  });

  it("other answers do not stand for a short list", async () => {
    const a = await withPlan(planOf(DAY_OF), [
      ...due(3),
      ...Array.from({ length: 4 }, (_, i) => topicAnswered("negation", AT_9 - i)),
    ]);
    expect(await a.services.todayCounts()).toEqual({ counts: false, answers: 4, size: 3 });
  });
});
