/**
 * The words tapped in a text that has not ended yet, by page, kept on this device: closing the app
 * in the middle does not forget them. They go when the text ends, is marked as not read or is
 * deleted.
 */
import { deviceStorage, readLocalJSON, writeLocalJSON } from "../../storage/local.js";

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

function keepTapped(textId: string, taps: ReadonlyMap<number, string[]>): void {
  writeLocalJSON(KEY, { ...readAll(), [textId]: [...taps] });
}

/**
 * What is kept is changed, never replaced by the list of this tab: another tab on the same text
 * has its own words, and what it took out stays out. `mine` counts only where nothing can be kept.
 */
function latest(textId: string, mine: ReadonlyMap<number, string[]>): Map<number, string[]> {
  try {
    if (deviceStorage() === localStorage) return readTapped(textId);
  } catch {
    // Site data is blocked: even looking at localStorage throws.
  }
  return new Map(mine);
}

export function addTapped(
  textId: string,
  mine: ReadonlyMap<number, string[]>,
  page: number,
  key: string,
): Map<number, string[]> {
  const taps = latest(textId, mine);
  const words = taps.get(page) ?? [];
  if (!words.includes(key)) taps.set(page, [...words, key]);
  keepTapped(textId, taps);
  return taps;
}

export function dropTapped(
  textId: string,
  mine: ReadonlyMap<number, string[]>,
  key: string,
): Map<number, string[]> {
  const taps = latest(textId, mine);
  for (const [page, words] of taps)
    taps.set(
      page,
      words.filter((k) => k !== key),
    );
  keepTapped(textId, taps);
  return taps;
}

export function forgetTapped(textId: string): void {
  const { [textId]: gone, ...rest } = readAll();
  if (gone) writeLocalJSON(KEY, Object.keys(rest).length ? rest : null);
}
