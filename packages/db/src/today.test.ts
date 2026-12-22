/** Today's plan, the refs answers carry, the known marks and the last activity (spec S13b, 5.1, 5.2). */
import { type DayPlan, type ItemRef, type NativeCard, ref } from "@app/core";
import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { PROJECTION_VERSION, type VuurtorenRepository, createRepository } from "./repository.js";
import { MIGRATIONS, SCHEMA_VERSION } from "./schema.js";
import { type AppEvent, type SyncEvent, canApply, eventVersion } from "./types.js";

const HOUR = 3_600_000;
const DAYMS = 86_400_000;
const DAY = Date.UTC(2026, 11, 14, 3);
const NOW = DAY + 100 * DAYMS;

type Answered = Extract<AppEvent, { type: "ExerciseAnswered" }>;

/** A repository whose clock stands at NOW and goes on 1 ms per read. */
async function memRepo(deviceId = "d") {
  let t = NOW;
  const driver = await createNodeDriver();
  return createRepository(driver, { deviceId, now: () => t++ });
}

const planOf = (items: ItemRef[], day = DAY): DayPlan => ({
  day,
  dayEnd: day + DAYMS,
  stop: "A2",
  steps: items.length > 0 ? [{ kind: "words", items }] : [],
  spread: 0,
  newWordsPaused: false,
});
const planned = (day: number, plan: DayPlan): AppEvent => ({
  type: "TodayPlanned",
  lang: "nl",
  day,
  dayEnd: day + DAYMS,
  plan: { ...plan, day, dayEnd: day + DAYMS },
});
const answered = (
  e: Pick<Answered, "key" | "kind" | "correct" | "at"> & Partial<Answered>,
): Answered => ({
  type: "ExerciseAnswered",
  lang: "nl",
  skill: "recall",
  grade: e.correct ? "good" : "again",
  ms: 900,
  ...(e.fromTopic ? {} : { state: { key: e.key, skill: "recall" } as never }),
  ...e,
});

/** An event of device `dev`, `n` ms after the start of DAY. Ids and clocks follow `n`. */
const at = (n: number, event: AppEvent, dev = "Z"): SyncEvent => ({
  id: `01JZZZZZZZZZZZZZZZZZZZZ${String(n).padStart(3, "0")}`,
  deviceId: dev,
  hlc: `${String(DAY + n).padStart(15, "0")}-00000-${dev}`,
  createdAt: DAY + n,
  v: eventVersion(event),
  event,
});

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length < 2) return [[...list]];
  return list.flatMap((x, i) =>
    permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]),
  );
}

/**
 * What `read` gives when the events arrive one by one, for every order of arrival: once as they
 * came in and once after a rebuild.
 */
async function everyOrder<T>(
  events: readonly SyncEvent[],
  read: (repo: VuurtorenRepository) => Promise<T>,
): Promise<T[]> {
  const out: T[] = [];
  for (const order of permutations(events)) {
    const repo = await memRepo();
    for (const e of order)
      expect(await repo.importEvents([e])).toMatchObject({ added: 1, invalid: 0, failed: [] });
    out.push(await read(repo));
    await repo.rebuild();
    out.push(await read(repo));
    await repo.close();
  }
  return out;
}
const only = <T>(values: T[], value: T) => {
  for (const v of values) expect(v).toEqual(value);
};

const PLAN_A = planOf([ref.newWord("kat"), ref.item("fiets", "recall")]);
const PLAN_B = planOf([ref.newWord("kat"), ref.newWord("hond")]);

const card = (id: number, noteId: number, known = false): NativeCard => ({
  id,
  noteId,
  ord: 0,
  deck: "Words",
  position: id,
  ...(known
    ? {
        schedule: {
          state: 2,
          due: DAY + 30 * DAYMS,
          stability: 30,
          difficulty: 5,
          reps: 1,
          lapses: 0,
          step: 0,
          lastReview: DAY,
        } as never,
      }
    : {}),
});
const added = (
  words: { note: number; key: string; known?: boolean }[],
  over: Partial<Extract<AppEvent, { type: "NativeNotesAdded" }>> = {},
): AppEvent => ({
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notes: words.map((w) => ({
    id: w.note,
    notetypeId: "vuurtoren-word",
    fields: [w.key, ""],
    tags: [],
    key: w.key,
  })),
  cards: words.map((w) => card(w.note + 1, w.note, w.known)),
  ...over,
});
const reviewed = (cardId: number, when: number, first = true): AppEvent => ({
  type: "CardReviewed",
  lang: "nl",
  cardId,
  rating: 3,
  at: when,
  durationMs: 1000,
  schedule: card(cardId, 0, true).schedule!,
  ...(first ? {} : { previous: card(cardId, 0, true).schedule! }),
});

describe("the day's plan (TodayPlanned)", () => {
  const plan = (repo: VuurtorenRepository) => repo.todayPlan("nl", DAY);
  const kat = answered({ key: "kat", kind: "meaning-choice", correct: false, at: DAY + HOUR });

  it("with nothing answered, the newest plan wins, whatever the order", async () => {
    only(
      await everyOrder([at(1, planned(DAY, PLAN_A)), at(2, planned(DAY, PLAN_B))], plan),
      PLAN_B,
    );
  });
  const answers = (key: string) =>
    answered({ key, kind: "meaning-choice", correct: true, at: DAY + HOUR });
  const words = (...keys: string[]) => planOf(keys.map(ref.newWord));

  it("a late plan holding a word answered before the day's plan changes nothing", async () => {
    const events = [
      at(0, planned(DAY, words("kaas")), "X"),
      at(1, answers("boom")),
      at(2, planned(DAY, PLAN_B)),
      at(3, answers("hond")),
      at(4, planned(DAY, words("boom", "vis")), "Y"),
    ];
    only(await everyOrder(events, plan), PLAN_B);
  }, 60_000);
  it("an offline plan without the answer's word does not replace the answered one", async () => {
    const events = [
      at(1, planned(DAY, PLAN_A)),
      at(2, planned(DAY, words("vis")), "Y"),
      at(3, kat),
    ];
    only(await everyOrder(events, plan), PLAN_A);
  });
  it("of two plans on one device that hold the answer's word, the newer wins", async () => {
    const plans = [at(1, planned(DAY, PLAN_A)), at(2, planned(DAY, PLAN_B))];
    only(await everyOrder([...plans, at(3, kat)], plan), PLAN_B);
    // A plan made after the answer does not.
    only(await everyOrder([plans[0]!, at(3, planned(DAY, PLAN_B)), at(2, kat)], plan), PLAN_A);
  });
  it("an answer older than every plan leaves the newest plan", async () => {
    const plans = [at(2, planned(DAY, PLAN_A)), at(3, planned(DAY, PLAN_B), "Y")];
    only(await everyOrder([...plans, at(1, kat, "X")], plan), PLAN_B);
  });
  it("of two answers on two devices to two plans, the earlier one's plan wins", async () => {
    const vis = words("vis");
    const events = [
      at(1, planned(DAY, PLAN_A), "X"),
      at(2, planned(DAY, vis), "Y"),
      at(3, kat, "X"),
      at(4, answers("vis"), "Y"),
    ];
    only(await everyOrder(events, plan), PLAN_A);
    // The two devices themselves, each with its own events first.
    for (const own of ["X", "Y"]) {
      const repo = await memRepo();
      await repo.importEvents(events.filter((e) => e.deviceId === own));
      expect(await plan(repo)).toEqual(own === "X" ? PLAN_A : vis);
      await repo.importEvents(events.filter((e) => e.deviceId !== own));
      expect(await plan(repo)).toEqual(PLAN_A);
    }
  });
  it("after each arrival the plan is the one a fresh replay gives, card reviews too", async () => {
    const events = [
      at(0, added([{ note: 10, key: "kat" }])),
      at(1, planned(DAY, planOf([ref.card(11)]))),
      at(2, planned(DAY, words("vis")), "Y"),
      at(3, reviewed(11, DAY + HOUR), "X"),
      at(4, answers("vis"), "Y"),
    ];
    for (const order of permutations(events)) {
      const repo = await memRepo();
      for (const [i, e] of order.entries()) {
        await repo.importEvents([e]);
        const live = [await plan(repo), await repo.todayPlans("nl", DAY)];
        await repo.rebuild();
        expect([i, await plan(repo), await repo.todayPlans("nl", DAY)]).toEqual([i, ...live]);
      }
      expect(await plan(repo)).toEqual(planOf([ref.card(11)]));
      await repo.close();
    }
  }, 60_000);
  it("on one device, a review decides as soon as it is written, and its undo takes that back", async () => {
    const repo = await memRepo();
    const [mine, other] = [planOf([ref.card(11)]), words("vis")];
    await repo.append(added([{ note: 10, key: "kat" }]));
    await repo.append(planned(DAY, mine));
    await repo.append(planned(DAY, other));
    expect(await plan(repo)).toEqual(other);
    const review = await repo.append(reviewed(11, DAY + HOUR));
    expect(await plan(repo)).toEqual(mine);
    expect(await repo.lastPlansBefore("nl", DAY + 1, 1)).toEqual([mine]);
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 11, reviewId: review.id });
    expect(await plan(repo)).toEqual(other);
    await repo.rebuild();
    expect(await plan(repo)).toEqual(other);
  });
  it("an answer to no planned item leaves the newest plan", async () => {
    const plans = [at(1, planned(DAY, PLAN_A)), at(3, planned(DAY, PLAN_B), "Y")];
    const other = answered({ key: "boom", kind: "meaning-choice", correct: true, at: DAY + HOUR });
    only(await everyOrder([...plans, at(2, other, "X")], plan), PLAN_B);
    // A topic answer counts for the refs it carries, not for its word.
    const { key, kind, correct } = kat;
    const topic = answered({
      key,
      kind,
      correct,
      at: kat.at,
      topic: "prepositions",
      fromTopic: true,
    });
    only(await everyOrder([...plans, at(2, topic, "X")], plan), PLAN_B);
    // The right word on another day, or in another language.
    only(await everyOrder([...plans, at(2, { ...kat, at: DAY - 1 }, "X")], plan), PLAN_B);
    only(await everyOrder([...plans, at(2, { ...kat, lang: "de" }, "X")], plan), PLAN_B);
  });
  it("a practice item is answered by its own skill, a grammar exercise by the ref it carries", async () => {
    const plans = (r: ItemRef) => [
      at(1, planned(DAY, planOf([r]))),
      at(3, planned(DAY, planOf([r, ref.newWord("hond")])), "Y"),
    ];
    const winner = async (r: ItemRef, answer: AppEvent) => {
      const repo = await memRepo();
      await repo.importEvents([...plans(r), at(2, answer, "X")]);
      return (await repo.todayPlan("nl", DAY))?.steps[0]?.items.length;
    };
    const fiets = answered({ key: "fiets", kind: "word-choice", correct: true, at: DAY + HOUR });
    expect(await winner(ref.item("fiets", "recall"), fiets)).toBe(1);
    expect(await winner(ref.item("fiets", "form"), fiets)).toBe(2);
    const topic: AppEvent = {
      ...answered({
        key: "in",
        kind: "topic-cloze",
        correct: true,
        at: DAY + HOUR,
        fromTopic: true,
      }),
      topic: "prepositions",
      planRefs: [ref.grammar("prepositions", 0)],
    };
    expect(await winner(ref.grammar("prepositions", 0), topic)).toBe(1);
  });
  it("a card review answers its card and its new word, an imported review nothing", async () => {
    const setup = at(0, added([{ note: 10, key: "kat" }]));
    const withCard = planOf([ref.card(11)]);
    const both = planOf([ref.card(11), ref.newWord("hond")]);
    const word = planOf([ref.newWord("kat")]);
    const cases = async (one: DayPlan, two: DayPlan, answer: AppEvent) => {
      const repo = await memRepo();
      await repo.importEvents([
        setup,
        at(1, planned(DAY, one)),
        at(2, answer, "X"),
        at(3, planned(DAY, two), "Y"),
      ]);
      return repo.todayPlan("nl", DAY);
    };
    expect(await cases(withCard, both, reviewed(11, DAY + HOUR))).toEqual(withCard);
    expect(await cases(word, both, reviewed(11, DAY + HOUR))).toEqual(word);
    const imported = added([{ note: 20, key: "boom" }], {
      origin: "apkg",
      reviews: [{ cardId: 21, at: DAY + HOUR, rating: 3, kind: "review", durationMs: 1 }],
    });
    const boom = planOf([ref.card(21)]);
    expect(await cases(boom, both, imported)).toEqual(both);
  });
  it("each day and language has its own plan", async () => {
    const repo = await memRepo();
    await repo.append(planned(DAY, PLAN_A));
    await repo.append(planned(DAY + DAYMS, PLAN_B));
    expect(await repo.todayPlan("nl", DAY)).toEqual(PLAN_A);
    expect((await repo.todayPlan("nl", DAY + DAYMS))?.steps).toEqual(PLAN_B.steps);
    expect(await repo.todayPlan("de", DAY)).toBeNull();
    expect(await repo.todayPlan("nl", DAY - DAYMS)).toBeNull();
  });
  it("lists one plan per day, oldest first, from a day on", async () => {
    const repo = await memRepo();
    for (const d of [2, 0, 1]) await repo.append(planned(DAY + d * DAYMS, PLAN_A));
    await repo.append(planned(DAY + DAYMS, PLAN_B));
    const plans = await repo.todayPlans("nl", DAY + DAYMS);
    expect(plans.map((p) => p.day)).toEqual([DAY + DAYMS, DAY + 2 * DAYMS]);
    expect(plans[0]!.steps).toEqual(PLAN_B.steps);
  });
  it("the plans before a gap of any length", async () => {
    const repo = await memRepo();
    for (let i = 0; i < 20; i++)
      await repo.append(planned(DAY - (100 + i) * DAYMS, planOf([ref.card(i)])));
    // A second plan of one day is no second day.
    await repo.append(planned(DAY - 100 * DAYMS, planOf([ref.card(0), ref.card(50)])));
    await repo.append(planned(DAY, PLAN_A));
    expect((await repo.lastPlansBefore("nl", DAY, 14)).map((p) => p.day)).toEqual(
      Array.from({ length: 14 }, (_, i) => DAY - (113 - i) * DAYMS),
    );
  });
  it("the first plan's day is the plan's day, not the time of the event", async () => {
    const repo = await memRepo();
    expect(await repo.firstPlanDay("nl")).toBeNull();
    await repo.append(planned(DAY + 2 * DAYMS, PLAN_A));
    await repo.append(planned(DAY, PLAN_B));
    expect(await repo.firstPlanDay("nl")).toBe(DAY);
    expect(await repo.firstPlanDay("de")).toBeNull();
  });
  it("refs of a newer app are left out of a plan", async () => {
    const repo = await memRepo();
    await repo.append(planned(DAY, planOf([ref.newWord("kat"), "q:later", "c:x"])));
    expect((await repo.todayPlan("nl", DAY))?.steps).toEqual([
      { kind: "words", items: [ref.newWord("kat")] },
    ]);
  });
  it("a plan without readable steps is left aside", async () => {
    const repo = await memRepo();
    await repo.append(planned(DAY, PLAN_A));
    for (const steps of [undefined, [{ kind: "words" }]])
      await repo.append(planned(DAY, { ...PLAN_B, steps: steps as never }));
    expect(await repo.todayPlan("nl", DAY)).toEqual(PLAN_A);
  });
  it("an older app keeps TodayPlanned without applying it", () => {
    expect(eventVersion(planned(DAY, PLAN_A))).toBe(1);
    expect(canApply("TodayPlanned", 1)).toBe(true);
    expect(canApply("TodayPlanned", 2)).toBe(false);
  });
});

describe("plan refs on answers", () => {
  const G0 = ref.grammar("prepositions", 0);
  const topic = answered({
    key: "in",
    kind: "topic-cloze",
    topic: "prepositions",
    fromTopic: true,
    correct: true,
    at: DAY + HOUR,
    planRefs: [G0],
  });

  it("round-trip and are found in the window", async () => {
    const repo = await memRepo();
    await repo.append(topic);
    expect(await repo.planRefsAnswered("nl", DAY, DAY + DAYMS)).toEqual(new Set([G0]));
    expect(await repo.planRefsAnswered("nl", DAY + HOUR, DAY + DAYMS)).toEqual(new Set([G0]));
    expect(await repo.planRefsAnswered("nl", DAY, DAY + HOUR)).toEqual(new Set());
    expect(await repo.planRefsAnswered("de", DAY, DAY + DAYMS)).toEqual(new Set());
  });
  it("are the same whatever the order", async () => {
    const more = { ...topic, planRefs: [ref.grammar("prepositions", 1), G0] };
    only(
      await everyOrder([at(1, topic), at(2, more, "Y"), at(3, planned(DAY, PLAN_A), "X")], (r) =>
        r.planRefsAnswered("nl", DAY, DAY + DAYMS),
      ),
      new Set([G0, ref.grammar("prepositions", 1)]),
    );
  });
  it("a ref of a newer app is left out", async () => {
    const repo = await memRepo();
    await repo.append({ ...topic, planRefs: ["q:later", "g:prepositions:x", G0] });
    expect(await repo.planRefsAnswered("nl", DAY, DAY + DAYMS)).toEqual(new Set([G0]));
  });
  it("a topic answer with plan refs stays v2, a word answer v1", () => {
    expect(eventVersion(topic)).toBe(2);
    const word = answered({ key: "kat", kind: "scramble", correct: true, at: 1 });
    expect(eventVersion({ ...word, planRefs: [ref.newWord("kat")] })).toBe(1);
  });
  it("change nothing an older app reads from an answer (M4)", async () => {
    const base = { key: "kat", kind: "meaning-choice", correct: true, at: 5 } as const;
    const [a, b] = [await memRepo(), await memRepo()];
    await a.append(answered(base));
    await b.append(answered({ ...base, planRefs: [ref.item("kat", "recognition")] }));
    expect(await b.practiceAnswers("nl")).toEqual(await a.practiceAnswers("nl"));
    expect(await b.practiceItems("nl")).toEqual(await a.practiceItems("nl"));
  });
});

describe("the answers of a grammar topic", () => {
  it("an old separable answer counts for separable-verbs", async () => {
    const repo = await memRepo();
    await repo.append(answered({ key: "opbellen", kind: "separable", correct: true, at: 5 }));
    expect(await repo.topicAnswers("nl")).toEqual([
      { topic: "separable-verbs", correct: true, at: 5 },
    ]);
  });
  it("an answer whose kind has no topic is no topic answer", async () => {
    const repo = await memRepo();
    await repo.append(answered({ key: "kat", kind: "meaning-choice", correct: true, at: 5 }));
    await repo.append(answered({ key: "zijn", kind: "verb-form", correct: true, at: 6 }));
    expect(await repo.topicAnswers("nl")).toEqual([]);
  });
  it("the topic on the event wins over the kind, and each answer is there once", async () => {
    const repo = await memRepo();
    const e = { key: "zijn", correct: true } as const;
    await repo.append(answered({ ...e, kind: "scramble", topic: "word-order", at: 5 }));
    await repo.append(answered({ ...e, kind: "topic-cloze", topic: "er", fromTopic: true, at: 6 }));
    await repo.append(answered({ ...e, kind: "gender", correct: false, at: 7 }));
    expect(await repo.topicAnswers("nl")).toEqual([
      { topic: "word-order", correct: true, at: 5 },
      { topic: "er", correct: true, at: 6 },
      { topic: "de-het", correct: false, at: 7 },
    ]);
  });
  it("a right answer with a hint is right", async () => {
    const repo = await memRepo();
    await repo.append(answered({ key: "x", kind: "gender", correct: true, grade: "hard", at: 5 }));
    expect(await repo.topicAnswers("nl")).toEqual([{ topic: "de-het", correct: true, at: 5 }]);
  });
  it("go by time, then by event id, whatever the order", async () => {
    const e = { key: "zijn", kind: "topic-cloze", at: DAY, fromTopic: true } as const;
    const rows = [
      at(1, answered({ ...e, topic: "a", correct: false, at: DAY + 1 })),
      at(2, answered({ ...e, topic: "b", correct: true }), "Y"),
      at(3, answered({ ...e, topic: "a", correct: true }), "X"),
    ];
    only(
      (await everyOrder(rows, (r) => r.topicAnswers("nl"))).map((l) => l.map((a) => a.topic)),
      ["b", "a", "a"],
    );
  });
});

describe("words marked known", () => {
  const set = (state: "known" | "learning" | "ignored", key = "gesprek"): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state,
  });
  const change = (reason: "known" | "undo" | "first", cardIds: number[]): AppEvent => ({
    type: "NativeCardsChanged",
    lang: "nl",
    reason,
    changes: cardIds.map((cardId) => ({ cardId, schedule: card(cardId, 0, true).schedule! })),
  });
  const keys = async (...events: AppEvent[]) => {
    const repo = await memRepo();
    for (const e of events) await repo.append(e);
    return (await repo.knownMarks("nl")).map((m) => m.key);
  };
  const words = added([
    { note: 10, key: "kat" },
    { note: 20, key: "hond" },
  ]);

  it("follow I know it and its undo", async () => {
    expect(await keys(set("known"))).toEqual(["gesprek"]);
    expect(await keys(set("known"), set("learning"))).toEqual([]);
    expect(await keys(set("known"), set("ignored"))).toEqual([]);
    expect(
      await keys(set("known"), { type: "WordStateCleared", lang: "nl", key: "gesprek" }),
    ).toEqual([]);
  });
  it("I know it in Anki", async () => {
    const e: AppEvent = {
      type: "MarkedKnownInAnki",
      lang: "nl",
      key: "kat",
      noteIds: [1],
      cardIds: [2],
    };
    expect(await keys(e)).toEqual(["kat"]);
    expect(await keys(e, set("learning", "kat"))).toEqual([]);
  });
  it("I know it on a word with a card, and its undo", async () => {
    expect(await keys(words, change("known", [11]))).toEqual(["kat"]);
    expect(await keys(words, change("first", [11]))).toEqual([]);
    expect(await keys(words, change("known", [11, 21]), change("undo", [11]))).toEqual(["hond"]);
  });
  it("a word added as known, and its undo", async () => {
    const known = added([{ note: 30, key: "boom", known: true }]);
    expect(await keys(words, known)).toEqual(["boom"]);
    expect(
      await keys(words, known, { type: "NativeNotesRemoved", lang: "nl", noteIds: [30] }),
    ).toEqual([]);
  });
  it("cards of an Anki deck, or a word already held, are no marks", async () => {
    const reviewedInAnki = added([{ note: 30, key: "boom", known: true }], { origin: "apkg" });
    expect(await keys(reviewedInAnki)).toEqual([]);
    const known = added([{ note: 30, key: "boom", known: true }]);
    expect(await keys(known, set("learning", "boom"), known)).toEqual([]);
  });
  it("merging a word held twice keeps its mark", async () => {
    const twice = added([
      { note: 10, key: "kat" },
      { note: 40, key: "kat" },
    ]);
    const merge: AppEvent = { type: "NativeNotesRemoved", lang: "nl", noteIds: [40] };
    expect(await keys(twice, change("known", [11, 41]), merge)).toEqual(["kat"]);
  });
  it("have the time of the newest mark, oldest first, whatever the order", async () => {
    const events = [
      at(1, set("known", "kat")),
      at(2, set("known", "hond"), "Y"),
      at(3, set("known", "kat"), "X"),
      at(4, set("known", "boom"), "W"),
      at(5, set("learning", "boom"), "V"),
    ];
    only(await everyOrder(events, (r) => r.knownMarks("nl")), [
      { key: "hond", at: DAY + 2 },
      { key: "kat", at: DAY + 3 },
    ]);
  }, 60_000);
  it("on native cards are the same whatever the order", async () => {
    const events = [
      at(1, words),
      at(2, change("known", [11, 21]), "Y"),
      at(3, change("undo", [11]), "X"),
      at(4, added([{ note: 30, key: "boom", known: true }]), "W"),
    ];
    only(await everyOrder(events, (r) => r.knownMarks("nl")), [
      { key: "hond", at: DAY + 2 },
      { key: "boom", at: DAY + 4 },
    ]);
  });
});

describe("the last activity", () => {
  const T = DAY + HOUR;
  const text: AppEvent = {
    type: "TextImported",
    textId: "t1",
    title: "Trein",
    lang: "nl",
    source: { kind: "paste" },
    content: "De trein is laat.",
  };
  const course = {
    type: "CourseImported",
    course: { id: "c1", title: "Cursus", lang: "nl" },
  } as unknown as AppEvent;
  const talk: AppEvent = {
    type: "ConversationStarted",
    conversationId: "g1",
    lang: "nl",
    topic: "eten",
    targetWords: [],
  };
  const page: AppEvent = {
    type: "ReadingProgress",
    textId: "t1",
    segment: 0,
    clozeAccuracy: null,
    lookupsPer100: 0,
    rangesRecorded: true,
  };
  const message = (role: "user" | "assistant"): AppEvent => ({
    type: "MessageAdded",
    conversationId: "g1",
    messageId: `m-${role}`,
    role,
    text: "Hallo",
  });
  const book: AppEvent = {
    type: "BookExerciseAnswered",
    courseId: "c1",
    unitN: 1,
    number: 1,
    item: 0,
    answer: "a",
    correct: true,
    at: T,
  };
  const exam: AppEvent = {
    type: "ExamAttempt",
    lang: "nl",
    exam: "nl-a2",
    part: "lezen",
    mode: "practice",
    setId: "set:1",
    correct: 1,
    total: 2,
    passMark: 1,
    durationMs: 1,
    at: T,
  };
  const range: AppEvent = { type: "TextRangeSeen", textId: "t1", start: 0, end: 5, at: T };
  const last = async (...events: SyncEvent[]) => {
    const repo = await memRepo();
    expect((await repo.importEvents(events)).failed).toEqual([]);
    const live = await repo.lastActiveAt("nl");
    expect(await repo.lastActiveAt("de")).toBeNull();
    await repo.rebuild();
    expect(await repo.lastActiveAt("nl")).toBe(live);
    return live;
  };

  it("is null before any", async () => expect(await last()).toBeNull());
  it("a graded answer, right or wrong", async () => {
    const e = answered({ key: "kat", kind: "meaning-choice", correct: false, at: T });
    expect(await last(at(1, e))).toBe(T);
  });
  it("a grammar topic answer", async () => {
    const e = { key: "in", kind: "topic-cloze", topic: "er", fromTopic: true } as const;
    expect(await last(at(1, answered({ ...e, correct: true, at: T })))).toBe(T);
  });
  it("a blank filled in while reading", async () => {
    const e = {
      type: "ClozeAnswered",
      lang: "nl",
      key: "kat",
      correct: true,
      hinted: false,
    } as const;
    expect(await last(at(1, { ...e, at: T }))).toBe(T);
  });
  it("a card review", async () => {
    expect(await last(at(1, added([{ note: 10, key: "kat" }])), at(2, reviewed(11, T)))).toBe(T);
  });
  it("a seen range", async () => {
    expect(await last(at(1, text), at(2, range))).toBe(T);
  });
  it("a page read", async () => {
    expect(await last(at(1, text), at(7, page))).toBe(DAY + 7);
  });
  it("an exam attempt", async () => expect(await last(at(1, exam))).toBe(T));
  it("a course exercise, with its language or without", async () => {
    expect(await last(at(1, course), at(2, book))).toBe(T);
    expect(await last(at(2, { ...book, lang: "nl", keys: ["kat"] }))).toBe(T);
  });
  it("the learner's own Talk message, not the partner's", async () => {
    expect(await last(at(1, talk), at(5, message("user")))).toBe(DAY + 5);
    expect(await last(at(1, talk), at(5, message("assistant")))).toBeNull();
  });
  it("opening, looking around, marks, plans and imported reviews are no activity", async () => {
    const imported = added([{ note: 20, key: "boom" }], {
      origin: "apkg",
      reviews: [{ cardId: 21, at: T, rating: 3, kind: "review", durationMs: 1 }],
    });
    expect(
      await last(
        at(1, text),
        at(2, imported),
        at(3, planned(DAY, PLAN_A)),
        at(4, { type: "SettingChanged", key: "theme", value: "dark" }),
        at(5, { type: "ReadingPlace", textId: "t1", segment: 0, char: 0 }),
        at(6, { ...page, unseen: true } as AppEvent),
        at(7, { type: "WordStateSet", lang: "nl", key: "kat", state: "known" }),
      ),
    ).toBeNull();
  });
  it("reading still counts after the text is deleted or marked as not read", async () => {
    const read = [at(1, text), at(2, range)];
    expect(await last(...read, at(3, { type: "TextDeleted", textId: "t1" }))).toBe(T);
    expect(await last(...read, at(3, { type: "ReadingReset", textId: "t1" }))).toBe(T);
  });
  it("is the latest of all kinds, whatever the order", async () => {
    const events = [
      at(1, text),
      at(2, range),
      at(3, answered({ key: "kat", kind: "scramble", correct: true, at: T + 9 }), "Y"),
      at(4, { ...exam, at: T + 5 } as AppEvent, "X"),
      at(5, { type: "TextDeleted", textId: "t1" }, "W"),
    ];
    only(await everyOrder(events, (r) => r.lastActiveAt("nl")), T + 9);
  }, 60_000);
});

describe("cards reviewed in a window", () => {
  it("each card once, from Review and from a lesson, the end left out", async () => {
    const repo = await memRepo();
    await repo.append(
      added([
        { note: 10, key: "kat" },
        { note: 20, key: "hond" },
        { note: 30, key: "boom" },
      ]),
    );
    await repo.append(reviewed(21, DAY));
    await repo.append({ ...reviewed(11, DAY + HOUR), via: "practice" } as AppEvent);
    await repo.append(reviewed(11, DAY + 2 * HOUR, false));
    await repo.append(reviewed(31, DAY + DAYMS));
    expect(await repo.reviewedCardIds("nl", DAY, DAY + DAYMS)).toEqual([11, 21]);
    expect(await repo.reviewedCardIds("de", DAY, DAY + DAYMS)).toEqual([]);
  });
});

describe("the upgrade from 0.4.8", () => {
  it("rebuilds once and keeps rungs, old grammar answers and marks", async () => {
    const driver = await createNodeDriver();
    // 0.4.8: 23 migrations, projection 18.
    for (const step of MIGRATIONS.slice(0, 23)) for (const sql of step) await driver.exec(sql);
    await driver.exec("PRAGMA user_version = 23");
    const words = [
      answered({ key: "kat", kind: "meaning-choice", correct: true, at: DAY - 9 * DAYMS }),
      answered({ key: "kat", kind: "cloze-typed", correct: true, at: DAY - 8 * DAYMS }),
      answered({ key: "opbellen", kind: "separable", correct: true, at: DAY - 7 * DAYMS }),
    ];
    const log = [
      ...words.map((e, i) => at(i + 1, e)),
      at(4, { type: "WordStateSet", lang: "nl", key: "gesprek", state: "known" }),
      // From a synced 0.5.0 device, kept unapplied by 0.4.8.
      at(5, planned(DAY, PLAN_A), "Y"),
    ];
    for (const e of log)
      await driver.exec(
        "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)",
        [e.id, e.deviceId, e.hlc, e.event.type, JSON.stringify(e.event), e.createdAt, e.v],
      );
    // What 0.4.8 had projected from its own events.
    for (const [i, e] of words.entries())
      await driver.exec(
        "INSERT INTO practice_answers (id, lang, key, kind, result, at) VALUES (?,?,?,?,1,?)",
        [log[i]!.id, "nl", e.key, e.kind, e.at],
      );
    await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', '18')");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')");

    const rebuilds: number[] = [];
    const open = () =>
      createRepository(driver, {
        deviceId: "d",
        now: () => NOW,
        probe: { replayed: (ms) => rebuilds.push(ms) },
      });
    const repo = await open();
    expect(PROJECTION_VERSION).toBe(19);
    expect(await driver.exec("PRAGMA user_version")).toEqual([{ user_version: SCHEMA_VERSION }]);
    expect(await driver.exec("SELECT value FROM meta WHERE key = 'projection_version'")).toEqual([
      { value: "19" },
    ]);
    expect((await repo.practiceAnswers("nl")).map((a) => [a.key, a.kind, a.result])).toEqual([
      ["kat", "meaning-choice", 1],
      ["kat", "cloze-typed", 1],
      ["opbellen", "separable", 1],
    ]);
    expect((await repo.practiceItems("nl")).map((i) => i.key)).toEqual(["kat", "opbellen"]);
    expect(await repo.topicAnswers("nl")).toEqual([
      { topic: "separable-verbs", correct: true, at: DAY - 7 * DAYMS },
    ]);
    expect(await repo.knownMarks("nl")).toEqual([{ key: "gesprek", at: DAY + 4 }]);
    expect((await repo.word("nl", "gesprek"))?.state).toBe("known");
    expect(await repo.lastActiveAt("nl")).toBe(DAY - 7 * DAYMS);
    expect(await repo.todayPlan("nl", DAY)).toEqual(PLAN_A);
    expect(await repo.eventCount()).toBe(log.length);

    const done = rebuilds.length;
    await open();
    expect(rebuilds).toHaveLength(done);
  });
});
