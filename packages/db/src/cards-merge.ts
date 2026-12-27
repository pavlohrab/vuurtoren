/**
 * Notes of one word made one (NativeCardsMerged), and what later events about the notes and cards
 * that went do. The log is the same on every device and is applied in clock order, so everything
 * here is worked out from the tables and the event alone.
 *
 * `native_note_moves` and `native_card_moves` lead from what went to what stayed, always in one
 * step. A device that does not know of a merge (it has not synced yet, or runs 0.4.9, which skips
 * the event) goes on writing about the notes it shows. Its events are read as follows: answers go to
 * the card that stayed, and nothing worked out from only one of the cards replaces what the merge
 * made.
 */
import {
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  answerCard,
  answersThatCount,
  cardNotBefore,
  joinReviews,
  joinedSchedule,
  replayReviews,
  sameAnswerId,
  takeIn,
} from "@app/core";
import { applyHolds, byCard, importedHold, joinedInAnki } from "./cards-hold.js";
import {
  deckOptions,
  json,
  movedSooner,
  notLater,
  paramsOf,
  readNotes,
  setSchedule,
  writeNoteData,
} from "./cards-store.js";
import { insertMany } from "./driver-core.js";
import type {
  AppEvent,
  CardMerge,
  ImportedHold,
  ImportedSchedule,
  NativeCardChange,
  SqlDriver,
  WordMerge,
} from "./types.js";

type EventOf<T extends AppEvent["type"]> = Extract<AppEvent, { type: T }>;

/** Where merged notes or cards went. */
interface Moves {
  /** The one that stayed for `id`: itself when it was not merged away. */
  to(id: number): number;
  /** The ones that went into `id`. */
  into(id: number): readonly number[];
  moved(id: number): boolean;
}

const TABLE = {
  note: { name: "native_note_moves", id: "note", to: "to_note" },
  card: { name: "native_card_moves", id: "card", to: "to_card" },
} as const;

async function movesOf(
  driver: SqlDriver,
  lang: string,
  kind: keyof typeof TABLE,
  ids: readonly number[],
): Promise<Moves> {
  const t = TABLE[kind];
  const list = JSON.stringify([...new Set(ids)]);
  const rows = await driver.exec(
    `SELECT ${t.id} AS id, ${t.to} AS "to" FROM ${t.name}
      WHERE lang = ? AND (${t.to} IN (SELECT value FROM json_each(?))
        OR ${t.to} IN (SELECT ${t.to} FROM ${t.name}
                        WHERE lang = ? AND ${t.id} IN (SELECT value FROM json_each(?))))
      ORDER BY ${t.id}`,
    [lang, list, lang, list],
  );
  const to = new Map(rows.map((r) => [Number(r["id"]), Number(r["to"])]));
  return {
    to: (id) => to.get(id) ?? id,
    into: (id) => [...to].filter(([, t2]) => t2 === id).map(([from]) => from),
    moved: (id) => to.has(id),
  };
}

/** Every card that was merged away, with the one that stayed. */
export async function cardsNow(
  driver: SqlDriver,
  lang: string,
): Promise<ReadonlyMap<number, number>> {
  const rows = await driver.exec(
    `SELECT card, to_card FROM native_card_moves WHERE lang = ? ORDER BY card`,
    [lang],
  );
  return new Map(rows.map((r) => [Number(r["card"]), Number(r["to_card"])]));
}

/** `wordsNow` as a statement for one language, its parameter: `key`, `to`, and the note that went. */
export const WORDS_NOW = `
  SELECT m.key AS key, n.key AS "to", max(m.note) AS note
    FROM native_note_moves m JOIN native_notes n ON n.id = m.to_note
   WHERE m.lang = ? AND m.key IS NOT NULL AND n.key <> m.key
     AND NOT EXISTS (SELECT 1 FROM native_notes o WHERE o.lang = m.lang AND o.key = m.key)
   GROUP BY m.key`;

/**
 * The words that went with a merged note, each with the word of the note that stayed. What is kept
 * by word (exercises, marks, the day's plan) counts for that one. A word that has a note of its own
 * again is not in it.
 */
export async function wordsNow(
  driver: SqlDriver,
  lang: string,
  key?: string,
): Promise<ReadonlyMap<string, string>> {
  const rows = await driver.exec(
    key === undefined ? WORDS_NOW : `SELECT * FROM (${WORDS_NOW}) WHERE key = ?`,
    key === undefined ? [lang] : [lang, key],
  );
  return new Map(rows.map((r) => [String(r["key"]), String(r["to"])]));
}

/** Each of `keys` as the word it is now, and the words that went into those. */
export function withMerged(
  words: ReadonlyMap<string, string>,
  keys: Iterable<string>,
): Set<string> {
  const now = new Set([...keys].map((k) => words.get(k) ?? k));
  const went = [...words].flatMap(([from, to]) => (now.has(to) ? [from] : []));
  return new Set([...now, ...went]);
}

/** The practice state of each word and skill as it is now: of merged words, the one answered last. */
export function itemsNow<T extends { key: string; skill: string; lastReview?: number | undefined }>(
  words: ReadonlyMap<string, string>,
  states: readonly T[],
): T[] {
  if (!words.size) return [...states];
  const items = new Map<string, T>();
  for (const state of states) {
    const key = words.get(state.key) ?? state.key;
    const id = `${key}\u0000${state.skill}`;
    const held = items.get(id);
    if (!held || (state.lastReview ?? 0) > (held.lastReview ?? 0))
      items.set(id, key === state.key ? state : { ...state, key });
  }
  return [...items.values()];
}

/** Record what went where; what had gone to one of them before follows it. */
async function writeMoves(
  driver: SqlDriver,
  lang: string,
  kind: keyof typeof TABLE,
  moves: ReadonlyMap<number, number>,
  /** The words of the notes that went. */
  words?: ReadonlyMap<number, string | undefined>,
): Promise<void> {
  if (!moves.size) return;
  const t = TABLE[kind];
  await driver.exec(
    `UPDATE ${t.name} SET ${t.to} = m."to"
      FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS "to"
              FROM json_each(?)) AS m
      WHERE ${t.name}.lang = ? AND ${t.name}.${t.to} = m.id
        AND ${t.name}.${t.to} IN (SELECT value FROM json_each(?))`,
    // The ids once more: without them every move is compared with every row of the table.
    [JSON.stringify([...moves]), lang, JSON.stringify([...moves.keys()])],
  );
  await insertMany(
    driver,
    `INSERT OR REPLACE INTO ${t.name} (lang, ${t.id}, ${t.to}${words ? ", key" : ""})`,
    words ? 4 : 3,
    [...moves].map(([id, to]) => [lang, id, to, ...(words ? [words.get(id) ?? null] : [])]),
  );
}

/** Every note and card that took in others, for the events that have to say so. */
export async function mergedInto(
  driver: SqlDriver,
  lang: string,
): Promise<{ notes: Map<number, number[]>; cards: Map<number, number[]> }> {
  const read = async (kind: keyof typeof TABLE) => {
    const t = TABLE[kind];
    const out = new Map<number, number[]>();
    for (const r of await driver.exec(
      `SELECT ${t.id} AS id, ${t.to} AS "to" FROM ${t.name} WHERE lang = ? ORDER BY ${t.id}`,
      [lang],
    )) {
      const to = Number(r["to"]);
      out.set(to, [...(out.get(to) ?? []), Number(r["id"])]);
    }
    return out;
  };
  return { notes: await read("note"), cards: await read("card") };
}

/** An answer as stored. */
interface StoredReview extends CardReview {
  id: string;
  source: string;
  /** The next study day of the device that gave it: the card is not due before it. */
  notBefore?: number;
  /** The card before an answer given in Vuurtoren; not for one from before a merge. */
  before?: CardSchedule;
}

/**
 * In place of `previous` on the answers a merged card had when it was made: the schedule before
 * them was one card's own, so an Undo works the schedule out again. `fresh`: the card was new then,
 * so the answer still counts as a new card of its day.
 */
export const BEFORE_MERGE = {
  studied: JSON.stringify("merged"),
  fresh: JSON.stringify("merged, was new"),
};

async function answersOf(
  driver: SqlDriver,
  cards: readonly number[],
): Promise<Map<number, StoredReview[]>> {
  const out = new Map<number, StoredReview[]>(cards.map((c) => [c, []]));
  if (!cards.length) return out;
  for (const r of await driver.exec(
    `SELECT id, card_id, at, rating, kind, duration_ms, source, not_before, previous
       FROM native_reviews WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY at, id`,
    [JSON.stringify(cards)],
  )) {
    const before = r["previous"] === null ? null : json<CardSchedule | string>(r["previous"]);
    out.get(Number(r["card_id"]))!.push({
      id: String(r["id"]),
      cardId: Number(r["card_id"]),
      at: Number(r["at"]),
      rating: Number(r["rating"]) as CardReview["rating"],
      kind: String(r["kind"]) as CardReview["kind"],
      durationMs: Number(r["duration_ms"]),
      source: String(r["source"]),
      ...(r["not_before"] === null ? {} : { notBefore: Number(r["not_before"]) }),
      ...(before && typeof before !== "string" ? { before } : {}),
    });
  }
  return out;
}

const IMPORTED = new Set(["apkg", "anki"]);

/**
 * The reviews of several cards as the list of one. The same answer stays once, the one given in
 * Vuurtoren before an imported copy of it. A "learn" answer after a manual change reads as a reset
 * of the card, so where another card's answers count before it, it becomes a "review".
 */
function oneHistory(lists: readonly (readonly StoredReview[])[]): {
  stay: StoredReview[];
  drop: string[];
} {
  const counted = new Set(lists.flatMap((l) => answersThatCount(l).map((r) => r.id)));
  const best = new Map<string, StoredReview>();
  const own = (r: StoredReview) => Number(!IMPORTED.has(r.source));
  const all = lists.flat();
  for (const r of all) {
    const k = sameAnswerId(r);
    const held = best.get(k);
    if (!held || own(r) > own(held)) best.set(k, r);
    // The copy that stays counts when either did.
    if (held && (counted.has(held.id) || counted.has(r.id))) counted.add(best.get(k)!.id);
  }
  const stay = [...best.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const kept = new Set(stay.map((r) => r.id));
  let started = false;
  let manual = false;
  const fitted = stay.map((r) => {
    if (r.rating === 0) {
      manual = started;
      return r;
    }
    const fit = manual && r.kind === "learn" ? { ...r, kind: "review" as const } : r;
    manual = false;
    if (counted.has(r.id)) started = true;
    return fit;
  });
  return { stay: fitted, drop: all.filter((r) => !kept.has(r.id)).map((r) => r.id) };
}

/** Give the answers their card and kind, and mark them as from before the merge. */
async function writeAnswers(
  driver: SqlDriver,
  changed: readonly { id: string; cardId: number; kind: string }[],
  drop: readonly string[],
): Promise<void> {
  if (changed.length)
    await driver.exec(
      `UPDATE native_reviews SET card_id = r.card, kind = r.kind,
          previous = CASE WHEN previous IS NULL OR previous = ? THEN ? ELSE ? END
        FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS card,
                     json_extract(value, '$[2]') AS kind
                FROM json_each(?)) AS r
        WHERE native_reviews.id = r.id`,
      [
        BEFORE_MERGE.fresh,
        BEFORE_MERGE.fresh,
        BEFORE_MERGE.studied,
        JSON.stringify(changed.map((r) => [r.id, r.cardId, r.kind])),
      ],
    );
  if (drop.length)
    await driver.exec("DELETE FROM native_reviews WHERE id IN (SELECT value FROM json_each(?))", [
      JSON.stringify(drop),
    ]);
}

interface Scheduler {
  options(deck: string): DeckOptions;
  params: readonly number[];
}

async function schedulerOf(driver: SqlDriver, lang: string): Promise<Scheduler> {
  const options = await deckOptions(driver, lang);
  return {
    options: (deck) => options.get(deck) ?? DEFAULT_DECK_OPTIONS,
    params: (await paramsOf(driver, lang))?.params ?? DEFAULT_FSRS_PARAMS,
  };
}

const withSchedule = <A>(cards: readonly { schedule?: CardSchedule | undefined; answers: A }[]) =>
  cards.flatMap(({ schedule, answers }) => (schedule ? [{ schedule, answers }] : []));

/**
 * A card that went into a merged one: its schedule before its first answer here, when its past
 * answers are missing (or the cards it was made of), and its answers (`sameAnswerId`).
 */
interface JoinedPart {
  start?: CardSchedule | JoinedPart[];
  answers: string[];
  /** Answers from before the card was made new again: they say nothing about it. */
  over: string[];
}

const answersIn = (p: JoinedPart, of: "answers" | "over"): string[] => [
  ...(Array.isArray(p.start) ? p.start.flatMap((x) => answersIn(x, of)) : []),
  ...p[of],
];

/** The card as it is with `answers`; `parts` when it is a merged one that keeps them. */
function partOf(
  schedule: CardSchedule | undefined,
  answers: readonly StoredReview[],
  parts: JoinedPart[] | undefined,
): JoinedPart {
  if (!schedule) return { answers: [], over: answers.map(sameAnswerId) };
  const counted = answersThatCount(answers);
  const start = parts ?? (counted[0] ? counted[0].before : schedule);
  const inParts = new Set(
    parts?.flatMap((p) => [...answersIn(p, "answers"), ...answersIn(p, "over")]),
  );
  const own = new Set(counted.map(sameAnswerId));
  return {
    ...(start ? { start } : {}),
    answers: [...own].filter((id) => !inParts.has(id)),
    over: answers.map(sameAnswerId).filter((id) => !inParts.has(id) && !own.has(id)),
  };
}

/** The schedule of a part with the answers that are still there. */
function scheduleOfPart(
  p: JoinedPart,
  there: ReadonlyMap<string, StoredReview>,
  ctx: { options: DeckOptions; params: readonly number[] },
): CardSchedule | null {
  const answersOfPart = (ids: string[]) => ids.flatMap((id) => there.get(id) ?? []);
  let s = Array.isArray(p.start)
    ? joinedSchedule(
        withSchedule(
          p.start.map((x) => ({
            schedule: scheduleOfPart(x, there, ctx) ?? undefined,
            answers: answersOfPart(answersIn(x, "answers")),
          })),
        ),
        ctx,
      )
    : (p.start ?? null);
  for (const r of answersOfPart(p.answers)) {
    // Older than the card's last answer, or that answer: it is in the schedule, and the date stays.
    if (r.rating === 0 || (s && r.at <= s.lastReview)) continue;
    s = cardNotBefore(
      answerCard(s ?? undefined, r.rating, r.at, { ...ctx, fuzz: false }),
      r.notBefore,
    );
  }
  return s;
}

/** The answers of these cards say everything again, or the card starts over. */
const forgetParts = (driver: SqlDriver, cardIds: readonly number[]) =>
  driver.exec(
    "UPDATE native_cards SET joined = NULL WHERE id IN (SELECT value FROM json_each(?))",
    [JSON.stringify(cardIds)],
  );

/** Apply NativeCardsMerged. */
export async function applyMerges(
  driver: SqlDriver,
  e: EventOf<"NativeCardsMerged">,
): Promise<void> {
  const noteIds = e.merges.flatMap((m) => [m.keep, ...m.from]);
  const noteMoves = await movesOf(driver, e.lang, "note", noteIds);
  const notes = await readNotes(
    driver,
    noteIds.map((id) => noteMoves.to(id)),
  );
  const rows = await driver.exec(
    `SELECT id, note_id, ord, deck, schedule, suspended, position, held, joined, again_at, in_anki
       FROM native_cards WHERE lang = ? AND note_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    [e.lang, JSON.stringify([...notes.keys()])],
  );
  /** Cards that the English to Dutch setting put on hold. */
  const held = new Set(rows.flatMap((r) => (r["held"] === 1 ? [Number(r["id"])] : [])));
  const parts = new Map<number, JoinedPart[]>(
    rows.flatMap((r) =>
      r["joined"] === null ? [] : [[Number(r["id"]), json<JoinedPart[]>(r["joined"])]],
    ),
  );
  /** When a card was last made new again. */
  const again = new Map(
    rows.flatMap((r) => (r["again_at"] === null ? [] : [[Number(r["id"]), Number(r["again_at"])]])),
  );
  const inAnki = new Map(
    rows.map((r) => [Number(r["id"]), r["in_anki"] === null ? null : String(r["in_anki"])]),
  );
  const cards: NativeCard[] = rows.map((r) => ({
    id: Number(r["id"]),
    noteId: Number(r["note_id"]),
    ord: Number(r["ord"]),
    deck: String(r["deck"]),
    position: Number(r["position"]),
    suspended: r["suspended"] === 1,
    ...(r["schedule"] === null ? {} : { schedule: json<CardSchedule>(r["schedule"]) }),
  }));
  const named = e.merges.flatMap((m) => m.cards.flatMap((c) => [c.card, ...c.from]));
  const cardMoves = await movesOf(driver, e.lang, "card", [...named, ...cards.map((c) => c.id)]);
  const scheduler = await schedulerOf(driver, e.lang);
  const answers = await answersOf(
    driver,
    cards.map((c) => c.id),
  );

  // Worked out here first, word by word (one event can name a note twice), and written at the end.
  const noteTo = new Map<number, number>();
  const cardTo = new Map<number, number>();
  const follow = (moves: Moves, now: ReadonlyMap<number, number>, id: number) => {
    let at = moves.to(id);
    while (now.has(at)) at = now.get(at)!;
    return at;
  };
  const noteNow = (id: number) => follow(noteMoves, noteTo, id);
  const cardNow = (id: number) => follow(cardMoves, cardTo, id);
  const goneNotes = new Set<number>();
  const goneCards = new Set<number>();
  const changedNotes = new Set<number>();
  const changedCards = new Set<NativeCard>();
  const changedAnswers = new Map<string, { id: string; cardId: number; kind: string }>();
  const dropped: string[] = [];
  /** What went into a card in this event, beside what the table has. */
  const joinedNow = new Map<number, number[]>();
  const intoCard = (id: number) => [...cardMoves.into(id), ...(joinedNow.get(id) ?? [])];

  const joinCards = (m: WordMerge, target: number, same: NativeCard[]) => {
    const ids = new Set(same.map((c) => c.id));
    const entry: CardMerge | undefined = m.cards.find((c) =>
      [c.card, ...c.from].some((id) => ids.has(cardNow(id))),
    );
    const moved = m.moves.find((x) => ids.has(cardNow(x.card)));
    const wanted = entry?.card ?? moved?.card;
    const stay =
      same.find((c) => wanted !== undefined && c.id === cardNow(wanted)) ??
      same.find((c) => c.noteId === target) ??
      same[0]!;
    const rest = same.filter((c) => c !== stay);
    if (stay.noteId !== target) {
      stay.noteId = target;
      changedCards.add(stay);
    }
    const entryIds = entry ? [entry.card, ...entry.from] : [];
    // Taken out before the merge applies, on a device the merge did not know of.
    const missing = entryIds.filter((id) => !ids.has(cardNow(id)));
    if (!rest.length && !missing.length) return;

    const lists = same.map((c) => answers.get(c.id) ?? []);
    if (rest.length) {
      const own = same.map((c, i) => partOf(c.schedule, lists[i]!, parts.get(c.id)));
      // Without a start the answers are the whole history.
      if (own.some((p) => p.start)) parts.set(stay.id, own);
    }
    const studied = same.filter((c) => c.schedule);
    const deciding = studied.length ? studied : same;
    const suspended = deciding.every((c) => c.suspended === true);
    // One card the learner put on hold in Anki keeps the joined card on hold.
    if (deciding.every((c) => held.has(c.id))) held.add(stay.id);
    else held.delete(stay.id);
    // The answers of a studied card that was never made new again all count.
    const anew = deciding.flatMap((c) => again.get(c.id) ?? []);
    if (anew.length && (!studied.length || anew.length === deciding.length))
      again.set(stay.id, Math.max(...anew));
    else again.delete(stay.id);
    // The schedule in the event holds when the cards are as they were for it, and saves a replay
    // of their answers. A card that took in another one can have an Again that the event did not
    // know of and a later mark hides, so its answers are always replayed.
    const asBefore = (c: NativeCard) => {
      const i = entryIds.indexOf(c.id);
      const was = entry?.before[i];
      return (
        i >= 0 &&
        was?.lastReview === c.schedule?.lastReview &&
        was?.due === c.schedule?.due &&
        was?.stability === c.schedule?.stability &&
        !intoCard(c.id).length
      );
    };
    const fromEvent = entry !== undefined && same.every(asBefore);
    if (fromEvent) {
      setCard(stay, entry.schedule, suspended && (!missing.length || entry.suspended));
    } else if (rest.length) {
      const schedule = joinedSchedule(
        withSchedule(same.map((c, i) => ({ schedule: c.schedule, answers: lists[i]! }))),
        { options: scheduler.options(stay.deck), params: scheduler.params },
      );
      setCard(stay, schedule, suspended);
    }
    if (rest.length)
      inAnki.set(
        stay.id,
        joinedInAnki(
          same.map((c) => inAnki.get(c.id) ?? null),
          stay.suspended === true,
        ),
      );
    // A word the learner saved comes before the words of a level, whichever of the cards stays.
    if (!stay.schedule) {
      const first = Math.min(...same.map((c) => c.position));
      if (first < 0) stay.position = first;
    }
    changedCards.add(stay);
    if (rest.length) {
      const { stay: list, drop } = oneHistory(lists);
      const was = new Map(lists.flat().map((r) => [r.id, r]));
      answers.set(
        stay.id,
        list.map((r) => ({ ...r, cardId: stay.id })),
      );
      for (const r of list) {
        // An imported answer that stays where it is has no `previous` to replace.
        const unchanged = r.cardId === stay.id && r.kind === was.get(r.id)!.kind;
        if (!unchanged || !IMPORTED.has(r.source))
          changedAnswers.set(r.id, { id: r.id, cardId: stay.id, kind: r.kind });
      }
      for (const id of drop) changedAnswers.delete(id);
      dropped.push(...drop);
    }
    const went = [...rest.map((c) => c.id), ...missing];
    joinedNow.set(stay.id, [
      ...(joinedNow.get(stay.id) ?? []),
      ...went.flatMap((id) => [id, ...intoCard(id)]),
    ]);
    for (const c of rest) goneCards.add(c.id);
    for (const id of went) cardTo.set(id, stay.id);
  };

  for (const m of e.merges) {
    const live = [...new Set([m.keep, ...m.from].map(noteNow))].filter(
      (id) => notes.has(id) && !goneNotes.has(id),
    );
    const target = live[0];
    if (target === undefined) continue;
    const mine = live.slice(1);
    let note: NativeNote = notes.get(target)!;
    note = takeIn(
      note,
      { ...m.fill, more: m.more, ...(m.tags ? { tags: m.tags } : {}) },
      target === m.keep,
    );
    // Also from the notes as they are now: they may have changed since the merge was worked out.
    for (const id of mine) {
      const other = notes.get(id)!;
      note = takeIn(note, {
        ...other,
        aliases: [...(other.key ? [other.key] : []), ...(other.aliases ?? [])],
      });
    }
    notes.set(target, note);
    changedNotes.add(target);
    const all = [target, ...mine].flatMap((id) =>
      cards.filter((c) => c.noteId === id && !goneCards.has(c.id)),
    );
    for (const ord of [...new Set(all.map((c) => c.ord))].sort((a, b) => a - b))
      joinCards(
        m,
        target,
        all.filter((c) => c.ord === ord),
      );
    for (const id of mine) goneNotes.add(id);
    for (const id of [m.keep, ...m.from])
      if (noteNow(id) !== target) noteTo.set(noteNow(id), target);
  }

  const lastStop = (now: ReadonlyMap<number, number>) =>
    new Map(
      [...now].map(([id, to]) => {
        let at = to;
        while (now.has(at)) at = now.get(at)!;
        return [id, at];
      }),
    );
  await writeAnswers(driver, [...changedAnswers.values()], dropped);
  const written = [...changedCards].filter((c) => !goneCards.has(c.id));
  if (written.length)
    await driver.exec(
      `UPDATE native_cards SET note_id = c.note, schedule = c.schedule, due = c.due,
          suspended = c.suspended, position = c.position, held = c.held,
          joined = c.joined, again_at = c.again_at, in_anki = c.in_anki
        FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS note,
                     json_extract(value, '$[2]') AS schedule, json_extract(value, '$[3]') AS due,
                     json_extract(value, '$[4]') AS suspended,
                     json_extract(value, '$[5]') AS position,
                     json_extract(value, '$[6]') AS held, json_extract(value, '$[7]') AS joined,
                     json_extract(value, '$[8]') AS again_at,
                     json_extract(value, '$[9]') AS in_anki
                FROM json_each(?)) AS c
        WHERE native_cards.id = c.id`,
      [
        JSON.stringify(
          written.map((c) => [
            c.id,
            c.noteId,
            c.schedule ? JSON.stringify(c.schedule) : null,
            c.schedule?.due ?? null,
            c.suspended ? 1 : 0,
            c.position,
            held.has(c.id) ? 1 : 0,
            parts.has(c.id) ? JSON.stringify(parts.get(c.id)) : null,
            again.get(c.id) ?? null,
            inAnki.get(c.id) ?? null,
          ]),
        ),
      ],
    );
  await writeNoteData(
    driver,
    new Map(
      [...changedNotes]
        .filter((id) => !goneNotes.has(id))
        .map((id) => [id, JSON.stringify(notes.get(id))]),
    ),
  );
  await writeMoves(
    driver,
    e.lang,
    "note",
    lastStop(noteTo),
    new Map([...notes].map(([id, n]) => [id, n.key])),
  );
  await writeMoves(driver, e.lang, "card", lastStop(cardTo));
  await deleteRows(driver, "native_cards", [...goneCards]);
  await deleteRows(driver, "native_notes", [...goneNotes]);
}

function setCard(card: NativeCard, schedule: CardSchedule | null, suspended: boolean): void {
  if (schedule) card.schedule = schedule;
  else delete card.schedule;
  card.suspended = suspended;
}

const deleteRows = async (
  driver: SqlDriver,
  table: "native_cards" | "native_notes",
  ids: readonly number[],
) => {
  if (ids.length)
    await driver.exec(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`, [
      JSON.stringify(ids),
    ]);
};

/**
 * The notes a removal takes out: not one that took in others, unless the event names them all. A
 * device without the merge removes what it sees as a copy, and here that note holds the whole word.
 */
export async function removable(
  driver: SqlDriver,
  e: EventOf<"NativeNotesRemoved">,
): Promise<number[]> {
  const moves = await movesOf(driver, e.lang, "note", e.noteIds);
  // An older app also removes several copies at once, without `merged`: that names nothing.
  const named = new Set(e.merged && [...e.merged, ...e.noteIds]);
  return e.noteIds.filter((id) => moves.into(id).every((from) => named.has(from)));
}

/** Notes are being taken out: what was merged into them is free to come back. */
export async function forgetMoves(driver: SqlDriver, noteIds: readonly number[]): Promise<void> {
  const ids = JSON.stringify(noteIds);
  await driver.exec(
    `DELETE FROM native_card_moves WHERE to_card IN
       (SELECT id FROM native_cards WHERE note_id IN (SELECT value FROM json_each(?)))`,
    [ids],
  );
  await driver.exec(
    "DELETE FROM native_note_moves WHERE to_note IN (SELECT value FROM json_each(?))",
    [ids],
  );
}

/** The schedule of a merged card from its answers alone, or null when it has none. */
async function fromAnswers(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  without: ReadonlySet<string> = new Set(),
): Promise<{ schedule: CardSchedule | null; whole: boolean }> {
  const all = (await answersOf(driver, [cardId])).get(cardId)!;
  const answers = answersThatCount(all.filter((r) => !without.has(r.id)));
  const [card] = await driver.exec("SELECT deck FROM native_cards WHERE id = ?", [cardId]);
  const s = await schedulerOf(driver, lang);
  const schedule = replayReviews(answers, {
    options: s.options(String(card?.["deck"])),
    params: s.params,
  });
  return {
    schedule: schedule ? cardNotBefore(schedule, answers.at(-1)?.notBefore) : null,
    whole: answers[0]?.kind === "learn",
  };
}

/**
 * Take back an answer from before the merge: the schedule is worked out from the others, and from
 * what the cards had when their past answers are missing.
 */
export async function undoOnMerged(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  reviewId: string,
): Promise<void> {
  await driver.exec("DELETE FROM native_reviews WHERE id = ?", [reviewId]);
  await workOutMerged(driver, lang, cardId);
}

/**
 * An answer from before the merge gets another rating: the schedule is worked out with it. A mark "I
 * know it" or Learn it again after the merge stays, and so does a date that was moved earlier.
 */
export async function correctOnMerged(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  was: Pick<StoredReview, "id" | "at" | "rating">,
  rating: CardReview["rating"],
): Promise<void> {
  const [row] = await driver.exec("SELECT schedule FROM native_cards WHERE id = ?", [cardId]);
  const now = row?.["schedule"] == null ? null : json<CardSchedule>(row["schedule"]);
  const before = await scheduleOnMerged(driver, lang, cardId);
  const byAnswers = now !== null && (await onlyAnswered(driver, lang, cardId, now));
  await driver.exec("UPDATE native_reviews SET rating = ? WHERE id = ?", [rating, was.id]);
  // The parts know the answer by its time and rating.
  await driver.exec("UPDATE native_cards SET joined = replace(joined, ?, ?) WHERE id = ?", [
    JSON.stringify(sameAnswerId(was)),
    JSON.stringify(sameAnswerId({ at: was.at, rating })),
    cardId,
  ]);
  if (!byAnswers) return;
  const schedule = await workOutMerged(driver, lang, cardId);
  if (before && now.due < before.due && movedSooner(now))
    await setSchedule(driver, cardId, notLater(schedule, now));
}

/**
 * Whether only answers changed a merged card since the merge: each one, and the card now, starts
 * from the answer before it.
 */
async function onlyAnswered(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  now: CardSchedule,
): Promise<boolean> {
  const since = await driver.exec(
    `SELECT id, at, previous FROM native_reviews
      WHERE card_id = ? AND rating > 0 AND source NOT IN (SELECT value FROM json_each(?))
        AND (previous IS NULL OR previous NOT IN (?, ?)) ORDER BY rowid`,
    [cardId, JSON.stringify([...IMPORTED]), BEFORE_MERGE.studied, BEFORE_MERGE.fresh],
  );
  const without = new Set(since.map((r) => String(r["id"])));
  let last = (await scheduleOnMerged(driver, lang, cardId, without))?.lastReview;
  for (const r of since) {
    if (r["previous"] === null || json<CardSchedule>(r["previous"]).lastReview !== last)
      return false;
    last = Number(r["at"]);
  }
  return now.lastReview === last;
}

/** Gives a merged card the schedule from the answers it has now. */
async function workOutMerged(
  driver: SqlDriver,
  lang: string,
  cardId: number,
): Promise<CardSchedule | null> {
  // What answers after the merge started from had the old answer in it.
  await driver.exec(
    `UPDATE native_reviews SET previous = ?
      WHERE card_id = ? AND previous IS NOT NULL AND previous <> ?`,
    [BEFORE_MERGE.studied, cardId, BEFORE_MERGE.fresh],
  );
  const schedule = await scheduleOnMerged(driver, lang, cardId);
  await setSchedule(driver, cardId, schedule);
  return schedule;
}

/** What the answers of a merged card make of it, those in `without` left out. */
async function scheduleOnMerged(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  without: ReadonlySet<string> = new Set(),
): Promise<CardSchedule | null> {
  const [card] = await driver.exec("SELECT deck, schedule, joined FROM native_cards WHERE id = ?", [
    cardId,
  ]);
  if (card?.["joined"] == null) return (await fromAnswers(driver, lang, cardId, without)).schedule;
  const answers = (await answersOf(driver, [cardId]))
    .get(cardId)!
    .filter((r) => !without.has(r.id));
  const s = await schedulerOf(driver, lang);
  const now = card["schedule"] === null ? undefined : json<CardSchedule>(card["schedule"]);
  return scheduleOfPart(
    partOf(now, answers, json<JoinedPart[]>(card["joined"])),
    new Map(answers.map((r) => [sameAnswerId(r), r])),
    { options: s.options(String(card["deck"])), params: s.params },
  );
}

/**
 * The changes of a NativeCardsChanged event as they apply to merged cards. A change made without
 * knowing of the merge goes to the card that stayed. Its undo and its memory were worked out for one
 * card's own answers and do not replace the joined ones.
 */
export async function mergedChanges(
  driver: SqlDriver,
  e: EventOf<"NativeCardsChanged">,
): Promise<NativeCardChange[]> {
  const moves = await movesOf(
    driver,
    e.lang,
    "card",
    e.changes.map((c) => c.cardId),
  );
  const out: NativeCardChange[] = [];
  /** Cards that start over: what they were before the merge does not count any more. */
  const again: number[] = [];
  for (const c of e.changes) {
    const cardId = moves.to(c.cardId);
    if (c.schedule === null) again.push(cardId);
    const into = moves.into(cardId);
    const named = new Set(c.merged);
    if (!into.length || (!moves.moved(c.cardId) && into.every((id) => named.has(id)))) {
      out.push(c);
      continue;
    }
    // Everything but `memory`, which is left out.
    const { schedule, suspended } = c;
    // The mark it takes back can be the one the card came in with.
    if (e.reason === "undo") again.push(cardId);
    const next: NativeCardChange = {
      cardId,
      ...(c.due !== undefined ? { due: c.due } : {}),
      ...(c.position !== undefined ? { position: c.position } : {}),
    };
    if (e.reason === "undo") {
      const joined = await fromAnswers(driver, e.lang, cardId);
      // The answers do not say everything when the start of the history is missing.
      const own =
        schedule &&
        !joined.whole &&
        schedule.lastReview >= (joined.schedule?.lastReview ?? 0) &&
        schedule.stability > (joined.schedule?.stability ?? 0);
      next.schedule = own ? schedule : joined.schedule;
    } else {
      if (suspended !== undefined) next.suspended = suspended;
      if (schedule && e.reason === "known")
        next.schedule = await strongerOf(driver, e.lang, cardId, schedule);
    }
    out.push(next);
  }
  if (again.length) await forgetParts(driver, again);
  return out;
}

/** A mark "I know it" beside the memory of a merged card: the stronger one holds. */
async function strongerOf(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  mark: CardSchedule,
): Promise<CardSchedule> {
  const [row] = await driver.exec("SELECT deck, schedule FROM native_cards WHERE id = ?", [cardId]);
  if (!row || row["schedule"] === null) return mark;
  const s = await schedulerOf(driver, lang);
  const answers = (await answersOf(driver, [cardId])).get(cardId)!;
  return joinedSchedule(
    [
      { schedule: json<CardSchedule>(row["schedule"]), answers },
      { schedule: mark, answers: [] },
    ],
    { options: s.options(String(row["deck"])), params: s.params },
  )!;
}

/** Whether the merged card has this answer already (it came in with both cards). */
export async function hasAnswer(
  driver: SqlDriver,
  cardId: number,
  r: Pick<CardReview, "at" | "rating">,
): Promise<boolean> {
  const second = Math.floor(r.at / 1000) * 1000;
  return (
    (
      await driver.exec(
        "SELECT 1 AS x FROM native_reviews WHERE card_id = ? AND rating = ? AND at >= ? AND at < ? LIMIT 1",
        [cardId, r.rating, second, second + 1000],
      )
    ).length > 0
  );
}

/** A card of an import that is here already, or went into the one that is. */
interface FileCard {
  /** Its schedule in Anki; none when it is new there. */
  schedule?: CardSchedule | undefined;
  reviews: readonly CardReview[];
  /** `reviews` are all of its answers, not only the new ones. */
  whole?: boolean;
  before?: ImportedSchedule["before"];
}

/**
 * Answers given in Anki, for cards that are here. An answer that is here already is left out, and a
 * card without a new one stays as it is. The memory comes from all answers, and the date from the
 * card answered last, as when two cards become one. A card made new again since the answers stays new.
 * Returns the cards that got answers.
 */
async function joinImported(
  driver: SqlDriver,
  /** Before the number of each answer's id. */
  idBase: string,
  e: { lang: string; origin: string },
  files: ReadonlyMap<number, readonly FileCard[]>,
): Promise<number[]> {
  if (!files.size) return [];
  const rows = await driver.exec(
    `SELECT c.id, c.deck, c.schedule, c.joined, c.again_at,
            EXISTS (SELECT 1 FROM native_card_moves m WHERE m.lang = c.lang AND m.to_card = c.id) AS merged
       FROM native_cards c WHERE c.lang = ? AND c.id IN (SELECT value FROM json_each(?)) ORDER BY c.id`,
    [e.lang, JSON.stringify([...files.keys()])],
  );
  const answers = await answersOf(
    driver,
    rows.map((r) => Number(r["id"])),
  );
  const scheduler = await schedulerOf(driver, e.lang);
  const added: StoredReview[] = [];
  const changed: { id: string; cardId: number; kind: string }[] = [];
  const written: [
    id: number,
    schedule: string | null,
    due: number | null,
    joined: string | null,
  ][] = [];
  for (const row of rows) {
    const cardId = Number(row["id"]);
    const own = answers.get(cardId)!;
    const has = new Set(own.map(sameAnswerId));
    const brought = files.get(cardId)!.map((file) => ({
      ...file,
      fresh: joinReviews([file.reviews]).flatMap((r): StoredReview[] => {
        const id = sameAnswerId(r);
        if (has.has(id)) return [];
        has.add(id);
        return [{ ...r, cardId, id: "", source: e.origin }];
      }),
    }));
    const fresh = brought.flatMap((f) => f.fresh);
    if (!fresh.some((r) => r.rating !== 0)) continue;
    for (const r of fresh) r.id = `${idBase}${added.push(r) - 1}`;

    const now = row["schedule"] === null ? undefined : json<CardSchedule>(row["schedule"]);
    const again = row["again_at"] === null ? null : Number(row["again_at"]);
    const ctx = { options: scheduler.options(String(row["deck"])), params: scheduler.params };
    const { stay } = oneHistory(
      row["merged"] === 1 ? [own, ...brought.map((f) => f.fresh)] : [[...own, ...fresh]],
    );
    const schedule = importedSchedule(now, again, own, stay, brought, ctx);

    // An Undo of an answer given here works the schedule out again, from what each side had.
    const parts = row["joined"] === null ? undefined : json<JoinedPart[]>(row["joined"]);
    const here = own.some((r) => !IMPORTED.has(r.source));
    const joined =
      parts || here
        ? [partHere(now, again, own, parts), ...brought.map((f) => partOfFile(f, again, own))]
        : undefined;
    written.push([
      cardId,
      schedule ? JSON.stringify(schedule) : null,
      schedule?.due ?? null,
      joined ? JSON.stringify(joined) : null,
    ]);
    const kinds = new Map(stay.map((r) => [r.id, r.kind]));
    for (const r of fresh) r.kind = kinds.get(r.id)!;
    for (const r of own) {
      // The second of two answers of one second is not in `stay`, and keeps its kind.
      const kind = kinds.get(r.id) ?? r.kind;
      if (!IMPORTED.has(r.source) || kind !== r.kind) changed.push({ id: r.id, cardId, kind });
    }
  }
  if (!written.length) return [];
  await insertMany(
    driver,
    "INSERT OR IGNORE INTO native_reviews (id, lang, card_id, at, rating, kind, duration_ms, source, previous)",
    9,
    added.map((r) => [
      r.id,
      e.lang,
      r.cardId,
      r.at,
      r.rating,
      r.kind,
      r.durationMs,
      r.source,
      null,
    ]),
  );
  await writeAnswers(driver, changed, []);
  await driver.exec(
    `UPDATE native_cards SET schedule = c.schedule, due = c.due, joined = c.joined
      FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS schedule,
                   json_extract(value, '$[2]') AS due, json_extract(value, '$[3]') AS joined
              FROM json_each(?)) AS c
      WHERE native_cards.id = c.id`,
    [JSON.stringify(written)],
  );
  return written.map(([id]) => id);
}

/** The schedule of a card with the answers that an import brought. `all` has them too. */
function importedSchedule(
  now: CardSchedule | undefined,
  again: number | null,
  own: readonly StoredReview[],
  all: readonly StoredReview[],
  brought: readonly (FileCard & { fresh: readonly StoredReview[] })[],
  ctx: { options: DeckOptions; params: readonly number[] },
): CardSchedule | undefined {
  if (again !== null) {
    // Anki does not know that the card was made new, so its own schedule says too much.
    const since = (r: StoredReview) => r.rating !== 0 && r.at > again;
    if (!brought.some((f) => f.fresh.some(since))) return now;
    // The first of them starts the card, so the answers are the whole history (joinedSchedule).
    const counted = all.filter(since).map((r, i) => (i ? r : { ...r, kind: "learn" as const }));
    const anew = replayReviews(counted, ctx);
    return (
      joinedSchedule(
        withSchedule([now, anew].map((schedule) => ({ schedule, answers: counted }))),
        ctx,
      ) ?? undefined
    );
  }
  const [file] = brought;
  if (brought.length === 1 && file!.schedule && isBefore(file!, now, own)) return file!.schedule;
  return (
    joinedSchedule(
      withSchedule([
        { schedule: now, answers: file!.whole ? own : all },
        ...brought.map((f) => ({ schedule: f.schedule, answers: f.whole ? f.reviews : all })),
      ]),
      ctx,
    ) ?? undefined
  );
}

/** Whether Anki's schedule holds as it is: it knows of everything the card had here. */
function isBefore(
  { before, whole, reviews }: FileCard,
  now: CardSchedule | undefined,
  own: readonly StoredReview[],
): boolean {
  if (whole) return ankiKnowsAll(now, own, reviews);
  if (before === undefined) return false;
  if (!before || !now) return !before && !now;
  return (
    before.lastReview === now.lastReview &&
    before.due === now.due &&
    before.stability === now.stability &&
    before.answers === own.length
  );
}

/**
 * Whether the answers in Anki hold all of a card here: every answer, and no schedule that comes
 * from something else (the word was marked known, or its past answers are missing).
 */
export function ankiKnowsAll(
  now: CardSchedule | undefined,
  own: readonly CardReview[],
  inAnki: readonly CardReview[],
): boolean {
  const there = new Set(inAnki.map(sameAnswerId));
  const answered = own.filter((r) => r.rating !== 0);
  const last = Math.max(-Infinity, ...answered.map((r) => r.at));
  return (!now || now.lastReview <= last) && answered.every((r) => there.has(sameAnswerId(r)));
}

/** The card here as a part of itself with the import (`joined`). */
function partHere(
  now: CardSchedule | undefined,
  again: number | null,
  own: readonly StoredReview[],
  parts: JoinedPart[] | undefined,
): JoinedPart {
  const first = answersThatCount(own).find(
    (r) => !IMPORTED.has(r.source) && (again === null || r.at > again),
  );
  if (parts || !now || again !== null || !first?.before) {
    const old = again === null ? [] : own.filter((r) => r.at <= again);
    const part = partOf(
      now,
      own.filter((r) => again === null || r.at > again),
      parts,
    );
    return { ...part, over: [...old.map(sameAnswerId), ...part.over] };
  }
  // The schedule before the first answer given here has the date from Anki, and a mark.
  const earlier = own.filter((r) => r.at < first.at);
  const past = partOf(first.before, earlier, undefined);
  const rest = partOf(
    now,
    own.filter((r) => r.at >= first.at),
    undefined,
  );
  return { ...rest, start: [{ ...past, start: first.before }] };
}

/** A card of an import as a part of the one here: Anki's schedule, and the answers it has. */
function partOfFile(
  { schedule, fresh }: FileCard & { fresh: readonly StoredReview[] },
  again: number | null,
  own: readonly StoredReview[],
): JoinedPart {
  if (again !== null) {
    const since = (r: StoredReview) => r.rating !== 0 && r.at > again;
    return {
      answers: fresh.filter(since).map(sameAnswerId),
      over: fresh.filter((r) => !since(r)).map(sameAnswerId),
    };
  }
  if (!schedule) return { answers: [], over: fresh.map(sameAnswerId) };
  const known = own.filter((r) => IMPORTED.has(r.source) && r.at <= schedule.lastReview);
  return {
    start: schedule,
    answers: answersThatCount([...known, ...fresh]).map(sameAnswerId),
    over: [],
  };
}

/** The event being applied: its id, and when it was written. */
interface Import {
  id: string;
  createdAt: number;
}

/** Apply NativeReviewsAdded. */
export async function applyReviews(
  driver: SqlDriver,
  { id: eventId, createdAt }: Import,
  e: EventOf<"NativeReviewsAdded">,
): Promise<void> {
  const reviews = byCard(e.reviews);
  const schedules = new Map(e.schedules.map((s) => [s.card, s]));
  const moves = await movesOf(driver, e.lang, "card", [
    ...reviews.keys(),
    ...(e.holds ?? []).map((h) => h.card),
  ]);
  const files = new Map<number, FileCard[]>();
  for (const [card, list] of reviews) {
    const stay = moves.to(card);
    const { schedule, before } = schedules.get(card) ?? {};
    files.set(stay, [...(files.get(stay) ?? []), { schedule, before, reviews: list }]);
  }
  await joinImported(driver, `${eventId}:`, e, files);
  const holds = new Map<number, ImportedHold[]>();
  for (const h of e.holds ?? []) {
    const stay = moves.to(h.card);
    holds.set(stay, [...(holds.get(stay) ?? []), h]);
  }
  await applyHolds(driver, e.lang, createdAt, holds);
}

/** The cards of a whole file for each card here, with all of their answers in it. */
type WholeFile = ReadonlyMap<
  number,
  readonly { card: NativeCard; reviews: readonly CardReview[] }[]
>;

/**
 * Cards of a whole file that are here: their new answers, and their hold when they have any. A file
 * without new answers can be an older one.
 */
async function joinWhole(
  driver: SqlDriver,
  idBase: string,
  createdAt: number,
  e: EventOf<"NativeNotesAdded">,
  files: WholeFile,
): Promise<void> {
  const got = await joinImported(
    driver,
    idBase,
    e,
    new Map(
      [...files].map(([id, list]) => [
        id,
        list.map((f) => ({ schedule: f.card.schedule, reviews: f.reviews, whole: true })),
      ]),
    ),
  );
  const holds = got.map((id): [number, ImportedHold[]] => [
    id,
    files.get(id)!.map((f) => importedHold(f.card, f.reviews)),
  ]);
  await applyHolds(driver, e.lang, createdAt, new Map(holds));
}

/**
 * The answers of an import for cards that are `held`: the whole file, as 0.4.9 writes it, or as
 * two devices do that each import for the first time.
 */
export async function heldAnswers(
  driver: SqlDriver,
  { id: eventId, createdAt }: Import,
  e: EventOf<"NativeNotesAdded">,
  held: ReadonlySet<number>,
): Promise<void> {
  if (e.origin === "vuurtoren" || !held.size || !e.reviews?.length) return;
  const reviews = byCard(e.reviews.filter((r) => held.has(r.cardId)));
  await joinWhole(
    driver,
    `${eventId}:h`,
    createdAt,
    e,
    new Map(
      e.cards.flatMap((c) => {
        const list = reviews.get(c.id);
        return list ? [[c.id, [{ card: c, reviews: list }]]] : [];
      }),
    ),
  );
}

/**
 * An import or add that names notes or cards merged away: they do not come back. New answers on
 * them go to the card that stayed, and a direction that card's note does not have goes to it.
 * Returns the event without what was dealt with here.
 */
export async function addToMerged(
  driver: SqlDriver,
  { id: eventId, createdAt }: Import,
  e: EventOf<"NativeNotesAdded">,
): Promise<EventOf<"NativeNotesAdded">> {
  const noteMoves = await movesOf(
    driver,
    e.lang,
    "note",
    e.notes.map((n) => n.id).concat(e.cards.map((c) => c.noteId)),
  );
  const cardMoves = await movesOf(
    driver,
    e.lang,
    "card",
    e.cards.map((c) => c.id),
  );
  const touched = new Set(
    e.cards.filter(
      (c) =>
        cardMoves.moved(c.id) || noteMoves.moved(c.noteId) || noteMoves.into(c.noteId).length > 0,
    ),
  );
  if (!touched.size && !e.notes.some((n) => noteMoves.moved(n.id))) return e;

  const rows = await driver.exec(
    `SELECT id, note_id, ord, deck, schedule FROM native_cards
      WHERE id IN (SELECT value FROM json_each(?)) OR note_id IN (SELECT value FROM json_each(?))
      ORDER BY id`,
    [
      JSON.stringify([...touched].map((c) => cardMoves.to(c.id))),
      JSON.stringify([...touched].map((c) => noteMoves.to(c.noteId))),
    ],
  );
  const stored = new Map(
    rows.map((r) => [
      Number(r["id"]),
      {
        id: Number(r["id"]),
        noteId: Number(r["note_id"]),
        ord: Number(r["ord"]),
        deck: String(r["deck"]),
        schedule: r["schedule"] === null ? undefined : json<CardSchedule>(r["schedule"]),
      },
    ]),
  );
  const dealt = new Set<number>();
  const cards: NativeCard[] = [];
  const late = new Map<number, number>();
  /** Card that stayed → the event's cards for it. */
  const joins = new Map<number, NativeCard[]>();
  let reviews = e.reviews;
  for (const c of e.cards) {
    if (!touched.has(c) || stored.has(c.id)) {
      cards.push(c);
      continue;
    }
    const noteId = noteMoves.to(c.noteId);
    const stay = cardMoves.moved(c.id)
      ? stored.get(cardMoves.to(c.id))
      : [...stored.values()].find((s) => s.noteId === noteId && s.ord === c.ord);
    if (!stay) {
      const twin = cards.find((x) => x.noteId === noteId && x.ord === c.ord);
      if (twin) {
        // Two new cards of one direction in this event, for two of the notes: the first stays.
        late.set(c.id, twin.id);
        reviews = reviews?.map((r) => (r.cardId === c.id ? { ...r, cardId: twin.id } : r));
        if (!twin.schedule && c.schedule) twin.schedule = c.schedule;
      } else cards.push({ ...c, noteId });
      continue;
    }
    if (!cardMoves.moved(c.id)) late.set(c.id, stay.id);
    dealt.add(c.id);
    joins.set(stay.id, [...(joins.get(stay.id) ?? []), c]);
  }
  await writeMoves(driver, e.lang, "card", late);

  const answers = byCard(reviews ?? []);
  await joinWhole(
    driver,
    `${eventId}:m`,
    createdAt,
    e,
    new Map(
      [...joins].map(([id, from]) => [
        id,
        from.map((card) => ({ card, reviews: answers.get(card.id) ?? [] })),
      ]),
    ),
  );
  return {
    ...e,
    notes: e.notes.filter((x) => !noteMoves.moved(x.id)),
    cards,
    ...(reviews ? { reviews: reviews.filter((r) => !dealt.has(r.cardId)) } : {}),
  };
}

/** NativeNotesFilled on a note that was merged away fills the one that stayed. */
export async function filledMerged(
  driver: SqlDriver,
  e: EventOf<"NativeNotesFilled">,
): Promise<EventOf<"NativeNotesFilled">["notes"]> {
  const moves = await movesOf(
    driver,
    e.lang,
    "note",
    e.notes.map((n) => n.id),
  );
  const moved = e.notes.filter((n) => moves.moved(n.id));
  if (!moved.length) return e.notes;
  const notes = await readNotes(
    driver,
    moved.map((n) => moves.to(n.id)),
  );
  for (const { id, fill } of moved) {
    const note = notes.get(moves.to(id));
    if (note) notes.set(note.id, takeIn(note, fill));
  }
  await writeNoteData(driver, new Map([...notes].map(([id, n]) => [id, JSON.stringify(n)])));
  return e.notes.filter((n) => !moves.moved(n.id));
}

/**
 * Notes made Vuurtoren word notes. One that took in others keeps what it had and its key, since a
 * device without the merge writes the note without them. One that is a Vuurtoren word already
 * (another device made it one first) keeps what it had beside the new text.
 */
export async function convertedMerged(
  driver: SqlDriver,
  lang: string,
  notes: ReadonlyMap<number, NativeNote>,
): Promise<Map<number, NativeNote>> {
  const ids = [...notes.keys()];
  const moves = await movesOf(driver, lang, "note", ids);
  const out = new Map(notes);
  for (const [id, was] of await readNotes(driver, ids)) {
    const joined = moves.into(id).length > 0;
    const made = out.get(id)!;
    const again = [was, made].every((n) => n.notetypeId === "vuurtoren-word");
    if (!joined && !again) continue;
    const next = takeIn(made, was);
    if (joined && was.key) next.key = was.key;
    out.set(id, next);
  }
  return out;
}
