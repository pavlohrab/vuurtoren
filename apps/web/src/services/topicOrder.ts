/** The order of the grammar topics for the day's plan and its lessons (spec S17). */
import { type StopLevel, grammarTopicOrder, topicScore } from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { practicableTopics } from "./grammarLevels.js";

/** The topics the day's grammar may take, best first. */
export async function topicOrder(
  repo: VuurtorenRepository,
  lang: string,
  stop: StopLevel,
  day: number,
): Promise<{ order: string[]; allMastered: boolean }> {
  const scores = await repo.topicScores(lang, day);
  const topics = practicableTopics(stop).map((id) => ({
    id,
    practicable: true,
    score: scores[id] ?? topicScore([], day),
  }));
  return {
    order: grammarTopicOrder(topics, day),
    allMastered: topics.every((t) => t.score.state === "mastered"),
  };
}
