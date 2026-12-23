/** Reads and writes of the native card tables that `cards.ts` and `cards-merge.ts` share. */
import {
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  type DeckOptions,
  type NativeNote,
} from "@app/core";
import type { FsrsParamsRecord, SqlDriver, SqlValue } from "./types.js";

export const json = <T>(v: SqlValue | undefined): T => JSON.parse(String(v)) as T;

export async function setSchedule(
  driver: SqlDriver,
  cardId: number,
  schedule: CardSchedule | null,
): Promise<void> {
  await driver.exec("UPDATE native_cards SET schedule = ?, due = ? WHERE id = ?", [
    schedule ? JSON.stringify(schedule) : null,
    schedule ? schedule.due : null,
    cardId,
  ]);
}

/*
 * Events that touch many notes or cards read them in one statement and write them in one, each
 * row's values passed as a JSON array read with json_each (UPDATE ... FROM needs SQLite 3.33; the
 * desktop and phone bundle 3.50, the browser 3.54). On the desktop each statement is one IPC call.
 */

/** The stored notes of `ids` (those that exist), read in one statement. */
export async function readNotes(
  driver: SqlDriver,
  ids: readonly number[],
): Promise<Map<number, NativeNote>> {
  const rows = await driver.exec(
    "SELECT id, data FROM native_notes WHERE id IN (SELECT value FROM json_each(?))",
    [JSON.stringify([...new Set(ids)])],
  );
  return new Map(rows.map((r) => [Number(r["id"]), json<NativeNote>(r["data"])]));
}

/** Store each note's data (id to JSON text) in one statement. */
export async function writeNoteData(
  driver: SqlDriver,
  data: ReadonlyMap<number, string>,
): Promise<void> {
  if (!data.size) return;
  await driver.exec(
    `UPDATE native_notes SET data = n.data
      FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS data
              FROM json_each(?)) AS n
      WHERE native_notes.id = n.id`,
    [JSON.stringify([...data])],
  );
}

export async function deckOptions(
  driver: SqlDriver,
  lang: string,
): Promise<Map<string, DeckOptions>> {
  const rows = await driver.exec("SELECT name, options FROM native_decks WHERE lang = ?", [lang]);
  return new Map(
    rows.map((r) => [
      String(r["name"]),
      { ...DEFAULT_DECK_OPTIONS, ...json<Partial<DeckOptions>>(r["options"]) },
    ]),
  );
}

export async function paramsOf(driver: SqlDriver, lang: string): Promise<FsrsParamsRecord | null> {
  const r = (await driver.exec("SELECT data FROM fsrs_params WHERE lang = ?", [lang]))[0];
  return r ? json<FsrsParamsRecord>(r["data"]) : null;
}

/** Whether the card's date was moved to an earlier one than its last answer gave. */
export const movedSooner = (s: CardSchedule): boolean =>
  s.state === 2 && s.due < s.lastReview + s.scheduledDays * 86_400_000;

/** The schedule, due no later than `held`. */
export const notLater = (s: CardSchedule | null, held: CardSchedule): CardSchedule | null =>
  s && s.due > held.due ? { ...s, due: held.due } : s;
