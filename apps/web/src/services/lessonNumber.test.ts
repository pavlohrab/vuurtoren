/**
 * The number that is announced is the number that is asked (Pavlo, 23 Dec: "it said 11
 * exercises, but ended after 6"), over made-up learners with real services.
 */
import {
  type DayPlan,
  type Exercise,
  type Rng,
  type Skill,
  UNGRADED,
  createRng,
  holdsLine,
  lessonHolds,
} from "@app/core";
import type { AppEvent } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { lessonCounts } from "../screens/lessonCounts.js";
import { initSession } from "../screens/practiceSession.js";
import type { TodayView } from "./types.js";
import { practicableTopics } from "./grammarLevels.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  MIN,
  type Kit,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  saved,
  scheduleDue,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

interface Learner {
  seed: number;
  /** No Dutch voice and no microphone. */
  silent: boolean;
  ai: boolean;
  /** Words in Anki. */
  anki: boolean;
  secondDevice: boolean;
  lessonSize: 5 | 10;
  minutes: 10 | 20 | 30;
  due: number;
  items: number;
  noSentence: number;
  noEnglish: number;
  /** Words with neither: only a voice can ask them. */
  neither: number;
  saved: number;
  wordless: number;
  marked: number;
  ignored: number;
  grammar: boolean;
  /** Usable sentences of each topic, where 40 are counted. */
  sentences: number;
  /** The language server is away until this many lessons are done. */
  offline: number;
  /** Words due in two or three skills while their card waits. */
  twoSkills: number;
  /** Words due in two skills without any card. */
  noCard: number;
  /** Words due on two cards, one of them in its learning steps. */
  twoCards: number;
  /** Words with two meanings, each due or new on its own. */
  twoMeanings: number;
  /** Words marked "I know it" that are due as well, as an exercise or on their card. */
  checkedAndDue: number;
}

const upTo = (rng: Rng, n: number) => Math.floor(rng() * (n + 1));
const pick = <T>(rng: Rng, of: readonly T[]) => of[upTo(rng, of.length - 1)]!;

function learner(seed: number): Learner {
  const rng = createRng(seed);
  const silent = seed % 3 === 0;
  return {
    seed,
    silent,
    ai: seed % 4 === 0,
    anki: seed % 11 === 10,
    secondDevice: seed % 5 === 2,
    lessonSize: pick(rng, [5, 10]),
    minutes: pick(rng, [10, 20, 30]),
    due: upTo(rng, 12),
    items: upTo(rng, 8),
    noSentence: upTo(rng, 3),
    noEnglish: upTo(rng, 3),
    neither: 0,
    saved: upTo(rng, 4),
    wordless: seed % 4 === 1 ? 1 + upTo(rng, 6) : 0,
    marked: seed % 2 ? upTo(rng, 3) : 0,
    ignored: upTo(rng, 2),
    grammar: seed % 3 !== 2,
    sentences: pick(rng, [0, 3, 5, 6, 40, 40]),
    offline: seed % 6 === 1 ? 1 + upTo(rng, 2) : 0,
    twoSkills: upTo(rng, 5),
    noCard: upTo(rng, 2),
    twoCards: upTo(rng, 2),
    twoMeanings: upTo(rng, 2),
    checkedAndDue: upTo(rng, 3),
  };
}

const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

/**
 * Words that stand on the list in more than one way. One answer to such a word can do them all, so
 * each of them has to be counted as often as it is asked.
 */
function manyWays(l: Learner): AppEvent[] {
  const at = DAY0 - DAY;
  const inSkills = (key: string, skills: readonly Skill[], last = at - 2 * DAY) =>
    skills.map((skill, i) => answered(key, last + i * MIN, { skill, due: at + i * MIN }));
  // A check waits only when the word was answered before its mark.
  const beforeMark = DAY0 - 60 * DAY;
  const known = (key: string): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state: "known",
  });
  // The starter words w1 and on have a card that waits, and so has a word saved after practice.
  const waiting = names("w", l.twoSkills).map((_, i) => (i % 3 === 2 ? `later${i}` : `w${i + 1}`));
  const checked = names("beide", l.checkedAndDue);
  return [
    ...waiting.flatMap((key, i) =>
      inSkills(key, i % 2 ? ["recall", "recognition"] : ["listening", "recognition", "recall"]),
    ),
    saved(
      waiting.filter((key) => key.startsWith("later")),
      5100,
    ),
    ...names("los", l.noCard).flatMap((key) => inSkills(key, ["recognition", "recall"])),
    cards(
      names("twee", l.twoCards).flatMap((key, i) =>
        [0, 1].map((n) => ({ key, id: 1000 + 10 * i + n, noteId: 990_000 + i, due: at + n * MIN })),
      ),
    ),
    ...names("twee", l.twoCards).map((_, i) => learningStep(1000 + 10 * i, at)),
    ...names("bank", l.twoMeanings).flatMap((key) => [
      ...inSkills(key, ["recall"]),
      ...inSkills(`${key}~bench`, ["recall", "recognition"]),
    ]),
    saved(
      names("bank", l.twoMeanings).map((key) => `${key}~bench`),
      5200,
    ),
    cards(
      checked.flatMap((key, i) =>
        i % 2 ? [{ key, id: 1100 + i, due: at, lastReview: beforeMark }] : [],
      ),
    ),
    ...checked.flatMap((key, i) =>
      i % 2 ? [] : inSkills(key, ["recall", "recognition"], beforeMark),
    ),
    ...checked.map(known),
  ];
}

/** The answer in Vuurtoren that leaves a card in its learning steps. */
function learningStep(cardId: number, due: number): AppEvent {
  const schedule = { ...scheduleDue(due, due - HOUR), state: 1 as const };
  return {
    type: "CardReviewed",
    lang: "nl",
    cardId,
    rating: 1,
    at: due - HOUR,
    durationMs: 3000,
    schedule,
  };
}

const TOPICS = [...practicableTopics("A1"), ...practicableTopics("A2")];

function setUp(l: Learner, o: Partial<Kit> = {}) {
  const noEnglish = (w: string) => w.startsWith("stom") || w.startsWith("niets");
  const noSentence = (w: string) => w.startsWith("kaal") || w.startsWith("niets");
  const starter = dueItems(l.items, DAY0 - DAY);
  const marked = names("weet", l.marked);
  const topics = (n: number) => (l.grammar ? Object.fromEntries(TOPICS.map((t) => [t, n])) : {});
  return todaySetup({
    profile: l.anki ? { mode: "connected" } : {},
    settings: { lessonSize: l.lessonSize, minutesPerDay: l.minutes },
    topicCounts: topics(40),
    topicSentences: topics(l.sentences),
    offline: l.offline > 0,
    events: [
      { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY },
      ...usedApp(),
      ...starter,
      ...dueItems(l.noSentence, DAY0 - DAY, names("kaal", l.noSentence)),
      ...dueItems(l.noEnglish, DAY0 - DAY, names("stom", l.noEnglish)),
      ...dueItems(l.neither, DAY0 - DAY, names("niets", l.neither)),
      dueCards(l.due),
      cards(names("x", l.wordless).map((_, i) => ({ key: null, id: 700 + i, due: DAY0 - DAY }))),
      saved(names("bewaard", l.saved)),
      cards(
        marked.map((key, i) => ({
          key,
          id: 900 + i,
          due: DAY0 + 90 * DAY,
          // Answered before the mark, which waits for its check.
          lastReview: DAY0 - 60 * DAY,
        })),
      ),
      ...marked.map((key) => ({
        type: "WordStateSet" as const,
        lang: "nl",
        key,
        state: "known" as const,
      })),
      ...manyWays(l),
    ],
    practice: {
      canHear: async () => !l.silent,
      canListen: async () => !l.silent,
      aiUse: { ready: () => l.ai } as never,
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas
            .filter((w) => !noEnglish(w))
            .map((w) => [w, [{ pos: "noun", glosses: [`${w}-en`], article: null }]]),
        ),
      data: {
        degraded: () => false,
        forms: async () => ({}),
        similar: async () => ({}),
        sentences: async (_l: string, lemmas: string[]) =>
          Object.fromEntries(
            lemmas
              .filter((w) => !noSentence(w))
              .map((w) => {
                // A word without English needs a sentence with no other word to learn.
                const [text, from] = noEnglish(w) ? [`${w}.`, 0] : [`Wij zien ${w} niet.`, 9];
                return [
                  w,
                  [
                    {
                      text,
                      translation: `We do not see ${w}.`,
                      target: [from, from + w.length],
                      source: "tatoeba",
                    },
                  ],
                ];
              }),
          ),
      } as unknown as PracticeData,
    },
    ...o,
  });
}

const graded = (xs: readonly Exercise[]) =>
  xs.filter((e) => !UNGRADED.has(e.kind) && !/-(again|more)$/.test(e.id));
const total = (h: ReturnType<typeof lessonHolds>) =>
  h.cards + h.newWords + h.exercises + h.checks + h.grammar;

/** A word of the list is ignored or marked known, between two lessons. */
async function changeAWord(kit: TodayKit, rng: Rng) {
  const plan = (await kit.services.today())!.plan;
  const keys = itemsOf(plan).flatMap((r) =>
    /^[xnk]:/.test(r) ? r.slice(2).split("\u0000")[0]! : [],
  );
  if (keys.length === 0 || rng() < 0.5) return;
  await kit.repo.append({
    type: "WordStateSet",
    lang: "nl",
    key: pick(rng, keys),
    state: rng() < 0.5 ? "ignored" : "known",
  });
  kit.practice.invalidate();
}

/** A card of the list is answered on Review: the day has one item less to do. */
async function answerOnReview(kit: TodayKit, line: string) {
  const { plan, open } = (await kit.today.reviewPlan())!;
  const card = open.find((r) => r.startsWith("c:"));
  if (!card) return "";
  const before = (await kit.services.today())!.progress;
  await kit.services.answerReview(Number(card.slice(2)), 3, 2000);
  expect((await kit.services.today())!, `${line}, then ${card} on Review`).toMatchObject({
    plan,
    progress: { total: before.total, left: before.left - 1 },
  });
  return card;
}

/** The cards without a word on the list (their ids are 700 and on). */
const wordlessOf = (plan: DayPlan) => itemsOf(plan).filter((r) => /^c:7\d\d$/.test(r));

/** What Today says once it knows it: until then it gives no number for a grammar lesson. */
async function told(kit: TodayKit, line: string): Promise<TodayView> {
  const first = (await kit.services.today())!;
  first.plan.steps.forEach((s) => expect(s.items.length, line).toBeGreaterThan(0));
  const unsaid = first.next !== null && "left" in first.next && first.next.left === null;
  expect(first.holds.includes(null) || unsaid, line).toBe(first.counting);
  if (!first.counting) return first;
  await kit.services.todayCounted();
  const view = (await kit.services.today())!;
  expect([view.counting, view.holds.includes(null)], line).toEqual([false, false]);
  return view;
}

/** Every lesson of the day, from the first Start to the last. */
async function theDay(l: Learner, kit: TodayKit, other?: TodayKit) {
  const rng = createRng(l.seed + 1000);
  const where = `learner ${l.seed}`;
  let done = 0;
  const reviewed = new Set<string>();
  for (;;) {
    if (done) await changeAWord(kit, rng);
    // Every other lesson of two devices is done on the second one.
    let on = kit;
    if (other) {
      await sync(kit, other);
      if (done % 2) on = other;
    }
    for (let i = 0; i < l.ignored && !done; i++) await changeAWord(on, rng);
    // The server comes back, and a minute later it is asked again.
    on.server.offline = done < l.offline;
    on.clock.set(on.clock.now() + 2 * MIN);
    let view = await told(on, where);
    // Without another look Start opens what this one said, whatever is made since.
    await on.services.todayCounted();
    if (rng() < 0.5) view = await told(on, where);
    expect(view.holds, where).toHaveLength(view.progress.lessons);
    const start = await on.services.startToday(l.ai ? { aiSentences: true } : {});
    if (!start) {
      // What is left waits on Review: the day says how many, and ends there.
      const cards = wordlessOf(view.plan).filter((r) => !reviewed.has(r));
      expect(view.next, where).toEqual(cards.length ? { review: cards.length } : null);
      expect(view.progress, where).toMatchObject({ left: cards.length, lessonsLeft: 0 });
      for (const r of cards) await on.services.answerReview(Number(r.slice(2)), 3, 2000);
      const end = (await on.services.today())!;
      expect([end.next, end.progress.left, end.progress.finished], where).toEqual([null, 0, true]);
      break;
    }
    const at = start.lesson.index - 1;
    const holds = view.holds[at]!;
    const asked = graded(start.exercises);
    const line = `${where}, lesson ${at + 1}: ${holdsLine(holds)}`;
    expect(view.next, line).toMatchObject({ index: at + 1, left: asked.length });
    expect(start.before.done + asked.length, line).toBe(total(holds));
    // The counts of the lesson's screen say the same.
    const counts = lessonCounts(initSession(start.exercises, undefined, start.before));
    expect([counts.total, counts.answered], line).toEqual([total(holds), start.before.done]);
    // Now and then a lesson is left halfway: the next Start goes on with the rest of it.
    const chosen = rng() < 0.3 ? asked.slice(0, Math.ceil(asked.length / 2)) : asked;
    for (const e of chosen) {
      const right = rng() > 0.2;
      await answer(on, e, right);
      // A miss comes back later in the lesson and counts for nothing.
      const again = right ? null : await on.practice.comeBack(e);
      if (again) await answer(on, again, rng() > 0.2);
    }
    const after = (await on.services.today())!;
    // A grammar lesson that the server gives back since that look is new in the day.
    const back = after.progress.total - view.progress.total;
    expect(l.offline ? Math.min(back, 0) : back, line).toBe(0);
    expect(view.progress.left + back - after.progress.left, line).toBe(chosen.length);
    if (!back) expect(total(after.holds[at]!), line).toBe(total(holds));
    if (rng() < 0.3) reviewed.add(await answerOnReview(on, line));
    if (++done > 40) throw new Error(`${where}: the day does not end`);
  }
  return done;
}

async function run(l: Learner) {
  const kit = await setUp(l);
  if (l.anki) {
    expect([await kit.services.today(), await kit.services.startToday()]).toEqual([null, null]);
    return 0;
  }
  if (!l.secondDevice) return theDay(l, kit);
  const other = await setUp(l, { deviceId: "e", events: [], starter: [] });
  await sync(kit, other);
  other.clock.set(AT_9 + MIN);
  return theDay(l, kit, other);
}

describe("the number that is announced is the number that is asked", () => {
  it.each(Array.from({ length: 36 }, (_, i) => i))(
    "learner %i",
    async (seed) => {
      await run(learner(seed));
    },
    60_000,
  );

  // Which words can be asked is decided in Task 36 of the plan of Today. Until then a word that
  // no exercise can be made for is only found when its lesson is made, after it was announced.
  it.fails("a word without English and without a sentence, and no voice", async () => {
    await run({ ...learner(3), silent: true, neither: 2, anki: false });
  });
});
