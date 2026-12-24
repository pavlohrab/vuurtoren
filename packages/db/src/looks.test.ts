import { describe, expect, it } from "vitest";
import { createLooks } from "./looks.js";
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

/** A database of one table, which `write` changes as another program does: past the looks. */
async function table() {
  const database = await createNodeDriver(":memory:");
  await database.exec("CREATE TABLE t (a TEXT, b TEXT)");
  const write = (a: string, b: string) => database.exec("INSERT INTO t VALUES (?, ?)", [a, b]);
  let ms = 0;
  let sent = 0;
  const looks = createLooks(
    { ...database, exec: (sql, params) => (sent++, database.exec(sql, params)) },
    () => ms,
  );
  const ask = (sql: string, params?: string[]) =>
    looks.reading(() => looks.driver.exec(sql, params));
  return {
    ...looks,
    ask,
    write,
    pass: (by: number) => (ms += by),
    sent: () => sent,
    /** A look that never ends. */
    hang: () => void looks.oneLook(() => new Promise(() => undefined)),
  };
}

describe("the kept answers", () => {
  it("are not changed by who got one", async () => {
    const { oneLook, ask, write } = await table();
    await write("huis", "1");
    await oneLook(async () => {
      for (let i = 0; i < 3; i++) {
        const rows = await ask("SELECT a, b FROM t");
        expect(rows).toEqual([{ a: "huis", b: "1" }]);
        rows[0]!["a"] = "changed";
        rows.push({});
      }
    });
  });

  it("are not mixed up when a word holds the sign between two values", async () => {
    const { oneLook, ask, write } = await table();
    await write("a\u0000string b", "c");
    const sql = "SELECT count(*) AS n FROM t WHERE a = ? AND b = ?";
    await oneLook(async () => {
      expect(await ask(sql, ["a\u0000string b", "c"])).toEqual([{ n: 1 }]);
      expect(await ask(sql, ["a", "b\u0000string c"])).toEqual([{ n: 0 }]);
    });
  });

  it("go after a while when a look never ends", async () => {
    const { hang, ask, write, pass } = await table();
    hang();
    const count = async () => (await ask("SELECT count(*) AS n FROM t"))[0]!["n"];
    expect(await count()).toBe(0);
    await write("huis", "1");
    pass(60_000);
    expect(await count()).toBe(1);
    await write("boom", "2");
    pass(60_000);
    expect(await count()).toBe(2);
  });

  it("do not grow without end", async () => {
    const { oneLook, ask, sent } = await table();
    await oneLook(async () => {
      const first = () => ask("SELECT 1 WHERE 'first' = ?", ["first"]);
      await first();
      for (let i = 0; i < 1_000; i++) await ask("SELECT 1 WHERE 'x' = ?", [String(i)]);
      const before = sent();
      await first();
      expect(sent()).toBe(before + 1);
    });
  });

  it("of a look that failed are gone", async () => {
    const { oneLook, ask, write } = await table();
    const count = async () => (await ask("SELECT count(*) AS n FROM t"))[0]!["n"];
    const failing = oneLook(async () => {
      await count();
      throw new Error("half way");
    });
    await expect(failing).rejects.toThrow("half way");
    await write("huis", "1");
    expect(await count()).toBe(1);
  });

  it("are not of a transaction that is taken back", async () => {
    const { oneLook, ask, driver } = await table();
    const count = async () => (await ask("SELECT count(*) AS n FROM t"))[0]!["n"];
    await oneLook(async () => {
      expect(await count()).toBe(0);
      const undone = driver.transaction(async () => {
        await driver.exec("INSERT INTO t VALUES ('a', 'b')");
        expect(await driver.exec("SELECT count(*) AS n FROM t")).toEqual([{ n: 1 }]);
        throw new Error("taken back");
      });
      await expect(undone).rejects.toThrow("taken back");
      expect(await count()).toBe(0);
    });
  });
});
