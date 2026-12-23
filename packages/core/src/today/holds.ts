/** What a lesson of Today holds. */
import type { StopLevel } from "./types.js";

export interface LessonHolds {
  cards: number;
  newWords: number;
  exercises: number;
  checks: number;
  grammar: number;
  /** The stop the new words come from. */
  from: StopLevel | null;
}
