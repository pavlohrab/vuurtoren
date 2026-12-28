/** Whole days played through the real services: 14 days for each learner, with a voice and without. */
import {
  type Exercise,
  type ExerciseKind,
  type ItemRef,
  UNGRADED,
  answerRefs,
  parseRef,
  ref,
} from "@app/core";
import { grammarTopic } from "@app/content";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import { practicableTopics } from "./grammarLevels.js";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  dueItems,
  starterList,
  todaySetup as setup,
  cardOf,
  finishCard,
} from "./todayTestKit.js";

afterEach(closeAll);

const DAYS = 14;
const ANSWER_MS = 30_000;
const HEARD = new Set<ExerciseKind>(["dictation", "listen-build"]);

/** Sentences of the topics whose exercises the kit's sentences can make. */
const TOPICS = Object.fromEntries(
  practicableTopics("A1")
    .filter((id) => grammarTopic(id)!.practice.includes("scramble"))
    .map((id) => [id, 200]),
);
/** Earlier answers took as long as those of the played days, so the pace stays the same. */
const slowly = (e: AppEvent): AppEvent =>
  e.type === "ExerciseAnswered" ? { ...e, ms: ANSWER_MS } : e;

/** The words of the kit's sentences, known, so that sentences can be built. */
const sentenceWords: AppEvent[] = ["wij", "zien", "niet"].map((key) => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state: "known",
}));
const started = (day: number): AppEvent => ({
  type: "SettingChanged",
  key: "start:nl",
  value: day,
});
/** `n` cards that came due one a time between `from` and `to`, last reviewed 10 days earlier. */
const dueBetween = (n: number, from: number, to: number): AppEvent =>
  cards(
    Array.from({ length: n }, (_, i) => {
      const due = from + Math.floor(((to - from) * i) / n);
      return { key: `card${i}`, id: 7000 + i, due, lastReview: due - 10 * DAY };
    }),
  );

const LEARNERS: Record<string, AppEvent[]> = {
  "a new learner": sentenceWords,
  "a learner with 200 due": [
    ...sentenceWords,
    started(DAY0 - 60 * DAY),
    ...dueItems(100, DAY0 - DAY),
    dueBetween(100, DAY0 - DAY, DAY0),
    answered("ooit", DAY0 - DAY, { due: DAY0 + 90 * DAY }),
  ],
  "a learner back after two weeks": [
    ...sentenceWords,
    started(DAY0 - 60 * DAY),
    ...Array.from({ length: 60 }, (_, i) =>
      answered(`item${i}`, DAY0 - 15 * DAY + i, { due: DAY0 - (14 - (i % 14)) * DAY }),
    ),
    dueBetween(60, DAY0 - 14 * DAY, DAY0),
  ],
};

interface Played {
  total: number;
  seconds: number;
  /** The minutes a day, and half an exercise: the number of sentences is rounded. */
  most: number;
  kinds: ExerciseKind[];
  lessons: number;
}

/** One whole day: its lessons, one in six answers wrong with its second go, then Review. */
async function playDay(kit: TodayKit, day: number): Promise<Played> {
  let now = AT_9 + day * DAY;
  kit.clock.set(now);
  const step = () => kit.clock.set((now += ANSWER_MS));
  const { plan } = (await kit.services.today())!;
  const refs = plan.steps.flatMap((s) => s.items);
  expect(new Set(refs).size).toBe(refs.length);
  const asked: ItemRef[] = [];
  let missed = 0;
  const kinds: ExerciseKind[] = [];
  let lessons = 0;
  let n = day;
  for (;;) {
    // The flashcards of the part, then the lesson that opens after them (300).
    const open = (await kit.today.reviewPlan({ part: true }))?.open ?? [];
    for (const r of open) {
      asked.push(r);
      step();
      // Until its steps are done; it comes back as an open card when they are not.
      const right = n++ % 6 !== 0;
      if (!right) missed++;
      await finishCard(kit, (await cardOf(kit, r))!.id, right, ANSWER_MS);
      now = kit.clock.now();
    }
    const next = await kit.services.startToday();
    if (!next && open.length > 0) continue;
    if (!next) break;
    expect(++lessons).toBeLessThan(20);
    for (const e of next.exercises.filter((x: Exercise) => !UNGRADED.has(x.kind))) {
      const does = [...answerRefs(e), ...(e.cardId === undefined ? [] : [ref.card(e.cardId)])];
      asked.push(...does.filter((r) => refs.includes(r)));
      kinds.push(e.kind);
      step();
      const right = n++ % 6 !== 0;
      await answer(kit, e, right, ANSWER_MS);
      const back = right ? null : await kit.services.comeBack(e);
      if (!back) continue;
      kinds.push(back.kind);
      step();
      await answer(kit, back, true, ANSWER_MS);
    }
  }
  const { progress } = (await kit.services.today())!;
  expect({ day, left: progress.left, finished: progress.finished }).toEqual({
    day,
    left: 0,
    finished: true,
  });
  // Every item of the plan was asked, and none twice. Only the sentence of a word missed today is
  // left out, when no word remembered earlier can take its place (303).
  const left = refs.filter((r) => !asked.includes(r));
  expect(left.filter((r) => parseRef(r).type !== "s")).toEqual([]);
  expect(left.length).toBeLessThanOrEqual(missed);
  expect([...asked, ...left].sort()).toEqual([...refs].sort());
  const cards = plan.steps.find((s) => s.kind === "words")?.items.length ?? 0;
  const seconds = cards * plan.cardPace! + (refs.length - cards) * plan.pace;
  return { total: refs.length, seconds, most: plan.minutes * 60 + plan.pace / 2, kinds, lessons };
}

describe.each(Object.keys(LEARNERS))("%s", (learner) => {
  it.each([true, false])(
    "finishes every day of two weeks (a voice: %s)",
    async (voice) => {
      const o: Kit = {
        starter: starterList(1, 300),
        events: LEARNERS[learner]!.map(slowly),
        topicCounts: TOPICS,
        topicSentences: TOPICS,
        practice: { canHear: async () => voice },
      };
      const kit = await setup(o);
      const days: Played[] = [];
      for (let day = 0; day < DAYS; day++) days.push(await playDay(kit, day));
      for (const { total, seconds, most } of days) {
        expect(total).toBeGreaterThan(0);
        expect(seconds).toBeLessThanOrEqual(most);
      }
      if (learner === "a new learner") expect(days[0]!.total).toBe(10);
      const heard = days.flatMap((d) => d.kinds).filter((k) => HEARD.has(k)).length;
      expect(heard > 0).toBe(voice);
    },
    60_000,
  );
});
