/** A word's step is one number, whatever service is asked (decision 130). */
import { rungCounts } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import { createProgressData } from "./progressData.js";
import { startDayOn } from "./todayEvents.js";
import {
  DAY,
  DAY0,
  HOUR,
  MIN,
  answered,
  cards,
  closeAll,
  joinWords,
  reviewed,
  starterList,
  todaySetup,
} from "./todayTestKit.js";

afterEach(closeAll);

const LIST = starterList(1, 1500);
/** Each word has its own card, with the ids from 8000 on. */
const WORDS = ["w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "w9"];
const at = (daysAgo: number, key: string) =>
  DAY0 - daysAgo * DAY + 5 * HOUR + WORDS.indexOf(key) * MIN;
const card = (key: string, daysAgo: number, rating: 1 | 3 = 3) =>
  reviewed(8000 + WORDS.indexOf(key), at(daysAgo, key), rating);
const exercise = (key: string, daysAgo: number, o: { kind?: string; correct?: boolean } = {}) =>
  answered(key, at(daysAgo, key) + 1000, {
    kind: o.kind ?? "meaning-choice",
    skill: o.kind === "scramble" ? "form" : "recognition",
    correct: o.correct ?? true,
  });
/** Right with a hint. */
const hinted = (key: string, daysAgo: number) =>
  ({ ...exercise(key, daysAgo), grade: "hard" }) as AppEvent;

const HISTORY: AppEvent[] = [
  ...startDayOn(DAY0 - 20 * DAY),
  cards(WORDS.map((key, i) => ({ key, id: 8000 + i }))),
  // w1: cards only.
  card("w1", 6),
  card("w1", 3),
  // w2: exercises only, to Build.
  exercise("w2", 8),
  exercise("w2", 7),
  exercise("w2", 5, { kind: "scramble" }),
  exercise("w2", 4, { kind: "scramble" }),
  // w3: both.
  card("w3", 9),
  card("w3", 8),
  exercise("w3", 5, { kind: "scramble" }),
  exercise("w3", 4, { kind: "scramble" }),
  // w4: right with a hint.
  hinted("w4", 6),
  hinted("w4", 3),
  // w5 and w6 are joined below: one day on each card.
  card("w5", 6),
  card("w6", 3),
  // w7: a miss on the second day, in an exercise; w8 on the card.
  exercise("w7", 6),
  exercise("w7", 3, { correct: false }),
  card("w8", 6),
  card("w8", 3, 1),
  // w9: one day on the card and one in an exercise; the two are not added up.
  card("w9", 6),
  exercise("w9", 3),
];

describe("one number for a word's step", () => {
  it("is the same in every service: cards, exercises, both, joined words, a hint and a miss", async () => {
    const kit = await todaySetup({
      events: HISTORY,
      starter: LIST,
      practice: { starter: { words: async () => LIST, stop: async () => "A2" } as never },
    });
    await joinWords(kit.repo, "w5", "w6");
    const s = kit.services;

    const rows = await s.wordRungs();
    const credit = Object.fromEntries(
      rows.filter((r) => WORDS.includes(r.key)).map((r) => [r.key, r.credit]),
    );
    expect(credit).toEqual({ w1: 1, w2: 2, w3: 2, w4: 0, w5: 1, w7: 0, w8: 0, w9: 0 });

    for (const [key, step] of Object.entries(credit)) {
      expect([key, await s.creditRung(key)]).toEqual([key, step]);
      expect([key, (await s.practiceLadder(key)).stage]).toEqual([key, step]);
    }

    const skills = await createProgressData({
      repo: kit.repo,
      lang: async () => "nl",
      profile: async () => kit.profile(),
      now: kit.clock.now,
      aiReady: () => true,
      services: () => s,
    } as never).wordSkills();
    const counts = rungCounts(rows);
    expect([skills!.understand, skills!.build, skills!.write]).toEqual(counts.slice(0, 3));

    const goal = await s.wordsGoal();
    expect((await s.route()).current.words?.have).toBe(goal!.have);

    // What the log itself says of a step is never more than the number that is shown.
    const passed = await kit.repo.passedRungs("nl");
    for (const r of rows)
      expect([r.key, (passed.get(r.key) ?? 0) <= r.credit]).toEqual([r.key, true]);
    const all = await kit.repo.remembered("nl");
    for (const key of WORDS)
      expect((await kit.repo.remembered("nl", [key])).get(key)).toEqual(all.get(key));
  });
});
