/**
 * What was written on this device since the app opened, counted. A page keeps what it read for as
 * long as the count is the same. It stands around the repository, so a write in the background, of a
 * plan, a sync or a text's analysis, counts like one that a page asked for.
 */
import type { VuurtorenRepository } from "@app/db";
import type { PracticeData } from "@app/nlp-client";

let writes = 0;
/** Writes that have begun and not ended. */
let underWay = 0;
const planListeners = new Set<() => void>();

export const writesSoFar = (): number => writes;

export const isWriting = (): boolean => underWay > 0;

/** Something that the exercises go by has changed, also what is only kept in memory. */
export function studyChanged(): void {
  writes += 1;
}

/** Called after a plan of the day was saved. Returns the way to stop it. */
export function onPlanWritten(listener: () => void): () => void {
  planListeners.add(listener);
  return () => planListeners.delete(listener);
}

/**
 * The methods that write what an exercise or a number can go by. Not here: images, the versions of
 * the analyzer, what sync notes for itself, and `compact`, which changes no projection. The test of
 * this file fails for a new method that writes and is not here.
 */
const WRITES: ReadonlySet<PropertyKey> = new Set<keyof VuurtorenRepository>([
  "append",
  "appendAll",
  "changeSetting",
  "changeProfile",
  "writeKept",
  "importEvents",
  "takeJoinedProfiles",
  "saveTextAnalysis",
  "saveTextGrammar",
  "saveTextExtras",
  "saveTextBundle",
  "rebuild",
]);

const isPlan = (e: unknown) => (e as { type?: string } | null)?.type === "TodayPlanned";
/** A sync ends with an import, also when nothing came. */
const cameToNothing = (name: PropertyKey, result: unknown): boolean => {
  if (name !== "importEvents") return false;
  const { added, rebuilt } = result as Awaited<ReturnType<VuurtorenRepository["importEvents"]>>;
  return added === 0 && !rebuilt;
};

/** The repository, with every write counted once it ended, also when it failed. */
export function watchWrites(repo: VuurtorenRepository): VuurtorenRepository {
  return new Proxy(repo, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== "function" || !WRITES.has(name)) return value;
      return async (...args: unknown[]) => {
        let nothing = false;
        let saved = false;
        underWay += 1;
        try {
          const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          nothing = cameToNothing(name, result);
          // Not of a plan that failed: the slips would be read again, make it again, and so on.
          saved = true;
          return result;
        } finally {
          underWay -= 1;
          if (!nothing) studyChanged();
          if (saved && [args[0]].flat().some(isPlan)) for (const l of planListeners) l();
        }
      };
    },
  });
}

/**
 * The practice data of the server, with each change counted of whether it answers: without it there
 * are fewer kinds of exercise. The first time that it is asked is no change: whoever asked has that
 * in its numbers.
 */
export function watchServer(data: PracticeData): PracticeData {
  let was: boolean | undefined;
  const watched =
    <A extends [lang: string, items: readonly unknown[], ...unknown[]], R>(
      ask: (...args: A) => Promise<R>,
    ) =>
    async (...args: A): Promise<R> => {
      try {
        return await ask(...args);
      } finally {
        // Asked for no word, it says nothing of the server.
        if (args[1].length > 0) {
          const is = data.degraded();
          if (was !== undefined && is !== was) studyChanged();
          was = is;
        }
      }
    };
  return {
    degraded: data.degraded,
    forms: watched(data.forms),
    similar: watched(data.similar),
    sentences: watched(data.sentences),
  };
}
