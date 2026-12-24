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
  position: number;
  /** When it was last made new again. */
  again: number | null;
}

async function cardNow(driver: SqlDriver, lang: string, id: number): Promise<CardNow | null> {
  const [row] = await driver.exec(
    `SELECT id, schedule, suspended, position, again_at,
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
    position: Number(row["position"]),
    again: row["again_at"] === null ? null : Number(row["again_at"]),
  };
}

/** Changed after the answer. A card without a schedule has no time, so any change counts. */
function changedLater(now: CardNow | null, was: CardWas): boolean {
  if (!now) return false;
  if (now.schedule && (!was.schedule || now.schedule.lastReview > was.schedule.lastReview))
    return true;
  // A merge changes the rest by itself.
  if (now.merged) return false;
  if (now.suspended !== was.suspended) return true;
  return !now.schedule && (!!was.schedule || now.position !== was.position);
}

/** Another device answered or marked the card before the answer. A moved date alone is neither. */
function changedSooner({ schedule: a }: CardNow, { schedule: b }: CardWas): boolean {
  return (
    !!a && !!b && (a.lastReview !== b.lastReview || a.reps !== b.reps || a.lapses !== b.lapses)
  );
}

/** The "I know it" that another device gave after `since`, when it still held at the answer. */
async function knownThere(
  driver: SqlDriver,
  e: Changed,
  cardId: number,
  undo: { id: string; hlc: string },
  since: number,
): Promise<{ at: number; schedule: CardSchedule; notSooner: boolean } | null> {
  const rows = await driver.exec(
    `SELECT e.device_id = (SELECT device_id FROM events WHERE id = ?1) AS own, e.created_at AS at,
            json_extract(e.payload, '$.reason') AS reason,
            json_extract(e.payload, '$.notSooner') AS not_sooner,
            json_extract(c.value, '$.schedule') AS schedule
       FROM events e CROSS JOIN json_each(e.payload, '$.changes') c
      WHERE e.type = 'NativeCardsChanged' AND e.hlc < ?2
        AND json_extract(e.payload, '$.reason') IN ('known', 'undo')
        AND json_extract(e.payload, '$.lang') = ?3
        AND json_extract(c.value, '$.cardId') = ?4
        AND e.id NOT IN (SELECT id FROM undos_left)
      ORDER BY e.hlc DESC`,
    [undo.id, undo.hlc, e.lang, cardId],
  );
  // The newest of this device is the answer that is taken back.
  const answer = rows.findIndex((r) => r["reason"] === "known" && Number(r["own"]) === 1);
  const before = answer < 0 ? undefined : rows[answer + 1];
  if (before?.["reason"] !== "known" || Number(before["own"]) === 1 || !before["schedule"])
    return null;
  const schedule = json<CardSchedule>(before["schedule"]);
  if (schedule.lastReview <= since) return null;
  return { at: Number(before["at"]), schedule, notSooner: Number(before["not_sooner"]) === 1 };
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
  // Put in front there: it was kept for learning, so it does not go on hold again.
  const kept = now.position !== c.was.position;
  let change: NativeCardChange = kept && c.suspended ? { ...c, suspended: false } : c;
  if (now.again !== null && now.again > since) {
    // Learn it again: what the card was before that does not count.
    since = now.again;
    if (before) change = { ...change, schedule: null, suspended: false };
    before = undefined;
  }
  if (!changedSooner(now, c.was)) return { change };
  const known = await knownThere(driver, e, now.id, undo, since);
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
      ? (e.was ?? [])
      : e.type === "NativeCardsChanged"
        ? e.changes.flatMap((c) => c.was ?? [])
        : [];
  if (!was.length || (e.type !== "NativeNotesRemoved" && e.type !== "NativeCardsChanged"))
    return { event: e, left: false };
  const cards = new Map<number, CardNow | null>();
  for (const w of was) cards.set(w.cardId, await cardNow(driver, e.lang, w.cardId));
  // The answer was about the word: one card that was changed since leaves all of it alone.
  if (was.some((w) => changedLater(cards.get(w.cardId)!, w)))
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
      if (!changedSooner(now, c.was)) changes.push(c);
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
