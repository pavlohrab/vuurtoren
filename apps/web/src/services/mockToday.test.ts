import { type Exercise, UNGRADED, studyDayStart } from "@app/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockServices } from "./mock.js";

type Options = NonNullable<Parameters<typeof createMockServices>[0]>;
const demo = (p: { mode?: "native" | "connected"; day?: Options["day"] } = {}) =>
  createMockServices({
    latencyMs: 0,
    native: p.mode !== "connected",
    ...(p.day ? { day: p.day } : {}),
  });
const answerWith = (s: ReturnType<typeof demo>, ex: Exercise) =>
  s.answerExercise(ex, { exerciseId: ex.id, answer: ex.answer, hintsUsed: 0, ms: 2000 });

afterEach(() => vi.unstubAllGlobals());

describe("Today in demo mode", () => {
  it("is the mock's normal day: 59 flashcards, then one lesson, 20 minutes", async () => {
    const t = (await demo().today())!;
    expect(t.progress).toMatchObject({ total: 72, done: 0, lessons: 2 });
    expect([t.minutes, t.minutesLeft, t.size]).toEqual([20, 20, 10]);
    expect(t.parts).toMatchObject([
      { kind: "cards", total: 59, done: 0, holds: { cards: 49, newWords: 10, from: null } },
      { kind: "lesson", total: 13, done: 0, holds: { sentences: 7, grammar: 6 } },
    ]);
    expect(t.next).toEqual({ review: 59 });
    const start = (await demo().startToday())!;
    expect([start.stepName, start.lesson.index, start.lesson.of]).toEqual(["Lesson", 2, 2]);
    expect(start.exercises).toHaveLength(13);
  });

  it("a text read to its end is among the finished texts", async () => {
    const services = demo();
    const before = await services.finishedTexts();
    await services.recordSeen!("t-weer", 0, 100_000, 5);
    const now = (await services.finishedTexts()).filter(
      (f) => !before.some((b) => b.textId === f.textId),
    );
    expect(now).toMatchObject([{ textId: "t-weer", at: 5 }]);
  });

  it("has no list when the words are in Anki", async () => {
    const services = createMockServices({ latencyMs: 0 });
    expect([await services.today(), await services.startToday()]).toEqual([null, null]);
  });
});

describe("the data of Today in demo mode", () => {
  it("the demo's normal day has what the mock draws", async () => {
    const s = demo();
    expect(await s.wordsGoal()).toMatchObject({ stop: "A2", have: 1202, need: 1600 });
    expect((await s.slips("today")).topics[0]).toMatchObject({ percent: 55, state: "progress" });
  });

  it("the demo with words in Anki has no goal", async () => {
    const s = demo({ mode: "connected" });
    expect([await s.today(), await s.wordsGoal(), await s.tomorrowDue()]).toEqual([
      null,
      null,
      null,
    ]);
    expect([await s.savedWaiting(), (await s.slips("today")).more]).toEqual([null, null]);
    expect(await s.startMoreWords()).toEqual([]);
  });

  it("has the goal's two parts, tomorrow's count and the last part", async () => {
    const s = demo();
    expect((await s.wordsGoal())!.parts).toEqual([
      { level: "A2", rung: 1, have: 652, need: 800 },
      { level: "A1", rung: 2, have: 550, need: 800 },
    ]);
    expect((await s.tomorrowDue())!.items).toBe(31);
    expect(await s.lastPart()).toEqual({ kind: "exam", part: "Lezen" });
  });

  it("has a run of 12 with one free day in the last seven", async () => {
    const h = await demo().todayHistory();
    expect([h.current, h.display]).toEqual([12, { kind: "run", days: 12 }]);
    const week = Object.entries(h.marks)
      .sort(([a], [b]) => Number(a) - Number(b))
      .slice(-6)
      .map(([, mark]) => mark);
    expect(week).toEqual(["counted", "free", "counted", "counted", "counted", "counted"]);
  });

  it("has the three slips and the three topics", async () => {
    const { met, mistakes, more, topics } = await demo().slips("today");
    expect([met!.title, met!.keys.length, met!.words.length]).toEqual(["Een dag in Utrecht", 7, 3]);
    expect([mistakes!.keys.length, more!.keys.length, more!.usedToday]).toEqual([6, 10, false]);
    expect(topics.map((t) => [t.title, t.percent])).toEqual([
      ["Adjective endings (the -e rule)", 55],
      ["Subordinate clauses (verb at the end)", 64],
      ["Prepositions of place, time and movement", 72],
    ]);
  });

  it("has a story and two news items that open", async () => {
    const s = demo();
    const shelf = await s.todayShelf();
    expect(shelf.map((e) => e.kind)).toEqual(["story", "news", "news"]);
    expect(shelf[0]).toMatchObject({ words: 90, known: 0.96, opened: false });
    await s.openNews(shelf[0]!.date, shelf[0]!.slug);
    expect((await s.todayShelf())[0]!.opened).toBe(true);
  });

  it.each(["first", "firstdone"] as const)("shows no news at A1: %s", async (day) => {
    expect((await demo({ day }).todayShelf()).map((e) => e.kind)).toEqual(["story"]);
  });

  it("gives a lesson of the ten more words, used after its first answer", async () => {
    const s = demo();
    const lesson = await s.startMoreWords();
    expect(lesson.map((e) => e.key)).toEqual((await s.slips("today")).more!.keys);
    await answerWith(s, lesson[0]!);
    expect((await s.slips("today")).more!.usedToday).toBe(true);
  });

  it("an answer in another lesson leaves the ten words", async () => {
    const s = demo();
    await answerWith(s, (await s.startToday())!.exercises[0]!);
    expect((await s.slips("today")).more!.usedToday).toBe(false);
  });

  it("the finished day has two lessons of due words more, and then none", async () => {
    const s = demo({ day: "done" });
    const sizes: number[] = [];
    for (let more = await s.moreDue(); more; more = await s.moreDue()) {
      const lesson = await s.startMoreDue();
      expect(lesson.map((e) => `x:${e.key}\u0000${e.skill}`)).toEqual(more.refs);
      for (const e of lesson) await answerWith(s, e);
      sizes.push(lesson.length);
    }
    expect(sizes).toEqual([10, 3]);
    expect((await s.today())!.progress.finished).toBe(true);
    expect(await s.startMoreDue()).toEqual([]);
    expect([
      await demo().moreDue(),
      await demo({ mode: "connected", day: "done" }).moreDue(),
    ]).toEqual([null, null]);
  });

  it.each([
    ["half", 72, 24],
    ["done", 72, 72],
    ["first", 10, 0],
    ["none", 0, 0],
    ["back", 55, 0],
  ] as const)("the day %s has %i items, %i done", async (day, total, done) => {
    const s = demo({ day });
    const t = (await s.today())!;
    expect(t.progress).toMatchObject({ total, done });
    // The first day has flashcards only.
    expect((await s.startToday()) === null).toBe(
      !t.parts.some((p) => p.kind === "lesson" && p.done < p.total),
    );
  });

  it.each(["normal", "half", "back"] as const)(
    "the lesson of the day %s has as many exercises as its card says",
    async (day) => {
      const s = demo({ day });
      const { parts } = (await s.today())!;
      const { exercises, before } = (await s.startToday({ noVoice: true }))!;
      const asked = exercises.filter((e) => !UNGRADED.has(e.kind));
      expect(parts[1]).toMatchObject({ total: asked.length, done: before.done });
      expect(new Set(asked.map((e) => e.id)).size).toBe(asked.length);
      expect(asked.map((e) => e.kind)).not.toContain("dictation");
    },
  );

  it("a day back has the days away and the weathered lighthouse", async () => {
    const s = demo({ day: "back" });
    expect((await s.today())!.plan.away).toEqual({ days: 16 });
    expect(await s.weather()).toEqual({ stage: 3, lit: false, days: 16, note: true });
    await s.weatherNoteSeen();
    expect((await s.weather())!.note).toBe(false);
  });

  it("reads the day from the address in a development build", async () => {
    vi.stubGlobal("location", { search: "?day=done" });
    expect((await demo().today())!.progress).toMatchObject({ total: 72, done: 72 });
  });
});

it("the lesson of kinds has one exercise of each kind", async () => {
  const { KINDS } = await import("./mockToday.js");
  const kinds = KINDS.map((e) => e.kind);
  expect(new Set(kinds).size).toBe(kinds.length);
  expect(kinds).toEqual(
    expect.arrayContaining(["meet", "meaning-choice", "gender", "pairs", "scramble"]),
  );
  expect(kinds).toEqual(
    expect.arrayContaining(["cloze-typed", "dictation", "listen-build", "use", "say"]),
  );
});

it("the first day done stands at A1, with its words started", async () => {
  const s = demo({ day: "firstdone" });
  expect((await s.today())!.plan.stop).toBe("A1");
  expect(await s.wordsGoal()).toMatchObject({ stop: "A1", have: 0, started: 10 });
  expect((await s.route()).state.place).toBe("A1");
});

describe("the demo's day moves on", () => {
  type Demo = ReturnType<typeof demo>;
  /**
   * Answers the first `n` flashcards of the list, or all that are open, as Review does. With Good a
   * new word needs a second one, after its step of 10 minutes (307).
   */
  const review = async (s: Demo, n = Infinity, rating: 1 | 3 = 3) => {
    const { cards } = await s.reviewQueue();
    for (const c of cards.slice(0, n)) {
      await s.answerReview(c.cardId, rating, 1000);
      if (c.isNew && rating === 3) await s.answerReview(c.cardId, 3, 1000);
    }
    return cards;
  };
  const finish = async (s: Demo) => {
    const { lesson } = (await s.startToday())!;
    s.finishDayLesson!(lesson.index);
    return lesson;
  };
  const stands = async (s: Demo) => {
    const { progress, next, parts } = (await s.today())!;
    return { done: progress.done, next, parts: parts.map((p) => p.done) };
  };

  it("Review has the flashcards of the list, each once", async () => {
    const s = demo({ day: "normal" });
    const cards = await review(s, 0);
    expect(cards).toHaveLength(59);
    expect(cards.filter((c) => c.isNew)).toHaveLength(10);
    expect(new Set(cards.map((c) => c.cardId)).size).toBe(59);
    expect(cards.every((c) => c.layout !== "vocab" || (c.word && c.gloss && c.sentence))).toBe(
      true,
    );
    expect(await s.reviewOverview()).toMatchObject({ due: 49, fresh: 10 });
  });

  it("the flashcards are answered, then the lesson is next, and then the day is done", async () => {
    const s = demo({ day: "normal" });
    await review(s, 20);
    expect(await stands(s)).toEqual({ done: 20, next: { review: 39 }, parts: [20, 0] });
    await review(s);
    expect(await stands(s)).toEqual({
      done: 59,
      next: { index: 2, of: 2, left: 13, done: 0 },
      parts: [59, 0],
    });
    // The run ends with the list: the due words that wait have their own button.
    expect((await s.reviewQueue()).cards).toEqual([]);
    await finish(s);
    const t = (await s.today())!;
    const done = demo({ day: "done" });
    expect([t.next, t.progress.finished]).toEqual([null, true]);
    expect(t.spentMinutes).toBe(20);
    expect(await s.startToday()).toBeNull();
    expect(await s.moreDue()).toEqual(await done.moreDue());
    expect(await s.todayHistory()).toEqual(await done.todayHistory());
  });

  it("the first day has its words once they are answered, and no other day has them", async () => {
    const s = demo({ day: "first" });
    expect(await s.firstDayWords()).toEqual([]);
    await review(s);
    const words = (await s.firstDayWords())!;
    expect(words).toHaveLength(10);
    expect(words.every((w) => w.word.endsWith(w.key) && w.gloss)).toBe(true);
    expect(await demo({ day: "done" }).firstDayWords()).toBeNull();
  });

  it("a new word comes back until its steps are done, and the day can end with it (307)", async () => {
    const s = demo({ day: "normal" });
    const today = () => s.reviewQueue(undefined, undefined, { today: true });
    const id = (await today()).cards.find((c) => c.isNew)!.cardId;
    const give = (rating: 1 | 3) => s.answerReview(id, rating, 1000);
    await give(1);
    const q = await today();
    // Its minute is not over, so the other cards come first.
    expect(q.cards.map((c) => c.cardId)).not.toContain(id);
    expect(q).toMatchObject({ waiting: 1, steps: 1, done: 0, remaining: 58 });
    expect(q.cards.find((c) => c.isNew)!.lastReview).toBeUndefined();
    expect(q.cards.find((c) => !c.isNew)!.lastReview).toBeLessThan(studyDayStart(Date.now()));
    expect(q.cards.find((c) => c.isNew)).toMatchObject({
      intervals: { 1: "1m", 2: "6m", 3: "10m" },
      returns: { 1: true, 2: true, 3: true, 4: false },
    });
    expect(await s.reviewOverview()).toMatchObject({ waiting: 1 });
    expect(await stands(s)).toMatchObject({ done: 0, next: { review: 59 } });
    for (const c of q.cards) await s.answerReview(c.cardId, 4, 1000);
    expect(await stands(s)).toMatchObject({ done: 58, next: { review: 1 } });
    for (const rating of [3, 3] as const) {
      const now = await today();
      expect([now.cards.map((c) => c.cardId), now.steps, now.waiting]).toEqual([[id], 1, 0]);
      // Review sees by the time of the last answer that the card is in a step.
      expect(now.cards[0]!.lastReview).toBeGreaterThanOrEqual(studyDayStart(Date.now()));
      await give(rating);
    }
    expect((await today()).cards).toEqual([]);
    expect(await stands(s)).toMatchObject({ done: 59, next: { index: 2 } });
    await finish(s);
    expect((await s.today())!.progress.finished).toBe(true);
  });

  it("of two cards in a step the one that was not just answered comes first", async () => {
    const s = demo({ day: "first" });
    const ids = (await s.reviewQueue()).cards.map((c) => c.cardId);
    for (const id of ids.slice(2)) await s.answerReview(id, 4, 1000);
    await s.answerReview(ids[1]!, 3, 1000);
    await s.answerReview(ids[0]!, 1, 1000);
    expect((await s.reviewQueue()).cards.map((c) => c.cardId)).toEqual([ids[1], ids[0]]);
  });

  it("a run of named words brings back its own cards only", async () => {
    const s = demo({ day: "done" });
    const ids = await s.moreDueCards();
    const run = (of: number[]) => s.reviewQueue({ kind: "due", count: of.length, ids: of });
    await s.answerReview(ids[0]!, 1, 1000);
    const others = await run(ids.slice(1));
    expect([others.cards.length, others.steps]).toEqual([ids.length - 1, 0]);
    expect((await run([ids[0]!])).cards.map((c) => c.cardId)).toEqual([ids[0]]);
    expect((await s.today())!.progress.finished).toBe(true);
  });

  it("an answer that is taken back opens its flashcard again", async () => {
    const s = demo({ day: "normal" });
    const { cards } = await s.reviewQueue();
    const { reviewId } = await s.answerReview(cards[0]!.cardId, 3, 1000);
    expect((await stands(s)).done).toBe(1);
    await s.undoReview(cards[0]!.cardId, reviewId);
    expect((await stands(s)).done).toBe(0);
    expect((await s.reviewQueue()).cards).toHaveLength(59);
  });

  it("with rounds the same day is cut in three, also when the setting changes halfway", async () => {
    const s = demo({ day: "normal" });
    const before = (await s.today())!;
    await s.saveSettings({ mixRounds: true });
    const t = (await s.today())!;
    expect(t.parts.map((p) => [p.round, p.kind, p.total])).toEqual([
      [1, "cards", 20],
      [1, "lesson", 4],
      [2, "cards", 20],
      [2, "lesson", 3],
      [3, "cards", 19],
      [3, "lesson", 6],
    ]);
    expect([t.plan, t.progress.total, t.minutes]).toEqual([before.plan, 72, before.minutes]);
    expect(t.next).toEqual({ review: 20 });

    await review(s, 20);
    expect((await stands(s)).next).toEqual({ index: 2, of: 6, left: 4, done: 0 });
    const first = (await s.startToday())!;
    expect(first.exercises).toHaveLength(4);
    s.finishDayLesson!(first.lesson.index);
    expect(await stands(s)).toMatchObject({ done: 24, next: { review: 20 } });
    // Off again: what was done stays done, and the flashcards that are left come first.
    await s.saveSettings({ mixRounds: false });
    expect(await stands(s)).toEqual({ done: 24, next: { review: 39 }, parts: [20, 4] });
    await s.saveSettings({ mixRounds: true });
    for (const [cards, exercises] of [
      [20, 3],
      [19, 6],
    ] as const) {
      await review(s, cards);
      expect((await s.startToday())!.exercises).toHaveLength(exercises);
      await finish(s);
    }
    expect((await s.today())!.progress).toMatchObject({ done: 72, finished: true });
  });

  it("with rounds Review from Today has the open round, and Review from Words the whole list", async () => {
    const s = demo({ day: "normal" });
    await s.saveSettings({ mixRounds: true });
    const ofToday = async () => (await s.reviewQueue(undefined, undefined, { today: true })).cards;
    expect(await ofToday()).toHaveLength(20);
    expect((await s.reviewQueue()).cards).toHaveLength(59);
    await review(s, 20);
    // Its exercises are next.
    expect(await ofToday()).toEqual([]);
    await finish(s);
    expect(await ofToday()).toHaveLength(20);
    await s.saveSettings({ mixRounds: false });
    expect(await ofToday()).toHaveLength(39);
  });

  it("Review from Today knows how many flashcards of the day are done", async () => {
    const s = demo({ day: "half" });
    const today = () => s.reviewQueue(undefined, undefined, { today: true });
    const first = await today();
    expect([first.done, first.cards.length]).toEqual([24, 35]);
    await review(s, 1);
    expect((await today()).done).toBe(25);
  });

  it("with rounds the done flashcards are those of the open round", async () => {
    const s = demo({ day: "normal" });
    await s.saveSettings({ mixRounds: true });
    const today = () => s.reviewQueue(undefined, undefined, { today: true });
    await review(s, 20);
    await finish(s);
    await review(s, 2);
    const next = await today();
    expect([next.done, next.cards.length]).toEqual([2, 18]);
  });

  it("the words met while reading have cards of their own", async () => {
    const s = demo({ day: "done" });
    const ids = await s.metCards();
    const { cards } = await s.reviewQueue({ kind: "new", count: ids.length, ids });
    expect(cards.map((c) => c.cardId)).toEqual(ids);
  });

  it("a lesson that was only begun does not count, and one end counts once", async () => {
    const s = demo({ day: "walk" });
    await s.startToday();
    expect((await stands(s)).done).toBe(0);
    s.finishDayLesson!(1);
    s.finishDayLesson!(1);
    expect(await stands(s)).toMatchObject({ done: 18, next: { index: 2, of: 4 } });
    expect(await s.todayCounts()).toMatchObject({ counts: true, answers: 18 });
  });

  it("back after time away, the flashcards count the day and clear one stage", async () => {
    const s = demo({ day: "back" });
    const before = (await s.weather())!;
    expect((await s.reviewQueue()).cards).toHaveLength(44);
    await review(s);
    expect((await s.weather())!.stage).toBe(before.stage - 1);
    expect(await s.todayHistory()).toMatchObject({ current: 1 });
  });

  it("the first day done in the demo offers what the state firstdone offers", async () => {
    const s = demo({ day: "first" });
    expect(await review(s)).toHaveLength(10);
    expect((await s.today())!.next).toBeNull();
    const done = demo({ day: "firstdone" });
    expect((await s.slips("today")).more).toEqual((await done.slips("today")).more);
    expect(await s.moreDue()).toBeNull();
  });

  it("after the list the buttons have cards: the due words, then ten new ones", async () => {
    const s = demo({ day: "due23" });
    const more: number[] = [];
    for (let ids = await s.moreDueCards(); ids.length; ids = await s.moreDueCards()) {
      expect((await s.moreDue())!.refs).toHaveLength(ids.length);
      const { cards } = await s.reviewQueue({ kind: "due", count: ids.length, ids });
      expect(cards.map((c) => c.cardId)).toEqual(ids);
      await s.answerReview(ids[0]!, 3, 1000);
      // The queue of the same run is without the answered one.
      const rest = await s.reviewQueue({ kind: "due", count: ids.length, ids });
      expect(rest.cards.map((c) => c.cardId)).toEqual(ids.slice(1));
      for (const id of ids.slice(1)) await s.answerReview(id, 3, 1000);
      more.push(ids.length);
    }
    expect(more).toEqual([10, 10, 3]);
    expect(await s.moreDue()).toBeNull();
    const fresh = await s.moreNewCards();
    expect(fresh).toHaveLength(10);
    const { cards } = await s.reviewQueue({ kind: "new", count: 10 });
    expect(cards.map((c) => c.cardId)).toEqual(fresh);
    await s.answerReview(fresh[0]!, 3, 1000);
    expect((await s.slips("today")).more!.usedToday).toBe(true);
    expect((await s.today())!.progress).toMatchObject({ done: 72, finished: true });
    expect(await demo({ day: "normal" }).metCards()).toHaveLength(7);
  });
});

it("a lesson has its sentences first and then the grammar, each exercise once", async () => {
  const { exercises } = (await demo().startToday())!;
  const kinds = exercises.map((e) => e.kind);
  for (const kind of kinds.slice(0, 7))
    expect(["cloze-choice", "cloze-typed", "scramble"]).toContain(kind);
  for (const kind of kinds.slice(7))
    expect(["separable", "perfect", "verb-form", "adjective-e"]).toContain(kind);
  expect(new Set(exercises.map((e) => e.id)).size).toBe(13);
});
