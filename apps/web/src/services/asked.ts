/**
 * What a person asked for while the app still reads what it needs to save it. The save itself is
 * kept by the repository (kept.ts in the database package), but only from the moment it is asked
 * for. Until then the question is kept here, and the next start asks it again.
 */
import { DatabaseTerminatedError, type Press } from "@app/db";
import type { KeyValueStorage } from "@app/ai";

const KEY = "vuurtoren.asked";

interface Question {
  id: string;
  /** The database it was asked of. */
  db: string;
  name: string;
  args: unknown[];
  press?: Press;
}

/** What a damaged entry holds is not asked, and goes at the next write. */
const isQuestion = (q: unknown): q is Question => {
  const { id, db, name, args } = (q ?? {}) as Partial<Question>;
  return [id, db, name].every((s) => typeof s === "string") && Array.isArray(args);
};

/** One question that is kept. */
export interface Kept {
  /** Asked again: when it was pressed, for a choice that must not win over a later one. */
  press?: Press;
  /** The first save is asked for; this is what is left to do after it. */
  next(name: string, args: unknown[]): void;
  /** Every save is asked for, or there is nothing to save. */
  done(): void;
}

export interface Asked {
  /** Keeps the question while `work` runs. Its last save says `done`, before it is waited for. */
  keep<T>(name: string, args: unknown[], work: (kept: Kept) => Promise<T>): Promise<T>;
  /**
   * The same for a press that waits its turn behind other saves: the question is kept now, and what
   * comes back does the work. It has to be called, once.
   */
  hold<T>(name: string, args: unknown[], work: (kept: Kept) => Promise<T>): () => Promise<T>;
  /**
   * Asks again what an earlier page left, oldest first, by name. Work that keeps its question at once
   * has it kept until it is done, also when this page goes too.
   */
  again(by: Record<string, (...args: never[]) => Promise<unknown>>): Promise<void>;
  /** Until `until` is there, new work waits, kept: what an earlier page left comes first. */
  after(until: Promise<unknown>): void;
}

/** For tests and for data that ends with the page. */
export const keepsNothing: Asked = {
  keep: (name, args, work) => keepsNothing.hold(name, args, work)(),
  hold: (_name, _args, work) => () => work({ next: () => undefined, done: () => undefined }),
  again: () => Promise.resolve(),
  after: () => undefined,
};

/** `now` gives the time of a press. */
export function createAsked(storage: KeyValueStorage, db: string, now?: () => Press): Asked {
  const read = (): Question[] => {
    try {
      const all: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
      return Array.isArray(all) ? all.filter(isQuestion) : [];
    } catch {
      return [];
    }
  };
  const write = (all: Question[]): void => {
    try {
      if (all.length) storage.setItem(KEY, JSON.stringify(all));
      else storage.removeItem(KEY);
    } catch {
      // Full or blocked: the save itself still runs.
    }
  };
  let n = 0;
  /** The question that is being asked again, until its work keeps it: it keeps its place then. */
  let resumed: Question | undefined;
  /** What new work waits for. */
  let before: Promise<unknown> | undefined;
  const hold: Asked["hold"] = (name, args, work) => {
    const id = resumed?.id ?? `${Date.now()}-${n++}`;
    const press = resumed?.press;
    const first = resumed ? undefined : before;
    if (!resumed) write([...read(), { id, db, name, args, ...(now ? { press: now() } : {}) }]);
    resumed = undefined;
    const kept: Kept = {
      ...(press ? { press } : {}),
      next: (name, args) => write(read().map((q) => (q.id === id ? { ...q, name, args } : q))),
      done: () => {
        const all = read();
        if (all.some((q) => q.id === id)) write(all.filter((q) => q.id !== id));
      },
    };
    return async () => {
      try {
        if (first) await first;
        const answer = await work(kept);
        kept.done();
        return answer;
      } catch (e) {
        // The page is going. Any other failure is said on the page.
        if (!(e instanceof DatabaseTerminatedError)) kept.done();
        throw e;
      }
    };
  };
  return {
    hold,
    after(until) {
      const ended = until.then(
        () => undefined,
        () => undefined,
      );
      before = ended;
      void ended.then(() => {
        if (before === ended) before = undefined;
      });
    },
    keep: (name, args, work) => hold(name, args, work)(),
    async again(by) {
      const left = read();
      if (!left.length) return;
      for (const q of left) {
        const drop = () => write(read().filter((other) => other.id !== q.id));
        if (q.db !== db) {
          drop();
          continue;
        }
        try {
          resumed = q;
          const work = by[q.name]?.(...(q.args as never[]));
          // Its work did not keep it: it is not tried at every start.
          if (resumed) drop();
          resumed = undefined;
          await work;
        } catch (e) {
          if (resumed) drop();
          resumed = undefined;
          // The page is going again, and all that is left waits for the next start.
          if (e instanceof DatabaseTerminatedError) return;
          console.warn("Could not do again what was asked last time:", e);
        }
      }
    },
  };
}
