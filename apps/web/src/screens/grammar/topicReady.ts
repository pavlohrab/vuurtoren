import type { QueryClient } from "@tanstack/react-query";
import type { GrammarTopic } from "@app/content";
import type { ExerciseKind } from "@app/core";
import type { AppServices } from "../../services/types.js";

/** How long a topic's "ready for practice" answer is kept. */
export const READY_STALE_MS = 10 * 60_000;

/** The query of one topic's "ready for practice" answer, shared by every page that asks. */
export function readyQuery(services: AppServices, topic: GrammarTopic) {
  return {
    queryKey: ["grammar", "ready", topic.id],
    queryFn: () =>
      services.topicPracticeReady({
        detects: topic.detects,
        kinds: topic.practice as ExerciseKind[],
        topicId: topic.id,
      }),
    staleTime: READY_STALE_MS,
  };
}

/** A text's grammar or the AI provider changed: topics are checked again when next shown. */
export function topicsReadyChanged(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: ["grammar", "ready"] });
  void qc.invalidateQueries({ queryKey: ["grammar", "first-ready"] });
}

/** A topic session asked the AI for sentences: check that topic again when next shown. */
export function topicReadyChanged(qc: QueryClient, topicId: string): void {
  void qc.invalidateQueries({ queryKey: ["grammar", "ready", topicId] });
  void qc.invalidateQueries({ queryKey: ["grammar", "first-ready"] });
}
