import { type Exercise, UNGRADED } from "@app/core";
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
  it("is a normal day: 40 items, 4 lessons, 20 minutes, words then Separable verbs", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const t = (await services.today())!;
    expect(t.progress).toMatchObject({ total: 40, done: 0, lessons: 4 });
    expect([t.minutes, t.minutesLeft, t.size]).toEqual([20, 20, 10]);
    expect(t.stepNames).toEqual(["Your words", "Separable verbs"]);
    expect(t.plan.steps.map((s) => s.items.length)).toEqual([32, 8]);
    const start = (await services.startToday())!;
    expect([start.stepName, start.lesson.index, start.lesson.of]).toEqual(["Your words", 1, 4]);
    expect(start.exercises.length).toBeGreaterThan(0);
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
    ["half", 40, 22],
    ["done", 40, 40],
    ["first", 10, 0],
    ["none", 0, 0],
    ["back", 40, 0],
  ] as const)("the day %s has %i items, %i done", async (day, total, done) => {
    const s = demo({ day });
    expect((await s.today())!.progress).toMatchObject({ total, done });
    expect((await s.startToday()) === null).toBe(total === done);
  });

  it.each(["normal", "half", "first", "back"] as const)(
    "the lesson of the day %s has as many exercises as its card says",
    async (day) => {
      const s = demo({ day });
      const { next } = (await s.today())!;
      const { exercises, before } = (await s.startToday({ noVoice: true }))!;
      const asked = exercises.filter((e) => !UNGRADED.has(e.kind));
      expect(next).toMatchObject({ left: asked.length, done: before.done });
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
    expect((await demo().today())!.progress).toMatchObject({ total: 40, done: 40 });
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
  const finish = async (s: ReturnType<typeof demo>) => {
    const { lesson } = (await s.startToday())!;
    s.finishDayLesson!(lesson.index);
    return lesson;
  };

  it("a finished lesson counts, and the next one opens with what it holds", async () => {
    const s = demo();
    await finish(s);
    const t = (await s.today())!;
    expect(t.progress).toMatchObject({ total: 40, done: 10, left: 30, lessonsLeft: 3 });
    expect(t.next).toMatchObject({ index: 2, of: 4, done: 0 });
    expect(t.holds[1]).toMatchObject({ grammar: 8 });
    const next = (await s.startToday())!;
    expect([next.lesson.index, next.exercises.length, next.before.done]).toEqual([
      2,
      t.next && "left" in t.next ? t.next.left : 0,
      0,
    ]);
    expect(await s.todayCounts()).toMatchObject({ counts: true, answers: 10 });
  });

  it("a lesson that was only begun does not count, and one end counts once", async () => {
    const s = demo();
    await s.startToday();
    expect((await s.today())!.progress.done).toBe(0);
    s.finishDayLesson!(1);
    s.finishDayLesson!(1);
    expect((await s.today())!.progress.done).toBe(10);
  });

  it("after the last lesson the day is done as in the state done", async () => {
    const s = demo();
    for (let i = 0; i < 4; i++) await finish(s);
    const t = (await s.today())!;
    const done = demo({ day: "done" });
    expect([t.next, t.progress.finished]).toEqual([null, true]);
    expect(await s.startToday()).toBeNull();
    expect(await s.moreDue()).toEqual(await done.moreDue());
    expect(await s.todayHistory()).toEqual(await done.todayHistory());
  });

  it("back after time away, a lesson counts the day and clears one stage", async () => {
    const s = demo({ day: "back" });
    const before = (await s.weather())!;
    await finish(s);
    expect((await s.weather())!.stage).toBe(before.stage - 1);
    expect(await s.todayHistory()).toMatchObject({ current: 1 });
  });

  it("the first day done in the demo offers what the state firstdone offers", async () => {
    const s = demo({ day: "first" });
    await finish(s);
    const done = demo({ day: "firstdone" });
    expect((await s.slips("today")).more).toEqual((await done.slips("today")).more);
    expect(await s.moreDue()).toBeNull();
  });
});

it("every lesson of the day opens in full, also after the ones before were answered", async () => {
  const s = demo();
  for (let i = 1; i <= 4; i++) {
    const { lesson, exercises } = (await s.startToday())!;
    expect([lesson.index, exercises.length]).toEqual([i, lesson.refs.length]);
    for (const e of exercises) await answerWith(s, e);
    if (lesson.step === "grammar")
      for (const e of exercises)
        expect(["separable", "perfect", "verb-form", "adjective-e"]).toContain(e.kind);
    s.finishDayLesson!(i);
  }
});
