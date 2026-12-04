import type { CefrLevel } from "@app/content";
import type { DailyCard } from "../../services/news.js";

/**
 * The story of the day at the learner's level: A2 up to A2, B1 from B1 up. A day without the
 * learner's level gives the other one; a day without a story gives null.
 */
export function pickStory(stories: DailyCard[], level: CefrLevel): DailyCard | null {
  const want = level === "A1" || level === "A2" ? "A2" : "B1";
  return stories.find((s) => s.level === want) ?? stories[0] ?? null;
}
