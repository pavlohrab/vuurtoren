/**
 * The number that is announced is the number that is asked (Pavlo, 23 Dec: "it said 11
 * exercises, but ended after 6"), over made-up learners with real services.
 */
import { type Exercise, type Rng, UNGRADED, createRng, holdsLine, lessonHolds } from "@app/core";
import type { PracticeData } from "@app/nlp-client";
import { lessonCounts } from "../screens/lessonCounts.js";
import { initSession } from "../screens/practiceSession.js";
import { practicableTopics } from "./grammarLevels.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  MIN,
  type Kit,
  type TodayKit,
  answer,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  saved,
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
  };
}

const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const TOPICS = [...practicableTopics("A1"), ...practicableTopics("A2")];

function setUp(l: Learner, o: Partial<Kit> = {}) {
  const noEnglish = (w: string) => w.startsWith("stom") || w.startsWith("niets");
  const noSentence = (w: string) => w.startsWith("kaal") || w.startsWith("niets");
  const starter = dueItems(l.items, DAY0 - DAY);
  const marked = names("weet", l.marked);
  const topics = l.grammar ? Object.fromEntries(TOPICS.map((t) => [t, 40])) : {};
  return todaySetup({
    profile: l.anki ? { mode: "connected" } : {},
    settings: { lessonSize: l.lessonSize, minutesPerDay: l.minutes },
    topicCounts: topics,
    topicSentences: topics,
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

/** Every lesson of the day, from the first Start to the last. */
async function theDay(l: Learner, kit: TodayKit, other?: TodayKit) {
  const rng = createRng(l.seed + 1000);
  const where = `learner ${l.seed}`;
  let done = 0;
  for (;;) {
    if (done) await changeAWord(kit, rng);
    // Every other lesson of two devices is done on the second one.
    let on = kit;
    if (other) {
      await sync(kit, other);
      if (done % 2) on = other;
    }
    for (let i = 0; i < l.ignored && !done; i++) await changeAWord(on, rng);
    const view = (await on.services.today())!;
    expect(view.holds, where).toHaveLength(view.progress.lessons);
    const start = await on.services.startToday(l.ai ? { aiSentences: true } : {});
    if (!start) {
      expect(view.next, where).toBeNull();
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
    const answered = rng() < 0.3 ? asked.slice(0, Math.ceil(asked.length / 2)) : asked;
    for (const e of answered) await answer(on, e, rng() > 0.2);
    const after = (await on.services.today())!;
    expect(view.progress.left - after.progress.left, line).toBe(answered.length);
    expect(total(after.holds[at]!), line).toBe(total(holds));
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
