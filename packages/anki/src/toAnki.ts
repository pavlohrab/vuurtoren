/**
 * Move to Anki: the one-time move from native mode back to Anki, through AnkiConnect. Words
 * become notes of Vuurtoren's note type in their own deck; cards Vuurtoren has reviewed get their
 * next due date with that gap as their interval. As an option (experimental), the review
 * history goes in too, with real answer times, and each card's interval, reviews and lapses.
 * Notes Anki already holds (cards that came from Anki keep their ids) are not added again.
 */
import {
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  type NativeNotetype,
  stripHtml,
  mediaIn,
  studyDayStart,
} from "@app/core";
import { mediaRefs } from "./apkg/convert.js";
import { revlogRows } from "./apkg/write.js";
import type { AnkiConnectClient } from "./client.js";
import { fieldsWithMore } from "./convert.js";
import { VUURTOREN_NOTETYPE } from "./native.js";
import { NOTE_TYPE, PICTURE_FIELD, TAG_MOVED, ensureNoteType } from "./note.js";
import { type MediaFile, mediaField, renameMedia, sendMedia } from "./toAnkiMedia.js";

const DAY_MS = 86_400_000;
const BATCH = 100;

export interface ToAnkiInput {
  notetypes: NativeNotetype[];
  decks: { name: string; options: DeckOptions }[];
  notes: NativeNote[];
  cards: NativeCard[];
  reviews: CardReview[];
  /** The files of the notes, by the names their fields use. */
  media?: readonly MediaFile[];
  params?: readonly number[];
  now: number;
  /** Also write the review history and exact intervals (experimental). */
  withHistory: boolean;
}

export interface ToAnkiResult {
  /** Notes added to Anki (also those an earlier move added before it stopped). */
  added: number;
  /** Notes Anki already had. */
  existing: number;
  /** Notes of other note types without a word, left out (the .apkg export carries them). */
  skipped: number;
  /** Cards given a due date and interval. */
  scheduled: number;
  /** Review-history entries written (with history only). */
  reviews: number;
  /** Pictures and sounds that could not be sent to Anki. */
  mediaLeft: number;
  /** Decks holding the moved words, for the language profile. */
  decks: string[];
}

const strip = (s: string) => stripHtml(s).trim();

/**
 * The fields of a Vuurtoren Word note for a native note, or null when it holds no word. Picture is
 * there only when the note has a picture or a sound.
 */
export function wordFields(
  note: NativeNote,
  type: NativeNotetype | undefined,
): Record<string, string> | null {
  if (!type) return null;
  const named = (fields: readonly string[]) =>
    Object.fromEntries(
      VUURTOREN_NOTETYPE.fields.flatMap((f, i) =>
        f === PICTURE_FIELD && !fields[i] ? [] : [[f, fields[i] ?? ""]],
      ),
    );
  if (type.id === VUURTOREN_NOTETYPE.id) return named(fieldsWithMore(note, type));
  const field = (name: string | undefined) =>
    name === undefined ? "" : (note.fields[type.fields.indexOf(name)] ?? "");
  const v = type.vocab;
  if (!v || !strip(field(v.word))) return null;
  const fields = [
    field(v.word),
    field(v.gloss) || (note.gloss ?? ""),
    field(v.sentence),
    field(v.sentenceTranslation),
  ];
  const used = [v.word, v.gloss, v.sentence, v.sentenceTranslation];
  const media = mediaIn(note.fields.filter((_, i) => !used.includes(type.fields[i])));
  const more = {
    ...note.more,
    pictures: [...media.pictures, ...(note.more?.pictures ?? [])],
    audio: [...media.audio, ...(note.more?.audio ?? [])],
  };
  // What the note keeps beside them goes where Vuurtoren's own words have it.
  return named(fieldsWithMore({ ...note, fields, more }, VUURTOREN_NOTETYPE));
}

/** The card a moved note's single Anki card stands for: its most advanced native card. */
function leadCard(cards: NativeCard[]): NativeCard | undefined {
  return [...cards].sort(
    (a, b) => (b.schedule?.stability ?? -1) - (a.schedule?.stability ?? -1) || a.ord - b.ord,
  )[0];
}

const movedKey = (deck: string, word: string) => `${deck}\n${strip(word)}`;

/** Notes a move already added (tagged, of Vuurtoren's note type): deck and word → their card. */
async function movedNotes(anki: AnkiConnectClient): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = await anki.findNotes(`tag:${TAG_MOVED} "note:${NOTE_TYPE}"`);
  if (ids.length === 0) return out;
  const infos = (await anki.notesInfo(ids)).filter(
    (n) => typeof n.noteId === "number" && n.cards?.length,
  );
  const cards = await anki.cardsInfo(infos.map((n) => n.cards[0]!));
  const deckOf = new Map(cards.map((c) => [c.cardId, c.deckName]));
  for (const n of infos) {
    const card = n.cards[0]!;
    const deck = deckOf.get(card);
    const key = deck === undefined ? undefined : movedKey(deck, n.fields["Word"]?.value ?? "");
    if (key !== undefined && !out.has(key)) out.set(key, card);
  }
  return out;
}

/**
 * Sends the pictures and sounds of the notes and puts their tags in a field that shows on the card.
 * Gives how many stayed behind; their tags stay, so moving again can still send them. Only a tag
 * that would show another file of Anki's goes.
 */
async function moveMedia(
  anki: AnkiConnectClient,
  notes: Record<string, string>[],
  media: readonly MediaFile[],
  onProgress?: (message: string) => void,
): Promise<number> {
  const texts = notes.flatMap((f) => Object.values(f));
  const files = new Set(texts.flatMap(mediaRefs));
  if (!files.size) return 0;
  onProgress?.("Sending your pictures and sounds to Anki");
  const field = await mediaField(anki);
  if (!field) {
    for (const fields of notes) delete fields[PICTURE_FIELD];
    return files.size;
  }
  const { names, left } = await sendMedia(anki, files, media);
  for (const fields of notes) {
    for (const [f, text] of Object.entries(fields)) fields[f] = renameMedia(text, names);
    const tags = fields[PICTURE_FIELD];
    if (field === PICTURE_FIELD) continue;
    delete fields[PICTURE_FIELD];
    if (tags) fields[field] = [fields[field], tags].filter(Boolean).join(" ");
  }
  return left;
}

export async function moveToAnki(
  anki: AnkiConnectClient,
  input: ToAnkiInput,
  onProgress?: (message: string) => void,
): Promise<ToAnkiResult> {
  const { now } = input;
  const types = new Map(input.notetypes.map((t) => [t.id, t]));
  const options = new Map(input.decks.map((d) => [d.name, d.options]));
  const params = input.params?.length === 21 ? input.params : DEFAULT_FSRS_PARAMS;
  const cardsOf = new Map<number, NativeCard[]>();
  for (const c of input.cards) cardsOf.set(c.noteId, [...(cardsOf.get(c.noteId) ?? []), c]);

  onProgress?.("Checking which words Anki has");
  const known = new Set(
    (await anki.notesInfo(input.notes.map((n) => n.id)))
      .filter((n) => typeof n.noteId === "number")
      .map((n) => n.noteId),
  );

  // Native card → Anki card: the same id for notes Anki has, the new note's card otherwise.
  const pairs: { native: NativeCard; anki: number; fresh: boolean }[] = [];
  const toAdd: { note: NativeNote; deck: string; fields: Record<string, string> }[] = [];
  let skipped = 0;
  for (const note of input.notes) {
    const own = cardsOf.get(note.id) ?? [];
    if (own.length === 0) continue;
    if (known.has(note.id)) {
      for (const c of own) pairs.push({ native: c, anki: c.id, fresh: false });
      continue;
    }
    const fields = wordFields(note, types.get(note.notetypeId));
    if (!fields) {
      skipped++;
      continue;
    }
    toAdd.push({ note, deck: leadCard(own)!.deck, fields });
  }

  let mediaLeft = 0;
  if (toAdd.length) {
    await ensureNoteType(anki);
    mediaLeft = await moveMedia(
      anki,
      toAdd.map((a) => a.fields),
      input.media ?? [],
      onProgress,
    );
  }

  const decks = new Set<string>();
  let added = 0;
  // Words an earlier move added before it stopped: they are scheduled now, not added twice.
  const earlier = toAdd.length ? await movedNotes(anki) : new Map<string, number>();
  const adding = toAdd.filter((a) => {
    const key = movedKey(a.deck, a.fields["Word"] ?? "");
    const card = earlier.get(key);
    if (card === undefined) return true;
    earlier.delete(key);
    added++;
    pairs.push({ native: leadCard(cardsOf.get(a.note.id) ?? [])!, anki: card, fresh: false });
    return false;
  });
  if (adding.length) {
    onProgress?.(`Adding ${adding.length} words to Anki`);
    for (const deck of new Set(adding.map((a) => a.deck))) {
      await anki.invoke("createDeck", { deck });
    }
    const ids = await anki.multi<number>(
      adding.map((a) => ({
        action: "addNote",
        params: {
          note: {
            deckName: a.deck,
            modelName: NOTE_TYPE,
            fields: a.fields,
            tags: [...new Set([...a.note.tags, "vuurtoren", TAG_MOVED])],
            options: { allowDuplicate: false, duplicateScope: "deck" },
          },
        },
      })),
    );
    const newIds: number[] = [];
    const lead = new Map<number, NativeCard>();
    adding.forEach((a, i) => {
      const reply = ids[i];
      if (!reply?.ok || typeof reply.result !== "number") return;
      const id = reply.result;
      added++;
      decks.add(a.deck);
      newIds.push(id);
      lead.set(id, leadCard(cardsOf.get(a.note.id) ?? [])!);
    });
    for (const info of await anki.notesInfo(newIds)) {
      const card = info.cards?.[0];
      const native = lead.get(info.noteId);
      if (card !== undefined && native) pairs.push({ native, anki: card, fresh: true });
    }
  }
  // A card Anki has is still in its deck there, wherever Vuurtoren has it.
  const inAnki = pairs.filter((p) => !p.fresh).map((p) => p.anki);
  for (const c of await anki.cardsInfo(inAnki)) if (c.deckName) decks.add(c.deckName);

  // Schedules: due on the same study day, with that gap as the interval. Cards due today or
  // overdue are due today; "0!" would leave them a 1-day interval, so theirs is set after.
  const today = studyDayStart(now);
  const reviewed = pairs.filter((p) => p.native.schedule?.state === 2);
  const byDays = new Map<number, number[]>();
  for (const p of reviewed) {
    const s = p.native.schedule as CardSchedule;
    const days = Math.max(0, Math.round((studyDayStart(s.due) - today) / DAY_MS));
    byDays.set(days, [...(byDays.get(days) ?? []), p.anki]);
  }
  if (byDays.size) onProgress?.("Setting due dates");
  const set = await anki.multi(
    [...byDays].map(([days, cards]) => ({
      action: "setDueDate",
      params: { cards, days: `${days}!` },
    })),
  );
  // Stop rather than leave words unscheduled; trying again finds the words already added.
  const refused = set.find((r) => !r.ok);
  if (refused && !refused.ok) {
    throw new Error(`Anki did not set the due dates (${refused.error}). Please try again.`);
  }
  const dueToday = new Set(byDays.get(0) ?? []);
  if (!input.withHistory && dueToday.size) {
    await anki.multi(
      reviewed
        .filter((p) => dueToday.has(p.anki))
        .map((p) => ({
          action: "setSpecificValueOfCard",
          params: {
            card: p.anki,
            keys: ["ivl"],
            newValues: [Math.max(1, Math.round((p.native.schedule as CardSchedule).scheduledDays))],
            warning_check: true,
          },
        })),
    );
  }
  const suspended = pairs.filter((p) => p.native.suspended).map((p) => p.anki);
  if (suspended.length) await anki.invoke("suspend", { cards: suspended });

  let reviews = 0;
  if (input.withHistory) {
    onProgress?.("Writing the review history");
    // Exact interval, reviews and lapses (the due date is already set).
    await anki.multi(
      reviewed.map((p) => {
        const s = p.native.schedule as CardSchedule;
        return {
          action: "setSpecificValueOfCard",
          params: {
            card: p.anki,
            keys: ["ivl", "reps", "lapses"],
            newValues: [Math.max(1, Math.round(s.scheduledDays)), s.reps, s.lapses],
            warning_check: true,
          },
        };
      }),
    );
    // History already in Anki (cards that came from Anki) is not written twice.
    const existing = new Set<number>();
    const old = pairs.filter((p) => !p.fresh).map((p) => p.anki);
    for (let i = 0; i < old.length; i += BATCH) {
      const got = await anki.invoke<Record<string, { id: number }[]>>("getReviewsOfCards", {
        cards: old.slice(i, i + BATCH).map(String),
      });
      for (const list of Object.values(got ?? {})) for (const r of list) existing.add(r.id);
    }
    const byCard = new Map<number, CardReview[]>();
    for (const r of input.reviews) byCard.set(r.cardId, [...(byCard.get(r.cardId) ?? []), r]);
    const taken = new Set(existing);
    const rows: (number | string)[][] = [];
    for (const p of pairs) {
      const list = byCard.get(p.native.id) ?? [];
      const opts = options.get(p.native.deck) ?? DEFAULT_DECK_OPTIONS;
      for (const row of revlogRows(list, opts, params)) {
        let id = Math.round(row.at);
        if (existing.has(id)) continue;
        while (taken.has(id)) id++;
        taken.add(id);
        rows.push([
          id,
          p.anki,
          -1,
          row.ease,
          row.ivl,
          row.lastIvl,
          row.type === 0 ? 0 : 2500,
          row.time,
          row.type,
        ]);
      }
    }
    for (let i = 0; i < rows.length; i += 1000) {
      await anki.invoke("insertReviews", { reviews: rows.slice(i, i + 1000) });
    }
    reviews = rows.length;
  }

  return {
    added,
    existing: known.size,
    skipped,
    scheduled: reviewed.length,
    reviews,
    mediaLeft,
    decks: [...decks].sort(),
  };
}
