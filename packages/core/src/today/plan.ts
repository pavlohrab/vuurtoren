/**
 * The day plan of Today (spec S7, S12 to S14): the due words, new words, known checks, places
 * for sentences and grammar that fit in the minutes a day, and how much waits for later days.
 */
import { ALL_SKILLS, type Skill } from "../practice/types.js";
import { grammarSets } from "./grammar.js";
import {
  daySize,
  daySplit,
  FIRST_DAY_NEW_WORDS,
  grammarShare,
  type Minutes,
  NEW_WORDS_MIN,
  newWordPlaces,
  newWordRange,
  sentencesFor,
} from "./minutes.js";
import { firstLessonSize } from "./progress.js";
import { AWAY_DAYS, isItemRef, KNOWN_CHECKS_PER_DAY, ref } from "./refs.js";
import type { DayPlan, ItemRef, PlanStep, StopLevel } from "./types.js";

/** Known checks at the start of the day; the others come last. */
const CHECKS_FIRST = 3;
/** The part of the due words that is remembered on the day, about. The others get no sentence. */
const REMEMBERED_TODAY = 0.9;

/** A card or practice item due before the day's end. */
export interface DueEntry {
  ref: ItemRef;
  key: string;
  due: number;
  /** The chance that the learner still knows it now, 0 to 1. Only a day back reads it. */
  recall?: number;
}

export interface DayPlanInput {
  /** Start of the study day, ms. */
  day: number;
  dayEnd: number;
  stop: StopLevel;
  /**
   * The learner's first day: 10 new words and nothing else. Its `cards` are new cards without a
   * word, which take the places the words leave.
   */
  first: boolean;
  minutes: Minutes;
  /** Seconds an item. */
  pace: number;
  /**
   * Seconds a flashcard. With it the day is flashcards, places for sentences and grammar. Without it
   * the day is the one of 0.5.2, and `able` and `looked` are not read.
   */
  cardPace?: number;
  /**
   * Which words can have a sentence today: the due ones that were remembered on a day before, and
   * how many words are ready for one without being due.
   */
  able?: { due: ReadonlySet<string>; spare: number } | undefined;
  /** Words looked up in a lesson whose card had no answer since. They come first where they stand. */
  looked?: readonly string[];
  /** Items in a lesson. Only a day back reads it, for the cards of its first lesson. */
  lessonSize: number;
  /** Words with a card. Their practice items are retired (S9). */
  cardKeys: ReadonlySet<string>;
  /** All due cards. */
  cards: readonly DueEntry[];
  items: readonly DueEntry[];
  /** Keys marked I know it that wait for their check, oldest first. */
  knownChecks: readonly string[];
  /**
   * Saved words of the stop's list, never practiced, newest first. They count as the stop's words.
   * No key is in two of the lists of new words.
   */
  savedLevel: readonly string[];
  /** The other saved words never practiced, newest first. */
  saved: readonly string[];
  /** The stop's new words, then new words of lower levels. */
  level: readonly string[];
  /**
   * Words of lower levels that come before they are due. Only a day of 0.5.2 reads them, where they
   * take places of new words; by the rules of 0.5.3 they come as sentences (`able.spare`).
   */
  early: readonly DueEntry[];
  /** Words that take a place only when nothing else can. */
  tapped: readonly string[];
  /** The topics in the order of S17, and `grammarSaved` of the last plan. */
  grammar: {
    topics: readonly { topic: string; fresh: number }[];
    allMastered: boolean;
    saved: number;
  };
  away: { days: number } | null;
}

export function buildDayPlan(input: DayPlanInput): DayPlan {
  const { day, dayEnd, stop, minutes, pace, cardPace } = input;
  const head = {
    ...{ day, dayEnd, stop, minutes, pace },
    ...(cardPace !== undefined && { cardPace }),
  };
  if (input.first) {
    const words = [...input.savedLevel, ...input.level, ...input.saved, ...input.tapped].map(
      ref.newWord,
    );
    const items = [...words, ...input.cards.map((c) => c.ref)].slice(0, FIRST_DAY_NEW_WORDS);
    return { ...head, steps: step("words", items), spread: 0, grammarSaved: 0 };
  }

  const size = daySize(minutes, pace);
  const grammar = grammarSets({
    share: grammarShare(minutes, size, input.grammar.allMastered),
    saved: input.grammar.saved,
    topics: input.grammar.topics,
  });
  const exercises = grammar.sets.reduce((n, s) => n + s.size, 0);
  const due = [...input.cards, ...input.items.filter((i) => !input.cardKeys.has(i.key))];
  const { items, spread, sentences } =
    cardPace === undefined
      ? { ...wordsOf(input, due, size - exercises, size, 1), sentences: 0 }
      : cardWords(input, due, { minutes, pace, cardPace, grammar: exercises });
  const back = daysBackOf(input);

  return {
    ...head,
    steps: [
      ...step("words", items),
      ...step(
        "sentences",
        Array.from({ length: sentences }, (_, i) => ref.sentence(i)),
      ),
      ...grammar.sets.map((s): PlanStep => ({
        kind: "grammar",
        topic: s.topic,
        items: Array.from({ length: s.size }, (_, i) => ref.grammar(s.topic, i)),
      })),
    ],
    spread,
    grammarSaved: grammar.saved,
    ...(back && { away: { days: back.days } }),
  };
}

const step = (kind: "words" | "sentences", items: ItemRef[]): PlanStep[] =>
  items.length > 0 ? [{ kind, items }] : [];

const daysBackOf = ({ away }: DayPlanInput) => (away && away.days >= AWAY_DAYS ? away : null);

/** The flashcards of a day, and the places for sentences beside them. */
function cardWords(
  input: DayPlanInput,
  due: readonly DueEntry[],
  time: { minutes: Minutes; pace: number; cardPace: number; grammar: number },
) {
  const checked = new Set(input.knownChecks);
  const anyDue = due.some((e) => !checked.has(e.key));
  const pick = (able: number) => {
    const { cards } = daySplit({ ...time, able, anyDue });
    return { cards, ...wordsOf(input, due, cards, cards, NEW_WORDS_MIN) };
  };
  const ableOf = (kept: readonly DueEntry[]) => {
    const words = new Set(kept.filter((e) => input.able?.due.has(e.key)).map((e) => e.key));
    return words.size * REMEMBERED_TODAY + (input.able?.spare ?? 0);
  };
  // Which of the due words are in the day tells how many can have a sentence, so it is asked twice.
  const first = pick(Infinity);
  const words = pick(ableOf(first.kept));
  const sentences = sentencesFor({
    ...time,
    able: ableOf(words.kept),
    cards: words.items.length,
  });
  return { ...words, sentences };
}

/**
 * The words of a day with `room` places: checks, due words and new words. `size` is what the shares
 * of the new words and checks are of, and `least` the fewest new words.
 */
function wordsOf(
  input: DayPlanInput,
  due: readonly DueEntry[],
  room: number,
  size: number,
  least: number,
): { items: ItemRef[]; kept: DueEntry[]; spread: number } {
  // A grammar lesson can fill the smallest day, so the checks fit in the room too.
  const checked = input.knownChecks.slice(
    0,
    Math.min(KNOWN_CHECKS_PER_DAY, Math.floor(size / 4), room),
  );
  const checks = checked.map(ref.known);
  const free = room - checks.length;

  const looked = new Set(input.cardPace === undefined ? [] : input.looked);
  // The answer to a check is its word's answer of the day, so what is due of it waits.
  const pile = due
    .filter((e) => !checked.includes(e.key))
    .sort((a, b) => Number(looked.has(b.key)) - Number(looked.has(a.key)) || byDue(a, b));
  const range = newWordRange(input.minutes, size);
  const few = Math.max(least, range.few);
  const top = pile.length === 0 ? free : Math.max(few, range.most);
  const n = Math.min(free, Math.max(few, Math.min(top, free - pile.length)));
  const fresh = newWords(input, looked, n);
  const kept = pile.slice(0, free - fresh.length);

  const now = kept.filter((e) => looked.has(e.key));
  const others = kept.slice(now.length);
  const first = checks.slice(0, CHECKS_FIRST);
  const total = checks.length + kept.length + fresh.length;
  const old = daysBackOf(input)
    ? knownFirst(
        others,
        Math.max(0, firstLessonSize(total, input.lessonSize) - first.length - now.length),
      )
    : others;
  const refs = (list: readonly DueEntry[]) => list.map((e) => e.ref);
  return {
    items: [...refs(now), ...first, ...refs(old), ...fresh, ...checks.slice(CHECKS_FIRST)],
    kept,
    spread: due.length - kept.length,
  };
}

/** Earliest due first, ties by ref, so every device gets the same order. */
export function byDue(a: DueEntry, b: DueEntry): number {
  return a.due - b.due || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
}

/**
 * At most n new words. The looked-up ones come first, then saved words of the level, which count
 * for the level. Of the n places 3 in 10 are for the level and the rest for the other saved words,
 * and a looked-up word takes a place of its side. A place one side cannot fill goes to the other,
 * then to a tapped word.
 */
function newWords(input: DayPlanInput, looked: ReadonlySet<string>, n: number): ItemRef[] {
  const plain = (keys: readonly string[]) => keys.filter((k) => !looked.has(k)).map(ref.newWord);
  const lookedIn = (...lists: (readonly string[])[]) => {
    const all = new Set(lists.flat());
    return [...looked].filter((k) => all.has(k)).map(ref.newWord);
  };
  const early = input.cardPace === undefined ? input.early.map((e) => e.ref) : [];
  const places = newWordPlaces(n);
  const lookedLevel = lookedIn(input.savedLevel, input.level);
  const lookedSaved = lookedIn(input.saved, input.tapped);
  const savedLevel = plain(input.savedLevel);
  const levelRest = [...plain(input.level), ...early];

  const ofLevel = lookedLevel.length + savedLevel.length + levelRest.length;
  const mine = lookedSaved.slice(0, Math.max(places.saved, n - ofLevel));
  const own = lookedLevel.slice(0, n - mine.length);
  const first = savedLevel.slice(0, n - mine.length - own.length);
  const left = n - mine.length - own.length - first.length;
  const saved = plain(input.saved);
  const forLevel = Math.max(0, places.level - own.length - first.length);
  const fromLevel = Math.min(levelRest.length, Math.max(forLevel, left - saved.length));
  const fromSaved = Math.min(saved.length, left - fromLevel);
  const tapped = plain(input.tapped).slice(0, left - fromLevel - fromSaved);

  const taken = new Set([...mine, ...own]);
  return [
    ...[...looked].map(ref.newWord).filter((r) => taken.has(r)),
    ...first,
    ...saved.slice(0, fromSaved),
    ...levelRest.slice(0, fromLevel),
    ...tapped,
  ];
}

/**
 * The pile of a day back: the n entries the learner most likely still knows go first, for the
 * first lesson, and the others keep their order. An entry without a recall counts as least known.
 */
function knownFirst(pile: readonly DueEntry[], n: number): DueEntry[] {
  const first = [...pile].sort((a, b) => (b.recall ?? -1) - (a.recall ?? -1)).slice(0, n);
  const chosen = new Set(first);
  return [...first, ...pile.filter((e) => !chosen.has(e))];
}

/** The refs a graded answer does. A grammar topic answer does only the ones it carries. */
export function answerRefs(a: {
  key: string;
  skill: Skill;
  fromTopic?: boolean;
  planRefs?: readonly ItemRef[];
}): ItemRef[] {
  const word = a.fromTopic ? [] : [ref.item(a.key, a.skill), ref.newWord(a.key), ref.known(a.key)];
  return [...word, ...(a.planRefs ?? [])];
}

/**
 * The refs a card review does: the card, the practice items of its word (planned before the word
 * had a card) and, on the card's first review, the new word.
 */
export function reviewRefs(r: { cardId: number; key: string | null; first: boolean }): ItemRef[] {
  const { key } = r;
  if (key === null) return [ref.card(r.cardId)];
  return [
    ref.card(r.cardId),
    ...ALL_SKILLS.map((s) => ref.item(key, s)),
    ...(r.first ? [ref.newWord(key)] : []),
  ];
}

/**
 * Which of the plans for one moment holds: those of one day, or of two days that overlap because
 * they were made in different time zones. The earliest answer that does a ref of a plan
 * older than itself decides, and the newest of the older plans with that ref holds. With no such
 * answer it is the newest plan. A plan of a later day counts as newer. The result depends only on the plans and answers, so devices
 * agree. `hlc` sorts as text.
 */
export function choosePlan<P extends { hlc: string; plan: DayPlan }>(
  plans: readonly P[],
  answers: readonly { hlc: string; at: number; refs: readonly ItemRef[] }[],
): P | null {
  const newestFirst = plans
    .map((p) => ({ p, refs: new Set(p.plan.steps.flatMap((s) => s.items)) }))
    .sort(
      (a, b) => b.p.plan.day - a.p.plan.day || (a.p.hlc < b.p.hlc ? 1 : a.p.hlc > b.p.hlc ? -1 : 0),
    );
  let first: { hlc: string; plan: P } | null = null;
  for (const a of answers) {
    if (first !== null && a.hlc >= first.hlc) continue;
    const done = newestFirst.find(
      ({ p, refs }) =>
        p.hlc < a.hlc &&
        a.at >= p.plan.day &&
        a.at < p.plan.dayEnd &&
        a.refs.some((r) => refs.has(r)),
    );
    if (done) first = { hlc: a.hlc, plan: done.p };
  }
  return first?.plan ?? newestFirst[0]?.p ?? null;
}

/** A stored plan without the refs this app cannot read, and without a step they leave empty. */
export function readablePlan(plan: DayPlan): DayPlan {
  return {
    ...plan,
    steps: plan.steps
      .map((s) => ({ ...s, items: s.items.filter(isItemRef) }))
      .filter((s) => s.items.length > 0),
  };
}
