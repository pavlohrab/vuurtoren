/**
 * An Undo of one answer beside what another device did to the word, which the device that wrote the
 * Undo had not heard of. That event carries the cards as its answer left them (`was`). The log is
 * applied in clock order, so every device compares them with the same rows and decides the same.
 */
import { type CardSchedule, neverSooner } from "@app/core";
import { replayAnswers } from "./cards.js";
import { json } from "./cards-store.js";
import type { AppEvent, CardWas, NativeCardChange, SqlDriver, SqlValue } from "./types.js";

type Changed = Extract<AppEvent, { type: "NativeCardsChanged" }>;

/**
 * Note where the log has these changes, so an Undo finds those of its card without reading all of
 * them. The two reasons left out can list every card, and change neither hold nor place.
 */
export async function noteChanges(driver: SqlDriver, e: Changed, id: string): Promise<void> {
  if (e.reason === "memory" || e.reason === "reading") return;
  await driver.exec(
    `INSERT OR IGNORE INTO card_changes (card, event, ord)
      SELECT value, ?, key FROM json_each(?)`,
    [id, JSON.stringify(e.changes.map((c) => c.cardId))],
  );
}

export interface UndoNow<E> {
  /** The event as it applies here. */
  event: E;
  /** The word keeps what another device decided, so this Undo took no mark away. */
  left: boolean;
  /** When another device gave the "I know it" that holds again. */
  knownAt?: number;
}

interface CardNow {
  id: number;
  /** It took in another card, or was taken in by one. */
  merged: boolean;
  schedule: CardSchedule | null;
  suspended: boolean;
  /** The English to Dutch setting put it on hold. */
  held: boolean;
  position: number;
  /** When it was last made new again. */
  again: number | null;
}

async function cardNow(driver: SqlDriver, lang: string, id: number): Promise<CardNow | null> {
  const [row] = await driver.exec(
    `SELECT id, schedule, suspended, held, position, again_at,
            id <> ?2 OR EXISTS (SELECT 1 FROM native_card_moves m
                                 WHERE m.lang = ?1 AND m.to_card = native_cards.id) AS merged
       FROM native_cards
      WHERE id = coalesce((SELECT to_card FROM native_card_moves WHERE lang = ?1 AND card = ?2), ?2)`,
    [lang, id],
  );
  if (!row) return null;
  return {
    id: Number(row["id"]),
    merged: Number(row["merged"]) === 1,
    schedule: row["schedule"] === null ? null : json<CardSchedule>(row["schedule"]!),
    suspended: Number(row["suspended"]) === 1,
    held: Number(row["held"]) === 1,
    position: Number(row["position"]),
    again: row["again_at"] === null ? null : Number(row["again_at"]),
  };
}

/**
 * Changed after the answer. A card without a schedule has no time, so any change counts. An
 * answer that `placed` the card in the queue (Keep learning, a word added) has given its position.
 */
function changedLater(now: CardNow | null, was: CardWas, placed: boolean): boolean {
  if (!now) return false;
  if (now.schedule && (!was.schedule || now.schedule.lastReview > was.schedule.lastReview))
    return true;
  // A merge changes the rest by itself. It never puts a card further in front, so that is a later
  // Keep learning.
  if (now.merged) return (placed || !now.schedule) && now.position < Math.min(was.position, 0);
  // The setting holds a card by itself, which is no decision about the word.
  if (now.suspended !== was.suspended && !now.held) return true;
  if (!now.schedule && was.schedule) return true;
  return (placed || !now.schedule) && now.position !== was.position;
}

/**
 * Learn it again since the answer (`first`), which leaves no other trace on a card that was new. By
 * the log's order: the clocks of two devices can differ by more than the time between.
 */
async function againLater(
  driver: SqlDriver,
  lang: string,
  /** The card of the answer, and the one it went into since. */
  cardIds: readonly number[],
  undo: { id: string; hlc: string },
): Promise<boolean> {
  const [last] = await driver.exec(
    `SELECT json_extract(e.payload, '$.again') IS NOT NULL AS again
       FROM card_changes c JOIN events e ON e.id = c.event
      WHERE c.card IN (SELECT value FROM json_each(?4)) AND e.hlc < ?2
        AND json_extract(e.payload, '$.lang') = ?3
        AND (json_extract(e.payload, '$.again') IS NOT NULL
          OR (json_extract(e.payload, '$.reason') = 'first'
            AND e.device_id = (SELECT device_id FROM events WHERE id = ?1)))
      ORDER BY e.hlc DESC LIMIT 1`,
    [undo.id, undo.hlc, lang, JSON.stringify(cardIds)],
  );
  return Number(last?.["again"]) === 1;
}

/** Another device answered or marked the card before the answer. A moved date alone is neither. */
function changedSooner({ schedule: a }: CardNow, { schedule: b }: CardWas): boolean {
  return (
    !!a && !!b && (a.lastReview !== b.lastReview || a.reps !== b.reps || a.lapses !== b.lapses)
  );
}

/** What the log says of a card up to the answer that is taken back, the newest first. */
interface Earlier {
  own: boolean;
  at: number;
  reason: string;
  notSooner: boolean;
  change: NativeCardChange;
}

async function beforeAnswer(
  driver: SqlDriver,
  e: Changed,
  cardId: number,
  undo: { id: string; hlc: string },
): Promise<Earlier[]> {
  const rows = await driver.exec(
    `SELECT e.device_id = (SELECT device_id FROM events WHERE id = ?1) AS own, e.created_at AS at,
            json_extract(e.payload, '$.reason') AS reason,
            json_extract(e.payload, '$.notSooner') AS not_sooner,
            json_extract(e.payload, '$.changes[' || c.ord || ']') AS change
       FROM card_changes c JOIN events e ON e.id = c.event
      WHERE c.card = ?4 AND e.hlc < ?2 AND json_extract(e.payload, '$.lang') = ?3
        AND e.id NOT IN (SELECT id FROM undos_left)
      ORDER BY e.hlc DESC`,
    [undo.id, undo.hlc, e.lang, cardId],
  );
  const list = rows.map((r) => ({
    own: Number(r["own"]) === 1,
    at: Number(r["at"]),
    reason: String(r["reason"]),
    notSooner: Number(r["not_sooner"]) === 1,
    change: json<NativeCardChange>(r["change"]!),
  }));
  const answer = e.reason === "undo" ? "known" : "first";
  const i = list.findIndex((r) => r.own && r.reason === answer);
  return i < 0 ? [] : list.slice(i + 1);
}

/** The "I know it" that another device gave after `since`, when it still held at the answer. */
function knownThere(earlier: readonly Earlier[], since: number) {
  const last = earlier.find((r) => r.reason === "known" || r.reason === "undo");
  const schedule = last?.change.schedule;
  if (!last || last.own || last.reason !== "known" || !schedule || schedule.lastReview <= since)
    return null;
  return { at: last.at, schedule, notSooner: last.notSooner };
}

/** On hold for the device of the answer, and taken off hold by another one before it. */
function offHoldThere(earlier: readonly Earlier[]): boolean {
  const last = earlier.find((r) => r.change.suspended !== undefined);
  return !!last && !last.own && last.change.suspended === false;
}

/** The Undo of Keep learning on one card: its place and hold, unless another device gave others. */
async function putBack(
  driver: SqlDriver,
  e: Changed,
  c: NativeCardChange,
  now: CardNow,
  undo: { id: string; hlc: string },
): Promise<NativeCardChange> {
  if (now.merged) return c;
  const earlier = await beforeAnswer(driver, e, now.id, undo);
  const placed = earlier.find((r) => r.change.position !== undefined);
  const { suspended, ...rest } = c;
  return {
    ...rest,
    // One that this device had heard of is the place it puts back anyway.
    ...(placed && !placed.own ? { position: placed.change.position! } : {}),
    ...(suspended && !offHoldThere(earlier) ? { suspended } : {}),
  };
}

/** The Undo of "I know it" on one card, or null when the card stays as it is. */
async function undoneCard(
  driver: SqlDriver,
  e: Changed,
  c: NativeCardChange & { was: CardWas },
  now: CardNow,
  undo: { id: string; hlc: string },
): Promise<{ change: NativeCardChange; knownAt?: number } | null> {
  const answers = (since: number): Promise<Record<string, SqlValue>[]> =>
    driver.exec(
      `SELECT id, at, rating, not_before FROM native_reviews
        WHERE card_id = ? AND rating > 0 AND at > ? ORDER BY rowid`,
      [now.id, since],
    );
  let before = c.schedule ?? undefined;
  let since = before?.lastReview ?? 0;
  if (now.merged) {
    // `mergedChanges` works the schedule out from the answers. A mark that came in stays.
    if (!changedSooner(now, c.was) || (await answers(since)).length > 0) return { change: c };
    return null;
  }
  const earlier = await beforeAnswer(driver, e, now.id, undo);
  // Put in front there, also after the answer: kept for learning, so it does not go on hold again.
  const kept = now.position !== c.was.position || offHoldThere(earlier);
  let change: NativeCardChange = c.suspended && kept ? { ...c, suspended: false } : c;
  if (now.again !== null && now.again > since) {
    // Learn it again: what the card was before that does not count.
    since = now.again;
    if (before) change = { ...change, schedule: null, suspended: false };
    before = undefined;
  }
  if (!changedSooner(now, c.was)) return { change };
  const known = knownThere(earlier, since);
  const given = await answers(since);
  if (!known && !given.length) return { change };
  const first = known ? given.filter((r) => Number(r["at"]) <= known.at) : given;
  let schedule = await replayAnswers(driver, e.lang, now.id, before, first);
  if (known) {
    schedule = known.notSooner ? neverSooner(schedule, known.schedule) : known.schedule;
    schedule = await replayAnswers(driver, e.lang, now.id, schedule, given.slice(first.length));
  }
  return {
    change: { ...change, schedule: schedule ?? null, suspended: false },
    ...(known ? { knownAt: known.at } : {}),
  };
}

/** An Undo as it applies beside what another device did: that stays. */
export async function undoBesideOthers<E extends AppEvent>(
  driver: SqlDriver,
  e: E,
  undo: { id: string; hlc: string },
): Promise<UndoNow<E>> {
  const was =
    e.type === "NativeNotesRemoved"
      ? (e.was ?? []).map((w) => ({ ...w, placed: true }))
      : e.type === "NativeCardsChanged"
        ? e.changes.flatMap((c) => (c.was ? { ...c.was, placed: c.schedule === undefined } : []))
        : [];
  if (!was.length || (e.type !== "NativeNotesRemoved" && e.type !== "NativeCardsChanged"))
    return { event: e, left: false };
  const cards = new Map<number, CardNow | null>();
  for (const w of was) cards.set(w.cardId, await cardNow(driver, e.lang, w.cardId));
  // The answer was about the word: one card that was changed since leaves all of it alone.
  let later = was.some((w) => changedLater(cards.get(w.cardId)!, w, w.placed));
  for (const w of was) {
    const now = cards.get(w.cardId);
    if (!later && !w.schedule && now && now.again !== null)
      later = await againLater(driver, e.lang, [w.cardId, now.id], undo);
  }
  if (later)
    return {
      event: e.type === "NativeNotesRemoved" ? { ...e, noteIds: [] } : { ...e, changes: [] },
      left: true,
    };
  if (e.type === "NativeNotesRemoved") return { event: e, left: false };
  const changes: NativeCardChange[] = [];
  let knownAt: number | undefined;
  for (const c of e.changes) {
    const now = c.was && cards.get(c.was.cardId);
    if (!c.was || !now) changes.push(c);
    else if (c.schedule === undefined) {
      // Keep learning on a card with a schedule: answered or marked there, it is off hold there too.
      if (!changedSooner(now, c.was)) changes.push(await putBack(driver, e, c, now, undo));
    } else {
      const undone = await undoneCard(driver, e, { ...c, was: c.was }, now, undo);
      if (undone) changes.push(undone.change);
      if (undone?.knownAt !== undefined) knownAt = undone.knownAt;
    }
  }
  return {
    event: { ...e, changes },
    left: changes.length === 0 || knownAt !== undefined,
    ...(knownAt !== undefined ? { knownAt } : {}),
  };
}
