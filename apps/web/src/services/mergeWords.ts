/**
 * One card per word. A word held twice (the same key) merges by itself; a near match ("fiets" / "de
 * fiets" with another key, a plural, one letter off) is
 * shown as a pair for the learner to decide. A merge keeps the note with the most answers (on a
 * tie one from Anki or a file, then the oldest), so its review history stays, and fills in what
 * it lacks from the other note: the article, a meaning, the sentence, the recordings, and the
 * other word as an alias. `mergeWords` works out what one card of a word gets from all of its notes,
 * their answers included. `exactMerges` removes only Vuurtoren's own copies (starter words, Add to
 * my words) and leaves their answers.
 */
import { VUURTOREN_NOTETYPE, cleanField } from "@app/anki";
import {
  type CardReview,
  type CardSchedule,
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  replayReviews,
  splitMeaningKey,
} from "@app/core";
import type { AppEvent, NativeNoteFill, NativeWordNote } from "@app/db";

export interface MergePlan {
  /** The note that stays, and what it gets from the others. */
  keep: number;
  fill: NativeNoteFill;
  remove: number[];
}

/** A near match for the learner to decide. */
export interface NearPair {
  /** The note that would stay (most answers), then the one that would go. */
  keep: NativeWordNote;
  drop: NativeWordNote;
  /** Why they look alike. */
  why: "form" | "spelling";
}

/** Which note stays: the most answers, then one from Anki or a file, then the oldest. */
function better(a: NativeWordNote, b: NativeWordNote): number {
  return (
    b.reviews - a.reviews ||
    Number(a.origin === "vuurtoren") - Number(b.origin === "vuurtoren") ||
    a.note.id - b.note.id
  );
}

/** Texts that differ only in case or spaces are the same. */
const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * What `keep` lacks and `others` have; their keys become aliases. A translation and a recording of
 * a sentence come only from a note with that sentence.
 */
export function fillFrom(keep: NativeWordNote, others: readonly NativeWordNote[]): NativeNoteFill {
  const fill: NativeNoteFill = {};
  const take = (
    from: readonly NativeWordNote[],
    keys: readonly Exclude<keyof NativeNoteFill, "aliases">[],
  ) => {
    for (const k of keys) {
      if (keep.note[k]) continue;
      const v = from.find((o) => o.note[k])?.note[k];
      if (v) fill[k] = v;
    }
  };
  take(others, ["article", "gloss", "sentence", "audio"]);
  const sentence = same(keep.note.sentence ?? fill.sentence ?? "");
  take(
    others.filter((o) => same(o.note.sentence ?? "") === sentence),
    ["sentenceTranslation", "sentenceAudio"],
  );
  const aliases = others
    .flatMap((o) => [o.note.key ?? "", ...(o.note.aliases ?? [])])
    .filter((a) => a && a !== keep.note.key && !(keep.note.aliases ?? []).includes(a));
  if (aliases.length) fill.aliases = [...new Set(aliases)];
  return fill;
}

/** Words held twice under the same key: the merges that need no question. */
export function exactMerges(notes: readonly NativeWordNote[]): MergePlan[] {
  const byKey = new Map<string, NativeWordNote[]>();
  for (const n of notes) {
    const key = n.note.key;
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), n]);
  }
  const plans: MergePlan[] = [];
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const keep = [...group].sort(better)[0]!;
    const gone = group.filter((n) => n !== keep && n.origin === "vuurtoren");
    if (!gone.length) continue;
    plans.push({
      keep: keep.note.id,
      fill: fillFrom(keep, gone),
      remove: gone.map((n) => n.note.id),
    });
  }
  return plans;
}

/** Cards of one direction that become one. */
interface CardMerge {
  card: number;
  /** The cards whose answers go to `card`. */
  from: number[];
  /** The schedule of `card` after it; null when it is new. */
  schedule: CardSchedule | null;
  /** On hold after it: only when all of the studied cards were, or all of them when none was studied. */
  suspended: boolean;
}

/** A card that goes to the note that stays, which has no card of that direction. */
interface CardMove {
  card: number;
  note: number;
}

/** One word held by two or more notes: the note that stays, and what it gets. */
export interface WordMerge {
  keep: number;
  from: number[];
  fill: NativeNoteFill;
  /** What the others say differently and `keep` does not have yet, to add to its own `more`. */
  more: NonNullable<NativeNote["more"]>;
  /** Tags of the others that `keep` does not have. */
  tags?: string[];
  cards: CardMerge[];
  moves: CardMove[];
}

const secondOf = (at: number) => Math.floor(at / 1000);

/**
 * The answers of several cards by time. Two answers in the same second with the same rating are one
 * answer that came in twice.
 */
export function joinReviews(lists: readonly (readonly CardReview[])[]): CardReview[] {
  const seen = new Set<string>();
  return lists
    .flat()
    .sort((a, b) => a.at - b.at || a.rating - b.rating || a.cardId - b.cardId)
    .filter((r) => {
      const id = `${secondOf(r.at)}:${r.rating}`;
      return !seen.has(id) && !!seen.add(id);
    });
}

/**
 * A card's answers since it was last made new, without the manual changes. `replayReviews` reads a
 * manual change before a "learn" answer as a reset, and in joined histories that answer can be the
 * other card's first one.
 */
function answersThatCount(reviews: readonly CardReview[]): CardReview[] {
  const sorted = [...reviews].sort((a, b) => a.at - b.at);
  let out: CardReview[] = [];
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
 * queue (date, interval, state) of the card answered last. A card without a schedule is new, or was
 * made new again, so its answers say nothing about the memory now.
 *
 * Some schedules know more than the answers do: the word was marked known, or Anki did not have the
 * card's history. When that is newer than every answer, the strongest memory and the latest date
 * hold. When such a card was answered since, its date holds like any other, and its memory unless
 * the answers together give a stronger one.
 */
function joinedSchedule(
  cards: readonly NativeCard[],
  reviews: ReadonlyMap<number, readonly CardReview[]>,
  ctx: { options: DeckOptions; params: number[] },
): CardSchedule | null {
  const studied = cards.flatMap((c) =>
    c.schedule
      ? [{ schedule: c.schedule, answers: answersThatCount(reviews.get(c.id) ?? []) }]
      : [],
  );
  if (!studied.length) return null;
  const schedules = studied.map((s) => s.schedule);
  const last = highest(studied, (s) => s.schedule.lastReview);
  if (studied.length === 1) return last.schedule;
  const answers = joinReviews(studied.map((s) => s.answers));
  const replayed = replayReviews(answers, ctx);
  const newest = answers.at(-1);
  const stability = (s: CardSchedule) => s.stability;
  let memory: CardSchedule;
  let date = last.schedule;
  if (!replayed || !newest || secondOf(newest.at) < secondOf(last.schedule.lastReview)) {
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

const PICTURE = /<img\b[^>]*>/gi;
const SOUND = /\[sound:[^\]]*\]/gi;

/** A picture by its file, however the tag is written. */
const pictureId = (tag: string) =>
  /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)?.slice(1).find(Boolean) ?? tag;

/** Values not met before, by `id`; starts with the ones the note has. */
function fresh(has: readonly string[], id: (s: string) => string) {
  const seen = new Set(has.map(id));
  const added: string[] = [];
  return {
    added,
    add(values: readonly (string | undefined)[]) {
      for (const v of values) {
        if (!v || !id(v) || seen.has(id(v))) continue;
        seen.add(id(v));
        added.push(v);
      }
    },
  };
}

/** The sentences of the others, each with its own translation. */
function furtherSentences(keep: NativeNote, others: readonly NativeNote[]) {
  type Sentence = { text: string; translation?: string };
  const sentencesOf = (n: NativeNote): Sentence[] => [
    ...(n.sentence
      ? [
          {
            text: n.sentence,
            ...(n.sentenceTranslation ? { translation: n.sentenceTranslation } : {}),
          },
        ]
      : []),
    ...(n.more?.sentences ?? []),
  ];
  const has = sentencesOf(keep);
  const added: Sentence[] = [];
  for (const s of others.flatMap(sentencesOf)) {
    const alike = [...has, ...added].filter((x) => same(x.text) === same(s.text));
    const translation = s.translation && same(s.translation);
    if (alike.some((x) => !translation || same(x.translation ?? "") === translation)) continue;
    const bare = added.find((x) => alike.includes(x) && !x.translation);
    if (bare && s.translation) bare.translation = s.translation;
    else added.push({ ...s });
  }
  return added;
}

/** What `others` have that `keep` (filled in already) says differently or does not have. */
function furtherContent(keep: NativeNote, others: readonly NativeNote[]): WordMerge["more"] {
  const found = (n: NativeNote, what: RegExp) => n.fields.flatMap((f) => f.match(what) ?? []);
  const glossesOf = (n: NativeNote) => [n.gloss ?? "", ...(n.more?.glosses ?? [])];
  const picturesOf = (n: NativeNote) => [...found(n, PICTURE), ...(n.more?.pictures ?? [])];
  const audioOf = (n: NativeNote) => [
    n.audio ?? "",
    n.sentenceAudio ?? "",
    ...found(n, SOUND),
    ...(n.more?.audio ?? []),
  ];

  const glosses = fresh(glossesOf(keep), same);
  const pictures = fresh(picturesOf(keep), pictureId);
  const audio = fresh(audioOf(keep), (s) => s.trim());
  const fields = fresh([...keep.fields.map(cleanField), ...(keep.more?.fields ?? [])], same);
  for (const n of others) {
    glosses.add(glossesOf(n));
    pictures.add(picturesOf(n));
    audio.add(audioOf(n));
    fields.add(n.more?.fields ?? []);
    // Vuurtoren's own word type has no other fields than the ones above and the source.
    if (n.notetypeId === VUURTOREN_NOTETYPE.id) continue;
    const word = splitMeaningKey(n.key ?? "").lemma;
    // "het bank" beside "de bank" is something the learner wrote, so it stays as text.
    const article = keep.article === n.article ? n.article : undefined;
    const known = new Set(
      [
        word,
        article ? `${article} ${word}` : "",
        ...(n.aliases ?? []),
        n.gloss ?? "",
        n.sentence ?? "",
        n.sentenceTranslation ?? "",
      ].map(same),
    );
    fields.add(n.fields.map(cleanField).filter((f) => !known.has(same(f))));
  }
  const sentences = furtherSentences(keep, others);
  return {
    ...(glosses.added.length ? { glosses: glosses.added } : {}),
    ...(sentences.length ? { sentences } : {}),
    ...(pictures.added.length ? { pictures: pictures.added } : {}),
    ...(audio.added.length ? { audio: audio.added } : {}),
    ...(fields.added.length ? { fields: fields.added } : {}),
  };
}

function groupBy<K, X>(list: readonly X[], keyOf: (x: X) => K): Map<K, X[]> {
  const out = new Map<K, X[]>();
  for (const x of list) {
    const group = out.get(keyOf(x));
    if (group) group.push(x);
    else out.set(keyOf(x), [x]);
  }
  return out;
}

/** Says how a note came in, not what the learner calls it: it makes a new word count as not met. */
const STARTER_TAG = "vuurtoren::starter";

/**
 * Every word held twice or more under the same key, wherever its notes came from: the note that
 * stays (`better`) and what it gets. Nothing of the others is lost: their answers go to the card of
 * the same direction, or the card itself moves, and their content fills gaps or goes into `more`.
 * The result is the same in whatever order the notes, cards and answers are given.
 */
export function mergeWords(
  notes: readonly NativeWordNote[],
  cards: readonly NativeCard[],
  reviews: ReadonlyMap<number, readonly CardReview[]>,
  deps: { options(deck: string): DeckOptions; params: number[] },
): WordMerge[] {
  const byKey = groupBy(
    notes.filter((n) => n.note.key),
    (n) => n.note.key!,
  );
  const cardsOf = groupBy(cards, (c) => c.noteId);
  const merges: WordMerge[] = [];
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort(better);
    const keep = sorted[0]!;
    const others = sorted.slice(1);
    const fill = fillFrom(keep, others);
    const tags = fresh([...keep.note.tags, STARTER_TAG], (t) => t);
    tags.add(others.flatMap((o) => o.note.tags));
    const merge: WordMerge = {
      keep: keep.note.id,
      from: others.map((o) => o.note.id).sort((a, b) => a - b),
      fill,
      more: furtherContent(
        { ...keep.note, ...fill },
        others.map((o) => o.note),
      ),
      ...(tags.added.length ? { tags: tags.added } : {}),
      cards: [],
      moves: [],
    };
    // The cards of the note that stays come first, then the others' in the same order as the notes.
    const all = sorted.flatMap((n) =>
      [...(cardsOf.get(n.note.id) ?? [])].sort((a, b) => a.id - b.id),
    );
    const directions = [...groupBy(all, (c) => c.ord)].sort(([a], [b]) => a - b);
    for (const [, [card, ...gone]] of directions) {
      if (!card) continue;
      if (card.noteId !== keep.note.id) merge.moves.push({ card: card.id, note: keep.note.id });
      if (!gone.length) continue;
      const joined = [card, ...gone];
      // A starter card not met yet says nothing about a card the learner put on hold.
      const studied = joined.filter((c) => c.schedule);
      merge.cards.push({
        card: card.id,
        from: gone.map((c) => c.id).sort((a, b) => a - b),
        schedule: joinedSchedule(joined, reviews, {
          options: deps.options(card.deck),
          params: deps.params,
        }),
        suspended: (studied.length ? studied : joined).every((c) => c.suspended === true),
      });
    }
    merges.push(merge);
  }
  return merges.sort((a, b) => a.keep - b.keep);
}

/** One letter added, left out or changed. */
function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Endings that make a Dutch plural or another form of the same word. */
const FORM_ENDINGS = ["en", "s", "n", "e", "'s", "tje", "je"];

function looksLike(a: string, b: string): NearPair["why"] | null {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (FORM_ENDINGS.some((end) => long === short + end)) return "form";
  if (short.length >= 5 && oneOff(a, b)) return "spelling";
  return null;
}

/**
 * Near matches between different keys, after the exact merges: a key that is the other's alias
 * or a form of it, or one letter off (five letters or more). Pairs the learner kept apart
 * (`kept`: "id-id", smaller id first) are left out.
 */
export function nearPairs(
  notes: readonly NativeWordNote[],
  kept: ReadonlySet<string> = new Set(),
): NearPair[] {
  const words = notes.filter((n) => n.note.key);
  // Compare within the same first two letters: a word and its forms share them.
  const buckets = new Map<string, NativeWordNote[]>();
  for (const n of words) {
    const head = n.note.key!.slice(0, 2);
    buckets.set(head, [...(buckets.get(head) ?? []), n]);
  }
  const pairs: NearPair[] = [];
  for (const group of buckets.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i]!;
        const b = group[j]!;
        const [ka, kb] = [a.note.key!, b.note.key!];
        if (ka === kb) continue;
        const id = [a.note.id, b.note.id].sort((x, y) => x - y).join("-");
        if (kept.has(id)) continue;
        const alias = (a.note.aliases ?? []).includes(kb) || (b.note.aliases ?? []).includes(ka);
        const why = alias ? "form" : looksLike(ka, kb);
        if (!why) continue;
        const [keep, drop] = better(a, b) <= 0 ? [a, b] : [b, a];
        pairs.push({ keep, drop, why });
      }
    }
  }
  return pairs;
}

/** The pair's id for "Keep both": the two note ids, smaller first. */
export function pairId(p: NearPair): string {
  return [p.keep.note.id, p.drop.note.id].sort((x, y) => x - y).join("-");
}

/** The events that carry out merges: fill the notes that stay, then remove the others. */
export function mergeEvents(lang: string, plans: readonly MergePlan[]): AppEvent[] {
  const fills = plans
    .filter((p) => Object.keys(p.fill).length)
    .map((p) => ({ id: p.keep, fill: p.fill }));
  const remove = plans.flatMap((p) => p.remove);
  return [
    ...(fills.length ? [{ type: "NativeNotesFilled" as const, lang, notes: fills }] : []),
    ...(remove.length ? [{ type: "NativeNotesRemoved" as const, lang, noteIds: remove }] : []),
  ];
}
