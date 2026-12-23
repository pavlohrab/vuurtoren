/**
 * What was read, for the days that count and the reading goal (spec S30, S35). The reader's own
 * ranges (`seen_ranges`) go when a text is deleted or marked as not read. They move to
 * `counted_ranges` then, each with the words and characters its text had. `goal` is 0 for what was
 * read before a Mark as not read: it still counts for its day, and no longer for the goal.
 * `counted_texts` holds what is known of a deleted text, also for ranges that come in later.
 */
import { FINISH_SHARE, seenParts } from "@app/core";
import { packedRows } from "./driver-core.js";
import type { ReadRange, SqlDriver, TextSeen } from "./types.js";

/** Copies the reader's ranges of a text, before they go. */
async function copyRanges(driver: SqlDriver, textId: string, goal: 0 | 1): Promise<void> {
  await driver.exec(
    `INSERT INTO counted_ranges (text_id, lang, start, "end", at, words, chars, goal)
      SELECT s.text_id, t.lang, s.start, s."end", s.at, t.word_count, t.char_count, ?
        FROM seen_ranges s JOIN texts t ON t.id = s.text_id WHERE s.text_id = ? ORDER BY s.rowid`,
    [goal, textId],
  );
}

/** Before a text is deleted. */
export async function keepDeleted(driver: SqlDriver, textId: string): Promise<void> {
  await driver.exec(
    `INSERT OR REPLACE INTO counted_texts (text_id, lang, level, source_ref, words, chars)
      SELECT t.id, t.lang, m.level, t.source_ref, t.word_count, t.char_count
        FROM texts t LEFT JOIN text_meta m ON m.text_id = t.id WHERE t.id = ?`,
    [textId],
  );
  await copyRanges(driver, textId, 1);
}

/**
 * Before a text is marked as not read. A deleted copy of the same built-in story gives no words to
 * the goal any more either.
 */
export async function keepReset(driver: SqlDriver, textId: string): Promise<void> {
  await copyRanges(driver, textId, 0);
  await driver.exec(
    `UPDATE counted_ranges SET goal = 0 WHERE text_id = ?1 OR text_id IN
      (SELECT c.text_id FROM counted_texts c JOIN texts t ON t.source_ref = c.source_ref
        WHERE t.id = ?1 AND t.lang = c.lang AND c.source_ref LIKE 'story:%')`,
    [textId],
  );
}

/** Before a text is added again with `chars` characters: its ranges are of the text it was. */
export async function keepBefore(driver: SqlDriver, textId: string, chars: number): Promise<void> {
  const [had] = await driver.exec("SELECT char_count FROM texts WHERE id = ?", [textId]);
  if (had && Number(had["char_count"]) !== chars) await copyRanges(driver, textId, 1);
}

/** A range of a deleted text. Its language, or null when the text was never here. */
export async function keepLate(
  driver: SqlDriver,
  r: { textId: string; start: number; end: number; at: number },
): Promise<string | null> {
  const lang = await deletedLang(driver, r.textId);
  if (lang !== null)
    await driver.exec(
      `INSERT INTO counted_ranges (text_id, lang, start, "end", at, words, chars, goal)
        SELECT text_id, lang, ?, ?, ?, words, chars, 1 FROM counted_texts WHERE text_id = ?`,
      [r.start, r.end, r.at, r.textId],
    );
  return lang;
}

/** The language of a deleted text. */
export async function deletedLang(driver: SqlDriver, textId: string): Promise<string | null> {
  const [row] = await driver.exec("SELECT lang FROM counted_texts WHERE text_id = ?", [textId]);
  return row ? String(row["lang"]) : null;
}

/** Every range of a language, the reader's and the ones kept; `now` 1 for the reader's. */
const ALL_RANGES = `(
  SELECT text_id, start, "end", at, words, chars, goal, 0 AS now, rowid AS seq
    FROM counted_ranges WHERE lang = ?1
  UNION ALL
  SELECT s.text_id, s.start, s."end", s.at, t.word_count, t.char_count, 1, 1, s.rowid
    FROM seen_ranges s JOIN texts t ON t.id = s.text_id WHERE t.lang = ?1)`;

async function ranges(driver: SqlDriver, where: string, params: number[], lang: string) {
  const rows = (await packedRows(
    driver,
    'text_id, start, "end", at, words, chars',
    "at, text_id, now, seq",
    `FROM ${ALL_RANGES} WHERE ${where}`,
    [lang, ...params],
  )) as [string, number, number, number, number, number][];
  return rows.map(([textId, start, end, at, words, chars]): ReadRange => ({
    textId,
    start,
    end,
    at,
    words,
    chars,
  }));
}

/** See `VuurtorenRepository.readRanges`. */
export const readRanges = (
  driver: SqlDriver,
  lang: string,
  since?: number,
): Promise<ReadRange[]> =>
  since === undefined
    ? ranges(driver, "1", [], lang)
    : ranges(
        driver,
        `text_id IN (SELECT text_id FROM seen_ranges WHERE at >= ?2
                     UNION SELECT text_id FROM counted_ranges WHERE at >= ?2)`,
        [since],
        lang,
      );

/** The texts with ranges that count for the goal and that `seen_ranges` does not hold alone. */
const KEPT = "(SELECT text_id FROM counted_ranges WHERE lang = ?1 AND goal = 1)";

/** See `VuurtorenRepository.textsSeen`. */
export async function textsSeen(driver: SqlDriver, lang: string): Promise<TextSeen[]> {
  const rows = (await packedRows(
    driver,
    "id, level, ref, words, chars, share, finished_at",
    "id",
    `FROM (
      SELECT t.id, m.level, t.source_ref AS ref, t.word_count AS words, t.char_count AS chars,
             s.share, s.finished_at
        FROM texts t LEFT JOIN text_seen s ON s.text_id = t.id
        LEFT JOIN text_meta m ON m.text_id = t.id
       WHERE t.lang = ?1 AND (s.text_id IS NOT NULL OR t.id IN ${KEPT})
      UNION ALL
      SELECT text_id, level, source_ref, words, chars, NULL, NULL FROM counted_texts
       WHERE lang = ?1 AND text_id IN ${KEPT} AND text_id NOT IN (SELECT id FROM texts))`,
    [lang],
  )) as [string, string | null, string | null, number, number, number | null, number | null][];
  const kept = new Map<
    string,
    { parts: ReturnType<typeof seenParts>; finishedAt: number | null }
  >();
  for (const r of await ranges(driver, `goal = 1 AND text_id IN ${KEPT}`, [], lang)) {
    let t = kept.get(r.textId);
    if (!t) kept.set(r.textId, (t = { parts: seenParts(), finishedAt: null }));
    t.parts.add(r, r.chars);
    if (t.finishedAt === null && t.parts.share() >= FINISH_SHARE) t.finishedAt = r.at;
  }
  return rows.map(([textId, level, sourceRef, words, chars, share, finishedAt]) => {
    const k = kept.get(textId);
    return {
      textId,
      level,
      sourceRef,
      words,
      chars,
      share: k ? k.parts.share() : (share ?? 0),
      finishedAt: k ? k.finishedAt : finishedAt,
    };
  });
}
