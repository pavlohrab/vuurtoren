/** Three grammar topics with their numbers, and under them the weak one. Each leads to its page. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { grammarTopic } from "@app/content";
import { Skeleton, Slip } from "@app/ui";
import { plural } from "../../format.js";
import { useServices } from "../../services/context.js";
import type { GrammarSlip } from "../../services/todayTypes.js";
import type { LessonSources } from "../../services/types.js";
import { useTopicReady } from "../grammar/GrammarCommon.js";

export function GrammarTopics({
  topics,
  weak,
}: {
  /** Both undefined until they are read. */
  topics: GrammarSlip[] | undefined;
  weak: LessonSources["weak"] | undefined;
}) {
  const services = useServices();
  const scores = useQuery({
    queryKey: ["grammar", "scores"],
    queryFn: () => services.grammarScores(),
    refetchOnMount: "always",
  });
  const weakTopic = weak ? grammarTopic(weak.topic) : undefined;
  const check = useTopicReady(weakTopic);

  if (!topics || weak === undefined || scores.isPending)
    return <Skeleton style={{ width: "100%", height: 194, borderRadius: 0 }} />;

  const slip = (id: string, title: string, percent: number | null, line: string) => (
    <Slip
      key={id}
      title={title}
      line={line}
      {...(percent === null ? {} : { meter: percent })}
      link={<Link to="/grammar/$topic" params={{ topic: id }} />}
    />
  );
  // The weak topic only when its session would have its five exercises. While that is checked, an
  // unseen copy holds its place.
  const waits = !!weakTopic && check.isPending;
  const shows = !!weakTopic && (waits || check.data === true);
  const score = weakTopic ? scores.data?.[weakTopic.id] : undefined;
  const percent = score?.answers ? score.percent : null;
  return (
    <>
      <div className="k-slips pg-topics">
        {topics
          // The weak one is not named twice.
          .filter((t) => !shows || t.id !== weakTopic.id)
          .map((t) =>
            slip(
              t.id,
              t.title,
              t.percent,
              t.percent === null ? "Not practiced yet" : `${t.percent}% right`,
            ),
          )}
      </div>
      {shows ? (
        <div
          className={waits ? "k-slips pg-topics pg-wait" : "k-slips pg-topics"}
          {...(waits ? { "aria-hidden": true, style: { visibility: "hidden" as const } } : {})}
        >
          {slip(
            weakTopic.id,
            weakTopic.title,
            percent,
            `${plural(weak!.misses, "miss", "misses")} this week` +
              (percent === null ? "" : `, ${percent}% right`),
          )}
        </div>
      ) : null}
    </>
  );
}
