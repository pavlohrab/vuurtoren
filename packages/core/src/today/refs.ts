import { MIN_TOPIC_ITEMS } from "../practice/topic.js";
import { ALL_SKILLS, type Skill } from "../practice/types.js";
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
 * The stored New words a day as the plan reads it: 5 to 100, 0 only with Anki, and the default
 * for a value that is no number.
 * The caller never saves the result back.
 */
export function newWordsPerDayOf(stored: number, anki: boolean): number {
  if (stored === 0 && anki) return 0;
  const n = Math.min(100, Math.max(5, stored));
  return Number.isNaN(n) ? NEW_WORDS_PER_DAY : n;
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

/** A whole number of 0 or more, written in digits. */
const WHOLE = /^\d+$/;

/** Reads a ref back, or null. Splits on the first ":" only, since keys may hold one. */
function readRef(r: ItemRef): ParsedRef | null {
  const at = r.indexOf(":");
  const type = r.slice(0, at);
  const rest = r.slice(at + 1);
  switch (type) {
    case "x": {
      const nul = rest.indexOf("\u0000");
      const skill = ALL_SKILLS.find((s) => s === rest.slice(nul + 1));
      return nul > 0 && skill ? { type, key: rest.slice(0, nul), skill } : null;
    }
    case "c":
      return WHOLE.test(rest) ? { type, cardId: Number(rest) } : null;
    case "n":
    case "k":
    case "m":
    case "e":
      return rest ? { type, key: rest } : null;
    case "g": {
      const colon = rest.indexOf(":");
      const index = rest.slice(colon + 1);
      return colon > 0 && WHOLE.test(index)
        ? { type, topic: rest.slice(0, colon), index: Number(index) }
        : null;
    }
    default:
      return null;
  }
}

/** Reads a ref back. Throws on a ref this app cannot read; `isItemRef` tells first. */
export function parseRef(r: ItemRef): ParsedRef {
  const parsed = readRef(r);
  if (!parsed) throw new Error(`Unknown item ref: ${r}`);
  return parsed;
}

/** True for a ref this app can read. A synced plan or answer may hold refs of a newer app. */
export function isItemRef(r: unknown): r is ItemRef {
  return typeof r === "string" && readRef(r) !== null;
}
