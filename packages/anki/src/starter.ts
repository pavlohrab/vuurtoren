/**
 * Starter words in native mode: the most common Dutch words (`content/starter/nl-5000.json`) as
 * Vuurtoren's own cards, in levels of 500 ("Vuurtoren · Woorden 1–500" …). Notes are the same
 * type as Add to my words and new cards are ordered by rank. Nothing is marked known here: the
 * reader's evidence does that as the learner reads.
 *
 * Idempotent: a word the learner already has a card for is skipped, and starter notes and cards
 * have fixed ids (from the rank), so adding a level twice, or on two devices before they sync,
 * gives the same cards once.
 */
import {
  DEFAULT_DECK_OPTIONS,
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  type NativeNoteRevision,
  SECOND_ID_BASE,
  STARTER_ID_BASE,
  type UnitWord,
  escapeHtml,
  isMeaningKey,
  meaningKey,
  normalizeKey,
  splitMeaningKey,
} from "@app/core";
import type { RecordEvent } from "./commands.js";
import { type NativeWordAddedEvent, VUURTOREN_NOTETYPE } from "./native.js";
import { clipId, wordClipText } from "./audio.js";
import { highlightSentence } from "./note.js";

/** One word of the starter list. */
export interface StarterWord {
  /** 1 = most common. */
  rank: number;
  word: string;
  pos: string;
  /** de, het or de/het (nouns). */
  article?: string;
  gloss: string;
  sentence?: string;
  translation?: string;
  /** Where the word is in the sentence (UTF-16 offsets). */
  mark?: [number, number];
  /** Tatoeba sentence id. */
  tatoeba?: number;
  /** A second meaning with a card of its own, one level after the word's. */
  second?: StarterMeaning;
}

/** A starter word's second meaning. */
export interface StarterMeaning {
  /** de or het, when the dictionary says it of this meaning: "de blik" (look), "het blik" (tin). */
  article?: string;
  gloss: string;
  /** The dictionary's English for this meaning, as the reader lists it: its key's slug. */
  sense: string;
  sentence: string;
  translation: string;
  mark: [number, number];
}

export const STARTER_LEVEL_SIZE = 500;
/** All levels: the list's words in levels of 500 (the last one may be shorter). */
export const STARTER_LEVELS = 10;
/** Notes per event, as in a package import. */
const NOTES_PER_EVENT = 300;
const DECK_PREFIX = "Vuurtoren · Woorden ";

/** The deck of a level (1-based): "Vuurtoren · Woorden 1–500". */
export function starterDeck(level: number): string {
  const from = (level - 1) * STARTER_LEVEL_SIZE + 1;
  return `${DECK_PREFIX}${from}–${level * STARTER_LEVEL_SIZE}`;
}

/** The level of a starter deck name, or null for other decks. */
export function starterLevelOf(deck: string): number | null {
  if (!deck.startsWith(DECK_PREFIX)) return null;
  const m = /^(\d+)–(\d+)$/.exec(deck.slice(DECK_PREFIX.length));
  if (!m) return null;
  const to = Number(m[2]);
  return to % STARTER_LEVEL_SIZE === 0 ? to / STARTER_LEVEL_SIZE : null;
}

/** The level (1-based) of a starter word's rank: ranks 1–500 are level 1. */
export const starterLevelOfRank = (rank: number) => Math.ceil(rank / STARTER_LEVEL_SIZE);

/** The CEFR band a starter level's words belong to. */
export type StarterBand = "A1" | "A2" | "B1" | "B2";

/**
 * A starter level's band, the same as the stories' (content/stories/README.md): A1 stays
 * within the first 1000 words, A2 within 2000, B1 within 3500, B2 the rest. The words you meet
 * most at that level, not a claim that you are at it. Display only: levels stay numbers.
 */
export function starterBand(level: number): StarterBand {
  if (level <= 2) return "A1";
  if (level <= 4) return "A2";
  if (level <= 7) return "B1";
  return "B2";
}

/** "A1 · 1–500": a starter level as the app shows it (`to` caps the last level's range). */
export function starterLevelName(level: number, to?: number): string {
  const from = (level - 1) * STARTER_LEVEL_SIZE + 1;
  return `${starterBand(level)} · ${from}–${to ?? level * STARTER_LEVEL_SIZE}`;
}

/** The learner-model key of a starter word. */
export const starterKey = (w: Pick<StarterWord, "word">) => normalizeKey(w.word);

/** A starter deck adds no new cards a day. A device on 0.4.x opens one level at a time. */
const CLOSED: DeckOptions = { ...DEFAULT_DECK_OPTIONS, newPerDay: 0 };

export async function starterNote(w: StarterWord, tags: string[]): Promise<NativeNote> {
  const single = w.article && !w.article.includes("/") ? w.article : undefined;
  const headword = single ? `${single} ${w.word}` : w.word;
  const sentence =
    w.sentence && w.mark ? highlightSentence(w.sentence, w.mark[0], w.mark[1]) : (w.sentence ?? "");
  const note: NativeNote = {
    id: STARTER_ID_BASE + w.rank * 2,
    notetypeId: VUURTOREN_NOTETYPE.id,
    fields: [
      escapeHtml(headword),
      escapeHtml(w.gloss),
      w.sentence && w.mark ? sentence : escapeHtml(sentence),
      escapeHtml(w.translation ?? ""),
      escapeHtml(w.tatoeba ? `Tatoeba #${w.tatoeba}` : ""),
    ],
    tags,
    key: starterKey(w),
    gloss: w.gloss,
  };
  if (w.article) note.article = w.article;
  if (w.sentence) note.sentence = w.sentence;
  if (w.sentence && w.translation) note.sentenceTranslation = w.translation;
  // The clips' ids from the texts they say (as server/nlp/scripts/tts_elevenlabs.py names them),
  // kept so that editing the note later does not lose its sound.
  note.audio = await clipId("word", wordClipText(w.word, w.article));
  if (w.sentence) note.sentenceAudio = await clipId("sentence", w.sentence);
  return note;
}

/** Where a second meaning's card stands: a level after its word (the last level at most). */
const secondRank = (w: Pick<StarterWord, "rank">) => w.rank + STARTER_LEVEL_SIZE;
const secondLevel = (w: Pick<StarterWord, "rank">) =>
  Math.min(starterLevelOfRank(secondRank(w)), STARTER_LEVELS);

/** Where the card of a starter word's second meaning goes. */
export const starterSecondPlace = (w: Pick<StarterWord, "rank">) => ({
  level: secondLevel(w),
  position: secondRank(w),
});

/** Every key a starter word's cards have: the word's, and its second meaning's. */
export const starterKeys = (w: StarterWord): string[] =>
  w.second ? [starterKey(w), meaningKey(starterKey(w), w.second.sense)] : [starterKey(w)];

/** The tags of starter notes: Vuurtoren's, the profile's, and the starter's own. */
export const starterTags = (tags: readonly string[] = []) => [
  "vuurtoren",
  ...tags,
  "vuurtoren::starter",
];

/**
 * The starter word whose second meaning is `sense` of the word `key` (the same meaning key), or
 * undefined. Studied before its level is held, that meaning gets the starter's own note (its
 * id, English and sentence), so adding the level later skips it.
 */
export function starterSecond(
  words: readonly StarterWord[],
  key: string,
  sense: string,
): StarterWord | undefined {
  const want = meaningKey(key, sense);
  return words.find(
    (w) => w.second && starterKey(w) === key && meaningKey(key, w.second.sense) === want,
  );
}

/** The note of a starter word's second meaning: its own key (`bank~bank`), English and sentence. */
export async function starterSecondNote(w: StarterWord, tags: string[]): Promise<NativeNote> {
  const m = w.second!;
  const meaning: StarterWord = {
    rank: w.rank,
    word: w.word,
    pos: w.pos,
    gloss: m.gloss,
    sentence: m.sentence,
    translation: m.translation,
    mark: m.mark,
  };
  if (m.article) meaning.article = m.article;
  const note = await starterNote(meaning, tags);
  return { ...note, id: SECOND_ID_BASE + w.rank * 2, key: meaningKey(starterKey(w), m.sense) };
}

const articlesOf = new WeakMap<readonly StarterWord[], Map<string, string | undefined>>();
/** The article of each second meaning in the list, by its key; undefined for one with none. */
function secondArticles(words: readonly StarterWord[]): ReadonlyMap<string, string | undefined> {
  let map = articlesOf.get(words);
  if (!map) {
    map = new Map(words.flatMap((w) => (w.second ? [[starterKeys(w)[1]!, w.second.article]] : [])));
    articlesOf.set(words, map);
  }
  return map;
}

/**
 * A second meaning with the article the list gives it, or without one. Its card, when it was made
 * before the list said so, has the first meaning's ("het stuk" for broken) or none ("weer" for
 * weather). Anything else is returned as it is.
 */
export function withListedArticle<T extends { key?: string; article?: string }>(
  words: readonly StarterWord[],
  item: T,
): T {
  if (!item.key || !isMeaningKey(item.key)) return item;
  const articles = secondArticles(words);
  if (!articles.has(item.key)) return item;
  const article = articles.get(item.key);
  if ((article ?? "") === (item.article ?? "")) return item;
  const own = { ...item };
  delete own.article;
  if (article) own.article = article;
  return own;
}

/** The same for a unit's word, whose lemma is the key when it came from a card. */
export function unitWordWithListedArticle(words: readonly StarterWord[], word: UnitWord): UnitWord {
  const { article } = word;
  const right = withListedArticle(words, { key: word.lemma, ...(article ? { article } : {}) });
  if (right.article === article) return word;
  const own = { ...word };
  delete own.article;
  if (right.article) own.article = right.article;
  return own;
}

/** The same for a note, with the word it shows and its recording. The stored note stays. */
export async function noteWithListedArticle(
  words: readonly StarterWord[],
  note: NativeNote,
): Promise<NativeNote> {
  const right = withListedArticle(words, note);
  if (right === note) return note;
  const word = splitMeaningKey(note.key!).lemma;
  const shown = note.fields[0]?.toLowerCase();
  const before = note.article ? `${note.article} ` : "";
  if (shown !== `${before}${word}`) return right;
  const written = note.fields[0]!.slice(before.length);
  const fields = [right.article ? `${right.article} ${written}` : written, ...note.fields.slice(1)];
  return { ...right, fields, audio: await clipId("word", wordClipText(written, right.article)) };
}

/** A starter word whose card changed after it shipped (`content/starter/nl-5000-revisions.json`). */
export interface StarterRevision {
  rank: number;
  word: string;
  /** The English and sentence the word's card had before, oldest last. */
  from: { gloss: string; sentence?: string }[];
  /** The old English was wrong: the card starts again as new. */
  reset?: boolean;
}

/**
 * The learner's notes that still have an older text of a starter word, each with the word's
 * text now. Notes are found by key, so words converted from Anki (their own ids) count too.
 */
export async function starterRevisions(
  words: readonly StarterWord[],
  revisions: readonly StarterRevision[],
  notes: readonly NativeNote[],
): Promise<NativeNoteRevision[]> {
  const byRank = new Map(words.map((w) => [w.rank, w]));
  const byKey = new Map<string, NativeNote[]>();
  for (const n of notes) if (n.key) byKey.set(n.key, [...(byKey.get(n.key) ?? []), n]);
  const out: NativeNoteRevision[] = [];
  for (const r of revisions) {
    const w = byRank.get(r.rank);
    if (!w || w.word !== r.word) continue;
    for (const note of byKey.get(starterKey(w)) ?? []) {
      const was = r.from.find(
        (f) => f.gloss === note.gloss && (f.sentence ?? "") === (note.sentence ?? ""),
      );
      if (!was) continue;
      const made = await starterNote(w, note.tags);
      const set: NativeNoteRevision["set"] = { fields: made.fields, gloss: w.gloss };
      for (const k of [
        "article",
        "sentence",
        "sentenceTranslation",
        "audio",
        "sentenceAudio",
      ] as const)
        if (made[k] !== undefined) set[k] = made[k];
      // The note already has this text (`from` equals the current text when only the fields,
      // translation or audio changed): nothing to write, so the log does not grow every session.
      const same =
        note.gloss === set.gloss &&
        note.fields.length === set.fields.length &&
        note.fields.every((f, i) => f === set.fields[i]) &&
        (["article", "sentence", "sentenceTranslation", "audio", "sentenceAudio"] as const).every(
          (k) => set[k] === undefined || note[k] === set[k],
        );
      if (same) continue;
      out.push({ id: note.id, expect: was, set, ...(r.reset ? { reset: true } : {}) });
    }
  }
  return out;
}

export interface AddStarterRequest {
  lang: string;
  /** The whole starter list, ranked. */
  words: readonly StarterWord[];
  /** Levels (1-based) whose words become new cards. */
  levels: readonly number[];
  /** The cards the learner already has, by word key. */
  held: ReadonlyMap<string, readonly NativeCard[]>;
  /** Tags of the notes (the profile's tags). */
  tags?: readonly string[];
  /** After each batch of notes is stored: how many so far, of how many. */
  onProgress?: (done: number, total: number) => void;
}

export interface AddStarterResult {
  /** New cards added. */
  added: number;
  /** Words skipped because the learner already has them. */
  skipped: number;
  /** Decks that received notes. */
  decks: string[];
}

/**
 * Add starter levels as events: new notes in batches of 300 per `NativeNotesAdded`; new decks
 * start closed (see `CLOSED`). Words already held are not added again.
 */
export function addStarterWords(
  record: RecordEvent<NativeWordAddedEvent>,
  req: AddStarterRequest,
): Promise<AddStarterResult> {
  return addStarter(record, req, false);
}

/**
 * Second meanings for a learner who added the levels before words had them: only those
 * meanings' cards, and only for words the learner still holds (under the word's key or a
 * meaning of it), so a word taken out does not come back.
 */
export function addStarterMeanings(
  record: RecordEvent<NativeWordAddedEvent>,
  req: AddStarterRequest,
): Promise<AddStarterResult> {
  return addStarter(record, req, true);
}

async function addStarter(
  record: RecordEvent<NativeWordAddedEvent>,
  req: AddStarterRequest,
  meaningsOnly: boolean,
): Promise<AddStarterResult> {
  const levels = new Set(req.levels);
  const heldKeys = [...req.held].filter(([, c]) => c.length).map(([k]) => k);
  const holdsWord = (key: string, except: string) =>
    heldKeys.some((k) => k !== except && (k === key || k.startsWith(`${key}~`)));
  const tags = starterTags(req.tags);
  const notes: NativeNote[] = [];
  const cards: NativeCard[] = [];
  let skipped = 0;
  const add = (note: NativeNote, level: number, position: number) => {
    notes.push(note);
    cards.push({ id: note.id + 1, noteId: note.id, ord: 0, deck: starterDeck(level), position });
  };
  for (const w of [...req.words].sort((a, b) => a.rank - b.rank)) {
    if (!meaningsOnly && levels.has(starterLevelOfRank(w.rank))) {
      if (req.held.get(starterKey(w))?.length) skipped++;
      else add(await starterNote(w, tags), starterLevelOfRank(w.rank), w.rank);
    }
    if (w.second && levels.has(secondLevel(w))) {
      const note = await starterSecondNote(w, tags);
      if (req.held.get(note.key!)?.length) skipped++;
      else if (meaningsOnly && !holdsWord(starterKey(w), note.key!)) continue;
      else add(note, secondLevel(w), secondRank(w));
    }
  }
  const decks = [...new Set(cards.map((c) => c.deck))];
  for (let i = 0; i < notes.length; i += NOTES_PER_EVENT) {
    const chunk = cards.slice(i, i + NOTES_PER_EVENT);
    await record({
      type: "NativeNotesAdded",
      lang: req.lang,
      origin: "vuurtoren",
      notetypes: [VUURTOREN_NOTETYPE],
      decks: [...new Set(chunk.map((c) => c.deck))].map((name) => ({ name, options: CLOSED })),
      notes: notes.slice(i, i + NOTES_PER_EVENT),
      cards: chunk,
    });
    req.onProgress?.(Math.min(notes.length, i + NOTES_PER_EVENT), notes.length);
  }
  return { added: notes.length, skipped, decks };
}

/** The levels a learner has, from their deck names. */
export function starterLevelsHeld(decks: readonly { name: string }[]): number[] {
  return decks
    .map((d) => starterLevelOf(d.name))
    .filter((l): l is number => l !== null)
    .sort((a, b) => a - b);
}
