/** The grammar of the level: a square for each topic of its goal. */
import { grammarTopic } from "@app/content";
import type { TopicState } from "@app/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { motionAttr, SectionHead, Skeleton, useMotion } from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { writeLocal } from "../../storage/local.js";
import { goalTopics } from "../../services/liveRoute.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import "./sections.css";

const SEEN = "vuurtoren.progress.mastered";

/** The topics that were mastered on an earlier visit; null before the first. */
function seenMastered(): string[] | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SEEN) ?? "null");
    return Array.isArray(kept) ? (kept as string[]) : null;
  } catch {
    return null;
  }
}

const STATES = [
  { state: "mastered", s: "m", name: "Mastered" },
  { state: "in-progress", s: "p", name: "In progress" },
  { state: "not-met", s: "n", name: "Not practiced yet" },
] satisfies { state: TopicState; s: string; name: string }[];

export function GrammarBoard() {
  const services = useServices();
  const id = useId();
  const route = useQuery({ queryKey: ["route"], queryFn: () => services.route() });
  const scores = useQuery({
    queryKey: ["grammarScores"],
    queryFn: () => services.grammarScores(),
  });
  // Without the route there is no level to name: the plate says nothing then, and so does this.
  if (route.isError && !route.data) return null;
  const stop = route.data?.current.stop;
  if (!stop || (!scores.data && !scores.isError))
    return (
      <div className="ps ps-wait ps-wait--board" aria-hidden="true">
        <Skeleton style={{ height: "100%" }} />
      </div>
    );
  const topics = goalTopics(stop).map((topic) => ({
    topic,
    state: scores.data?.[topic]?.state ?? "not-met",
  }));
  return (
    <section className="ps" data-look="0.5" aria-labelledby={id}>
      <SectionHead
        id={id}
        title={`Grammar at ${stop}`}
        action={
          <Link to="/grammar" className="k-link k-link--sm">
            All topics <ArrowRight size={14} aria-hidden />
          </Link>
        }
      />
      {scores.data ? (
        <Board topics={topics} />
      ) : (
        <ErrorNotice
          error={scores.error}
          fallback="Your grammar topics could not be loaded."
          onRetry={() => void scores.refetch()}
        />
      )}
    </section>
  );
}

function Board({ topics }: { topics: { topic: string; state: TopicState }[] }) {
  const moves = useMotion(useFeel().movement);
  const [seen] = useState(seenMastered);
  const mastered = topics.filter((t) => t.state === "mastered").map((t) => t.topic);
  const kept = mastered.join();
  useEffect(() => {
    const all = new Set([...(seenMastered() ?? []), ...(kept ? kept.split(",") : [])]);
    writeLocal(SEEN, JSON.stringify([...all]));
  }, [kept]);
  const groups = STATES.map((s) => ({ ...s, of: topics.filter((t) => t.state === s.state) }));
  return (
    <div {...motionAttr(moves)}>
      <ul className="ps-board">
        {groups.flatMap((g) =>
          g.of.map(({ topic }) => (
            <li
              key={topic}
              data-s={g.s}
              data-new={(g.s === "m" && seen !== null && !seen.includes(topic)) || undefined}
            >
              <span className="k-sr">
                {`${grammarTopic(topic)?.title ?? topic}, ${g.name.toLowerCase()}`}
              </span>
            </li>
          )),
        )}
      </ul>
      <p className="ps-key">
        {groups.map((g) =>
          g.of.length ? (
            <span key={g.s}>
              <i className="ps-sw" data-s={g.s} aria-hidden="true" />
              {`${g.name} ${g.of.length}`}
            </span>
          ) : null,
        )}
      </p>
    </div>
  );
}
