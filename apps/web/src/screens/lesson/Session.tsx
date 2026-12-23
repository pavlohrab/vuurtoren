import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Exercise } from "@app/core";
import { grammarTopic } from "@app/content";
import {
  Button,
  Count,
  ExerciseCard,
  ExerciseProgress,
  motionAttr,
  shortcutBlocked,
  useNativeMode,
} from "@app/ui";
import { clipId } from "@app/anki";
import { claimSay } from "../../audio/play.js";
import { useSay } from "../../audio/useSay.js";
import {
  androidListen,
  androidListenAvailable,
  androidStopListening,
} from "../../platform/androidListen.js";
import { micPlace } from "../../platform/index.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { speakDutch } from "../../practice/speech.js";
import { toWav16k } from "../../practice/wav.js";
import { useServices } from "../../services/context.js";
import type { SettingsPlace } from "../../services/errors.js";
import { useHoldFreshness } from "../../services/freshness.js";
import { useBackClose } from "../../shell/backStack.js";
import { SettingsButton } from "../../shell/SettingsButton.js";
import { rememberPracticeReturn } from "../practiceReturn.js";
import { type Answered, LEAVE_MS, type Resume, usePracticeSession } from "../practiceSession.js";
import type { WordInspectorHandle } from "../useWordInspector.js";

interface SessionProps {
  exercises: Exercise[];
  listening: boolean;
  resume?: Resume | undefined;
  /** The daily lesson or Practice these words: kept for coming back. Others: not kept. */
  focusKey?: string | undefined;
  onFinish: (answered: Answered[], skipped: number, left?: number) => void;
  /** After answering, the Dutch answer and sentence open the word inspector. */
  inspector: WordInspectorHandle;
}

export function Session({
  exercises: planned,
  listening,
  onFinish,
  inspector,
  resume,
  focusKey,
}: SessionProps) {
  const services = useServices();
  const native = useNativeMode();
  const navigate = useNavigate();
  // On the phone, its own recogniser hears "Say this sentence" (no server needed).
  const phoneListens = useQuery({
    queryKey: ["android-listen"],
    queryFn: androidListenAvailable,
    staleTime: Infinity,
  }).data;
  // The recorded clip when the audio pack has one (starter words, their sentences, stories),
  // else the voice. A rate below 0.9 is the snail: slower than the Settings speed.
  const { play } = useSay();
  const speak = useCallback(
    (text: string, rate?: number) => {
      // The turn is taken now: the clip id takes a moment, and a newer word must win.
      const turn = claimSay();
      void (async () => {
        const word = text.trim().replace(/^(?:de\/het|de|het|een)\s+(?=[\p{L}-]+$)/iu, "");
        const kind = /\s/.test(word) ? "sentence" : "word";
        const clip = await clipId(kind, text);
        await play("practice", { clip, text }, rate ? rate / 0.9 : 1, turn);
      })().catch(() => speakDutch(text, rate));
    },
    [play],
  );
  const feel = useFeel();
  const {
    state: {
      exercises,
      index,
      feedback,
      submitted,
      comesBack,
      streak,
      leaving,
      busy,
      error,
      checkFailed,
      confirmEnd,
      askedAnother,
      marked,
    },
    current,
    skipDictation,
    submit,
    saidRight,
    goNext,
    goOnUnchecked,
    markKnown,
    undoKnown,
    another,
    tryAgain,
    skipSpeaking,
    requestEnd,
    endSession,
    cancelEnd,
  } = usePracticeSession(planned, resume, { focusKey, listening, feel, onFinish });
  // Another device's changes wait until the session ends.
  useHoldFreshness();
  const cardRef = useRef<HTMLDivElement>(null);
  // The first card is just there; only one that comes after Continue slides in.
  const [firstCard, setFirstCard] = useState<string | null>(null);
  if (current && firstCard === null) setFirstCard(current.id);
  useSteadyExercise(cardRef, feedback !== null);

  // Android Back in a lesson is the ×: the same check, then the result with its way back. While it
  // asks, Back goes back to the lesson. The × stays in the list then, under an open word card.
  useBackClose(true, requestEnd);
  useBackClose(confirmEnd, cancelEnd);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // While it asks, the exercise behind doesn't take keys (data-shortcuts-blocked):
      // Enter ends, Esc goes back to the lesson.
      if (confirmEnd) {
        if (e.key === "Escape") {
          e.preventDefault();
          cancelEnd();
        } else if (
          e.key === "Enter" &&
          !(e.target instanceof Element && e.target.closest(".practice-confirm button"))
        ) {
          e.preventDefault();
          cancelEnd();
          endSession();
        }
        return;
      }
      if (e.key !== "Escape" || shortcutBlocked(e)) return;
      e.preventDefault();
      requestEnd();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmEnd, requestEnd, endSession, cancelEnd]);

  /**
   * "Another example" (VAR, Pavlo's variety wish): once per exercise, not for a second go or an
   * extra one itself.
   */
  const canAnother =
    // After a right answer: a miss already brings the word back at the end.
    !!feedback?.correct &&
    !!services.anotherExample &&
    !!current?.prompt.sentence &&
    // Not in a topic session: its sentences are the topic's, not the word's.
    !current.fromTopic &&
    !/-(again|more)$/.test(current.id) &&
    !askedAnother.has(current.id);

  if (!current || skipDictation) return null;
  const last = index === exercises.length - 1;
  // After a miss, a link to the grammar page (the answers so far are already saved). Not in a
  // topic session: it has its own Back to the topic.
  const page = current.topic && !current.fromTopic ? grammarTopic(current.topic) : undefined;
  const topic = page
    ? {
        title: page.title,
        onOpen: () => {
          // Back on the topic comes back here, to this exercise.
          rememberPracticeReturn(
            page.id,
            Object.fromEntries(new URLSearchParams(location.search)),
            location.pathname === "/lesson" ? "/lesson" : "/practice",
          );
          void navigate({ to: "/grammar/$topic", params: { topic: page.id } });
        },
      }
    : undefined;
  return (
    <>
      <div className="practice-top" {...motionAttr(moving(feel))}>
        <button
          type="button"
          className="practice-close"
          onClick={requestEnd}
          aria-label="End session"
          title="End session (Esc)"
        >
          <X size={20} aria-hidden />
          <kbd className="ex-key practice-close-key" aria-hidden>
            Esc
          </kbd>
        </button>
        <ExerciseProgress
          done={index + (feedback ? 1 : 0)}
          at={index + 1}
          total={exercises.length}
        />
        <span className="practice-count">
          <Count
            value={index + 1}
            trend={1}
            animated={moving(feel)}
            suffix={` of ${exercises.length}`}
          />
        </span>
      </div>
      {confirmEnd ? (
        <p
          className="practice-confirm"
          role="group"
          aria-label="End the session?"
          data-shortcuts-blocked
        >
          End the session? Your answers so far are saved.{" "}
          <Button size="sm" variant="primary" onClick={endSession}>
            End session{" "}
            <kbd className="ex-key" aria-hidden>
              Enter
            </kbd>
          </Button>{" "}
          <Button size="sm" variant="ghost" onClick={cancelEnd}>
            Keep going
          </Button>
        </p>
      ) : null}
      <div
        ref={cardRef}
        className={`practice-card${moving(feel) ? " practice-move" : ""}${current.id === firstCard ? " practice-first" : ""}${leaving ? " practice-leaving" : ""}`}
        style={{ "--leave-ms": `${LEAVE_MS}ms` } as React.CSSProperties}
      >
        <ExerciseCard
          key={current.id}
          exercise={current}
          feedback={feedback}
          checking={busy && (current.kind === "use" || current.kind === "meet")}
          submitted={submitted}
          onSubmit={(s) => void submit(s)}
          onContinue={goNext}
          {...(native && services.undoKnown ? { onKnown: () => void markKnown() } : {})}
          {...(marked ? { known: marked.undo ? { onUndo: () => void undoKnown() } : {} } : {})}
          {...(error && checkFailed
            ? {
                notice: (
                  <CheckFailedNotice
                    message={error}
                    go={checkFailed.go}
                    continueLabel={last ? "Finish" : "Continue"}
                    onContinue={goOnUnchecked}
                  />
                ),
              }
            : {})}
          again={current.id.endsWith("-again")}
          {...(canAnother ? { onAnother: () => void another() } : {})}
          comesBack={comesBack}
          streak={streak}
          motion={moving(feel)}
          onSpeak={speak}
          continueLabel={last ? "Finish" : "Continue"}
          onWord={(form, sentence, el) => inspector.open(form, sentence, el)}
          {...(topic ? { topic } : {})}
          onSaidRight={() => void saidRight()}
          sayDutch={feel.sayDutch}
          onTick={() => playSound("tick", feel)}
          onMiss={() => playSound("wrong", feel)}
          onTryAgain={tryAgain}
          onSkipSpeaking={skipSpeaking}
          micPlace={micPlace()}
          {...(phoneListens
            ? { listenLive: { start: androidListen, stop: androidStopListening } }
            : {})}
          {...(services.listening
            ? {
                onHear: async (rec: Blob) => services.listening!.hear(await toWav16k(rec)),
              }
            : {})}
        />
      </div>
      {error && !checkFailed ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * The AI could not check a sentence: what went wrong, and what the learner can do. It sits under
 * the field, and is scrolled into view above the Check band (a phone's keyboard leaves little room).
 */
function CheckFailedNotice({
  message,
  go,
  continueLabel,
  onContinue,
}: {
  message: string;
  go?: SettingsPlace | undefined;
  continueLabel: string;
  onContinue: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div className="practice-unchecked" ref={ref}>
      <p className="error-text" role="alert">
        {message}
      </p>
      <div className="practice-unchecked-actions">
        <Button variant="secondary" size="sm" onClick={onContinue}>
          {continueLabel}
        </Button>
        {go ? <SettingsButton go={go} /> : null}
      </div>
    </div>
  );
}

/** Room kept between the exercise and the result band (px). */
const BAND_GAP = 16;

/**
 * The exercise sits in the middle of the room above the band. When the answer is checked the
 * band grows, which would pull the exercise up by half of that. Instead it stays where it was,
 * and moves up only as far as it must to stay clear of the band.
 */
function useSteadyExercise(ref: React.RefObject<HTMLElement | null>, answered: boolean) {
  const top = useRef<number | null>(null);
  useLayoutEffect(() => {
    // Offsets, not screen positions: the band rises in with a transform, and the page may scroll.
    const first = ref.current?.querySelector<HTMLElement>(".ex-card > :first-child");
    if (!first) return;
    if (!answered) {
      top.current = first.offsetTop;
      return;
    }
    const was = top.current;
    top.current = null;
    if (was === null) return;
    const shift = was - first.offsetTop;
    if (shift <= 0) return;
    const margin = parseFloat(getComputedStyle(first).marginTop) || 0;
    first.style.marginTop = `${margin + shift}px`;
    // Give back what the band would now cover.
    const band = ref.current?.querySelector<HTMLElement>(".ex-strip");
    const above = band?.previousElementSibling;
    if (!band || !(above instanceof HTMLElement)) return;
    const gap = band.offsetTop - (above.offsetTop + above.offsetHeight);
    if (gap < BAND_GAP)
      first.style.marginTop = `${Math.max(margin, margin + shift - (BAND_GAP - gap))}px`;
  });
}
