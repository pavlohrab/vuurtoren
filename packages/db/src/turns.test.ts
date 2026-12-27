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

/** Calls that stay under way until the test ends them; four reads may run together. */
function together(atOnce?: number) {
  const turns = createTurns(atOnce);
  const running: string[] = [];
  const started: string[] = [];
  const ends = new Map<string, { done: () => void; fail: (e: Error) => void }>();
  const call = (name: string, turn: Turn = "normal", kind: "read" | "write" = "read") =>
    turns.inTurn(
      () => turn,
      () =>
        turns.queue(async () => {
          running.push(name);
          started.push(name);
          try {
            await new Promise<void>((done, fail) => ends.set(name, { done, fail }));
          } finally {
            running.splice(running.indexOf(name), 1);
          }
        }, kind),
    );
  /** Long enough for everything that can start to start. */
  const settle = () => new Promise((done) => setTimeout(done, 5));
  const end = async (...names: string[]) => {
    for (const name of names) ends.get(name)!.done();
    await settle();
  };
  return { turns, running, started, ends, call, settle, end };
}

describe("reads that run together", () => {
  it("are four at most, and the fifth waits for a place", async () => {
    const { call, running, settle, end } = together(4);
    for (const name of ["a", "b", "c", "d", "e"]) void call(name);
    await settle();
    expect(running).toEqual(["a", "b", "c", "d"]);
    await end("c");
    expect(running).toEqual(["a", "b", "d", "e"]);
  });

  it("take in a read that is asked while others are under way", async () => {
    const { call, running, settle } = together(4);
    void call("a");
    await settle();
    void call("b");
    await settle();
    expect(running).toEqual(["a", "b"]);
  });

  it("all end before a write, and what is asked after the write waits for it", async () => {
    const { call, running, settle, end } = together(4);
    void call("a");
    void call("b");
    void call("write", "normal", "write");
    void call("c");
    void call("today", "first");
    await settle();
    expect(running).toEqual(["a", "b"]);
    await end("a");
    expect(running).toEqual(["b"]);
    await end("b");
    expect(running).toEqual(["write"]);
    void call("d", "first");
    await settle();
    expect(running).toEqual(["write"]);
    await end("write");
    expect(running).toEqual(["today", "d"]);
    await end("today", "d");
    expect(running).toEqual(["c"]);
  });

  it("end before Today's own write, which passes the reads that wait", async () => {
    const { call, running, settle, end } = together(2);
    for (const name of ["a", "b", "c"]) void call(name);
    await settle();
    void call("plan", "first", "write");
    await settle();
    await end("a");
    expect(running).toEqual(["b"]);
    await end("b");
    expect(running).toEqual(["plan"]);
    await end("plan");
    expect(running).toEqual(["c"]);
  });

  it("let two writes run one after the other", async () => {
    const { call, running, settle, end } = together(4);
    void call("one", "normal", "write");
    void call("two", "normal", "write");
    await settle();
    expect(running).toEqual(["one"]);
    await end("one");
    expect(running).toEqual(["two"]);
  });

  it("are all of one turn", async () => {
    const { call, running, settle, end } = together(4);
    void call("later", "later");
    void call("screen");
    void call("today", "first");
    await settle();
    expect(running).toEqual(["today"]);
    await end("today");
    expect(running).toEqual(["screen"]);
    await end("screen");
    expect(running).toEqual(["later"]);
  });

  it("give the next place to nobody while a read of a better turn waits", async () => {
    const { call, running, settle, end } = together(2);
    for (const name of ["a", "b", "c"]) void call(name);
    await settle();
    void call("today", "first");
    await settle();
    expect(running).toEqual(["a", "b"]);
    await end("a");
    expect(running).toEqual(["b"]);
    await end("b");
    expect(running).toEqual(["today"]);
    await end("today");
    expect(running).toEqual(["c"]);
  });

  it("run one at a time when nobody waits for them, so a screen waits for one at most", async () => {
    const { call, running, started, settle, end } = together(4);
    for (const name of ["a", "b", "c"]) void call(name, "later");
    await settle();
    expect(running).toEqual(["a"]);
    void call("d", "later");
    await settle();
    expect(running).toEqual(["a"]);
    void call("screen 1");
    void call("screen 2");
    await settle();
    await end("a");
    expect(running).toEqual(["screen 1", "screen 2"]);
    await end("screen 1", "screen 2");
    expect(running).toEqual(["b"]);
    await end("b");
    await end("c");
    await end("d");
    expect(started).toEqual(["a", "screen 1", "screen 2", "b", "c", "d"]);
  });

  it("free their place when they fail", async () => {
    const { call, running, ends, settle } = together(2);
    const bad = call("bad");
    for (const name of ["a", "b"]) void call(name);
    await settle();
    ends.get("bad")!.fail(new Error("no"));
    await expect(bad).rejects.toThrow("no");
    await settle();
    expect(running).toEqual(["a", "b"]);
  });

  it("are one when nothing else is asked for", async () => {
    const { call, running, settle, end } = together();
    void call("a");
    void call("b");
    await settle();
    expect(running).toEqual(["a"]);
    await end("a");
    expect(running).toEqual(["b"]);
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
    [1, undefined],
    [4, 4],
  ])("send %i reads at once when readsAtOnce is %s", async (most, readsAtOnce) => {
    const node = await createNodeDriver(":memory:");
    let under = 0;
    let seen = 0;
    const driver: SqlDriver = {
      ...node,
      exec: async (sql, params) => {
        seen = Math.max(seen, ++under);
        await new Promise((done) => setTimeout(done, 1));
        under -= 1;
        return node.exec(sql, params);
      },
    };
    const repo = await createRepository(driver, readsAtOnce ? { readsAtOnce } : {});
    seen = 0;
    await Promise.all(["a", "b", "c", "d", "e", "f"].map((key) => repo.setting(key)));
    expect(seen).toBe(most);
  });

  it("never send a write beside a read", async () => {
    const node = await createNodeDriver(":memory:");
    const under: string[] = [];
    const beside: string[] = [];
    const driver: SqlDriver = {
      ...node,
      exec: async (sql, params) => {
        const kind = /^\s*(SELECT|WITH)\b/i.test(sql) ? "read" : "write";
        if (under.length > 0 && (kind === "write" || under.includes("write")))
          beside.push(sql.slice(0, 60));
        under.push(kind);
        await new Promise((done) => setTimeout(done, 1));
        under.splice(under.indexOf(kind), 1);
        return node.exec(sql, params);
      },
    };
    const repo = await createRepository(driver, { readsAtOnce: 4 });
    const seen: unknown[] = [];
    const work: Promise<unknown>[] = [];
    for (let n = 1; n <= 5; n++) {
      work.push(repo.append({ type: "SettingChanged", key: "n", value: n }));
      for (let i = 0; i < 6; i++) work.push(repo.setting("n").then((v) => seen.push([n, v])));
      work.push(repo.listTexts(), repo.words("nl"));
    }
    await Promise.all(work);
    expect(beside).toEqual([]);
    expect(seen).toHaveLength(30);
    for (const [n, v] of seen as [number, unknown][]) expect(v).toBe(n);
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
