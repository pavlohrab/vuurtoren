import { readLocal, writeLocal } from "./storage/local.js";

const KEY = "vuurtoren-last-text";
const AT = "vuurtoren-last-text-at";

/** Remember the text the learner opened last ("Continue reading" on Read returns to it). */
export function writeLastText(id: string): void {
  writeLocal(KEY, id);
  writeLocal(AT, String(Date.now()));
}

/** When the last text was opened on this device (ms), or 0. */
export function readLastTextAt(): number {
  return Number(readLocal(AT) ?? 0) || 0;
}

/** The text opened last, or null when unknown or storage is unavailable. */
export function readLastText(): string | null {
  return readLocal(KEY);
}
