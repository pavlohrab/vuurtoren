/**
 * What 0.4.x kept in another shape, carried over once on each device (spec 5.6): the lesson size
 * this device had in Practice, and new words a day as minutes a day. A value that is in the data
 * already stays, and every other setting keeps its own.
 */
import { LESSON_SIZE, minutesFromNewWords } from "@app/core";
import type { Settings } from "./types.js";

const DONE = "vuurtoren.carryOver050";
/** 0.4.x's Practice options, and the lesson sizes they offered. */
const OPTIONS = "vuurtoren.practice.options";
const SIZES = [5, 10, 15];

function done(storage: Storage): boolean {
  try {
    return storage.getItem(DONE) !== null;
  } catch {
    // Storage blocked: the values in the data stop a second write.
    return false;
  }
}

function ownSize(storage: Storage): number {
  try {
    const { size } = JSON.parse(storage.getItem(OPTIONS) ?? "{}") as { size?: unknown };
    return SIZES.find((n) => n === size) ?? LESSON_SIZE;
  } catch {
    return LESSON_SIZE;
  }
}

export async function carryOver050({
  stored,
  save,
  storage,
  synced,
}: {
  settings: () => Promise<Settings>;
  /** The settings as the data holds them, without defaults. */
  stored: () => Promise<Partial<Settings>>;
  save: (s: Partial<Settings>) => Promise<void>;
  storage: Storage;
  /** Resolves when what the other devices wrote is here. */
  synced: () => Promise<void>;
}): Promise<void> {
  if (done(storage)) return;
  await synced();
  const have = await stored();
  const patch: Partial<Settings> = {};
  if (have.lessonSize === undefined) patch.lessonSize = ownSize(storage) as Settings["lessonSize"];
  if (have.minutesPerDay === undefined && typeof have.newWordsPerDay === "number") {
    patch.minutesPerDay = minutesFromNewWords(have.newWordsPerDay);
    patch.minutesNotice = "open";
  }
  // One save, so an app closed here has written all of it or none.
  if (Object.keys(patch).length) await save(patch);
  try {
    storage.setItem(DONE, "1");
  } catch {
    // Asked again at the next start, which writes nothing.
  }
}
