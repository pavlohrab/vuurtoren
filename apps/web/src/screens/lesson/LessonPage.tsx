/** /lesson: the day's lesson, the one that Today's card describes. */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { type Exercise, UNGRADED } from "@app/core";
import { Skeleton } from "@app/ui";
import { useSoundUnlock } from "../../practice/feel.js";
import { dutchVoiceAvailable, noVoiceNow } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import type { Before } from "../../services/todayTypes.js";
import type { TodayLesson } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { PageHeader } from "../../shell/PageHeader.js";
import { answersSaved } from "../answerSaves.js";
import { isPlanned } from "../lessonCounts.js";
import { countLessonToday } from "../lessonToday.js";
import { readStartOptions } from "../practice/PracticeOptions.js";
import { cameBackFromTopic, clearLesson, type LiveLesson, liveLesson } from "../practiceReturn.js";
import type { Answered } from "../practiceSession.js";
import { useWordInspector } from "../useWordInspector.js";
import { useLeaveLesson } from "./leave.js";
import { offSkills, useLessonSaved } from "./prepare.js";
import { Session } from "./Session.js";
import { BackLink, backFor, Summary } from "./Summary.js";

/** Under this the day's lesson is kept; no list of words has this name. */
const DAY_KEY = "\u0000day";

type Kept = LiveLesson<Exercise, Answered>;
type DayPhase =
  | { name: "loading" }
  | { name: "failed"; error: unknown }
  | { name: "session"; exercises: Exercise[]; before: Before; resume?: Kept; noVoice?: boolean }
  | { name: "summary"; answered: Answered[]; skipped: number; ms: number };

const openOf = ({ exercises, index }: Kept) => exercises.slice(index).filter(isPlanned);

/** Whether the lesson kept in memory has open what the day has open, and as much of it done. */
function sameLesson(kept: Kept, { exercises, before }: TodayLesson): boolean {
  const asks = (of: readonly Exercise[]) =>
    of
      .filter((e) => !UNGRADED.has(e.kind))
      .map((e) => e.planRefs?.join() ?? e.key)
      .sort()
      .join("\n");
  const answered = kept.answered.filter((a) => isPlanned(a.exercise)).length;
  return kept.before.done + answered === before.done && asks(openOf(kept)) === asks(exercises);
}

export function LessonPage() {
  const { from } = useSearch({ from: "/lesson" });
  const entry = useRouterState({ select: (s) => s.location.state.__TSR_key });
  const services = useServices();
  const client = useQueryClient();
  const navigate = useNavigate();
  const inspector = useWordInspector("reading");
  const leave = useLeaveLesson();
  const saved = useLessonSaved();
  useSoundUnlock();
  const [phase, setPhase] = useState<DayPhase>({ name: "loading" });
  const [run, setRun] = useState(0);
  const startedAt = useRef(0);
  const cameBack = useRef(cameBackFromTopic(entry));

  useEffect(() => {
    let here = true;
    const make = async (): Promise<DayPhase | null> => {
      // An answer of the lesson that was just left still counts.
      await answersSaved();
      const kept = liveLesson<Exercise, Answered>(DAY_KEY);
      // Back from a grammar page with only second goes left, which no list knows of.
      if (kept && cameBack.current && openOf(kept).length === 0)
        return { name: "session", exercises: kept.exercises, before: kept.before, resume: kept };
      const [ai] = await Promise.all([
        client
          .ensureQueryData({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() })
          .catch(() => null),
        // Known once this has looked, so that no exercise falls out of a running lesson.
        dutchVoiceAvailable(),
      ]);
      const off = offSkills();
      const noVoice = noVoiceNow();
      const day = await services.startToday({
        noVoice,
        ...(ai?.configured && readStartOptions().ai ? { aiSentences: true } : {}),
        ...(off.length ? { off } : {}),
      });
      if (!day?.exercises.length) return null;
      // Left in this run of the app: with the second goes that were still to come.
      if (kept && sameLesson(kept, day))
        return { name: "session", exercises: kept.exercises, before: kept.before, resume: kept };
      return {
        name: "session",
        exercises: day.exercises,
        before: day.before,
        // Said at the start of a lesson that would have had listening.
        noVoice:
          noVoice &&
          day.before.done === 0 &&
          day.lesson.step === "words" &&
          !off.includes("listening"),
      };
    };
    make().then(
      (next) => {
        if (!here) return;
        startedAt.current = Date.now();
        if (next) setPhase(next);
        else void navigate({ to: "/", replace: true });
      },
      (error: unknown) => {
        if (here) setPhase({ name: "failed", error });
      },
    );
    return () => {
      here = false;
    };
  }, [services, client, navigate, run]);

  if (phase.name === "loading" || phase.name === "failed")
    return (
      <div className="page page--list practice">
        {/* A lesson has no menus: while it has not begun, this is the way out. */}
        <div className="page-back">
          <BackLink back={backFor(from) ?? { to: "/", label: "Back to Today" }} quiet />
        </div>
        {phase.name === "failed" ? (
          <>
            <PageHeader title="Practice" />
            <ErrorNotice
              error={phase.error}
              title="The lesson could not be prepared."
              onRetry={() => {
                setPhase({ name: "loading" });
                setRun((n) => n + 1);
              }}
            />
          </>
        ) : (
          <>
            <PageHeader title="Practice" lede="Preparing…" />
            <Skeleton style={{ height: 160, width: "100%", borderRadius: 10 }} />
          </>
        )}
      </div>
    );
  return (
    <div className="page page--list practice">
      {phase.name === "session" ? (
        <Session
          exercises={phase.exercises}
          before={phase.before}
          resume={phase.resume}
          // What can't be heard here was left out before the lesson began.
          listening
          noVoice={phase.noVoice}
          title="Practice"
          focusKey={DAY_KEY}
          onFinish={(answered, skipped) => {
            clearLesson();
            saved(answered);
            if (answered.length > 0) countLessonToday();
            setPhase({
              name: "summary",
              answered,
              skipped,
              ms: Date.now() - startedAt.current,
            });
          }}
          onLeft={(answered) => {
            if (answered.length > 0) saved(answered);
          }}
          onLeave={() => void leave()}
          inspector={inspector}
        />
      ) : (
        // On a computer the end of a lesson stays in the lesson's column.
        <div className="practice-done">
          <Summary
            inspector={inspector}
            answered={phase.answered}
            skipped={phase.skipped}
            empty={false}
            origin={from}
            ms={phase.ms}
            onAgain={() => void navigate({ to: "/practice", search: {} })}
            onContinueDue={() => void navigate({ to: "/practice", search: { start: "1" } })}
            reviewSkills={readStartOptions().skills}
          />
        </div>
      )}
      {inspector.portal}
    </div>
  );
}
