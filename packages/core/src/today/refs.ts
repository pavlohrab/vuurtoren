import { MIN_TOPIC_ITEMS } from "../practice/topic.js";
import { ALL_SKILLS, type Skill } from "../practice/types.js";
import type { ItemRef } from "./types.js";

/** Fewest exercises in a grammar lesson of the day. */
export const GRAMMAR_SET_MIN = MIN_TOPIC_ITEMS;
export const GRAMMAR_SET_MAX = 8;
/** A Mastered topic unanswered this long goes first. */
export const MASTERED_GAP_DAYS = 60;
/** Known checks a day, at most. */
export const KNOWN_CHECKS_PER_DAY = 10;
/** Days away that make the next day a day back. */
export const AWAY_DAYS = 3;

export const ref = {
  item: (key: string, skill: Skill): ItemRef => `x:${key}\u0000${skill}`,
  card: (id: number): ItemRef => `c:${id}`,
  newWord: (key: string): ItemRef => `n:${key}`,
  known: (key: string): ItemRef => `k:${key}`,
  /** A place for a sentence. It names no word. */
  sentence: (i: number): ItemRef => `s:${i}`,
  grammar: (topic: string, i: number): ItemRef => `g:${topic}:${i}`,
};

export type ParsedRef =
  | { type: "x"; key: string; skill: Skill }
  | { type: "c"; cardId: number }
  | { type: "n" | "k"; key: string }
  | { type: "s"; index: number }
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
    case "s":
      return WHOLE.test(rest) ? { type, index: Number(rest) } : null;
    case "n":
    case "k":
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
