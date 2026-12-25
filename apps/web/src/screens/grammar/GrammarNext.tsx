/** What Grammar offers next, on its sheet on a computer. */
import { CEFR_LEVELS, type GrammarTopic, curriculum, grammarTopic } from "@app/content";
import type { StopLevel, TopicScore } from "@app/core";
import { NextUp, Skeleton } from "@app/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServices } from "../../services/context.js";
import { serverUnreachable } from "../../services/errors.js";
import { answersSaved } from "../answerSaves.js";
import { useRoute } from "../today/useRoute.js";
import { practiceOffer, small, topicName, topicState, useFirstReady } from "./GrammarCommon.js";
import { TopicLine, TopicMeter } from "./topicExample.js";

type Scores = Record<string, TopicScore> | undefined;

/** So many topics are asked for exercises. Without a server each one can take a while. */
const ASKED = 8;
/** The sheet waits so long for a topic with exercises, then it offers one to read about. */
const WAIT_MS = 3000;

/**
 * The topics that may come next, best first: the ones Practice names, then the open ones of
 * the learner's level, of the levels before it and of those after it, then the mastered ones, the
 * one practiced longest ago first.
 */
export function nextTopics(
  named: readonly string[],
  path: readonly GrammarTopic[],
  scores: Scores,
  stop: StopLevel | undefined,
): GrammarTopic[] {
  const score = (t: GrammarTopic) => scores?.[t.id];
  const all = path.filter((t) => practiceOffer(t, false) === "practise");
  const mastered = (t: GrammarTopic) => score(t)?.state === "mastered";
  const first = named.flatMap((id) => all.find((t) => t.id === id && !mastered(t)) ?? []);
  const own = stop ? CEFR_LEVELS.indexOf(stop) : 0;
  const far = (t: GrammarTopic) => Math.sign(CEFR_LEVELS.indexOf(t.level) - own);
  const open = (side: number) => all.filter((t) => far(t) === side && !mastered(t));
  return [
    ...new Set([
      ...first,
      ...open(0),
      ...open(-1),
      ...open(1),
      ...all.filter(mastered).sort((a, b) => (score(a)!.lastAt ?? 0) - (score(b)!.lastAt ?? 0)),
    ]),
  ];
}

export interface NextTopic {
  topic: GrammarTopic;
  /** Its practice has its five exercises. */
  ready: boolean;
  /** Not ready, because the server that makes the exercises can't be reached. */
  away: boolean;
}

/**
 * The topic on the sheet; undefined while it is looked for, at most `WAIT_MS`. After that it stays
 * as it is until the page opens again, so the button never changes under the pointer. `on` is false on a phone, which has no
 * sheet. `settled` once the scores were read or can't be.
 */
export function useNextTopic(on: boolean, scores: Scores, settled: boolean): NextTopic | undefined {
  const services = useServices();
  const client = useQueryClient();
  const route = useRoute(on);
  const stop = route.data?.current.stop;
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
  const known = on && settled && !route.isPending && (slips.isError || slips.isFetchedAfterMount);
  const named = slips.data;
  const best = useMemo(
    () => (on ? nextTopics(named ?? [], curriculum(), scores, stop).slice(0, ASKED) : []),
    [on, named, scores, stop],
  );
  const ready = useFirstReady(known ? best : undefined);
  const waiting = on && (!known || ready.isPending);
  const [late, setLate] = useState(false);
  const [kept, setKept] = useState<GrammarTopic>();
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setLate(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (late && !kept && best[0]) setKept(best[0]);
  if (!kept && (!on || waiting)) return undefined;
  const found = !kept && ready.data ? grammarTopic(ready.data) : undefined;
  const topic = kept ?? found ?? best[0];
  if (!topic) return undefined;
  const asked = client.getQueryState(["grammar", "ready", topic.id]);
  return { topic, ready: !!found, away: !found && serverUnreachable(asked?.error) };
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

/** Quiet bars in NextUp's frame, as high as the sheet was last time, or as it usually is at 0. */
export const GrammarNextWait = ({ height }: { height: number }) => (
  // `clip`, as `hidden` would move the bars down in the frame.
  <div style={height ? { height, overflow: "clip" } : undefined} aria-hidden="true">
    <div className="k-nx">
      <div className="k-nx-main">
        <Skeleton className="k-psheet-wait-name" style={{ height: 24 }} />
        <Skeleton className="grammar-wait-meter" style={{ height: 8 }} />
        <Skeleton className="k-psheet-wait-line" style={{ height: 38 }} />
      </div>
      <div className="k-nx-act">
        <Skeleton className="k-psheet-wait-go" style={{ height: 48 }} />
      </div>
    </div>
  </div>
);
