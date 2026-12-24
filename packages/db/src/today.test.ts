/** Today's plan, the refs answers carry, the known marks and the last activity (spec S13b, 5.1, 5.2). */
import {
  type DayPlan,
  type ItemRef,
  type NativeCard,
  DEFAULT_DECK_OPTIONS,
  defaultProfile,
  nextStudyDayStart,
  openRung,
  ref,
  studyDayStart,
} from "@app/core";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { driverFromSync } from "./driver-core.js";
import { createNodeDriver, createNodeSyncDb } from "./node.js";
import { PROJECTION_VERSION, type VuurtorenRepository, createRepository } from "./repository.js";
import { MIGRATIONS, PROJECTION_TABLES, SCHEMA_VERSION } from "./schema.js";
import { ensureStartDay } from "./today.js";
import { type AppEvent, type SqlDriver, type SyncEvent, canApply, eventVersion } from "./types.js";

type Row = Record<string, unknown>;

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
  minutes: 20,
  pace: 30,
  steps: items.length > 0 ? [{ kind: "words", items }] : [],
  spread: 0,
  grammarSaved: 0,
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

const startDay = (lang: string, value: number): AppEvent => ({
  type: "SettingChanged",
  key: `start:${lang}`,
  value,
});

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
  it("a second go in a topic session, which names no topic, is no topic answer", async () => {
    const repo = await memRepo();
    const e = { key: "zijn", correct: true, fromTopic: true } as const;
    await repo.append(answered({ ...e, kind: "scramble", at: 5 }));
    await repo.append(answered({ ...e, kind: "separable", at: 6 }));
    expect(await repo.topicAnswers("nl")).toEqual([]);
    expect(await repo.practiceAnswers("nl")).toHaveLength(2);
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
  it("wordsMoved lists the words whose mark or card was moved in a window, not those answered", async () => {
    const moved = (cardId: number): AppEvent => ({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [
        {
          cardId,
          due: { to: "now", at: DAY + 3, days: 0, dayEnd: DAY + 4, lastReview: DAY },
        },
      ],
    });
    const place: AppEvent = {
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "first",
      changes: [{ cardId: 41, position: 1 }],
    };
    const events = [
      at(1, words),
      at(0, added([30, 40, 50].map((note) => ({ note, key: `w${note}`, known: true })))),
      at(2, set("known", "vroeg")),
      at(3, change("undo", [11])),
      at(4, moved(31)),
      at(5, set("known", "boom")),
      at(6, set("learning", "boom")),
      at(7, place),
      at(8, reviewed(51, DAY + 8, false)),
      at(9, set("known", "laat")),
    ];
    const read = async (r: VuurtorenRepository) => [
      ...(await r.wordsMoved("nl", DAY + 3, DAY + 9)),
    ];
    const repo = await memRepo();
    await repo.importEvents(events);
    expect((await read(repo)).sort()).toEqual(["boom", "kat", "w30"]);
  });
  it("wordsMoved has marks taken back and marks from Anki, of one language, in the window", async () => {
    const events = [
      at(1, words),
      at(3, { type: "WordStateCleared", lang: "nl", key: "weg" }),
      at(4, { type: "MarkedKnownInAnki", lang: "nl", key: "anki" } as AppEvent),
      at(5, { type: "WordStateSet", lang: "de", key: "hund", state: "known" }),
      // At the end of the window: the next day's.
      at(9, {
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "reading",
        changes: [
          {
            cardId: 11,
            due: { to: "now", at: DAY + 9, days: 0, dayEnd: DAY + 10, lastReview: DAY },
          },
        ],
      }),
    ];
    const repo = await memRepo();
    await repo.importEvents(events);
    expect([...(await repo.wordsMoved("nl", DAY + 3, DAY + 9))].sort()).toEqual(["anki", "weg"]);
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
  it("the answers given to cards here, with their rating, time and where", async () => {
    const repo = await memRepo();
    await repo.append(added([{ note: 10, key: "kat" }]));
    await repo.append({ ...reviewed(11, DAY + HOUR), via: "practice" } as AppEvent);
    await repo.append(reviewed(11, DAY + 2 * HOUR, false));
    await repo.append(reviewed(11, DAY + DAYMS));
    expect(await repo.cardAnswers("nl", DAY, DAY + DAYMS)).toEqual([
      {
        cardId: 11,
        at: DAY + HOUR,
        rating: expect.any(Number),
        ms: expect.any(Number),
        via: "practice",
      },
      { cardId: 11, at: DAY + 2 * HOUR, rating: expect.any(Number), ms: expect.any(Number) },
    ]);
  });
  it("a review imported from Anki does not do a card that is due again, one given here does", async () => {
    const learning = { ...card(21, 20, true).schedule!, state: 1 as const, due: DAY + 2 * HOUR };
    const give = async (...reviews: AppEvent[]) => {
      const repo = await memRepo();
      await repo.append(
        added([{ note: 20, key: "boom" }], {
          origin: "anki",
          cards: [{ ...card(21, 20), schedule: learning }],
          reviews: [{ cardId: 21, at: DAY + HOUR, rating: 1, kind: "learn", durationMs: 1 }],
        }),
      );
      for (const r of reviews) await repo.append(r);
      return repo.reviewedCardIds("nl", DAY, DAY + DAYMS);
    };
    const here = reviewed(21, DAY + 3 * HOUR, false);
    expect(await give()).toEqual([]);
    expect(await give(here)).toEqual([21]);
    expect(await give({ ...here, via: "practice" } as AppEvent)).toEqual([21]);
  });
});

describe("a study day at a clock change in Amsterdam", () => {
  const zone = process.env["TZ"];
  beforeAll(() => {
    process.env["TZ"] = "Europe/Amsterdam";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = zone;
  });

  it.each([
    { hours: 23, from: Date.UTC(2026, 2, 28, 3), to: Date.UTC(2026, 2, 29, 2) },
    { hours: 25, from: Date.UTC(2026, 9, 24, 2), to: Date.UTC(2026, 9, 25, 3) },
  ])("of $hours hours: an answer around 4:00 finds the plan of its day", async (c) => {
    expect(c.to - c.from).toBe(c.hours * HOUR);
    expect(studyDayStart(c.from + 5 * HOUR)).toBe(c.from);
    expect(nextStudyDayStart(c.from)).toBe(c.to);
    const before = studyDayStart(c.from - 1);
    const days = [before, c.from, c.to];
    const [mine, other] = [ref.newWord("kat"), ref.newWord("vis")];
    const plans = days.flatMap((day) =>
      [mine, other].map((item): AppEvent => {
        const dayEnd = nextStudyDayStart(day);
        return {
          type: "TodayPlanned",
          lang: "nl",
          day,
          dayEnd,
          plan: { ...planOf([item], day), dayEnd },
        };
      }),
    );
    for (const [when, day] of [
      [c.from - 1, before],
      [c.from, c.from],
      [c.to - 1, c.from],
      [c.to, c.to],
    ] as const) {
      expect(studyDayStart(when)).toBe(day);
      const repo = await memRepo();
      await repo.appendAll(plans);
      const refs = [ref.grammar("er", 0)];
      await repo.append(
        answered({ key: "kat", kind: "scramble", correct: true, at: when, planRefs: refs }),
      );
      const held = await repo.todayPlans("nl", before);
      expect(held.find((p) => p.day <= when && when < p.dayEnd)?.day).toBe(day);
      // The answer decides on its own day only; the other days keep their newest plan.
      expect(held.map((p) => [p.day, p.steps[0]!.items[0]])).toEqual(
        days.map((d) => [d, d === day ? mine : other]),
      );
      for (const d of days)
        expect((await repo.planRefsAnswered("nl", d, nextStudyDayStart(d))).size).toBe(
          d === day ? 1 : 0,
        );
      await repo.close();
    }
  });
});

describe("the upgrade from 0.4.8", () => {
  const dir = mkdtempSync(join(tmpdir(), "vuurtoren-upgrade-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const T = DAY - 9 * DAYMS;
  const text = "De trein is laat.";
  const own: AppEvent[] = [
    answered({ key: "kat", kind: "meaning-choice", correct: true, at: T }),
    answered({ key: "kat", kind: "cloze-typed", correct: true, at: T + DAYMS }),
    answered({ key: "opbellen", kind: "separable", correct: true, at: T + 2 * DAYMS }),
    { type: "WordStateSet", lang: "nl", key: "gesprek", state: "known" },
    added([{ note: 10, key: "hond" }]),
    added([{ note: 20, key: "boom", known: true }], {
      origin: "apkg",
      reviews: [{ cardId: 21, at: T, rating: 3, kind: "review", durationMs: 1 }],
    }),
    reviewed(11, T + 3 * DAYMS),
    {
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [{ cardId: 21, schedule: card(21, 20, true).schedule! }],
    },
    {
      type: "TextImported",
      textId: "t1",
      title: "Trein",
      lang: "nl",
      source: { kind: "paste" },
      content: text,
    },
    { type: "WordLookedUp", lang: "nl", key: "trein", textId: "t1" },
    { type: "TextRangeSeen", textId: "t1", start: 0, end: text.length, at: T + 4 * DAYMS },
    {
      type: "ReadingProgress",
      textId: "t1",
      segment: 0,
      clozeAccuracy: null,
      lookupsPer100: 0,
      rangesRecorded: true,
    },
    {
      type: "ConversationStarted",
      conversationId: "g1",
      lang: "nl",
      topic: "eten",
      targetWords: [],
    },
    { type: "MessageAdded", conversationId: "g1", messageId: "m1", role: "user", text: "Hallo" },
    {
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
      at: T + 5 * DAYMS,
    },
    {
      type: "CourseImported",
      course: { id: "c1", title: "Cursus", lang: "nl" },
    } as unknown as AppEvent,
    {
      type: "BookExerciseAnswered",
      courseId: "c1",
      unitN: 1,
      number: 1,
      item: 0,
      answer: "a",
      correct: true,
      at: T + 6 * DAYMS,
    },
  ];
  const ownLog = own.map((e, i) => at(i + 1, e));
  /** From a synced 0.5.0 device, kept unapplied by 0.4.8. */
  const synced = at(90, planned(DAY, PLAN_A), "Y");
  const morning = nextStudyDayStart(T + 7 * DAYMS);
  /** An answer from that device, with the day it holds the card to. */
  const syncedAnswer = at(
    91,
    { ...reviewed(11, T + 7 * DAYMS, false), notBefore: morning } as AppEvent,
    "Y",
  );

  /** Every row of every table, in a fixed order. */
  const dump = async (driver: SqlDriver) => {
    const out: Record<string, string[]> = {};
    for (const { name } of await driver.exec("SELECT name FROM sqlite_master WHERE type = 'table'"))
      out[String(name)] = (await driver.exec(`SELECT * FROM "${String(name)}"`))
        .map((r) => JSON.stringify(r))
        .sort();
    return out;
  };

  /** A 0.4.8 file: 23 migrations, projection 18, the log, and rows in its projection tables. */
  async function released(name: string, log: readonly SyncEvent[]): Promise<string> {
    const path = join(dir, name);
    const driver = await createNodeDriver(path);
    for (const step of MIGRATIONS.slice(0, 23)) for (const sql of step) await driver.exec(sql);
    await driver.exec("PRAGMA user_version = 23");
    const source = await createNodeDriver();
    const repo = await createRepository(source, { deviceId: "d", now: () => NOW });
    expect(await repo.importEvents([...log])).toMatchObject({ added: log.length, failed: [] });
    // The rows this version makes, in the columns 0.4.8 has. It gave no topic to these answers.
    for (const table of ["events", ...PROJECTION_TABLES]) {
      const cols = (await driver.exec(`PRAGMA table_info("${table}")`)).map(
        (r) => `"${String(r["name"])}"`,
      );
      if (cols.length === 0) continue;
      for (const row of await source.exec(`SELECT ${cols.join()} FROM "${table}"`))
        await driver.exec(
          `INSERT INTO "${table}" (${cols.join()}) VALUES (${cols.map(() => "?").join()})`,
          Object.values(row),
        );
    }
    await driver.exec("UPDATE practice_answers SET topic = NULL");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('device_id', '\"d\"')");
    await driver.exec("INSERT INTO meta (key, value) VALUES ('projection_version', '18')");
    if (log.includes(synced))
      await driver.exec("INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')");
    await repo.close();
    await driver.close();
    return path;
  }

  /** Counts the rebuilds of a start. */
  const start = async (driver: SqlDriver) => {
    let rebuilds = 0;
    const repo = await createRepository(driver, {
      now: () => NOW,
      probe: { replayed: () => void rebuilds++ },
    });
    return { repo, rebuilds };
  };

  it.each([
    { what: "Its own log", log: ownLog },
    // For the event it kept unapplied and for the projection version.
    { what: "A synced TodayPlanned", log: [...ownLog, synced] },
  ])("keeps rungs, old grammar answers and marks. $what: one rebuild, then none", async (c) => {
    const driver = await createNodeDriver(await released(`count-${c.log.length}.db`, c.log));
    // And for a sync that stopped before its replay.
    await driver.exec("INSERT INTO meta (key, value) VALUES ('replay_pending', 'true')");
    const { repo, rebuilds } = await start(driver);
    expect(rebuilds).toBe(1);
    const left = "SELECT key FROM meta WHERE key IN ('replay_pending', 'unapplied_events')";
    expect(await driver.exec(left)).toEqual([]);
    expect(PROJECTION_VERSION).toBe(25);
    expect(await driver.exec("PRAGMA user_version")).toEqual([{ user_version: SCHEMA_VERSION }]);
    expect(await driver.exec("SELECT value FROM meta WHERE key = 'projection_version'")).toEqual([
      { value: "25" },
    ]);
    expect((await repo.practiceAnswers("nl")).map((a) => [a.key, a.kind, a.result])).toEqual([
      ["kat", "meaning-choice", 1],
      ["kat", "cloze-typed", 1],
      ["opbellen", "separable", 1],
    ]);
    expect((await repo.practiceItems("nl")).map((i) => i.key)).toEqual(["kat", "opbellen"]);
    expect(await repo.topicAnswers("nl")).toEqual([
      { topic: "separable-verbs", correct: true, at: T + 2 * DAYMS },
    ]);
    expect(await repo.knownMarks("nl")).toEqual([
      { key: "gesprek", at: DAY + 4 },
      { key: "boom", at: DAY + 8 },
    ]);
    expect((await repo.word("nl", "gesprek"))?.state).toBe("known");
    // The Talk message, the newest of all.
    expect(await repo.lastActiveAt("nl")).toBe(DAY + 14);
    expect(await repo.todayPlan("nl", DAY)).toEqual(c.log.includes(synced) ? PLAN_A : null);
    expect(await repo.eventCount()).toBe(c.log.length);
    expect((await start(driver)).rebuilds).toBe(0);
    await repo.close();
  });

  it("a start day synced before the upgrade is read after the one rebuild", async () => {
    const log = [...ownLog, at(92, startDay("nl", DAY), "Y")];
    const driver = await createNodeDriver(await released("start.db", log));
    const { repo, rebuilds } = await start(driver);
    expect(rebuilds).toBe(1);
    expect(await repo.startDay("nl")).toBe(DAY);
    await repo.close();
  });

  it.each([
    { what: "its own log", log: ownLog, plans: 0 },
    { what: "a synced TodayPlanned and answer", log: [...ownLog, synced, syncedAnswer], plans: 1 },
  ])(
    "stopped anywhere and started again, ends as if not stopped: $what",
    async (c) => {
      const seed = await released(`seed-${c.plans}.db`, c.log);
      const files = { n: 0 };
      /** Upgrade a copy; the app dies at statement `stop`, after which nothing reaches the file. */
      const upgrade = async (stop: number) => {
        const path = join(dir, `stop-${c.plans}-${files.n++}.db`);
        copyFileSync(seed, path);
        const statements: string[] = [];
        const db = createNodeSyncDb(path);
        const dying = driverFromSync({
          ...db,
          exec: (sql, params) => {
            if (statements.length >= stop) throw new Error("stopped");
            statements.push(sql);
            return db.exec(sql, params);
          },
        });
        const run = start(dying);
        if (stop === Infinity) await run;
        else await expect(run).rejects.toThrow("stopped");
        // Closing with a transaction open leaves the file as it was before the transaction.
        db.close();
        return { path, statements };
      };
      const read = async (path: string) => {
        const driver = await createNodeDriver(path);
        const tables = await dump(driver);
        const version = Number((await driver.exec("PRAGMA user_version"))[0]!["user_version"]);
        await driver.close();
        return { tables, version };
      };
      const before = await read(seed);
      const whole = await upgrade(Infinity);
      const wanted = await read(whole.path);
      expect(wanted.version).toBe(SCHEMA_VERSION);
      expect(wanted.tables["events"]).toEqual(before.tables["events"]);
      expect(wanted.tables["today_plans"]).toHaveLength(c.plans);
      expect(
        new Set(wanted.tables["native_reviews"]!.map((r) => (JSON.parse(r) as Row)["not_before"])),
      ).toEqual(new Set(c.plans > 0 ? [null, morning] : [null]));

      const list = whole.statements;
      const migration = list.indexOf(MIGRATIONS[23]![0]!);
      const migrated24 = list.indexOf("PRAGMA user_version = 24");
      const migrated25 = list.indexOf("PRAGMA user_version = 25");
      const migrated26 = list.indexOf("PRAGMA user_version = 26");
      const migrated27 = list.indexOf("PRAGMA user_version = 27");
      const last = list.indexOf(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      const firstDelete = list.findIndex((q) => q.startsWith("DELETE FROM texts"));
      expect(
        [migration, migrated24, migrated25, migrated26, migrated27, last, firstDelete].every(
          (n) => n > 0,
        ),
      ).toBe(true);
      // Every statement of the migrations, then every 3rd up to the last one of the rebuild.
      const stops = Array.from({ length: list.length }, (_, n) => n).filter(
        (n) => (n >= migration && n <= last + 1) || (n > last && n % 3 === 0),
      );
      stops.push(list.length - 1);
      for (const stop of stops) {
        const { path } = await upgrade(stop);
        const halfway = await read(path);
        expect(halfway.tables["events"], `log after a stop at ${stop}`).toEqual(
          before.tables["events"],
        );
        expect(halfway.version).toBe(
          stop <= migrated24 + 1
            ? 23
            : stop <= migrated25 + 1
              ? 24
              : stop <= migrated26 + 1
                ? 25
                : stop <= migrated27 + 1
                  ? 26
                  : stop <= last + 1
                    ? 27
                    : 28,
        );
        const driver = await createNodeDriver(path);
        await (await start(driver)).repo.close();
        expect(await read(path), `after a stop at ${stop}: ${list[stop]}`).toEqual(wanted);
        rmSync(path);
      }
    },
    120_000,
  );
});

describe("the start day (S29b)", () => {
  const day0 = studyDayStart(NOW);

  it("the earliest start day holds on both devices", async () => {
    const [a, b] = [await memRepo("a"), await memRepo("b")];
    await a.append(startDay("nl", DAY + DAYMS));
    await b.append(startDay("nl", DAY));
    await a.importEvents(await b.exportEvents());
    await b.importEvents(await a.exportEvents());
    expect([await a.startDay("nl"), await b.startDay("nl")]).toEqual([DAY, DAY]);
    await a.rebuild();
    expect([await a.startDay("nl"), await a.startDay("de")]).toEqual([DAY, null]);
  });

  it("it is written once, also with words in Anki", async () => {
    const repo = await memRepo();
    await repo.append({
      type: "LanguageProfileSet",
      profile: defaultProfile("nl", [], "connected"),
    });
    await ensureStartDay(repo, "nl", day0 + HOUR);
    await ensureStartDay(repo, "nl", day0 + 5 * DAYMS);
    expect(await repo.startDay("nl")).toBe(day0);
    expect((await repo.events()).filter((e) => e.event.type === "SettingChanged")).toHaveLength(1);
  });

  it("one right answer after the start day opens nothing, without a plan too", () => {
    const right = { key: "kat", kind: "scramble" as const, result: 1, at: DAY + HOUR };
    expect(openRung([right], "kat", DAY)).toBe(1);
  });
});

describe("what the day's plan is made from and read by", () => {
  const SHIFT = 6 * HOUR;
  const shifted = (day: number, items: ItemRef[], dayEnd = day + DAYMS): AppEvent => ({
    type: "TodayPlanned",
    lang: "nl",
    day,
    dayEnd,
    plan: { ...planOf(items, day), dayEnd },
  });

  it("the plan of now is the one whose window holds now, the latest day of two", async () => {
    // A device 6 hours to the east made its plan for a day that starts earlier.
    const east = shifted(DAY - SHIFT, [ref.newWord("oost")]);
    const west = shifted(DAY, [ref.newWord("west")]);
    const held = await everyOrder([at(1, west), at(2, east)], async (r) =>
      Promise.all(
        [DAY - 1, DAY + HOUR, DAY + DAYMS - SHIFT + 1, DAY + DAYMS].map(
          async (t) => (await r.planAt("nl", t))?.plan.steps[0]?.items[0] ?? null,
        ),
      ),
    );
    only(held, [ref.newWord("oost"), ref.newWord("west"), ref.newWord("west"), null]);
  });

  it("of two time zones the plan with an answer holds, in any order and after a rebuild", async () => {
    const answers = (key: string) =>
      answered({ key, kind: "meaning-choice", correct: true, at: DAY + HOUR });
    const events = [
      at(1, shifted(DAY - SHIFT, [ref.newWord("kat"), ref.newWord("oost")])),
      at(2, shifted(DAY, [ref.newWord("west")]), "Y"),
      at(3, answers("kat")),
      at(4, answers("west"), "Y"),
    ];
    const held = await everyOrder(events, async (r) =>
      Promise.all(
        [DAY + HOUR, DAY + DAYMS - SHIFT + 1].map(
          async (t) => (await r.planAt("nl", t))?.plan.steps[0]?.items.at(-1) ?? null,
        ),
      ),
    );
    // After the east's day ends only the west's is there.
    only(held, [ref.newWord("oost"), ref.newWord("west")]);
  });

  it("the plan of now follows the day's first answer, as the plan of a day does", async () => {
    const repo = await memRepo();
    const say = answered({ key: "kat", kind: "meaning-choice", correct: true, at: DAY + HOUR });
    await repo.importEvents([
      at(1, planned(DAY, PLAN_A)),
      at(2, say),
      at(3, shifted(DAY, [ref.newWord("later")])),
    ]);
    expect((await repo.planAt("nl", DAY + 2 * HOUR))?.plan).toEqual(
      await repo.todayPlan("nl", DAY),
    );
  });

  it("knows the events from before the day that came after the plan", async () => {
    const repo = await memRepo();
    const old = answered({ key: "elders", kind: "scramble", correct: true, at: DAY - DAYMS });
    await repo.importEvents([at(10, planned(DAY, PLAN_A))]);
    expect((await repo.planAt("nl", DAY + HOUR))?.late).toBeNull();
    // Of today: it came late but changes nothing.
    await repo.importEvents([at(20, { ...old, at: DAY + 20 })]);
    expect((await repo.planAt("nl", DAY + HOUR))?.late).toBeNull();
    const before = { ...at(900, old, "Y"), createdAt: DAY - DAYMS };
    before.hlc = `${String(DAY - DAYMS).padStart(15, "0")}-00000-Y`;
    expect((await repo.importEvents([before])).added).toBe(1);
    const { late } = (await repo.planAt("nl", DAY + HOUR))!;
    expect(late).toBeGreaterThan(0);
    // A plan made after them has seen them.
    await repo.importEvents([at(30, shifted(DAY, [ref.newWord("nieuw")]))]);
    expect((await repo.planAt("nl", DAY + HOUR))?.late).toBeNull();
  });

  it("the last activity before a time", async () => {
    const repo = await memRepo();
    const say = (t: number) => answered({ key: "kat", kind: "scramble", correct: true, at: t });
    for (const t of [DAY - 3 * DAYMS, DAY - 1, DAY, DAY + 5 * DAYMS]) await repo.append(say(t));
    const read = async () => [
      await repo.lastActiveAt("nl"),
      await repo.lastActiveAt("nl", DAY),
      await repo.lastActiveAt("nl", DAY - 1),
      await repo.lastActiveAt("nl", DAY - 3 * DAYMS),
    ];
    const live = await read();
    expect(live).toEqual([DAY + 5 * DAYMS, DAY - 1, DAY - 3 * DAYMS, null]);
    await repo.rebuild();
    expect(await read()).toEqual(live);
  });

  it("answers of a window with what they are about", async () => {
    const repo = await memRepo();
    const g = ref.grammar("er", 0);
    await repo.append(answered({ key: "kat", kind: "scramble", correct: false, at: DAY - 1 }));
    await repo.append(
      answered({ key: "kat", kind: "scramble", correct: false, at: DAY, ms: 4000 }),
    );
    await repo.append(
      answered({
        key: "in",
        kind: "topic-cloze",
        correct: true,
        at: DAY + 5,
        topic: "er",
        fromTopic: true,
        planRefs: [g],
      }),
    );
    await repo.append(answered({ key: "kat", kind: "scramble", correct: true, at: DAY + DAYMS }));
    expect(await repo.answersBetween("nl", DAY, DAY + DAYMS)).toEqual([
      { key: "kat", skill: "recall", at: DAY, ms: 4000, wrong: true, topic: "word-order-v2" },
      {
        key: "in",
        skill: "recall",
        at: DAY + 5,
        ms: 900,
        fromTopic: true,
        topic: "er",
        planRefs: [g],
      },
    ]);
  });

  it("how the cards and words of past plans were practiced", async () => {
    const repo = await memRepo();
    const g = ref.grammar("er", 0);
    const state = (key: string, lastReview: number, due: number) =>
      ({ key, skill: "recall", lastReview, due }) as never;
    await repo.append(
      added([
        { note: 10, key: "kat" },
        { note: 20, key: "hond" },
      ]),
    );
    await repo.append(reviewed(11, DAY + 1));
    await repo.append(reviewed(11, DAY + DAYMS, false));
    await repo.append(reviewed(21, DAY + 2));
    const say = (key: string, t: number, over = {}) =>
      answered({ key, kind: "word-choice", correct: true, at: t, ...over });
    await repo.append(say("vis", DAY + 3, { state: state("vis", DAY + 3, DAY + 9 * DAYMS) }));
    await repo.append(say("boom", DAY + 4));
    await repo.append(say("in", DAY + 5, { fromTopic: true, topic: "er", planRefs: [g] }));
    await repo.append(say("in", DAY - 1, { fromTopic: true, topic: "er", planRefs: [g] }));
    for (const [key, state] of [
      ["in", "known"],
      ["boom", "known"],
      ["in", "learning"],
    ] as const)
      await repo.append({ type: "WordStateSet", lang: "nl", key, state });
    const read = () => repo.practiceHistory("nl", { cards: [11], keys: ["vis", "in"], since: DAY });
    const { due, lastReview } = card(11, 10, true).schedule!;
    const live = await read();
    expect(live).toEqual({
      reviews: [
        { cardId: 11, at: DAY + 1, own: true },
        { cardId: 11, at: DAY + DAYMS, own: true, before: { due, lastReview } },
      ],
      answers: [
        {
          key: "vis",
          skill: "recall",
          at: DAY + 3,
          after: { due: DAY + 9 * DAYMS, lastReview: DAY + 3 },
        },
      ],
      planRefs: [{ at: DAY + 5, refs: [g] }],
      marks: [
        { key: "in", at: expect.any(Number), known: true },
        { key: "in", at: expect.any(Number), known: false },
      ],
    });
    await repo.rebuild();
    expect(await read()).toEqual(live);
  });

  it("the mark a word has now is in the history, before what the log says", async () => {
    const repo = await memRepo();
    await repo.append(
      added([{ note: 10, key: "kat", known: true }], { cards: [card(11, 10, true)] }),
    );
    await repo.append({ type: "WordStateSet", lang: "nl", key: "hond", state: "known" });
    const marks = async () =>
      (await repo.practiceHistory("nl", { cards: [], keys: ["kat", "hond"], since: DAY })).marks;
    const live = await marks();
    const at = new Map((await repo.knownMarks("nl")).map((m) => [m.key, m.at]));
    // Added as known: only the mark itself. Marked by an event: that entry is the last one.
    expect(live.filter((m) => m.key === "kat")).toEqual([
      { key: "kat", at: at.get("kat"), known: true },
    ]);
    expect(live.at(-1)).toEqual({ key: "hond", at: at.get("hond"), known: true });
    await repo.rebuild();
    expect(await marks()).toEqual(live);
  });

  it("the plans of some days only, in as many reads for many days as for one", async () => {
    let reads = 0;
    const base = await createNodeDriver();
    const driver: SqlDriver = { ...base, exec: (sql, p) => (reads++, base.exec(sql, p)) };
    let t = NOW;
    const repo = await createRepository(driver, { deviceId: "d", now: () => t++ });
    const days = Array.from({ length: 30 }, (_, i) => DAY + i * DAYMS);
    // Two plans a day, and an answer that gives each even day to the first one.
    for (const [i, day] of days.entries()) {
      await repo.append(planned(day, planOf([ref.newWord(`a${i}`)])));
      if (i % 2 === 0)
        await repo.append(
          answered({ key: `a${i}`, kind: "meaning-choice", correct: true, at: day + HOUR }),
        );
      await repo.append(planned(day, planOf([ref.newWord(`b${i}`)])));
    }
    const held = (i: number) => [ref.newWord(`${i % 2 === 0 ? "a" : "b"}${i}`)];
    const items = (plans: DayPlan[]) => plans.map((p) => p.steps[0]!.items);
    const count = async (days?: number[]) => {
      reads = 0;
      const plans = items(await repo.todayPlans("nl", DAY, days));
      return { reads, plans };
    };
    const one = await count([days[4]!]);
    expect(one.plans).toEqual([held(4)]);
    const all = await count();
    expect(all.plans).toEqual(days.map((_, i) => held(i)));
    expect(all.reads).toBe(one.reads);
    // A day of another time zone is the same day.
    expect((await count([days[4]! + 7 * HOUR, days[6]!])).plans).toEqual([held(4), held(6)]);
    // Auckland in summer is 12 hours ahead of Amsterdam.
    expect((await count([days[4]! + 12 * HOUR])).plans).toContainEqual(held(4));
  });

  it("the texts with seen ranges", async () => {
    const repo = await memRepo();
    const text = (textId: string, lang: string): AppEvent => ({
      type: "TextImported",
      textId,
      title: textId,
      lang,
      source: { kind: "paste", ref: `ref-${textId}` },
      content: "woord ".repeat(100),
    });
    for (const [id, lang] of [
      ["t1", "nl"],
      ["t2", "nl"],
      ["t3", "de"],
    ] as const)
      await repo.append(text(id, lang));
    await repo.append({ type: "TextMetaUpdated", textId: "t1", patch: { level: "A2" } });
    for (const textId of ["t1", "t3"])
      await repo.append({ type: "TextRangeSeen", textId, start: 0, end: 300, at: DAY });
    expect(await repo.textsSeen("nl")).toEqual([
      {
        textId: "t1",
        level: "A2",
        sourceRef: "ref-t1",
        words: 100,
        chars: 600,
        share: 0.5,
        finishedAt: null,
      },
    ]);
  });

  it("the days whose list was finished, and the words ignored, with when", async () => {
    let now = DAY + HOUR;
    const repo = await createRepository(await createNodeDriver(), {
      deviceId: "d",
      now: () => now++,
    });
    const setting = (key: string, value: unknown): AppEvent => ({
      type: "SettingChanged",
      key,
      value,
    });
    await repo.appendAll([
      setting(`done:nl:${DAY + DAYMS}`, true),
      setting(`done:nl:${DAY}`, true),
      setting(`done:nl:${DAY}`, true),
      setting(`done:nl:x`, true),
      setting(`done:nl:${DAY - DAYMS}`, false),
      setting(`done:de:${DAY + 2 * DAYMS}`, true),
      setting("start:nl", DAY),
    ]);
    expect(await repo.doneDays("nl")).toEqual([DAY, DAY + DAYMS]);
    const at = now;
    for (const key of ["kat", "hond"])
      await repo.append({ type: "WordStateSet", lang: "nl", key, state: "ignored" });
    await repo.append({ type: "WordStateCleared", lang: "nl", key: "hond" });
    const marks = await repo.ignoredMarks("nl");
    expect(marks).toEqual([{ key: "kat", at: expect.any(Number) }]);
    expect(Math.abs(marks[0]!.at - at)).toBeLessThan(10);
    await repo.close();
  });

  it("the newest study days with answers", async () => {
    // DAY is 4:00 in the morning in the Netherlands, when a study day begins.
    vi.stubEnv("TZ", "Europe/Amsterdam");
    onTestFinished(() => void vi.unstubAllEnvs());
    const repo = await memRepo();
    for (const t of [DAY - 40 * DAYMS, DAY - 2 * DAYMS, DAY - 2 * DAYMS + HOUR, DAY + HOUR])
      await repo.append(answered({ key: "kat", kind: "scramble", correct: true, at: t }));
    const of = (t: number) => studyDayStart(t);
    expect(await repo.answerDays("nl", DAY, 14)).toEqual([
      of(DAY - 2 * DAYMS),
      of(DAY - 40 * DAYMS),
    ]);
    expect(await repo.answerDays("nl", DAY + DAYMS, 1)).toEqual([of(DAY + HOUR)]);
  });

  it("new cards by position, whatever their deck's options say", async () => {
    const repo = await memRepo();
    await repo.append(
      added(
        [
          { note: 10, key: "kat" },
          { note: 20, key: "hond" },
          { note: 30, key: "boom", known: true },
          { note: 40, key: "vis" },
          { note: 50, key: "zin" },
        ],
        {
          decks: [{ name: "Words", options: { ...DEFAULT_DECK_OPTIONS, newPerDay: 0 } }],
          cards: [
            card(11, 10),
            { ...card(21, 20), position: -5 },
            card(31, 30, true),
            { ...card(41, 40), suspended: true },
            { ...card(51, 50), noteId: 999 },
          ],
        },
      ),
    );
    expect(await repo.nativeFresh("nl")).toEqual([
      { id: 21, key: "hond", deck: "Words", position: -5 },
      { id: 11, key: "kat", deck: "Words", position: 11 },
      { id: 51, key: null, deck: "Words", position: 51 },
    ]);
  });

  it("card facts: all started cards, or the ones asked for that are still there", async () => {
    const repo = await memRepo();
    await repo.append(
      added([
        { note: 10, key: "kat", known: true },
        { note: 20, key: "hond" },
      ]),
    );
    const kat = { id: 11, key: "kat", deck: "Words", suspended: false };
    expect(await repo.nativeCardFacts("nl")).toEqual([
      { ...kat, schedule: card(11, 10, true).schedule },
    ]);
    expect(await repo.nativeCardFacts("nl", [21, 99])).toEqual([
      { id: 21, key: "hond", deck: "Words", suspended: false },
    ]);
  });
});

describe("what was used last", () => {
  const exam = (part: string, when: number, lang = "nl"): AppEvent => ({
    type: "ExamAttempt",
    lang,
    exam: "nl-a2",
    part,
    mode: "practice",
    setId: "set:1",
    correct: 1,
    total: 2,
    passMark: 1,
    durationMs: 1,
    at: when,
  });
  const talk = (id: string): AppEvent => ({
    type: "ConversationStarted",
    conversationId: id,
    lang: "nl",
    topic: "wonen",
    targetWords: [],
  });
  const topic = (id: string, when: number, over: Partial<Answered> = {}) =>
    answered({
      key: "k",
      kind: "scramble",
      correct: true,
      topic: id,
      fromTopic: true,
      at: when,
      ...over,
    });

  it("nothing was used at first", async () => {
    expect(await (await memRepo()).lastUsed("nl")).toEqual({
      exam: null,
      talk: null,
      topic: null,
    });
  });

  it("the newest of each, whatever the order they came in", async () => {
    only(
      await everyOrder(
        [
          at(1, exam("lezen", DAY + 9)),
          at(2, exam("knm", DAY + 5)),
          at(3, talk("a")),
          at(4, topic("negation", DAY + 8)),
        ],
        (r) => r.lastUsed("nl"),
      ),
      {
        exam: { part: "lezen", at: DAY + 9 },
        talk: DAY + 3,
        topic: { topic: "negation", at: DAY + 8 },
      },
    );
  });

  it("a topic counts only when it was practiced by choice", async () => {
    const repo = await memRepo();
    await repo.append(topic("negation", DAY));
    // The day's own grammar, a second go, and a word exercise about a grammar page.
    await repo.append(topic("modal-verbs", DAY + 1, { planRefs: [ref.grammar("modal-verbs", 0)] }));
    await repo.append(
      answered({ key: "k", kind: "scramble", correct: true, fromTopic: true, at: DAY + 2 }),
    );
    await repo.append(answered({ key: "kat", kind: "gender", correct: true, at: DAY + 3 }));
    expect((await repo.lastUsed("nl")).topic).toEqual({ topic: "negation", at: DAY });
  });

  it("only what was used by the time asked for", async () => {
    const repo = await memRepo();
    for (const [when, part] of [
      [DAY, "knm"],
      [DAY + 100, "lezen"],
    ] as const) {
      await repo.append(exam(part, when));
      await repo.append(topic(part, when));
    }
    expect(await repo.lastUsed("nl", DAY)).toMatchObject({
      exam: { part: "knm", at: DAY },
      topic: { topic: "knm", at: DAY },
    });
  });

  it("another language has its own", async () => {
    const repo = await memRepo();
    await repo.append(exam("lezen", DAY, "de"));
    expect((await repo.lastUsed("nl")).exam).toBeNull();
  });
});

describe("the words practiced in a window", () => {
  const inTopic = (when: number) =>
    answered({ key: "k", kind: "scramble", correct: true, topic: "er", fromTopic: true, at: when });

  it("the words with a graded answer or a review in the window, a meaning as its word", async () => {
    const repo = await memRepo();
    await repo.append(
      added([
        { note: 10, key: "kat", known: true },
        { note: 20, key: "hond", known: true },
        { note: 30, key: "vis", known: true },
      ]),
    );
    for (const [key, when] of [
      ["bank", DAY],
      ["bank~bench", DAY + 1],
      ["huis", DAY + 2],
      ["huis", DAY + 3],
      ["vroeg", DAY - 1],
      ["laat", DAY + DAYMS],
    ] as const)
      await repo.append(answered({ key, kind: "cloze-typed", correct: false, at: when }));
    // Shown without a question, and a grammar answer: neither is a word practiced.
    await repo.append(answered({ key: "nieuw", kind: "meet", correct: true, at: DAY }));
    await repo.append(inTopic(DAY));
    await repo.append(reviewed(11, DAY + HOUR));
    await repo.append(reviewed(21, DAY - HOUR));
    expect(await repo.wordsPracticed("nl", DAY, DAY + DAYMS)).toEqual(["bank", "huis", "kat"]);
  });

  it("a review that was taken back is none", async () => {
    const repo = await memRepo();
    await repo.append(added([{ note: 10, key: "kat", known: true }]));
    const { id } = await repo.append(reviewed(11, DAY));
    await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 11, reviewId: id });
    expect(await repo.wordsPracticed("nl", DAY, DAY + DAYMS)).toEqual([]);
  });
});
