/**
 * One look at the database: while a page reads the day, the same question is sent once and its
 * answer is kept for the next one who asks it. Every write drops the answers, and so does the start
 * of another look, as another program can have written to the file since.
 */
import type { SqlDriver, SqlValue } from "./types.js";

type Rows = Awaited<ReturnType<SqlDriver["exec"]>>;

export interface Looks {
  /** The driver, with the answers of the open look. Every write has to go through it. */
  driver: SqlDriver;
  /** Reads within `work` are of one look. */
  oneLook<T>(work: () => Promise<T>): Promise<T>;
  /** Run a call that only reads. No write may run beside it (turns.ts). */
  reading<T>(call: () => Promise<T>): Promise<T>;
}

const READS = /^\s*(SELECT|WITH)\b/i;
const CHANGES = /\b(INSERT|UPDATE|DELETE|REPLACE)\b/i;
/** The two tables that a new plan of the day writes to. No other table changes with them. */
const PLAN_WRITE = /^\s*INSERT (?:OR REPLACE )?INTO (events|today_plans)\b/;

/** So that a look that hangs holds no old answers: a look asks again after this long. */
const KEEP_MS = 30_000;
/** The first look of a day asks about 40. */
const MOST_KEPT = 200;

/** Rows of their own for everyone who asks. */
const copied = (rows: Rows): Rows => rows.map((row) => ({ ...row }));

export function createLooks(driver: SqlDriver, clock = () => performance.now()): Looks {
  /** The questions of the open look with their answers, from the moment that they are asked. */
  let kept: Map<string, Promise<Rows>> | null = null;
  /** Without a look: the questions under way, for who asks the same meanwhile. */
  const underWay = new Map<string, Promise<Rows>>();
  /** When the newest look began, or its answers were last dropped for their age. */
  let since = 0;
  let open = 0;
  /** Calls under way that only read. */
  let reading = 0;

  /** For a write. An answer that is still under way was asked before it, and goes too. */
  function drop(sql?: string): void {
    const table = sql && PLAN_WRITE.exec(sql)?.[1];
    for (const answers of [underWay, kept])
      for (const question of answers?.keys() ?? [])
        if (!table || question.includes(table)) answers!.delete(question);
  }

  async function exec(sql: string, params: readonly SqlValue[] = []): Promise<Rows> {
    if (!READS.test(sql) || CHANGES.test(sql)) {
      drop(sql);
      return driver.exec(sql, params);
    }
    if (kept && clock() - since >= KEEP_MS) {
      kept = new Map();
      since = clock();
    }
    const from = kept ?? underWay;
    if (reading === 0 || params.some((p) => typeof p === "object" && p !== null))
      return driver.exec(sql, params);
    const values = params.map((p) => [typeof p, String(p)]);
    const question = `${sql}\n${JSON.stringify(values)}`;
    const known = from.get(question);
    if (known) return copied(await known);
    const asked = driver.exec(sql, params);
    if (from.size >= MOST_KEPT) from.clear();
    from.set(question, asked);
    const forget = () => {
      if (from.get(question) === asked) from.delete(question);
    };
    try {
      const rows = copied(await asked);
      if (from === underWay) forget();
      return rows;
    } catch (e) {
      forget();
      throw e;
    }
  }

  const { execMany, replay } = driver;
  return {
    driver: {
      ...driver,
      exec,
      ...(execMany && {
        execMany: (list) => {
          drop();
          return execMany.call(driver, list);
        },
      }),
      ...(replay && {
        replay: (counted) => {
          drop();
          return replay.call(driver, counted);
        },
      }),
    },
    async oneLook(work) {
      open += 1;
      kept = new Map();
      since = clock();
      try {
        return await work();
      } finally {
        open -= 1;
        if (open === 0) kept = null;
      }
    },
    async reading(call) {
      reading += 1;
      try {
        return await call();
      } finally {
        reading -= 1;
      }
    },
  };
}
