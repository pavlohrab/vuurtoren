/**
 * /lesson: the day's lesson, the one that Today's card describes. After the day's list `?due=1` is
 * a lesson of more words that are due, and `?more=1` one of more new words.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { type Exercise, UNGRADED } from "@app/core";
import { Button, Skeleton } from "@app/ui";
import { useSoundUnlock } from "../../practice/feel.js";
import { dutchVoiceAvailable, noVoiceNow } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import type { Before } from "../../services/todayTypes.js";
import type { TodayLesson } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { PageHeader } from "../../shell/PageHeader.js";
import { NEW_TEXTS } from "../../texts050.js";
import { answersSaved } from "../answerSaves.js";
import { isPlanned } from "../lessonCounts.js";
import { countLessonToday } from "../lessonToday.js";
import { readStartOptions } from "../practiceOptions.js";
import {
  cameBackToLesson,
  clearLesson,
  type LiveLesson,
  liveLesson,
  rememberLessonEntry,
} from "../practiceReturn.js";
import type { Answered } from "../practiceSession.js";
import { useWordInspector } from "../useWordInspector.js";
import { useLeaveLesson } from "./leave.js";
import { offSkills, useLessonSaved } from "./prepare.js";
import { Session } from "./Session.js";
import { BackLink, backFor, Summary } from "./Summary.js";

type Which = "day" | "due" | "more";
/** Under this a lesson is kept; no list of words has this name. */
const keyOf = (which: Which) => `\u0000${which}`;

type Kept = LiveLesson<Exercise, Answered>;
type DayPhase =
  | { name: "loading" }
  | { name: "failed"; error: unknown }
  | { name: "session"; exercises: Exercise[]; before: Before; resume?: Kept; noVoice?: boolean }
  | { name: "summary"; answered: Answered[]; skipped: number; ms: number };

/** Its own exercises without an answer. One that is open for Try again has had its answer. */
const openOf = ({ exercises, index, answered }: Kept) =>
  exercises
    .slice(index)
    .filter((x) => isPlanned(x) && !answered.some((a) => a.exercise.id === x.id));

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
  const { due, more } = useSearch({ from: "/lesson" });
  const which: Which = due ? "due" : more ? "more" : "day";
  return <Lesson key={which} which={which} />;
}

function Lesson({ which }: { which: Which }) {
  const { from, next: byChoice } = useSearch({ from: "/lesson" });
  const focusKey = keyOf(which);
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
  const cameBack = useRef(cameBackToLesson(entry));
  // Once, as on Practice.
  useEffect(() => rememberLessonEntry(undefined), []);

  useEffect(() => {
    let here = true;
    const read = async (): Promise<DayPhase | null> => {
      // An answer of the lesson that was just left still counts.
      await answersSaved();
      const kept = liveLesson<Exercise, Answered>(focusKey);
      // Back from a grammar page with only second goes left, which no list knows of. A lesson after
      // the list goes on as it was: its next one has other words.
      if (kept && cameBack.current && (which !== "day" || openOf(kept).length === 0))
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
      const opts = {
        noVoice,
        ...(ai?.configured && readStartOptions().ai ? { aiSentences: true } : {}),
        ...(off.length ? { off } : {}),
      };
      if (which !== "day") {
        const exercises = await (which === "due"
          ? services.startMoreDue(opts)
          : services.startMoreWords(opts));
        return exercises.length
          ? { name: "session", exercises, before: { done: 0, right: 0 } }
          : null;
      }
      const day = await services.startToday(opts);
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
    read().then(
      (next) => {
        if (!here) return;
        startedAt.current = Date.now();
        if (next) setPhase(next);
        else if (byChoice && which === "day")
          // The day is finished: what Today offers then, the words that are still due.
          void navigate({
            to: "/lesson",
            search: { due: "1", ...(from ? { from } : {}), next: "1" },
            replace: true,
          });
        else if (byChoice)
          void navigate({ to: "/practice", search: { start: "1" }, replace: true });
        else void navigate({ to: "/", replace: true });
      },
      (error: unknown) => {
        if (here) setPhase({ name: "failed", error });
      },
    );
    return () => {
      here = false;
    };
  }, [services, client, navigate, run, which, focusKey, byChoice, from]);

  /** Makes the lesson, again or the next one. */
  const make = () => {
    setPhase({ name: "loading" });
    setRun((n) => n + 1);
  };
  if (phase.name === "loading" || phase.name === "failed")
    return (
      <div className="page page--list practice">
        {/* A lesson has no menus: while it has not begun, this is the way out. */}
        <div className="page-back">
          <BackLink back={backFor(from) ?? { to: "/", label: "Back to Today" }} quiet />
        </div>
        {phase.name === "failed" ? (
          <>
            <PageHeader title="Lesson" />
            <ErrorNotice
              error={phase.error}
              title="The lesson could not be prepared."
              onRetry={make}
            />
          </>
        ) : (
          <>
            <PageHeader title="Lesson" lede="Preparing…" />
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
          title="Lesson"
          focusKey={focusKey}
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
          {which === "due" ? <NextDue onStart={make} /> : null}
        </div>
      )}
      {inspector.portal}
    </div>
  );
}

/** At the end of a lesson of more due words: the next ones, while there are any. */
function NextDue({ onStart }: { onStart: () => void }) {
  const services = useServices();
  const due = useQuery({
    queryKey: ["moreToday", "end"],
    queryFn: () => answersSaved().then(() => services.moreDue()),
    // What the lesson before this one left is not shown.
    gcTime: 0,
  });
  if (!due.data) return null;
  return (
    <div className="practice-next-due" data-look="0.5">
      <Button size="lg" onClick={onStart}>
        {NEW_TEXTS.moreDue(due.data.refs.length)}
      </Button>
      <p className="k-hint">{NEW_TEXTS.moreDueHint}</p>
    </div>
  );
}
