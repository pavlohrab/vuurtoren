import { useQueryClient } from "@tanstack/react-query";
import {
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { Exercise } from "@app/core";
import {
  Button,
  ComputerFrameContext,
  Count,
  ExerciseCard,
  type ExerciseFeedback,
  type ExerciseSubmit,
  LessonFrame,
  LessonTop,
  PinnedBar,
  makeInert,
} from "@app/ui";
import {
  buzz,
  moving,
  play as playSound,
  useFeel,
  useHere,
  useSoundUnlock,
} from "../../practice/feel.js";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import { refreshAfterAnswer } from "../../shell/todayBadge.js";
import { useBackClose } from "../../shell/backStack.js";
import { UnsavedPanel } from "../lesson/NotTaken.js";
import { Arriving, footPlace, useAnswersInSight } from "../lesson/Session.js";
import { UNSAVED } from "../practiceSession.js";
import "../lesson/lessonDone.css";
import "./courses.css";

/** The exercise's main button, or the panel after an answer, in the frame's bottom. */
function Foot({ place, at }: { place: ReturnType<typeof footPlace>; at: string }) {
  const { node, result } = useSyncExternalStore(place.listen, place.get);
  useAnswersInSight(result, at);
  useLayoutEffect(() => {
    if (result)
      document.querySelector<HTMLElement>(".k-lesson .ex-continue")?.focus({ preventScroll: true });
  }, [result, at]);
  if (!node) return null;
  if (result) return <Fragment key={at}>{node}</Fragment>;
  return (
    <PinnedBar>
      <Arriving key={at} meet={false} className="practice-foot">
        {node}
      </Arriving>
    </PinnedBar>
  );
}

/**
 * A short run through generated exercises (unit practice, "more like this") in the frame of a
 * lesson. Answers are graded by the practice engine and scheduled per word and skill like any
 * other practice; nothing is written to Anki.
 */
export function GeneratedSession({
  label,
  exercises,
  onDone,
}: {
  /** The frame's name: the exercise these were made from. */
  label: string;
  exercises: Exercise[];
  onDone: (correct: number, total: number) => void;
}) {
  const services = useServices();
  const client = useQueryClient();
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState<ExerciseFeedback | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [correct, setCorrect] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [ended, setEnded] = useState(false);
  const [foot] = useState(footPlace);
  const feel = useFeel();
  useSoundUnlock();
  const card = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  // An answer is saved once, also when it is sent twice before the first is in.
  const sent = useRef(false);
  /** The answer that was given last, for Try again. */
  const last = useRef<ExerciseSubmit | null>(null);
  // On a computer the answers stand far from the window's edge, and the panel says it there.
  const panel = useContext(ComputerFrameContext);
  const here = useHere();
  // When the current card was shown (set after render; Date.now() is impure during render).
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [index]);

  // The frame lies on the page: nothing under it takes the keys or a tap.
  const [host] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    const behind = [...document.body.children];
    document.body.append(host);
    const free = makeInert(behind);
    return () => {
      free();
      host.remove();
    };
  }, [host]);

  // The focus goes to the task (a field takes it by itself), and to the end's heading.
  useEffect(() => {
    if (ended) return head.current?.focus({ preventScroll: true });
    const at = document.activeElement;
    if (at instanceof Element && at.matches("input, textarea") && card.current?.contains(at))
      return;
    const task = card.current?.querySelector<HTMLElement>(".ex-ask");
    if (task) task.tabIndex = -1;
    task?.focus({ preventScroll: true });
  }, [index, ended]);

  const answered = index + (feedback ? 1 : 0);
  const leave = () => onDone(correct, ended ? exercises.length : answered);
  useBackClose(true, leave);
  const current = exercises[index];
  if (!current) return null;

  const submit = async (s: ExerciseSubmit) => {
    if (sent.current) return;
    sent.current = true;
    last.current = s;
    setSaving(true);
    setError(null);
    try {
      const result = await services.answerExercise(current, {
        exerciseId: current.id,
        answer: s.answer,
        hintsUsed: s.hintsUsed,
        ms: Date.now() - shownAt.current,
      });
      refreshAfterAnswer(client);
      setSubmitted(s.answer);
      setFeedback({ correct: result.correct, ...(result.note ? { note: result.note } : {}) });
      if (result.correct) setCorrect((c) => c + 1);
      if (!here.current) return;
      playSound(result.correct ? "right" : "wrong", feel);
      if (!result.correct) buzz(feel);
    } catch (e) {
      sent.current = false;
      setError(errorText(e, UNSAVED));
    } finally {
      setSaving(false);
    }
  };

  const next = () => {
    foot.put(null);
    if (index + 1 >= exercises.length) {
      setEnded(true);
      playSound("done", feel);
      return;
    }
    sent.current = false;
    setIndex(index + 1);
    setFeedback(null);
    setSubmitted(null);
  };

  const done = ended ? exercises.length : answered;
  return createPortal(
    <LessonFrame
      label={label}
      parts={!ended}
      contentKey={ended ? "end" : current.id}
      onLeave={leave}
      top={
        ended ? null : (
          <LessonTop
            close="End"
            onClose={leave}
            share={done / exercises.length}
            barText={`${index + 1} of ${exercises.length}`}
            counts={{ answered: done, toRetry: 0, toGo: exercises.length - done, unit: "exercise" }}
            motion={moving(feel)}
          />
        )
      }
      bottom={
        ended ? null : error && panel ? (
          <UnsavedPanel
            message={error}
            onTryAgain={() => last.current && void submit(last.current)}
            motion={moving(feel)}
            keys
          />
        ) : (
          <Foot place={foot} at={current.id} />
        )
      }
    >
      {ended ? (
        <div className="ld cs-end">
          <h1 className="page-title" tabIndex={-1} ref={head}>
            Practice done
          </h1>
          <div className="ld-nums">
            <div>
              <b>
                <Count value={exercises.length} />
              </b>
              <span>exercises done</span>
            </div>
            <div>
              <b>
                <Count value={correct} />
              </b>
              <span>right</span>
            </div>
          </div>
          <div className="ld-acts">
            <Button variant="primary" size="lg" onClick={leave}>
              Continue
            </Button>
          </div>
        </div>
      ) : (
        <Arriving
          key={current.id}
          meet={current.kind === "meet"}
          className={`practice-card${moving(feel) ? " practice-move" : ""}${index === 0 ? " practice-first" : ""}`}
          ref={card}
        >
          <ExerciseCard
            key={current.id}
            exercise={current}
            saving={saving}
            feedback={feedback}
            submitted={submitted}
            onSubmit={(s) => void submit(s)}
            {...(panel ? { onEdit: () => setError(null) } : {})}
            onContinue={next}
            continueLabel={index + 1 >= exercises.length ? "Finish" : "Continue"}
            motion={moving(feel)}
            onTick={() => playSound(current.kind === "pairs" ? "pair" : "tick", feel)}
            onMiss={() => playSound("wrong", feel)}
            onRight={() => playSound("right", feel)}
            onFoot={foot.put}
          />
          {error && !panel ? (
            <p className="error-text" role="alert">
              {error}
            </p>
          ) : null}
        </Arriving>
      )}
    </LessonFrame>,
    host,
  );
}
