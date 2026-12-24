/**
 * Which finished texts have shown their band unrolling on this device. It plays once for a text
 * finished in the last week, also when Vuurtoren was closed in between; an older one just has it.
 */
import { readLocalJSON, writeLocalJSON } from "../../storage/local.js";

const KEY = "vuurtoren.library.bands";
const WEEK_MS = 7 * 86_400_000;
/** Covers of one text on two shelves, in sight at the same moment, unroll together. */
const TOGETHER_MS = 300;
const taken = new Map<string, number>();

/** The ids that played, each with when its text was finished. */
function played(): Record<string, number> {
  const kept = readLocalJSON(KEY);
  return kept && typeof kept === "object" ? { ...(kept as Record<string, number>) } : {};
}

/** The band of this text has not unrolled yet. */
export function bandWaits(textId: string, finishedAt: number | undefined, now = Date.now()) {
  return finishedAt !== undefined && now - finishedAt < WEEK_MS && !(textId in played());
}

/** Its cover is in sight: true when the band unrolls now. */
export function takeBand(textId: string, finishedAt: number, now = Date.now()): boolean {
  const at = taken.get(textId);
  if (at !== undefined && now - at < TOGETHER_MS) return true;
  if (!bandWaits(textId, finishedAt, now)) return false;
  taken.set(textId, now);
  const kept = Object.entries(played()).filter(([, t]) => now - t < WEEK_MS);
  writeLocalJSON(KEY, { ...Object.fromEntries(kept), [textId]: finishedAt });
  return true;
}
