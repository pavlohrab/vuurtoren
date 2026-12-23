/**
 * "I said it right" (S9): an answer and a card review that stand in for the ones a lesson stored
 * when it heard the learner wrong. Everything reads as after a right first answer.
 */
import {
  type CardRating,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type DayPlan,
  type ItemState,
  answerCard,
  cardNotBefore,
  nextStudyDayStart,
  ref,
  studyDayStart,
} from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import type { AppEvent } from "./types.js";

const MIN = 60_000;
const DAY = 86_400_000;
const DAY0 = studyDayStart(new Date(2026, 10, 2, 12).getTime());
const AT = DAY0 + 6 * 3_600_000;
const CARD = 101;

const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const held = answerCard(answerCard(undefined, 4, AT - 60 * DAY, ctx), 3, AT - 20 * DAY, ctx);
/** The card after an answer, as the app writes it. */
const after = (previous: CardSchedule | null, rating: CardRating, at: number) =>
  cardNotBefore(answerCard(previous ?? undefined, rating, at, ctx), nextStudyDayStart(at));

const words = (schedule: CardSchedule | null = held): AppEvent => ({
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notetypes: [
    {
      id: "t",
      name: "T",
      kind: "standard",
      fields: ["Word"],
      templates: [{ name: "Recognition", front: "{{Word}}", back: "{{Word}}" }],
      css: "",
    },
  ],
  notes: ["fiets", "lamp"].map((key, i) => ({
    id: i + 1,
    notetypeId: "t",
    fields: [key],
    tags: [],
    key,
  })),
  cards: [
    { id: CARD, noteId: 1, ord: 0, deck: "D", position: 0, ...(schedule ? { schedule } : {}) },
    { id: 102, noteId: 2, ord: 0, deck: "D", position: 1 },
  ],
});

type Answered = Extract<AppEvent, { type: "ExerciseAnswered" }>;
const answer = (correct: boolean, at: number, o: Partial<Answered> = {}): Answered => ({
  type: "ExerciseAnswered",
  lang: "nl",
  key: "fiets",
  skill: "recall",
  kind: "say",
  grade: correct ? "good" : "again",
  correct,
  ms: 4000,
  at,
  state: {
    key: "fiets",
    skill: "recall",
    due: at + (correct ? 4 : 1) * DAY,
    stability: correct ? 4 : 1,
    lastReview: at,
  } as ItemState,
  ...o,
});
type Reviewed = Extract<AppEvent, { type: "CardReviewed" }>;
const review = (
  rating: CardRating,
  at: number,
  previous: CardSchedule | null = held,
  o: Partial<Reviewed> = {},
): Reviewed => ({
  type: "CardReviewed",
  lang: "nl",
  cardId: CARD,
  rating,
  at,
  durationMs: 4000,
  schedule: after(previous, rating, at),
  notBefore: nextStudyDayStart(at),
  ...(previous ? { previous } : {}),
  via: "practice",
  ...o,
});

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close();
});
async function device(id: string, start = AT) {
  let t = start;
  let reads = false;
  const now = () => (reads ? DAY0 + 2 * DAY : t++);
  const repo = await createRepository(await createNodeDriver(), { deviceId: id, now });
  open.push(repo);
  return {
    repo,
    at: (ms: number) => void (t = ms),
    /** The learner model as of one moment, whatever the clock says. */
    word: async (key: string) => {
      reads = true;
      const word = await repo.word("nl", key);
      reads = false;
      return word;
    },
  };
}
type Device = Awaited<ReturnType<typeof device>>;
const sync = async (from: Device, to: Device) =>
  void (await to.repo.importEvents(await from.repo.exportEvents()));

/** What the app reads about the word, its card and the days. */
async function read({ repo, word }: Device) {
  const card = await repo.nativeCard("nl", CARD);
  return {
    schedule: card?.card.schedule,
    reviews: await repo.nativeCardReviews("nl", [CARD]),
    answers: await repo.practiceAnswers("nl"),
    items: await repo.practiceItems("nl"),
    between: await repo.answersBetween("nl", DAY0 - DAY, DAY0 + 9 * DAY),
    word: await word("fiets"),
    days: await repo.studyDays("nl", 0),
    pace: await repo.paceDays("nl", DAY0 + 9 * DAY, 9),
    rungs: await repo.passedRungs("nl"),
    scores: await repo.topicScores("nl", AT),
    count: await repo.skillAnswers("nl"),
    log: await repo.practiceLog("nl", 99),
    activity: (await repo.activity(0)).length,
    marks: await repo.knownMarks("nl"),
    history: await repo.practiceHistory("nl", { cards: [CARD], keys: ["fiets"], since: 0 }),
  };
}
/** As it is now, which a rebuild does not change. */
async function same(d: Device) {
  const live = await read(d);
  await d.repo.rebuild();
  expect(await read(d)).toEqual(live);
  return live;
}

/** A device that heard "fiets" wrong at AT and stored that. */
async function misheard(id: string, previous: CardSchedule | null = held) {
  const d = await device(id, AT - DAY);
  await d.repo.append(words(previous));
  d.at(AT);
  const first = (await d.repo.append(answer(false, AT))).id;
  const reviewed = (await d.repo.append(review(2, AT, previous))).id;
  return { ...d, first, reviewed };
}
const rightAnswer = (first: string[], at = AT, o: Partial<Answered> = {}) =>
  answer(true, at, { corrects: first, ...o });
const rightReview = (reviewed: string, previous: CardSchedule | null = held) =>
  review(3, AT, previous, { corrects: reviewed });
/** The same device had it been right the first time. */
async function rightFirst(id: string, previous: CardSchedule | null = held) {
  const d = await device(id, AT - DAY);
  await d.repo.append(words(previous));
  d.at(AT);
  await d.repo.appendAll([answer(true, AT), review(3, AT, previous)]);
  return d;
}

describe("before a correction", () => {
  it("a second right answer without a mark leaves the miss and its review", async () => {
    const d = await misheard("a");
    await d.repo.append(answer(true, AT + MIN));
    const now = await same(d);
    expect(now.reviews.map((r) => r.rating)).toEqual([2]);
    expect(now.answers.map((a) => a.result)).toEqual([0, 1]);
    expect(now.days.at(-1)?.answers).toBe(2);
  });

  it("Undo on Review takes its own review back and leaves the lesson's", async () => {
    const d = await misheard("a");
    d.at(AT + MIN);
    const missed = after(held, 2, AT);
    const own = review(1, AT + MIN, missed);
    delete own.via;
    const { id } = await d.repo.append(own);
    await d.repo.append({ type: "CardReviewUndone", lang: "nl", cardId: CARD, reviewId: id });
    const now = await same(d);
    expect(now.schedule).toEqual(missed);
    expect(now.reviews.map((r) => r.rating)).toEqual([2]);
    expect(now.days.map((x) => x.reviews)).toEqual([0]);
  });
});

describe("a corrected answer", () => {
  it.each([
    ["a due card", held],
    ["a new card", null],
  ])("reads as a right first answer: %s", async (_, previous) => {
    const d = await misheard("a", previous);
    d.at(AT + MIN);
    await d.repo.appendAll([rightAnswer([d.first]), rightReview(d.reviewed, previous)]);
    const now = await same(d);
    expect(now).toEqual(await read(await rightFirst("b", previous)));
    expect(now.reviews.map((r) => r.rating)).toEqual([3]);
    expect(now.schedule).toEqual(after(previous, 3, AT));
  });

  it("stays on the day of the first answer when it is corrected after 4:00", async () => {
    const d = await misheard("a");
    d.at(DAY0 + DAY + MIN);
    await d.repo.appendAll([rightAnswer([d.first]), rightReview(d.reviewed)]);
    const now = await same(d);
    expect(now).toEqual(await read(await rightFirst("b")));
    expect(now.days.map((x) => x.day)).toEqual([DAY0]);
  });

  it("stands in for the misses of Try again too, also when one is on the next day", async () => {
    const d = await misheard("a");
    const late = DAY0 + DAY + MIN;
    const again = (await d.repo.append(answer(false, late))).id;
    d.at(late + MIN);
    await d.repo.appendAll([rightAnswer([d.first, again]), rightReview(d.reviewed)]);
    const now = await same(d);
    const right = await read(await rightFirst("b"));
    // The next day had an answer once, and has none left.
    expect(now.days).toEqual([
      ...right.days,
      { day: DAY0 + DAY, answers: 0, reviews: 0, pages: 0 },
    ]);
    expect({ ...now, days: 0 }).toEqual({ ...right, days: 0 });
  });

  it("leaves a newer answer of the word's item in place", async () => {
    const d = await misheard("a");
    const newer = answer(true, AT + 2 * MIN, { kind: "cloze-typed" });
    await d.repo.append(newer);
    await d.repo.append(rightAnswer([d.first]));
    const now = await same(d);
    expect(now.items).toEqual([newer.state]);
    expect(now.answers.map((a) => a.result)).toEqual([1, 1]);
    expect(now.days.at(-1)?.answers).toBe(2);
  });

  it("counts once in the score of a grammar topic", async () => {
    const topic = {
      topic: "word-order",
      fromTopic: true as const,
      planRefs: [ref.grammar("word-order", 0)],
    };
    const make = async (id: string, missed: boolean) => {
      const d = await device(id);
      const e = answer(!missed, AT, topic);
      delete e.state;
      const { id: first } = await d.repo.append(e);
      if (missed) {
        const right = rightAnswer([first], AT, topic);
        delete right.state;
        await d.repo.append(right);
      }
      return same(d);
    };
    expect(await make("a", true)).toEqual(await make("b", false));
  });

  it("whose first answer is not in the log counts as an answer", async () => {
    const d = await device("a");
    await d.repo.append(rightAnswer(["gone"]));
    const now = await same(d);
    expect(now.answers.map((a) => a.result)).toEqual([1]);
    expect(now.days.map((x) => x.answers)).toEqual([1]);
  });

  it("is in Progress at the time of the exercise", async () => {
    const d = await misheard("a");
    d.at(AT + 14 * 60 * MIN);
    await d.repo.append(rightAnswer([d.first]));
    const { at } = (await read(d)).answers[0]!;
    expect(at).toBe(AT);
    expect(await d.repo.activity(0)).toEqual([{ kind: "exercise", at: AT }]);
    expect(await d.repo.activity(AT + MIN)).toEqual([]);
  });

  it("is not the last answer when another one was given before the press", async () => {
    const d = await misheard("a");
    await d.repo.append(answer(true, AT + MIN, { key: "w2" }));
    await d.repo.append(rightAnswer([d.first]));
    expect(await d.repo.lastAnswerAt("nl")).toBe(AT + MIN);
    expect(await d.repo.lastAnswerAt("de")).toBeNull();
  });

  it("does not choose another plan for the day", async () => {
    const plan = (n: number): AppEvent => ({
      type: "TodayPlanned",
      lang: "nl",
      day: DAY0,
      dayEnd: DAY0 + DAY,
      plan: {
        day: DAY0,
        dayEnd: DAY0 + DAY,
        stop: "A1",
        minutes: 20,
        pace: 30,
        steps: [
          { kind: "words", items: [ref.item("fiets", "recall"), ref.item(`w${n}`, "recall")] },
        ],
        spread: 0,
        grammarSaved: 0,
      } as DayPlan,
    });
    const d = await device("a");
    await d.repo.append(plan(1));
    const { id } = await d.repo.append(answer(false, AT));
    // Another plan and an answer to it, between the miss and its correction.
    await d.repo.append(plan(2));
    await d.repo.append(answer(true, AT + 1, { key: "w2" }));
    await d.repo.append(rightAnswer([id]));
    const items = async () =>
      (await d.repo.todayPlans("nl", DAY0, [DAY0])).flatMap((p) => p.steps[0]!.items);
    expect(await items()).toContain(ref.item("w1", "recall"));
    await d.repo.rebuild();
    expect(await items()).toContain(ref.item("w1", "recall"));
  });
});

describe("a corrected review", () => {
  it("counts once, however often it comes", async () => {
    const d = await misheard("a");
    await d.repo.append(rightReview(d.reviewed));
    await d.repo.append(rightReview(d.reviewed));
    const now = await same(d);
    expect(now.reviews.map((r) => r.rating)).toEqual([3]);
    expect(now.schedule).toEqual(after(held, 3, AT));
  });

  it("touches no review given on Review or in a text", async () => {
    for (const via of [undefined, "cloze" as const]) {
      const d = await device("a", AT - DAY);
      await d.repo.append(words());
      const e = review(1, AT);
      if (via) e.via = via;
      else delete e.via;
      const { id } = await d.repo.append(e);
      const before = await read(d);
      await d.repo.append(rightReview(id));
      const now = await same(d);
      expect(now).toEqual(before);
    }
  });

  it("whose card or review is gone changes nothing", async () => {
    const d = await misheard("a");
    await d.repo.append(rightReview("gone"));
    expect((await same(d)).reviews.map((r) => r.rating)).toEqual([2]);
    await d.repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [1] });
    await d.repo.append(rightReview(d.reviewed));
    expect((await same(d)).reviews).toEqual([]);
  });

  it("keeps a review that came in between, and Undo of that one leaves the right one", async () => {
    const d = await misheard("a");
    const between = review(1, AT + MIN, after(held, 2, AT));
    delete between.via;
    const { id } = await d.repo.append(between);
    await d.repo.append(rightReview(d.reviewed));
    const now = await same(d);
    expect(now.reviews.map((r) => r.rating)).toEqual([3, 1]);
    const right = after(held, 3, AT);
    expect(now.schedule).toEqual(after(right, 1, AT + MIN));

    await d.repo.append({ type: "CardReviewUndone", lang: "nl", cardId: CARD, reviewId: id });
    expect((await same(d)).schedule).toEqual(right);
  });

  it("leaves a card alone that was made known or new again since", async () => {
    const known = { ...held, due: AT + 30 * DAY, stability: 30, lastReview: AT + MIN };
    for (const schedule of [known, null]) {
      const d = await misheard("a");
      await d.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: schedule ? "known" : "undo",
        ...(schedule ? {} : { again: true as const }),
        changes: [{ cardId: CARD, schedule }],
      });
      await d.repo.append(rightReview(d.reviewed));
      const now = await same(d);
      expect(now.schedule ?? null).toEqual(schedule);
      expect(now.reviews.map((r) => r.rating)).toEqual([3]);
    }
  });

  /** What a missed check of the word, or its look-up while reading, does to the card's date. */
  const movedTo = (at: number, lastReview: number): AppEvent => ({
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "reading",
    changes: [{ cardId: CARD, due: { to: "now", at, days: 0, dayEnd: at, lastReview } }],
  });

  it.each([
    ["of the miss", false],
    ["of an answer after it", true],
  ])("keeps the earlier date when the card was moved after the date %s", async (_, later) => {
    const d = await misheard("a");
    let last = AT;
    if (later) {
      last = AT + MIN;
      const between = review(3, last, after(held, 2, AT));
      delete between.via;
      await d.repo.append(between);
    }
    const tomorrow = nextStudyDayStart(AT);
    await d.repo.append(movedTo(tomorrow, last));
    // It comes twice: the date still stays.
    for (let i = 0; i < 2; i++) await d.repo.append(rightReview(d.reviewed));
    const good = after(held, 3, AT);
    const now = await same(d);
    expect(now.schedule).toEqual({ ...(later ? after(good, 3, last) : good), due: tomorrow });
  });

  it("works with the card as another device had answered it before the lesson", async () => {
    const make = async (id: string, corrected: boolean) => {
      const heard = corrected ? await misheard(id) : null;
      const a = heard ?? (await rightFirst(id));
      const b = await device(`${id}2`, AT - MIN);
      await b.repo.importEvents((await a.repo.exportEvents()).slice(0, 1));
      const other = review(3, AT - MIN);
      delete other.via;
      b.at(AT - MIN);
      await b.repo.append(other);
      if (heard) {
        a.at(AT + MIN);
        await a.repo.appendAll([rightAnswer([heard.first]), rightReview(heard.reviewed)]);
      }
      await sync(b, a);
      return same(a);
    };
    const now = await make("a", true);
    expect(now.schedule).toEqual(after(after(held, 3, AT - MIN), 3, AT));
    expect(now).toEqual(await make("b", false));
  });

  it("follows its card into another one", async () => {
    const make = async (id: string, corrected: boolean) => {
      const d = await device(id, AT - DAY);
      await d.repo.append(words());
      d.at(AT);
      const first = await d.repo.append(review(corrected ? 2 : 3, AT));
      const schedule = (await d.repo.nativeCard("nl", CARD))!.card.schedule!;
      await d.repo.append({
        type: "NativeCardsMerged",
        lang: "nl",
        merges: [
          {
            keep: 2,
            from: [1],
            fill: {},
            more: {},
            moves: [],
            cards: [
              {
                card: 102,
                from: [CARD],
                schedule,
                suspended: false,
                before: [null, schedule],
              },
            ],
          },
        ],
      });
      if (corrected) await d.repo.append(rightReview(first.id));
      const look = async () => [
        (await d.repo.nativeCard("nl", 102))?.card.schedule,
        await d.repo.nativeCardReviews("nl", [102]),
      ];
      const live = await look();
      await d.repo.rebuild();
      expect(await look()).toEqual(live);
      return live;
    };
    expect(await make("a", true)).toEqual(await make("b", false));
  });
});

describe("on two devices", () => {
  it.each(["before the correction", "after it"])(
    "both have the same, with a review of the other device %s",
    async (when) => {
      const a = await misheard("a");
      const b = await device("b", AT + MIN);
      await b.repo.importEvents((await a.repo.exportEvents()).slice(0, 1));
      // The other device has not seen the lesson.
      const other = review(3, AT + MIN);
      delete other.via;
      b.at(AT + (when === "after it" ? 9 : 1) * MIN);
      other.at = AT + (when === "after it" ? 9 : 1) * MIN;
      other.schedule = after(held, 3, other.at);
      await b.repo.append(other);
      a.at(AT + 5 * MIN);
      await a.repo.appendAll([rightAnswer([a.first]), rightReview(a.reviewed)]);
      await sync(a, b);
      await sync(b, a);
      const [one, two] = [await same(a), await same(b)];
      expect(one).toEqual(two);
      expect(one.reviews.map((r) => [r.at, r.rating])).toEqual([
        [AT, 3],
        [other.at, 3],
      ]);
      expect(one.schedule).toEqual(after(after(held, 3, AT), 3, other.at));
    },
  );
});
