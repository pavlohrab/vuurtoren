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
  /** Run a call that only reads. The calls run one at a time (turns.ts). */
  reading<T>(call: () => Promise<T>): Promise<T>;
}

const READS = /^\s*(SELECT|WITH)\b/i;
const CHANGES = /\b(INSERT|UPDATE|DELETE|REPLACE)\b/i;
/** The two tables that a new plan of the day writes to. No other table changes with them. */
const PLAN_WRITE = /^\s*INSERT (?:OR REPLACE )?INTO (events|today_plans)\b/;

export function createLooks(driver: SqlDriver): Looks {
  let kept: Map<string, Rows> | null = null;
  let open = 0;
  let readsOnly = false;

  function drop(sql: string): void {
    const table = PLAN_WRITE.exec(sql)?.[1];
    if (!table) return kept?.clear();
    for (const question of kept?.keys() ?? []) if (question.includes(table)) kept!.delete(question);
  }

  async function exec(sql: string, params: readonly SqlValue[] = []): Promise<Rows> {
    if (!READS.test(sql) || CHANGES.test(sql)) {
      drop(sql);
      return driver.exec(sql, params);
    }
    const from = kept;
    if (!readsOnly || !from || params.some((p) => typeof p === "object" && p !== null))
      return driver.exec(sql, params);
    const question = `${sql}\u0000${params.map((p) => `${typeof p} ${p as string}`).join("\u0000")}`;
    const known = from.get(question);
    if (known) return known;
    const rows = await driver.exec(sql, params);
    from.set(question, rows);
    return rows;
  }

  const { execMany, replay } = driver;
  return {
    driver: {
      ...driver,
      exec,
      ...(execMany && {
        execMany: (list) => {
          kept?.clear();
          return execMany.call(driver, list);
        },
      }),
      ...(replay && {
        replay: (counted) => {
          kept?.clear();
          return replay.call(driver, counted);
        },
      }),
    },
    async oneLook(work) {
      open += 1;
      kept = new Map();
      try {
        return await work();
      } finally {
        open -= 1;
        if (open === 0) kept = null;
      }
    },
    async reading(call) {
      readsOnly = true;
      try {
        return await call();
      } finally {
        readsOnly = false;
      }
    },
  };
}
