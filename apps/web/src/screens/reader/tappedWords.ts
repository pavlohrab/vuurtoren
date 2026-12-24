/**
 * The words tapped in a text that has not ended yet, by page, kept on this device: closing the app
 * in the middle does not forget them. They go when the text ends, is marked as not read or is
 * deleted.
 */
import { readLocalJSON, writeLocalJSON } from "../../storage/local.js";

const KEY = "vuurtoren-tapped-words";

type Kept = Record<string, [page: number, words: string[]][]>;

function readAll(): Kept {
  const kept = readLocalJSON(KEY);
  return kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Kept) : {};
}

export function readTapped(textId: string): Map<number, string[]> {
  const pages = readAll()[textId];
  return new Map(Array.isArray(pages) ? pages : []);
}

export function keepTapped(textId: string, taps: ReadonlyMap<number, string[]>): void {
  writeLocalJSON(KEY, { ...readAll(), [textId]: [...taps] });
}

export function forgetTapped(textId: string): void {
  const { [textId]: gone, ...rest } = readAll();
  if (gone) writeLocalJSON(KEY, Object.keys(rest).length ? rest : null);
}
