/**
 * The word commands in native mode, next to their Anki versions: Add to my words, Mark known
 * and Learn next act on the cards Vuurtoren holds, and record their events. `addWord`,
 * `markKnown` and `studyFirst` pick the right one for the profile's mode, so every caller
 * (reader, Words, Talk, courses, MCP) goes through one command layer.
 */
import {
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  type NativeCard,
  escapeHtml,
  type NativeNote,
  type NativeNotetype,
  knownSchedule,
  noteTags,
  profileMode,
  resolveDeck,
  wordKey,
} from "@app/core";
import type { AnkiConnectClient } from "./client.js";
import {
  type CardsPrioritizedEvent,
  type MarkedKnownEvent,
  type RecordEvent,
  markWordKnown,
  studyWordFirst,
} from "./commands.js";
import {
  NOTE_BACK,
  NOTE_PRODUCTION_BACK,
  NOTE_PRODUCTION_FRONT,
  NOTE_CSS,
  NOTE_FIELDS,
  NOTE_FRONT,
  NOTE_TYPE,
  PICTURE_BACK,
  PICTURE_FIELD,
  onlyBoldTags,
} from "./note.js";
import {
  type AddWordRequest,
  type AddWordResult,
  type NoteAddedEvent,
  addWordToAnki,
} from "./profile.js";

/** Vuurtoren's own vocabulary note type in native mode (the same fields as in Anki). */
export const VUURTOREN_NOTETYPE: NativeNotetype = {
  id: "vuurtoren-word",
  name: NOTE_TYPE,
  kind: "standard",
  // Picture: kept from an Anki word made a Vuurtoren word.
  fields: [...NOTE_FIELDS, PICTURE_FIELD],
  templates: [
    { name: "Recognition", front: NOTE_FRONT, back: NOTE_BACK + PICTURE_BACK },
    // Its cards are made only with English → Dutch on (liveNative `syncReverse`).
    { name: "Production", front: NOTE_PRODUCTION_FRONT, back: NOTE_PRODUCTION_BACK + PICTURE_BACK },
  ],
  css: NOTE_CSS,
  vocab: {
    word: "Word",
    gloss: "Gloss",
    sentence: "Sentence",
    sentenceTranslation: "SentenceTranslation",
  },
};

/** Anki's id of Vuurtoren's own note type ("vuurtoren-word"), the same in every export. */
export const VUURTOREN_NOTETYPE_ANKI_ID = 1_761_000_000_000;

/** Structurally the @app/db NativeNotesAdded event of one word. */
export interface NativeWordAddedEvent {
  type: "NativeNotesAdded";
  lang: string;
  origin: "vuurtoren";
  notetypes: NativeNotetype[];
  decks: { name: string; options: typeof DEFAULT_DECK_OPTIONS }[];
  notes: NativeNote[];
  cards: NativeCard[];
}

/** Structurally the @app/db NativeCardsChanged event. */
export interface NativeCardsChangedEvent {
  type: "NativeCardsChanged";
  lang: string;
  reason: "known" | "first";
  notSooner?: true;
  changes: {
    cardId: number;
    schedule?: ReturnType<typeof knownSchedule>;
    suspended?: boolean;
    position?: number;
  }[];
}

let lastId = 0;
/** A new note or card id: milliseconds like Anki's, strictly increasing. */
export function nextNativeId(now: number = Date.now()): number {
  lastId = Math.max(now, lastId + 1);
  return lastId;
}

/** A card with its note, as the database holds them. */
export interface HeldCard {
  note: NativeNote;
  card: NativeCard;
}
export type HeldWords = (lang: string, key: string) => Promise<HeldCard[]>;

/** `HeldWords` over the database (structurally the @app/db repository). */
export function heldWords(repo: {
  word(lang: string, key: string): Promise<{ noteIds: number[] } | null | undefined>;
  nativeNoteStatus(
    lang: string,
    noteIds: number[],
    now: number,
  ): Promise<{ cards: { cardId: number }[] }[]>;
  nativeCard(lang: string, cardId: number): Promise<HeldCard | null | undefined>;
}): HeldWords {
  return async (lang, key) => {
    const ids = (await repo.word(lang, key))?.noteIds ?? [];
    if (!ids.length) return [];
    const notes = await repo.nativeNoteStatus(lang, ids, Date.now());
    const cards = await Promise.all(
      notes.flatMap((n) => n.cards.map((c) => repo.nativeCard(lang, c.cardId))),
    );
    return cards.flatMap((c) => c ?? []);
  };
}

const adding = new Map<string, Promise<unknown>>();
/** Runs `task` after the earlier ones of the same word have ended. */
function oneAtATime<T>(word: string, task: () => Promise<T>): Promise<T> {
  const run = (adding.get(word) ?? Promise.resolve()).then(task, task);
  adding.set(word, run);
  const done = () => void (adding.get(word) === run && adding.delete(word));
  run.then(done, done);
  return run;
}

/**
 * Add to my words: a note of Vuurtoren's type with one card, in the profile's deck. The same word
 * (key, Dutch and English) is added once: a later call gets the card that is there.
 */
export async function addWordToMyWords(
  record: RecordEvent<NativeWordAddedEvent>,
  req: AddWordRequest,
  now: number = Date.now(),
): Promise<AddWordResult> {
  const word = req.word.trim();
  if (!word) throw new Error("The word is empty");
  const { profile } = req;
  const deck = resolveDeck(profile, req.context);
  // A note made already (a starter second meaning) keeps its id; its card id follows, as the
  // starter level would make it, so the level adds neither again.
  const note = req.note ?? newNote(req, word, nextNativeId(now));
  const noteId = note.id;
  const key = note.key ?? wordKey(profile.lang, word, req.key);
  const [dutch, english] = note.fields;
  return oneAtATime(JSON.stringify([profile.lang, key, dutch, english]), async () => {
    const there = ((await req.held?.(profile.lang, key)) ?? []).filter(
      (h) =>
        h.note.notetypeId === VUURTOREN_NOTETYPE.id &&
        h.note.fields[0] === dutch &&
        h.note.fields[1] === english,
    );
    const first = there[0];
    if (first) {
      return {
        noteId: first.note.id,
        deck: first.card.deck,
        key,
        cardIds: req.asKnown ? there.map((h) => h.card.id) : [],
        there: there.map((h) => h.card),
      };
    }
    const cardId = req.note ? note.id + 1 : nextNativeId(now);
    const card: NativeCard = { id: cardId, noteId, ord: 0, deck, position: -now };
    if (req.asKnown) card.schedule = knownSchedule(undefined, now);
    await record(wordAdded(profile.lang, note, card));
    return { noteId, deck, key, cardIds: req.asKnown ? [cardId] : [] };
  });
}

const wordAdded = (lang: string, note: NativeNote, card: NativeCard): NativeWordAddedEvent => ({
  type: "NativeNotesAdded",
  lang,
  origin: "vuurtoren",
  notetypes: [VUURTOREN_NOTETYPE],
  decks: [{ name: card.deck, options: DEFAULT_DECK_OPTIONS }],
  notes: [note],
  cards: [card],
});

/** Ids of the notes that `firstCardOf` makes: below every id that is a time, and the starter's. */
const FIRST_ID_BASE = 100_000_000_000;
const FIRST_IDS = 2 ** 38;

/**
 * The same id for a word on every device: two of them that make its card make one. The next id
 * (`turn` 1, 2 and so on) is for when another word has that one. Stored cards have these ids, so
 * they may not change.
 */
function firstNoteId(lang: string, key: string, turn = 0): number {
  const name = [lang, key, ...(turn > 0 ? [turn] : [])].join("\0");
  // FNV-1a, 64 bits.
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(name))
    h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 0x100000001b3n);
  return FIRST_ID_BASE + Number(h % BigInt(FIRST_IDS)) * 2;
}

/**
 * The first card of a word, as Add to my words makes it, for the caller to write with its first
 * answer. Its place is behind the new cards that are there: the learner did not save the word.
 */
export function firstCardOf(
  req: AddWordRequest & { key: string },
  now: number,
): NativeWordAddedEvent {
  const { profile } = req;
  const note = req.note ?? newNote(req, req.word.trim(), firstNoteId(profile.lang, req.key));
  const deck = resolveDeck(profile, req.context);
  return wordAdded(profile.lang, note, {
    id: note.id + 1,
    noteId: note.id,
    ord: 0,
    deck,
    position: now,
  });
}

/** This first card with the id that its word has at `turn`. */
export function firstCardAt(event: NativeWordAddedEvent, turn: number): NativeWordAddedEvent {
  const note = event.notes[0]!;
  const id = firstNoteId(event.lang, note.key ?? "", turn);
  return {
    ...event,
    notes: [{ ...note, id }],
    cards: [{ ...event.cards[0]!, id: id + 1, noteId: id }],
  };
}

/** The note of a word added to my words. */
function newNote(req: AddWordRequest, word: string, id: number): NativeNote {
  const { profile } = req;
  const gloss = req.gloss?.trim() ?? "";
  const note: NativeNote = {
    id,
    notetypeId: VUURTOREN_NOTETYPE.id,
    fields: [
      escapeHtml(word),
      escapeHtml(gloss),
      onlyBoldTags(req.sentence?.trim() ?? ""),
      escapeHtml(req.sentenceTranslation ?? ""),
      escapeHtml(req.source ?? ""),
    ],
    tags: ["vuurtoren", ...noteTags(profile, req.context.source, req.extraTags)],
    key: wordKey(profile.lang, word, req.key),
    ...(gloss ? { gloss } : {}),
  };
  const sentence = req.sentence?.replace(/<[^>]*>/g, "").trim();
  if (sentence) note.sentence = sentence;
  if (sentence && req.sentenceTranslation) note.sentenceTranslation = req.sentenceTranslation;
  return note;
}

/** Structurally the @app/db NativeNotesRemoved event. */
export interface NativeWordRemovedEvent {
  type: "NativeNotesRemoved";
  lang: string;
  noteIds: number[];
  merged?: number[];
  /** An Undo: the cards as its answer left them. */
  was?: { cardId: number; schedule: CardSchedule | null; suspended: boolean; position: number }[];
}

/**
 * The note goes, with its card. `merged`: the notes merged into it, which an older app still shows;
 * without them a merged word stays.
 */
export async function removeNativeWord(
  record: RecordEvent<NativeWordRemovedEvent>,
  req: {
    lang: string;
    noteId: number;
    merged?: readonly number[];
    was?: NativeWordRemovedEvent["was"];
  },
): Promise<void> {
  const merged = req.merged ?? [];
  await record({
    type: "NativeNotesRemoved",
    lang: req.lang,
    noteIds: [req.noteId, ...merged],
    ...(merged.length ? { merged: [...merged] } : {}),
    ...(req.was ? { was: req.was } : {}),
  });
}

/** Add to Anki (connected) or Add to my words (native), by the profile's mode. */
export async function addWord(
  anki: () => Promise<AnkiConnectClient>,
  record: RecordEvent<NoteAddedEvent | NativeWordAddedEvent>,
  req: AddWordRequest,
): Promise<AddWordResult> {
  if (profileMode(req.profile) === "native") return addWordToMyWords(record, req);
  return addWordToAnki(await anki(), record, req);
}

/** Mark known in native mode: the cards get a mature interval (or the word is added as known). */
export async function markNativeKnown(
  record: RecordEvent<NativeCardsChangedEvent | NativeWordAddedEvent>,
  req: {
    lang: string;
    key: string;
    cardIds: number[];
    add?: AddWordRequest;
    /** Each card's schedule now; a new card has none. */
    schedules?: ReadonlyMap<number, CardSchedule>;
  },
  now: number = Date.now(),
): Promise<{ key: string; addedToDeck?: string; addedNoteId?: number }> {
  if (req.cardIds.length === 0) {
    if (!req.add) throw new Error("This word is not in your words");
    const added = await addWordToMyWords(
      record,
      { ...req.add, key: req.add.key ?? req.key, asKnown: true },
      now,
    );
    if (!added.there) {
      return { key: added.key, addedToDeck: added.deck, addedNoteId: added.noteId };
    }
    // Added meanwhile: its cards are marked, and there is no new note for an Undo to remove.
    await markNativeKnown(
      record,
      {
        lang: req.lang,
        key: added.key,
        cardIds: added.there.map((c) => c.id),
        schedules: new Map(
          added.there.flatMap((c) => (c.schedule ? [[c.id, c.schedule] as const] : [])),
        ),
      },
      now,
    );
    return { key: added.key };
  }
  await record({
    type: "NativeCardsChanged",
    lang: req.lang,
    reason: "known",
    notSooner: true,
    changes: req.cardIds.map((cardId) => ({
      cardId,
      schedule: knownSchedule(req.schedules?.get(cardId), now),
      suspended: false,
    })),
  });
  return { key: wordKey(req.lang, req.key, req.key) };
}

/** Learn next in native mode: the new cards go to the front of the new queue, unsuspended. */
export async function studyNativeFirst(
  record: RecordEvent<NativeCardsChangedEvent>,
  req: { lang: string; cardIds: number[] },
  now: number = Date.now(),
): Promise<void> {
  if (req.cardIds.length === 0) throw new Error("This word has no new card");
  await record({
    type: "NativeCardsChanged",
    lang: req.lang,
    reason: "first",
    changes: req.cardIds.map((cardId, i) => ({ cardId, position: -now + i, suspended: false })),
  });
}

/** Mark known for either mode. */
export async function markKnown(
  native: boolean,
  anki: () => Promise<AnkiConnectClient>,
  record: RecordEvent<
    MarkedKnownEvent | NoteAddedEvent | NativeCardsChangedEvent | NativeWordAddedEvent
  >,
  req: {
    lang: string;
    key: string;
    noteIds: number[];
    cardIds: number[];
    add?: AddWordRequest;
    schedules?: ReadonlyMap<number, CardSchedule>;
  },
  now: number = Date.now(),
): Promise<{ key: string; addedToDeck?: string; addedNoteId?: number }> {
  if (native) return markNativeKnown(record, req, now);
  return markWordKnown(await anki(), record, req);
}

/** Learn next for either mode. */
export async function studyFirst(
  native: boolean,
  anki: () => Promise<AnkiConnectClient>,
  record: RecordEvent<CardsPrioritizedEvent | NativeCardsChangedEvent>,
  req: { lang: string; key: string; noteId: number; cardIds: number[] },
): Promise<void> {
  if (native) return studyNativeFirst(record, req);
  await studyWordFirst(await anki(), record, req);
}
