/** "Practice building A1 words" on Progress: the lesson brings the number of words to build down. */
import { type Exercise, STEP_OF, UNGRADED, stageOf } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import { wordsToBuild } from "./progressData.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  type TodayKit,
  answer,
  answered,
  closeAll,
  starterList,
  stateSet,
  storyText,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const STARTER = starterList(1, 30, { 1: "huis" });
const WORDS = Array.from({ length: 12 }, (_, i) => STARTER[i]!.word);
const understood = (key: string): AppEvent[] =>
  [9, 7].map((days) =>
    answered(key, DAY0 - days * DAY, {
      skill: "recognition",
      kind: "meaning-choice",
      due: DAY0 + 5 * DAY,
    }),
  );
const builtOnce = (key: string) =>
  answered(key, DAY0 - 2 * DAY, { skill: "form", kind: "scramble", due: DAY0 + 5 * DAY });

/** Twelve A1 words at Understand; `once` of them were built right on one day. */
const person = (once: readonly string[], o: Kit = {}) =>
  todaySetup({
    ...o,
    starter: STARTER,
    practice: { starter: { words: async () => STARTER, stop: async () => "A1" } },
    events: [
      { type: "SettingChanged", key: "start:nl", value: DAY0 - 30 * DAY },
      ...usedApp(),
      // The other words of the kit's sentences, so that a sentence can be built.
      ...["wij", "zien", "niet"].map((k) => stateSet(k, "known")),
      ...WORDS.flatMap(understood),
      ...once.map(builtOnce),
      ...(o.events ?? []),
    ],
  });
const graded = (xs: readonly Exercise[]) => xs.filter((e) => !UNGRADED.has(e.kind));
const rungs = (xs: readonly Exercise[]) => xs.map((e) => stageOf(STEP_OF[e.kind]));
const toBuild = async (kit: TodayKit) =>
  wordsToBuild(await kit.services.wordRungs(), "A1", Infinity).filter((k) => WORDS.includes(k));
/** The lesson that the link on Progress opens. */
const follow = async (kit: TodayKit) => {
  const keys = (await toBuild(kit)).slice(0, 10);
  const lesson = await kit.services.startPractice({ keys, atRung: 2, size: 10 });
  return { keys, lesson: graded(lesson) };
};

describe("the lesson of Practice building", () => {
  it("brings the words down that were built on one day before", async () => {
    const kit = await person(WORDS);
    expect(await toBuild(kit)).toHaveLength(12);
    const { keys, lesson } = await follow(kit);
    expect(lesson.map((e) => e.key).sort()).toEqual([...keys].sort());
    expect(rungs(lesson)).toEqual(keys.map(() => 2));
    for (const ex of lesson) await answer(kit, ex, true);
    expect(await toBuild(kit)).toHaveLength(2);
  });

  it("a word never built needs a second study day, and the link asks it at Build again", async () => {
    const kit = await person([]);
    for (const ex of (await follow(kit)).lesson) await answer(kit, ex, true);
    expect(await toBuild(kit)).toHaveLength(12);
    kit.clock.set(AT_9 + DAY);
    const { lesson } = await follow(kit);
    expect(rungs(lesson)).toEqual(lesson.map(() => 2));
    for (const ex of lesson) await answer(kit, ex, true);
    expect((await toBuild(kit)).length).toBeLessThan(12);
  });

  it("on the same day the link takes other words, since these count on another day only", async () => {
    const more = STARTER.slice(12, 24).map((w) => w.word);
    const kit = await person([], { events: more.flatMap(understood) });
    const next = async () => wordsToBuild(await kit.services.wordRungs(), "A1", 10);
    const first = await next();
    for (const ex of graded(await kit.services.startPractice({ keys: first, atRung: 2, size: 10 })))
      await answer(kit, ex, true);
    const second = await next();
    expect(second).toHaveLength(10);
    expect(second.filter((k) => first.includes(k))).toEqual([]);
  });

  it("a word whose check of I know it waits comes after the others, and stays a check", async () => {
    const marked = WORDS.slice(0, 5);
    const kit = await person(WORDS);
    await kit.repo.appendAll(marked.map((k) => stateSet(k, "known")));
    kit.clock.set(AT_9 + HOUR);
    const names = await toBuild(kit);
    expect(names).toHaveLength(12);
    expect(names.slice(7).sort()).toEqual([...marked].sort());
    const { lesson } = await follow(kit);
    expect(lesson.filter((e) => e.knownCheck)).toHaveLength(3);
    expect(rungs(lesson.filter((e) => !e.knownCheck))).toEqual([2, 2, 2, 2, 2, 2, 2]);
    // Its check done, the word is asked at Build.
    for (const ex of lesson) await answer(kit, ex, true);
    const next = await follow(kit);
    expect(rungs(next.lesson.filter((e) => !e.knownCheck))).toEqual([2, 2, 2]);
  });

  it("a wrong answer leaves its word to build, and it comes back in the lesson", async () => {
    const kit = await person(WORDS);
    const { lesson } = await follow(kit);
    await answer(kit, lesson[0]!, false);
    expect((await kit.services.comeBack(lesson[0]!))!.key).toBe(lesson[0]!.key);
    expect(await toBuild(kit)).toHaveLength(12);
  });

  it("looks for a short sentence of a word that the texts have in long ones only", async () => {
    const long = "Wij zien vandaag alweer huis niet want wij zien vandaag bijna niets.";
    const kit = await person(["huis"], {
      events: [
        ...storyText("t1", long, { huis: "NOUN" }),
        ...storyText("t2", long.replace("vandaag", "morgen"), { huis: "NOUN" }),
      ],
    });
    const at = (o: { atRung?: 2 }) =>
      kit.services.startPractice({ keys: ["huis"], size: 10, ...o });
    expect(rungs(graded(await at({})))).toEqual([1]);
    expect(rungs(graded(await at({ atRung: 2 })))).toEqual([2]);
  });

  it("without a rung the words are asked as before", async () => {
    const kit = await person(WORDS);
    const keys = (await toBuild(kit)).slice(0, 10);
    const lesson = graded(await kit.services.startPractice({ keys, size: 10 }));
    expect(lesson).toHaveLength(10);
    expect(rungs(lesson)).not.toContain(2);
  });
});
