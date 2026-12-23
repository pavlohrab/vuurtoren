/**
 * A practice lesson's steps as one pure function. The screen sends what happened (an answer saved,
 * Continue, the slide done, Esc) and shows the state that comes back; the
 * service calls, the timer and the sounds live in `usePracticeSession`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  type MutableRefObject,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Exercise } from "@app/core";
import { type ExerciseFeedback, type ExerciseSubmit, useToast } from "@app/ui";
import { stopSaying } from "../audio/play.js";
import { buzz, moving, play as playSound, type PracticeFeel } from "../practice/feel.js";
import { useServices } from "../services/context.js";
import {
  AI_CHECK_LEAD,
  AICheckError,
  describeError,
  errorText,
  type SettingsPlace,
} from "../services/errors.js";
import type { AnswerResult, KnownUndo } from "../services/types.js";
import { countLessonToday } from "./lessonToday.js";
import { rememberLesson } from "./practiceReturn.js";
import { WORD_VIEWS } from "./useWordActions.js";

/** How long the old exercise takes to leave; the card's CSS reads it too. */
export const LEAVE_MS = 120;
/** Answers after which leaving a lesson halfway still counts it for today. */
const LEAVE_COUNTS = 3;

/** One answered exercise of the running session. */
export interface Answered {
  exercise: Exercise;
  result: AnswerResult;
}

/** A lesson coming back from a grammar page. */
export interface Resume {
  index: number;
  answered: Answered[];
  skipped: number;
}

export interface CheckFailed {
  go?: SettingsPlace;
}

export interface SessionState {
  /** The lesson grows by a missed word's second go at the end (algorithms.md 5.7.8). */
  exercises: Exercise[];
  index: number;
  /** Bumped on every move or end; async results carry the step they started on. */
  step: number;
  feedback: ExerciseFeedback | null;
  submitted: string | null;
  /** After a miss, the word comes back at the end of the lesson (comeBack). */
  comesBack: boolean;
  /** Right answers in a row, for "5 right in a row". */
  streak: number;
  answered: Answered[];
  skipped: number;
  /** Exercises tried again after a miss (Say this sentence). */
  retried: ReadonlySet<string>;
  /** Exercises the learner said were heard wrong: their second go is not added. */
  saidRight: ReadonlySet<string>;
  askedAnother: ReadonlySet<string>;
  busy: boolean;
  /** The exercise slides out before the next one comes in (Movement on). */
  leaving: boolean;
  confirmEnd: boolean;
  /** Esc while an answer is saving: end once it settles. */
  endWhenSaved: boolean;
  error: string | null;
  /** The error is a failed AI check: nothing was written, so the lesson may go on. `go` is where
   * the cause is fixed. */
  checkFailed: CheckFailed | null;
  ended: null | { answered: Answered[]; skipped: number; left: number };
  /** The lesson as it began: the order and the pairs that Undo of "I know it" goes back to. */
  planned: readonly Exercise[];
  /** The new-word cards of the words marked "I know it" here. */
  known: readonly Exercise[];
  /** The exercises that those marks took out. */
  out: readonly Exercise[];
}

export type SessionEvent =
  /** An answer goes to be saved; `saidRight` for "I said it right" after a miss. */
  | { type: "answer-sent"; saidRight?: boolean }
  /** `exercise` is the one the answer was sent for: a late answer still counts. */
  | {
      type: "answered";
      step: number;
      exercise: Exercise;
      answer: string;
      result: AnswerResult;
      again: Exercise | null;
    }
  /** No message: a toast says it. `check` says it was the AI check that failed, not the save. */
  | { type: "answer-failed"; step: number; message: string | null; check?: CheckFailed }
  /** "I know it" on a new word is saved: its exercises leave the lesson. */
  | { type: "known"; step: number; key: string }
  /** Its Undo is saved: the word comes back. */
  | { type: "known-undone"; key: string }
  /** Continue after a failed check: on without grading the sentence. */
  | { type: "skip-unchecked"; moving: boolean }
  | { type: "said-right"; step: number; exercise: Exercise; result: AnswerResult }
  /** Continue; `moving: false` (Movement off) moves at once, else after the slide. */
  | { type: "continue"; moving: boolean }
  /** The slide is done (LEAVE_MS). */
  | { type: "left"; step: number }
  | { type: "another-asked" }
  | { type: "another-found"; step: number; more: Exercise | null }
  | {
      type: "try-again" | "skip-speaking" | "skip-unheard" | "end-asked" | "end-cancelled" | "end";
    };

export function initSession(planned: Exercise[], resume?: Resume): SessionState {
  return {
    exercises: planned,
    index: resume?.index ?? 0,
    step: 0,
    feedback: null,
    submitted: null,
    comesBack: false,
    streak: 0,
    answered: resume?.answered ?? [],
    skipped: resume?.skipped ?? 0,
    retried: new Set(),
    saidRight: new Set(),
    askedAnother: new Set(),
    busy: false,
    leaving: false,
    confirmEnd: false,
    endWhenSaved: false,
    error: null,
    checkFailed: null,
    ended: null,
    planned,
    known: [],
    out: [],
  };
}

const isAgain = (x: Exercise) => x.id.endsWith("-again");

/** The lesson ends. Ended early, `left` counts what was still open. */
function finish(s: SessionState, early: boolean): SessionState {
  // The exercises after this one, and this one unless it was answered.
  const current = s.exercises[s.index];
  const done = s.answered.some((a) => a.exercise.id === current?.id);
  const left = early ? Math.max(0, s.exercises.length - s.index - (done ? 1 : 0)) : 0;
  return {
    ...s,
    step: s.step + 1,
    busy: false,
    leaving: false,
    confirmEnd: false,
    endWhenSaved: false,
    ended: { answered: s.answered, skipped: s.skipped, left },
  };
}

/** The next exercise, or the end after the last. */
function advance(s: SessionState): SessionState {
  if (s.index + 1 >= s.exercises.length) return finish(s, false);
  return moveTo(s, s.exercises);
}

function moveTo(s: SessionState, exercises: Exercise[]): SessionState {
  return show({ ...s, exercises, index: s.index + 1 });
}

/** The exercise at the index comes on the screen, not answered yet. */
function show(s: SessionState): SessionState {
  return {
    ...s,
    step: s.step + 1,
    feedback: null,
    submitted: null,
    error: null,
    checkFailed: null,
    comesBack: false,
    leaving: false,
  };
}

/** The second go of this word is taken back (a right retry, or said right), if still ahead. */
function withoutSecondGo(s: SessionState, word: Exercise): Exercise[] {
  return s.exercises.filter((x, i) => i <= s.index || !(x.key === word.key && isAgain(x)));
}

/** Fewer pairs than this are no warm-up. */
const MIN_PAIRS = 3;

/** A warm-up as planned, without the pairs of the known words. Null when too few are left. */
function warmUp(s: SessionState, card: Exercise): Exercise | null {
  const known = new Set(s.known.map((m) => m.prompt.text));
  const whole = s.planned.find((x) => x.id === card.id) ?? card;
  const pairs = whole.pairs?.filter((p) => !known.has(p.nl)) ?? [];
  if (pairs.length === (whole.pairs?.length ?? 0)) return whole;
  return pairs.length < MIN_PAIRS ? null : { ...whole, pairs };
}

/** An exercise's place in the lesson as planned; -1 for one that was added later. */
const placeOf = (s: SessionState, x: Exercise) => s.planned.findIndex((p) => p.id === x.id);

/** The exercises of a word marked "I know it" go out from `at` on, and its pair of a warm-up. */
function takeOut(s: SessionState, key: string, at: number): SessionState {
  const card = s.exercises.find((x) => x.kind === "meet" && x.key === key);
  if (!card) return s;
  const marked = { ...s, known: [...s.known, card] };
  const out: Exercise[] = [];
  const ahead = s.exercises.slice(at).flatMap((x) => {
    if (x.id === card.id) return [];
    const kept = x.kind === "pairs" ? warmUp(marked, x) : x.key === key ? null : x;
    if (!kept) out.push(x);
    return kept ?? [];
  });
  return {
    ...marked,
    exercises: [...s.exercises.slice(0, at), ...ahead],
    out: [...s.out, ...out],
  };
}

/** Undo of "I know it": the word's card stands at `at`, its exercises after it in their old order. */
function putBack(s: SessionState, card: Exercise, at: number): SessionState {
  const back = { ...s, known: s.known.filter((m) => m.id !== card.id) };
  const before = s.exercises.slice(0, at);
  const reached = Math.max(-1, ...before.map((x) => placeOf(s, x)));
  const ahead = s.exercises.slice(at).map((x) => (x.kind === "pairs" ? (warmUp(back, x) ?? x) : x));
  const out: Exercise[] = [];
  for (const x of s.out) {
    const place = placeOf(s, x);
    // A warm-up whose place has passed stays out.
    const again =
      x.kind === "pairs"
        ? place > reached
          ? warmUp(back, x)
          : null
        : x.key === card.key
          ? x
          : null;
    if (!again) {
      out.push(x);
      continue;
    }
    const after = ahead.findLastIndex((y) => place < 0 || placeOf(s, y) < place);
    ahead.splice(after + 1, 0, again);
  }
  return { ...back, out, exercises: [...before, card, ...ahead] };
}

/** Its answers settled: end now if Esc asked for it while saving. */
function settled(s: SessionState): SessionState {
  return s.endWhenSaved ? finish(s, true) : s;
}

export function practiceSession(s: SessionState, e: SessionEvent): SessionState {
  if (s.ended) return s;
  const current = s.exercises[s.index];
  switch (e.type) {
    case "answer-sent": {
      if (!current || s.busy || s.leaving) return s;
      if (e.saidRight) return { ...s, busy: true, saidRight: new Set(s.saidRight).add(current.id) };
      if (s.feedback) return s;
      return { ...s, busy: true, error: null, checkFailed: null };
    }

    case "answered": {
      // A retry replaces the earlier miss in the summary.
      const retried = s.retried.has(e.exercise.id);
      const answered = [
        ...s.answered.filter((a) => !(retried && a.exercise.id === e.exercise.id)),
        { exercise: e.exercise, result: e.result },
      ];
      // Moved on meanwhile: saved, so it counts in the lesson, but nothing shows on the next
      // exercise and a second go is not added. A right retry still takes its second go back.
      if (e.step !== s.step || !current) {
        const exercises =
          e.result.correct && retried ? withoutSecondGo(s, e.exercise) : s.exercises;
        return settled({ ...s, busy: false, answered, exercises });
      }
      // Ended while saving: as before, the second go it brings is not counted as left.
      if (s.endWhenSaved) return finish({ ...s, answered }, true);
      let exercises = s.exercises;
      // Right now means no second go.
      if (e.result.correct && retried) exercises = withoutSecondGo(s, current);
      // One second go per word: not again after a retry, and not for a second go itself.
      let comesBack = false;
      const again = e.again;
      if (
        !e.result.correct &&
        !isAgain(current) &&
        !retried &&
        again &&
        !s.saidRight.has(current.id)
      ) {
        comesBack = true;
        if (!exercises.some((x) => x.id === again.id)) exercises = [...exercises, again];
      }
      return {
        ...s,
        exercises,
        answered,
        comesBack,
        streak: e.result.correct ? s.streak + 1 : 0,
        submitted: e.answer,
        feedback: {
          correct: e.result.correct,
          ...(e.result.note ? { note: e.result.note } : {}),
          ...(e.result.better ? { better: e.result.better } : {}),
        },
        busy: false,
      };
    }

    case "answer-failed": {
      if (e.step !== s.step) return settled({ ...s, busy: false });
      return settled({ ...s, busy: false, error: e.message, checkFailed: e.check ?? null });
    }

    case "known": {
      // Passed meanwhile: only what is still ahead goes.
      if (e.step !== s.step) return settled({ ...takeOut(s, e.key, s.index + 1), busy: false });
      const gone = { ...takeOut(s, e.key, s.index), busy: false };
      if (s.endWhenSaved) return finish(gone, true);
      return s.index < gone.exercises.length ? show(gone) : finish(gone, false);
    }

    case "known-undone": {
      const card = s.known.find((m) => m.key === e.key);
      if (!card || !current) return s;
      // An exercise that is answered, or whose answer is being saved, stays on the screen.
      const stays =
        s.busy ||
        s.leaving ||
        s.feedback !== null ||
        s.answered.some((a) => a.exercise.id === current.id);
      return stays ? putBack(s, card, s.index + 1) : show(putBack(s, card, s.index));
    }

    case "said-right": {
      const answered = [
        ...s.answered.filter((a) => a.exercise.id !== e.exercise.id),
        { exercise: e.exercise, result: e.result },
      ];
      // Moved on meanwhile: it counts as right and takes its second go back, nothing else.
      if (e.step !== s.step || !current)
        return settled({
          ...s,
          busy: false,
          answered,
          exercises: withoutSecondGo(s, e.exercise),
        });
      return settled({
        ...s,
        answered,
        exercises: withoutSecondGo(s, current),
        feedback: { correct: true },
        busy: false,
      });
    }

    case "continue": {
      // Two Enters in one slide move once.
      if (s.leaving) return s;
      if (!e.moving) return advance(s);
      return { ...s, leaving: true, step: s.step + 1 };
    }

    case "skip-unchecked": {
      // Not graded and not counted: no answer, no second go, and the streak stays. The error
      // goes with the press, so a second press does nothing.
      if (!s.checkFailed || s.leaving) return s;
      const gone = { ...s, error: null, checkFailed: null };
      return e.moving ? { ...gone, leaving: true, step: s.step + 1 } : advance(gone);
    }

    case "left": {
      if (!s.leaving || e.step !== s.step) return s;
      return advance(s);
    }

    case "another-asked": {
      if (!current) return s;
      return {
        ...s,
        askedAnother: new Set(s.askedAnother).add(current.id),
        feedback: s.feedback ? { ...s.feedback, note: "Finding another example…" } : null,
      };
    }

    case "another-found": {
      // Moved on meanwhile: the late result is dropped.
      if (e.step !== s.step) return s;
      if (!e.more)
        // Nothing else fits: stay on the answer and say so.
        return {
          ...s,
          feedback: s.feedback
            ? { ...s.feedback, note: "No other example for this word yet." }
            : null,
        };
      // It comes next, also on the last question.
      const at = s.index + 1;
      return moveTo(s, [...s.exercises.slice(0, at), e.more, ...s.exercises.slice(at)]);
    }

    case "try-again": {
      if (!current) return s;
      return {
        ...s,
        retried: new Set(s.retried).add(current.id),
        feedback: null,
        submitted: null,
      };
    }

    case "skip-speaking": {
      // No more speaking in this lesson; this one goes by unanswered. The shorter lesson
      // decides whether there is a next one.
      const exercises = s.exercises.filter((x, i) => i <= s.index || x.kind !== "say");
      return advance({ ...s, exercises, out: s.out.filter((x) => x.kind !== "say") });
    }

    case "skip-unheard": {
      // A dictation without a Dutch voice is skipped and counted.
      if (current?.kind !== "dictation" && current?.kind !== "listen-build") return s;
      return advance({ ...s, skipped: s.skipped + 1 });
    }

    case "end-asked": {
      // Ask first when something was answered or is being saved, else end straight away.
      if (s.answered.length > 0 || s.busy) return { ...s, confirmEnd: true };
      return finish(s, true);
    }

    case "end-cancelled":
      return { ...s, confirmEnd: false };

    case "end": {
      // The summary waits for the answer being saved, which counts as done. The question stays
      // until then; Enter in it hides it first (end-cancelled).
      if (s.busy) return { ...s, endWhenSaved: true };
      return finish(s, true);
    }
  }
}

interface SessionDeps {
  /** The daily lesson or Practice these words: kept for coming back. Others: not kept. */
  focusKey: string | undefined;
  listening: boolean;
  feel: PracticeFeel;
  onFinish: (answered: Answered[], skipped: number, left?: number) => void;
}

/** What a failed answer says, and whether it was the AI check. */
function failure(e: unknown): { message: string; check?: CheckFailed } {
  if (!(e instanceof AICheckError))
    return { message: errorText(e, "The answer could not be saved.") };
  const { go } = describeError(e);
  return {
    message: `${AI_CHECK_LEAD} ${errorText(e)}`,
    check: go ? { go } : {},
  };
}

/** The latest value, for code that runs later (set before other layout effects read it). */
function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/**
 * The running lesson: its state from `practiceSession`, and the effects around it (saving
 * answers, the slide's timer, stopping speech on a move, sounds, coming back, counting today).
 */
export function usePracticeSession(
  planned: Exercise[],
  resume: Resume | undefined,
  { focusKey, listening, feel, onFinish }: SessionDeps,
) {
  const services = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const [s, dispatch] = useReducer(practiceSession, undefined, () => initSession(planned, resume));
  const current = s.exercises[s.index];
  // The place and the exercise: "I know it" and its Undo change the exercise at the same place.
  const shown = `${s.index} ${current?.id ?? ""}`;
  const latest = useLatest(s);
  const finishRef = useLatest(onFinish);

  // The end shows at once, before the next paint (no frame of the old card).
  const { ended } = s;
  useLayoutEffect(() => {
    if (ended) finishRef.current(ended.answered, ended.skipped, ended.left);
  }, [ended, finishRef]);

  // Every move stops what is still being said: it belongs to the exercise that went. A layout
  // effect, so it runs before the next card says its word. Not at the start of the slide.
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    if (wasShown.current === shown) return;
    wasShown.current = shown;
    stopSaying();
  }, [shown]);

  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [shown]);

  // The slide out, then the next exercise. A newer step or the end drops it.
  useEffect(() => {
    if (!s.leaving) return;
    const step = s.step;
    const t = window.setTimeout(() => dispatch({ type: "left", step }), LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [s.leaving, s.step]);

  // Leaving the lesson stops an AI check still running, so it isn't graded behind the learner's
  // back while the kept lesson offers the same exercise again.
  const left = useRef<AbortController>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  // Leaving the lesson: nothing keeps talking. Leaving by the sidebar (or closing the app)
  // after three answers still counts the lesson for today; ending it normally counts it in
  // `finish`.
  useEffect(
    () => () => {
      stopSaying();
      const last = latest.current;
      if (!last.ended && last.answered.length >= LEAVE_COUNTS) countLessonToday();
    },
    [latest],
  );

  // The lesson as it is, for coming back from a grammar page. An exercise already answered (its
  // feedback showing) counts as done: the lesson resumes at the next one.
  useEffect(() => {
    if (s.ended || s.endWhenSaved || focusKey === undefined) return;
    rememberLesson({
      focusKey,
      exercises: s.exercises,
      index: s.feedback !== null ? Math.min(s.index + 1, s.exercises.length - 1) : s.index,
      answered: s.answered,
      skipped: s.skipped,
      listening,
    });
  });

  // Dictation needs a Dutch voice: without one the exercise is skipped and counted once.
  const skipDictation =
    (current?.kind === "dictation" || current?.kind === "listen-build") && !listening;
  const skippedAt = useRef("");
  useEffect(() => {
    if (!skipDictation || skippedAt.current === shown) return;
    skippedAt.current = shown;
    dispatch({ type: "skip-unheard" });
  }, [skipDictation, shown]);

  const submit = async (sub: ExerciseSubmit) => {
    if (!current || s.busy || s.feedback || s.leaving) return;
    const step = s.step;
    dispatch({ type: "answer-sent" });
    try {
      // Try again is a second go: it moves no date.
      const sent = s.retried.has(current.id) ? { ...current, repeat: true as const } : current;
      const result = await services.answerExercise(
        sent,
        {
          exerciseId: current.id,
          answer: sub.answer,
          hintsUsed: sub.hintsUsed,
          ms: Date.now() - shownAt.current,
        },
        left.current?.signal,
      );
      // One second go per word: not again after a retry, and not for a second go itself.
      const again =
        !result.correct && !current.id.endsWith("-again") && !s.retried.has(current.id)
          ? ((await services.comeBack?.(current).catch(() => null)) ?? null)
          : null;
      dispatch({ type: "answered", step, exercise: current, answer: sub.answer, result, again });
      playSound(result.correct ? "right" : "wrong", feel);
      if (!result.correct) buzz(feel);
    } catch (e) {
      dispatch({ type: "answer-failed", step, ...failure(e) });
    }
  };

  /**
   * The recogniser misheard "Say this sentence": save it again as right, show it as right, and
   * take back the second go that the miss added.
   */
  const saidRight = async () => {
    if (!current || s.busy) return;
    const step = s.step;
    dispatch({ type: "answer-sent", saidRight: true });
    try {
      const result = await services.answerExercise(current, {
        exerciseId: current.id,
        answer: current.answer,
        hintsUsed: 0,
        ms: Date.now() - shownAt.current,
      });
      dispatch({ type: "said-right", step, exercise: current, result });
    } catch (e) {
      dispatch({
        type: "answer-failed",
        step,
        message: errorText(e, "The answer could not be saved."),
      });
    }
  };

  // Two presses before the screen updates move once.
  const movedAt = useRef(-1);
  const once = () => {
    if (movedAt.current === s.step) return false;
    movedAt.current = s.step;
    return true;
  };

  /** Continue: the old exercise slides out, then the next slides in. */
  const goNext = () => {
    if (s.leaving || !once()) return;
    dispatch({ type: "continue", moving: moving(feel) });
  };

  const wordChanged = () => {
    for (const k of ["inspect", "inspect-word", ...WORD_VIEWS])
      void client.invalidateQueries({ queryKey: [k] });
  };

  /** Undo of one mark, from its toast. The lesson may be over or left by then. */
  const undoKnown = async (key: string, undo: KnownUndo) => {
    try {
      await services.undoKnown!(undo);
      dispatch({ type: "known-undone", key });
      toast("Not marked as known anymore");
      wordChanged();
    } catch (e) {
      toast("Could not undo", errorText(e));
    }
  };

  /** "I know it" on a new word: marked as its word card does, and out of the lesson. */
  const markKnown = async () => {
    if (!current || s.busy || s.leaving || !once()) return;
    const { step } = s;
    const { key } = current;
    dispatch({ type: "answer-sent" });
    try {
      const { undo } = await services.markKnown(await services.inspectWord(key));
      dispatch({ type: "known", step, key });
      toast(
        "Marked as known",
        undefined,
        undo ? { label: "Undo", onAct: () => void undoKnown(key, undo) } : undefined,
      );
      wordChanged();
    } catch (e) {
      // The card stays, and both buttons work again.
      movedAt.current = -1;
      dispatch({ type: "answer-failed", step, message: null });
      toast("Could not mark the word as known", errorText(e));
    }
  };

  /** Continue after a failed check: the sentence stays ungraded. */
  const goOnUnchecked = () => {
    if (!s.leaving && once()) dispatch({ type: "skip-unchecked", moving: moving(feel) });
  };

  /**
   * "Another example" (VAR): after answering a sentence exercise, one more with the same word
   * comes next, in another sentence. Moved on or ended meanwhile: the late one is dropped.
   */
  const another = async () => {
    if (!current || !services.anotherExample) return;
    const step = s.step;
    dispatch({ type: "another-asked" });
    const more = await services.anotherExample(current).catch(() => null);
    dispatch({ type: "another-found", step, more });
  };

  /** "Try again" after a miss on "Say this sentence": the same sentence, the mic again. */
  const tryAgain = () => {
    if (!current) return;
    dispatch({ type: "try-again" });
    shownAt.current = Date.now();
  };

  /** "I can't talk now": no more speaking in this lesson; this one goes by unanswered. */
  const skipSpeaking = () => {
    if (once()) dispatch({ type: "skip-speaking" });
  };

  /** Esc / End button: ask first when something was answered or is saving, else end now. */
  const requestEnd = useCallback(() => dispatch({ type: "end-asked" }), []);
  /** End now; an answer being saved is waited for, so it is part of the summary. */
  const endSession = useCallback(() => dispatch({ type: "end" }), []);
  const cancelEnd = useCallback(() => dispatch({ type: "end-cancelled" }), []);

  return {
    state: s,
    current,
    skipDictation,
    submit,
    saidRight,
    goNext,
    goOnUnchecked,
    markKnown,
    another,
    tryAgain,
    skipSpeaking,
    requestEnd,
    endSession,
    cancelEnd,
  };
}
