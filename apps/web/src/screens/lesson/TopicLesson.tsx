import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useContext, useEffect, useRef, useState } from "react";
import type { ExerciseKind } from "@app/core";
import { grammarTopic } from "@app/content";
import { Button, ComputerFrameContext, PageSheet } from "@app/ui";
import { errorText } from "../../services/errors.js";
import { useSoundUnlock } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { serverUnreachable } from "../../services/errors.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { UpLink } from "../../shell/UpLink.js";
import { NotReadyText, type NotReadyWhy, notReadyWhy } from "../grammar/GrammarCommon.js";
import { readyQuery, topicReadyChanged } from "../grammar/topicReady.js";
import { useWordInspector } from "../useWordInspector.js";
import type { Phase } from "./prepare.js";
import { useLeaveLesson } from "./leave.js";
import { LessonWaiting } from "./LessonWaiting.js";
import { Session } from "./Session.js";
import { Summary } from "./Summary.js";
import { TopicSummary } from "./TopicSummary.js";
import type { SessionState } from "../practiceSession.js";

/** Route component for /grammar/$topic/practice. */
export function TopicPracticeRoute() {
  const { topic } = useParams({ from: "/grammar/$topic/practice" });
  return <TopicPractice key={topic} topicId={topic} />;
}

const TOPIC_SESSION = 10;

/**
 * Topic exercises: starts straight away with exercises of the topic's kinds, built only from
 * sentences in which the topic was detected (your texts first, then Tatoeba).
 */
export function TopicPractice({ topicId }: { topicId: string }) {
  const services = useServices();
  const client = useQueryClient();
  const topic = grammarTopic(topicId);
  usePageHeader(topic ? `Practice: ${topic.title}` : "Practice");
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  // The session that was finished, for its two numbers.
  const [ended, setEnded] = useState<SessionState | null>(null);
  // Why an empty session is empty: the server was not reached, or the AI could not fill it.
  const [emptyWhy, setEmptyWhy] = useState<NotReadyWhy>("read");
  const computer = useContext(ComputerFrameContext);
  const inspector = useWordInspector("reading");
  useSoundUnlock();
  const aiStatus = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const aiKnown = aiStatus.isFetched || aiStatus.isError;
  const aiOn = aiStatus.data?.configured === true;
  const leave = useLeaveLesson();
  // The topic is marked once in a lesson, at its end or when it is left after an answer.
  const practised = useRef(false);
  const saved = (answers: number) => {
    void client.invalidateQueries({ queryKey: ["practice"] });
    if (answers === 0 || practised.current || !topic) return;
    practised.current = true;
    void services
      .markTopicPractised(topic.id)
      .then(() => client.invalidateQueries({ queryKey: ["grammar", "practised"] }))
      .catch(() => undefined);
  };
  const again = () => {
    practised.current = false;
    setError(null);
    setEnded(null);
    setPhase({ name: "loading" });
    setRun((n) => n + 1);
  };

  useEffect(() => {
    // Wait for the AI status so a topic with few hits can get AI sentences.
    if (!topic || !aiKnown) return;
    let cancelled = false;
    let aiFailed = false;
    services
      .startTopicPractice({
        detects: topic.detects,
        kinds: topic.practice as ExerciseKind[],
        size: TOPIC_SESSION,
        topicId: topic.id,
        ...(aiOn ? { aiSentences: true } : {}),
        // A short AI fill can leave the topic under five: its Practice button is checked again.
        onAISentences: (r) => {
          if (r.requested > 0) topicReadyChanged(client, topic.id);
          if (r.error || (r.requested > 0 && r.accepted === 0)) aiFailed = true;
        },
      })
      .then(async (exercises) => {
        if (cancelled) return;
        if (exercises.length) {
          setPhase({ name: "session", exercises, listening: true });
          return;
        }
        // Empty: the AI could not fill it, or the ready check says why (as on the topic page).
        let why: NotReadyWhy = "ai-failed";
        if (!aiFailed) {
          try {
            why = notReadyWhy(null, await client.fetchQuery(readyQuery(services, topic)));
          } catch (e) {
            why = notReadyWhy(e, undefined);
          }
        }
        if (cancelled) return;
        setEmptyWhy(why);
        setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (serverUnreachable(e)) {
          setEmptyWhy(aiFailed ? "ai-failed" : "unreachable");
          setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
          return;
        }
        setError(errorText(e));
        setPhase({ name: "start" });
      });
    return () => {
      cancelled = true;
    };
    // Bumping `run` starts a fresh session.
  }, [services, client, topic, run, aiKnown, aiOn]);

  if (!topic) {
    const all = (
      <div className="ld-acts ld-acts-topic ld-acts--under-head">
        <Link to="/grammar" className="k-btn k-btn--primary k-btn--lg">
          All grammar topics
        </Link>
      </div>
    );
    return (
      <div className="page page--narrow practice">
        <PageSheet title="Practice" line="This grammar topic was not found." phone={all}>
          {computer ? all : null}
        </PageSheet>
      </div>
    );
  }
  const backLink = (look: "primary" | "secondary") => (
    <UpLink
      to="/grammar/$topic"
      params={{ topic: topic.id }}
      className={`k-btn k-btn--${look} k-btn--lg`}
    >
      Back to {topic.title}
    </UpLink>
  );
  const back = (
    <div className="ld-acts ld-acts-topic">
      <Button variant="primary" size="lg" onClick={again}>
        Practice again
      </Button>
      {backLink("secondary")}
    </div>
  );
  const failure = (
    <>
      <p className="error-text" role="alert">
        {error}
      </p>
      {back}
    </>
  );
  // Nothing to practice: trying again would build the same empty session.
  const backOnly = (
    <div className="ld-acts ld-acts-topic ld-acts--under-head">{backLink("primary")}</div>
  );
  return (
    <div className="page page--narrow practice">
      {phase.name === "loading" ? (
        <LessonWaiting title={`Practice: ${topic.title}`} onLeave={() => void leave()} />
      ) : phase.name === "start" ? (
        <PageSheet
          title={`Practice: ${topic.title}`}
          line="The lesson could not be prepared."
          phone={failure}
        >
          {computer ? failure : null}
        </PageSheet>
      ) : phase.name === "session" ? (
        <Session
          exercises={phase.exercises}
          listening={phase.listening}
          title={`Practice: ${topic.title}`}
          onLeft={(answered) => saved(answered.length)}
          onLeave={leave}
          onFinish={(answered, skipped, state) => {
            saved(answered.length);
            setEnded(state);
            setPhase({ name: "summary", answered, skipped, empty: false });
          }}
          inspector={inspector}
        />
      ) : ended ? (
        <TopicSummary state={ended} topic={topic} onAgain={again} />
      ) : (
        <Summary
          inspector={inspector}
          answered={[]}
          skipped={0}
          empty
          onAgain={again}
          emptyTitle={`Practice: ${topic.title}`}
          emptyText={<NotReadyText why={emptyWhy} />}
          actions={backOnly}
        />
      )}
      {inspector.portal}
    </div>
  );
}
