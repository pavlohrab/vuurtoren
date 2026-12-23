/** The words goal of a stop (spec S33). */
import { type WordRungRow, byWord } from "../practice/ladder.js";
import { STAGGER } from "./stagger.js";
import type { StopLevel } from "./types.js";

export interface GoalPart {
  level: StopLevel;
  /** Understand, Build or Write. */
  rung: 1 | 2 | 3;
  have: number;
  need: number;
}

/** The share of a level's words that a part asks for, in percent. */
const PART_PERCENT = 80;

/**
 * How far the learner is with the words of a stop: in each part the words of its level that count
 * at its rung or higher, never more than the part needs. `levelSizes` are the starter list's.
 */
export function wordsGoal(
  stop: StopLevel,
  rows: readonly WordRungRow[],
  levelSizes: Record<StopLevel, number>,
): { have: number; need: number; parts: GoalPart[] } {
  const words = byWord(rows);
  const parts = STAGGER[stop].map(({ level, rung }): GoalPart => {
    const need = Math.ceil((levelSizes[level] * PART_PERCENT) / 100);
    const have = words.filter((w) => w.level === level && w.credit >= rung).length;
    return { level, rung, have: Math.min(have, need), need };
  });
  const sum = (of: "have" | "need") => parts.reduce((n, p) => n + p[of], 0);
  return { have: sum("have"), need: sum("need"), parts };
}
