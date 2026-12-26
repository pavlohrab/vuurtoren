/** What stands on a topic's sheet on a computer: an example, Practice, and how far you are. */
import type { GrammarTopic } from "@app/content";
import { MASTERY_MIN, MASTERY_SHARE, MASTERY_WINDOW, type TopicScore } from "@app/core";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { PracticeNotReady, practiceOffer, topicLine, NO_EXERCISES } from "./GrammarCommon.js";
import { TopicLine, TopicMeter, sheetExample } from "./topicExample.js";

type Scores = Record<string, TopicScore> | undefined;

export function TopicNext({
  topic,
  scores,
  seen,
  practice,
}: {
  topic: GrammarTopic;
  scores: Scores;
  /** "Seen 3 times in 2 texts of yours", or empty. */
  seen: string;
  /** The check for the topic's exercises. Null for a topic that has none. */
  practice: Parameters<typeof PracticeNotReady>[0]["check"] | null;
}) {
  const example = sheetExample(topic);
  return (
    <div className="topic-next">
      {example ? (
        <p className="k-nx-line" lang="nl">
          <TopicLine topic={topic} />
        </p>
      ) : null}
      <div className="topic-next-main">
        {example ? <p className="topic-next-en">{example.en}</p> : null}
        <p className="topic-next-level">
          {topicLine({ level: topic.level, group: topic.group, state: seen })}
        </p>
        {practice ? (
          <div className="topic-next-go">
            {practice.data === true ? (
              <Link
                to="/grammar/$topic/practice"
                params={{ topic: topic.id }}
                className="k-btn k-btn--primary k-btn--lg"
              >
                Practice this topic
              </Link>
            ) : (
              <PracticeNotReady
                check={practice}
                label="Practice this topic"
                variant="primary"
                size="lg"
              />
            )}
          </div>
        ) : null}
      </div>
      <Score topic={topic} scores={scores} />
    </div>
  );
}

/** True for every number of answers, as `topicScore` counts them. */
const ASKS = `You master this topic when at least ${MASTERY_SHARE * 100}% of your answers are right. It takes ${MASTERY_MIN} answers or more, and only your last ${MASTERY_WINDOW} answers count.`;

/** The share that was right, its bar, and what mastering asks. */
function Score({ topic, scores }: { topic: GrammarTopic; scores: Scores }) {
  if (practiceOffer(topic, false) !== "practise")
    return (
      <div className="topic-score topic-score--read">
        <p>
          <b>{NO_EXERCISES}</b>
        </p>
      </div>
    );
  // Its place, until the scores are read.
  if (!scores) return <div className="topic-score" />;
  const score = scores[topic.id];
  const answers = score?.answers ?? 0;
  const mastered = score?.state === "mastered";
  const last = `your last ${score?.window} answers`;
  const share =
    score?.window === 1
      ? `Your last answer was ${score.right ? "right" : "wrong"}`
      : `${score?.percent}% right`;
  return (
    <div className="topic-score">
      <p>
        <b>{answers ? share : "Not practiced yet"}</b>
        {score && answers > 1 ? (
          <>
            {" "}
            <span>{mastered ? `${score.right} of ${last}` : `of ${last}`}</span>
          </>
        ) : null}
      </p>
      <div className="topic-score-bar">
        <TopicMeter score={score} />
      </div>
      {mastered ? (
        <p className="topic-score-done">
          <Check size={16} aria-hidden /> Mastered
        </p>
      ) : (
        <p className="topic-score-asks">{ASKS}</p>
      )}
    </div>
  );
}
