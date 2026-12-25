/** What Grammar offers next, on its sheet on a computer. */
import { type GrammarTopic, curriculum, grammarTopic } from "@app/content";
import type { TopicScore } from "@app/core";
import { NextUp, Skeleton } from "@app/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { useServices } from "../../services/context.js";
import { answersSaved } from "../answerSaves.js";
import { practiceOffer, small, topicName, topicState, useFirstReady } from "./GrammarCommon.js";
import { TopicLine, TopicMeter } from "./topicExample.js";

type Scores = Record<string, TopicScore> | undefined;

/** So many topics are asked for exercises. Without a server each one can take a while. */
const ASKED = 8;

/**
 * The topics that may come next, best first: the ones Practice names, then the open ones of the
 * learning path, then the mastered ones, the one practiced longest ago first.
 */
export function nextTopics(
  named: readonly string[],
  path: readonly GrammarTopic[],
  scores: Scores,
): GrammarTopic[] {
  const score = (t: GrammarTopic) => scores?.[t.id];
  const all = path.filter((t) => practiceOffer(t, false) === "practise");
  const mastered = (t: GrammarTopic) => score(t)?.state === "mastered";
  const first = named.flatMap((id) => all.find((t) => t.id === id && !mastered(t)) ?? []);
  return [
    ...new Set([
      ...first,
      ...all.filter((t) => !mastered(t)),
      ...all.filter(mastered).sort((a, b) => (score(a)!.lastAt ?? 0) - (score(b)!.lastAt ?? 0)),
    ]),
  ];
}

export interface NextTopic {
  topic: GrammarTopic;
  /** Its practice has its five exercises. */
  ready: boolean;
}

/**
 * The topic on the sheet; undefined while it is looked for. `on` is false on a phone, which has no
 * sheet. `settled` once the scores were read or can't be.
 */
export function useNextTopic(on: boolean, scores: Scores, settled: boolean): NextTopic | undefined {
  const services = useServices();
  const slips = useQuery({
    queryKey: ["slips", "topics"],
    queryFn: async ({ signal }) => {
      await answersSaved();
      signal.throwIfAborted();
      return (await services.slips("practice")).topics.map((t) => t.id);
    },
    enabled: on,
    refetchOnMount: "always",
    staleTime: 0,
  });
  // After a lesson the old answer is not shown first.
  const known = on && settled && (slips.isError || slips.isFetchedAfterMount);
  const named = slips.data;
  const topics = useMemo(
    () => (known ? nextTopics(named ?? [], curriculum(), scores).slice(0, ASKED) : undefined),
    [known, named, scores],
  );
  const ready = useFirstReady(topics);
  if (!topics || ready.isPending) return undefined;
  const topic = (ready.data ? grammarTopic(ready.data) : undefined) ?? topics[0];
  return topic && { topic, ready: !!ready.data };
}

export function GrammarNext({
  next: { topic, ready },
  scores,
  onLeave,
}: {
  next: NextTopic;
  scores: Scores;
  onLeave: () => void;
}) {
  const state = topicState(topic, scores);
  const go = { params: { topic: topic.id }, className: "k-btn k-btn--primary k-btn--lg" };
  return (
    <NextUp
      name={topicName(topic.title)}
      state={state ? `Next for you, ${small(state)}` : "Next for you"}
      meter={<TopicMeter score={scores?.[topic.id]} />}
      line={<TopicLine topic={topic} />}
      action={
        ready ? (
          <Link to="/grammar/$topic/practice" {...go}>
            Practice this topic
          </Link>
        ) : (
          <Link to="/grammar/$topic" {...go} onClick={onLeave}>
            Read about this topic
          </Link>
        )
      }
    />
  );
}

/** Quiet bars in NextUp's frame, as high as a name, its bar and one line of Dutch. */
export const GrammarNextWait = () => (
  <div className="k-nx" aria-hidden="true">
    <div className="k-nx-main">
      <Skeleton className="k-psheet-wait-name" style={{ height: 24 }} />
      <Skeleton className="grammar-wait-meter" style={{ height: 8 }} />
      <Skeleton className="k-psheet-wait-line" style={{ height: 38 }} />
    </div>
    <div className="k-nx-act">
      <Skeleton className="k-psheet-wait-go" style={{ height: 48 }} />
    </div>
  </div>
);
