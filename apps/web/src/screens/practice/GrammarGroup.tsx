/** Three grammar topics with their numbers, and under them the weak one. Each leads to its page. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { grammarTopic } from "@app/content";
import { Skeleton, Slip } from "@app/ui";
import { plural } from "../../format.js";
import { topicName } from "../grammar/GrammarCommon.js";
import { useServices } from "../../services/context.js";
import type { GrammarSlip } from "../../services/todayTypes.js";
import type { LessonSources } from "../../services/types.js";
import { usePlace } from "./usePlace.js";
import { type Fresh, freshOf } from "./usePracticeSlips.js";
import { useTopicReady } from "../grammar/GrammarCommon.js";

export function GrammarTopics({
  topics,
  weak,
  fresh,
  weakFresh,
  place,
}: {
  /** Both undefined until they are read. */
  topics: GrammarSlip[] | undefined;
  weak: LessonSources["weak"] | undefined;
  /** Of the topics. */
  fresh: Fresh;
  /** Of the weak one's misses. */
  weakFresh: Fresh;
  /** The size of the screen. */
  place: "computer" | "phone";
}) {
  const services = useServices();
  const client = useQueryClient();
  const scoresKey = ["grammar", "scores"];
  const scores = useQuery({
    queryKey: scoresKey,
    queryFn: () => services.grammarScores(),
    refetchOnMount: "always",
  });
  const weakTopic = weak ? grammarTopic(weak.topic) : undefined;
  const check = useTopicReady(weakTopic);

  const there = !!topics && weak !== undefined && !scores.isPending;
  const [ref, height] = usePlace(
    `topics.${place}`,
    place === "computer" ? 296 : 211,
    there && !(weakTopic && check.isPending),
  );
  if (!there) return <Skeleton style={{ width: "100%", height, borderRadius: 0 }} />;

  const slip = (id: string, title: string, percent: number | null, line: string, at: Fresh) => (
    <Slip
      key={id}
      title={topicName(title)}
      line={line}
      {...(percent === null ? {} : { meter: percent })}
      {...(at === "now"
        ? { link: <Link to="/grammar/$topic" params={{ topic: id }} /> }
        : { held: at === "old" ? ("hidden" as const) : ("shown" as const) })}
    />
  );
  // The weak topic only when its session would have its five exercises. While that is checked, an
  // unseen copy holds its place.
  const waits = !!weakTopic && check.isPending;
  const shows = !!weakTopic && (waits || check.data === true);
  const score = weakTopic ? scores.data?.[weakTopic.id] : undefined;
  const percent = score?.answers ? score.percent : null;
  // "Mistakes" as on the sheet of a computer. The phone keeps its word.
  const misses =
    place === "computer"
      ? plural(weak?.misses ?? 0, "mistake")
      : plural(weak?.misses ?? 0, "miss", "misses");
  return (
    <div ref={ref}>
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
              fresh,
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
            `${misses} this week` + (percent === null ? "" : `, ${percent}% right`),
            weakFresh === "now" ? freshOf(client, scoresKey, scores) : weakFresh,
          )}
        </div>
      ) : null}
    </div>
  );
}
