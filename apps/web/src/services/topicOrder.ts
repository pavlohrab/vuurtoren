/** The order of the grammar topics for the day's plan and its lessons (spec S17). */
import { type StopLevel, grammarTopicOrder, topicScore } from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { practicableTopics } from "./grammarLevels.js";
import { leftStops } from "./routePlace.js";

/**
 * The topics the day's grammar may take, best first: the stop's mastered ones without an answer for
 * 60 days, then those not mastered of the stops the learner left, then the stop's others.
 * `allMastered` is false while a left stop has one open.
 */
export async function topicOrder(
  repo: VuurtorenRepository,
  lang: string,
  stop: StopLevel,
  day: number,
): Promise<{ order: string[]; allMastered: boolean }> {
  const [scores, stopsLeft] = await Promise.all([
    repo.topicScores(lang, day),
    leftStops(repo, lang, stop),
  ]);
  const topicsOf = (level: StopLevel) =>
    practicableTopics(level).map((id) => ({
      id,
      practicable: true,
      score: scores[id] ?? topicScore([], day),
    }));
  const topics = topicsOf(stop);
  const left = stopsLeft.flatMap(topicsOf).filter((t) => t.score.state !== "mastered");
  return {
    order: grammarTopicOrder(topics, day, grammarTopicOrder(left, day)),
    allMastered: left.length === 0 && topics.every((t) => t.score.state === "mastered"),
  };
}
