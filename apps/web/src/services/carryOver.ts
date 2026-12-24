/**
 * What 0.4.x kept in another shape, carried over once on each device (spec 5.6): the lesson size
 * this device had in Practice, and new words a day as minutes a day. A value that is in the data
 * already stays, and every other setting keeps its own.
 */
import { minutesFromNewWords } from "@app/core";
import type { Settings } from "./types.js";

const DONE = "vuurtoren.carryOver050";
/**
 * 0.4.x's Practice options, and the lesson sizes that were a choice there. Practice stored its
 * default 10 by opening, so a 10 says nothing.
 */
const OPTIONS = "vuurtoren.practice.options";
const SIZES = [5, 15] as const;

function done(storage: Storage): boolean {
  try {
    return storage.getItem(DONE) !== null;
  } catch {
    // Storage blocked: the values in the data stop a second write.
    return false;
  }
}

function ownSize(storage: Storage): Settings["lessonSize"] | undefined {
  try {
    const { size } = JSON.parse(storage.getItem(OPTIONS) ?? "{}") as { size?: unknown };
    return SIZES.find((n) => n === size);
  } catch {
    return undefined;
  }
}

/** The data was replaced by a backup, which may be one of 0.4.x: look at it again. */
export function forgetCarryOver(storage: Storage): void {
  try {
    storage.removeItem(DONE);
  } catch {
    // Storage blocked: then nothing was noted either.
  }
}

export async function carryOver050({
  stored,
  inTurn,
  save,
  storage,
  synced,
}: {
  /** The settings as the data holds them, without defaults. */
  stored: () => Promise<Partial<Settings>>;
  /** Runs between the saves of a person: one under way is read, and none is written over. */
  inTurn: (work: () => Promise<void>) => Promise<void>;
  save: (s: Partial<Settings>) => Promise<void>;
  storage: Storage;
  /** Resolves when what the other devices wrote is here. */
  synced: () => Promise<void>;
}): Promise<void> {
  if (done(storage)) return;
  await synced();
  await inTurn(async () => {
    const have = await stored();
    const patch: Partial<Settings> = {};
    const size = ownSize(storage);
    if (have.lessonSize === undefined && size !== undefined) patch.lessonSize = size;
    if (have.minutesPerDay === undefined && typeof have.newWordsPerDay === "number") {
      patch.minutesPerDay = minutesFromNewWords(have.newWordsPerDay);
      patch.minutesNotice = "open";
    }
    // One save, so an app closed here has written all of it or none.
    if (Object.keys(patch).length) await save(patch);
  });
  try {
    storage.setItem(DONE, "1");
  } catch {
    // Asked again at the next start, which writes nothing.
  }
}
