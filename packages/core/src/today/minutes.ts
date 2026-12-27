/** Minutes a day, at most (spec S12): the pace, the day's size and what it holds. */

export const MINUTES = [5, 10, 15, 20, 30, 45] as const;
export type Minutes = (typeof MINUTES)[number];
export const MINUTES_DEFAULT: Minutes = 20;

export const FIRST_DAY_NEW_WORDS = 10;
/** Seconds an item until there are enough study days to measure them. */
export const PACE_DEFAULT = 30;
export const PACE_DAYS = 14;
export const PACE_FROM_DAYS = 3;

/** The median seconds of the last study days that had an item, or null with fewer days than `least`. */
function medianOf(days: readonly { ms: number; items: number }[], least = 1): number | null {
  const seconds = days
    .filter((d) => d.items > 0)
    .slice(0, PACE_DAYS)
    .map((d) => d.ms / 1000 / d.items)
    .sort((a, b) => a - b);
  if (seconds.length < least) return null;
  const mid = Math.floor(seconds.length / 2);
  return seconds.length % 2 ? seconds[mid]! : (seconds[mid - 1]! + seconds[mid]!) / 2;
}

/**
 * Seconds per finished item. `days` are study days with lesson answers, newest first; `ms` is the
 * sum of their answer times, each already capped at 60 s.
 */
export function paceOf(days: readonly { ms: number; items: number }[]): number {
  const mid = medianOf(days, PACE_FROM_DAYS);
  if (mid === null) return PACE_DEFAULT;
  return Math.min(60, Math.max(15, Math.round(mid)));
}

/** Seconds a flashcard until a study day has measured them. */
export const CARD_PACE_START = 9;
/** Seconds a flashcard on the first day, whose words are all new: each is looked at longer, and again. */
export const FIRST_DAY_CARD_PACE = 24;

/**
 * Seconds per flashcard, repeats included. `days` are study days with cards answered in Review,
 * newest first: how many different cards, and the sum of the answer times, each capped at 60 s.
 */
export function cardPaceOf(days: readonly { cards: number; ms: number }[]): number {
  const mid = medianOf(days.map((d) => ({ ms: d.ms, items: d.cards })));
  return mid === null ? CARD_PACE_START : Math.min(60, Math.max(3, Math.round(mid)));
}

export function daySize(minutes: Minutes, pace: number): number {
  return Math.max(5, Math.round((minutes * 60) / pace));
}

/** New words of a day: at least `few` when old ones fill it, never more than `most`. */
export function newWordRange(minutes: Minutes, size: number): { few: number; most: number } {
  const most = Math.round(minutes / 2);
  // Flashcards are quicker than exercises, so a tenth of them can pass the limit.
  return { few: Math.min(most, Math.max(1, Math.round(size / 10))), most };
}

export function grammarShare(minutes: Minutes, size: number, allMastered: boolean): number {
  return Math.round(allMastered ? size / 12 : size * (minutes === 5 ? 0.1 : 0.25));
}

/** How many of `n` new words are the stop's, and how many the learner saved (S13). */
export function newWordPlaces(n: number): { level: number; saved: number } {
  const level = Math.round(0.3 * n);
  return { level, saved: n - level };
}

/** The minutes that stand for a stored New words a day from 0.4.x. */
export function minutesFromNewWords(n: number): Minutes {
  if (n <= 3) return 5;
  if (n <= 6) return 10;
  if (n <= 8) return 15;
  if (n <= 12) return 20;
  if (n <= 17) return 30;
  return 45;
}

/** New words a day, at least, for as long as there are any. */
export const NEW_WORDS_MIN = 3;
/** The share of the words' time that is for sentences. */
const SENTENCE_SHARE = 0.2;
/** A sentence takes at least this long. */
const SENTENCE_SECONDS_MIN = 15;

interface WordsPart {
  minutes: Minutes;
  /** Seconds an exercise. */
  pace: number;
  /** Seconds a flashcard. */
  cardPace: number;
  /** Grammar exercises of the day. */
  grammar: number;
  /** Words that can have a sentence today, about: some of them will be forgotten first. */
  able: number;
}

/** The seconds of the words part, those of one sentence, and how many of each fit by the share. */
function shares({ minutes, pace, cardPace, grammar }: WordsPart) {
  const time = Math.max(60, minutes * 60 - grammar * pace);
  const each = Math.max(pace, SENTENCE_SECONDS_MIN);
  return {
    time,
    each,
    sentences: Math.round((SENTENCE_SHARE * time) / each),
    cards: Math.floor(((1 - SENTENCE_SHARE) * time) / cardPace),
  };
}

/**
 * How many flashcards the day has room for. They get the time of sentences that no word can fill.
 * With nothing due they are at most three quarters of what the day has in exercises, so that a free
 * day does not bring a hundred new words.
 */
export function daySplit(o: WordsPart & { anyDue: boolean }): { cards: number } {
  const { time, each, sentences, cards } = shares(o);
  const able = Math.round(o.able);
  const room = able < sentences ? Math.floor((time - able * each) / o.cardPace) : cards;
  const most = o.anyDue ? room : Math.min(room, Math.round(0.75 * daySize(o.minutes, o.pace)));
  return { cards: Math.max(NEW_WORDS_MIN, most) };
}

/** The sentences beside `cards` flashcards: their share, and the time that the cards leave. */
export function sentencesFor(o: WordsPart & { cards: number }): number {
  const { time, each, sentences, cards } = shares(o);
  const free = Math.floor((time - o.cards * o.cardPace) / each);
  // More cards than their share were given time of the sentences.
  const places = o.cards > cards ? free : Math.max(sentences, free);
  return Math.max(0, Math.min(Math.round(o.able), places));
}
