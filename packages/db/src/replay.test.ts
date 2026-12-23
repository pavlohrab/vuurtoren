/**
 * The replay of the log, run where the database is: in the browser's worker, and in batches of
 * statements over the IPC of the computer and phone app. It makes the same tables as the replay
 * statement by statement.
 */
import { studyDayStart } from "@app/core";
import { describe, expect, it } from "vitest";
import { type SyncDb, driverFromSync } from "./driver-core.js";
import { type NativeDb, createNativeDriver } from "./native.js";
import { createNodeSyncDb } from "./node.js";
import { type RepositoryProbe, createRepository } from "./repository.js";
import type { AppEvent, SqlDriver, SqlValue, SyncEvent } from "./types.js";
import { type WorkerLike, createWorkerDriver } from "./web/driver.js";
import { type WorkerRequest, type WorkerResponse, createRequestHandler } from "./web/protocol.js";

const DAY = 86_400_000;
const D1 = studyDayStart(new Date(2026, 10, 2, 12).getTime());
const NOW = D1 + 60 * DAY;

type Statement = [sql: string, params: readonly SqlValue[]];

/** A database that writes down what it is asked, and how it was reached. */
interface Reached {
  db: SyncDb;
  driver: SqlDriver;
  statements: Statement[];
  /** Messages sent to it. */
  messages: () => number;
}

const recorded = () => {
  const inner = createNodeSyncDb();
  const statements: Statement[] = [];
  const db: SyncDb = {
    exec: (sql, params = []) => {
      statements.push([sql, params]);
      return inner.exec(sql, params);
    },
    close: () => inner.close(),
  };
  return { db, statements };
};

const direct = (): Promise<Reached> => {
  const { db, statements } = recorded();
  const driver = driverFromSync(db);
  return Promise.resolve({ db, driver, statements, messages: () => statements.length });
};

const inWorker = async (): Promise<Reached> => {
  const { db, statements } = recorded();
  const handle = createRequestHandler(() =>
    Promise.resolve({
      db,
      persistent: true,
      exportFile: () => new Uint8Array(),
      restore: () => undefined,
    }),
  );
  let messages = 0;
  const listeners: ((ev: { data: WorkerResponse }) => void)[] = [];
  const worker: WorkerLike = {
    postMessage(msg: WorkerRequest) {
      messages++;
      void handle(structuredClone(msg)).then((res) =>
        setTimeout(() => {
          for (const l of listeners) l({ data: structuredClone(res) });
        }, 0),
      );
    },
    addEventListener(type: string, fn: never) {
      if (type === "message") listeners.push(fn);
    },
    terminate() {},
  };
  const driver = await createWorkerDriver(worker, "t");
  return { db, driver, statements, messages: () => messages };
};

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const overIpc = (): Promise<Reached> => {
  const { db, statements } = recorded();
  let messages = 0;
  const run = (sql: string, params: unknown[]) => wire(db.exec(sql, wire(params) as SqlValue[]));
  // As db.rs does: errors are texts, and the first statement that fails ends the batch.
  const answer = <T>(fn: () => T): Promise<T> => {
    messages++;
    return new Promise((done, fail) => {
      try {
        done(fn());
      } catch (e) {
        fail((e as Error).message);
      }
    });
  };
  const native: NativeDb = {
    exec: (sql, params) => answer(() => run(sql, params)),
    execMany: (list) =>
      answer(() => {
        let rows: unknown[] = [];
        for (const [sql, params] of list) rows = run(sql, params);
        return rows;
      }),
    close: () => Promise.resolve(db.close()),
    exportFile: () => Promise.reject(new Error("not used")),
    importFile: () => Promise.reject(new Error("not used")),
  };
  return Promise.resolve({
    db,
    driver: createNativeDriver(native),
    statements,
    messages: () => messages,
  });
};

const answer = (key: string, at: number, o: object = {}): AppEvent =>
  ({
    type: "ExerciseAnswered",
    lang: "nl",
    key,
    skill: "recall",
    kind: "gender",
    grade: "good",
    correct: true,
    ms: 900,
    state: { key, skill: "recall", due: at + DAY, stability: 2, lastReview: at },
    at,
    ...o,
  }) as AppEvent;

const schedule = (at: number) => ({
  state: 2 as const,
  due: at + 3 * DAY,
  stability: 3,
  difficulty: 5,
  reps: 1,
  lapses: 0,
  scheduledDays: 3,
  learningSteps: 0,
  lastReview: at,
});
const review = (cardId: number, at: number): AppEvent => ({
  type: "CardReviewed",
  lang: "nl",
  cardId,
  rating: 3,
  at,
  durationMs: 1000,
  schedule: schedule(at),
});

/** Of every part of the app, over a few days. */
const history: AppEvent[] = [
  { type: "SettingChanged", key: "settings", value: { minutesPerDay: 20 } },
  {
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "vuurtoren",
    notes: [1, 2, 3].map((id) => ({
      id,
      notetypeId: "t",
      fields: ["x"],
      tags: [],
      key: `card${id}`,
    })),
    cards: [1, 2, 3].map((id) => ({ id, noteId: id, ord: 0, deck: "Words", position: id })),
  },
  {
    type: "TextImported",
    textId: "t1",
    title: "Tekst",
    lang: "nl",
    source: { kind: "paste" } as never,
    content: "Wij lezen dit verhaal. En dan gaan we naar huis.",
  },
  ...[0, 1, 2, 3].flatMap((d): AppEvent[] => {
    const at = D1 + d * DAY;
    return [
      answer("huis", at),
      answer("kat", at + 1, { correct: d % 2 === 0, kind: "meaning-choice" }),
      answer("k", at + 2, { topic: "negation", fromTopic: true, state: undefined }),
      review(1 + (d % 3), at + 3),
      { type: "TextRangeSeen", textId: "t1", start: d * 5, end: d * 5 + 8, at: at + 4 },
      {
        type: "ReadingProgress",
        textId: "t1",
        segment: d,
        clozeAccuracy: null,
        lookupsPer100: 0,
        rangesRecorded: true,
      },
      { type: "WordLookedUp", lang: "nl", key: "verhaal", textId: "t1" },
    ];
  }),
  { type: "NativeNotesRemoved", lang: "nl", noteIds: [3] },
];
/** Two words come together, one of them gets its meaning, and answers to both follow. */
const together: AppEvent[] = [
  answer("card1", D1),
  answer("card2", D1 + DAY),
  {
    type: "NativeCardsMerged",
    lang: "nl",
    merges: [
      {
        keep: 1,
        from: [2],
        fill: {},
        more: {},
        moves: [],
        cards: [{ card: 1, from: [2], before: [null, null], schedule: null, suspended: false }],
      },
    ],
  },
  answer("card2", D1 + 4 * DAY),
  { type: "NativeNoteMeaningSet", lang: "nl", noteId: 1, key: "card1~b", gloss: "b" },
  review(2, D1 + 5 * DAY),
];
/** Its evidence cannot be written, after the answer itself was. */
const broken = answer("fiets", D1, { used: [{}] });

let made = 0;
const other = (at: number, event: AppEvent): SyncEvent => ({
  id: `01JZZZZZZZZZZZZZZZZZZZ${String(++made).padStart(4, "0")}`,
  deviceId: "Z",
  hlc: `${String(at).padStart(15, "0")}-00000-Z`,
  createdAt: at,
  v: event.type === "ExerciseAnswered" && event.fromTopic ? 2 : 1,
  event,
});
const logOf = (events: readonly AppEvent[]) => events.map((e, i) => other(D1 + i, e));

/** Every row of every table. */
const dump = (db: SyncDb) =>
  Object.fromEntries(
    db
      .exec("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((t) => String(t["name"]))
      .map((t) => [t, db.exec(`SELECT * FROM "${t}"`).map((r) => JSON.stringify(r))]),
  );

/**
 * A device that holds `log`; `replayed` is what the replay of an older event did. The app does not
 * count the statements of each event (`counted`).
 */
async function device(to: () => Promise<Reached>, log: readonly SyncEvent[], counted = true) {
  const at = await to();
  const applied: [string, number][] = [];
  const probe: RepositoryProbe = counted
    ? { applied: (type, execs) => applied.push([type, execs]) }
    : {};
  const repo = await createRepository(at.driver, { deviceId: "d", now: () => NOW, probe });
  await repo.importEvents([...log].slice(1));
  at.statements.length = 0;
  const messages = at.messages();
  const result = await repo.importEvents([log[0]!]);
  expect(result.rebuilt).toBe(true);
  return {
    ...at,
    repo,
    applied,
    result,
    messages: at.messages() - messages,
    statements: [...at.statements],
  };
}

describe.each([
  { how: "in the worker", to: inWorker },
  { how: "in batches over IPC", to: overIpc },
])("a replay $how", ({ to }) => {
  it.each([
    { what: "a log of every part of the app", events: history },
    { what: "a log with words that come together", events: [...history, ...together] },
    { what: "a log with an event that fails", events: [...history, broken, answer("hond", D1)] },
  ])("$what: the same tables, statements and counts", async ({ events }) => {
    const log = logOf(events);
    const [one, two] = [await device(direct, log), await device(to, log)];
    expect(two.result).toEqual(one.result);
    expect(two.result.failed).toHaveLength(events.includes(broken) ? 1 : 0);
    expect(two.applied).toEqual(one.applied);
    // The same in the same order, so a stop leaves what it would leave there (today.test.ts).
    expect(two.statements).toEqual(one.statements);
    expect(dump(two.db)).toEqual(dump(one.db));
    const rungs = await two.repo.passedRungs("nl");
    expect(rungs.has("card1~b")).toBe(events.includes(together[0]!));
    // Nothing was lost on the way, and it works on after it.
    await two.repo.append(answer("kat", NOW));
    await one.repo.append(answer("kat", NOW));
    expect(await two.repo.studyDays("nl", 0)).toEqual(await one.repo.studyDays("nl", 0));
  });

  it("a log with an event that fails, not counted: the same tables and statements", async () => {
    const log = logOf([...history, ...together, broken, answer("hond", D1)]);
    const [one, two] = [await device(direct, log, false), await device(to, log, false)];
    expect(two.result).toEqual(one.result);
    expect(two.result.failed).toHaveLength(1);
    expect(two.statements).toEqual(one.statements);
    expect(dump(two.db)).toEqual(dump(one.db));
  });

  it("takes fewer messages than statements", async () => {
    const { messages, statements } = await device(to, logOf(history));
    expect(statements.length).toBeGreaterThan(100);
    expect(messages).toBeLessThan(statements.length / (to === inWorker ? 10 : 1.5));
  });

  it("with an event that fails it still takes fewer messages than statements", async () => {
    const { messages, statements } = await device(to, logOf([...history, broken]), false);
    expect(messages).toBeLessThan(statements.length / (to === inWorker ? 10 : 1.5));
  });

  it("an event whose write fails is named with its reason, and the others are applied", async () => {
    /** The second fails at its write, and would fail again after it. */
    const log = logOf([...history, answer("vis", D1), { ...broken, key: "vis" } as AppEvent]);
    const ends = [];
    for (const how of [direct, to]) {
      const { db, repo } = await device(how, log, false);
      db.exec(
        `CREATE TRIGGER no_fish BEFORE INSERT ON practice_answers WHEN new.key = 'vis'
         BEGIN SELECT raise(ABORT, 'no fish'); END`,
      );
      const { failed } = await repo.importEvents([
        { ...other(D1 - 1, answer("hond", D1)), id: "01JZZZZZZZZZZZZZZZZZZY0001" },
      ]);
      ends.push({ failed, tables: dump(db) });
    }
    expect(ends[1]).toEqual(ends[0]);
    const reason = expect.stringContaining("no fish") as string;
    expect(ends[1]!.failed).toEqual(log.slice(-2).map((e) => ({ id: e.id, error: reason })));
  });

  it.each(["study_day", "practice_items"])(
    "a full disk that ends the transaction at %s is what the replay reports",
    async (table) => {
      const { db, repo } = await device(to, logOf(history), false);
      const before = dump(db);
      db.exec(
        `CREATE TRIGGER full BEFORE INSERT ON ${table} BEGIN SELECT raise(ROLLBACK, 'disk is full'); END`,
      );
      await expect(repo.rebuild()).rejects.toThrow("disk is full");
      expect(dump(db)).toEqual(before);
    },
  );

  it("a disk that is full only in the second pass is reported too", async () => {
    const { db, repo } = await device(to, logOf([...history, broken]), false);
    // The first pass ends at the broken event; the tables of the days come after it.
    db.exec(
      "CREATE TRIGGER full BEFORE INSERT ON study_day BEGIN SELECT raise(ROLLBACK, 'disk is full'); END",
    );
    await expect(repo.rebuild()).rejects.toThrow("disk is full");
  });

  it("a replay that cannot finish leaves the tables and the log as they were", async () => {
    const { db, driver, repo } = await device(to, logOf(history));
    const before = dump(db);
    db.exec(
      "CREATE TRIGGER full BEFORE INSERT ON study_day BEGIN SELECT raise(ABORT, 'full'); END",
    );
    await expect(repo.rebuild()).rejects.toThrow("full");
    expect(dump(db)).toEqual(before);
    db.exec("DROP TRIGGER full");
    await repo.rebuild();
    expect(dump(db)).toEqual(before);
    await driver.close();
  });
});
