/** "Practice building A1 words" on Progress: the lesson brings the number of words to build down. */
import { type Exercise, STEP_OF, UNGRADED, stageOf } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import { wordsToBuild } from "./progressData.js";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  type TodayKit,
  answer,
  answered,
  closeAll,
  starterList,
  stateSet,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const WORDS = Array.from({ length: 12 }, (_, i) => `w${i + 1}`);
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
    starter: starterList(1, 30),
    practice: { starter: { words: async () => starterList(1, 30), stop: async () => "A1" } },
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

  it("a wrong answer leaves its word to build, and it comes back in the lesson", async () => {
    const kit = await person(WORDS);
    const { lesson } = await follow(kit);
    await answer(kit, lesson[0]!, false);
    expect((await kit.services.comeBack(lesson[0]!))!.key).toBe(lesson[0]!.key);
    expect(await toBuild(kit)).toHaveLength(12);
  });

  it("without a rung the words are asked as before", async () => {
    const kit = await person(WORDS);
    const keys = (await toBuild(kit)).slice(0, 10);
    const lesson = graded(await kit.services.startPractice({ keys, size: 10 }));
    expect(lesson).toHaveLength(10);
    expect(rungs(lesson)).not.toContain(2);
  });
});
