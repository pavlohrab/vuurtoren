/** The day's grammar (spec S14, S17): how many exercises, in which lessons and on which topics. */
import { studyDayStart } from "../native/text.js";
import type { TopicScore } from "../practice/grammarScore.js";
import { GRAMMAR_SET_MAX, GRAMMAR_SET_MIN, MASTERED_GAP_DAYS } from "./refs.js";

const DAY = 86_400_000;

/** A topic of the learner's stop. */
export interface StopTopic {
  id: string;
  /** The grammar page offers Practice for it. */
  practicable: boolean;
  score: TopicScore;
}

/**
 * The ids of the topics the day's grammar may take, best first (S17). `topics` comes in the order of
 * `GRAMMAR_LEVELS`. A Mastered topic is listed only when it has had no answer for 60 days, or
 * when every practicable topic is Mastered and its refresh is due. `next` are ids from outside
 * `topics` that come right after the ones without an answer for 60 days.
 */
export function grammarTopicOrder(
  topics: readonly StopTopic[],
  now: number,
  next: readonly string[] = [],
): string[] {
  const open = topics.filter((t) => t.practicable);
  const oldestFirst = (a: StopTopic, b: StopTopic) => a.score.lastAt! - b.score.lastAt!;
  const mastered = open.filter((t) => t.score.state === "mastered").sort(oldestFirst);
  const idle = mastered.filter(
    (t) => now >= studyDayStart(t.score.lastAt! + MASTERED_GAP_DAYS * DAY),
  );
  const inProgress = open
    .filter((t) => t.score.state === "in-progress")
    .sort((a, b) => b.score.answers - a.score.answers);
  const notMet = open.filter((t) => t.score.state === "not-met");
  const refresh =
    mastered.length === open.length
      ? mastered.filter((t) => t.score.refreshDue && !idle.includes(t))
      : [];
  const ids = (list: readonly StopTopic[]) => list.map((t) => t.id);
  return [...ids(idle), ...next, ...ids([...inProgress, ...notMet, ...refresh])];
}

/**
 * Cuts the day's grammar into lessons, one per topic, in the order of `topics`. `saved` is what
 * earlier days left over. The result's `saved` is what is left for the next day, less than a
 * lesson. When no topic has enough fresh sentences the share goes to words and `saved` stays.
 */
export function grammarSets(o: {
  share: number;
  saved: number;
  topics: readonly { topic: string; fresh: number }[];
}): { sets: { topic: string; size: number }[]; saved: number } {
  const ready = o.topics.filter((t) => t.fresh >= GRAMMAR_SET_MIN);
  if (ready.length === 0) return { sets: [], saved: o.saved };
  const sets: { topic: string; size: number }[] = [];
  let rest = o.share + o.saved;
  for (const { topic, fresh } of ready) {
    if (rest < GRAMMAR_SET_MIN) break;
    const size = Math.min(GRAMMAR_SET_MAX, rest, fresh);
    sets.push({ topic, size });
    rest -= size;
  }
  return { sets, saved: rest < GRAMMAR_SET_MIN ? rest : 0 };
}
