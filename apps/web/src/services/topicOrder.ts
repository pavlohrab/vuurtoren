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
  const answers = new Map<string, { correct: boolean; at: number }[]>();
  for (const a of await repo.topicAnswers(lang)) {
    const list = answers.get(a.topic);
    if (list) list.push(a);
    else answers.set(a.topic, [a]);
  }
  const topics = practicableTopics(stop).map((id) => ({
    id,
    practicable: true,
    score: topicScore(answers.get(id) ?? [], day),
  }));
  return {
    order: grammarTopicOrder(topics, day),
    allMastered: topics.every((t) => t.score.state === "mastered"),
  };
}
