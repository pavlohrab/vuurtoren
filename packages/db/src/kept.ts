/**
 * Saves that were asked for and are not in the database yet. A save is many messages to the
 * database, and a page that is reloaded or closed takes the rest of them with it. So each act (the
 * events of one call) is put aside at once, in a store that the host hands in, and taken out when it
 * is written. The next start writes what is left, before anything is read.
 */
import { isHlc, isUlid } from "./ids.js";
import type { AppEvent, SyncEvent } from "./types.js";

/** Where the acts wait. Each call is made at once; one that throws never stops the save. */
export interface KeptStore {
  /** Keep an act under this id, or replace it. */
  keep(id: string, act: string): void;
  drop(id: string): void;
  /** What is kept, by id. */
  all(): [id: string, act: string][];
}

/** More than this for one act does not go in: a browser gives an app about 5 MB. */
const MAX_ACT_CHARS = 100_000;

/** Long work whose button says that it is not done yet: made again by hand, and big. */
const LEFT_OUT: ReadonlySet<AppEvent["type"]> = new Set<AppEvent["type"]>([
  "TextImported",
  "TextAnalyzed",
  "TextGrammarDetected",
  "AnkiSnapshotImported",
  "CourseImported",
  "NativeReviewsAdded",
]);

/** Undefined when the act stays out. */
function written(act: readonly SyncEvent[]): string | undefined {
  if (act.length === 0 || act.some((e) => LEFT_OUT.has(e.event.type))) return undefined;
  const text = JSON.stringify(act);
  return text.length > MAX_ACT_CHARS ? undefined : text;
}

/** The act as `written` made it, of the database `deviceId`; null for anything else. */
function readAct(text: string, deviceId: string): SyncEvent[] | null {
  try {
    const act = JSON.parse(text) as SyncEvent[];
    const own =
      Array.isArray(act) &&
      act.length > 0 &&
      act.every(
        (e) =>
          isUlid(e.id) &&
          e.deviceId === deviceId &&
          isHlc(e.hlc, deviceId) &&
          typeof e.event.type === "string",
      );
    return own ? act : null;
  } catch {
    return null;
  }
}

/** The acts of one database in `store`. */
export function keptActs(store: KeptStore | undefined, deviceId: string) {
  // Blocked or full: the save itself still runs.
  const safely = <T>(fn: () => T, otherwise: T): T => {
    try {
      return fn();
    } catch {
      return otherwise;
    }
  };
  const drop = (id: string): void => safely(() => store?.drop(id), undefined);
  return {
    drop,
    /** Keeps the act under `id`; false when it is not kept. */
    keep(id: string, act: readonly SyncEvent[]): boolean {
      if (!store) return false;
      return safely(() => {
        const text = written(act);
        if (text === undefined) return false;
        store.keep(id, text);
        return true;
      }, false);
    },
    /** What an earlier page left, oldest first. What is not of this database goes. */
    left(): { id: string; act: SyncEvent[] }[] {
      const found: { id: string; act: SyncEvent[] }[] = [];
      for (const [id, text] of safely(() => store?.all() ?? [], [])) {
        const act = readAct(text, deviceId);
        if (act) found.push({ id, act });
        else drop(id);
      }
      return found.sort((a, b) => (a.act[0]!.id < b.act[0]!.id ? -1 : 1));
    },
  };
}

/** A failure that can be over at the next start, unlike a value that isn't allowed. */
export const canPass = (e: unknown): boolean =>
  e instanceof Error && /\bfull\b|I\/O|locked|busy|readonly|terminated/i.test(e.message);
