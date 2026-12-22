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
  type DeckOptions,
  type NativeCard,
  type NativeNote,
  type MoreContent,
  STARTER_TAG,
  contentOf,
  joinedSchedule,
  newContent,
  notYet,
  sameText,
  splitMeaningKey,
} from "@app/core";
import type { AppEvent, NativeNoteFill, NativeWordNote, WordMerge } from "@app/db";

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
  const sentence = sameText(keep.note.sentence ?? fill.sentence ?? "");
  take(
    others.filter((o) => sameText(o.note.sentence ?? "") === sentence),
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

/** What `others` have that `keep` (filled in already) says differently or does not have. */
function furtherContent(keep: NativeNote, others: readonly NativeNote[]): MoreContent {
  const has = keep.fields.map(cleanField);
  return newContent(
    keep,
    others.map((n) => {
      // Vuurtoren's own word type has no other fields than the ones of `contentOf` and the source.
      if (n.notetypeId === VUURTOREN_NOTETYPE.id)
        return { ...contentOf(n), fields: n.more?.fields ?? [] };
      const word = splitMeaningKey(n.key ?? "").lemma;
      // "het bank" beside "de bank" is something the learner wrote, so it stays as text.
      const article = keep.article === n.article ? n.article : undefined;
      const known = [
        ...has,
        word,
        article ? `${article} ${word}` : "",
        ...(n.aliases ?? []),
        n.gloss,
        n.sentence,
        n.sentenceTranslation,
      ];
      const texts = notYet(known, n.fields.map(cleanField), sameText);
      return { ...contentOf(n), fields: [...(n.more?.fields ?? []), ...texts] };
    }),
  );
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

/** What a merge needs besides the notes: their cards, and each card's reviews. */
interface MergeDeps {
  cards: readonly NativeCard[];
  reviews: ReadonlyMap<number, readonly CardReview[]>;
  options(deck: string): DeckOptions;
  params: number[];
}

/**
 * The given notes (two or more) as one: the note that stays (`better`) and what it gets. Nothing of
 * the others is lost: their answers go to the card of the same direction, or the card itself moves,
 * and their content fills gaps or goes into `more`. The result is the same in whatever order the
 * notes, cards and answers are given.
 */
export function mergeGroup(group: readonly NativeWordNote[], deps: MergeDeps): WordMerge {
  const cardsOf = groupBy(deps.cards, (c) => c.noteId);
  const sorted = [...group].sort(better);
  const keep = sorted[0]!;
  const others = sorted.slice(1);
  const fill = fillFrom(keep, others);
  const tags = notYet(
    [STARTER_TAG, ...keep.note.tags],
    others.flatMap((o) => o.note.tags),
  );
  const merge: WordMerge = {
    keep: keep.note.id,
    from: others.map((o) => o.note.id).sort((a, b) => a - b),
    fill,
    more: furtherContent(
      { ...keep.note, ...fill },
      others.map((o) => o.note),
    ),
    ...(tags.length ? { tags } : {}),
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
    const from = gone.map((c) => c.id).sort((a, b) => a - b);
    // A starter card not met yet says nothing about a card the learner put on hold.
    const studied = joined.filter((c) => c.schedule);
    merge.cards.push({
      card: card.id,
      from,
      before: [card.id, ...from].map((id) => {
        const s = joined.find((c) => c.id === id)!.schedule;
        return s ? { lastReview: s.lastReview, due: s.due, stability: s.stability } : null;
      }),
      schedule: joinedSchedule(
        studied.map((c) => ({ schedule: c.schedule!, answers: deps.reviews.get(c.id) ?? [] })),
        {
          options: deps.options(card.deck),
          params: deps.params,
        },
      ),
      suspended: (studied.length ? studied : joined).every((c) => c.suspended === true),
    });
  }
  return merge;
}

/** Every word held twice or more under the same key, wherever its notes came from, as one. */
export function mergeWords(
  notes: readonly NativeWordNote[],
  cards: readonly NativeCard[],
  reviews: ReadonlyMap<number, readonly CardReview[]>,
  deps: Pick<MergeDeps, "options" | "params">,
): WordMerge[] {
  const byKey = groupBy(
    notes.filter((n) => n.note.key),
    (n) => n.note.key!,
  );
  const cardsOf = groupBy(cards, (c) => c.noteId);
  return [...byKey.values()]
    .filter((group) => group.length > 1)
    .map((group) =>
      mergeGroup(group, {
        ...deps,
        reviews,
        cards: group.flatMap((n) => cardsOf.get(n.note.id) ?? []),
      }),
    )
    .sort((a, b) => a.keep - b.keep);
}

/** Words per event. */
const MERGES_PER_EVENT = 200;

/** The events that carry out merges with everything both cards had. */
export function mergedEvents(lang: string, merges: readonly WordMerge[]): AppEvent[] {
  const events: AppEvent[] = [];
  for (let i = 0; i < merges.length; i += MERGES_PER_EVENT) {
    const some = merges.slice(i, i + MERGES_PER_EVENT);
    events.push({ type: "NativeCardsMerged", lang, merges: some });
  }
  return events;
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
