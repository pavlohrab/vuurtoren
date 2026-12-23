/** The words goal of a stop (spec S33). */
import type { StopLevel } from "./types.js";

export interface GoalPart {
  level: StopLevel;
  /** Understand, Build or Write. */
  rung: 1 | 2 | 3;
  have: number;
  need: number;
}
