/** How often a look at Today asks its database, and that no look says what was true before. */
import { nextStudyDayStart } from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  HOUR,
  type Kit,
  answerRef,
  closeAll,
  dueItems,
  itemsOf,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

/** Services whose database writes down what it is asked. */
async function counted(o: Kit = {}) {
  const sent: string[] = [];
  const kit = await todaySetup({
    ...o,
    events: [...usedApp(), ...dueItems(4, AT_9 - HOUR)],
    driver: (d) => ({
      ...d,
      exec: (sql, params) => {
        sent.push(sql.trim());
        return d.exec(sql, params);
      },
    }),
  });
  const asked = (what: string) => sent.filter((sql) => sql.startsWith(what)).length;
  return { ...kit, sent, asked };
}

describe("what a look at Today reads", () => {
  it("asks each of the small questions once, also in the look that makes the list", async () => {
    const kit = await counted();
    for (const look of ["first", "second"]) {
      kit.sent.length = 0;
      await kit.services.today();
      const once = {
        words: kit.asked("SELECT m.key AS key"),
        marks: kit.asked("SELECT key, at FROM known_marks"),
        params: kit.asked("SELECT data FROM fsrs_params"),
      };
      expect(once, look).toEqual({ words: 1, marks: 1, params: 1 });
      expect(kit.asked("SELECT max(at) AS at FROM last_active"), look).toBeLessThanOrEqual(1);
      expect(kit.asked("SELECT hlc, plan FROM today_plans"), look).toBe(1);
    }
  });

  it("has an answer, a mark, its Undo, a sync and a new day in the next look", async () => {
    const [kit, other] = [await counted({ deviceId: "a" }), await todaySetup({ deviceId: "b" })];
    const look = async () => (await kit.services.today())!;
    const { plan, progress } = await look();
    const done = async () => (await look()).progress.done;
    expect(progress.done).toBe(0);

    // A look that began before the answer is still open.
    const before = kit.services.today();
    await answerRef(kit, itemsOf(plan)[0]!);
    expect(await done()).toBe(1);
    await before;

    const word = itemsOf(plan).findLast((r) => r.startsWith("n:"))!;
    const key = word.slice(2).split("\u0000")[0]!;
    const mark = await kit.services.markKnown((await kit.services.inspectWord(key))!);
    expect(await done()).toBe(2);
    await kit.services.undoKnown!(mark.undo!);
    expect(await done()).toBe(1);

    await sync(kit, other);
    await answerRef(other, word);
    await sync(kit, other);
    expect(await done()).toBe(2);

    kit.clock.set(nextStudyDayStart(AT_9) + HOUR);
    const next = await look();
    expect(next.plan.day).toBe(nextStudyDayStart(AT_9));
    expect(next.progress.done).toBe(0);
  });
});

describe("the next new words on their own", () => {
  it("share their reads with the slips asked at the same time, and come first", async () => {
    const kit = await counted();
    await kit.services.today();
    kit.sent.length = 0;
    const order: string[] = [];
    await Promise.all([
      kit.services.slips("today").then(() => order.push("all")),
      kit.services.slips("today", { only: "more" }).then(() => order.push("more")),
    ]);
    expect(order).toEqual(["more", "all"]);
    expect(kit.asked("SELECT key, kind, result, at, point")).toBe(1);
  });

  it("are those of the slips, without a read for the other slips", async () => {
    const kit = await counted();
    await kit.services.today();
    const all = await kit.services.slips("today");
    kit.sent.length = 0;
    const only = await kit.services.slips("today", { only: "more" });
    expect(only).toEqual({ met: null, mistakes: null, more: all.more, known: null, topics: [] });
    expect(only.more!.keys).toHaveLength(10);
    expect(kit.asked("SELECT * FROM topic_score")).toBe(0);
    expect(kit.asked("SELECT t.id, t.title")).toBe(0);
  });
});
