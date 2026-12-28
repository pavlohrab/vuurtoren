/**
 * Two cards of one word become one: the schedule from all of their answers, and a note that takes
 * in what the other one had. The merge itself (mergeWords.ts in the web app) and its event in the
 * database use the same functions, so both read a history the same way.
 */
import { replayReviews } from "./schedule.js";
import { stripHtml } from "./text.js";
import type { CardReview, CardSchedule, DeckOptions, NativeNote } from "./types.js";

/** What a note keeps of other cards of its word, beside its own. */
export type MoreContent = NonNullable<NativeNote["more"]>;

/** Says how a note came in, not what the learner calls it: it makes a new word count as not met. */
export const STARTER_TAG = "vuurtoren::starter";

/**
 * Starter ids: rank × 2 (note) and + 1 (card) above this; Anki ids (ms since 2006) are larger.
 * Second meanings have the same scheme a billion higher.
 */
export const STARTER_ID_BASE = 1_000_000_000_000;
export const SECOND_ID_BASE = STARTER_ID_BASE + 1_000_000_000;
/** No starter note has an id from here on. */
export const STARTER_ID_END = SECOND_ID_BASE + 1_000_000_000;

const secondOf = (at: number) => Math.floor(at / 1000);

/** Two answers with the same id are one answer that came in twice. */
export const sameAnswerId = (r: Pick<CardReview, "at" | "rating">) =>
  `${secondOf(r.at)}:${r.rating}`;

/**
 * The answers of several cards by time. Two answers in the same second with the same rating are one
 * answer that came in twice. A copy from Anki does not know where it was given; the other one does.
 */
export function joinReviews(lists: readonly (readonly CardReview[])[]): CardReview[] {
  const joined = new Map<string, CardReview>();
  const sorted = lists
    .flat()
    .sort((a, b) => a.at - b.at || a.rating - b.rating || a.cardId - b.cardId);
  for (const r of sorted) {
    const id = sameAnswerId(r);
    const held = joined.get(id);
    if (!held) joined.set(id, r);
    else if (held.notBefore === undefined && r.notBefore !== undefined)
      joined.set(id, { ...held, notBefore: r.notBefore });
  }
  return [...joined.values()];
}

/**
 * A card's answers since it was last made new, without the manual changes. `replayReviews` reads a
 * manual change before a "learn" answer as a reset, and in joined histories that answer can be the
 * other card's first one.
 */
export function answersThatCount<R extends CardReview>(reviews: readonly R[]): R[] {
  const sorted = [...reviews].sort((a, b) => a.at - b.at);
  let out: R[] = [];
  sorted.forEach((r, i) => {
    if (r.rating !== 0) out.push(r);
    else if (sorted.slice(i + 1).find((x) => x.rating !== 0)?.kind === "learn") out = [];
  });
  return out;
}

/** The one with the highest value; the first of equals. */
const highest = <X>(list: readonly X[], value: (x: X) => number): X =>
  list.reduce((a, b) => (value(b) > value(a) ? b : a));

/**
 * The schedule of cards that become one: the memory from all of their answers, and the place in the
 * queue (date, interval, state) of the card answered last. `studied` has the cards with a schedule
 * and their reviews: a card without one is new, or was made new again, so its answers say nothing
 * about the memory now. Null when there are none.
 *
 * Some schedules know more than the answers do: the word was marked known, or Anki did not have the
 * card's history. When that is newer than every answer, the strongest memory and the latest date
 * hold, but not of a card whose word was forgotten since. When such a card was answered since, its
 * date holds like any other, and its memory unless the answers together give a stronger one.
 */
export function joinedSchedule(
  studied: readonly { schedule: CardSchedule; answers: readonly CardReview[] }[],
  ctx: { options: DeckOptions; params: readonly number[] },
): CardSchedule | null {
  if (!studied.length) return null;
  const cards = studied.map((s) => ({ ...s, answers: answersThatCount(s.answers) }));
  const last = highest(cards, (s) => s.schedule.lastReview);
  if (cards.length === 1) return last.schedule;
  const answers = joinReviews(cards.map((s) => s.answers));
  const replayed = replayReviews(answers, ctx);
  const newest = answers.at(-1);
  const stability = (s: CardSchedule) => s.stability;
  let memory: CardSchedule;
  let date = last.schedule;
  if (!replayed || !newest || secondOf(newest.at) < secondOf(last.schedule.lastReview)) {
    const forgotten = Math.max(...answers.map((r) => (r.rating === 1 ? r.at : -Infinity)));
    const schedules = cards.map((s) => s.schedule).filter((s) => s.lastReview >= forgotten);
    memory = highest([...schedules, ...(replayed ? [replayed] : [])], stability);
    date = highest(schedules, (s) => s.due);
  } else if (last.answers[0] && last.answers[0].kind !== "learn") {
    memory = highest([replayed, last.schedule], stability);
  } else {
    memory = replayed;
  }
  return {
    ...memory,
    due: date.due,
    scheduledDays: date.scheduledDays,
    state: date.state,
    learningSteps: date.learningSteps,
    lastReview: Math.max(newest?.at ?? 0, last.schedule.lastReview),
  };
}

/** Texts that differ only in case or spaces are the same. */
export const sameText = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const PICTURE = /<img\b[^>]*>/gi;
const SOUND = /\[sound:[^\]]*\]/gi;

/** The pictures and sounds in a note's fields, as Anki writes them. */
export const mediaIn = (fields: readonly string[]) => ({
  pictures: fields.flatMap((f) => f.match(PICTURE) ?? []),
  audio: fields.flatMap((f) => f.match(SOUND) ?? []),
});

/** A picture by its file, however the tag is written. */
const pictureId = (tag: string) =>
  /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)?.slice(1).find(Boolean) ?? tag;

/** The `values` not in `has` yet, once each, by `id`. */
export function notYet(
  has: readonly (string | undefined)[],
  values: readonly (string | undefined)[],
  id: (s: string) => string = (s) => s,
): string[] {
  const seen = new Set(has.map((v) => id(v ?? "")));
  return values.filter((v): v is string => {
    if (!v || !id(v) || seen.has(id(v))) return false;
    seen.add(id(v));
    return true;
  });
}

type Sentence = NonNullable<MoreContent["sentences"]>[number];

/** The sentences not in `has` yet, each with its own translation. */
function sentencesNotYet(has: readonly Sentence[], values: readonly Sentence[]): Sentence[] {
  const added: Sentence[] = [];
  for (const s of values) {
    const alike = [...has, ...added].filter((x) => sameText(x.text) === sameText(s.text));
    const translation = s.translation && sameText(s.translation);
    if (alike.some((x) => !translation || sameText(x.translation ?? "") === translation)) continue;
    const bare = added.find((x) => alike.includes(x) && !x.translation);
    if (bare && s.translation) bare.translation = s.translation;
    else added.push({ ...s });
  }
  return added;
}

const sentenceOf = (text: string, translation: string | undefined): Sentence => ({
  text,
  ...(translation ? { translation } : {}),
});

/** A note's own content and what it keeps beside it, as one list per kind. */
export function contentOf(n: NativeNote): Required<Omit<MoreContent, "fields">> {
  const media = mediaIn(n.fields);
  return {
    glosses: [...(n.gloss ? [n.gloss] : []), ...(n.more?.glosses ?? [])],
    sentences: [
      ...(n.sentence ? [sentenceOf(n.sentence, n.sentenceTranslation)] : []),
      ...(n.more?.sentences ?? []),
    ],
    pictures: [...media.pictures, ...(n.more?.pictures ?? [])],
    audio: [
      ...[n.audio, n.sentenceAudio].filter((a) => a !== undefined),
      ...media.audio,
      ...(n.more?.audio ?? []),
    ],
  };
}

/**
 * The further sentences of a note, as they stand around its own: the learner's before ours. A note
 * whose sentence has a recording of the audio pack shows our sentence; any other has the learner's.
 */
export function furtherSentences(n: NativeNote): { before: Sentence[]; after: Sentence[] } {
  const further = n.more?.sentences ?? [];
  return n.sentenceAudio ? { before: further, after: [] } : { before: [], after: further };
}

/** What `parts` have that `note` says differently or does not have, once each. */
export function newContent(note: NativeNote, parts: readonly MoreContent[]): MoreContent {
  const has = contentOf(note);
  const glosses = notYet(
    has.glosses,
    parts.flatMap((p) => p.glosses ?? []),
    sameText,
  );
  const sentences = sentencesNotYet(
    has.sentences,
    parts.flatMap((p) => p.sentences ?? []),
  );
  const pictures = notYet(
    has.pictures,
    parts.flatMap((p) => p.pictures ?? []),
    pictureId,
  );
  const audio = notYet(
    has.audio,
    parts.flatMap((p) => p.audio ?? []),
    (s) => s.trim(),
  );
  const texts = [...note.fields.map(stripHtml), ...(note.more?.fields ?? [])];
  const fields = notYet(
    texts,
    parts.flatMap((p) => p.fields ?? []),
    sameText,
  );
  return {
    ...(glosses.length ? { glosses } : {}),
    ...(sentences.length ? { sentences } : {}),
    ...(pictures.length ? { pictures } : {}),
    ...(audio.length ? { audio } : {}),
    ...(fields.length ? { fields } : {}),
  };
}

/** The content of a note that another note can take in. */
type NoteContent = Partial<
  Pick<
    NativeNote,
    | "article"
    | "gloss"
    | "sentence"
    | "sentenceTranslation"
    | "audio"
    | "sentenceAudio"
    | "aliases"
    | "tags"
    | "more"
  >
>;

/**
 * `note` with what `got` has: it fills what the note lacks, and what the note says differently goes
 * into `more`, once. A translation or recording that comes without its sentence is taken only when
 * it was made for this note (`forThis`).
 */
export function takeIn(note: NativeNote, got: NoteContent, forThis = false): NativeNote {
  const next: NativeNote = { ...note };
  const rest: MoreContent[] = [];
  if (got.article && !next.article) next.article = got.article;
  if (got.gloss && !next.gloss) next.gloss = got.gloss;
  else if (got.gloss) rest.push({ glosses: [got.gloss] });
  if (got.audio && !next.audio) next.audio = got.audio;
  else if (got.audio) rest.push({ audio: [got.audio] });

  if (got.sentence && !next.sentence) next.sentence = got.sentence;
  const own =
    !!next.sentence &&
    (got.sentence ? sameText(got.sentence) === sameText(next.sentence) : forThis);
  if (got.sentenceTranslation && own && !next.sentenceTranslation)
    next.sentenceTranslation = got.sentenceTranslation;
  else if (got.sentence)
    rest.push({ sentences: [sentenceOf(got.sentence, got.sentenceTranslation)] });
  else if (got.sentenceTranslation && own)
    rest.push({ sentences: [sentenceOf(next.sentence!, got.sentenceTranslation)] });
  if (got.sentenceAudio && own && !next.sentenceAudio) next.sentenceAudio = got.sentenceAudio;
  else if (got.sentenceAudio) rest.push({ audio: [got.sentenceAudio] });

  const aliases = notYet([next.key, ...(next.aliases ?? [])], got.aliases ?? []);
  if (aliases.length) next.aliases = [...(next.aliases ?? []), ...aliases];
  const tags = notYet([STARTER_TAG, ...next.tags], got.tags ?? []);
  if (tags.length) next.tags = [...next.tags, ...tags];

  const added = newContent(next, [...rest, got.more ?? {}]);
  if (Object.keys(added).length) {
    const more: Record<string, unknown[]> = { ...next.more };
    for (const [k, list] of Object.entries(added)) more[k] = [...(more[k] ?? []), ...list];
    next.more = more as MoreContent;
  }
  return next;
}
