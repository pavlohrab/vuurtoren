/**
 * Random weeks on two devices that read and practice apart and sync now and then. The days that
 * count are the same on both and after a rebuild, and a day that counted stays counted. `SEEDS` runs
 * more histories, `FROM` starts at another one.
 */
import { afterEach, expect, it } from "vitest";
import { D1, seen, startDayOn, textOf, topicAnswersOn } from "./todayEvents.js";
import {
  DAY,
  HOUR,
  MIN,
  type TodayKit,
  answerRef,
  closeAll,
  dueCards,
  itemsOf,
  saved,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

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
const DAYS = 16;

const read = async ({ services }: TodayKit) => ({
  history: await services.todayHistory(),
  counts: await services.todayCounts(),
  texts: await services.textsRead(),
  finished: await services.finishedTexts(),
});

it.each(Array.from({ length: env("SEEDS", 6) }, (_, i) => env("FROM", 1) + i))(
  "history %i",
  async (seed) => {
    const pick = random(seed);
    // With the few, some lists are smaller than a lesson: a word that is not due can have a sentence.
    const [savedWords, cardsDue] = seed % 2 ? [12, 4] : [7, 2];
    const device = (deviceId: string, events = false) =>
      todaySetup({
        deviceId,
        starter: [],
        events: events
          ? [
              ...usedApp(),
              dueCards(cardsDue),
              saved(Array.from({ length: savedWords }, (_, i) => `s${i}`)),
              ...textOf("t1", 6000),
              ...textOf("t2", 900),
              ...textOf("t3", 9000),
              ...startDayOn(D1 + 2 * DAY),
            ]
          : [],
      });
    const [a, b] = [await device("a", true), await device("b")];
    await sync(a, b);
    let counted: string[] = [];
    let small = 0;
    for (let d = 0; d < DAYS; d++) {
      const day = D1 + d * DAY;
      for (let step = 0; step < 6; step++) {
        const kit = pick(2) ? a : b;
        const now = day + 5 * HOUR + step * HOUR + pick(50) * MIN;
        a.clock.set(now);
        b.clock.set(now);
        const what = pick(12);
        if (what < 5) {
          const view = await kit.services.today();
          const facts = view && (await kit.today.reviewPlan());
          for (const r of (facts?.open ?? []).slice(0, 1 + pick(9)))
            await answerRef(kit, r, pick(4) > 0).catch(() => undefined);
          const list = view ? new Set(itemsOf(view.plan)).size : 0;
          if (list > 0 && list < 10) small++;
        } else if (what < 7) {
          const start = pick(80) * 100;
          const range = [start, start + 200 + pick(20) * 100] as const;
          await kit.repo.appendAll(seen(`t${1 + pick(3)}`, [range], now));
        } else if (what === 7) {
          const answers = topicAnswersOn("negation", 1 + pick(5), day);
          await kit.repo.appendAll(answers.map((e) => ({ ...e, at: now }) as typeof e));
        } else if (what === 8) {
          await kit.repo.append({
            type: "WordStateSet",
            lang: "nl",
            key: `s${pick(savedWords)}`,
            state: "known",
          });
        } else if (what === 9) await sync(a, b);
      }
      if (pick(3) === 0) continue;
      await sync(a, b);
      const live = await read(a);
      expect(await read(b)).toEqual(live);
      const days = Object.entries(live.history.marks).flatMap(([at, m]) =>
        m === "counted" ? [at] : [],
      );
      expect(days).toEqual(expect.arrayContaining(counted));
      expect(live.counts.counts).toBe(live.history.marks[day] === "counted");
      counted = days;
    }
    await sync(a, b);
    for (const kit of [a, b]) {
      const live = await read(kit);
      await kit.repo.rebuild();
      expect(await read(kit)).toEqual(live);
    }
    expect(counted.length).toBeGreaterThan(0);
    // 12 saved words and 4 due cards give no list that small.
    if (savedWords === 7) expect(small).toBeGreaterThan(0);
  },
  60_000,
);
