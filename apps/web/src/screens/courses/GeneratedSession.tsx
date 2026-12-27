import { useQueryClient } from "@tanstack/react-query";
import {
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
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
  PhoneSheet,
  PinnedBar,
  RESULT_RESTS,
  makeInert,
  shortcutBlocked,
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
import { useSheetBars } from "../../theme.js";
import { aboutWord } from "../lesson/aboutWord.js";
import type { WordInspectorHandle } from "../useWordInspector.js";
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
  inspector,
}: {
  /** The frame's name: the exercise these were made from. */
  label: string;
  exercises: Exercise[];
  onDone: (correct: number, total: number) => void;
  /** After answering, the Dutch words open the word card, as in a lesson. */
  inspector?: WordInspectorHandle | undefined;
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
  const endedAt = useRef(0);
  // On a computer the answers stand far from the window's edge, and the panel says it there.
  const panel = useContext(ComputerFrameContext);
  useSheetBars(!panel);
  const here = useHere();
  // When the current card was shown (set after render; Date.now() is impure during render).
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [index]);

  // The frame lies on the page: nothing under it takes the keys or a tap. It stands where a
  // lesson does, so that a computer's word card has its column beside it.
  const [host] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    (document.getElementById("content") ?? document.body).append(host);
    const behind: Element[] = [];
    for (let at: Element = host; at !== document.body && at.parentElement; at = at.parentElement)
      for (const el of at.parentElement.children)
        if (el !== at && !el.matches(".inspector-panel")) behind.push(el);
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

  // The word card is about one question: it closes when that one goes.
  const closeCard = inspector?.close;
  useEffect(() => {
    closeCard?.();
    return () => closeCard?.();
  }, [index, ended, closeCard]);

  const answered = index + (feedback ? 1 : 0);
  const leave = () => onDone(correct, ended ? exercises.length : answered);
  useBackClose(true, leave);
  // At the end Enter goes back, but not with the press that came for the last question.
  const enter = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Enter" || shortcutBlocked(e)) return;
    if (performance.now() < endedAt.current + RESULT_RESTS) return e.preventDefault();
    if (e.repeat || (e.target instanceof Element && e.target.closest("button"))) return;
    e.preventDefault();
    leave();
  });
  useEffect(() => {
    if (!ended || !panel) return;
    endedAt.current = performance.now();
    const key = (e: KeyboardEvent) => enter(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ended, panel]);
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
    // Outside the shell, with the frame that the end's look asks for (lessonDone.css).
    <div className="cs-over" data-frame={panel ? "computer" : "phone"}>
      <LessonFrame
        label={label}
        parts
        end={ended}
        contentKey={ended ? "end" : current.id}
        onLeave={() => {
          // Esc. A sheet or a dialog keeps the practice, and the word card closes before it.
          if (document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
          if (inspector && inspector.current !== null) inspector.close();
          else leave();
        }}
        top={
          ended ? null : (
            <LessonTop
              close="End"
              onClose={leave}
              share={done / exercises.length}
              barText={`${index + 1} of ${exercises.length}`}
              counts={{
                answered: done,
                toRetry: 0,
                toGo: exercises.length - done,
                unit: "exercise",
              }}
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
          <div className="ld ld--sheet cs-end">
            <PhoneSheet>
              <div className="ld-top">
                <h1 className="page-title" tabIndex={-1} ref={head}>
                  Practice done
                </h1>
                <div className="ld-nums">
                  <div>
                    <b>
                      <Count value={exercises.length} />
                    </b>
                    <span>{exercises.length === 1 ? "exercise" : "exercises"} done</span>
                  </div>
                  <div>
                    <b>
                      <Count value={correct} />
                    </b>
                    <span>right</span>
                  </div>
                </div>
              </div>
              <div className="ld-acts">
                <Button variant="primary" size="lg" onClick={leave}>
                  Continue
                  {panel && feel.keysForAnswers ? (
                    <kbd className="ex-key" aria-hidden>
                      Enter
                    </kbd>
                  ) : null}
                </Button>
              </div>
            </PhoneSheet>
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
              {...(inspector
                ? {
                    onWord: (form: string, sentence: string | undefined, el: HTMLElement) =>
                      inspector.open(form, sentence, el, aboutWord(current)),
                  }
                : {})}
            />
            {error && !panel ? (
              <p className="error-text" role="alert">
                {error}
              </p>
            ) : null}
          </Arriving>
        )}
      </LessonFrame>
    </div>,
    host,
  );
}
