/**
 * Make an Anki word note a Vuurtoren word note, when words move in and in Settings → Cards and new
 * words. The note keeps its id, so its cards and their reviews stay. A word of the starter list
 * becomes the same note Vuurtoren makes for it (meaning, article, sentence, recordings) and goes
 * into its level; a rarer word gets the dictionary's meaning and goes to Rarer words. The note's
 * pictures are kept, on the back, and everything else it said is kept in `more`. Pure but for the
 * clip ids.
 */
import {
  DEFAULT_DECK_OPTIONS,
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  type NativeNotetype,
  type MoreContent,
  contentOf,
  escapeHtml,
  furtherSentences,
  newContent,
  notYet,
  sameText,
  splitMeaningKey,
  stripHtml,
} from "@app/core";
import { cleanField, fieldLines } from "./clean.js";
import { VUURTOREN_NOTETYPE, VUURTOREN_NOTETYPE_ANKI_ID } from "./native.js";
import { NOTE_FIELDS, TAG_MOVED } from "./note.js";
import {
  type StarterWord,
  starterDeck,
  starterKeys,
  starterLevelOfRank,
  starterNote,
  starterSecondNote,
  starterSecondPlace,
} from "./starter.js";
import { clipId, wordClipText } from "./audio.js";

/** Where words beyond the starter list go. */
export const RARER_DECK = "Vuurtoren · Rarer words";

/** The pictures of a note's fields, as Anki writes them (`<img src="…">`). */
export function picturesOf(fields: readonly string[]): string {
  return fields.flatMap((f) => f.match(/<img\b[^>]*>/gi) ?? []).join(" ");
}

const joinLines = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("<br>");

/** Where a note has its word. A note type that does not name the field has it where the key says. */
function wordPlace(note: NativeNote, type: NativeNotetype): number {
  const named = type.vocab ? type.fields.indexOf(type.vocab.word) : -1;
  if (named >= 0) return named;
  const forms = [splitMeaningKey(note.key ?? "").lemma, ...(note.aliases ?? [])].map(sameText);
  const word = (f: string) => sameText(cleanField(f)).replace(/^(?:de|het) /, "");
  return Math.max(
    0,
    note.fields.findIndex((f) => forms.includes(word(f))),
  );
}

/**
 * A note's fields for Anki, with what it keeps beside them (`more`): sentences by the sentence, the
 * other texts in Source, pictures and sounds in Picture. A note type without such a field has them
 * in its last one without a part on the card, else by the meaning. The word's field has the word
 * alone, since its text is the key of the card, so in a note type with no other field they stay in
 * Vuurtoren. The number of fields stays, since Anki does not update notes whose note type changed.
 */
export function fieldsWithMore(note: NativeNote, type: NativeNotetype): string[] {
  const fields = type.fields
    .map((_, i) => note.fields[i] ?? "")
    .concat(note.fields.slice(type.fields.length));
  const { more } = note;
  if (!more) return fields;
  const word = wordPlace(note, type);
  const { gloss, sentence, sentenceTranslation } = type.vocab ?? {};
  const place = (name: string | undefined, otherwise: number) => {
    const i = name === undefined ? -1 : type.fields.indexOf(name);
    return i < 0 || i === word ? otherwise : i;
  };
  const parts = [gloss, sentenceTranslation, sentence].map((name) => place(name, -1));
  // Not the first field: Anki sorts notes by it and finds duplicates with it.
  const free = type.fields.findLastIndex((_, i) => i > 0 && i !== word && !parts.includes(i));
  const spare = [free, ...parts, word === 0 ? -1 : 0].find((i) => i >= 0) ?? -1;
  const add = (i: number, before: string, after: string, join = joinLines) => {
    if (i >= 0) fields[i] = join(before, fields[i], after);
  };
  const html = (texts: readonly (string | undefined)[]) =>
    joinLines(...texts.map((t) => escapeHtml(t ?? "")));
  const texts = place("Source", spare);
  const { before, after } = furtherSentences(note);
  const dutch = place(sentence, texts);
  const english = place(sentenceTranslation, texts);
  if (sentence && type.fields[dutch] === sentence && type.fields[english] === sentenceTranslation) {
    // The English stands on the line of its sentence, so it is found again when the file comes in.
    const row = (s: { text: string; translation?: string }) => [s.text, s.translation ?? ""];
    const own = [fields[dutch]!, fields[english]!];
    const rows = [
      ...before.map((s) => row(s).map(escapeHtml)),
      ...(own.some(Boolean) ? [own] : []),
      ...after.map((s) => row(s).map(escapeHtml)),
    ];
    fields[dutch] = joinLines(...rows.map((r) => r[0]));
    fields[english] = rows
      .map((r) => r[1])
      .join("<br>")
      .replace(/(?:<br>)+$/, "");
  } else {
    add(dutch, html(before.map((s) => s.text)), html(after.map((s) => s.text)));
    const said = (list: typeof before) => html(list.map((s) => s.translation));
    add(english, said(before), said(after));
  }
  add(texts, "", html([...(more.glosses ?? []), ...(more.fields ?? [])]));
  // Clip ids are ours, and only `[sound:…]` tags name a file of the learner's.
  const media = [...(more.pictures ?? []), ...(more.audio ?? []).filter((a) => a.startsWith("["))];
  add(place("Picture", spare), "", media.join(" "), (...p) => p.filter(Boolean).join(" "));
  return fields;
}

/** Is it a note of Vuurtoren's own that comes back from Anki, from a file or after Move to Anki? */
const fromVuurtoren = (n: NativeNote) =>
  n.notetypeId === `anki:${VUURTOREN_NOTETYPE_ANKI_ID}` || n.tags.includes(TAG_MOVED);

/** The sentences of a note that Vuurtoren wrote (`fieldsWithMore`): a line each, with its English. */
function writtenSentences(n: NativeNote): NonNullable<MoreContent["sentences"]> {
  const at = (name: (typeof NOTE_FIELDS)[number]) =>
    (n.fields[NOTE_FIELDS.indexOf(name)] ?? "").split(/<br\s*\/?>/i).map(cleanField);
  const english = at("SentenceTranslation");
  const dutch = at("Sentence");
  // Changed in Anki since: which English belongs to which sentence is not known.
  if (dutch.length < english.length || !dutch.every(Boolean)) return contentOf(n).sentences;
  return dutch.map((text, i) => (english[i] ? { text, translation: english[i] } : { text }));
}

/** What `others` have that `keep` (filled in already) says differently or does not have. */
export function furtherContent(keep: NativeNote, others: readonly NativeNote[]): MoreContent {
  const has = keep.fields.map(cleanField);
  return newContent(
    keep,
    others.map((n) => {
      // Vuurtoren's own word type has no other fields than the ones of `contentOf` and the source.
      if (n.notetypeId === VUURTOREN_NOTETYPE.id)
        return { ...contentOf(n), fields: n.more?.fields ?? [] };
      const content = contentOf(n);
      if (fromVuurtoren(n)) content.sentences = writtenSentences(n);
      const lines = n.fields.map(fieldLines);
      // A meaning of several lines is as many meanings.
      const meanings = lines.find((l) => l.length > 1 && l.join(" ") === n.gloss);
      if (meanings) content.glosses = [...meanings, ...(n.more?.glosses ?? [])];
      const word = splitMeaningKey(n.key ?? "").lemma;
      // "het bank" beside "de bank" is something the learner wrote, so it stays as text.
      const article = keep.article === n.article ? n.article : undefined;
      const known = [
        ...has,
        word,
        article ? `${article} ${word}` : "",
        n.gloss,
        n.sentence,
        n.sentenceTranslation,
        ...content.glosses,
        ...content.sentences.flatMap((s) => [s.text, s.translation]),
      ];
      const said = new Set(known.map((k) => sameText(k ?? "")));
      // By line, so that a line which is kept already (the card's sentence) is not kept twice.
      // Nor the sentence of a line that has another one after it.
      const shown = [n.sentence, n.sentenceTranslation].filter((k) => k !== undefined);
      const after = (line: string) => {
        const k = shown.find((k) => k && line.startsWith(`${k} `));
        return k ? line.slice(k.length + 1) : line;
      };
      const rest = lines.flatMap((l) => (said.has(sameText(l.join(" "))) ? [] : l.map(after)));
      const texts = notYet(known, rest, sameText);
      return { ...content, fields: [...(n.more?.fields ?? []), ...texts] };
    }),
  );
}

/** A meaning Vuurtoren has for a word, and the key of its card. */
export interface KeyedMeaning {
  key: string;
  gloss: string;
  /** The article the dictionary gives this meaning. */
  article?: string;
}

const plainEnglish = (s: string) =>
  sameText(s.replace(/\([^)]*\)|[()[\]]/g, " ")).replace(/^(?:(?:an?|the|to) )+/, "");

/** A meaning whole, then its parts: "to lean, rest" is "lean, rest", "lean" and "rest". */
const waysToSay = (gloss: string) =>
  [gloss, ...gloss.split(/[,;/]/)].map(plainEnglish).filter(Boolean);

/**
 * The key a note's card belongs under: that of the meaning of ours its English says, else the
 * word's own, since we can't tell other words for a meaning ("bike") from another meaning. The
 * word's own meaning comes first when several fit.
 */
export function keyOfMeaning(note: NativeNote, meanings: readonly KeyedMeaning[]): string {
  const word = splitMeaningKey(note.key ?? "").lemma;
  const says = waysToSay(note.gloss ?? "");
  const fits = (m: KeyedMeaning) => waysToSay(m.gloss).some((w) => says.includes(w));
  if (meanings.some((m) => m.key === word && fits(m))) return word;
  const others = meanings.filter((m) => m.key !== word);
  const whole = others.find((m) => says[0] && waysToSay(m.gloss)[0] === says[0]);
  return (whole ?? others.find(fits))?.key ?? word;
}

export interface Converted {
  note: NativeNote;
  deck: string;
  /** Its place in the new queue. */
  position: number;
}

/** `made` in place of `old`, which keeps its id and tags and everything `made` does not say. */
function inPlaceOf(old: NativeNote, made: NativeNote): NativeNote {
  const note: NativeNote = {
    ...made,
    id: old.id,
    tags: old.tags,
    fields: [...made.fields, picturesOf(old.fields)],
  };
  const aliases = notYet([note.key], old.aliases ?? []);
  if (aliases.length) note.aliases = aliases;
  const more = furtherContent(note, [old]);
  if (Object.keys(more).length) note.more = more;
  return note;
}

/**
 * The Vuurtoren note for `note`: from the starter word when there is one, else from the
 * dictionary's meaning. With `meaning`, for that other meaning of the word (`keyOfMeaning`). Null
 * when we do not know the word.
 */
export async function convertWordNote(
  note: NativeNote,
  starter: StarterWord | undefined,
  dict: { gloss: string; article?: string; zipf?: number } | undefined,
  meaning?: KeyedMeaning,
): Promise<Converted | null> {
  if (starter?.second && meaning?.key === starterKeys(starter)[1]) {
    const { level, position } = starterSecondPlace(starter);
    const made = await starterSecondNote(starter, note.tags);
    return { note: inPlaceOf(note, made), deck: starterDeck(level), position };
  }
  if (starter && !meaning) {
    return {
      note: inPlaceOf(note, await starterNote(starter, note.tags)),
      deck: starterDeck(starterLevelOfRank(starter.rank)),
      position: convertedPosition(starter.rank, undefined),
    };
  }
  const key = meaning?.key ?? note.key;
  const gloss = meaning?.gloss ?? dict?.gloss;
  if (!gloss || !key) return null;
  const word = splitMeaningKey(key).lemma;
  // Another meaning can be of another gender, or no noun.
  const article = meaning ? meaning.article : (starter?.article ?? dict?.article);
  const made: NativeNote = {
    id: note.id,
    notetypeId: VUURTOREN_NOTETYPE.id,
    fields: [
      escapeHtml(article && !article.includes("/") ? `${article} ${word}` : word),
      escapeHtml(gloss),
      "",
      "",
      "",
    ],
    tags: note.tags,
    key,
    gloss,
    audio: await clipId("word", wordClipText(word, article)),
  };
  if (article) made.article = article;
  // Another meaning of a common word is not a rarer word.
  if (!meaning && dict?.zipf) made.zipf = dict.zipf;
  return {
    note: inPlaceOf(note, made),
    deck: RARER_DECK,
    position: convertedPosition(undefined, dict?.zipf),
  };
}

/**
 * Options of a deck the conversion makes: a level starts closed like the starter's (the
 * next level opens when one has no new cards left); Rarer words brings new cards as usual.
 */
export function convertedDeckOptions(name: string): DeckOptions {
  return name === RARER_DECK ? DEFAULT_DECK_OPTIONS : { ...DEFAULT_DECK_OPTIONS, newPerDay: 0 };
}

/** An Anki word note that can become a Vuurtoren word, with what it shows now. */
export interface WordToConvert {
  note: NativeNote;
  cards: NativeCard[];
  key: string;
  /** The note's word and meaning as its Anki fields have them. */
  word: string;
  gloss: string;
  hasPicture: boolean;
}

/**
 * The notes that can convert: word notes of an Anki note type (a word field, a key) whose cards
 * are one or two templates, so they map on Vuurtoren's Dutch → English and English → Dutch.
 * Sentence, grammar and cloze notes have no key, or are cloze, and stay as they are.
 */
export function wordsToConvert(col: {
  notetypes: readonly NativeNotetype[];
  notes: readonly NativeNote[];
  cards: readonly NativeCard[];
}): WordToConvert[] {
  const types = new Map(col.notetypes.map((t) => [t.id, t]));
  const cardsOf = new Map<number, NativeCard[]>();
  for (const c of col.cards) cardsOf.set(c.noteId, [...(cardsOf.get(c.noteId) ?? []), c]);
  const out: WordToConvert[] = [];
  for (const note of col.notes) {
    const type = types.get(note.notetypeId);
    const cards = cardsOf.get(note.id) ?? [];
    if (!type || type.id === VUURTOREN_NOTETYPE.id || type.kind !== "standard" || !type.vocab)
      continue;
    if (!note.key || !cards.length || cards.some((c) => c.ord > 1)) continue;
    const field = (name: string | undefined) => {
      const i = name ? type.fields.indexOf(name) : -1;
      return i < 0 ? "" : stripHtml(note.fields[i] ?? "").trim();
    };
    out.push({
      note,
      cards,
      key: note.key,
      word: field(type.vocab.word),
      gloss: field(type.vocab.gloss),
      hasPicture: picturesOf(note.fields) !== "",
    });
  }
  return out;
}

/** The Rarer words' groups, by wordfreq Zipf frequency (about the rank it stands for). */
export const RARER_GROUPS = [
  { label: "5,000–10,000", min: 3.5 },
  { label: "10,000–20,000", min: 3 },
  { label: "rarer", min: -Infinity },
] as const;

export const rarerGroupOf = (zipf: number) => RARER_GROUPS.find((g) => zipf >= g.min)!.label;

/**
 * Where a converted card goes in the new queue: a level word by its rank, a rarer word after
 * every starter word, more common first.
 */
export function convertedPosition(rank: number | undefined, zipf: number | undefined): number {
  return rank ?? 100_000 - Math.round((zipf ?? 0) * 1000);
}
