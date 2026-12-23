/**
 * Cards on hold in Anki. An import changes the hold of a card that is here only when it changed in
 * Anki since the last import. The side answered last decides, and what the learner did with the
 * card in Vuurtoren since that import (its hold, "I know it", "Learn it again") holds.
 */
import type { CardReview, CardSchedule } from "@app/core";
import { json } from "./cards-store.js";
import type { ImportedHold, SqlDriver } from "./types.js";

/** `native_cards.in_anki`: what the last import said about the hold, and what came after it. */
interface InAnki {
  /** When that import was; 0 for a card that never came in from Anki. */
  at: number;
  /** Per card in Anki (a joined card has more of them): its hold, and its newest answer there. */
  cards: Record<string, { hold: boolean; last?: number }>;
  /** The learner changed the card here since: "Learn it again", or its hold. */
  here?: true;
  /** Marked "I know it" here since. */
  known?: true;
  /** When the Undo of that mark was, weighed like an answer: the card is as it was before. */
  undone?: number;
  /** That import put it on hold. */
  put?: true;
}

/** A card's hold, for the import that may change it. */
export interface HoldState {
  suspended: boolean;
  /** The English to Dutch setting holds it, so an import leaves it. */
  held: boolean;
  inAnki: InAnki | undefined;
  /** When it was last answered in Vuurtoren since the last import. */
  answered?: number;
}

/** Answers by card, in their order. */
export function byCard<R extends Pick<CardReview, "cardId">>(reviews: readonly R[]) {
  const out = new Map<number, R[]>();
  for (const r of reviews) {
    const list = out.get(r.cardId);
    if (list) list.push(r);
    else out.set(r.cardId, [r]);
  }
  return out;
}

/** The hold of a card of a file, with the card's answers there. */
export function importedHold(
  card: { id: number; suspended?: boolean; schedule?: CardSchedule },
  reviews: readonly CardReview[],
): ImportedHold {
  const answered = reviews.filter((r) => r.rating !== 0).map((r) => r.at);
  const last = answered.length
    ? answered.reduce((a, b) => Math.max(a, b))
    : card.schedule?.lastReview;
  return {
    card: card.id,
    suspended: card.suspended === true,
    ...(last === undefined ? {} : { last }),
  };
}

/** What a card that comes in for the first time keeps of its hold in Anki. */
export const firstInAnki = (at: number, h: ImportedHold): string =>
  JSON.stringify({ at, cards: { [h.card]: ofFile(h) } } satisfies InAnki);

const ofFile = (h: ImportedHold) => ({
  hold: h.suspended,
  ...(h.last === undefined ? {} : { last: h.last }),
});

/** On hold when all of its cards in Anki are; a new one has no say beside an answered one. */
function holdOf(cards: InAnki["cards"]): boolean | undefined {
  const all = Object.values(cards);
  const studied = all.filter((c) => c.last !== undefined);
  const deciding = studied.length ? studied : all;
  return deciding.length ? deciding.every((c) => c.hold) : undefined;
}

/**
 * Whether an import of these has something to write about the hold. For a card that the setting
 * holds that is Anki's own hold, which the setting asks for when it is turned on.
 */
export function changesHold(card: HoldState, files: readonly ImportedHold[]): boolean {
  const next = holdAfter(card, files, 0);
  if (!next) return false;
  const was = holdOf(card.inAnki?.cards ?? {}) ?? false;
  return next.suspended !== card.suspended || (card.held && holdOf(next.inAnki.cards) !== was);
}

/** The hold of a card after an import, or undefined when the file is an older one. */
function holdAfter(
  card: HoldState,
  files: readonly ImportedHold[],
  at: number,
): { suspended: boolean; inAnki: InAnki } | undefined {
  const was = card.inAnki?.cards ?? {};
  const newer = files.filter((f) => (f.last ?? -Infinity) >= (was[f.card]?.last ?? -Infinity));
  if (!newer.length) return undefined;
  const cards = { ...was, ...Object.fromEntries(newer.map((f) => [f.card, ofFile(f)])) };
  const now = holdOf(cards)!;
  // By the second, as answers are compared: Anki's copy of an answer given here is not older.
  const second = (t: number) => Math.floor(t / 1000);
  const last = Math.max(...files.map((f) => f.last ?? -Infinity));
  const here = Math.max(card.answered ?? -Infinity, card.inAnki?.undone ?? -Infinity);
  const stays =
    now === (holdOf(was) ?? card.suspended) ||
    card.held ||
    card.inAnki?.here === true ||
    card.inAnki?.known === true ||
    second(here) > second(last);
  const suspended = stays ? card.suspended : now;
  const put = suspended && (!card.suspended || card.inAnki?.put === true);
  return { suspended, inAnki: { at, cards, ...(put ? { put } : {}) } };
}

/** The hold of the cards of a language, or of these. */
export async function holdsOf(
  driver: SqlDriver,
  lang: string,
  ids?: readonly number[],
): Promise<Map<number, HoldState>> {
  const only = ids ? "AND c.id IN (SELECT value FROM json_each(?))" : "";
  const params = [lang, ...(ids ? [JSON.stringify(ids)] : [])];
  const out = new Map<number, HoldState>();
  for (const r of await driver.exec(
    `SELECT c.id, c.suspended, c.held, c.in_anki FROM native_cards c WHERE c.lang = ? ${only}`,
    params,
  ))
    out.set(Number(r["id"]), {
      suspended: r["suspended"] === 1,
      held: r["held"] === 1,
      inAnki: r["in_anki"] === null ? undefined : json<InAnki>(r["in_anki"]),
    });
  for (const r of await driver.exec(
    `SELECT r.card_id, max(r.at) AS at FROM native_reviews r JOIN native_cards c ON c.id = r.card_id
      WHERE c.lang = ? ${only} AND r.source NOT IN ('apkg', 'anki') AND r.rating > 0
        AND r.at > coalesce(json_extract(c.in_anki, '$.at'), 0)
      GROUP BY r.card_id`,
    params,
  ))
    out.get(Number(r["card_id"]))!.answered = Number(r["at"]);
  return out;
}

/** An import said this about the hold of cards that are here. */
export async function applyHolds(
  driver: SqlDriver,
  lang: string,
  at: number,
  files: ReadonlyMap<number, readonly ImportedHold[]>,
): Promise<void> {
  if (!files.size) return;
  const cards = await holdsOf(driver, lang, [...files.keys()]);
  const written = [...cards].flatMap(([id, card]) => {
    const next = holdAfter(card, files.get(id)!, at);
    return next ? [[id, next.suspended ? 1 : 0, JSON.stringify(next.inAnki)]] : [];
  });
  if (written.length)
    await driver.exec(
      `UPDATE native_cards SET suspended = c.suspended, in_anki = c.in_anki
        FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS suspended,
                     json_extract(value, '$[2]') AS in_anki
                FROM json_each(?)) AS c
        WHERE native_cards.id = c.id`,
      [JSON.stringify(written)],
    );
}

/** `in_anki` of a card that the learner changed here. An Undo of "I know it" has its time. */
export function changedHere(
  inAnki: string | null,
  change: { known?: boolean; undoneAt?: number },
): string {
  const next: InAnki = inAnki === null ? { at: 0, cards: {} } : json<InAnki>(inAnki);
  delete next.put;
  if (change.undoneAt !== undefined) {
    delete next.known;
    next.undone = change.undoneAt;
  } else if (change.known) next.known = true;
  else next.here = true;
  return JSON.stringify(next);
}

/** Whether Anki had the card on hold at the last import, and it was not changed here since. */
export function onHoldInAnki(inAnki: string | null): boolean {
  if (inAnki === null) return false;
  const { cards, here, known } = json<InAnki>(inAnki);
  return !here && !known && holdOf(cards) === true;
}

/**
 * An answer given here to a card that an import put on hold: the device that gave it did not know
 * of the hold, and the answer holds. Returns `in_anki` without the hold, or undefined to leave it.
 */
export function answeredOnHold(inAnki: string | null): string | undefined {
  if (inAnki === null) return undefined;
  const { put, ...rest } = json<InAnki>(inAnki);
  return put ? JSON.stringify(rest) : undefined;
}

/**
 * `in_anki` of cards that become one. What was done with a card that is not in Anki says nothing
 * about the ones that are.
 */
export function joinedInAnki(list: readonly (string | null)[], suspended: boolean): string | null {
  const all = list.flatMap((x) => (x === null ? [] : [json<InAnki>(x)]));
  const inAnki = all.filter((x) => Object.keys(x.cards).length > 0);
  const from = inAnki.length ? inAnki : all;
  if (!from.length) return null;
  return JSON.stringify({
    at: Math.min(...from.map((x) => x.at)),
    cards: Object.assign({}, ...from.map((x) => x.cards)) as InAnki["cards"],
    ...(from.some((x) => x.here) ? { here: true } : {}),
    ...(from.some((x) => x.known) ? { known: true } : {}),
    ...(from.some((x) => x.undone) ? { undone: Math.max(...from.map((x) => x.undone ?? 0)) } : {}),
    ...(suspended && from.some((x) => x.put) ? { put: true } : {}),
  } satisfies InAnki);
}
