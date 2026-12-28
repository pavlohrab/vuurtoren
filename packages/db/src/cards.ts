/**
 * Native mode: the card store. `applyNativeEvent` turns the native events into tables (called
 * from `applyEvent`, so live appends and `rebuild()` share it); `nativeQueries` reads them, and
 * `nativeWordEntries` gives the learner model the same per-word facts an Anki snapshot gives.
 */
import {
  neverSooner,
  type CardRating,
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  STARTER_ID_BASE,
  STARTER_ID_END,
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  type NativeNotetype,
  type WordKnowledge,
  answerCard,
  boldRange,
  studyDaysBetween,
  studyDayStart,
  cardNotBefore,
  classifyCard,
  mergeKnowledge,
  nextStudyDayStart,
  paramsDecay,
  scheduleMemory,
} from "@app/core";
import {
  BEFORE_MERGE,
  correctOnMerged,
  undoOnMerged,
  addToMerged,
  applyMerges,
  applyReviews,
  cardsNow,
  convertedMerged,
  filledMerged,
  forgetMoves,
  hasAnswer,
  heldAnswers,
  mergedChanges,
  mergedInto,
  pastReview,
  removable,
  wordsNow,
} from "./cards-merge.js";
import {
  answeredOnHold,
  byCard,
  changedHere,
  firstInAnki,
  holdsOf,
  importedHold,
  onHoldInAnki,
} from "./cards-hold.js";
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
import { insertMany, packedRows } from "./driver-core.js";
import { compareHlc } from "./ids.js";
import type {
  AnkiWordEntry,
  WordInfo,
  AppEvent,
  FsrsParamsRecord,
  NativeCardChange,
  NativeCardFacts,
  NativeCardView,
  NativeCollection,
  NativeDeckSummary,
  NativeKeyCard,
  NativeWordNote,
  NativeReverse,
  NativeNoteStatus,
  NativePlannedQueue,
  NativeQueue,
  NativeDayPlan,
  PastReview,
  QueueExtra,
  NativeQueueCounts,
  SqlDriver,
  SqlValue,
} from "./types.js";

type NativeEvent = Extract<
  AppEvent,
  {
    type:
      | "NativeNotesAdded"
      | "NativeNotesRemoved"
      | "NativeNotesFilled"
      | "NativeNotesRevised"
      | "NativeNoteMeaningSet"
      | "NativeNotesConverted"
      | "NativeCardsMerged"
      | "NativeReviewsAdded"
      | "NativeDeckOptionsSet"
      | "CardReviewed"
      | "CardReviewUndone"
      | "NativeCardsChanged"
      | "FsrsParamsSet";
  }
>;

type Row = Record<string, SqlValue>;

/**
 * Note types are added once and then kept; only Vuurtoren's own word type grows (an English →
 * Dutch template, a Picture field): a copy with more templates or fields replaces the stored one.
 */
async function upsertNotetypes(driver: SqlDriver, types: readonly NativeNotetype[]) {
  await insertMany(
    driver,
    "INSERT OR IGNORE INTO native_notetypes (id, data)",
    2,
    types.map((t) => [t.id, JSON.stringify(t)]),
  );
  for (const t of types) {
    if (t.id !== "vuurtoren-word") continue;
    await driver.exec(
      `UPDATE native_notetypes SET data = ?
        WHERE id = ? AND (json_array_length(json_extract(data, '$.templates')) < ?
          OR json_array_length(json_extract(data, '$.fields')) < ?)`,
      [JSON.stringify(t), t.id, t.templates.length, t.fields.length],
    );
  }
}
/** The text parts of a note a merge fills when they are empty (aliases are added apart). */
const FILLABLE = [
  "article",
  "gloss",
  "sentence",
  "sentenceTranslation",
  "audio",
  "sentenceAudio",
] as const;
const DAY_MS = 86_400_000;

/** Learning cards due this soon are shown when nothing else is left (Anki's learn-ahead). */
const LEARN_AHEAD_MS = 20 * 60_000;

const REVIEW_KIND = { 1: "learn", 2: "review", 3: "relearn" } as const;

/** A card as a NativeCardsChanged event leaves it, and which of its columns it changed. */
interface CardState {
  schedule: string | null;
  due: number | null;
  suspended: number;
  position: number;
  /** The English to Dutch setting put it on hold. */
  held: number;
  /** When it was last made new again. */
  again: number | null;
  /** Its hold in Anki, and what was done with it here (cards-hold.ts). */
  inAnki: string | null;
  set: { schedule?: true; suspended?: true; position?: true; held?: true };
}

/** Apply a NativeCardsChanged event's changes in order: one read, one write. */
async function changeCards(
  driver: SqlDriver,
  changes: readonly NativeCardChange[],
  paramsInUse: boolean,
  reason: Extract<AppEvent, { type: "NativeCardsChanged" }>["reason"],
  notSooner: boolean,
  /** Cards made new again: when, and whether the learner asked for that ("Learn it again"). */
  again: { at: number; asked: boolean },
): Promise<void> {
  const rows = await driver.exec(
    "SELECT id, schedule, suspended, held, again_at, in_anki FROM native_cards WHERE id IN (SELECT value FROM json_each(?))",
    [JSON.stringify([...new Set(changes.map((c) => c.cardId))])],
  );
  // The Undo of "I know it" makes a card new too. On a card without answers that is all it does.
  const answered = new Set(
    again.asked || changes.every((c) => c.schedule !== null)
      ? []
      : (
          await driver.exec(
            `SELECT DISTINCT r.card_id FROM native_reviews r JOIN native_cards c ON c.id = r.card_id
              WHERE r.rating > 0 AND r.at > coalesce(c.again_at, 0)
                AND c.id IN (SELECT value FROM json_each(?))`,
            [JSON.stringify(changes.flatMap((c) => (c.schedule === null ? [c.cardId] : [])))],
          )
        ).map((r) => Number(r["card_id"])),
  );
  const cards = new Map<number, CardState>(
    rows.map((r) => [
      Number(r["id"]),
      {
        schedule: r["schedule"] === null ? null : String(r["schedule"]),
        due: null,
        suspended: Number(r["suspended"]),
        position: 0,
        held: Number(r["held"]),
        again: r["again_at"] === null ? null : Number(r["again_at"]),
        inAnki: r["in_anki"] === null ? null : String(r["in_anki"]),
        set: {},
      },
    ]),
  );
  const schedule = (card: CardState, s: CardSchedule | null) => {
    card.schedule = s ? JSON.stringify(s) : null;
    card.due = s ? s.due : null;
    card.set.schedule = true;
  };
  // A change to a card that is not stored changes nothing, as an UPDATE of no row would.
  for (const c of changes) {
    const card = cards.get(c.cardId);
    if (!card) continue;
    // The setting holding a card or giving it back is not a change of the card by the learner.
    const bySetting = reason === "reverse" && (card.held === 1 || card.suspended === 0);
    // The setting gives back no card that Anki has on hold: it is on hold for that now.
    if (reason === "reverse" && c.suspended === false && card.held && onHoldInAnki(card.inAnki)) {
      card.held = 0;
      card.set.held = true;
      continue;
    }
    if (!bySetting && (c.schedule !== undefined || c.suspended !== undefined))
      card.inAnki = changedHere(card.inAnki, {
        known: reason === "known",
        ...(reason === "undo" && !again.asked ? { undoneAt: again.at } : {}),
      });
    if (c.schedule !== undefined) {
      const beside = notSooner && c.schedule && card.schedule !== null;
      schedule(
        card,
        beside ? neverSooner(json<CardSchedule>(card.schedule), c.schedule!) : c.schedule,
      );
      if (!c.schedule) {
        if (again.asked || answered.has(c.cardId)) card.again = again.at;
      } else if (card.again !== null && c.schedule.lastReview < card.again) card.again = null;
    }
    if ((c.due || c.memory) && card.schedule !== null) {
      const next = intended(
        json<CardSchedule>(card.schedule),
        card.suspended === 1,
        c,
        paramsInUse,
      );
      if (next) schedule(card, next);
    }
    if (c.suspended !== undefined) {
      // On a card that is on hold already the setting changes nothing. An "I know it" takes a card
      // off hold and its Undo puts it back, so the reason stays with the card.
      if (reason === "reverse" && !(c.suspended && card.suspended === 1)) {
        card.held = c.suspended ? 1 : 0;
        card.set.held = true;
      }
      card.suspended = c.suspended ? 1 : 0;
      card.set.suspended = true;
    }
    if (c.position !== undefined) {
      card.position = c.position;
      card.set.position = true;
    }
  }
  const changed = [...cards].filter(([, c]) => Object.keys(c.set).length > 0);
  if (!changed.length) return;
  // Columns a change left alone keep their stored value.
  await driver.exec(
    `UPDATE native_cards SET
        schedule = CASE WHEN c.set_schedule THEN c.new_schedule ELSE native_cards.schedule END,
        due = CASE WHEN c.set_schedule THEN c.new_due ELSE native_cards.due END,
        suspended = CASE WHEN c.set_suspended THEN c.new_suspended ELSE native_cards.suspended END,
        position = CASE WHEN c.set_position THEN c.new_position ELSE native_cards.position END,
        held = CASE WHEN c.set_held THEN c.new_held ELSE native_cards.held END,
        again_at = c.again_at, in_anki = c.in_anki
      FROM (SELECT json_extract(value, '$[0]') AS id,
                   json_extract(value, '$[1]') AS set_schedule,
                   json_extract(value, '$[2]') AS new_schedule,
                   json_extract(value, '$[3]') AS new_due,
                   json_extract(value, '$[4]') AS set_suspended,
                   json_extract(value, '$[5]') AS new_suspended,
                   json_extract(value, '$[6]') AS set_position,
                   json_extract(value, '$[7]') AS new_position,
                   json_extract(value, '$[8]') AS set_held,
                   json_extract(value, '$[9]') AS new_held,
                   json_extract(value, '$[10]') AS again_at,
                   json_extract(value, '$[11]') AS in_anki
              FROM json_each(?)) AS c
      WHERE native_cards.id = c.id`,
    [
      JSON.stringify(
        changed.map(([id, c]) => [
          id,
          c.set.schedule ? 1 : 0,
          c.schedule,
          c.due,
          c.set.suspended ? 1 : 0,
          c.suspended,
          c.set.position ? 1 : 0,
          c.position,
          c.set.held ? 1 : 0,
          c.held,
          c.again,
          c.inAnki,
        ]),
      ),
    ],
  );
}

/** The same memory and due date (both new counts as the same). */
function sameSchedule(a: CardSchedule | undefined, b: CardSchedule | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.due === b.due &&
    a.lastReview === b.lastReview &&
    a.state === b.state &&
    a.reps === b.reps &&
    a.lapses === b.lapses &&
    a.stability === b.stability &&
    a.difficulty === b.difficulty
  );
}

/**
 * A reading move or a memory update applied to the card as it is now, or null to leave it.
 * Both stand back when the card was answered since they were made (`lastReview` differs): the
 * answer is the stronger evidence, and it was scheduled from the card the device saw.
 */
function intended(
  s: CardSchedule,
  suspended: boolean,
  c: NativeCardChange,
  paramsInUse: boolean,
): CardSchedule | null {
  let next: CardSchedule | null = null;
  const d = c.due;
  if (d && s.state === 2 && !suspended && s.lastReview === d.lastReview) {
    if (d.to === "later" && s.due < d.dayEnd) next = { ...s, due: d.at + d.days * DAY_MS };
    if (d.to === "now" && s.due >= d.dayEnd) next = { ...s, due: d.at };
  }
  const m = c.memory;
  if (m && paramsInUse && s.lastReview === m.lastReview) {
    next = { ...(next ?? s), stability: m.stability, difficulty: m.difficulty };
  }
  return next;
}

/** A card, or the one it was merged into, and whether others were merged into it. */
const MERGED_CARD = `SELECT c.id, c.deck, c.schedule, c.suspended, c.in_anki,
    EXISTS (SELECT 1 FROM native_card_moves m WHERE m.lang = ? AND m.to_card = c.id) AS merged
  FROM native_cards c
  WHERE c.id = coalesce((SELECT to_card FROM native_card_moves WHERE lang = ? AND card = ?), ?)`;

/** The answers applied to a card after the one at `seq`, in that order. */
const answersAfter = (driver: SqlDriver, cardId: number, seq: number) =>
  driver.exec(
    `SELECT id, at, rating, not_before, previous FROM native_reviews
      WHERE card_id = ? AND rowid > ? AND rating > 0 ORDER BY rowid`,
    [cardId, seq],
  );

/** What an answer makes of the card as it is now. */
async function schedulerFor(driver: SqlDriver, lang: string, cardId: number) {
  const deck = (await driver.exec("SELECT deck FROM native_cards WHERE id = ?", [cardId]))[0];
  const ctx = {
    options: (await deckOptions(driver, lang)).get(String(deck?.["deck"])) ?? DEFAULT_DECK_OPTIONS,
    params: (await paramsOf(driver, lang))?.params ?? DEFAULT_FSRS_PARAMS,
    fuzz: false,
  };
  return (s: CardSchedule | undefined, rating: CardRating, at: number, notBefore?: number) =>
    cardNotBefore(answerCard(s, rating, at, ctx, notBefore), notBefore);
}

/** The card after `answers`, given to it as it is in `schedule`. Each one keeps the card before it. */
export async function replayAnswers(
  driver: SqlDriver,
  lang: string,
  cardId: number,
  schedule: CardSchedule | undefined,
  answers: readonly Row[],
): Promise<CardSchedule | undefined> {
  if (!answers.length) return schedule;
  const answer = await schedulerFor(driver, lang, cardId);
  for (const r of answers) {
    await driver.exec("UPDATE native_reviews SET kind = ?, previous = ? WHERE id = ?", [
      schedule ? REVIEW_KIND[schedule.state] : "learn",
      schedule ? JSON.stringify(schedule) : null,
      String(r["id"]),
    ]);
    schedule = answer(
      schedule,
      Number(r["rating"]) as CardRating,
      Number(r["at"]),
      r["not_before"] === null ? undefined : Number(r["not_before"]),
    );
  }
  return schedule;
}

/**
 * "I said it right": the lesson's review `id` gets the rating of `e`, in its own place, so the
 * answers since then are given to the card as it is with it. A card that something else than an
 * answer changed since (a mark "I know it", Learn it again) keeps its schedule, and one that was
 * moved to an earlier day keeps that day.
 */
async function correctReview(
  driver: SqlDriver,
  e: Extract<AppEvent, { type: "CardReviewed" }>,
  id: string,
  cardId: number,
  current: CardSchedule | undefined,
): Promise<void> {
  const row = (
    await driver.exec(
      `SELECT rowid AS seq, at, rating, previous FROM native_reviews
        WHERE id = ? AND card_id = ? AND source = 'practice'`,
      [id, cardId],
    )
  )[0];
  if (!row) return;
  const at = Number(row["at"]);
  if (row["previous"] === BEFORE_MERGE.studied || row["previous"] === BEFORE_MERGE.fresh) {
    const was = { id, at, rating: Number(row["rating"]) as CardRating };
    await correctOnMerged(driver, e.lang, cardId, was, e.rating);
    return;
  }
  await driver.exec("UPDATE native_reviews SET rating = ? WHERE id = ?", [e.rating, id]);
  const later = await answersAfter(driver, cardId, Number(row["seq"]));
  // Each answer started from the card as the one before it left it.
  const starts = [
    ...later.map((r) => (r["previous"] === null ? null : json<CardSchedule>(r["previous"]))),
    current,
  ];
  const times = [at, ...later.map((r) => Number(r["at"]))];
  if (!current || !times.every((t, i) => starts[i]?.lastReview === t)) return;
  const before = row["previous"] === null ? undefined : json<CardSchedule>(row["previous"]);
  const first = sameSchedule(before, e.previous)
    ? e.schedule
    : (await schedulerFor(driver, e.lang, cardId))(before, e.rating, at, e.notBefore);
  const schedule = (await replayAnswers(driver, e.lang, cardId, first, later)) ?? null;
  await setSchedule(driver, cardId, movedSooner(current) ? notLater(schedule, current) : schedule);
}

/**
 * Apply one native-mode event (inside the caller's transaction). Gives what it adds to a study day:
 * a review on the Review screen, or -1 for one taken back.
 */
export async function applyNativeEvent(
  driver: SqlDriver,
  ctx: { id: string; hlc: string; createdAt: number },
  e: NativeEvent,
): Promise<{ lang: string; at: number; reviews: 1 | -1 } | void> {
  switch (e.type) {
    case "NativeNotesRemoved": {
      // The notes, their cards and the cards' reviews; nothing else (decks and note types stay).
      const gone = await removable(driver, e);
      await forgetMoves(driver, gone);
      const ids = JSON.stringify(gone);
      const cards = "SELECT id FROM native_cards WHERE note_id IN (SELECT value FROM json_each(?))";
      await driver.exec(`DELETE FROM native_reviews WHERE card_id IN (${cards})`, [ids]);
      await driver.exec(
        "DELETE FROM native_cards WHERE note_id IN (SELECT value FROM json_each(?))",
        [ids],
      );
      await driver.exec("DELETE FROM native_notes WHERE id IN (SELECT value FROM json_each(?))", [
        ids,
      ]);
      return;
    }
    case "NativeCardsMerged":
      await applyMerges(driver, e);
      return;
    case "NativeReviewsAdded":
      await applyReviews(driver, ctx, e);
      return;
    case "NativeNotesConverted": {
      await upsertNotetypes(driver, e.notetypes);
      await insertMany(
        driver,
        "INSERT OR IGNORE INTO native_decks (lang, name, options, updated_hlc)",
        4,
        e.decks.map((d) => [e.lang, d.name, JSON.stringify(d.options), null]),
      );
      // A note or card listed twice takes its last entry.
      // The + keeps SQLite off the indexes that start with `lang`. With one of them it reads the
      // whole JSON list again for each row of the language, not each row of the list by its id.
      const notes = await convertedMerged(driver, e.lang, new Map(e.notes.map((n) => [n.id, n])));
      if (notes.size)
        await driver.exec(
          `UPDATE native_notes SET notetype_id = n.notetype_id, data = n.data, key = n.key
            FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS notetype_id,
                         json_extract(value, '$[2]') AS data, json_extract(value, '$[3]') AS key
                    FROM json_each(?)) AS n
            WHERE native_notes.id = n.id AND +native_notes.lang = ?`,
          [
            JSON.stringify(
              [...notes.values()].map((n) => [
                n.id,
                n.notetypeId,
                JSON.stringify(n),
                n.key ?? null,
              ]),
            ),
            e.lang,
          ],
        );
      const cards = new Map(e.cards.map((c) => [c.id, c]));
      // The + here and above keeps SQLite off the indexes that start with `lang`. With one of them
      // it reads the whole JSON list again for each row of the language, not each row by its id.
      if (cards.size)
        await driver.exec(
          `UPDATE native_cards SET deck = c.deck, position = c.position
            FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS deck,
                         json_extract(value, '$[2]') AS position
                    FROM json_each(?)) AS c
            WHERE native_cards.id = c.id AND +native_cards.lang = ?`,
          [JSON.stringify([...cards.values()].map((c) => [c.id, c.deck, c.position])), e.lang],
        );
      return;
    }
    case "NativeNoteMeaningSet": {
      const row = (await driver.exec("SELECT data FROM native_notes WHERE id = ?", [e.noteId]))[0];
      if (!row) return;
      const note = json<NativeNote>(row["data"]);
      const esc = (s: string) =>
        s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const plain = e.sentence?.replace(/<[^>]*>/g, "").trim();
      const next: NativeNote = { ...note, key: e.key, gloss: e.gloss };
      if (plain) next.sentence = plain;
      if (plain && e.sentenceTranslation) next.sentenceTranslation = e.sentenceTranslation;
      // Vuurtoren's own word type: word, English, sentence, its English, source.
      if (note.notetypeId === "vuurtoren-word" && note.fields.length >= 4) {
        const f = [...note.fields];
        f[1] = esc(e.gloss);
        if (e.sentence) {
          f[2] = esc(e.sentence).replace(/&lt;(\/?)b&gt;/g, "<$1b>");
          f[3] = esc(e.sentenceTranslation ?? "");
        }
        next.fields = f;
      }
      await driver.exec("UPDATE native_notes SET data = ?, key = ? WHERE id = ?", [
        JSON.stringify(next),
        e.key,
        e.noteId,
      ]);
      return;
    }
    case "NativeNotesRevised": {
      // A note listed twice sees the text its first entry gave it, as stored.
      const notes = await readNotes(
        driver,
        e.notes.map((n) => n.id),
      );
      const data = new Map<number, string>();
      const reset = new Set<number>();
      for (const { id, expect, set, reset: makeNew } of e.notes) {
        const note = notes.get(id);
        if (!note) continue;
        // Only a note with the old text: a meaning set or a newer revision since stays.
        if (note.gloss !== expect.gloss || (note.sentence ?? "") !== (expect.sentence ?? ""))
          continue;
        const text = JSON.stringify({ ...note, ...set });
        data.set(id, text);
        notes.set(id, json<NativeNote>(text));
        if (makeNew) reset.add(id);
      }
      await writeNoteData(driver, data);
      if (reset.size)
        await driver.exec(
          `UPDATE native_cards SET schedule = NULL, due = NULL, joined = NULL, again_at = ?
            WHERE note_id IN (SELECT value FROM json_each(?))`,
          [ctx.createdAt, JSON.stringify([...reset])],
        );
      return;
    }
    case "NativeNotesFilled": {
      const fills = await filledMerged(driver, e);
      const notes = await readNotes(
        driver,
        fills.map((n) => n.id),
      );
      const data = new Map<number, string>();
      for (const { id, fill } of fills) {
        const note = notes.get(id);
        if (!note) continue;
        const next: NativeNote = { ...note };
        for (const k of FILLABLE) {
          const v = fill[k];
          if (v && !note[k]) next[k] = v;
        }
        const aliases = [...new Set([...(note.aliases ?? []), ...(fill.aliases ?? [])])].filter(
          (a) => a !== note.key,
        );
        if (aliases.length) next.aliases = aliases;
        const text = JSON.stringify(next);
        data.set(id, text);
        notes.set(id, json<NativeNote>(text));
      }
      await writeNoteData(driver, data);
      return;
    }
    case "NativeNotesAdded": {
      await upsertNotetypes(driver, e.notetypes ?? []);
      await insertMany(
        driver,
        "INSERT OR IGNORE INTO native_decks (lang, name, options, updated_hlc)",
        4,
        (e.decks ?? []).map((d) => [e.lang, d.name, JSON.stringify(d.options), null]),
      );
      const add = await addToMerged(driver, ctx, e);
      await insertMany(
        driver,
        "INSERT OR IGNORE INTO native_notes (id, lang, notetype_id, data, key, origin, created_at)",
        7,
        add.notes.map((n) => [
          n.id,
          e.lang,
          n.notetypeId,
          JSON.stringify(n),
          n.key ?? null,
          e.origin,
          ctx.createdAt,
        ]),
      );
      // Cards whose id is already held stay, and an import gives them its new answers.
      const ids = add.cards.map((c) => c.id);
      const held = new Set<number>();
      for (let i = 0; i < ids.length; i += 500) {
        const rows = await driver.exec(
          "SELECT id FROM native_cards WHERE id IN (SELECT value FROM json_each(?))",
          [JSON.stringify(ids.slice(i, i + 500))],
        );
        for (const r of rows) held.add(Number(r["id"]));
      }
      await heldAnswers(driver, ctx, add, held);
      const fresh = add.cards.filter((c) => !held.has(c.id));
      const freshIds = new Set(fresh.map((c) => c.id));
      const reviews = (add.reviews ?? []).filter((r) => freshIds.has(r.cardId));
      const answers = byCard(reviews);
      const inAnki = (c: NativeCard) =>
        firstInAnki(ctx.createdAt, importedHold(c, answers.get(c.id) ?? []));
      await insertMany(
        driver,
        "INSERT INTO native_cards (id, lang, note_id, ord, deck, schedule, due, suspended, position, in_anki)",
        10,
        fresh.map((c) => [
          c.id,
          e.lang,
          c.noteId,
          c.ord,
          c.deck,
          c.schedule ? JSON.stringify(c.schedule) : null,
          c.schedule ? c.schedule.due : null,
          c.suspended ? 1 : 0,
          c.position,
          e.origin === "vuurtoren" ? null : inAnki(c),
        ]),
      );
      await insertMany(
        driver,
        "INSERT OR IGNORE INTO native_reviews (id, lang, card_id, at, rating, kind, duration_ms, source, previous)",
        9,
        reviews.map((r, i) => [
          `${ctx.id}:${i}`,
          e.lang,
          r.cardId,
          r.at,
          r.rating,
          r.kind,
          r.durationMs,
          e.origin,
          null,
        ]),
      );
      await insertMany(
        driver,
        "INSERT OR REPLACE INTO native_media (lang, name, blob_id)",
        3,
        Object.entries(e.media ?? {}).map(([name, blob]) => [e.lang, name, blob]),
      );
      return;
    }
    case "NativeDeckOptionsSet": {
      const rows = await driver.exec(
        "SELECT updated_hlc FROM native_decks WHERE lang = ? AND name = ?",
        [e.lang, e.deck],
      );
      const prev = rows[0]?.["updated_hlc"];
      if (typeof prev === "string" && compareHlc(prev, ctx.hlc) >= 0) return;
      await driver.exec(
        "INSERT OR REPLACE INTO native_decks (lang, name, options, updated_hlc) VALUES (?,?,?,?)",
        [e.lang, e.deck, JSON.stringify(e.options), ctx.hlc],
      );
      return;
    }
    case "CardReviewed": {
      const rows = await driver.exec(MERGED_CARD, [e.lang, e.lang, e.cardId, e.cardId]);
      const row = rows[0];
      if (!row) return;
      const current = row["schedule"] === null ? undefined : json<CardSchedule>(row["schedule"]);
      const cardId = Number(row["id"]);
      if (e.corrects !== undefined) {
        await correctReview(driver, e, e.corrects, cardId, current);
        return;
      }
      const merged = row["merged"] === 1;
      if (merged && (await hasAnswer(driver, cardId, e))) return;
      // Given before the merged card's last answer: it counts, and the date stays.
      const older = merged && current !== undefined && e.at < current.lastReview;
      let schedule = older ? current : e.schedule;
      if (!older && !sameSchedule(current, e.previous)) {
        // Answered on another device in the meantime (sync): this answer applies to the card
        // as it is now, so both answers count. The result comes from this app's scheduler
        // whenever the log is replayed; devices on app versions whose FSRS differs could
        // disagree slightly on such a card until its next answer.
        const options = (await deckOptions(driver, e.lang)).get(String(row["deck"]));
        const params = (await paramsOf(driver, e.lang))?.params ?? DEFAULT_FSRS_PARAMS;
        const again = answerCard(
          current,
          e.rating,
          e.at,
          { options: options ?? DEFAULT_DECK_OPTIONS, params, fuzz: false },
          e.notBefore,
        );
        schedule = cardNotBefore(again, e.notBefore);
      }
      await setSchedule(driver, cardId, schedule);
      const off =
        row["suspended"] === 1
          ? answeredOnHold(row["in_anki"] === null ? null : String(row["in_anki"]))
          : undefined;
      if (off !== undefined)
        await driver.exec("UPDATE native_cards SET suspended = 0, in_anki = ? WHERE id = ?", [
          off,
          cardId,
        ]);
      await driver.exec(
        "INSERT OR REPLACE INTO native_reviews (id, lang, card_id, at, rating, kind, duration_ms, source, previous, not_before) VALUES (?,?,?,?,?,?,?,?,?,?)",
        [
          ctx.id,
          e.lang,
          cardId,
          e.at,
          e.rating,
          current ? REVIEW_KIND[current.state as 1 | 2 | 3] : "learn",
          Math.max(0, Math.round(e.durationMs)),
          e.via ?? "vuurtoren",
          older ? BEFORE_MERGE.studied : current ? JSON.stringify(current) : null,
          e.notBefore ?? null,
        ],
      );
      return e.via ? undefined : { lang: e.lang, at: e.at, reviews: 1 };
    }
    case "CardReviewUndone": {
      const card = (await driver.exec(MERGED_CARD, [e.lang, e.lang, e.cardId, e.cardId]))[0];
      const cardId = card ? Number(card["id"]) : e.cardId;
      const rows = await driver.exec(
        `SELECT rowid AS seq, lang, at, previous FROM native_reviews
          WHERE id = ? AND card_id = ? AND source = 'vuurtoren'`,
        [e.reviewId, cardId],
      );
      const row = rows[0];
      if (!row) return;
      const undone = { lang: String(row["lang"]), at: Number(row["at"]), reviews: -1 as const };
      const before = row["previous"];
      if (before === BEFORE_MERGE.studied || before === BEFORE_MERGE.fresh) {
        await undoOnMerged(driver, e.lang, cardId, e.reviewId);
        return undone;
      }
      await driver.exec("DELETE FROM native_reviews WHERE id = ?", [e.reviewId]);
      // Answers applied after this one (from another device, merged) still count: the card is
      // replayed from the schedule before the undone answer through each of them, in order.
      // Rows are inserted in the order events apply, which is clock order on every device.
      const later = await answersAfter(driver, cardId, Number(row["seq"]));
      const schedule = await replayAnswers(
        driver,
        e.lang,
        cardId,
        before === null ? undefined : json<CardSchedule>(before),
        later,
      );
      await setSchedule(driver, cardId, schedule ?? null);
      return undone;
    }
    case "NativeCardsChanged": {
      const params = e.params
        ? ((await paramsOf(driver, e.lang))?.params ?? DEFAULT_FSRS_PARAMS)
        : null;
      const paramsInUse = !!e.params && JSON.stringify(e.params) === JSON.stringify(params);
      await changeCards(
        driver,
        await mergedChanges(driver, e),
        paramsInUse,
        e.reason,
        e.reason === "known" && e.notSooner === true,
        { at: ctx.createdAt, asked: e.again === true },
      );
      return;
    }
    case "FsrsParamsSet": {
      const record: FsrsParamsRecord = {
        params: e.params,
        reviews: e.reviews,
        at: ctx.createdAt,
        ...(e.historySize !== undefined ? { historySize: e.historySize } : {}),
        ...(e.logLoss !== undefined ? { logLoss: e.logLoss } : {}),
        ...(e.rmse !== undefined ? { rmse: e.rmse } : {}),
        ...(e.previousLogLoss !== undefined ? { previousLogLoss: e.previousLogLoss } : {}),
        ...(e.previousRmse !== undefined ? { previousRmse: e.previousRmse } : {}),
      };
      await driver.exec("INSERT OR REPLACE INTO fsrs_params (lang, data) VALUES (?,?)", [
        e.lang,
        JSON.stringify(record),
      ]);
      return;
    }
  }
}

function toCard(r: Row): NativeCard {
  const card: NativeCard = {
    id: Number(r["id"]),
    noteId: Number(r["note_id"]),
    ord: Number(r["ord"]),
    deck: String(r["deck"]),
    position: Number(r["position"]),
  };
  if (r["schedule"] !== null && r["schedule"] !== undefined) {
    card.schedule = json<CardSchedule>(r["schedule"]);
  }
  if (r["suspended"] === 1) card.suspended = true;
  return card;
}

/** Cards with notes and note types, in the given card order. */
async function views(
  driver: SqlDriver,
  lang: string,
  cards: NativeCard[],
  options: Map<string, DeckOptions>,
): Promise<NativeCardView[]> {
  if (cards.length === 0) return [];
  const noteIds = [...new Set(cards.map((c) => c.noteId))];
  const notes = new Map<number, NativeNote>();
  const origins = new Map<number, string>();
  for (const r of await driver.exec(
    "SELECT id, data, origin FROM native_notes WHERE lang = ? AND id IN (SELECT value FROM json_each(?))",
    [lang, JSON.stringify(noteIds)],
  )) {
    notes.set(Number(r["id"]), json<NativeNote>(r["data"]));
    origins.set(Number(r["id"]), String(r["origin"]));
  }
  const typeIds = [...new Set([...notes.values()].map((n) => n.notetypeId))];
  const types = new Map<string, NativeNotetype>();
  for (const r of await driver.exec(
    "SELECT id, data FROM native_notetypes WHERE id IN (SELECT value FROM json_each(?))",
    [JSON.stringify(typeIds)],
  )) {
    types.set(String(r["id"]), json<NativeNotetype>(r["data"]));
  }
  return cards.flatMap((card) => {
    const note = notes.get(card.noteId);
    const notetype = note ? types.get(note.notetypeId) : undefined;
    if (!note || !notetype) return [];
    return [
      {
        card,
        note,
        notetype,
        origin: origins.get(card.noteId) ?? "vuurtoren",
        options: options.get(card.deck) ?? DEFAULT_DECK_OPTIONS,
      },
    ];
  });
}

function dueText(due: number, now: number): string {
  const days = studyDaysBetween(now, due);
  if (days <= 0) return "due today";
  return days === 1 ? "due tomorrow" : `due in ${days} days`;
}

const CARD_TYPE = { 1: "learning", 2: "review", 3: "relearning" } as const;

/** What the queue needs of a card to choose it: no schedule JSON, no fields. */
interface QueueRow {
  id: number;
  noteId: number;
  /** FSRS state, null for a new card. */
  state: number | null;
  key: string | null;
  position: number;
  /** Due time, null for a new card. */
  due: number | null;
}

const QUEUE_COLUMNS =
  "c.id, c.note_id, json_extract(c.schedule, '$.state'), n.key, c.position, c.due";
const QUEUE_FROM =
  "FROM native_cards c LEFT JOIN native_notes n ON n.id = c.note_id AND n.lang = c.lang";

/** The rows of `QUEUE_COLUMNS` in the order `order`, for the cards `where` picks. */
async function queueRows(
  driver: SqlDriver,
  order: string,
  where: string,
  params: readonly SqlValue[],
): Promise<QueueRow[]> {
  const rows = (await packedRows(
    driver,
    QUEUE_COLUMNS,
    order,
    `${QUEUE_FROM} WHERE ${where}`,
    params,
  )) as [number, number, number | null, string | null, number, number | null][];
  return rows.map(([id, noteId, state, key, position, due]) => ({
    id,
    noteId,
    state,
    key,
    position,
    due,
  }));
}

/**
 * Which cards are in today's queue, in order (the ids only): (re)learning cards whose step is due,
 * then review cards due today, then each deck's new cards within its daily limit, with related
 * cards apart. As in Anki, a review card is due for the whole day it falls on (the study day
 * starts at 4:00), not from the minute it was answered on an earlier day, and a learning card
 * comes before the reviews as soon as its step is due, so a word answered Again comes back after
 * its minute instead of after all of today's reviews. Both the queue
 * and its counts (the Words badge) come from here, so they always agree.
 */
async function queuePlan(
  driver: SqlDriver,
  lang: string,
  now: number,
  dayStart: number,
  forDay = false,
): Promise<{
  learnIds: number[];
  reviewIds: number[];
  dueIds: number[];
  freshIds: number[];
}> {
  const dueRows = await queueRows(
    driver,
    "json_extract(c.schedule, '$.state') = 2, c.due, c.id",
    `c.lang = ? AND c.suspended = 0 AND c.schedule IS NOT NULL
       AND (c.due <= ? OR (json_extract(c.schedule, '$.state') = 2 AND c.due < ?))`,
    [lang, forDay ? nextStudyDayStart(dayStart) - 1 : now, nextStudyDayStart(dayStart)],
  );
  // Every card never answered, whatever its deck's stored new per day says. The day's plan holds
  // due cards only: its new words come from the learner's stop.
  const fresh = forDay
    ? []
    : await queueRows(
        driver,
        "c.position, c.id",
        "c.lang = ? AND c.suspended = 0 AND c.schedule IS NULL",
        [lang],
      );
  // Related cards apart: after one card of a note (or of the same word) was answered today,
  // its other new and review cards wait for another day. Learning steps go on.
  const answered = new Set<number>();
  const busy = new Set<string>();
  for (const r of await driver.exec(
    `SELECT DISTINCT r.card_id AS card, c.note_id AS note, n.key AS key
       FROM native_reviews r JOIN native_cards c ON c.id = r.card_id
       JOIN native_notes n ON n.id = c.note_id
      WHERE r.lang = ? AND r.at >= ? AND r.rating > 0`,
    [lang, dayStart],
  )) {
    answered.add(Number(r["card"]));
    busy.add(`n${String(r["note"])}`);
    if (r["key"] !== null) busy.add(`k${String(r["key"])}`);
  }
  const apart = (list: QueueRow[]) =>
    list
      .filter((c) => {
        if (forDay && answered.has(c.id)) return false;
        if (c.state !== null && c.state !== 2) return true;
        if (answered.has(c.id)) return true;
        const tags = [`n${c.noteId}`];
        if (c.key) tags.push(`k${c.key}`);
        if (tags.some((t) => busy.has(t))) return false;
        // Related cards wait for another study day.
        for (const t of tags) busy.add(t);
        return true;
      })
      .map((c) => c.id);
  const learnIds = apart(dueRows.filter((c) => c.state !== 2));
  // Reviews by the day they fell due (the most overdue first), shuffled within a day the same way
  // all day long, so the queue stays put between answers (Anki: "due date, then random").
  const dayOf = (c: QueueRow) => Math.floor(((c.due ?? 0) - dayStart) / DAY_MS);
  const shuffled = dueRows
    .filter((c) => c.state === 2)
    .sort((a, b) => dayOf(a) - dayOf(b) || dayHash(a.id, dayStart) - dayHash(b.id, dayStart));
  const reviewIds = apart(shuffled);
  return {
    learnIds,
    reviewIds,
    dueIds: [...learnIds, ...reviewIds],
    freshIds: apart(fresh),
  };
}

/** A number from a card id and the day, the same all day: the order of a day's reviews. */
function dayHash(id: number, day: number): number {
  let h = Math.imul(id ^ Math.floor(day / DAY_MS), 2654435761);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  return (h ^ (h >>> 13)) >>> 0;
}

/**
 * New cards spread evenly through the reviews, as Anki does by default ("mix with reviews"):
 * with 100 reviews and 20 new cards, a new card about every sixth card.
 */
export function mixIn<T>(reviews: readonly T[], fresh: readonly T[]): T[] {
  if (fresh.length === 0) return [...reviews];
  if (reviews.length === 0) return [...fresh];
  const out: T[] = [];
  const total = reviews.length + fresh.length;
  let r = 0;
  let f = 0;
  for (let i = 0; i < total; i++) {
    // Put the next new card where its even share says it belongs.
    const wantNew =
      f < fresh.length &&
      (r >= reviews.length || (f + 1) / (fresh.length + 1) <= (i + 1) / (total + 1));
    if (wantNew) out.push(fresh[f++]!);
    else out.push(reviews[r++]!);
  }
  return out;
}

/**
 * Cards beyond today's queue (custom study): new cards past the daily limits by position (words
 * added while reading first, then the starter words by frequency rank, across levels); or learned
 * cards not answered today, the earliest due first, so overdue ones lead.
 */
async function extraIds(
  driver: SqlDriver,
  lang: string,
  dayStart: number,
  extra: QueueExtra,
): Promise<number[]> {
  if (extra.kind === "due" || extra.ids) return [...(extra.ids ?? [])];
  const rows =
    extra.kind === "new"
      ? await driver.exec(
          `SELECT id FROM native_cards
            WHERE lang = ? AND suspended = 0 AND schedule IS NULL
            ORDER BY position, id LIMIT ?`,
          [lang, extra.count + 200],
        )
      : await driver.exec(
          `SELECT c.id AS id FROM native_cards c
            WHERE c.lang = ? AND c.suspended = 0 AND c.schedule IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM native_reviews r
                               WHERE r.card_id = c.id AND r.at >= ? AND r.rating > 0)
            ORDER BY c.due, c.id LIMIT ?`,
          [lang, dayStart, extra.count],
        );
  return rows.map((r) => Number(r["id"]));
}

/** When the next card not due yet becomes due (a learning step, tomorrow's reviews), or null. */
async function nextDue(driver: SqlDriver, lang: string, now: number): Promise<number | null> {
  const [r] = await driver.exec(
    `SELECT min(due) AS due FROM native_cards
      WHERE lang = ? AND suspended = 0 AND schedule IS NOT NULL AND due > ?
        AND (json_extract(schedule, '$.state') != 2 OR due >= ?)`,
    [lang, now, nextStudyDayStart(now)],
  );
  const due = r?.["due"];
  return due === null || due === undefined ? null : Number(due);
}

/** When a plan of a later day has a card again, or null without a card that was ever answered. */
async function nextPlanned(driver: SqlDriver, lang: string, now: number): Promise<number | null> {
  const [r] = await driver.exec(
    `SELECT min(max(due, ?)) AS due FROM native_cards
      WHERE lang = ? AND suspended = 0 AND schedule IS NOT NULL`,
    [nextStudyDayStart(now), lang],
  );
  const due = r?.["due"];
  return due === null || due === undefined ? null : Number(due);
}

const learnAheadUntil = (now: number) => Math.min(now + LEARN_AHEAD_MS, nextStudyDayStart(now) - 1);

type StepCard = NativeCard & { schedule: CardSchedule };

/**
 * The cards in a learning or relearning step of the study day that starts at `dayStart`, the step
 * that ends first in front. The answer was given here, on any device: an answer from Anki makes no
 * step, and a card that 0.5.3 moved to the next day is due with that day.
 */
async function stepsOfDay(
  driver: SqlDriver,
  lang: string,
  dayStart: number,
  dayEnd: number,
): Promise<StepCard[]> {
  // A step ends after its answer, so only the cards due within the day are read.
  const rows = await driver.exec(
    `SELECT c.* FROM native_cards c
      WHERE c.lang = ?1 AND c.due > ?2 AND c.due < ?3 AND c.suspended = 0
        AND json_extract(c.schedule, '$.state') IN (1, 3)
        AND json_extract(c.schedule, '$.lastReview') >= ?2
        AND EXISTS (SELECT 1 FROM native_reviews r
                     WHERE r.card_id = c.id AND r.at >= ?2 AND r.rating > 0
                       AND r.source NOT IN ('apkg', 'anki'))
      ORDER BY c.due, c.id`,
    [lang, dayStart, dayEnd],
  );
  return rows.map(toCard).filter((c): c is StepCard => c.schedule !== undefined);
}

/** The card that got the last answer of the day. */
async function lastAnswered(
  driver: SqlDriver,
  lang: string,
  dayStart: number,
): Promise<number | null> {
  const [r] = await driver.exec(
    `SELECT card_id FROM native_reviews WHERE lang = ? AND at >= ? AND rating > 0
      ORDER BY at DESC, rowid DESC LIMIT 1`,
    [lang, dayStart],
  );
  return r ? Number(r["card_id"]) : null;
}

async function waitingCount(
  driver: SqlDriver,
  lang: string,
  now: number,
  included: number[] = [],
): Promise<number> {
  const [row] = await driver.exec(
    `SELECT count(*) AS n FROM native_cards
      WHERE lang = ? AND suspended = 0 AND schedule IS NOT NULL
        AND due > ? AND due <= ? AND json_extract(schedule, '$.state') IN (1, 3)
        AND id NOT IN (SELECT value FROM json_each(?))`,
    [lang, now, learnAheadUntil(now), JSON.stringify(included)],
  );
  return Number(row?.["n"] ?? 0);
}

/** The parts of a schedule in the order `scheduleFrom` takes them. */
const SCHEDULE_PARTS = [
  "due",
  "stability",
  "difficulty",
  "scheduledDays",
  "learningSteps",
  "reps",
  "lapses",
  "state",
  "lastReview",
] as const satisfies readonly (keyof CardSchedule)[];
const SCHEDULE_PATHS = SCHEDULE_PARTS.map((part) => `'$.${part}'`).join(", ");

/** A schedule that came as its numbers only: with their names, thousands of them are twice as long. */
const scheduleFrom = (parts: readonly number[]): CardSchedule =>
  Object.fromEntries(SCHEDULE_PARTS.map((part, i) => [part, parts[i]])) as unknown as CardSchedule;

export function nativeQueries(driver: SqlDriver) {
  return {
    async nativeDecks(lang: string, now: number): Promise<NativeDeckSummary[]> {
      const options = await deckOptions(driver, lang);
      const rows = await driver.exec(
        `SELECT deck,
                count(*) AS total,
                sum(schedule IS NULL) AS fresh,
                sum(schedule IS NOT NULL AND suspended = 0 AND (due <= ?
                    OR (json_extract(schedule, '$.state') = 2 AND due < ?))) AS due,
                sum(suspended) AS suspended
           FROM native_cards WHERE lang = ? GROUP BY deck`,
        [now, nextStudyDayStart(now), lang],
      );
      const byName = new Map(rows.map((r) => [String(r["deck"]), r]));
      const names = [...new Set([...options.keys(), ...byName.keys()])].sort();
      return names.map((name) => {
        const r = byName.get(name);
        return {
          name,
          options: options.get(name) ?? DEFAULT_DECK_OPTIONS,
          total: Number(r?.["total"] ?? 0),
          fresh: Number(r?.["fresh"] ?? 0),
          due: Number(r?.["due"] ?? 0),
          suspended: Number(r?.["suspended"] ?? 0),
        };
      });
    },

    async nativeQueue(
      lang: string,
      now: number,
      dayStart: number,
      limit: number,
      extra?: QueueExtra,
    ): Promise<NativeQueue> {
      const options = await deckOptions(driver, lang);
      const { learnIds, reviewIds, dueIds, freshIds } = await queuePlan(
        driver,
        lang,
        now,
        dayStart,
      );
      const today = new Set([...dueIds, ...freshIds]);
      const more =
        extra && extra.count > 0
          ? (await extraIds(driver, lang, dayStart, extra))
              .filter((id) => !today.has(id))
              .slice(0, extra.count)
          : [];
      const planned = [...learnIds, ...mixIn(reviewIds, freshIds), ...more];
      const ids = planned.slice(0, Math.max(0, limit));
      let remaining = planned.length;
      let waiting = 0;
      let cards: NativeCard[];
      if (ids.length === 0 && limit > 0) {
        // Nothing else today: learning cards due within the next minutes come forward.
        const rows = await driver.exec(
          `SELECT *, count(*) OVER () AS remaining FROM native_cards
              WHERE lang = ? AND suspended = 0 AND schedule IS NOT NULL AND due <= ?
                AND json_extract(schedule, '$.state') IN (1, 3)
              ORDER BY due, id LIMIT ?`,
          [lang, learnAheadUntil(now), limit],
        );
        remaining = Number(rows[0]?.["remaining"] ?? 0);
        cards = rows.map(toCard);
      } else {
        waiting = await waitingCount(driver, lang, now, more);
        const byId = new Map<number, NativeCard>();
        if (ids.length > 0) {
          for (const r of await driver.exec(
            "SELECT * FROM native_cards WHERE lang = ? AND id IN (SELECT value FROM json_each(?))",
            [lang, JSON.stringify(ids)],
          )) {
            const c = toCard(r);
            byId.set(c.id, c);
          }
        }
        cards = ids.flatMap((id) => byId.get(id) ?? []);
      }
      return {
        cards: await views(driver, lang, cards, options),
        remaining,
        waiting,
        due: dueIds.length,
        fresh: freshIds.length,
        nextDue: await nextDue(driver, lang, now),
      };
    },

    async nativeQueueCounts(
      lang: string,
      now: number,
      dayStart: number,
    ): Promise<NativeQueueCounts> {
      const { dueIds, freshIds } = await queuePlan(driver, lang, now, dayStart);
      return {
        due: dueIds.length,
        fresh: freshIds.length,
        waiting: await waitingCount(driver, lang, now),
        nextDue: await nextDue(driver, lang, now),
      };
    },

    async nativeDayPlan(lang: string, now: number, dayStart: number): Promise<NativeDayPlan> {
      const { learnIds, reviewIds } = await queuePlan(driver, lang, now, dayStart, true);
      return { ids: [...learnIds, ...reviewIds] };
    },

    async nativeFresh(lang: string) {
      const rows = (await packedRows(
        driver,
        "c.id, n.key, c.deck, c.position",
        "c.position, c.id",
        `FROM native_cards c LEFT JOIN native_notes n ON n.id = c.note_id
          WHERE c.lang = ? AND c.suspended = 0 AND c.schedule IS NULL`,
        [lang],
      )) as [number, string | null, string, number][];
      return rows.map(([id, key, deck, position]) => ({ id, key, deck, position }));
    },

    nativeWordsNow: (lang: string) => wordsNow(driver, lang),

    async nativeCardNow(lang: string, cardId: number): Promise<number> {
      return (await cardsNow(driver, lang)).get(cardId) ?? cardId;
    },

    async nativeCardFacts(lang: string, ids?: readonly number[]): Promise<NativeCardFacts[]> {
      if (ids?.length === 0) return [];
      const read = (schedule: string, ids?: readonly number[]) =>
        packedRows(
          driver,
          `c.id, n.key, c.deck, c.suspended, ${schedule}`,
          "c.id",
          `FROM native_cards c LEFT JOIN native_notes n ON n.id = c.note_id
          WHERE c.lang = ? AND ${
            ids ? "c.id IN (SELECT value FROM json_each(?))" : "c.schedule IS NOT NULL"
          }`,
          ids ? [lang, JSON.stringify(ids)] : [lang],
        );
      const facts = (row: unknown[], schedule: CardSchedule | null): NativeCardFacts => {
        const [id, key, deck, suspended] = row as [number, string | null, string, number];
        return { id, key, deck, suspended: suspended === 1, ...(schedule ? { schedule } : {}) };
      };
      const rows = await read(`json_extract(c.schedule, ${SCHEDULE_PATHS})`, ids);
      // Only a schedule of another make lacks a part. It comes as it is.
      const odd = rows.filter((r) => (r[4] as (number | null)[] | null)?.includes(null));
      const asIs = new Map(
        odd.length === 0
          ? []
          : (
              await read(
                "json(c.schedule)",
                odd.map((r) => r[0] as number),
              )
            ).map((r) => [r[0], r[4] as CardSchedule] as const),
      );
      return rows.map((r) => {
        const parts = r[4] as number[] | null;
        return facts(r, asIs.get(r[0]) ?? (parts && scheduleFrom(parts)));
      });
    },

    async nativePlannedQueue(
      lang: string,
      now: number,
      dayStart: number,
      plan: NativeDayPlan,
      limit: number,
      retries: readonly number[] = [],
      extra?: QueueExtra,
      { hold = false, ownSteps = false }: { hold?: boolean; ownSteps?: boolean } = {},
    ): Promise<NativePlannedQueue> {
      const more =
        extra && extra.count > 0
          ? (await extraIds(driver, lang, dayStart, extra)).slice(0, extra.count)
          : [];
      const ids = [...new Set([...plan.ids, ...more, ...retries])];
      // The cards without an answer today. The answered ones come back by their step alone.
      const available = new Map<number, NativeCard>();
      for (const row of ids.length
        ? await driver.exec(
            `SELECT c.* FROM native_cards c WHERE c.lang = ? AND c.suspended = 0
                AND c.id IN (SELECT value FROM json_each(?))
                AND NOT EXISTS (SELECT 1 FROM native_reviews r
                                 WHERE r.card_id = c.id AND r.at >= ? AND r.rating > 0)`,
            [lang, JSON.stringify(ids), dayStart],
          )
        : [])
        available.set(Number(row["id"]), toCard(row));
      const planned = plan.ids.flatMap((id) => available.get(id) ?? []);
      const plannedIds = new Set(plan.ids);
      // A card whose answer was taken back is asked again, also when no list has it.
      const optional = [...new Set([...retries, ...more])]
        .filter((id) => !plannedIds.has(id))
        .flatMap((id) => available.get(id) ?? []);

      const own = new Set([...more, ...(extra?.ids ?? []), ...retries]);
      // The day ends where the person is now, as it does for an answer: the list can be from
      // another time zone.
      const inStep = await stepsOfDay(driver, lang, dayStart, nextStudyDayStart(now));
      const steps = inStep.filter(({ id }) => !ownSteps || own.has(id));
      const ready = steps.filter((c) => c.schedule.due <= now);
      const later = steps.filter((c) => c.schedule.due > now);
      const soon = later.filter((c) => c.schedule.due <= learnAheadUntil(now));
      // With nothing else left the waiting cards come early.
      const early = !hold && planned.length + optional.length === 0 ? soon : [];
      if (ready.length === 0 && early.length > 1) {
        // As in Anki, the card just answered lets the next one go first.
        const [first, second] = early as [StepCard, StepCard];
        if (first.id === (await lastAnswered(driver, lang, dayStart)))
          early.splice(0, 2, second, first);
      }
      const cards = [...ready, ...early, ...planned, ...optional];
      const fresh = planned.filter((card) => !card.schedule).length;
      return {
        cards:
          limit > 0
            ? await views(driver, lang, cards.slice(0, limit), await deckOptions(driver, lang))
            : [],
        remaining: cards.length,
        due: planned.length - fresh,
        fresh,
        waiting: soon.length - early.length,
        steps: ready.length + soon.length,
        // With nothing left here, the next card comes with a later study day at the earliest.
        nextDue:
          later[0]?.schedule.due ?? (cards.length ? null : await nextPlanned(driver, lang, now)),
      };
    },

    async nativeDueCounts(lang: string, from: number, days: number): Promise<number[]> {
      const out = Array.from({ length: Math.max(0, days) }, () => 0);
      for (const r of await driver.exec(
        `SELECT CAST((due - ?) / ? AS INTEGER) AS d, count(*) AS n FROM native_cards
          WHERE lang = ? AND suspended = 0 AND schedule IS NOT NULL AND due >= ? AND due < ?
            AND (json_extract(schedule, '$.state') = 2 OR due >= ?)
          GROUP BY d`,
        [from, DAY_MS, lang, from, from + days * DAY_MS, nextStudyDayStart(from)],
      )) {
        const d = Number(r["d"]);
        if (d >= 0 && d < out.length) out[d] = Number(r["n"]);
      }
      return out;
    },

    async nativeDueTomorrow(lang: string, now: number): Promise<number> {
      // A study day has 23 or 25 hours when the clock changes: its ends, not blocks of 24 hours.
      const from = nextStudyDayStart(now);
      const [r] = await driver.exec(
        `SELECT count(*) AS n FROM native_cards
          WHERE lang = ? AND suspended = 0 AND schedule IS NOT NULL AND due >= ? AND due < ?`,
        [lang, from, nextStudyDayStart(from)],
      );
      // A card in a step of today comes tomorrow if the person stops now.
      const steps = await stepsOfDay(driver, lang, studyDayStart(now), from);
      return Number(r?.["n"] ?? 0) + steps.length;
    },

    async nativeDueKeys(
      lang: string,
      now: number,
      limit: number,
    ): Promise<{ key: string; due: number }[]> {
      return (
        await driver.exec(
          `SELECT n.key AS key, min(c.due) AS due FROM native_cards c
             JOIN native_notes n ON n.id = c.note_id
            WHERE c.lang = ? AND c.suspended = 0 AND c.schedule IS NOT NULL AND c.due <= ?
              AND n.key IS NOT NULL
            GROUP BY n.key ORDER BY due, n.key LIMIT ?`,
          [lang, now, Math.max(0, Math.floor(limit))],
        )
      ).map((r) => ({ key: String(r["key"]), due: Number(r["due"]) }));
    },

    async nativeCardReviews(lang: string, cardIds: number[]): Promise<PastReview[]> {
      if (cardIds.length === 0) return [];
      return (
        await driver.exec(
          `SELECT card_id, at, rating, kind, duration_ms, not_before, previous FROM native_reviews
            WHERE lang = ? AND card_id IN (SELECT value FROM json_each(?)) ORDER BY at, id`,
          [lang, JSON.stringify(cardIds)],
        )
      ).map(pastReview);
    },

    async nativeLastReview(
      lang: string,
    ): Promise<{ cardId: number; reviewId: string; at: number } | null> {
      // This device's newest answer on the review screen, and only while it is still its card's
      // latest: an answer another device gave after it is never taken back from here.
      const r = (
        await driver.exec(
          `SELECT r.id, r.card_id, r.at,
                  EXISTS (SELECT 1 FROM native_reviews o
                           WHERE o.card_id = r.card_id AND o.rowid > r.rowid) AS answered_since
             FROM native_reviews r JOIN events e ON e.id = r.id
            WHERE r.lang = ? AND r.source = 'vuurtoren'
              AND e.device_id = (SELECT json_extract(value, '$') FROM meta WHERE key = 'device_id')
            ORDER BY r.at DESC, r.id DESC LIMIT 1`,
          [lang],
        )
      )[0];
      return r && Number(r["answered_since"]) === 0
        ? { cardId: Number(r["card_id"]), reviewId: String(r["id"]), at: Number(r["at"]) }
        : null;
    },

    async nativeReviewAt(lang: string, cardId: number, at: number): Promise<string | null> {
      const [r] = await driver.exec(
        "SELECT id FROM native_reviews WHERE card_id IN (?, ?) AND at = ? AND lang = ?",
        [cardId, (await cardsNow(driver, lang)).get(cardId) ?? cardId, at, lang],
      );
      return r ? String(r["id"]) : null;
    },

    async nativeCard(lang: string, cardId: number): Promise<NativeCardView | null> {
      const rows = await driver.exec("SELECT * FROM native_cards WHERE lang = ? AND id = ?", [
        lang,
        cardId,
      ]);
      if (!rows[0]) return null;
      const [view] = await views(driver, lang, [toCard(rows[0])], await deckOptions(driver, lang));
      const again = rows[0]["again_at"];
      return view ? { ...view, ...(again === null ? {} : { again: Number(again) }) } : null;
    },

    async nativeReviews(lang: string): Promise<CardReview[]> {
      return (
        await driver.exec(
          "SELECT card_id, at, rating, kind, duration_ms, not_before FROM native_reviews WHERE lang = ? ORDER BY at, id",
          [lang],
        )
      ).map((r) => ({
        cardId: Number(r["card_id"]),
        at: Number(r["at"]),
        rating: Number(r["rating"]) as CardReview["rating"],
        kind: String(r["kind"]) as CardReview["kind"],
        durationMs: Number(r["duration_ms"]),
        ...(r["not_before"] === null ? {} : { notBefore: Number(r["not_before"]) }),
      }));
    },

    async nativeStats(lang: string) {
      const one = async (sql: string) => Number((await driver.exec(sql, [lang]))[0]?.["n"] ?? 0);
      return {
        notes: await one("SELECT count(*) AS n FROM native_notes WHERE lang = ?"),
        cards: await one("SELECT count(*) AS n FROM native_cards WHERE lang = ?"),
        reviews: await one("SELECT count(*) AS n FROM native_reviews WHERE lang = ?"),
      };
    },

    nativeMerged: (lang: string) => mergedInto(driver, lang),

    nativeHolds: (lang: string) => holdsOf(driver, lang),

    async nativeNotesMark(lang: string) {
      const r = (
        await driver.exec(
          "SELECT count(*) AS n, coalesce(max(id), 0) AS m FROM native_notes WHERE lang = ?",
          [lang],
        )
      )[0];
      return { count: Number(r?.["n"] ?? 0), maxId: Number(r?.["m"] ?? 0) };
    },

    async nativeReverse(lang: string): Promise<NativeReverse> {
      // Words of Vuurtoren's own type learned one way (their first card answered) and without
      // an English → Dutch card yet; and the English → Dutch cards there are.
      const missing = await driver.exec(
        `SELECT n.data, c.id AS card, c.deck, c.position
           FROM native_notes n JOIN native_cards c ON c.note_id = n.id AND c.ord = 0
          WHERE n.lang = ? AND n.notetype_id = 'vuurtoren-word' AND c.schedule IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM native_cards r WHERE r.note_id = n.id AND r.ord = 1)`,
        [lang],
      );
      const cards = await driver.exec(
        `SELECT c.id, c.suspended, c.held FROM native_cards c JOIN native_notes n ON n.id = c.note_id
          WHERE c.lang = ? AND c.ord = 1 AND n.notetype_id = 'vuurtoren-word'`,
        [lang],
      );
      return {
        missing: missing.map((r) => ({
          note: json<NativeNote>(r["data"]),
          cardId: Number(r["card"]),
          deck: String(r["deck"]),
          position: Number(r["position"]),
        })),
        cards: cards.map((r) => ({
          id: Number(r["id"]),
          suspended: r["suspended"] === 1,
          ...(r["suspended"] === 1 && r["held"] === 1 ? { held: true as const } : {}),
        })),
      };
    },

    async nativeWordNotes(lang: string): Promise<NativeWordNote[]> {
      const rows = await driver.exec(
        `SELECT n.id, n.data, n.origin,
                (SELECT count(*) FROM native_reviews r JOIN native_cards c ON c.id = r.card_id
                  WHERE c.note_id = n.id) AS reviews
           FROM native_notes n
          WHERE n.lang = ? AND n.key IS NOT NULL
          ORDER BY n.id`,
        [lang],
      );
      return rows.map((r) => ({
        note: json<NativeNote>(r["data"]),
        origin: String(r["origin"]),
        reviews: Number(r["reviews"]),
      }));
    },

    fsrsParams: (lang: string) => paramsOf(driver, lang),

    async nativeUnconverted(lang: string): Promise<{ id: number; key: string }[]> {
      return (
        await driver.exec(
          `SELECT n.id, n.key FROM native_notes n JOIN native_notetypes t ON t.id = n.notetype_id
            WHERE n.lang = ? AND n.key IS NOT NULL AND t.id <> 'vuurtoren-word'
              AND json_extract(t.data, '$.kind') = 'standard'
              AND json_extract(t.data, '$.vocab') IS NOT NULL
              AND (SELECT max(c.ord) FROM native_cards c WHERE c.note_id = n.id) <= 1
            ORDER BY n.id`,
          [lang],
        )
      ).map((r) => ({ id: Number(r["id"]), key: String(r["key"]) }));
    },

    async nativeSameKey(lang: string) {
      return (
        await driver.exec(
          `SELECT id, key, notetype_id FROM native_notes WHERE lang = ? AND key IN
             (SELECT key FROM native_notes WHERE lang = ? AND key IS NOT NULL
               GROUP BY key HAVING count(*) > 1)
            ORDER BY id`,
          [lang, lang],
        )
      ).map((r) => ({
        id: Number(r["id"]),
        key: String(r["key"]),
        ordinary: r["notetype_id"] === "vuurtoren-word",
      }));
    },

    async nativeCollection(
      lang: string,
      decks: string[],
      opts: { reviews?: boolean } = {},
    ): Promise<NativeCollection> {
      const options = await deckOptions(driver, lang);
      const all = decks.length === 0;
      const inDeck = (name: string) =>
        all || decks.some((d) => name === d || name.startsWith(`${d}::`));
      const cards = (
        await driver.exec("SELECT * FROM native_cards WHERE lang = ? ORDER BY id", [lang])
      )
        .map(toCard)
        .filter((c) => inDeck(c.deck));
      const noteIds = new Set(cards.map((c) => c.noteId));
      const notes: NativeNote[] = [];
      for (const r of await driver.exec(
        "SELECT id, data FROM native_notes WHERE lang = ? ORDER BY id",
        [lang],
      )) {
        if (noteIds.has(Number(r["id"]))) notes.push(json<NativeNote>(r["data"]));
      }
      const typeIds = [...new Set(notes.map((n) => n.notetypeId))];
      const notetypes = (
        await driver.exec(
          "SELECT data FROM native_notetypes WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id",
          [JSON.stringify(typeIds)],
        )
      ).map((r) => json<NativeNotetype>(r["data"]));
      const cardIds = new Set(cards.map((c) => c.id));
      const answers =
        opts.reviews === false
          ? []
          : await driver.exec(
              "SELECT card_id, at, rating, kind, duration_ms, not_before FROM native_reviews WHERE lang = ? ORDER BY at, id",
              [lang],
            );
      const reviews = answers
        .filter((r) => cardIds.has(Number(r["card_id"])))
        .map((r) => ({
          cardId: Number(r["card_id"]),
          at: Number(r["at"]),
          rating: Number(r["rating"]) as CardReview["rating"],
          kind: String(r["kind"]) as CardReview["kind"],
          durationMs: Number(r["duration_ms"]),
          ...(r["not_before"] === null ? {} : { notBefore: Number(r["not_before"]) }),
        }));
      const deckNames = [...new Set(cards.map((c) => c.deck))].sort();
      const media = Object.fromEntries(
        (await driver.exec("SELECT name, blob_id FROM native_media WHERE lang = ?", [lang])).map(
          (r) => [String(r["name"]), String(r["blob_id"])],
        ),
      );
      return {
        notetypes,
        decks: deckNames.map((name) => ({
          name,
          options: options.get(name) ?? DEFAULT_DECK_OPTIONS,
        })),
        notes,
        cards,
        reviews,
        media,
      };
    },

    async nativeMedia(lang: string, names: string[]): Promise<Record<string, string>> {
      if (names.length === 0) return {};
      const rows = await driver.exec(
        "SELECT name, blob_id FROM native_media WHERE lang = ? AND name IN (SELECT value FROM json_each(?))",
        [lang, JSON.stringify(names)],
      );
      return Object.fromEntries(rows.map((r) => [String(r["name"]), String(r["blob_id"])]));
    },

    async nativeKeyCards(lang: string, keys: string[], dayStart: number): Promise<NativeKeyCard[]> {
      if (keys.length === 0) return [];
      const options = await deckOptions(driver, lang);
      const moved = await wordsNow(driver, lang);
      /** The word of the card → the names it was asked by. */
      const asked = new Map<string, string[]>();
      for (const key of new Set(keys)) {
        const now = moved.get(key) ?? key;
        asked.set(now, [...(asked.get(now) ?? []), key]);
      }
      const rows = await driver.exec(
        `SELECT c.*, n.key AS word_key,
                EXISTS (SELECT 1 FROM native_reviews r
                         WHERE r.card_id = c.id AND r.at >= ? AND r.rating > 0) AS answered
           FROM native_cards c JOIN native_notes n ON n.id = c.note_id
          WHERE c.lang = ? AND n.key IN (SELECT value FROM json_each(?))
          ORDER BY c.due, c.id`,
        [dayStart, lang, JSON.stringify([...asked.keys()])],
      );
      return rows.flatMap((r) => {
        const card = toCard(r);
        return asked.get(String(r["word_key"]))!.map((key) => ({
          key,
          card,
          options: options.get(card.deck) ?? DEFAULT_DECK_OPTIONS,
          answeredToday: Number(r["answered"]) === 1,
        }));
      });
    },

    async nativeNoteStatus(
      lang: string,
      noteIds: number[],
      now: number,
    ): Promise<NativeNoteStatus[]> {
      if (noteIds.length === 0) return [];
      const rows = await driver.exec(
        `SELECT * FROM native_cards WHERE lang = ? AND note_id IN (SELECT value FROM json_each(?))
          ORDER BY ord, id`,
        [lang, JSON.stringify(noteIds)],
      );
      const byNote = new Map<number, NativeNoteStatus>();
      for (const card of rows.map(toCard)) {
        let note = byNote.get(card.noteId);
        if (!note)
          byNote.set(card.noteId, (note = { noteId: card.noteId, deck: card.deck, cards: [] }));
        const s = card.schedule;
        note.cards.push({
          cardId: card.id,
          type: s ? CARD_TYPE[s.state as 1 | 2 | 3] : "new",
          suspended: card.suspended === true,
          buried: false,
          ...(!s && card.position < 0 ? { front: true } : {}),
          intervalDays: s?.state === 2 ? s.scheduledDays : 0,
          ...(s?.state === 2 ? { dueText: dueText(s.due, now) } : {}),
        });
      }
      return noteIds.flatMap((id) => byNote.get(id) ?? []);
    },
  };
}

/** `sentenceHighlight`: where the note marks its word in `sentence`, [start, end). */
type NativeWordEntry = AnkiWordEntry & Pick<WordInfo, "sentenceHighlight">;
/** Per-word facts from the native cards, plus the notes added in Vuurtoren not yet answered. */
export interface NativeWordFacts {
  entries: Map<string, NativeWordEntry>;
  /** Words added in Vuurtoren whose cards are all new: "learning" until first answered. */
  pending: Map<string, { noteId: number; deck: string }>;
}

/** What the learner model reads of a card's schedule, as one JSON list. */
const SCHEDULE_MEMORY = `json_extract(schedule, '$.state', '$.scheduledDays', '$.due', '$.lastReview',
  '$.stability')`;
type PackedMemory = [CardSchedule["state"], number, number, number, number];
const unpackedMemory = ([
  state,
  scheduledDays,
  due,
  lastReview,
  stability,
]: PackedMemory): Parameters<typeof scheduleMemory>[0] => ({
  state,
  scheduledDays,
  due,
  lastReview,
  stability,
});

/** What the learner model reads of a note, and of a card. */
type WordNote = Pick<
  NativeNote,
  "id" | "key" | "aliases" | "gloss" | "article" | "sentence" | "sentenceTranslation"
> &
  Partial<Pick<NativeNote, "tags" | "fields">>;
interface WordCard {
  noteId: number;
  deck: string;
  schedule?: Parameters<typeof scheduleMemory>[0];
  suspended?: boolean;
}
type PackedNote = [
  id: number,
  key: string | null,
  aliases: string[] | null,
  tags: string[] | null,
  gloss: string | null,
  article: string | null,
  sentence: string | null,
  sentenceTranslation: string | null,
];
function wordNote(
  [id, key, aliases, tags, gloss, article, sentence, english]: PackedNote,
  fields: string[] | null,
) {
  const note: WordNote = { id };
  if (key !== null) note.key = key;
  if (aliases !== null) note.aliases = aliases;
  if (tags !== null) note.tags = tags;
  if (gloss !== null) note.gloss = gloss;
  if (article !== null) note.article = article;
  if (sentence !== null) note.sentence = sentence;
  if (english !== null) note.sentenceTranslation = english;
  if (fields !== null) note.fields = fields;
  return note;
}

/**
 * The place a note marks in its sentence. The starter list says it for a starter note, so the
 * fields of those thousands of notes are not read for it. A starter note is told by its id, which
 * costs no search of its text, or by its tag.
 */
function markedPlace(note: WordNote): [number, number] | undefined {
  const { sentence, fields, tags } = note;
  const starter =
    (note.id >= STARTER_ID_BASE && note.id < STARTER_ID_END) ||
    tags?.includes("vuurtoren::starter");
  if (!sentence || !fields || starter) return undefined;
  for (const f of fields) {
    const at = f.includes("<b>") ? boldRange(f, sentence) : undefined;
    if (at) return at;
  }
  return undefined;
}

/** Up to this many words are looked up in SQL; more read every note (one pass is cheaper). */
const FEW_KEYS = 500;

/**
 * The learner model's view of the native cards, with the same rules as an Anki snapshot: each
 * note's strongest card, read with the FSRS forgetting curve of the parameters in use, merged
 * per key and alias (strongest evidence wins).
 */
export async function nativeWordEntries(
  driver: SqlDriver,
  lang: string,
  nowMs: number,
  keys?: ReadonlySet<string>,
): Promise<NativeWordFacts> {
  const params = await paramsOf(driver, lang);
  const decay = paramsDecay(params?.params ?? DEFAULT_FSRS_PARAMS);
  // A few words (a word sheet, a page's glosses): only their notes and cards come back, chosen
  // in SQL by key or alias. Reading every note and card for one word cost 70–110 ms.
  const few = keys !== undefined && keys.size <= FEW_KEYS;
  const wanted = few ? JSON.stringify([...keys]) : "";
  // All the words come over as two texts (packedRows), with only what is used here.
  const noteRows = few
    ? (
        await driver.exec(
          `SELECT n.id, n.data, n.origin FROM native_notes n
           WHERE n.lang = ? AND n.key IS NOT NULL
             AND (n.key IN (SELECT value FROM json_each(?))
               OR EXISTS (SELECT 1 FROM json_each(n.data, '$.aliases') a
                          WHERE a.value IN (SELECT value FROM json_each(?))))
           ORDER BY n.id`,
          [lang, wanted, wanted],
        )
      ).map((r) => ({ note: json<WordNote>(r["data"]), origin: r["origin"] }))
    : (
        await packedRows(
          driver,
          `origin, json_extract(data, '$.id', '$.key', '$.aliases', '$.tags', '$.gloss', '$.article',
             '$.sentence', '$.sentenceTranslation'),
           CASE WHEN (id < ${STARTER_ID_BASE} OR id >= ${STARTER_ID_END})
               AND instr(data, '<b>') > 0 AND instr(data, '"vuurtoren::starter"') = 0
             THEN json_extract(data, '$.fields') END`,
          "id",
          "FROM native_notes WHERE lang = ? AND key IS NOT NULL",
          [lang],
        )
      ).map(([origin, data, fields]) => ({
        note: wordNote(data as PackedNote, fields as string[] | null),
        origin,
      }));
  const cards = new Map<number, WordCard[]>();
  const cardRows: WordCard[] = few
    ? noteRows.length
      ? (
          await driver.exec(
            "SELECT * FROM native_cards WHERE note_id IN (SELECT value FROM json_each(?)) ORDER BY ord, id",
            [JSON.stringify(noteRows.map((r) => r.note.id))],
          )
        ).map(toCard)
      : []
    : (
        (await packedRows(
          driver,
          `note_id, deck, suspended, ${SCHEDULE_MEMORY}`,
          "ord, id",
          "FROM native_cards WHERE lang = ?",
          [lang],
        )) as [number, string, number, PackedMemory | null][]
      ).map(([noteId, deck, suspended, memory]) => ({
        noteId,
        deck,
        ...(memory ? { schedule: unpackedMemory(memory) } : {}),
        ...(suspended === 1 ? { suspended: true } : {}),
      }));
  for (const c of cardRows) {
    const list = cards.get(c.noteId);
    if (list) list.push(c);
    else cards.set(c.noteId, [c]);
  }
  const entries = new Map<string, NativeWordEntry>();
  const knowledge = new Map<string, WordKnowledge>();
  const pending = new Map<string, { noteId: number; deck: string }>();
  for (const { note, origin } of noteRows) {
    const own = cards.get(note.id) ?? [];
    let best: WordKnowledge = { state: "unknown", pKnown: 0 };
    for (const c of own) {
      best = mergeKnowledge(
        best,
        classifyCard(scheduleMemory(c.schedule, decay, c.suspended), nowMs),
      );
    }
    const decks = [...new Set(own.map((c) => c.deck))];
    const marked = markedPlace(note);
    for (const key of [note.key ?? "", ...(note.aliases ?? [])]) {
      if (!key || (keys && !keys.has(key))) continue;
      const k = mergeKnowledge(knowledge.get(key), best);
      knowledge.set(key, k);
      const prev = entries.get(key);
      const entry: NativeWordEntry = {
        key,
        state: k.state,
        pKnown: k.pKnown,
        noteIds: [...new Set([...(prev?.noteIds ?? []), note.id])],
        decks: [...new Set([...(prev?.decks ?? []), ...decks])],
      };
      const gloss = prev?.gloss ?? note.gloss;
      if (gloss) entry.gloss = gloss;
      const article = prev?.article ?? note.article;
      if (article) entry.article = article;
      const sentence = prev?.sentence ?? note.sentence;
      if (sentence) {
        entry.sentence = sentence;
        const tr = prev?.sentence ? prev.sentenceTranslation : note.sentenceTranslation;
        if (tr) entry.sentenceTranslation = tr;
        const at = prev?.sentence ? prev.sentenceHighlight : marked;
        if (at) entry.sentenceHighlight = at;
      }
      entries.set(key, entry);
      const fresh = own.length > 0 && own.every((c) => !c.schedule && !c.suspended);
      // A word the learner added counts as being learned from the start; a starter word they have
      // not met yet does not (otherwise 5000 untouched cards make every text "20% known").
      const starter = note.tags?.includes("vuurtoren::starter") ?? false;
      if (origin === "vuurtoren" && fresh && !starter && !pending.has(key)) {
        pending.set(key, { noteId: note.id, deck: own[0]!.deck });
      }
    }
  }
  return { entries, pending };
}

/**
 * The learner model's part of `nativeWordEntries`, for every word: state and pKnown per key and
 * alias, and the words added in Vuurtoren not yet answered. The notes' text and the new cards
 * are not read (they make a new card's word "unknown", as no card at all does): on a
 * 5,000-word collection this is about 0.4 MB instead of 3.7 MB. The entries carry no gloss,
 * sentence or decks.
 */
export async function nativeWordStates(
  driver: SqlDriver,
  lang: string,
  nowMs: number,
): Promise<NativeWordFacts> {
  const params = await paramsOf(driver, lang);
  const decay = paramsDecay(params?.params ?? DEFAULT_FSRS_PARAMS);
  // `fresh_deck`: a word the learner added (not a starter word) whose cards are all new, with
  // its first card's deck, as in nativeWordEntries.
  const noteRows = (await packedRows(
    driver,
    `n.id, n.key, json_extract(n.data, '$.aliases'),
       CASE WHEN n.origin = 'vuurtoren'
         AND NOT EXISTS (SELECT 1 FROM json_each(n.data, '$.tags') t
                          WHERE t.value = 'vuurtoren::starter')
         AND NOT EXISTS (SELECT 1 FROM native_cards c WHERE c.note_id = n.id
                          AND (c.schedule IS NOT NULL OR c.suspended = 1))
       THEN (SELECT c.deck FROM native_cards c WHERE c.note_id = n.id ORDER BY c.ord, c.id LIMIT 1)
       END`,
    "n.id",
    "FROM native_notes n WHERE n.lang = ? AND n.key IS NOT NULL",
    [lang],
  )) as [number, string, string[] | null, string | null][];
  const best = new Map<number, WordKnowledge>();
  const started = (await packedRows(
    driver,
    `note_id, suspended, ${SCHEDULE_MEMORY}`,
    "id",
    "FROM native_cards WHERE lang = ? AND schedule IS NOT NULL",
    [lang],
  )) as [number, number, PackedMemory][];
  for (const [id, suspended, packed] of started) {
    const memory = scheduleMemory(unpackedMemory(packed), decay, suspended === 1);
    best.set(id, mergeKnowledge(best.get(id) ?? UNKNOWN, classifyCard(memory, nowMs)));
  }
  const entries = new Map<string, AnkiWordEntry>();
  const pending = new Map<string, { noteId: number; deck: string }>();
  for (const [id, first, aliases, deck] of noteRows) {
    const known = best.get(id) ?? UNKNOWN;
    for (const key of [first, ...(aliases ?? [])]) {
      if (!key) continue;
      const prev = entries.get(key);
      const k = mergeKnowledge(prev, known);
      const noteIds = prev ? [...new Set([...prev.noteIds, id])] : [id];
      entries.set(key, { key, state: k.state, pKnown: k.pKnown, noteIds, decks: [] });
      if (typeof deck === "string" && !pending.has(key)) pending.set(key, { noteId: id, deck });
    }
  }
  return { entries, pending };
}

const UNKNOWN: WordKnowledge = { state: "unknown", pKnown: 0 };
