/** "I said it right" after a miss that was misheard: all is as after a right first answer (S9). */
import {
  type DayPlan,
  type Exercise,
  type ItemRef,
  UNGRADED,
  formatWait,
  isDone,
  knownSchedule,
  nextStudyDayStart,
  ref,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { doneAtEnd } from "./todayDone.js";
import { topicAnswersOn } from "./todayEvents.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  answered,
  cards,
  closeAll,
  itemsOf,
  joinWords,
  saved,
  sync,
  todaySetup,
  topicAnswered,
} from "./todayTestKit.js";

afterEach(closeAll);

const START = DAY0 - 30 * DAY;
const word = (key: string, state: "known" | "learning"): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state,
});
const DUE = ref.card(7);
/** "fiets" with a due card and Build open, "huis" a saved word, "vis" due without a card. */
const history = (): AppEvent[] => [
  { type: "SettingChanged", key: "start:nl", value: START },
  ...["wij", "zien", "niet"].map((k) => word(k, "known")),
  ...["aap", "beer", "draak", "ezel", "vis"].map((k) => word(k, "learning")),
  cards([{ key: "fiets", id: 7, due: DAY0 }]),
  // Cards due on the days that a review can land on.
  cards(
    Array.from({ length: 40 }, (_, i) => ({
      key: `d${i}`,
      id: 200 + i,
      due: DAY0 + (i % 17) * DAY,
    })),
  ),
  saved(["huis"], 30),
  ...[9, 7].map((d) => answered("fiets", DAY0 - d * DAY, { kind: "cloze-choice" })),
  answered("vis", DAY0 - 3 * DAY, { due: DAY0 }),
];
const planEvent = (items: ItemRef[], day = DAY0): Extract<AppEvent, { type: "TodayPlanned" }> => {
  const plan: DayPlan = {
    day,
    dayEnd: day + DAY,
    stop: "A1",
    minutes: 20,
    pace: 30,
    lessonSize: 10,
    steps: [{ kind: "words", items }],
    spread: 0,
    grammarSaved: 0,
  };
  return { type: "TodayPlanned", lang: "nl", day, dayEnd: plan.dayEnd, plan };
};

async function kitOf(items: ItemRef[] = [DUE], o: Kit = {}) {
  const kit = await todaySetup({ starter: [], ...o, events: [...history(), ...(o.events ?? [])] });
  const e = planEvent(items);
  await kit.repo.append(e);
  return { ...kit, plan: e.plan };
}
type LessonKit = Awaited<ReturnType<typeof kitOf>>;

/** The exercise of `r` as "Say this sentence". */
async function say(kit: LessonKit, r: ItemRef): Promise<Exercise> {
  const ex = (await kit.practice.lessonFromRefs([r], kit.plan)).find((e) => !UNGRADED.has(e.kind))!;
  return { ...ex, kind: "say" };
}
const send = (kit: TodayKit, ex: Exercise, o: { right: boolean; saidRight?: true }) =>
  kit.services.answerExercise(ex, {
    exerciseId: ex.id,
    answer: o.right ? ex.answer : "",
    hintsUsed: 0,
    ms: 3000,
    ...(o.saidRight ? { saidRight: true } : {}),
  });
const miss = (kit: TodayKit, ex: Exercise) => send(kit, ex, { right: false });
const saidRight = (kit: TodayKit, ex: Exercise) => send(kit, ex, { right: true, saidRight: true });
const wait = (kit: TodayKit, ms: number) => kit.clock.set(kit.clock.now() + ms);

const reviewsOf = async (kit: TodayKit, id = 7) =>
  (await kit.repo.nativeCardReviews("nl", [id])).map((r) => r.rating);
const log = async (kit: TodayKit) => (await kit.repo.events()).map((e) => e.event);

/** What the app shows and plans with, on the day and on the next one. */
async function read(kit: TodayKit) {
  const { repo, services } = kit;
  const now = kit.clock.now();
  const look = async () => {
    const { plan, progress } = (await services.today())!;
    return {
      steps: plan.steps,
      progress,
      counts: await services.todayCounts(),
      history: await services.todayHistory(),
      practice: await services.practiceOverview(),
      sources: await services.lessonSources(),
      goal: await services.wordsGoal(),
      rungs: await services.wordRungs(),
      first: await services.todayFirst(),
      lastPart: await services.lastPart(),
    };
  };
  const stored = async () => ({
    cards: (await repo.nativeCollection("nl", [])).cards,
    reviews: await repo.nativeReviews("nl"),
    answers: await repo.practiceAnswers("nl"),
    items: await repo.practiceItems("nl"),
    marks: await repo.knownMarks("nl"),
    states: (await repo.words("nl", { statesOnly: true })).map((w) => [w.key, w.state]),
    days: await repo.studyDays("nl", 0),
    given: await repo.answersBetween("nl", DAY0, DAY0 + 2 * DAY),
    history: await repo.practiceHistory("nl", {
      cards: [7],
      keys: ["fiets", "huis", "vis"],
      since: DAY0,
    }),
    lastUsed: await repo.lastUsed("nl"),
    practiced: [
      await repo.wordsPracticed("nl", DAY0, DAY0 + DAY),
      await repo.wordsPracticed("nl", DAY0 + DAY, DAY0 + 2 * DAY),
    ],
  });
  const out = { stored: await stored(), today: await look(), tomorrow: {} };
  kit.clock.set(DAY0 + DAY + 5 * HOUR);
  out.tomorrow = await look();
  kit.clock.set(now);
  await repo.rebuild();
  expect(await stored()).toEqual(out.stored);
  return out;
}

/** Misheard and then corrected, beside the same lesson with a right first answer. */
async function both(
  items: ItemRef[],
  o: Kit = {},
  between: (kit: LessonKit, ex: Exercise) => Promise<unknown> = async () => undefined,
  change: Partial<Exercise> = {},
) {
  const corrected = await kitOf(items, o);
  const ex = { ...(await say(corrected, items[0]!)), ...change };
  const missed = await miss(corrected, ex);
  expect(missed.correct).toBe(false);
  await between(corrected, ex);
  const result = await saidRight(corrected, ex);
  expect(result).toMatchObject({ correct: true, grade: "good" });

  const right = await kitOf(items, o);
  await send(right, { ...(await say(right, items[0]!)), ...change }, { right: true });
  right.clock.set(corrected.clock.now());
  return { corrected, right };
}

describe("before: a second right answer without the button", () => {
  it("leaves the review of the miss", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    await send(kit, ex, { right: true });
    expect(await reviewsOf(kit)).toEqual([2]);
  });
});

describe("I said it right", () => {
  it.each([
    ["a due card", DUE],
    ["a new word", ref.newWord("huis")],
    ["a word without a card", ref.item("vis", "recall")],
  ])("%s is as after a right first answer, today and tomorrow", async (_, r) => {
    const { corrected, right } = await both([r], {}, async (kit) => wait(kit, 5000));
    expect(await read(corrected)).toEqual(await read(right));
  });

  // The days of the next review are close to that of the miss, or to the day the card had.
  it.each([
    { due: 0, days: 1, stability: 14 },
    { due: 12, days: 2, stability: 6 },
  ])("lands on the same day among the other cards: %o", async ({ due, days, stability }) => {
    const card = cards([
      { key: "kort", id: 41, due: DAY0 + due * DAY, lastReview: DAY0 - days * DAY, stability },
    ]);
    const { corrected, right } = await both([ref.card(41)], { events: [card] });
    const dueOf = async (kit: TodayKit) =>
      (await kit.repo.nativeCard("nl", 41))!.card.schedule!.due;
    expect(await dueOf(corrected)).toBe(await dueOf(right));
    // It is the day that Good says on Review's button (307).
    const seen = await kitOf([ref.card(41)], { events: [card] });
    const says = await seen.services.reviewIntervals!(41);
    const { due: next, lastReview } = (await corrected.repo.nativeCard("nl", 41))!.card.schedule!;
    expect(formatWait(next, lastReview)).toBe(says![3]);
  });

  it("the review is Good, in one write with the answer", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    expect(await reviewsOf(kit)).toEqual([2]);
    const appendAll = vi.spyOn(kit.repo, "appendAll");
    await saidRight(kit, ex);
    expect(appendAll.mock.calls.map(([events]) => events.map((e) => e.type))).toEqual([
      ["ExerciseAnswered", "CardReviewed"],
    ]);
    expect(await reviewsOf(kit)).toEqual([3]);
  });

  it("without a card writes the answer only", async () => {
    const kit = await kitOf([ref.item("vis", "recall")]);
    const ex = await say(kit, ref.item("vis", "recall"));
    await miss(kit, ex);
    await saidRight(kit, ex);
    const { length } = await kitOf([ref.item("vis", "recall")]).then(log);
    expect((await log(kit)).slice(length).map((e) => e.type)).toEqual([
      "ExerciseAnswered",
      "ExerciseAnswered",
    ]);
  });

  it("an exercise by choice stores no review", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    delete ex.cardId;
    await miss(kit, ex);
    await saidRight(kit, ex);
    expect(await reviewsOf(kit)).toEqual([]);
    expect((await kit.repo.practiceAnswers("nl")).at(-1)).toMatchObject({ result: 1, kind: "say" });
  });

  it("after 4:00 it still counts for the day of the miss", async () => {
    const late = { now: DAY0 + DAY - 2000 };
    const { corrected, right } = await both([DUE], late, async (kit) => wait(kit, 5000));
    expect(await read(corrected)).toEqual(await read(right));
  });

  it("after a missed Try again both misses are gone", async () => {
    const { corrected, right } = await both([DUE], {}, async (kit, ex) => {
      wait(kit, 5000);
      await miss(kit, { ...ex, repeat: true });
      wait(kit, 5000);
    });
    expect(await read(corrected)).toEqual(await read(right));
  });

  it.each([
    ["with a practice item", ref.item("vis", "recall"), "vis"],
    ["with a card", DUE, "fiets"],
  ])("another example of a word %s is right once, and moves nothing", async (_, r, key) => {
    const run = async (missed: boolean) => {
      const kit = await kitOf([r]);
      const ex = await say(kit, r);
      await send(kit, ex, { right: true });
      wait(kit, 5000);
      const item = async () => (await kit.repo.practiceItems("nl")).filter((i) => i.key === key);
      const before = [await item(), await reviewsOf(kit)];
      const more: Exercise = { ...ex, id: `${ex.id}-more`, repeat: true };
      if (missed) {
        await miss(kit, more);
        wait(kit, 5000);
        // Try again, missed too.
        await miss(kit, more);
        wait(kit, 5000);
        await saidRight(kit, more);
      } else {
        await send(kit, more, { right: true });
        wait(kit, 10_000);
      }
      expect([await item(), await reviewsOf(kit)]).toEqual(before);
      return kit;
    };
    expect(await read(await run(true))).toEqual(await read(await run(false)));
  });

  it("a second go that was corrected, and is missed again, counts that miss", async () => {
    const kit = await kitOf();
    const ex: Exercise = { ...(await say(kit, DUE)), repeat: true };
    const { length } = await kit.repo.practiceAnswers("nl");
    await miss(kit, ex);
    await saidRight(kit, ex);
    wait(kit, 5000);
    await miss(kit, ex);
    expect((await kit.repo.practiceAnswers("nl")).slice(length).map((a) => a.result)).toEqual([
      1, 0,
    ]);
    await saidRight(kit, ex);
    expect((await kit.repo.practiceAnswers("nl")).slice(length).map((a) => a.result)).toEqual([
      1, 1,
    ]);
  });

  it("asked for while the miss is still being saved, it waits for it", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await Promise.all([miss(kit, ex), saidRight(kit, ex)]);
    expect(await reviewsOf(kit)).toEqual([3]);
    expect(
      (await kit.repo.practiceAnswers("nl")).filter((a) => a.key === "fiets").at(-1),
    ).toMatchObject({ result: 1 });
    expect((await kit.repo.practiceAnswers("nl")).filter((a) => a.result === 0)).toEqual([]);
  });

  it("the word asked again in a later lesson of the day is its own exercise", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    await saidRight(kit, ex);
    // The same exercise by choice, missed: its correction has no review to replace.
    const again = { ...ex };
    delete again.cardId;
    await miss(kit, again);
    await saidRight(kit, again);
    expect(await reviewsOf(kit)).toEqual([3]);
    expect((await log(kit)).filter((e) => e.type === "CardReviewed")).toHaveLength(2);
  });
});

describe("the days that count", () => {
  const marks = async (kit: TodayKit) => (await kit.services.todayHistory()).marks;
  const NEXT = DAY0 + DAY;
  /** Whether the list of the day is done by what the log holds, whatever was written down. */
  const doneByLog = async (kit: TodayKit) => {
    const plans = await kit.repo.todayPlans("nl", DAY0, [DAY0]);
    const [facts] = await doneAtEnd(kit.repo, "nl", plans);
    return itemsOf(plans[0]!).every((r) => isDone(r, facts!));
  };
  const EARLY = { now: NEXT - 2000 };

  it.each([
    ["a due card", DUE],
    ["a new word", ref.newWord("huis")],
    ["a word without a card", ref.item("vis", "recall")],
  ])("a list of only %s, corrected after 4:00, counts its own day", async (_, r) => {
    const kit = await kitOf([r], EARLY);
    const ex = await say(kit, r);
    await miss(kit, ex);
    wait(kit, 5000);
    await saidRight(kit, ex);
    // Nobody looked before the correction, on this device or on a new one.
    const other = await todaySetup({ starter: [], deviceId: "b", now: kit.clock.now() });
    await sync(kit, other);
    for (const k of [kit, other]) {
      expect(await doneByLog(k)).toBe(true);
      const shown = await marks(k);
      expect([shown[DAY0], shown[NEXT]]).toEqual(["counted", undefined]);
      expect(await k.services.todayCounts()).toMatchObject({ counts: false, answers: 0 });
      await k.repo.rebuild();
      expect((await marks(k))[DAY0]).toBe("counted");
    }
  });

  it("a day shown as counted by a miss of Try again stays when both misses are one answer", async () => {
    const topic = topicAnswersOn("negation", 8, DAY0);
    const kit = await kitOf([DUE, ref.newWord("huis")], { events: topic });
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    expect(await kit.services.todayCounts()).toMatchObject({ counts: false, answers: 9 });
    wait(kit, 5000);
    await miss(kit, { ...ex, repeat: true });
    expect(await kit.services.todayCounts()).toMatchObject({ counts: true, answers: 10 });
    await saidRight(kit, ex);
    expect(await kit.services.todayCounts()).toMatchObject({ counts: true, answers: 9 });
    const other = await todaySetup({ starter: [], deviceId: "b", now: NEXT + HOUR });
    await sync(kit, other);
    kit.clock.set(NEXT + HOUR);
    for (const k of [kit, other]) {
      expect((await marks(k))[DAY0]).toBe("counted");
      await k.repo.rebuild();
      expect((await marks(k))[DAY0]).toBe("counted");
    }
  });

  it("Try again after 4:00 counts nothing for the next day once it is corrected", async () => {
    const kit = await kitOf([DUE], EARLY);
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    wait(kit, 5000);
    await miss(kit, { ...ex, repeat: true });
    await saidRight(kit, ex);
    expect((await marks(kit))[DAY0]).toBe("counted");
    expect(await kit.services.todayCounts()).toMatchObject({ counts: false, answers: 0 });
    expect(await kit.repo.wordsPracticed("nl", DAY0, NEXT)).toEqual(["fiets"]);
    expect(await kit.repo.wordsPracticed("nl", NEXT, NEXT + DAY)).toEqual([]);
  });

  it("a grammar item of the list is done, and the topic was used when it was answered", async () => {
    const g = ref.grammar("negation", 0);
    const { corrected, right } = await both(
      [DUE, g],
      EARLY,
      async (kit) => {
        await kit.repo.append(topicAnswered("de-het", kit.clock.now() + 1000));
        wait(kit, 5000);
      },
      { fromTopic: true, topic: "negation", planRefs: [g] },
    );
    await right.repo.append(topicAnswered("de-het", EARLY.now + 1000));
    expect(await read(corrected)).toEqual(await read(right));
    expect(
      (await corrected.repo.practiceHistory("nl", { cards: [], keys: [], since: 0 })).planRefs,
    ).toEqual([{ at: EARLY.now, refs: [g] }]);
  });

  it("the last topic of choice is the one answered last, also when it was corrected later", async () => {
    const kit = await kitOf();
    const ex: Exercise = { ...(await say(kit, DUE)), fromTopic: true, topic: "negation" };
    await miss(kit, ex);
    expect(await kit.services.lastPart()).toEqual({ kind: "grammar", topic: "negation" });
    wait(kit, 1000);
    await kit.repo.append(topicAnswered("de-het", kit.clock.now()));
    wait(kit, 1000);
    await saidRight(kit, ex);
    expect(await kit.services.lastPart()).toEqual({ kind: "grammar", topic: "de-het" });
  });
});

describe("only the lesson's own first review is replaced", () => {
  it("a review given on Review before the lesson's answer stays", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await kit.services.answerReview(7, 1, 1000);
    await miss(kit, ex);
    await saidRight(kit, ex);
    expect(await reviewsOf(kit)).toEqual([1]);
  });

  it("a miss that gave no review gives none later, also when the day's review was undone", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    const { reviewId } = await kit.services.answerReview(7, 3, 1000);
    await miss(kit, ex);
    await kit.services.undoReview(7, reviewId);
    await saidRight(kit, ex);
    expect(await reviewsOf(kit)).toEqual([]);
  });

  it("a review from another device in between stays, in every order", async () => {
    const a = await kitOf([DUE], { deviceId: "a" });
    const b = await todaySetup({ starter: [], deviceId: "b" });
    await sync(a, b);
    const ex = await say(a, DUE);
    await miss(a, ex);
    b.clock.set(AT_9 + MIN);
    await b.services.answerReview(7, 4, 1000);
    a.clock.set(AT_9 + 2 * MIN);
    await sync(a, b);
    await saidRight(a, ex);
    await sync(a, b);
    const card = async (k: TodayKit) => [
      (await k.repo.nativeCard("nl", 7))!.card.schedule,
      await k.repo.nativeCardReviews("nl", [7]),
    ];
    expect(await reviewsOf(a)).toEqual([3, 4]);
    expect(await card(a)).toEqual(await card(b));
    await b.repo.rebuild();
    expect(await card(b)).toEqual(await card(a));
  });
});

describe("a card that went into another one", () => {
  /** "fiets" is misheard, or right at once, and becomes one card with "boom". */
  const joined = async (o: { missed: boolean; intoBoom?: boolean }) => {
    const kit = await kitOf([DUE], {
      events: [
        cards([
          { key: "boom", id: 40, due: DAY0 + 3 * DAY, stability: 40, lastReview: DAY0 - 2 * DAY },
        ]),
      ],
    });
    // The note with the most answers stays.
    if (o.intoBoom) for (let i = 0; i < 3; i++) await kit.services.answerReview(40, 3, 1000);
    const ex = await say(kit, DUE);
    await send(kit, ex, { right: !o.missed });
    wait(kit, 5000);
    await joinWords(kit.repo, "fiets", "boom");
    wait(kit, 5000);
    const id = await kit.repo.nativeCardNow("nl", 7);
    return { kit, ex, id };
  };
  const cardOf = async (kit: TodayKit, id: number) => (await kit.repo.nativeCard("nl", id))!.card;
  const rebuilt = async (kit: TodayKit, id: number) => {
    const live = await cardOf(kit, id);
    await kit.repo.rebuild();
    expect(await cardOf(kit, id)).toEqual(live);
    return live.schedule;
  };

  // The other word was answered before the miss, or after it on another device.
  it.each([-DAY, 2500, 3 * DAY])(
    "has the practice item of a right first answer (%s)",
    async (other) => {
      const make = async (missed: boolean) => {
        const { kit, ex } = await joined({ missed, intoBoom: true });
        expect((await kit.repo.nativeWordsNow("nl")).get("fiets")).toBe("boom");
        const { state } = (await kit.repo.practiceItems("nl")).find((i) => i.key === "vis")!;
        const at = AT_9 + other;
        await kit.repo.append({
          type: "ExerciseAnswered",
          lang: "nl",
          key: "boom",
          skill: ex.skill,
          kind: "say",
          grade: "good",
          correct: true,
          ms: 3000,
          at,
          state: {
            key: "boom",
            skill: ex.skill,
            due: at + 5 * DAY,
            stability: 5,
            difficulty: 5,
            elapsedDays: 0,
            scheduledDays: 5,
            reps: 1,
            lapses: 0,
            state,
            lastReview: at,
            learningSteps: 0,
          },
        });
        kit.practice.invalidate();
        if (missed) await saidRight(kit, ex);
        // The next answer goes on from it.
        wait(kit, 4 * DAY);
        await send(kit, { ...ex, id: "next", cardId: undefined } as unknown as Exercise, {
          right: true,
        });
        const live = await kit.repo.practiceItems("nl");
        await kit.repo.rebuild();
        expect(await kit.repo.practiceItems("nl")).toEqual(live);
        return [live, await kit.repo.practiceAnswers("nl")];
      };
      expect(await make(true)).toEqual(await make(false));
    },
  );

  it("has the memory and the date of a right first answer", async () => {
    const { kit, ex, id } = await joined({ missed: true });
    await saidRight(kit, ex);
    const right = await joined({ missed: false });
    expect(await rebuilt(kit, id)).toEqual(await rebuilt(right.kit, right.id));
  });

  it.each(["I know it", "Learn it again"])("keeps what %s made of it since", async (what) => {
    const { kit, ex, id } = await joined({ missed: true });
    const { schedule } = await cardOf(kit, id);
    const merged = (await kit.repo.nativeMerged("nl")).cards.get(id)!;
    const known = what === "I know it";
    const now = kit.clock.now();
    await kit.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: known ? "known" : "undo",
      ...(known ? { notSooner: true as const } : { again: true as const }),
      changes: [
        {
          cardId: id,
          schedule: known ? knownSchedule(schedule, now, () => 0.5) : null,
          suspended: false,
          merged,
        },
      ],
    });
    const before = (await cardOf(kit, id)).schedule;
    wait(kit, 5000);
    await saidRight(kit, ex);
    expect(await rebuilt(kit, id)).toEqual(before);
    expect(await reviewsOf(kit, id)).toEqual([3]);
  });

  it("keeps what I know it made of it when an answer came after that", async () => {
    const { kit, ex, id } = await joined({ missed: true });
    const { schedule } = await cardOf(kit, id);
    const merged = (await kit.repo.nativeMerged("nl")).cards.get(id)!;
    await kit.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [
        { cardId: id, schedule: knownSchedule(schedule, kit.clock.now(), () => 0.5), merged },
      ],
    });
    wait(kit, 5000);
    await kit.services.answerReview(id, 2, 1000);
    const before = (await cardOf(kit, id)).schedule;
    await saidRight(kit, ex);
    expect(await rebuilt(kit, id)).toEqual(before);
  });

  // With 0 the date of the marked card is before that of "fiets", with 0.5 after it.
  it.each([0, 0.5])("takes a mark from before it into account (%s)", async (random) => {
    const make = async (missed: boolean) => {
      const kit = await kitOf([DUE], {
        events: [cards([{ key: "boom", id: 40, due: DAY0 + 3 * DAY, stability: 4 }])],
      });
      const ex = await say(kit, DUE);
      await send(kit, ex, { right: !missed });
      wait(kit, 5000);
      const { schedule } = await cardOf(kit, 40);
      await kit.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "known",
        changes: [{ cardId: 40, schedule: knownSchedule(schedule, kit.clock.now(), () => random) }],
      });
      wait(kit, 5000);
      await joinWords(kit.repo, "fiets", "boom");
      wait(kit, 5000);
      if (missed) await saidRight(kit, ex);
      return rebuilt(kit, await kit.repo.nativeCardNow("nl", 7));
    };
    expect(await make(true)).toEqual(await make(false));
  });

  it("keeps the earlier date when it was moved since", async () => {
    const { kit, ex, id } = await joined({ missed: true });
    const { schedule } = await cardOf(kit, id);
    const at = nextStudyDayStart(kit.clock.now());
    await kit.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [
        {
          cardId: id,
          due: { to: "now", at, days: 0, dayEnd: at, lastReview: schedule!.lastReview },
        },
      ],
    });
    expect((await cardOf(kit, id)).schedule!.due).toBe(at);
    await saidRight(kit, ex);
    const right = await joined({ missed: false });
    expect(await rebuilt(kit, id)).toEqual({ ...(await rebuilt(right.kit, right.id)), due: at });
  });
});

describe("when saving goes wrong", () => {
  it("two presses at once write once, and one more after them writes nothing", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    const { length } = await log(kit);
    const results = await Promise.all([saidRight(kit, ex), saidRight(kit, ex)]);
    results.push(await saidRight(kit, ex));
    expect(results.map((r) => r.correct)).toEqual([true, true, true]);
    expect((await log(kit)).slice(length)).toHaveLength(2);
    expect(await reviewsOf(kit)).toEqual([3]);
  });

  it("a failed save changes nothing, and the next press saves it all", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    await miss(kit, ex);
    const { length } = await log(kit);
    vi.spyOn(kit.repo, "appendAll").mockRejectedValueOnce(new Error("disk full"));
    await expect(saidRight(kit, ex)).rejects.toThrow("disk full");
    expect((await log(kit)).length).toBe(length);
    await saidRight(kit, ex);
    expect(await reviewsOf(kit)).toEqual([3]);
    expect((await log(kit)).length).toBe(length + 2);
  });

  it("a miss whose review was not saved gives the card its Good", async () => {
    const kit = await kitOf();
    const ex = await say(kit, DUE);
    const append = kit.repo.append.bind(kit.repo);
    const spy = vi
      .spyOn(kit.repo, "append")
      .mockImplementation((e) =>
        e.type === "CardReviewed" ? Promise.reject(new Error("disk full")) : append(e),
      );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await miss(kit, ex);
    expect(await reviewsOf(kit)).toEqual([]);
    spy.mockRestore();
    warn.mockRestore();
    await saidRight(kit, ex);
    expect(await reviewsOf(kit)).toEqual([3]);
  });

  it("closed after the miss, the miss stays as it was saved", async () => {
    const kit = await kitOf();
    await miss(kit, await say(kit, DUE));
    await kit.repo.rebuild();
    expect(await reviewsOf(kit)).toEqual([2]);
    expect((await kit.repo.practiceAnswers("nl")).at(-1)).toMatchObject({ result: 0 });
  });
});
