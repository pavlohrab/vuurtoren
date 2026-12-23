import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { createRepository } from "./repository.js";
import { type Turn, createTurns, takeTurn } from "./turns.js";
import type { SqlDriver } from "./types.js";

/** A queue whose calls write their names down as they start. */
function queue() {
  const turns = createTurns();
  const order: string[] = [];
  const call = (name: string, turn: Turn = "normal", kind: "read" | "write" = "read") =>
    turns.inTurn(
      () => turn,
      () => turns.queue(async () => void order.push(name), kind),
    );
  return { turns, order, call };
}

describe("the order of the database calls", () => {
  it("keeps the order in which calls of one kind came", async () => {
    const { call, order } = queue();
    await Promise.all([call("a"), call("b", "normal", "write"), call("c"), call("d")]);
    expect(order).toEqual(["a", "b", "c", "d"]);
  });

  it("lets the reads of Today go first and the ones nobody waits for last", async () => {
    const { call, order } = queue();
    await Promise.all([call("later", "later"), call("screen"), call("today", "first")]);
    expect(order).toEqual(["today", "screen", "later"]);
  });

  it("lets no call pass a write that was asked before it", async () => {
    const { call, order } = queue();
    await Promise.all([
      call("later", "later"),
      call("sync", "normal", "write"),
      call("screen"),
      call("today", "first"),
    ]);
    expect(order).toEqual(["later", "sync", "today", "screen"]);
  });

  it("lets only Today's own write pass a read", async () => {
    const { call, order } = queue();
    await Promise.all([call("later", "later"), call("close", "normal", "write")]);
    await Promise.all([call("screen"), call("plan", "first", "write")]);
    expect(order).toEqual(["later", "close", "plan", "screen"]);
  });

  it("asks for the turn when a call can start, so a waiting call can move ahead", async () => {
    const { turns, call, order } = queue();
    let turn: Turn = "later";
    const plan = turns.inTurn(
      () => turn,
      () => turns.queue(async () => void order.push("plan"), "read"),
    );
    const others = [call("a"), call("b")];
    turn = "first";
    await Promise.all([plan, ...others]);
    expect(order).toEqual(["plan", "a", "b"]);
  });

  it("gives Today's next read its turn before anything else that waits", async () => {
    const { call, order } = queue();
    const today = async () => {
      for (const n of [1, 2, 3]) {
        await call(`today ${n}`, "first");
        // As the plan does between two reads.
        await Promise.resolve();
      }
    };
    await Promise.all([call("a"), call("b"), today()]);
    expect(order).toEqual(["today 1", "today 2", "today 3", "a", "b"]);
  });

  it("gives a screen's next read its turn before what nobody waits for", async () => {
    const { call, order } = queue();
    const screen = async () => {
      await call("screen 1");
      await call("screen 2");
    };
    await Promise.all([call("later", "later"), screen()]);
    expect(order).toEqual(["screen 1", "screen 2", "later"]);
  });

  it("goes on when Today waits for something that comes later in the queue", async () => {
    const { call, order } = queue();
    const model = call("model");
    const today = async () => {
      await call("today 1", "first");
      await model;
      await call("today 2", "first");
    };
    await Promise.all([today(), call("later", "later")]);
    expect(order).toEqual(["today 1", "model", "today 2", "later"]);
  });

  it("goes on after a call that failed", async () => {
    const { turns, call, order } = queue();
    const bad = turns.queue(() => Promise.reject(new Error("no")), "read");
    await expect(bad).rejects.toThrow("no");
    const thrown = turns.queue(() => {
      throw new Error("at once");
    }, "read");
    await expect(thrown).rejects.toThrow("at once");
    await call("a");
    expect(order).toEqual(["a"]);
  });
});

describe("the repository's calls", () => {
  /** A repository that writes down what it asks its database. */
  async function recorded() {
    const asked: string[] = [];
    const node = await createNodeDriver(":memory:");
    const driver: SqlDriver = {
      ...node,
      exec: (sql, params) => {
        asked.push(sql.replace(/\s+/g, " ").trim());
        return node.exec(sql, params);
      },
    };
    const repo = await createRepository(driver);
    asked.length = 0;
    return { repo, asked };
  }

  it("take the turn of the one who asks", async () => {
    const { repo, asked } = await recorded();
    const today = takeTurn(repo, () => "first");
    const behind = takeTurn(repo, () => "later");
    await Promise.all([behind.head(), repo.shelves(), today.lastActiveAt("nl")]);
    expect(asked[0]).toContain("last_active");
    expect(asked[1]).toContain("SELECT * FROM events WHERE type IN");
    expect(asked[2]).toContain("max(rowid)");
  });

  it("read what was written before they were asked", async () => {
    const { repo } = await recorded();
    const today = takeTurn(repo, () => "first");
    const behind = takeTurn(repo, () => "later");
    const old = behind.setting("a");
    void repo.append({ type: "SettingChanged", key: "a", value: 1 });
    const now = today.setting("a");
    expect(await now).toBe(1);
    // Asked before it was written, so it reads as it did then.
    expect(await old).toBeUndefined();
  });

  it.each([
    ["rebuild", (r) => r.rebuild()],
    ["importEvents", (r) => r.importEvents([])],
    ["takeJoinedProfiles", (r) => r.takeJoinedProfiles([])],
    ["compact", (r) => r.compact()],
    ["setSyncState", (r) => r.setSyncState({})],
    ["appendAll", (r) => r.appendAll([])],
    ["putBlob", (r) => r.putBlob(new Uint8Array([1]), "image/png").catch(() => undefined)],
    ["analyzerSeen", (r) => r.analyzerSeen("1")],
    ["exclusive", (r) => r.exclusive(async () => undefined)],
  ] as [string, (r: Awaited<ReturnType<typeof createRepository>>) => Promise<unknown>][])(
    "let nothing pass %s",
    async (_name, write) => {
      const { repo } = await recorded();
      const order: string[] = [];
      await Promise.all([
        write(repo).then(() => order.push("write")),
        takeTurn(repo, () => "first")
          .head()
          .then(() => order.push("today")),
      ]);
      expect(order).toEqual(["write", "today"]);
    },
  );
});
