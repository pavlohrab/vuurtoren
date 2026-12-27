import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  type ComponentProps,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Exercise } from "@app/core";
import { grammarTopic } from "@app/content";
import {
  ComputerFrameContext,
  ExerciseCard,
  GESTURE,
  LessonFrame,
  LessonTop,
  PinnedBar,
  useArmed,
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
import { onScreenKeyboard } from "../../platform/screenKeyboard.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { speakDutch } from "../../practice/speech.js";
import { toWav16k } from "../../practice/wav.js";
import { useServices } from "../../services/context.js";
import type { Before } from "../../services/todayTypes.js";
import { useHoldFreshness } from "../../services/freshness.js";
import { useBackClose } from "../../shell/backStack.js";
import { useNoMenus } from "../../shell/pages.js";
import { useShell } from "../../shell/ShellContext.js";
import { lessonCounts } from "../lessonCounts.js";
import { rememberPracticeReturn, rememberLessonEntry } from "../practiceReturn.js";
import {
  type Answered,
  LEAVE_MS,
  type Resume,
  type SessionState,
  usePracticeSession,
} from "../practiceSession.js";
import type { WordInspectorHandle } from "../useWordInspector.js";
import { NEW_TEXTS } from "../../texts050.js";
import { useSheetBars } from "../../theme.js";
import { aboutWord } from "./aboutWord.js";
import { UncheckedPanel, UnsavedPanel } from "./NotTaken.js";

interface SessionProps {
  exercises: Exercise[];
  listening: boolean;
  resume?: Resume | undefined;
  /** What of the lesson was answered before this Start, as Today's card says it. */
  before?: Before | undefined;
  /** Said once at the start: this device has no Dutch voice. */
  noVoice?: boolean | undefined;
  /** The daily lesson or Practice these words: kept for coming back. Others: not kept. */
  focusKey?: string | undefined;
  /** The page's heading, for screen readers. */
  title: string;
  /** `state` is the lesson as it ended: what its last page counts. */
  onFinish: (answered: Answered[], skipped: number, state: SessionState) => void;
  /**
   * The lesson was left before its end, with the answers so far. It comes again when an answer
   * was saved after the page was gone.
   */
  onLeft: (answered: Answered[]) => void;
  /** Go to the page the lesson was opened from. */
  onLeave: () => void;
  /** After answering, the Dutch answer and sentence open the word inspector. */
  inspector: WordInspectorHandle;
}

/** A question takes no tap while it comes in (ms); useArmed adds its own 100. */
const ARRIVES = 200;
/** A finger that was down before the question came is up again by now (ms). */
const OLD_PRESS = 1000;

export function Session({
  exercises: planned,
  listening,
  title,
  onFinish,
  onLeft,
  onLeave,
  inspector,
  resume,
  before,
  noVoice = false,
  focusKey,
}: SessionProps) {
  const services = useServices();
  const native = useNativeMode();
  const navigate = useNavigate();
  const router = useRouter();
  // On the phone, its own recogniser hears "Say this sentence" (no server needed).
  const phoneListens = useQuery({
    queryKey: ["android-listen"],
    queryFn: androidListenAvailable,
    staleTime: Infinity,
  }).data;
  // The recorded clip when the audio pack has one (starter words, their sentences, stories),
  // else the voice. A rate below 0.9 is the snail: slower than the Settings speed.
  const { play, playing } = useSay();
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
    state,
    current,
    skipDictation,
    submit,
    sendAgain,
    edited,
    saidRight,
    goNext,
    goOnUnchecked,
    markKnown,
    undoKnown,
    another,
    tryAgain,
    skipSpeaking,
    skipOne,
  } = usePracticeSession(planned, resume, {
    before,
    focusKey,
    listening,
    feel,
    // Called after the draw that shows the end, so `state` is the ended one.
    onFinish: (answered, skipped) => onFinish(answered, skipped, state),
    onLeft,
  });
  const {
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
    askedAnother,
    marked,
  } = state;
  useNoMenus();
  useSheetBars(!useContext(ComputerFrameContext));
  // Another device's changes wait until the session ends.
  useHoldFreshness();
  const cardRef = useRef<HTMLDivElement>(null);
  // The first card is just there; only one that comes after Continue slides in.
  const [firstCard, setFirstCard] = useState<string | null>(null);
  if (current && firstCard === null) setFirstCard(current.id);
  const answered = feedback !== null;
  const shownId = current?.id;
  useBand();
  const [foot] = useState(footPlace);
  useFieldInSight(cardRef);
  // The focus goes to the task (a field has taken it already), and to Continue after an answer
  // (Foot).
  useLayoutEffect(() => {
    const card = cardRef.current;
    const at = document.activeElement;
    if (!card || answered || focusElsewhere()) return;
    if (!(at instanceof Element && at.matches("input, textarea") && card.contains(at))) {
      const task = card.querySelector<HTMLElement>(".ex-ask");
      if (task) task.tabIndex = -1;
      task?.focus({ preventScroll: true });
    }
  }, [shownId, answered]);

  const shell = useShell();
  // The word card is about this question: it closes when the lesson goes on.
  const { setInspectorOpen } = shell;
  useEffect(() => () => setInspectorOpen(false), [shownId, setInspectorOpen]);
  const panelOpen = shell.inspectorOpen && inspector.current !== null;
  const left = useRef(false);
  const leave = () => {
    // × pressed twice at once goes back once.
    if (left.current) return;
    left.current = true;
    shell.setInspectorOpen(false);
    onLeft(state.answered);
    onLeave();
  };
  // Android's Back is the ×. The word panel over the lesson closes first, at Back and at Esc.
  useBackClose(true, leave);

  /**
   * "Another example": once per exercise, not for a second go or an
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
  const counts = lessonCounts(state);
  // The question on the screen is counted before its answer, so the number stays with the answer, also
  // at Try again.
  const isAnswered = state.answered.some((a) => a.exercise.id === current.id);
  const at = Math.min(counts.total, counts.answered + (feedback || isAnswered ? 0 : 1));
  // A lesson of new words only has no counts: the bar says which card it is.
  const barText = counts.total ? `${at} of ${counts.total}` : `${index + 1} of ${exercises.length}`;
  // After a miss, a link to the grammar page (the answers so far are already saved). Not in a
  // topic session: it has its own Back to the topic.
  const page = current.topic && !current.fromTopic ? grammarTopic(current.topic) : undefined;
  const topic = page
    ? {
        title: page.title,
        onOpen: () => {
          // Back on the topic comes back here, to this exercise.
          const { pathname, search, state } = router.state.location;
          rememberLessonEntry(state);
          rememberPracticeReturn(
            page.id,
            search as Record<string, string>,
            pathname === "/lesson" ? "/lesson" : "/practice",
          );
          void navigate({ to: "/grammar/$topic", params: { topic: page.id } });
        },
      }
    : undefined;
  return (
    <LessonFrame
      label={title}
      parts
      contentKey={current.id}
      onLeave={() => {
        // Esc. A dialog that did not take the key itself still keeps the lesson.
        if (document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
        if (panelOpen) shell.setInspectorOpen(false);
        else leave();
      }}
      top={
        <>
          <h1 className="k-sr">{title}</h1>
          <LessonTop
            close="Close the lesson"
            onClose={leave}
            share={counts.share}
            barText={barText}
            counts={{ ...counts, unit: "exercise" }}
            quiet={playing !== null}
            motion={moving(feel)}
          />
          {noVoice && current.id === firstCard ? (
            <p className="k-hint practice-novoice" role="status">
              This device has no Dutch voice, so the listening exercises are left out of this
              lesson.
            </p>
          ) : null}
        </>
      }
      bottom={
        error && checkFailed ? (
          <UncheckedPanel
            exerciseId={current.id}
            message={error}
            go={checkFailed.go}
            continueLabel={last ? "Finish" : "Continue"}
            onContinue={goOnUnchecked}
            onSettings={() => rememberLessonEntry(router.state.location.state)}
            motion={moving(feel)}
            keys={feel.keysForAnswers}
          />
        ) : error && !feedback ? (
          <UnsavedPanel
            message={error}
            onTryAgain={sendAgain}
            motion={moving(feel)}
            keys={feel.keysForAnswers}
          />
        ) : (
          <Foot
            place={foot}
            question={current.id}
            data-keys={feel.keysForAnswers ? undefined : "off"}
          />
        )
      }
    >
      <Arriving
        key={current.id}
        meet={current.kind === "meet"}
        ref={cardRef}
        className={`practice-card${moving(feel) ? " practice-move" : ""}${current.id === firstCard ? " practice-first" : ""}${leaving ? " practice-leaving" : ""}`}
        style={{ "--leave-ms": `${LEAVE_MS}ms` } as React.CSSProperties}
        data-keys={feel.keysForAnswers ? undefined : "off"}
      >
        <ExerciseCard
          exercise={current}
          feedback={feedback}
          checking={busy && (current.kind === "use" || current.kind === "meet")}
          saving={busy}
          submitted={submitted}
          onSubmit={(s) => void submit(s)}
          onEdit={edited}
          onContinue={goNext}
          {...(native && services.undoKnown ? { onKnown: () => void markKnown() } : {})}
          {...(marked ? { known: marked.undo ? { onUndo: () => void undoKnown() } : {} } : {})}
          {...(error && feedback ? { saveError: error } : {})}
          again={current.id.endsWith("-again")}
          {...(canAnother ? { onAnother: () => void another() } : {})}
          comesBack={comesBack}
          toWrite={NEW_TEXTS.toWrite}
          topicBack={NEW_TEXTS.topicBack}
          streak={streak}
          motion={moving(feel)}
          keys={feel.keysForAnswers}
          onFoot={foot.put}
          onSpeak={speak}
          continueLabel={last ? "Finish" : "Continue"}
          onWord={(form, sentence, el) => inspector.open(form, sentence, el, aboutWord(current))}
          {...(topic ? { topic } : {})}
          onSaidRight={() => void saidRight()}
          sayDutch={feel.sayDutch}
          onTick={() => playSound(current.kind === "pairs" ? "pair" : "tick", feel)}
          onRight={() => playSound("right", feel)}
          onMiss={() => playSound("wrong", feel)}
          onTryAgain={tryAgain}
          onSkipSpeaking={skipSpeaking}
          onSkip={skipOne}
          onSkipAll={skipSpeaking}
          serverLine={NEW_TEXTS.sayServer}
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
      </Arriving>
    </LessonFrame>
  );
}

/**
 * The place of one question. It takes no tap until `ARRIVES` ms (and useArmed's own) after it came,
 * and no tap that began before it. Keys and a screen reader's press answer at once, but Enter
 * passes a new word's card (`meet`) only after the same rest.
 */
export function Arriving({
  meet,
  ...rest
}: Omit<ComponentProps<"div">, "onPointerDownCapture" | "onClickCapture"> & {
  meet: boolean;
}) {
  const [cameAt] = useState(() => performance.now());
  const armed = useArmed(cameAt + ARRIVES);
  /** A press began on this question. */
  const pressed = useRef(false);
  // A layout effect: this must hear the key before the card, which listens on the window too.
  useLayoutEffect(() => {
    if (!meet) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Enter" && performance.now() <= cameAt + ARRIVES + GESTURE.armMs)
        e.preventDefault();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [meet, cameAt]);
  return (
    <div
      {...rest}
      onPointerDownCapture={() => {
        pressed.current = true;
        armed.onPointerDownCapture();
      }}
      onClickCapture={(e) => {
        const old = !pressed.current && e.detail > 0 && performance.now() < cameAt + OLD_PRESS;
        pressed.current = false;
        if (armed.take() && !old) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}

/** A dialog, a toast or the word panel has the focus, and keeps it. */
function focusElsewhere(): boolean {
  const at = document.activeElement;
  return !!at && at !== document.body && !at.closest(".k-lesson");
}

/** The keyboard came up: the field it types into stays in sight, above the band with Check. */
function useFieldInSight(card: React.RefObject<HTMLElement | null>) {
  useEffect(
    () =>
      onScreenKeyboard(({ up, field }) => {
        if (up && field && card.current?.contains(field))
          field.scrollIntoView?.({ block: "nearest" });
      }),
    [card],
  );
}

interface LessonFoot {
  node: ReactNode;
  /** It is the panel after an answer, not a button for the bar. */
  result: boolean;
}

/**
 * Holds what the exercise gives to the frame's bottom: its main button, or the panel after an
 * answer. Only the bottom draws again when it changes: the exercise gives it at every render, and
 * with a state of Session that would not end.
 */
export function footPlace() {
  let foot: LessonFoot = { node: null, result: false };
  const listeners = new Set<() => void>();
  return {
    get: () => foot,
    put: (node: ReactNode, result = false) => {
      foot = { node, result };
      for (const l of listeners) l();
    },
    listen: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}

/** The question too, where the room over the panel holds it with its answers. */
function keepQuestion(answers: Iterable<Element>) {
  const question = document.querySelector(".practice-card .ex-prompt-row");
  const room = question?.closest(".k-lesson-scroll");
  if (!question || !room) return;
  const { top, height } = room.getBoundingClientRect();
  const from = question.getBoundingClientRect().top;
  const ends = [...answers].map((el) => el.getBoundingClientRect().bottom);
  if (from < top && Math.max(...ends) - from <= height) room.scrollTop -= top - from;
}

const PANEL = ".k-lesson > .k-result";

/**
 * The panel takes room from the exercise: the answer that was given and the right one stay in sight.
 * What has to move for it glides, unless Movement is off.
 */
function showAnswers() {
  const room = document.querySelector<HTMLElement>(".k-lesson-scroll");
  const answers = document.querySelectorAll(
    ".practice-card :is([data-result], .ex-built, .ex-input)",
  );
  if (!room || !answers.length) return;
  const was = room.scrollTop;
  // The higher of two comes last, so it wins where there is no room for both.
  for (const el of [...answers].reverse()) el.scrollIntoView?.({ block: "nearest" });
  keepQuestion(answers);
  const to = room.scrollTop;
  if (to === was || document.querySelector<HTMLElement>(PANEL)?.dataset["motion"] !== "on") return;
  room.scrollTop = was;
  room.scrollTo?.({ top: to, behavior: "smooth" });
}

/**
 * Keeps the answers in sight over the panel: when it comes, and when its words change its height. A
 * sentence that was opened in it moves nothing: the question keeps its place (InSentence.tsx).
 */
export function useAnswersInSight(result: boolean, question: string) {
  useLayoutEffect(() => {
    if (!result) return;
    showAnswers();
    const panel = document.querySelector<HTMLElement>(PANEL);
    if (!panel || typeof ResizeObserver === "undefined") return;
    let high = panel.offsetHeight;
    let opened = false;
    const ro = new ResizeObserver(() => {
      if (panel.offsetHeight === high) return;
      high = panel.offsetHeight;
      const was = opened;
      opened = panel.querySelector(".ex-in-sentence") !== null;
      if (opened && !was) return;
      // Over an open word card the question stays in sight instead (revealAboveSheet.ts).
      if (!document.querySelector('.k-sheet[data-live="page"][data-state="open"]')) showAnswers();
    });
    ro.observe(panel);
    return () => ro.disconnect();
  }, [result, question]);
}

/** The bottom bar with the exercise's main button, which rests as the question does, or the result. */
function Foot({
  place,
  question,
  "data-keys": keys,
}: {
  place: ReturnType<typeof footPlace>;
  question: string;
  "data-keys": string | undefined;
}) {
  const { node, result } = useSyncExternalStore(place.listen, place.get);
  useBand();
  useAnswersInSight(result, question);
  useLayoutEffect(() => {
    if (result && !focusElsewhere())
      document.querySelector<HTMLElement>(".k-lesson .ex-continue")?.focus({ preventScroll: true });
  }, [result, question]);
  if (!node) return null;
  if (result) return <Fragment key={question}>{node}</Fragment>;
  return (
    <PinnedBar>
      <Arriving
        key={question}
        meet={false}
        className="practice-foot"
        data-testid="lesson-foot"
        data-keys={keys}
      >
        {node}
      </Arriving>
    </PinnedBar>
  );
}

const BAND = ".k-lesson :is(.k-lesson-pinned, .k-result)";

/** Tells the toasts how high the band with Check or the result is, so they stand above it. */
function useBand() {
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    const measure = () => {
      const band = document.querySelector<HTMLElement>(BAND);
      // On a computer the bottom bar floats over the window's edge.
      const under = band ? parseFloat(getComputedStyle(band).marginBottom) || 0 : 0;
      if (band) root.setProperty("--lesson-band", `${band.offsetHeight + under}px`);
      else root.removeProperty("--lesson-band");
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    for (const band of document.querySelectorAll(BAND)) ro.observe(band);
    return () => ro.disconnect();
  });
  useLayoutEffect(
    () => () => void document.documentElement.style.removeProperty("--lesson-band"),
    [],
  );
}
