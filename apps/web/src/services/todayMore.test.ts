/** More that is due after the day's list, on the real services. */
import {
  ALL_SKILLS,
  type Exercise,
  type ItemRef,
  UNGRADED,
  nextStudyDayStart,
  ref,
  studyDayStart,
} from "@app/core";
import type { AppEvent, SqlDriver } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  answer,
  answerRef,
  answered,
  bare,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  joinWords,
  refsOf,
  saved,
  starterList,
  stateSet,
  sync,
  todaySetup,
  usedApp,
  withoutEnglish,
  cardOf,
  playCards,
  slowCards,
} from "./todayTestKit.js";
import { startDayOn } from "./todayEvents.js";
import type { TodayOptions } from "./todayTypes.js";

afterEach(closeAll);

const DAY1 = nextStudyDayStart(AT_9);
/** A list of 10 items a day, and no new words. */
const setup = (o: Kit = {}) =>
  todaySetup({
    starter: [],
    ...o,
    settings: { minutesPerDay: 5, ...o.settings },
    events: [...usedApp(), ...slowCards(), ...(o.events ?? [])],
  });
const graded = (lesson: readonly Exercise[]) => lesson.filter((e) => !UNGRADED.has(e.kind));
const progress = async (kit: TodayKit, opts?: { noVoice: boolean }) =>
  (await kit.services.today(opts))!.progress;

/** Does the day's list: its flashcards on Review, then its lessons. */
async function finishDay(
  kit: TodayKit,
  opts?: TodayOptions,
  right = () => true,
): Promise<string[]> {
  await kit.services.today(opts);
  const asked = await playCards(kit, right);
  for (;;) {
    const next = await kit.services.startToday(opts);
    if (!next) break;
    for (const e of graded(next.exercises)) {
      await answer(kit, e, right());
      asked.push(e.key);
    }
  }
  expect((await progress(kit, opts && { noVoice: opts.noVoice ?? false })).finished).toBe(true);
  return asked;
}
/**
 * Rounds of more until nothing is due, or `most` of them: on Review, or with `lesson` by the older
 * link, as a lesson.
 */
async function doMore(
  kit: TodayKit,
  o: {
    opts?: TodayOptions;
    most?: number;
    right?: (n: number) => boolean;
    lesson?: true;
  } = {},
): Promise<string[][]> {
  const lessons: string[][] = [];
  let n = 0;
  while (lessons.length < (o.most ?? Infinity)) {
    const more = await kit.services.moreDue();
    if (!more) break;
    const right = () => o.right?.(++n) ?? true;
    if (o.lesson) {
      const lesson = graded(await kit.services.startMoreDue(o.opts));
      expect(lesson).toHaveLength(more.refs.length);
      for (const e of lesson) await answer(kit, e, right());
      lessons.push(lesson.map((e) => e.key));
      continue;
    }
    const words = await Promise.all(more.refs.map((r) => cardOf(kit, r)));
    expect(await kit.services.moreDueCards()).toEqual(words.map((w) => w!.id));
    for (const w of words) await kit.services.answerReview(w!.id, right() ? 3 : 1, 2000);
    lessons.push(words.map((w) => w!.key));
  }
  return lessons;
}
const eventsOf = async (kit: TodayKit) => (await kit.repo.events()).map((e) => e.event);
const dueOf = async (kit: TodayKit) =>
  new Map((await kit.repo.nativeCardFacts("nl")).map((c) => [c.key, c.schedule!.due]));

/** Every question that went to the database. */
function recorded() {
  const asked: string[] = [];
  const driver = (d: SqlDriver): SqlDriver => ({
    ...d,
    exec: (sql, params) => {
      asked.push(sql);
      return d.exec(sql, params);
    },
  });
  return { asked, driver };
}

describe("What the card of a done day asks", () => {
  it("reads every word once for due words, new words and tomorrow", async () => {
    const { asked, driver } = recorded();
    const kit = await setup({ driver, starter: starterList(1, 40), events: [dueCards(3)] });
    await finishDay(kit);
    asked.length = 0;
    await Promise.all([
      kit.services.moreDue(),
      kit.services.slips("today", { only: "more" }),
      kit.services.tomorrowDue(),
    ]);
    const times = (part: string) => asked.filter((sql) => sql.includes(part)).length;
    // The state of every word, and every card that is still new.
    expect(times("FROM native_notes n WHERE n.lang = ?")).toBe(1);
    expect(times("c.suspended = 0 AND c.schedule IS NULL")).toBe(1);
  });

  it.each(["moreDue", "weather", "todayFirst", "weekPostcard"] as const)(
    "%s goes before the reads of the rest of the page",
    async (name) => {
      const kit = await setup({ events: [dueCards(3)] });
      await finishDay(kit);
      const ends: string[] = [];
      const rest = Array.from({ length: 60 }, () =>
        kit.repo.lookups("nl").then(() => void ends.push("rest")),
      );
      // Last week, as Today asks it: the learner began in this one.
      const asked = () =>
        name === "weekPostcard" ? kit.services.weekPostcard(DAY0 - 10 * DAY) : kit.services[name]();
      await Promise.all([...rest, asked().then(() => void ends.push(name))]);
      expect(ends.indexOf(name)).toBeLessThan(5);
    },
  );

  it("todayFirst goes first also when it looks for a finished lesson", async () => {
    // Past the first days, with one day answered in part: it asks for that day's list.
    const events = [...startDayOn(DAY0 - 40 * DAY), ...usedApp(DAY0 - 3 * DAY)];
    const { asked, driver } = recorded();
    const kit = await todaySetup({ driver, starter: [], events });
    asked.length = 0;
    const ends: string[] = [];
    const rest = Array.from({ length: 60 }, () =>
      kit.repo.lookups("nl").then(() => void ends.push("rest")),
    );
    await Promise.all([
      ...rest,
      kit.services.todayFirst().then(() => void ends.push("todayFirst")),
    ]);
    expect(asked.some((sql) => sql.includes("FROM today_plans"))).toBe(true);
    expect(ends.indexOf("todayFirst")).toBeLessThan(5);
  });
});

describe("More that is due", () => {
  it("35 due words at 5 minutes: more until nothing is due", async () => {
    const kit = await setup({ events: [dueCards(35)] });
    expect(await kit.services.moreDue()).toBeNull();
    await kit.services.today();
    expect(await kit.services.moreDue()).toBeNull();
    expect(await kit.services.startMoreDue()).toEqual([]);
    const asked = await finishDay(kit);
    expect(await kit.services.moreDue()).toMatchObject({ left: 35 - asked.length });
    const lessons = await doMore(kit, { right: (n) => n % 4 !== 0 });
    const sizes = lessons.map((l) => l.length);
    expect(sizes.slice(0, -1).every((n) => n === 10)).toBe(true);
    const all = [...asked, ...lessons.flat()];
    expect(all).toHaveLength(35);
    expect(new Set(all).size).toBe(35);
    expect(await kit.services.moreDue()).toBeNull();
    expect(await kit.services.startMoreDue()).toEqual([]);
  });

  it("for Review: the cards of the words named, and an answered one leaves", async () => {
    const kit = await setup({ events: [dueCards(35)] });
    await kit.services.today();
    expect(await kit.services.moreDueCards()).toEqual([]);
    await finishDay(kit);
    const { refs } = (await kit.services.moreDue())!;
    const ids = await kit.services.moreDueCards();
    expect(ids.map((id) => ref.card(id))).toEqual(refs);
    await answerRef(kit, ref.card(ids[0]!), true);
    expect(await kit.services.moreDueCards()).not.toContain(ids[0]);
  });

  it("for Review: the list's cards done, a grammar lesson still open: the other due words", async () => {
    const kit = await setup({ events: [dueCards(35)], topicSentences: { inversion: 20 } });
    // Ten of the due cards and a grammar lesson.
    const planned = Array.from({ length: 10 }, (_, i) => 100 + i);
    await kit.repo.append({
      type: "TodayPlanned",
      lang: "nl",
      day: DAY0,
      dayEnd: DAY1,
      plan: {
        day: DAY0,
        dayEnd: DAY1,
        stop: "A1",
        minutes: 5,
        pace: 30,
        lessonSize: 10,
        steps: [
          { kind: "words", items: planned.map((id) => ref.card(id)) },
          {
            kind: "grammar",
            topic: "inversion",
            items: Array.from({ length: 5 }, (_, i) => ref.grammar("inversion", i)),
          },
        ],
        spread: 0,
        grammarSaved: 0,
      },
    });
    for (const id of planned.slice(1)) await answerRef(kit, ref.card(id), true);
    // One due card of the list is left: Review has that one to give first.
    expect(await kit.services.moreDueCards()).toEqual([]);
    await answerRef(kit, ref.card(planned[0]!), true);
    const before = await progress(kit);
    expect(before.finished).toBe(false);
    const ids = await kit.services.moreDueCards();
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => planned.includes(id))).toEqual([]);
    expect(await progress(kit)).toEqual(before);
  });

  it("for Review: a word with two cards gets the card that is due, not its other one", async () => {
    const later = Array.from({ length: 30 }, (_, i) => ({
      key: `card${i}`,
      id: 500 + i,
      due: DAY0 + 30 * DAY,
    }));
    const kit = await setup({ events: [dueCards(30), cards(later)] });
    await finishDay(kit);
    const { refs } = (await kit.services.moreDue())!;
    const ids = await kit.services.moreDueCards();
    expect(ids.map((id) => ref.card(id))).toEqual(refs);
    expect(ids.every((id) => id < 500)).toBe(true);
  });

  it("the earliest due first, and a missed word is not offered again today", async () => {
    // The later the id, the earlier it came due.
    const kit = await setup({
      events: [
        cards(
          Array.from({ length: 30 }, (_, i) => ({
            key: `card${i}`,
            id: 100 + i,
            due: DAY0 - (i + 1) * HOUR,
          })),
        ),
      ],
    });
    const listed = await finishDay(kit);
    const more = (await kit.services.moreDue())!;
    const next = Array.from({ length: 30 }, (_, i) => `card${29 - i}`).filter(
      (k) => !listed.includes(k),
    );
    expect(more.refs).toEqual(next.slice(0, 10).map((k) => `c:${100 + Number(k.slice(4))}`));
    const [first] = await doMore(kit, { most: 1, right: () => false });
    expect([...first!].sort()).toEqual(next.slice(0, 10).sort());
    expect((await doMore(kit)).flat().filter((k) => first!.includes(k))).toEqual([]);
    for (const due of (await dueOf(kit)).values()) expect(due).toBeGreaterThanOrEqual(DAY1);
  });

  it("missed words whose memory starts again are in tomorrow's list", async () => {
    const kit = await setup({ events: dueItems(18, DAY0 - HOUR) });
    await finishDay(kit);
    const missed = (await doMore(kit, { right: () => false })).flat();
    expect(missed.length).toBeGreaterThan(5);
    // Each has a card since its answer, and the card has the date (67).
    const dates = await dueOf(kit);
    for (const due of missed.map((key) => dates.get(key)!)) {
      expect(due).toBeGreaterThanOrEqual(DAY1);
      expect(due).toBeLessThan(nextStudyDayStart(DAY1));
    }
    kit.clock.set(DAY1 + 5 * HOUR);
    const { plan } = (await kit.services.today())!;
    const facts = await kit.repo.nativeCardFacts("nl", refsOf(plan, "c").map(Number));
    expect(facts.some((c) => missed.includes(c.key!))).toBe(true);
  });

  it.each([true, false])(
    "each answer moves the card as a planned answer does: %s",
    async (right) => {
      const at = async (minutes: 5 | 45) => {
        const kit = await setup({ settings: { minutesPerDay: minutes }, events: [dueCards(25)] });
        const listed = refsOf((await kit.services.today())!.plan, "c");
        await finishDay(kit, {}, () => right);
        if (minutes === 5) await doMore(kit, { right: () => right });
        const reviews = (await eventsOf(kit)).flatMap((e) =>
          e.type === "CardReviewed" && e.at >= DAY0 ? [e] : [],
        );
        return { listed, reviews: new Map(reviews.map((r) => [r.cardId, r])) };
      };
      const [short, long] = [await at(5), await at(45)];
      expect(long.listed).toHaveLength(25);
      expect(short.listed.length).toBeLessThan(25);
      expect(short.reviews.size).toBe(25);
      expect(short.reviews).toEqual(long.reviews);
    },
  );

  it("practice items without a card are offered too, a word once", async () => {
    const keys = Array.from({ length: 16 }, (_, i) => `item${i}`);
    const again = dueItems(16, DAY0 - HOUR, keys).map(
      (e) =>
        ({
          ...e,
          skill: "recognition",
          state: { ...(e as { state: object }).state, skill: "recognition" },
        }) as AppEvent,
    );
    const kit = await setup({ events: [...dueItems(16, DAY0 - DAY, keys), ...again] });
    const listed = new Set(await finishDay(kit));
    const { refs, left } = (await kit.services.moreDue())!;
    expect(refs.every((r) => r.startsWith("x:"))).toBe(true);
    expect(left).toBe(16 - listed.size);
    const lessons = (await doMore(kit)).flat();
    expect(lessons).toHaveLength(16 - listed.size);
    expect(new Set([...lessons, ...listed]).size).toBe(16);
  });

  it("a word that is due in two skills is one word: named once, and its one answer is for both", async () => {
    const two = Array.from({ length: 14 }, (_, i) => `twee${i}`);
    const kit = await setup({
      events: [
        dueCards(10, 100, DAY0 - 3 * DAY),
        ...two.flatMap((key, i) =>
          (["recognition", "recall"] as const).map((skill, n) =>
            answered(key, DAY0 - 4 * DAY + i * MIN + n, { skill, due: DAY0 - DAY + (i + n) * MIN }),
          ),
        ),
      ],
    });
    expect(await finishDay(kit)).toHaveLength(10);
    const more = (await kit.services.moreDue())!;
    // The earliest due first, and of each word what came due first (244).
    expect(more).toEqual({
      refs: two.slice(0, 10).map((key) => ref.item(key, "recognition")),
      left: 14,
    });
    expect((await doMore(kit)).flat()).toEqual(two);
    expect(await kit.services.moreDue()).toBeNull();
  });

  it("tomorrow's list has none of them that are not due, and its number follows", async () => {
    const tomorrow = async (lessons: number) => {
      const kit = await setup({ events: [dueCards(33)] });
      await finishDay(kit);
      const done = (await doMore(kit, { most: lessons })).flat();
      const due = await dueOf(kit);
      kit.clock.set(DAY1 + 5 * HOUR);
      const { plan } = (await kit.services.today())!;
      const listed = refsOf(plan, "c").map((id) => `card${Number(id) - 100}`);
      for (const key of listed) expect(due.get(key)).toBeLessThan(plan.dayEnd);
      expect(listed.filter((k) => done.includes(k) && due.get(k)! >= plan.dayEnd)).toEqual([]);
      const waiting = [...due].filter(([k, d]) => k?.startsWith("card") && d < plan.dayEnd).length;
      expect(listed.length + plan.spread).toBe(waiting);
      return waiting;
    };
    const [none, ten, all] = [await tomorrow(0), await tomorrow(1), await tomorrow(Infinity)];
    expect(ten).toBe(none - 10);
    expect(all).toBe(0);
  });

  it("leaving halfway keeps the answers, and the day stays done, also after a restart and a sync", async () => {
    const kit = await setup({ events: [dueCards(35)], deviceId: "a" });
    await finishDay(kit);
    const before = await progress(kit);
    const { refs } = (await kit.services.moreDue())!;
    const lesson = graded(await kit.services.startMoreDue());
    for (const e of lesson.slice(0, 4)) await answer(kit, e, false);
    expect(await progress(kit)).toEqual(before);
    const next = (await kit.services.moreDue())!;
    const answered = new Set(lesson.slice(0, 4).map((e) => e.key));
    const left = refs.filter((r) => !answered.has(`card${Number(r.slice(2)) - 100}`));
    expect(next.refs.slice(0, 6)).toEqual(left);
    expect(next.refs).toHaveLength(10);

    const restarted = await todaySetup({
      events: await eventsOf(kit),
      deviceId: "c",
      starter: [],
      settings: { minutesPerDay: 5 },
    });
    expect(await progress(restarted)).toEqual(before);
    expect(await restarted.services.moreDue()).toEqual(next);

    const other = await todaySetup({
      deviceId: "b",
      starter: [],
      settings: { minutesPerDay: 5 },
    });
    await sync(kit, other);
    expect(await progress(other)).toEqual(before);
    expect(await other.services.moreDue()).toEqual(next);
  });

  it("a word answered on the other device is not offered after a sync", async () => {
    const a = await setup({ events: [dueCards(35)], deviceId: "a" });
    const b = await todaySetup({ deviceId: "b", starter: [], settings: { minutesPerDay: 5 } });
    await sync(a, b);
    await finishDay(a);
    await sync(a, b);
    const said = (await a.services.moreDue())!;
    const [did] = await doMore(b, { most: 1 });
    await sync(a, b);
    // Also when the lesson starts without a new look.
    const lesson = graded(await a.services.startMoreDue()).map((e) => e.key);
    expect(lesson).toHaveLength(said.refs.length);
    expect(lesson.filter((k) => did!.includes(k))).toEqual([]);
    expect(await a.services.moreDue()).toEqual(await b.services.moreDue());
  });

  it("a word answered today by choice or on Review is not offered", async () => {
    const kit = await setup({ events: [dueCards(20)] });
    await finishDay(kit);
    const { refs } = (await kit.services.moreDue())!;
    const keyOf = (r: ItemRef) => `card${Number(r.slice(2)) - 100}`;
    await kit.services.answerReview(Number(refs[0]!.slice(2)), 1, 2000);
    const chosen = graded(await kit.services.startPractice({ keys: [keyOf(refs[1]!)], size: 1 }));
    await answer(kit, chosen[0]!);
    expect((await kit.services.moreDue())!.refs).not.toEqual(expect.arrayContaining([refs[0]]));
    expect((await kit.services.moreDue())!.refs).not.toContain(refs[1]);
  });

  it("a word marked, taken back, ignored or moved today is not offered", async () => {
    const kit = await setup({ events: [dueCards(20)] });
    await finishDay(kit);
    const before = (await kit.services.moreDue())!;
    const keyOf = (r: ItemRef) => `card${Number(r.slice(2)) - 100}`;
    const [known, back, ignored, moved] = before.refs as ItemRef[];
    kit.clock.set(AT_9 + HOUR);
    await kit.services.markKnown((await kit.services.inspectWord(keyOf(known!)))!);
    const taken = await kit.services.markKnown((await kit.services.inspectWord(keyOf(back!)))!);
    await kit.services.undoKnown!(taken.undo!);
    await kit.repo.append(stateSet(keyOf(ignored!), "ignored"));
    // As 0.4.x moves a card that was looked up.
    const id = Number(moved!.slice(2));
    const [card] = await kit.repo.nativeCardFacts("nl", [id]);
    const at = AT_9 + HOUR;
    await kit.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "reading",
      changes: [
        {
          cardId: id,
          due: { to: "now", at, days: 0, dayEnd: DAY1, lastReview: card!.schedule!.lastReview },
        },
      ],
    });
    const after = (await kit.services.moreDue())!;
    expect(after.refs.filter((r) => [known, back, ignored, moved].includes(r))).toEqual([]);
    expect(after.left).toBe(before.left - 4);
  });

  it("a mark or a moved card under a merged name is that of the word that stayed", async () => {
    const kit = await setup({
      events: [
        cards([
          { key: "fietsen", id: 7000, due: DAY0 - DAY },
          { key: "fiets", id: 7001, due: DAY0 - DAY },
        ]),
      ],
    });
    await joinWords(kit.repo, "fietsen", "fiets");
    const [went, stayed] = [...(await kit.repo.nativeWordsNow("nl"))][0]!;
    const movedSince = async (at: number, event: AppEvent) => {
      kit.clock.set(at);
      await kit.repo.append(event);
      return [...(await kit.repo.wordsMoved("nl", at, at + MIN))];
    };
    expect(await movedSince(AT_9 + HOUR, stateSet(went, "learning"))).toEqual([stayed]);
    for (const [i, cardId] of [7000, 7001].entries()) {
      const at = AT_9 + (2 + i) * HOUR;
      const due = { to: "now", at, days: 0, dayEnd: DAY1, lastReview: DAY0 - DAY } as const;
      const moved = await movedSince(at, {
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "reading",
        changes: [{ cardId, due }],
      });
      expect(moved).toEqual([stayed]);
    }
  });

  it("new words chosen by hand change nothing", async () => {
    const kit = await todaySetup({
      settings: { minutesPerDay: 5 },
      events: [...usedApp(), dueCards(20)],
    });
    await finishDay(kit);
    const before = await kit.services.moreDue();
    for (const e of graded(await kit.services.startMoreWords())) await answer(kit, e);
    expect(await kit.services.moreDue()).toEqual(before);
  });

  it("words that this device can't ask are not in it, and don't keep it from the end", async () => {
    const mute = Array.from({ length: 12 }, (_, i) => `stil${i}`);
    // Without a card: a word that has one is always a flashcard (300).
    const o = { events: [...dueItems(12, DAY0 - DAY, mute), dueCards(25)], practice: bare(mute) };
    const kit = await setup(o);
    const listed = await finishDay(kit);
    const { refs } = (await kit.services.moreDue())!;
    expect(refs.every((r) => r.startsWith("c:"))).toBe(true);
    const asked = (await doMore(kit)).flat();
    expect(asked.every((k) => k.startsWith("card"))).toBe(true);
    expect(await kit.services.moreDue()).toBeNull();
    // The words wait: another day or device can ask them.
    const waiting = (await kit.repo.practiceDue("nl")).filter((i) => i.due < DAY1);
    expect(listed.filter((k) => mute.includes(k))).toEqual([]);
    expect(waiting.map((i) => i.key).sort()).toEqual([...mute].sort());
  });

  it("the older lesson of more has words that only a voice can ask only when there is one", async () => {
    const mute = Array.from({ length: 12 }, (_, i) => `stil${i}`);
    const events = [withoutEnglish(mute, 700), dueCards(12)];
    const practice = { ...bare(mute), canHear: async () => true };
    for (const noVoice of [true, false]) {
      const kit = await setup({ events, practice });
      const listed = await finishDay(kit, { noVoice });
      expect(mute.some((k) => !listed.includes(k))).toBe(true);
      const asked: string[] = [];
      for (;;) {
        const lesson = graded(await kit.services.startMoreDue({ noVoice }));
        if (lesson.length === 0) break;
        for (const e of lesson) await answer(kit, e);
        asked.push(...lesson.map((e) => e.key));
      }
      expect(asked.some((k) => k.startsWith("stil"))).toBe(!noVoice);
      expect((await kit.services.moreDue()) === null).toBe(!noVoice);
    }
  });

  it("the look waits for the English that the server is asked about", async () => {
    const asked = Array.from({ length: 5 }, (_, i) => `vraag${i}`);
    const kit = await setup({
      // Due after the others, so the list has none of them.
      events: [dueCards(10, 100, DAY0 - 2 * DAY), ...dueItems(5, DAY0 - DAY, asked)],
      gloss: async (lemmas) => {
        await new Promise((done) => setTimeout(done, 20));
        return Object.fromEntries(
          lemmas.map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: null }]]),
        );
      },
    });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    expect((await kit.services.moreDue())!.refs).toHaveLength(5);
  });

  it("with ten words that can be asked here the look does not wait for the server", async () => {
    const asked = Array.from({ length: 5 }, (_, i) => `vraag${i}`);
    const questions: string[][] = [];
    const kit = await setup({
      // The words without English came due before the last ten.
      events: [
        dueCards(10, 100, DAY0 - 3 * DAY),
        ...dueItems(5, DAY0 - DAY, asked),
        cards(
          Array.from({ length: 10 }, (_, i) => ({
            key: `later${i}`,
            id: 300 + i,
            due: DAY0 - HOUR,
          })),
        ),
      ],
      practice: { canHear: async () => false },
      gloss: (lemmas) => {
        questions.push(lemmas);
        return new Promise(() => undefined);
      },
    });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    const more = (await kit.services.moreDue())!;
    expect(more.refs).toEqual(Array.from({ length: 10 }, (_, i) => `c:${300 + i}`));
    expect(more.left).toBe(15);
    // The server is asked about the others all the same.
    expect(questions.flat()).toEqual(expect.arrayContaining(asked));
  });

  it("a lesson that is not told about the voice goes by the last look", async () => {
    const mute = Array.from({ length: 4 }, (_, i) => `stil${i}`);
    const kit = await setup({
      events: [dueCards(14, 100, DAY0 - 2 * DAY), withoutEnglish(mute, 700)],
      practice: { ...bare(mute), canHear: async () => true },
    });
    await finishDay(kit, { noVoice: true });
    const lesson = graded(await kit.services.startMoreDue());
    expect(lesson).toHaveLength(4);
    expect(lesson.filter((e) => e.key.startsWith("stil"))).toEqual([]);
  });

  it.each<[string, TodayOptions, NonNullable<Kit["practice"]>]>([
    ["all on", {}, {}],
    ["four switches off", { off: [...ALL_SKILLS].filter((k) => k !== "listening") }, {}],
    ["all off", { off: [...ALL_SKILLS] }, {}],
    ["no Dutch voice", { noVoice: true }, { canHear: async () => false }],
    [
      "both, without the server",
      { noVoice: true, off: [...ALL_SKILLS].filter((k) => k !== "listening") },
      bare([]),
    ],
  ])("the number that is announced is asked: %s", async (_name, opts, practice) => {
    const kit = await setup({
      events: [dueCards(18), ...dueItems(14, DAY0 - 2 * DAY)],
      practice,
    });
    const listed = await finishDay(kit, opts);
    // `doMore` compares each lesson with its number.
    const lessons = (await doMore(kit, { opts })).flat();
    expect(new Set([...listed, ...lessons]).size).toBe(32);
    expect(listed.length + lessons.length).toBe(32);
  });

  it("a word the lesson finds nothing for makes place for the next, and is not offered again today", async () => {
    const kit = await setup({ events: [dueCards(30)] });
    await finishDay(kit);
    const { refs, left } = (await kit.services.moreDue())!;
    const make = kit.practice.lessonFromRefs;
    vi.spyOn(kit.practice, "lessonFromRefs").mockImplementation((of, plan, opts) =>
      make(
        of.filter((r) => r !== refs[0]),
        plan,
        opts,
      ),
    );
    const lesson = graded(await kit.services.startMoreDue());
    expect(lesson).toHaveLength(refs.length);
    expect(lesson.map((e) => e.key)).not.toContain(`card${Number(refs[0]!.slice(2)) - 100}`);
    for (const e of lesson) await answer(kit, e);
    expect((await kit.services.moreDue())!.refs).not.toContain(refs[0]);
    expect((await doMore(kit)).flat()).toHaveLength(left - 1 - refs.length);
    expect(await kit.services.moreDue()).toBeNull();
  });

  it("words that can be asked only after the look wait for the next one", async () => {
    const mute = Array.from({ length: 8 }, (_, i) => `stil${i}`);
    let there = false;
    const here = async (lemmas: string[]) => ({
      found: (await bare(there ? [] : mute).dictionaryHere!(lemmas)).found,
      pack: there,
    });
    const kit = await setup({
      // Due after the others, so the list has none of them.
      events: [dueCards(14), ...dueItems(8, DAY0, mute)],
      practice: { ...bare(mute), dictionaryHere: here, canHear: async () => false },
    });
    await finishDay(kit);
    const { refs } = (await kit.services.moreDue())!;
    expect(refs.length).toBeLessThan(10);
    there = true;
    const lesson = graded(await kit.services.startMoreDue());
    expect(lesson.map((e) => e.key).sort()).toEqual(
      refs.map((r) => `card${Number(r.slice(2)) - 100}`).sort(),
    );
    for (const e of lesson) await answer(kit, e);
    expect((await kit.services.moreDue())!.refs).toHaveLength(8);
  });

  it("a double tap starts one lesson", async () => {
    const kit = await setup({ events: [dueCards(35)] });
    await finishDay(kit);
    const built = kit.lessonsBuilt();
    const [one, two] = await Promise.all([
      kit.services.startMoreDue(),
      kit.services.startMoreDue(),
    ]);
    expect(two).toBe(one);
    expect(kit.lessonsBuilt()).toBe(built + 1);
    await answer(kit, graded(one)[0]!);
    expect(await kit.services.startMoreDue()).not.toBe(one);
  });

  it("a look builds no lesson and makes no list, and Today does not ask for it", async () => {
    const kit = await setup({ events: [dueCards(35)] });
    const moved = vi.spyOn(kit.repo, "wordsMoved");
    await finishDay(kit);
    expect(moved).not.toHaveBeenCalled();
    const built = kit.lessonsBuilt();
    await kit.services.moreDue();
    expect(kit.lessonsBuilt()).toBe(built);
    kit.clock.set(DAY1 + 5 * HOUR);
    expect(await kit.services.moreDue()).toBeNull();
    expect(await kit.repo.planAt("nl", DAY1 + 5 * HOUR)).toBeNull();
  });

  it("words in Anki: none", async () => {
    const kit = await setup({ profile: { mode: "connected" }, events: [dueCards(35)] });
    expect(await kit.services.moreDue()).toBeNull();
    expect(await kit.services.startMoreDue()).toEqual([]);
  });
});

/** Numbers under `n`, the same for the same seed (mulberry32). */
function random(seed: number) {
  let a = seed;
  return (n: number): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
const env = (name: string, otherwise: number) => Number(process.env[name] ?? otherwise);

/** `LEARNERS` and `DAYS` make it bigger, `FROM` starts at another seed. */
it.each(Array.from({ length: env("LEARNERS", 3) }, (_, i) => env("FROM", 1) + i))(
  "random days with more on some of them: learner %i",
  async (seed) => {
    const pick = random(seed);
    const mute = Array.from({ length: pick(4) }, (_, i) => `stil${i}`);
    const kit = await todaySetup({
      settings: { minutesPerDay: 5 },
      starter: [],
      events: [
        ...usedApp(),
        dueCards(8 + pick(20)),
        ...dueItems(pick(12), DAY0 - DAY),
        withoutEnglish(["stil"], 700),
        ...dueItems(mute.length, DAY0 - DAY, mute),
        saved(Array.from({ length: 6 + pick(10) }, (_, i) => `s${i}`)),
      ],
      practice: bare([...mute, "stil"]),
    });
    let day = DAY0;
    for (let d = 0; d < env("DAYS", 6); d++, day = nextStudyDayStart(day)) {
      if (pick(6) === 0) continue;
      kit.clock.set(day + 5 * HOUR);
      const { plan } = (await kit.services.today())!;
      const cardsOf = plan.steps.find((s) => s.kind === "words")?.items.length ?? 0;
      const seconds = cardsOf * plan.cardPace! + (itemsOf(plan).length - cardsOf) * plan.pace;
      // The number of sentences is rounded.
      expect(seconds).toBeLessThanOrEqual(plan.minutes * 60 + plan.pace / 2);
      expect(await kit.services.moreDue()).toBeNull();
      if (pick(8) === 0) continue;
      const right = () => pick(5) > 0;
      const asked = await finishDay(kit, {}, right);
      const size = await progress(kit);
      const most = [0, 1, Infinity][pick(3)]!;
      asked.push(...(await doMore(kit, { most, right })).flat());
      kit.clock.set(day + 5 * HOUR + MIN);
      expect(new Set(asked).size).toBe(asked.length);
      expect(await progress(kit)).toEqual(size);

      // Every due word was asked today, is still offered, or can't be asked here.
      const { dayEnd } = plan;
      const facts = await kit.repo.nativeCardFacts("nl");
      const withCard = new Set(facts.map((c) => c.key));
      const due = new Set([
        ...facts.flatMap((c) => (c.schedule!.due < dayEnd ? [c.key!] : [])),
        ...(await kit.repo.practiceDue("nl")).flatMap((i) =>
          i.due < dayEnd && !withCard.has(i.key) ? [i.key] : [],
        ),
      ]);
      expect(asked.filter((k) => due.has(k) && withCard.has(k))).toEqual([]);
      const open = [...due].filter((k) => !asked.includes(k));
      const more = await kit.services.moreDue();
      if (more) expect(more.left).toBe(open.length);
      else expect(open.filter((k) => !mute.includes(k))).toEqual([]);
    }
    const now = async (k: TodayKit) => ({
      cards: await k.repo.nativeCardFacts("nl"),
      items: await k.repo.practiceDue("nl"),
      more: await k.services.moreDue(),
    });
    const live = await now(kit);
    await kit.repo.rebuild();
    kit.dropCaches();
    expect(await now(kit)).toEqual(live);
    expect(studyDayStart(kit.clock.now())).toBeLessThan(day);
  },
  600_000,
);
