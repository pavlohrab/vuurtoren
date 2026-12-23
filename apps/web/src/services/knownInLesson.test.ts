/** "I know it" on a new word of the day's lesson, with its Undo (decision 193). */
import { type ItemRef, parseRef, ref } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  type TodayKit,
  closeAll,
  itemsOf,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

// markKnown schedules the card by the device's clock.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: AT_9 }));
afterEach(async () => {
  vi.useRealTimers();
  await closeAll();
});

const refs = async (kit: TodayKit) => (await kit.services.startToday())!.lesson.refs;
const done = async (kit: TodayKit) => (await kit.services.today())!.progress.done;
const keyOf = (r: ItemRef) => (parseRef(r) as { key: string }).key;
/** The mark as the word card makes it; its Undo. */
async function mark(kit: TodayKit, key: string) {
  const { undo } = await kit.services.markKnown(await kit.services.inspectWord(key));
  return undo!;
}
const answersAndReviews = async (kit: TodayKit) =>
  (await kit.repo.events()).filter((e) =>
    ["ExerciseAnswered", "CardReviewed"].includes(e.event.type),
  ).length;

describe("I know it on a new word in a lesson", () => {
  it("a new word marked known is done, and Undo opens it again", async () => {
    const kit = await todaySetup({ events: usedApp() });
    const [first] = await refs(kit);
    const undo = await mark(kit, keyOf(first!));
    expect(await done(kit)).toBe(1);
    expect(await refs(kit)).not.toContain(first);
    await kit.services.undoKnown!(undo);
    expect(await done(kit)).toBe(0);
    expect(await refs(kit)).toContain(first);
  });

  it("a mark begins the day, so other minutes leave the list as it is", async () => {
    const kit = await todaySetup({ events: usedApp() });
    const [first] = await refs(kit);
    const { plan } = (await kit.services.today())!;
    await mark(kit, keyOf(first!));
    await kit.services.saveSettings({ minutesPerDay: 45 });
    expect((await kit.services.today())!.plan).toEqual(plan);
  });

  it("the mark is no answer and no review, and its check is in the next day's plan", async () => {
    // What the app writes at its first start: marks from then on get a check.
    const started: AppEvent = { type: "SettingChanged", key: "start:nl", value: DAY0 };
    const kit = await todaySetup({ events: [started, ...usedApp()] });
    const key = keyOf((await refs(kit))[0]!);
    const before = await answersAndReviews(kit);
    await mark(kit, key);
    expect(await answersAndReviews(kit)).toEqual(before);
    kit.clock.set(kit.clock.now() + DAY);
    expect(itemsOf((await kit.services.today())!.plan)).toContain(ref.known(key));
  });

  it.each(["mark first", "undo first"])("both devices agree, %s", async (order) => {
    const a = await todaySetup({ events: usedApp(), deviceId: "a" });
    const b = await todaySetup({ deviceId: "b" });
    const key = keyOf((await refs(a))[0]!);
    await sync(a, b);
    const undo = await mark(a, key);
    if (order === "mark first") {
      await sync(a, b);
      expect(await done(b)).toBe(1);
    }
    await a.services.undoKnown!(undo);
    await sync(a, b);
    expect([await done(a), await done(b)]).toEqual([0, 0]);
  });
});
