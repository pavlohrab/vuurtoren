import { MIN_TOPIC_ITEMS } from "../practice/topic.js";
import type { Skill } from "../practice/types.js";
import type { ItemRef } from "./types.js";

/** Items in steps 1 and 2 on a usual day. */
export const NORMAL_CAP = 50;
/** Items in steps 1 and 2 at most. */
export const MAX_CAP = 80;
/** Default New words a day. */
export const NEW_WORDS_PER_DAY = 10;
export const EXTRA_MIN = 5;
export const EXTRA_MAX = 10;
/** Fewest exercises in a grammar extra. */
export const GRAMMAR_EXTRA_MIN = MIN_TOPIC_ITEMS;
export const GRAMMAR_EXTRA_MAX = 8;
/** Size of the backlog pile. */
export const BACKLOG = 20;
/** Most extras in 7 days. */
export const EXTRAS_PER_WEEK = 5;
/** Fewest grammar extras in 7 days. */
export const GRAMMAR_PER_WEEK = 2;
/** Fewest grammar extras in 7 days at the B1 stop. */
export const GRAMMAR_PER_WEEK_B1 = 5;
/** A Mastered topic unanswered this long goes first. */
export const MASTERED_GAP_DAYS = 60;
/** Known checks a day, outside NORMAL_CAP and MAX_CAP. */
export const KNOWN_CHECKS_PER_DAY = 10;
export const SECONDS_PER_ITEM = 30;
/** Days away that make the next day a day back. */
export const AWAY_DAYS = 3;
/** Past plans read for the usual size. */
export const USUAL_PLANS = 14;
/** Smallest usual size, so a day back is never empty while words wait. */
export const USUAL_MIN = 10;
/** New words on the first day back. */
export const DAY_BACK_NEW_WORDS = 10;

/**
 * The stored New words a day as the plan reads it: 5 to 100, and 0 only with Anki.
 * The caller never saves the result back.
 */
export function newWordsPerDayOf(stored: number, anki: boolean): number {
  if (stored === 0 && anki) return 0;
  return Math.min(100, Math.max(5, stored));
}

export const ref = {
  item: (key: string, skill: Skill): ItemRef => `x:${key}\u0000${skill}`,
  card: (id: number): ItemRef => `c:${id}`,
  newWord: (key: string): ItemRef => `n:${key}`,
  known: (key: string): ItemRef => `k:${key}`,
  grammar: (topic: string, i: number): ItemRef => `g:${topic}:${i}`,
  met: (key: string): ItemRef => `m:${key}`,
  mistake: (key: string): ItemRef => `e:${key}`,
};

export type ParsedRef =
  | { type: "x"; key: string; skill: Skill }
  | { type: "c"; cardId: number }
  | { type: "n" | "k" | "m" | "e"; key: string }
  | { type: "g"; topic: string; index: number };

/** Reads a ref back. Splits on the first ":" only, since keys may hold one. */
export function parseRef(r: ItemRef): ParsedRef {
  const at = r.indexOf(":");
  const type = r.slice(0, at);
  const rest = r.slice(at + 1);
  switch (type) {
    case "x": {
      const nul = rest.indexOf("\u0000");
      return { type, key: rest.slice(0, nul), skill: rest.slice(nul + 1) as Skill };
    }
    case "c":
      return { type, cardId: Number(rest) };
    case "n":
    case "k":
    case "m":
    case "e":
      return { type, key: rest };
    case "g": {
      const colon = rest.indexOf(":");
      return { type, topic: rest.slice(0, colon), index: Number(rest.slice(colon + 1)) };
    }
    default:
      throw new Error(`Unknown item ref: ${r}`);
  }
}
