import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { createRepository } from "./repository.js";
import type { AppEvent, SqlDriver } from "./types.js";

const known = (key: string): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state: "known",
});

/** A repository that writes down the statements that reach the database. */
async function counted() {
  const driver = await createNodeDriver(":memory:");
  const sent: string[] = [];
  const spy: SqlDriver = {
    ...driver,
    exec: (sql, params) => {
      sent.push(sql);
      return driver.exec(sql, params);
    },
  };
  const repo = await createRepository(spy, { deviceId: "a" });
  await repo.append(known("huis"));
  sent.length = 0;
  const marks = async () => (await repo.knownMarks("nl")).map((m) => m.key).sort();
  return { repo, driver, sent, marks };
}

describe("one look at the database", () => {
  it("asks the same question once", async () => {
    const { repo, sent, marks } = await counted();
    await repo.oneLook(async () => {
      expect(await marks()).toEqual(["huis"]);
      expect(await marks()).toEqual(["huis"]);
      await repo.nativeWordsNow("nl");
      await repo.answersBetween("nl", 0, 1);
    });
    expect(sent.filter((sql) => sql.includes("FROM known_marks"))).toHaveLength(1);
    expect(sent.filter((sql) => sql.includes("FROM native_note_moves"))).toHaveLength(1);
  });

  it("asks again after a write, also within the look", async () => {
    const { repo, marks } = await counted();
    await repo.oneLook(async () => {
      expect(await marks()).toEqual(["huis"]);
      await repo.append(known("boom"));
      expect(await marks()).toEqual(["boom", "huis"]);
      await repo.append({ type: "WordStateCleared", lang: "nl", key: "boom" });
      expect(await marks()).toEqual(["huis"]);
    });
  });

  it("asks again after a sync", async () => {
    const { repo, marks } = await counted();
    const other = await createRepository(await createNodeDriver(":memory:"), { deviceId: "b" });
    await other.append(known("fiets"));
    await repo.oneLook(async () => {
      await marks();
      await repo.importEvents(await other.exportEvents());
      expect(await marks()).toEqual(["fiets", "huis"]);
    });
  });

  it("asks again in the next look, also when another program wrote", async () => {
    const { repo, driver, marks } = await counted();
    let end!: () => void;
    const first = repo.oneLook(async () => {
      await marks();
      await new Promise<void>((done) => (end = done));
    });
    await repo.knownMarks("nl");
    await driver.exec("DELETE FROM known_marks");
    // The first look is still open.
    expect(await repo.oneLook(marks)).toEqual([]);
    end();
    await first;
    expect(await marks()).toEqual([]);
  });

  it("keeps nothing without a look", async () => {
    const { sent, marks } = await counted();
    await marks();
    await marks();
    expect(sent.filter((sql) => sql.includes("FROM known_marks"))).toHaveLength(2);
  });

  it("keeps what a new plan of the day does not change, and reads the plan again", async () => {
    const { repo, sent, marks } = await counted();
    const at = 1_000;
    const plan = { day: 0, dayEnd: 2_000, stop: "A1", steps: [], pace: 30, minutes: 20 } as never;
    await repo.oneLook(async () => {
      await marks();
      expect(await repo.planAt("nl", at)).toBeNull();
      await repo.append({ type: "TodayPlanned", lang: "nl", day: 0, dayEnd: 2_000, plan });
      expect((await repo.planAt("nl", at))?.plan.dayEnd).toBe(2_000);
      await marks();
    });
    expect(sent.filter((sql) => sql.includes("FROM known_marks"))).toHaveLength(1);
  });
});
