/** What the day does today with due words that this device has no English for. */
import { nextStudyDayStart } from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  bare,
  cardOf,
  closeAll,
  dueItems,
  refsOf,
  todaySetup,
  usedApp,
  withoutEnglish,
  playCards,
  slowCards,
} from "./todayTestKit.js";

afterEach(closeAll);

const list = (name: string, n: number) => Array.from({ length: n }, (_, i) => `${name}${i}`);

describe("due words without English on this device", () => {
  it("practiced words without a card take places of the list once, then go behind the others, and stay due", async () => {
    const none = list("leeg", 6);
    const kit = await todaySetup({
      starter: [],
      settings: { minutesPerDay: 5 },
      events: [
        ...usedApp(),
        ...slowCards(),
        ...dueItems(6, DAY0 - 2 * DAY, none),
        ...dueItems(40, DAY0 - DAY, list("woord", 40)),
      ],
      practice: bare(none),
    });
    const days: unknown[] = [];
    for (let day = AT_9, n = 0; n < 2; day = nextStudyDayStart(day) + 5 * HOUR, n++) {
      kit.clock.set(day);
      const { plan, progress } = (await kit.services.today())!;
      while ((await playCards(kit)).length > 0);
      days.push({
        none: refsOf(plan, "x").filter((k) => none.includes(k)).length,
        listed: refsOf(plan, "x").length,
        asked: progress.total,
        finished: (await kit.services.today())!.progress.finished,
      });
    }
    expect(days).toEqual([
      { none: 6, listed: 10, asked: 4, finished: true },
      // The first day's quick answers give more places.
      { none: 0, listed: 18, asked: 18, finished: true },
    ]);
    const due = await kit.repo.practiceDue("nl");
    expect(due.filter((i) => none.includes(i.key) && i.due < DAY0)).toHaveLength(6);
  });

  it("words that the day before did not come to keep their places", async () => {
    const kit = await todaySetup({
      starter: [],
      settings: { minutesPerDay: 5 },
      events: [
        ...[...usedApp(), ...slowCards()],
        ...dueItems(40, DAY0 - DAY, list("woord", 40)),
      ],
    });
    const words = refsOf((await kit.services.today())!.plan, "x");
    const { open } = (await kit.today.reviewPlan({ part: true }))!;
    for (const r of open.slice(0, 4))
      await kit.services.answerReview((await cardOf(kit, r))!.id, 3, 30_000);
    kit.clock.set(nextStudyDayStart(AT_9) + 5 * HOUR);
    const next = refsOf((await kit.services.today())!.plan, "x");
    expect(next.slice(0, words.length - 4)).toEqual(words.slice(4));
  });

  it("cards are left to Review, and count in the day", async () => {
    const keys = list("kaart", 3);
    const kit = await todaySetup({
      starter: [],
      settings: { minutesPerDay: 5 },
      events: [...usedApp(), withoutEnglish(keys, 100)],
      practice: bare(keys),
    });
    const { progress, next } = (await kit.services.today())!;
    expect(progress).toMatchObject({ total: 3, left: 3, finished: false });
    expect(next).toEqual({ review: 3 });
  });
});
