/**
 * The number that is announced is the number that is asked, over made-up learners with real
 * services.
 */
import {
  ALL_SKILLS,
  type DayPlan,
  type Exercise,
  type ItemRef,
  type Rng,
  type Skill,
  UNGRADED,
  createRng,
  holdsLine,
  isDone,
  lessonHolds,
  parseRef,
} from "@app/core";
import type { AppEvent, SqlDriver } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { countLine } from "../todayText.js";
import { lessonCounts } from "../screens/lessonCounts.js";
import { initSession } from "../screens/practiceSession.js";
import type { LivePracticeDeps } from "./livePractice.js";
import type { TodayView } from "./types.js";
import { practicableTopics } from "./grammarLevels.js";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  bare,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  joinWords,
  saved,
  scheduleDue,
  stateSet,
  storyText,
  sync,
  todaySetup,
  usedApp,
  waited,
  withoutEnglish,
  startAny,
  cardOf,
  playCards,
  reviewed,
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
  /** Cards of words with neither: without a voice they wait on Review. */
  emptyCards: number;
  saved: number;
  /** Saved words that are on the list of the level. */
  savedLevel: number;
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
  /** The only skill that is switched on. */
  only?: Skill;
  /** The screen found no Dutch voice, whatever the device says. */
  noVoice?: true;
  /** The dictionary is on the server only: a word has English once the server said it. */
  noPack?: true;
  /** Each answer of the server takes some milliseconds. */
  slow?: true;
  /** The sentences of the topics are counted after the first look, and the list is made again. */
  countedLater?: true;
  /** The flashcards and the lesson take turns. */
  rounds?: true;
  /** Fresh sentences of each topic at the time of the list, where 40 are counted without it. */
  fresh?: number;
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
    neither: seed % 4,
    emptyCards: seed % 5 === 3 ? 2 : 0,
    saved: upTo(rng, 4),
    savedLevel: seed % 7,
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

async function setUp(l: Learner, o: Partial<Kit> = {}) {
  let kit: TodayKit | null = null;
  /** What the server says, when it is there. */
  const ask = async <T>(answer: () => T | Promise<T>): Promise<T> => {
    if (l.slow) await new Promise((done) => setTimeout(done, 5));
    if (kit?.server.offline ?? l.offline > 0) throw new Error("away");
    return answer();
  };
  const noEnglish = (w: string) => w.startsWith("stom") || w.startsWith("niets");
  const noSentence = (w: string) => w.startsWith("kaal") || w.startsWith("niets");
  const starter = dueItems(l.items, DAY0 - DAY);
  const marked = names("weet", l.marked);
  const english: LivePracticeDeps["dictionary"] = async (lemmas) =>
    Object.fromEntries(
      lemmas
        .filter((w) => !noEnglish(w))
        .map((w) => [w, [{ pos: "noun", glosses: [`${w}-en`], article: null }]]),
    );
  const topics = (n: number) => (l.grammar ? Object.fromEntries(TOPICS.map((t) => [t, n])) : {});
  kit = await todaySetup({
    profile: l.anki ? { mode: "connected" } : {},
    settings: { lessonSize: l.lessonSize, minutesPerDay: l.minutes, mixRounds: l.rounds ?? false },
    ...(l.countedLater ? { serverCounts: topics(40) } : { topicCounts: topics(l.fresh ?? 40) }),
    topicSentences: topics(l.sentences),
    offline: l.offline > 0,
    ...(l.noPack ? { gloss: (lemmas) => ask(() => english(lemmas)) } : {}),
    events: [
      { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY },
      ...usedApp(),
      ...starter,
      ...dueItems(l.noSentence, DAY0 - DAY, names("kaal", l.noSentence)),
      ...dueItems(l.noEnglish, DAY0 - DAY, names("stom", l.noEnglish)),
      ...dueItems(l.neither, DAY0 - DAY, names("niets", l.neither)),
      dueCards(l.due),
      cards(names("x", l.wordless).map((_, i) => ({ key: null, id: 700 + i, due: DAY0 - DAY }))),
      withoutEnglish(names("nietskaart", l.emptyCards), 750),
      saved(names("bewaard", l.saved)),
      saved(
        names("w", l.savedLevel).map((_, i) => `w${100 + i}`),
        5300,
      ),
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
      ...(l.noPack
        ? {}
        : {
            dictionary: english,
            dictionaryHere: async (lemmas) => ({ found: await english(lemmas), pack: true }),
          }),
      data: {
        degraded: () => kit?.server.offline ?? l.offline > 0,
        forms: async () => ({}),
        similar: async () => ({}),
        sentences: async (_l: string, lemmas: string[]) =>
          ask(() =>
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
          ).catch(() => ({})),
      } as unknown as PracticeData,
    },
    ...o,
  });
  return kit;
}

/** The most grammar steps that a list of these learners had. */
let mostTopics = 0;
let mostRounds = 0;
/** The server stays away for the whole day. */
const NEVER = 99;
const graded = (xs: readonly Exercise[]) =>
  xs.filter((e) => !UNGRADED.has(e.kind) && !/-(again|more)$/.test(e.id));
const total = (h: ReturnType<typeof lessonHolds>) =>
  h.cards + h.newWords + h.exercises + h.checks + h.grammar + (h.sentences ?? 0);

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

const isPlace = (r: string) => r.startsWith("s:");

/** The items in the parts that are done without an answer: words ignored or marked since. */
async function goneOf(kit: TodayKit, { plan }: TodayView): Promise<number> {
  const { repo, today } = kit;
  const { done, out } = await today.openFacts("nl", plan);
  const given = await repo.answersBetween("nl", plan.day, plan.dayEnd);
  const cards = new Set((await repo.cardAnswers("nl", plan.day, plan.dayEnd)).map((r) => r.cardId));
  const words = await repo.nativeCardFacts("nl", [...cards]);
  const keys = new Set(words.flatMap((c) => c.key ?? []));
  const refs = new Set(given.flatMap((a) => a.planRefs ?? []));
  const answered = (r: ItemRef) => {
    const p = parseRef(r);
    return p.type === "c" ? cards.has(p.cardId) : "key" in p ? keys.has(p.key) : refs.has(r);
  };
  const none = today.notAskedOn(plan.day);
  return [...new Set(itemsOf(plan))].filter(
    (r) => isDone(r, done) && !answered(r) && !out.has(r) && !none.has(r),
  ).length;
}

/** The parts add up to the day's count, and each says what it holds. */
async function partsAddUp(kit: TodayKit, view: TodayView, line: string) {
  const { parts, holds, progress } = view;
  const head = Number(/(\d+)(?: done| to practice today)$/.exec(countLine(view)!)![1]);
  expect(
    parts.reduce((n, p) => n + p.total, 0),
    line,
  ).toBe(head);
  expect(parts.reduce((n, p) => n + p.total - p.done, 0)).toBe(progress.left);
  // A word that was ignored or marked since is in the count as done, and in what no part holds.
  holds.forEach((h, i) => expect(total(h!), line).toBeLessThanOrEqual(parts[i]!.total));
  const held = holds.reduce((n, h) => n + total(h!), 0);
  expect(held - progress.left, line).toBeGreaterThanOrEqual(0);
  expect(head - held, line).toBe(await goneOf(kit, view));
  expect(view.lessonSteps, line).toHaveLength(parts.length);
  mostTopics = Math.max(mostTopics, view.plan.steps.filter((s) => s.kind === "grammar").length);
  mostRounds = Math.max(mostRounds, ...parts.map((p) => p.round ?? 0));
}

/** What Today says once it knows it: until then it gives no number for a grammar lesson. */
async function told(kit: TodayKit, l: Learner, line: string): Promise<TodayView> {
  const opts = l.noVoice ? { noVoice: true } : {};
  const first = (await kit.services.today(opts))!;
  first.plan.steps.forEach((s) => expect(s.items.length, line).toBeGreaterThan(0));
  const unsaid = first.next !== null && "left" in first.next && first.next.left === null;
  expect(first.holds.includes(null) || unsaid, line).toBe(first.counting);
  if (!first.counting) {
    await partsAddUp(kit, first, line);
    return first;
  }
  await kit.services.todayCounted();
  const view = (await kit.services.today(opts))!;
  expect([view.counting, view.holds.includes(null)], line).toEqual([false, false]);
  await partsAddUp(kit, view, line);
  return view;
}

/** Every part of the day, as Continue opens them. */
async function theDay(l: Learner, kit: TodayKit, other?: TodayKit) {
  const rng = createRng(l.seed + 1000);
  const where = `learner ${l.seed}`;
  let done = 0;
  /** The words, the grammar or the English can grow when the server says more. */
  const grows = l.offline > 0 || l.noPack === true;
  const opts = {
    ...(l.ai ? { aiSentences: true } : {}),
    ...(l.noVoice ? { noVoice: true } : {}),
    ...(l.only ? { off: ALL_SKILLS.filter((s) => s !== l.only) } : {}),
  };
  const cardsOpen = (v: TodayView) => v.parts.some((p) => p.kind === "cards" && p.done < p.total);
  for (;;) {
    if (done) await changeAWord(kit, rng);
    // Every other part of two devices is done on the second one.
    let on = kit;
    if (other) {
      await sync(kit, other);
      if (done % 2) on = other;
    }
    for (let i = 0; i < l.ignored && !done; i++) await changeAWord(on, rng);
    // The server comes back, and a minute later it is asked again.
    on.server.offline = done < l.offline;
    on.clock.set(on.clock.now() + 2 * MIN);
    let view = await told(on, l, where);
    // Without another look Start opens what this one said, whatever is made since.
    await on.services.todayCounted();
    if (rng() < 0.5) view = await told(on, l, where);
    expect(view.holds, where).toHaveLength(view.progress.lessons);
    // A sync between the look and Start changes nothing of what was said.
    if (other) await sync(kit, other);
    if (++done > 60) throw new Error(`${where}: the day does not end`);
    const { next } = view;
    if (next && "review" in next) {
      // Continue goes to Review: the lesson opens after its flashcards.
      expect(await on.services.startToday(opts), where).toBeNull();
      const line = `${where}, ${next.review} flashcards`;
      const { open } = (await on.today.reviewPlan({ part: true }))!;
      const asked = [];
      for (const r of open) if (await cardOf(on, r)) asked.push(r);
      expect(grows ? Math.min(asked.length, next.review) : asked.length, line).toBe(next.review);
      const chosen = rng() < 0.3 ? asked.slice(0, Math.ceil(asked.length / 2)) : asked;
      const words = new Set<number>();
      for (const r of chosen) words.add((await cardOf(on, r))!.id);
      for (const id of words) await on.services.answerReview(id, rng() > 0.2 ? 3 : 1, 2000);
      if (other) await sync(kit, other);
      const after = await told(on, l, line);
      const back = after.progress.total - view.progress.total;
      const places = (v: TodayView) => v.holds.reduce((n, h) => n + (h!.sentences ?? 0), 0);
      // The places without a word leave the day with its last flashcard, and only then.
      if (cardsOpen(after)) expect(grows ? Math.min(back, 0) : back, line).toBe(0);
      else if (grows) expect(back, line).toBeGreaterThanOrEqual(places(after) - places(view));
      else expect(back, line).toBe(places(after) - places(view));
      expect(view.progress.left + back - after.progress.left, line).toBe(chosen.length);
      continue;
    }
    const placesOut = () => [...on.today.notAskedOn(view.plan.day)].filter(isPlace).length;
    const outBefore = placesOut();
    const start = await on.services.startToday(opts);
    if (!start) {
      if (next) {
        // Only places for sentences are left, and the server is away: they wait for it (S28).
        expect(on.server.offline, where).toBe(true);
        expect(view.progress, where).toMatchObject({ finished: false, left: next.left });
        expect(next.left, where).toBe(view.holds[next.index - 1]!.sentences);
        if (l.offline < NEVER) continue;
      } else {
        expect([view.progress.left, view.progress.lessonsLeft], where).toEqual([0, 0]);
        expect(view.progress.finished, where).toBe(true);
      }
      break;
    }
    const at = start.lesson.index - 1;
    const holds = view.holds[at]!;
    const asked = graded(start.exercises);
    const line = `${where}, part ${at + 1}: ${holdsLine(holds)}`;
    expect(next, line).toMatchObject({ index: at + 1 });
    // The end of a lesson tells by this whether the study day turned under it.
    expect(start.day, line).toBe(view.plan.day);
    // A place for a sentence that no word had one for: it leaves the day at Start.
    const left = (next as { left: number }).left - asked.length;
    expect(left, line).toBeGreaterThanOrEqual(0);
    expect(left, line).toBeLessThanOrEqual(holds.sentences ?? 0);
    // Exactly those places are left out from here on.
    if (!grows) expect(placesOut() - outBefore, line).toBe(left);
    expect(start.before.done + asked.length + left, line).toBe(total(holds));
    // The counts of the lesson's screen say the same.
    const counts = lessonCounts(initSession(start.exercises, undefined, start.before));
    expect([counts.total, counts.answered], line).toEqual([total(holds) - left, start.before.done]);
    expect(new Set(asked.flatMap((e) => (e.fromTopic ? [] : [e.key]))).size, line).toBe(
      asked.filter((e) => !e.fromTopic).length,
    );
    // Now and then a lesson is left halfway: the next Start goes on with the rest of it.
    const chosen = rng() < 0.3 ? asked.slice(0, Math.ceil(asked.length / 2)) : asked;
    for (const e of chosen) {
      const right = rng() > 0.2;
      await answer(on, e, right);
      // A miss comes back later in the lesson and counts for nothing.
      const again = right ? null : await on.practice.comeBack(e);
      if (again) await answer(on, again, rng() > 0.2);
    }
    if (other) await sync(kit, other);
    const after = await told(on, l, line);
    // What the server gives since that look is new in the day: a grammar lesson, or English.
    const back = after.progress.total - view.progress.total;
    if (grows) expect(back, line).toBeGreaterThanOrEqual(-left);
    else expect(left + back, line).toBe(0);
    expect(view.progress.left + back - after.progress.left, line).toBe(chosen.length);
  }
}

async function run(l: Learner) {
  const kit = await setUp(l);
  if (l.anki) {
    expect([await kit.services.today(), await startAny(kit)]).toEqual([null, null]);
    return;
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

  it("a word without English and without a sentence, and no voice", async () => {
    await run({ ...learner(3), silent: true, neither: 2, anki: false });
  });

  const seeds = Array.from({ length: 8 }, (_, i) => 100 + i);
  const conditions: [string, (seed: number) => Partial<Learner>][] = [
    ["with four switches off", (seed) => ({ only: ALL_SKILLS[seed % ALL_SKILLS.length]! })],
    ["without a voice", (seed) => (seed % 2 ? { silent: true } : { silent: false, noVoice: true })],
    ["with the server away", (seed) => ({ offline: NEVER, ...(seed % 2 ? { noPack: true } : {}) })],
    ["with a slow server", () => ({ slow: true, noPack: true })],
    [
      "with a server that comes back halfway",
      (seed) => ({ offline: 1 + (seed % 2), noPack: true }),
    ],
    [
      "with a list that is made again",
      (seed) => ({
        countedLater: true,
        grammar: true,
        ...(seed % 3 ? {} : { slow: true, noPack: true }),
      }),
    ],
    [
      "with two topics or more in a day",
      (seed) => ({ minutes: 30, grammar: true, fresh: 5 + (seed % 2), sentences: 5 + (seed % 3) }),
    ],
    ["in rounds", (seed) => ({ minutes: 30, due: 30 + seed, rounds: true, grammar: true })],
    [
      "in rounds, with a server that comes back halfway",
      (seed) => ({ minutes: 30, due: 30 + seed, rounds: true, offline: 1 + (seed % 3) }),
    ],
    [
      "with all of it",
      (seed) => ({
        countedLater: true,
        grammar: true,
        slow: true,
        noPack: true,
        silent: true,
        offline: seed % 3,
        only: ALL_SKILLS[seed % ALL_SKILLS.length]!,
      }),
    ],
  ];
  describe.each(conditions)("%s", (_name, of) => {
    it.each(seeds)(
      "learner %i",
      async (seed) => {
        await run({ ...learner(seed), anki: false, ...of(seed) });
      },
      60_000,
    );
  });
});

it("some of these days had two topics, and some had rounds", () =>
  expect([mostTopics > 1, mostRounds > 1]).toEqual([true, true]));

describe("what Today said and what Start asks", () => {
  const doneDays = async (kit: TodayKit) =>
    (await kit.repo.doneDays("nl")).filter((day) => day === DAY0);
  /** Six due words, of which the last two have no English and no sentence. */
  const six = ["een", "twee", "drie", "vier", "leeg0", "leeg1"];
  const empty = ["leeg0", "leeg1"];
  const events = [...usedApp(), ...dueItems(6, DAY0 - DAY, six)];
  const setup = (o: Partial<Kit> = {}) =>
    todaySetup({ starter: [], events, ...o, practice: { ...bare(empty), ...o.practice } });
  const look = async (kit: TodayKit, opts = {}) => (await kit.services.today(opts))!;

  it("a word that nothing here can ask is in no number, and the day ends without it", async () => {
    const kit = await setup();
    const v = await look(kit);
    expect(v.progress).toMatchObject({ total: 4, left: 4, lessons: 1, lessonsLeft: 1 });
    expect(v.progress.steps[0]).toMatchObject({ total: 4 });
    expect([total(v.holds[0]!), v.next]).toEqual([4, { review: 4 }]);
    expect(await playCards(kit)).toEqual(six.slice(0, 4));
    expect((await look(kit)).progress).toMatchObject({ total: 4, done: 4, finished: true });
    expect(await startAny(kit)).toBeNull();
  });

  it("a voice changes no number: a flashcard needs none", async () => {
    const kit = await setup({ practice: { canHear: async () => true } });
    expect((await look(kit)).next).toEqual({ review: 4 });
    expect((await look(kit, { noVoice: true })).next).toEqual({ review: 4 });
  });

  it("a card whose word has no English is a flashcard like the others", async () => {
    const kit = await setup({
      events: [
        ...usedApp(),
        ...dueItems(2, DAY0 - DAY, ["een", "twee"]),
        withoutEnglish(["leeg0"], 100),
      ],
    });
    const v = await look(kit);
    expect(v.progress).toMatchObject({ total: 3, lessons: 1 });
    expect(v.next).toEqual({ review: 3 });
    // Another card of the word changes nothing.
    await kit.repo.append(cards([{ key: "leeg0", id: 101 }]));
    expect((await look(kit)).next).toEqual({ review: 3 });
    expect(await playCards(kit)).toHaveLength(3);
    expect((await look(kit)).progress).toMatchObject({ total: 3, finished: true });
  });

  it("the flashcards need no lesson: one that finds nothing does not hold the day", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), ...dueItems(2, DAY0 - DAY), dueCards(2)],
      deps: { practice: { lessonFromRefs: async () => [], freshCount: async () => 0 } },
    });
    expect((await look(kit)).next).toEqual({ review: 4 });
    expect(await kit.services.startToday()).toBeNull();
    expect((await look(kit)).next).toEqual({ review: 4 });
    expect(await playCards(kit)).toHaveLength(4);
    expect((await look(kit)).progress).toMatchObject({ total: 4, finished: true });
  });

  it("two words that became one are one item in what is said and in what is done", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        ...dueItems(3, DAY0 - DAY),
        cards(["fiets", "fietsen"].map((key, i) => ({ key, id: 1 + i, due: DAY0 - DAY }))),
      ],
    });
    expect((await look(kit)).progress).toMatchObject({ total: 5, left: 5 });
    await joinWords(kit.repo, "fiets", "fietsen");
    kit.dropCaches();
    const v = await look(kit);
    expect([v.progress.total, v.progress.left, v.next, total(v.holds[0]!)]).toEqual([
      4,
      4,
      { review: 4 },
      4,
    ]);
    const { open } = (await kit.today.reviewPlan({ part: true }))!;
    expect(open).toHaveLength(4);
    for (const [i, ref] of open.entries()) {
      await kit.services.answerReview((await cardOf(kit, ref))!.id, 3, 2000);
      expect((await look(kit)).progress).toMatchObject({ total: 4, done: i + 1 });
    }
    expect((await look(kit)).progress.finished).toBe(true);
    expect((await kit.today.listNow())!.total).toBe(4);
  });

  it.each([
    ["the first words", 0],
    ["the last words", 9],
  ])("a new word that joins a card of %s counts once", async (_where, at) => {
    const words = Array.from({ length: 9 }, (_, i) => `woord${i}`);
    words.splice(at, 0, "fiets");
    const kit = await todaySetup({
      starter: [],
      settings: { lessonSize: 5 },
      events: [
        ...usedApp(),
        cards(words.map((key, i) => ({ key, id: 1 + i, due: DAY0 - DAY + i * MIN }))),
        saved(["fietsen", "nieuw0", "nieuw1", "nieuw2", "nieuw3"]),
      ],
    });
    const before = await look(kit);
    expect(before.progress).toMatchObject({ total: 15, done: 0, lessons: 1 });
    expect(itemsOf(before.plan)).toContain("n:fietsen");
    await joinWords(kit.repo, "fiets", "fietsen");
    kit.dropCaches();
    const v = await look(kit);
    expect(v.progress).toMatchObject({ total: 14, done: 0, left: 14, lessons: 1 });
    expect(v.holds.map((h) => total(h!))).toEqual([14]);
    expect((await kit.today.listNow())!.total).toBe(14);
    expect(v.next).toEqual({ review: 14 });
    const { open } = (await kit.today.reviewPlan({ part: true }))!;
    expect(open).toHaveLength(14);
    for (const [i, ref] of open.entries()) {
      await kit.services.answerReview((await cardOf(kit, ref))!.id, 3, 2000);
      expect((await look(kit)).progress).toMatchObject({ total: 14, done: i + 1 });
    }
    expect((await look(kit)).progress.finished).toBe(true);
    expect((await kit.today.listNow())!.finished).toBe(true);
  });

  it("a word without English and without a card is in no number, also when a story has a form of it", async () => {
    const nothing = { mooi: [{ pos: "adj", glosses: [], article: null }] };
    const token = {
      i: 0,
      text: "mooie",
      lemma: "mooi",
      alt_lemmas: [],
      pos: "ADJ",
      morph: "Degree=Pos",
      dep: "",
      head: 0,
      sent: 0,
      start: 0,
      end: 5,
      is_word: true,
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: 4,
    };
    const before = (days: readonly number[], o: Parameters<typeof answered>[2]) =>
      days.map((d) => answered("mooi", DAY0 - d * DAY, { due: DAY0 - DAY, ...o }));
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        ...before([9, 7, 5], { skill: "recognition", kind: "meaning-choice" }),
        ...before([8, 6, 4], { skill: "recall" }),
        ...storyText("t1", "Een fiets."),
      ],
      practice: {
        ...bare(["mooi"]),
        dictionary: async () => nothing,
        dictionaryHere: async () => ({ found: nothing, pack: true }),
        storyTokens: async () => [[token, { ...token, i: 1, start: 6, end: 11 }]],
      },
    });
    const left: number[] = [];
    for (let i = 0; i < 3; i++) left.push((await look(kit)).progress.left);
    expect(left).toEqual([0, 0, 0]);
  });

  it("a lesson size that was changed since the look waits for the next one", async () => {
    const words = Array.from({ length: 10 }, (_, i) => `klaar${i}`);
    const day = { day: DAY0, dayEnd: DAY0 + DAY };
    const plan: DayPlan = {
      ...{ ...day, stop: "A1", minutes: 20, pace: 30, cardPace: 9, lessonSize: 10 },
      steps: [
        { kind: "words", items: ["c:50"] },
        { kind: "sentences", items: Array.from({ length: 10 }, (_, i) => `s:${i}`) },
      ],
      ...{ spread: 0, grammarSaved: 0 },
    };
    const kit = await todaySetup({
      starter: [],
      events: [
        { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY },
        ...usedApp(),
        ...["wij", "zien", "niet"].map((key) => stateSet(key, "known")),
        cards([{ key: "vandaag", id: 50, due: DAY0 - DAY }]),
        cards(
          words.map((key, i) => ({
            key,
            id: 1 + i,
            due: DAY0 + 9 * DAY,
            lastReview: DAY0 - 20 * DAY,
          })),
        ),
        ...words.flatMap((_, i) => [9, 5].map((ago) => reviewed(1 + i, DAY0 - ago * DAY))),
        { type: "TodayPlanned", lang: "nl", ...day, plan },
      ],
    });
    await look(kit);
    await playCards(kit);
    expect((await look(kit)).next).toMatchObject({ of: 2, left: 10 });
    await kit.services.saveSettings({ lessonSize: 5, minutesPerDay: 5 });
    const { lesson, exercises } = (await kit.services.startToday())!;
    expect([lesson.of, graded(exercises).length]).toEqual([2, 10]);
    expect((await look(kit)).next).toMatchObject({ of: 3, left: 5 });
  });

  describe("without a pack, while the server is asked for the English", () => {
    /** The English of `leeg0` comes when `say` is called, or the question fails. */
    const asking = async (own = events, o: Partial<Kit> = {}) => {
      const found = { ...(await bare(empty).dictionary!(six)) };
      let end: (() => void) | undefined;
      const searchDictionary = vi.fn(
        () =>
          new Promise<never>((_done, fail) => {
            end = () => fail(new Error("away"));
          }),
      );
      const kit = await setup({
        ...o,
        events: own,
        practice: { searchDictionary, dictionaryHere: async () => ({ found, pack: false }) },
      });
      const say = () => {
        Object.assign(found, { leeg0: [{ pos: "noun", glosses: ["empty"], article: null }] });
        end!();
      };
      return { kit, searchDictionary, say, fail: () => end!() };
    };

    it("no number is said, the day is not done, and then it is the number of the lesson", async () => {
      const { kit, say } = await asking();
      const v = await look(kit);
      expect([v.counting, v.holds, v.next]).toEqual([true, [null], { review: 6 }]);
      // Review does not wait for it.
      expect(await playCards(kit)).toHaveLength(4);
      const after = await look(kit);
      expect([after.counting, after.progress.finished]).toEqual([true, false]);
      expect((await kit.services.todayCounts()).counts).toBe(false);
      await kit.today.reviewPlan();
      const counted = kit.services.todayCounted();
      say();
      await counted;
      expect(await doneDays(kit)).toEqual([]);
      const next = await look(kit);
      expect([next.counting, next.progress.total, next.next]).toEqual([false, 5, { review: 1 }]);
      expect(await playCards(kit)).toEqual(["leeg0"]);
    });

    it("Review waits for it when nothing else can be asked", async () => {
      const { kit, say } = await asking([...usedApp(), ...dueItems(2, DAY0 - DAY, empty)]);
      expect((await look(kit)).next).toEqual({ review: 2 });
      const queue = kit.services.reviewQueue();
      setTimeout(say, 50);
      expect((await queue).cards.map((c) => c.word)).toEqual(["leeg0"]);
    });

    it.each([true, false])(
      "Start waits for it when no look came first: it came %s",
      async (came) => {
        const { kit, say, fail } = await asking([...usedApp(), ...dueItems(2, DAY0 - DAY, empty)], {
          topicSentences: { negation: 20 },
          topicCounts: { negation: 20 },
        });
        const start = kit.services.startToday();
        setTimeout(came ? say : fail, 50);
        if (came) {
          expect(await start).toBeNull();
          expect((await look(kit)).next).toEqual({ review: 1 });
        } else expect((await start)!.exercises.every((e) => e.fromTopic)).toBe(true);
      },
    );

    it("a question that failed lets the day end, and is asked again a minute later", async () => {
      const { kit, searchDictionary, say, fail } = await asking();
      await look(kit);
      fail();
      await kit.services.todayCounted();
      expect((await look(kit)).next).toEqual({ review: 4 });
      expect(await playCards(kit)).toHaveLength(4);
      expect((await look(kit)).progress).toMatchObject({ total: 4, finished: true });
      await vi.waitFor(async () => expect(await doneDays(kit)).toHaveLength(1));
      expect(searchDictionary).toHaveBeenCalledTimes(1);
      kit.clock.set(AT_9 + 2 * MIN);
      // Nobody waits for the later question.
      expect((await look(kit)).counting).toBe(false);
      expect(searchDictionary).toHaveBeenCalledTimes(2);
      say();
      await new Promise((done) => setImmediate(done));
      expect((await look(kit)).next).toEqual({ review: 1 });
    });

    it("what the server says after a look is in the number of the next one", async () => {
      const { kit, say, fail } = await asking();
      await look(kit);
      fail();
      await kit.services.todayCounted();
      kit.clock.set(AT_9 + 2 * MIN);
      expect((await look(kit)).next).toEqual({ review: 4 });
      say();
      await new Promise((done) => setImmediate(done));
      expect((await look(kit)).next).toEqual({ review: 5 });
    });

    it("a server that is silent holds the number for 10 seconds", async () => {
      const { kit } = await asking();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        await look(kit);
        const { ms } = await waited(() => kit.services.todayCounted());
        expect(ms).toBeLessThanOrEqual(10_000);
        expect(await look(kit)).toMatchObject({ counting: false, next: { review: 4 } });
      } finally {
        vi.useRealTimers();
      }
    });

    it("Start waits for one limit at most, and the next lesson not again within a minute", async () => {
      const never = () => new Promise<never>((done) => setTimeout(done, 10 * MIN));
      const own = [...six, ...Array.from({ length: 6 }, (_, i) => `meer${i}`)];
      const english = await bare(empty).dictionary!(own);
      const kit = await setup({
        events: [...usedApp(), ...dueItems(own.length, DAY0 - DAY, own)],
        settings: { lessonSize: 5 },
        practice: {
          dictionary: never,
          searchDictionary: never,
          dictionaryHere: async () => ({ found: english, pack: false }),
          data: { degraded: () => false, forms: never, similar: never, sentences: never },
        },
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        const start = () => waited(async () => (await startAny(kit))!);
        const first = await start();
        expect(first.ms).toBeLessThanOrEqual(15_000);
        for (const e of graded(first.result.exercises)) await answer(kit, e);
        const next = await start();
        expect(next.ms).toBeLessThanOrEqual(1000);
        expect(graded(next.result.exercises).length).toBeGreaterThan(0);
        // After a minute the server gets its time again.
        kit.clock.set(AT_9 + 2 * MIN);
        expect((await start()).ms).toBeGreaterThan(10_000);
      } finally {
        vi.useRealTimers();
      }
    });

    it("Start stays short when what the server was asked fails after the wait", async () => {
      const never = () => new Promise<never>(() => undefined);
      const fails = () =>
        new Promise<never>((_done, no) => setTimeout(() => no(new Error("away")), 12_000));
      const english = await bare(empty).dictionary!(six);
      const kit = await setup({
        practice: {
          dictionary: never,
          searchDictionary: fails,
          dictionaryHere: async () => ({ found: english, pack: false }),
          data: { degraded: () => false, forms: never, similar: never, sentences: never },
        },
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        await look(kit);
        await waited(() => kit.services.todayCounted());
        await vi.advanceTimersByTimeAsync(5000);
        const { ms } = await waited(() => startAny(kit));
        expect(ms).toBeLessThanOrEqual(1000);
      } finally {
        vi.useRealTimers();
      }
    });

    it("Start stays short when the sentences come back empty from a server that is away", async () => {
      const empties = () =>
        new Promise<Record<string, never>>((done) => setTimeout(() => done({}), 30_000));
      const own = [...six, ...Array.from({ length: 6 }, (_, i) => `meer${i}`)];
      const english = await bare(empty).dictionary!(own);
      const kit = await setup({
        events: [...usedApp(), ...dueItems(own.length, DAY0 - DAY, own)],
        settings: { lessonSize: 5 },
        practice: {
          dictionaryHere: async () => ({ found: english, pack: true }),
          data: { degraded: () => true, forms: empties, similar: empties, sentences: empties },
        },
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        const start = () => waited(async () => (await startAny(kit))!);
        const first = await start();
        expect(first.ms).toBeGreaterThan(1000);
        for (const e of graded(first.result.exercises)) await answer(kit, e);
        await vi.advanceTimersByTimeAsync(30_000);
        expect((await start()).ms).toBeLessThanOrEqual(1000);
      } finally {
        vi.useRealTimers();
      }
    });

    it("the day is not done while the server may still answer", async () => {
      const { kit, say } = await asking();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        await look(kit);
        await waited(() => kit.services.todayCounted());
      } finally {
        vi.useRealTimers();
      }
      expect((await look(kit)).next).toEqual({ review: 4 });
      expect(await playCards(kit)).toHaveLength(4);
      const v = await look(kit);
      expect([v.counting, v.next, v.progress.finished]).toEqual([false, null, false]);
      expect((await kit.services.todayCounts()).counts).toBe(false);
      await kit.today.reviewPlan();
      await new Promise((done) => setTimeout(done, 50));
      expect(await doneDays(kit)).toEqual([]);
      say();
      await new Promise((done) => setImmediate(done));
      expect((await look(kit)).next).toEqual({ review: 1 });
    });

    it("a server that is away does not keep the day open when it is asked again", async () => {
      const { kit, searchDictionary, fail } = await asking();
      await look(kit);
      fail();
      await kit.services.todayCounted();
      await look(kit);
      expect(await playCards(kit)).toHaveLength(4);
      searchDictionary.mockRejectedValue(new Error("away"));
      kit.clock.set(AT_9 + 2 * MIN);
      expect((await look(kit)).progress).toMatchObject({ total: 4, finished: true });
      expect(searchDictionary).toHaveBeenCalledTimes(2);
      await vi.waitFor(async () => expect(await doneDays(kit)).toHaveLength(1));
    });

    it.each([
      ["hangs until the client gives up", 2 * MIN],
      ["takes 3 seconds", 3000],
    ])("the day ends once and stays finished when each question %s", async (_how, ms) => {
      const found = await bare(empty).dictionary!(six);
      const searchDictionary = vi.fn(
        () => new Promise<never>((_done, fail) => setTimeout(() => fail(new Error("away")), ms)),
      );
      const kit = await setup({
        events,
        practice: { searchDictionary, dictionaryHere: async () => ({ found, pack: false }) },
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        await waited(() => look(kit));
        await waited(() => kit.services.todayCounted());
        expect((await waited(() => playCards(kit))).result).toHaveLength(4);
        const ends: [boolean, number][] = [];
        for (let i = 1; i <= 4; i++) {
          kit.clock.set(kit.clock.now() + 3 * MIN);
          await vi.advanceTimersByTimeAsync(3 * MIN);
          const v = await waited(() => look(kit));
          ends.push([v.result.progress.finished, v.ms]);
        }
        expect(ends).toEqual(Array.from({ length: 4 }, () => [true, 0]));
        expect(searchDictionary.mock.calls.length).toBeGreaterThan(2);
      } finally {
        vi.useRealTimers();
      }
      await vi.waitFor(async () => expect(await doneDays(kit)).toHaveLength(1));
      const written = (await kit.repo.events()).filter(
        ({ event }) => event.type === "SettingChanged" && event.key.startsWith("done:"),
      );
      expect(written).toHaveLength(1);
    });
  });

  describe("a sync, on a device without a pack", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `woord${i}`);
    const learnerOf = (keys = eleven) =>
      todaySetup({
        starter: [],
        settings: { lessonSize: 10 },
        events: [...usedApp(), ...dueItems(keys.length, DAY0 - DAY, keys)],
        gloss: async (lemmas) => {
          await new Promise((done) => setTimeout(done, 5));
          return bare([]).dictionary!(lemmas);
        },
        practice: { data: bare([]).data!, canHear: async () => false },
      });
    const numbers = async (kit: TodayKit) => {
      await look(kit);
      await kit.services.todayCounted();
      return look(kit);
    };

    it("between the look and Start leaves the number", async () => {
      const kit = await learnerOf();
      expect((await numbers(kit)).next).toEqual({ review: 11 });
      kit.dropCaches();
      expect(await playCards(kit)).toHaveLength(11);
    });

    it.each([MIN / 3, 5 * MIN])(
      "after 6 of 11 does not end the day, at a look %d ms later",
      async (ms) => {
        const kit = await learnerOf();
        await numbers(kit);
        const { open } = (await kit.today.reviewPlan({ part: true }))!;
        for (const r of open.slice(0, 6))
          await kit.services.answerReview((await cardOf(kit, r))!.id, 3, 2000);
        kit.dropCaches();
        kit.clock.set(AT_9 + ms);
        const v = await look(kit);
        expect(v.progress).toMatchObject({ total: 11, left: 5, finished: false });
        expect(await doneDays(kit)).toEqual([]);
      },
    );
  });

  describe("the list that gets grammar once the topics are counted", () => {
    const setUpCount = async (o: { sentences?: number; due?: number } = {}) => {
      const counts: Record<string, number> = {};
      const give: ((ok: boolean) => void)[] = [];
      const all = Object.fromEntries(TOPICS.map((t) => [t, 40]));
      const kit: TodayKit = await todaySetup({
        settings: { minutesPerDay: 10, lessonSize: 10 },
        starter: [],
        events: [...usedApp(), ...dueItems(o.due ?? 30, DAY0 - DAY)],
        topicSentences: Object.fromEntries(TOPICS.map((t) => [t, o.sentences ?? 40])),
        deps: {
          practice: {
            lessonFromRefs: (...a) => kit.practice.lessonFromRefs(...a),
            grammarAhead: (...a) => kit.practice.grammarAhead(...a),
            askableRefs: (...a) => kit.practice.askableRefs(...a),
            englishAsked: () => kit.practice.englishAsked(),
            englishOpen: () => kit.practice.englishOpen(),
            freshCount: async (id) => counts[id] ?? 0,
            countTopics: () => new Promise((done) => give.push(done)),
          },
        },
      });
      const ask = () => vi.waitFor(() => expect(give).toHaveLength(1));
      const say = async () => {
        await ask();
        Object.assign(counts, all);
        give[0]!(true);
      };
      return { kit, say, ask };
    };

    it("says no number before the list is made again", async () => {
      const { kit, say } = await setUpCount();
      const first = await look(kit);
      expect(first.counting).toBe(true);
      expect(first.holds.every((h) => h === null)).toBe(true);
      expect(first.next).toEqual({ review: 30 });
      const counted = kit.services.todayCounted();
      await say();
      await counted;
      const v = await look(kit);
      expect([v.counting, v.plan.steps.map((s) => s.kind)]).toEqual([false, ["words", "grammar"]]);
      expect(v.plan).not.toEqual(first.plan);
      await playCards(kit);
      const { next } = await look(kit);
      const { exercises } = (await kit.services.startToday())!;
      expect(graded(exercises)).toHaveLength((next as { left: number }).left);
    });

    it("Start pressed before that waits for it", async () => {
      const { kit, say } = await setUpCount();
      await look(kit);
      const start = kit.services.startToday();
      await say();
      // The list was made again, and its flashcards come first.
      expect(await start).toBeNull();
      const { plan } = (await kit.today.listNow())!;
      expect(plan.steps.map((s) => s.kind)).toEqual(["words", "grammar"]);
    });

    it("a server that is silent holds it for 10 seconds, and then the list stays until a look", async () => {
      const { kit, say, ask } = await setUpCount();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        await look(kit);
        const { ms } = await waited(() => kit.services.todayCounted());
        expect(ms).toBeLessThanOrEqual(10_000);
      } finally {
        vi.useRealTimers();
      }
      await ask();
      const v = await look(kit);
      expect([v.counting, v.next]).toEqual([false, { review: 30 }]);
      await say();
      await new Promise((done) => setImmediate(done));
      // Another part of the screen reads the list, which changes nothing of what was said.
      await kit.today.reviewPlan();
      expect(await kit.services.startToday()).toBeNull();
      expect((await kit.today.listNow())!.plan).toEqual(v.plan);
      expect((await look(kit)).plan.steps.map((s) => s.kind)).toEqual(["words", "grammar"]);
    });

    it("a slow count does not take the grammar out of the day when the server is fast after it", async () => {
      const counts: Record<string, number> = {};
      const later = <T>(ms: number, got: T) =>
        new Promise<T>((done) => setTimeout(() => done(got), ms));
      const kit: TodayKit = await todaySetup({
        starter: [],
        events: [...usedApp(), ...dueItems(4, DAY0 - DAY)],
        practice: {
          topicMaterial: () =>
            later(700, {
              words: [],
              sentences: Array.from({ length: 40 }, (_, i) => ({
                text: `Wij zien ${TOPICS[0]} nummer ${i} niet.`,
                translation: `no ${i}`,
                marks: [[0, 3]] as [number, number][],
                source: "tatoeba" as const,
                key: "wij",
              })),
            }),
        },
        deps: {
          practice: {
            lessonFromRefs: (...a) => kit.practice.lessonFromRefs(...a),
            grammarAhead: (...a) => kit.practice.grammarAhead(...a),
            askableRefs: (...a) => kit.practice.askableRefs(...a),
            serverLimit: (ms) => kit.practice.serverLimit(ms),
            freshCount: async (id) => counts[id] ?? 0,
            countTopics: async () => {
              await later(12_000, null);
              for (const t of TOPICS) counts[t] = 40;
              return true;
            },
          },
        },
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        await waited(() => look(kit));
        expect((await waited(() => kit.services.todayCounted())).ms).toBeLessThanOrEqual(10_000);
        await vi.advanceTimersByTimeAsync(5000);
        await waited(() => look(kit));
        await waited(() => kit.services.todayCounted());
        const { result } = await waited(() => look(kit));
        expect(result.progress).toMatchObject({ total: 12, lessons: 2 });
        const asked: number[] = [];
        for (let i = 0; i < 2; i++) {
          const { exercises } = (await waited(() => startAny(kit))).result!;
          asked.push(graded(exercises).length);
          for (const e of graded(exercises)) await waited(() => answer(kit, e));
        }
        expect(asked).toEqual([4, 8]);
        expect((await waited(() => look(kit))).result.progress.finished).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a new day's list does not change for the count of the day before", async () => {
      const counts: Record<string, number> = {};
      let end: (() => void) | undefined;
      let answers = true;
      const kit: TodayKit = await todaySetup({
        starter: [],
        events: [...usedApp(), ...dueItems(5, DAY0 - DAY)],
        topicSentences: Object.fromEntries(TOPICS.map((t) => [t, 40])),
        deps: {
          practice: {
            lessonFromRefs: (...a) => kit.practice.lessonFromRefs(...a),
            freshCount: async (id) => counts[id] ?? 0,
            countTopics: async () => {
              if (!answers) return new Promise((done) => (end = () => done(false)));
              for (const t of TOPICS) counts[t] = 40;
              return true;
            },
          },
        },
      });
      const kinds = async () => (await look(kit)).plan.steps.map((s) => s.kind);
      await kinds();
      await kit.services.todayCounted();
      expect(await kinds()).toEqual(["words", "grammar"]);
      answers = false;
      for (const t of TOPICS) counts[t] = 0;
      kit.clock.set(AT_9 + DAY);
      const first = (await look(kit)).plan;
      expect(first.steps.map((s) => s.kind)).toEqual(["words"]);
      await kit.repo.append(saved(["nieuw"]));
      expect((await look(kit)).plan).toEqual(first);
      const counted = kit.services.todayCounted();
      await vi.waitFor(() => expect(end).toBeDefined());
      end!();
      await counted;
    });

    it("after the first answer nothing waits for it", async () => {
      const { kit, ask } = await setUpCount();
      const { plan } = await look(kit);
      await ask();
      await kit.repo.append(answered(itemsOf(plan)[0]!.slice(2).split("\u0000")[0]!, AT_9));
      const v = await look(kit);
      expect([v.counting, v.next]).toEqual([false, { review: 29 }]);
    });
  });
});

describe("the count of Practice on the first opening of a day, while a sync runs", () => {
  const ask = { size: 10, skills: [...ALL_SKILLS] };
  const setUp = (skill: Skill, kind: string, synced: () => Promise<void>) =>
    todaySetup({
      starter: [],
      events: [
        ...["aap", "beer", "draak", "ezel"].map((key) => stateSet(key, "learning")),
        ...Array.from({ length: 8 }, (_, i) =>
          answered(`r${i}`, DAY0 - 2 * DAY + i, { skill, kind, due: DAY0 + i }),
        ),
      ],
      deps: { synced },
    });
  const slow = () => new Promise<void>((done) => setTimeout(done, 300));

  describe.each<[string, Skill, string]>([
    ["verb forms", "form", "form-cloze"],
    ["de or het", "gender", "gender"],
  ])("8 due as %s", (_name, skill, kind) => {
    it.each(["Today", "Practice", "Practice and Today"])(
      "%s first: the count is the lesson that Start opens",
      async (first) => {
        const kit = await setUp(skill, kind, slow);
        const day = first === "Today" ? kit.services.today() : null;
        const counting = kit.practice.practiceOverview(ask);
        await Promise.all([day, first === "Practice and Today" ? kit.services.today() : null]);
        const { due } = await counting;
        const lesson = graded(await kit.practice.startPractice({ ...ask, dueOnly: true }));
        expect([due, lesson.length]).toEqual([8, 8]);
        expect((await kit.practice.practiceOverview(ask)).due).toBe(8);
        await kit.services.todayCounted();
        const { next } = (await kit.services.today())!;
        expect(next).toEqual({ review: 8 });
        expect(await playCards(kit)).toHaveLength(8);
      },
    );
  });

  describe.each<[string, Skill, string]>([
    ["verb forms", "form", "form-cloze"],
    ["de or het", "gender", "gender"],
  ])("Start on Practice before the day's list is there, 8 due as %s", (_name, skill, kind) => {
    const start = async (kit: TodayKit) =>
      graded(await kit.practice.startPractice({ ...ask, dueOnly: true }));

    it("waits for the list, which waits for the sync", async () => {
      const kit = await setUp(skill, kind, slow);
      expect(await start(kit)).toHaveLength(8);
      expect((await kit.practice.practiceOverview(ask)).due).toBe(8);
    });

    it("a sync that hangs holds it up for 2 seconds, and not again", async () => {
      const kit = await setUp(skill, kind, () => new Promise(() => undefined));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        const first = await waited(() => start(kit));
        expect(first.result).toHaveLength(8);
        expect(first.ms).toBeLessThanOrEqual(2000);
        const again = await waited(() => start(kit));
        expect([again.result.length, again.ms]).toEqual([8, 0]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("the lesson stays the same with a slow server and another sync before Start", async () => {
    const device = (deviceId: string, keys: string[], o: Partial<Kit> = {}) =>
      todaySetup({
        deviceId,
        starter: [],
        events: [
          ...usedApp(),
          ...keys.map((key, i) =>
            answered(key, DAY0 - 2 * DAY + i, { skill: "gender", kind: "gender", due: DAY0 + i }),
          ),
        ],
        gloss: async (lemmas) => {
          await new Promise((done) => setTimeout(done, 100));
          return bare([]).dictionary!(lemmas);
        },
        practice: { data: bare([]).data!, canHear: async () => false },
        ...o,
      });
    const other = await device("e", []);
    let syncing: Promise<void> | null = null;
    const kit: TodayKit = await device("d", names("woord", 11), {
      deps: { synced: () => (syncing ??= slow().then(() => sync(kit, other))) },
    });
    const [, { due }] = await Promise.all([
      kit.services.today(),
      kit.practice.practiceOverview({ ...ask, size: 20 }),
    ]);
    await kit.services.todayCounted();
    const { next } = (await kit.services.today())!;
    expect(syncing).not.toBeNull();
    expect([due, next]).toEqual([11, { review: 11 }]);
    await sync(kit, other);
    const practice = await kit.practice.startPractice({ ...ask, size: 20, dueOnly: true });
    expect(graded(practice)).toHaveLength(11);
    await sync(kit, other);
    expect(await playCards(kit)).toHaveLength(11);
    expect((await kit.services.today())!.progress).toMatchObject({ done: 11, finished: true });
  });

  it("Start waits for no count, and the day's count not for that of Practice", async () => {
    let end = () => {};
    const synced = new Promise<void>((done) => (end = done));
    const kit = await setUp("form", "form-cloze", () => synced);
    let counted = false;
    const counting = kit.practice.practiceOverview(ask).then((o) => {
      counted = true;
      return o;
    });
    await kit.practice.startPractice({ ...ask, dueOnly: true });
    expect(counted).toBe(false);
    end();
    // Both at the same time come to an end.
    const [o] = await Promise.all([counting, kit.services.todayCounted(), kit.today.dayCounted()]);
    expect(o.due).toBe(8);
  });
});

describe("the database calls of a look at Today", () => {
  const counted = async (o: Partial<Kit>, made: { repo?: TodayKit["repo"] }) => {
    let reads = 0;
    const driver = (d: SqlDriver): SqlDriver => ({
      ...d,
      exec: (sql, p) => (reads++, d.exec(sql, p)),
      transaction: (f) => d.transaction(f),
    });
    const kit = await todaySetup({ driver, ...o });
    made.repo = kit.repo;
    await kit.services.today();
    await kit.services.answerReview(100, 3, 2000);
    await kit.services.today();
    reads = 0;
    await kit.services.today();
    return reads;
  };
  const events = [
    ...usedApp(),
    ...dueItems(3, DAY0 - DAY, ["fiets", "leeg", "markt"]),
    dueCards(5),
    saved(["bewaard0", "bewaard1"]),
    ...["wij", "zien", "nu", "weer"].map((key) => stateSet(key, "known")),
    ...storyText("t1", "Wij zien nu markt weer. Een fiets."),
  ];

  it.each([
    ["words with English", []],
    ["words with nothing", ["leeg"]],
    ["words with a sentence only", ["leeg", "markt"]],
  ])("are 30 at most: %s", async (_name, none) => {
    // The app keeps the model of the learner until something changes (liveLearner.ts).
    let model: ReturnType<LivePracticeDeps["model"]> | null = null;
    const kit: { repo?: TodayKit["repo"] } = {};
    const practice = {
      ...bare(none),
      model: () => (model ??= kit.repo!.learnerModel("nl")),
    };
    expect(await counted({ events, practice }, kit)).toBeLessThanOrEqual(30);
  });
});
