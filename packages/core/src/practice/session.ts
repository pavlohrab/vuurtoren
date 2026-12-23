import { generate, withoutMetSentence } from "./generate.js";
import { splitMeaningKey } from "../meaning.js";
import { forKind, pairsCard, samePair } from "./lesson.js";
import { shuffle, type Rng } from "./rng.js";
import {
  type Exercise,
  type ExerciseKind,
  type ItemState,
  type SessionOptions,
  type Skill,
  type WordData,
} from "./types.js";

const ALL_SKILLS: readonly Skill[] = ["recognition", "gender", "form", "recall", "listening"];
const KINDS_BY_SKILL: Record<Skill, ExerciseKind[]> = {
  recognition: ["meaning-choice", "word-choice", "cloze-choice"],
  recall: ["cloze-typed"],
  form: ["perfect", "separable", "verb-form", "adjective-e", "scramble"],
  gender: ["gender"],
  listening: ["dictation"],
};

/** Order in which word states are offered as new items (lower first). */
const NEW_STATE_RANK: Partial<Record<WordData["state"], number>> = {
  learning: 0,
  known: 1,
  seen: 2,
  unknown: 3,
};

interface Item {
  key: string;
  skill: Skill;
}

const pairId = (key: string, skill: Skill) => `${key}\u0000${skill}`;

/**
 * Try the kinds, least-used kind first (ties in random order), until one generates.
 * Updates `usage` so kinds vary across the session.
 */
function exerciseFor(
  from: readonly ExerciseKind[],
  word: WordData,
  pool: readonly WordData[],
  usage: Map<ExerciseKind, number>,
  rng: Rng,
  coverage?: number,
): Exercise | null {
  const kinds = shuffle(from, rng).sort((a, b) => (usage.get(a) ?? 0) - (usage.get(b) ?? 0));
  for (const kind of kinds) {
    const from = coverage === undefined ? word : forKind(word, kind, coverage);
    const made = generate(kind, from, pool, rng);
    if (made) {
      const ex = withoutMetSentence(made);
      usage.set(kind, (usage.get(kind) ?? 0) + 1);
      // A sentence used once in the lesson steps back, so the word's other exercises show
      // another one where it has one. (Word order and dictation carry their sentence as the
      // answer.)
      const used = word.sentences.find(
        (s) => s.text === ex.prompt.sentence || s.text === ex.answer,
      );
      if (used) used.variety = (used.variety ?? 0) + 5;
      return ex;
    }
  }
  return null;
}

/**
 * Reorder a segment greedily, keeping priority order but avoiding the same key (and, when
 * possible, the same skill) twice in a row. `last` carries over from the previous segment.
 */
function spread(items: Exercise[], last: Exercise | undefined): Exercise[] {
  const left = [...items];
  const out: Exercise[] = [];
  let prev = last;
  while (left.length) {
    // A key holding at least half of what remains must be spread now, or it ends up adjacent.
    const counts = new Map<string, number>();
    for (const e of left) counts.set(e.key, (counts.get(e.key) ?? 0) + 1);
    const crowded = [...counts].find(([, n]) => n * 2 >= left.length && left.length > 1)?.[0];
    let i = left.findIndex((e) => e.key === crowded && e.key !== prev?.key);
    if (i < 0) i = left.findIndex((e) => e.key !== prev?.key && e.skill !== prev?.skill);
    if (i < 0) i = left.findIndex((e) => e.key !== prev?.key);
    if (i < 0) i = 0;
    const [e] = left.splice(i, 1);
    out.push(e!);
    prev = e;
  }
  return out;
}

/** Words on one card of pairs. */
const PAIRS = 5;
/** How many cards of pairs a session of `size` exercises has: a card takes the time of five. */
export const pairCardsIn = (size: number): number => Math.max(1, Math.round(size / PAIRS));

/** Puts `w` on a card, if need be by moving another word to a card with room. */
function deal(w: WordData, cards: WordData[][]): boolean {
  const fits = (x: WordData, card: readonly WordData[]) => !card.some((y) => samePair(x, y));
  const room = () => cards.filter((c) => c.length < PAIRS).sort((a, b) => a.length - b.length);
  const free = room().find((c) => fits(w, c));
  if (free) {
    free.push(w);
    return true;
  }
  for (const card of cards.filter((c) => c.length === PAIRS && fits(w, c)))
    for (const x of card) {
      const other = room().find((c) => fits(x, c));
      if (!other) continue;
      other.push(x);
      card.splice(card.indexOf(x), 1, w);
      return true;
    }
  return false;
}

/**
 * At most `most` cards of five pairs, from the first words that can be dealt. Two words that one
 * English is right for are never on one card.
 */
function pairCards(words: readonly WordData[], most: number, rng: Rng): Exercise[] {
  for (let n = Math.min(most, Math.floor(words.length / PAIRS)); n > 0; n--) {
    const cards = Array.from({ length: n }, (): WordData[] => []);
    let dealt = 0;
    for (const w of words) {
      if (dealt === n * PAIRS) break;
      if (deal(w, cards)) dealt++;
    }
    if (dealt === n * PAIRS)
      return cards.map((card) => pairsCard(card, rng)).filter((ex) => ex !== null);
  }
  return [];
}

/** A session of chosen kinds (`SessionOptions.kinds`). A word and its meanings are asked once. */
function sessionOfKinds(
  words: readonly WordData[],
  kinds: readonly ExerciseKind[],
  opts: SessionOptions,
  rng: Rng,
): Exercise[] {
  const taken = new Set<string>();
  /** True for the first of a word and its meanings that `use` accepts. */
  const once = (w: WordData, use: () => boolean) => {
    const { lemma } = splitMeaningKey(w.key);
    if (taken.has(lemma) || !use()) return false;
    taken.add(lemma);
    return true;
  };
  const asked = words.filter((w) => w.state !== "ignored" && !opts.othersOnly?.has(w.key));
  if (kinds.length > 0 && kinds.every((k) => k === "pairs")) {
    const withEnglish = asked.filter((w) => once(w, () => !!w.glosses[0]?.trim()));
    return pairCards(withEnglish, pairCardsIn(opts.size), rng);
  }
  const usage = new Map<ExerciseKind, number>();
  const out: Exercise[] = [];
  for (const w of asked) {
    if (out.length >= opts.size) break;
    once(w, () => {
      const ex = exerciseFor(kinds, w, words, usage, rng, opts.coverage);
      if (ex) out.push(ex);
      return ex !== null;
    });
  }
  return out;
}

/**
 * Build a practice session.
 * 1. Due pairs (due <= now), most overdue first.
 * 2. New pairs (never practised) up to `opts.newItems`: words in "learning" state with low
 *    pKnown first, then known, seen, unknown; ignored words are skipped.
 * 3. If still short of `opts.size`, filler: pairs not yet due, soonest due first.
 * Kinds are chosen per skill from what each word supports, least-used kind first. Within each
 * segment the order avoids repeating a key back to back and prefers alternating skills.
 * Deterministic for a given rng. Exercises are only generated for pairs whose word supports
 * the skill; others are skipped.
 * With `opts.kinds` it is a session of these kinds instead (`sessionOfKinds`).
 */
export function buildSession(
  words: readonly WordData[],
  states: readonly ItemState[],
  opts: SessionOptions,
  rng: Rng,
): Exercise[] {
  if (opts.kinds) return sessionOfKinds(words, opts.kinds, opts, rng);
  const allowed = new Set<Skill>(opts.skills ?? ALL_SKILLS);
  const byKey = new Map(words.map((w) => [w.key, w]));
  const tracked = new Set(states.map((s) => pairId(s.key, s.skill)));
  const asked = (key: string) => !opts.othersOnly?.has(key);
  const usable = states.filter((s) => allowed.has(s.skill) && byKey.has(s.key) && asked(s.key));
  const asItem = (s: ItemState): Item => ({ key: s.key, skill: s.skill });

  const due = usable
    .filter((s) => s.due <= opts.now)
    .sort((a, b) => a.due - b.due)
    .map(asItem);
  const upcoming = usable
    .filter((s) => s.due > opts.now)
    .sort((a, b) => a.due - b.due)
    .map(asItem);

  const usage = new Map<ExerciseKind, number>();
  const make = (item: Item) =>
    exerciseFor(KINDS_BY_SKILL[item.skill], byKey.get(item.key)!, words, usage, rng);
  const dueEx = collect(due, opts.size, make);
  if (opts.dueOnly) return spread(dueEx, undefined);

  const newEx: Exercise[] = [];
  const newCap = Math.min(opts.newItems, opts.size - dueEx.length);
  // Ties (many words share a state and recall) go to more frequent words, not the alphabet.
  const candidates = words
    .filter((w) => w.state !== "ignored" && asked(w.key))
    .map((w) => ({ w, tie: rng() }))
    .sort(
      (x, y) =>
        (NEW_STATE_RANK[x.w.state] ?? 9) - (NEW_STATE_RANK[y.w.state] ?? 9) ||
        x.w.pKnown - y.w.pKnown ||
        y.w.zipf - x.w.zipf ||
        x.tie - y.tie,
    )
    .map((c) => c.w);
  // Round-robin: every word gets its first new skill before any word gets a second one, so a
  // session spreads over many words instead of drilling one word in every skill.
  // Each word starts at a different skill, so the session also spreads over skills.
  const pending = new Map(
    candidates.map((w, n) => {
      const open = ALL_SKILLS.filter((sk) => allowed.has(sk) && !tracked.has(pairId(w.key, sk)));
      const k = open.length ? n % open.length : 0;
      return [w.key, [...open.slice(k), ...open.slice(0, k)]];
    }),
  );
  while (newEx.length < newCap) {
    let progressed = false;
    for (const w of candidates) {
      if (newEx.length >= newCap) break;
      const skills = pending.get(w.key)!;
      while (skills.length) {
        const skill = skills.shift()!;
        const ex = make({ key: w.key, skill });
        if (ex) {
          newEx.push(ex);
          progressed = true;
          break;
        }
      }
    }
    if (!progressed) break;
  }

  const fillEx =
    opts.allowUpcoming === false
      ? []
      : collect(upcoming, opts.size - dueEx.length - newEx.length, make);

  const a = spread(dueEx, undefined);
  const b = spread(newEx, a[a.length - 1]);
  const c = spread(fillEx, b[b.length - 1] ?? a[a.length - 1]);
  return [...a, ...b, ...c];
}

/** Generate exercises for items in order until `limit` exercises exist (skipping failures). */
function collect(items: Item[], limit: number, make: (i: Item) => Exercise | null): Exercise[] {
  const out: Exercise[] = [];
  for (const item of items) {
    if (out.length >= limit) break;
    const ex = make(item);
    if (ex) out.push(ex);
  }
  return out;
}
