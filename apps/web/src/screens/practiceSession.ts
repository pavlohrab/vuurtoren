/**
 * A practice lesson's steps as one pure function. The screen sends what happened (an answer saved,
 * Continue, the slide done) and shows the state that comes back; the
 * service calls, the timer and the sounds live in `usePracticeSession`.
 */
import { useEffect, useLayoutEffect, useReducer, useRef, type MutableRefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Exercise, correctionLine } from "@app/core";
import type { Before } from "../services/todayTypes.js";
import { type ExerciseFeedback, type ExerciseSubmit, useToast } from "@app/ui";
import { stopSaying } from "../audio/play.js";
import { buzz, moving, play as playSound, type PracticeFeel } from "../practice/feel.js";
import { useServices } from "../services/context.js";
import { refreshAfterAnswer } from "../shell/todayBadge.js";
import {
  AI_CHECK_LEAD,
  AICheckError,
  describeError,
  errorText,
  type SettingsPlace,
} from "../services/errors.js";
import type { AnswerResult, KnownUndo } from "../services/types.js";
import { answersSaved, saving } from "./answerSaves.js";
import { isListening } from "./lesson/prepare.js";
import { clearLesson, isKept, type LiveLesson, rememberLesson } from "./practiceReturn.js";
import { WORD_VIEWS } from "./useWordActions.js";

/** How long the old exercise takes to leave; the card's CSS reads it too. */
export const LEAVE_MS = 120;
/** Continue ignores presses this long after "I know it": it comes where the finger still is. */
const MARK_REST_MS = 300;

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
  unchecked?: number | undefined;
  missed?: ReadonlySet<string> | undefined;
  before?: Before | undefined;
  retried?: ReadonlySet<string> | undefined;
  secondGoes?: ReadonlyMap<string, string> | undefined;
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
  /** After a miss, its second go is still ahead (comeBack). */
  comesBack: boolean;
  /** The second go that each missed exercise brought, by id. */
  secondGoes: ReadonlyMap<string, string>;
  /** Right answers in a row, for "5 right in a row". */
  streak: number;
  answered: Answered[];
  skipped: number;
  /** Sentences that went on ungraded after a failed AI check. */
  unchecked: number;
  /** What of the lesson was answered before this Start. */
  before: Before;
  /** Exercises of the lesson whose first answer was wrong. */
  missed: ReadonlySet<string>;
  /** Exercises tried again after a miss (Say this sentence). */
  retried: ReadonlySet<string>;
  /** Exercises the learner said were heard wrong: their second go is not added. */
  saidRight: ReadonlySet<string>;
  askedAnother: ReadonlySet<string>;
  busy: boolean;
  /** The exercise slides out before the next one comes in (Movement on). */
  leaving: boolean;
  error: string | null;
  /** The error is a failed AI check: nothing was written, so the lesson may go on. `go` is where
   * the cause is fixed. */
  checkFailed: CheckFailed | null;
  ended: null | { answered: Answered[]; skipped: number };
  /** The new word on the screen is marked "I know it": Continue takes it out of the lesson. */
  marked: Mark | null;
}

/** A saved "I know it", with what takes it back. */
interface Mark {
  undo: KnownUndo | null;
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
  /** "I know it" on a new word is saved. The card stays until Continue. */
  | { type: "known"; step: number; key: string; undo: KnownUndo | null }
  /** Its Undo is saved: the card is as before. */
  | { type: "known-undone" }
  /** Continue after a failed check: on without grading the sentence. */
  | { type: "skip-unchecked"; moving: boolean }
  | { type: "said-right"; step: number; exercise: Exercise; result: AnswerResult }
  /** Continue; `moving: false` (Movement off) moves at once, else after the slide. */
  | { type: "continue"; moving: boolean }
  /** The slide is done (LEAVE_MS). */
  | { type: "left"; step: number }
  | { type: "another-asked" }
  | { type: "another-found"; step: number; more: Exercise | null }
  | { type: "try-again" | "skip-speaking" | "skip-one" | "skip-unheard" }
  /** The answer that could not be saved was changed: Check takes the panel's place again. */
  | { type: "edited" }
  /** This device has no Dutch voice, which can be known only after the lesson began. */
  | { type: "no-voice" };

export function initSession(planned: Exercise[], resume?: Resume, before?: Before): SessionState {
  return {
    exercises: planned,
    index: resume?.index ?? 0,
    step: 0,
    feedback: null,
    submitted: null,
    comesBack: false,
    secondGoes: resume?.secondGoes ?? new Map(),
    streak: 0,
    answered: resume?.answered ?? [],
    skipped: resume?.skipped ?? 0,
    unchecked: resume?.unchecked ?? 0,
    before: before ?? resume?.before ?? { done: 0, right: 0 },
    missed: resume?.missed ?? new Set(),
    retried: resume?.retried ?? new Set(),
    saidRight: new Set(),
    askedAnother: new Set(),
    busy: false,
    leaving: false,
    error: null,
    checkFailed: null,
    ended: null,
    marked: null,
  };
}

export const isAgain = (x: Exercise) => x.id.endsWith("-again");

/** The lesson ends. */
function finish(s: SessionState): SessionState {
  return {
    ...s,
    step: s.step + 1,
    busy: false,
    leaving: false,
    ended: { answered: s.answered, skipped: s.skipped },
  };
}

/** The next exercise, or the end after the last. A marked word's card goes with its word. */
function advance(s: SessionState): SessionState {
  if (s.marked) {
    const gone = withoutMarked(s);
    return gone.index < gone.exercises.length ? show(gone) : finish(gone);
  }
  if (s.index + 1 >= s.exercises.length) return finish(s);
  return moveTo(s, s.exercises);
}

function moveTo(s: SessionState, exercises: Exercise[]): SessionState {
  return show({ ...s, exercises, index: s.index + 1 });
}

/** The exercise at the index comes on the screen, not answered yet. */
function show(s: SessionState): SessionState {
  return {
    ...s,
    marked: null,
    step: s.step + 1,
    feedback: null,
    submitted: null,
    error: null,
    checkFailed: null,
    comesBack: false,
    leaving: false,
  };
}

/**
 * The second go of this exercise is taken back (a right retry, or said right), if still ahead. The
 * same word missed in another exercise keeps its own.
 */
function withoutSecondGo(s: SessionState, missed: Exercise): Exercise[] {
  const again = s.secondGoes.get(missed.id);
  return s.exercises.filter((x, i) => i <= s.index || x.id !== again);
}

/** Fewer pairs than this are no warm-up. */
const MIN_PAIRS = 3;

/** A warm-up without the pair of a known word. Null when too few are left. */
function warmUp(card: Exercise, word: string): Exercise | null {
  const pairs = card.pairs?.filter((p) => p.nl !== word) ?? [];
  if (pairs.length === (card.pairs?.length ?? 0)) return card;
  return pairs.length < MIN_PAIRS ? null : { ...card, pairs };
}

/** The exercises of a word marked "I know it" go out from `at` on, and its pair of a warm-up. */
function takeOut(s: SessionState, key: string, at: number): SessionState {
  const card = s.exercises.find((x) => x.kind === "meet" && x.key === key);
  if (!card) return s;
  const ahead = s.exercises.slice(at).flatMap((x) => {
    if (x.id === card.id) return [];
    if (x.kind === "pairs") return warmUp(x, card.prompt.text) ?? [];
    return x.key === key ? [] : x;
  });
  return { ...s, exercises: [...s.exercises.slice(0, at), ...ahead] };
}

/** The lesson without the marked word on the screen, as Continue leaves it. */
export function withoutMarked(s: SessionState): SessionState {
  const card = s.exercises[s.index];
  return s.marked && card ? { ...takeOut(s, card.key, s.index), marked: null } : s;
}

export function practiceSession(s: SessionState, e: SessionEvent): SessionState {
  if (s.ended) return s;
  const current = s.exercises[s.index];
  switch (e.type) {
    case "answer-sent": {
      if (!current || s.busy || s.leaving) return s;
      if (e.saidRight)
        return { ...s, busy: true, error: null, saidRight: new Set(s.saidRight).add(current.id) };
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
      // A right second try does not mend the first answer.
      const missed = e.result.correct || retried ? s.missed : new Set(s.missed).add(e.exercise.id);
      // Moved on meanwhile: saved, so it counts in the lesson, but nothing shows on the next
      // exercise and a second go is not added. A right retry still takes its second go back.
      if (e.step !== s.step || !current) {
        const exercises =
          e.result.correct && retried ? withoutSecondGo(s, e.exercise) : s.exercises;
        return { ...s, busy: false, answered, missed, exercises };
      }
      let exercises = s.exercises;
      // Right now means no second go.
      if (e.result.correct && retried) exercises = withoutSecondGo(s, current);
      let secondGoes = s.secondGoes;
      // One second go for each miss: not again after a retry, and not for a second go itself.
      const again = e.again;
      if (
        !e.result.correct &&
        !isAgain(current) &&
        !retried &&
        again &&
        !s.saidRight.has(current.id)
      ) {
        secondGoes = new Map(secondGoes).set(current.id, again.id);
        if (!exercises.some((x) => x.id === again.id)) exercises = [...exercises, again];
      }
      const own = secondGoes.get(current.id);
      const comesBack = !e.result.correct && exercises.some((x, i) => i > s.index && x.id === own);
      const line = e.result.correct ? null : correctionLine(current, e.answer);
      return {
        ...s,
        exercises,
        answered,
        missed,
        comesBack,
        secondGoes,
        streak: e.result.correct ? s.streak + 1 : 0,
        submitted: e.answer,
        feedback: {
          correct: e.result.correct,
          ...(e.result.note ? { note: e.result.note } : {}),
          ...(e.result.better ? { better: e.result.better } : {}),
          ...(line ? { line } : {}),
          ...(e.result.movedUp ? { movedUp: e.result.movedUp } : {}),
        },
        busy: false,
      };
    }

    case "answer-failed": {
      if (e.step !== s.step) return { ...s, busy: false };
      return { ...s, busy: false, error: e.message, checkFailed: e.check ?? null };
    }

    case "known": {
      // Passed meanwhile: only what is still ahead goes.
      if (e.step !== s.step) return { ...takeOut(s, e.key, s.index + 1), busy: false };
      return { ...s, busy: false, marked: { undo: e.undo } };
    }

    case "known-undone":
      return { ...s, busy: false, marked: null };

    case "said-right": {
      const answered = [
        ...s.answered.filter((a) => a.exercise.id !== e.exercise.id),
        { exercise: e.exercise, result: e.result },
      ];
      const missed = new Set(s.missed);
      missed.delete(e.exercise.id);
      // Moved on meanwhile: it counts as right and takes its second go back, nothing else.
      if (e.step !== s.step || !current)
        return {
          ...s,
          busy: false,
          answered,
          missed,
          exercises: withoutSecondGo(s, e.exercise),
        };
      return {
        ...s,
        answered,
        missed,
        exercises: withoutSecondGo(s, current),
        comesBack: false,
        feedback: { correct: true },
        busy: false,
      };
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
      const gone = { ...s, error: null, checkFailed: null, unchecked: s.unchecked + 1 };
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
        comesBack: false,
        error: null,
      };
    }

    case "skip-speaking": {
      // No more speaking in this lesson; this one goes by unanswered. The shorter lesson
      // decides whether there is a next one.
      const exercises = s.exercises.filter((x, i) => i <= s.index || x.kind !== "say");
      return advance({ ...s, exercises });
    }

    // Skip: this one goes by unanswered, and later speaking stays.
    case "skip-one":
      return advance(s);

    case "skip-unheard": {
      // A dictation without a Dutch voice is skipped and counted.
      if (!current || !isListening(current) || s.feedback) return s;
      return advance({ ...s, skipped: s.skipped + 1 });
    }

    case "edited":
      return s.error && !s.checkFailed && !s.feedback ? { ...s, error: null } : s;

    case "no-voice": {
      // The later ones go now, so that they do not stand under "to go".
      const isAhead = (x: Exercise, i: number) => i > s.index && isListening(x);
      const gone = s.exercises.filter(isAhead);
      if (!gone.length) return s;
      return {
        ...s,
        exercises: s.exercises.filter((x, i) => !isAhead(x, i)),
        comesBack: s.comesBack && !gone.some((x) => x.id === s.secondGoes.get(current?.id ?? "")),
        skipped: s.skipped + gone.filter((x) => !isAgain(x)).length,
      };
    }
  }
}

interface SessionDeps {
  /** What of the lesson was answered before this Start. */
  before?: Before | undefined;
  /** The daily lesson or Practice these words: kept for coming back. Others: not kept. */
  focusKey: string | undefined;
  listening: boolean;
  feel: PracticeFeel;
  onFinish: (answered: Answered[], skipped: number) => void;
  /** Left before its end, with the answers so far; again when a late answer was saved. */
  onLeft?: ((answered: Answered[]) => void) | undefined;
}

export const UNSAVED = "The answer could not be saved.";

/** What a failed answer says, and whether it was the AI check. */
function failure(e: unknown): { message: string; check?: CheckFailed } {
  if (!(e instanceof AICheckError)) return { message: errorText(e, UNSAVED) };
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
  { before, focusKey, listening, feel, onFinish, onLeft }: SessionDeps,
) {
  const services = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const [s, dispatch] = useReducer(practiceSession, undefined, () =>
    initSession(planned, resume, before),
  );
  const current = s.exercises[s.index];
  // The place and the exercise: Continue after "I know it" changes the exercise at the same place.
  const shown = `${s.index} ${current?.id ?? ""}`;
  const latestRef = useLatest(s);
  const finishRef = useLatest(onFinish);
  const leftRef = useLatest(onLeft);

  // The end shows at once, before the next paint (no frame of the old card).
  const { ended } = s;
  useLayoutEffect(() => {
    if (!ended) return;
    finishRef.current(ended.answered, ended.skipped);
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

  // The lesson as it is, for coming back from a grammar page. An exercise already answered (its
  // feedback showing) counts as done: the lesson resumes at the next one.
  /** The lesson as it was kept last, to tell it from a newer one. */
  const kept = useRef<LiveLesson<Exercise, Answered> | null>(null);
  /** Keeps the lesson for coming back: a marked word is out, as after Continue. */
  const keep = (state: SessionState) => {
    if (focusKey === undefined) return;
    const now = withoutMarked(state);
    const { exercises, index, feedback, answered, skipped, missed, before } = now;
    const at = feedback !== null ? index + 1 : index;
    // Nothing left: coming back starts from the day as it is now.
    if (at >= exercises.length) {
      kept.current = null;
      return clearLesson();
    }
    kept.current = {
      focusKey,
      exercises,
      index: at,
      answered,
      skipped,
      unchecked: now.unchecked,
      missed,
      before,
      retried: now.retried,
      secondGoes: now.secondGoes,
      listening,
    };
    rememberLesson(kept.current);
  };
  useEffect(() => {
    if (!s.ended) keep(s);
  });

  /** An answer on its way to be saved, which leaving does not stop. */
  const sending = useRef(false);
  const keepRef = useLatest(keep);
  // Leaving the lesson: nothing keeps talking, and three answers still count the lesson for today
  // (ending it normally counts it in `finish`). The exercise whose answer is still being saved
  // counts as done, so coming back does not ask it a second time.
  useEffect(
    () => () => {
      stopSaying();
      const last = latestRef.current;
      if (last.ended) return;
      if (sending.current && last.feedback === null)
        keepRef.current({ ...last, feedback: { correct: true } });
    },
    [latestRef, keepRef],
  );

  /**
   * What a save brought. When the lesson was left meanwhile, the kept one is put right here, and
   * the page that it was on hears of a late answer.
   */
  const settle = (event: SessionEvent) => {
    dispatch(event);
    if (!left.current?.signal.aborted || latestRef.current.ended) return;
    const was = latestRef.current;
    const now = practiceSession({ ...was, busy: true }, event);
    latestRef.current = now;
    // Coming back, or another lesson, has replaced it by now.
    if (isKept(kept.current)) keep(now);
    if (now.answered.length === was.answered.length) return;
    leftRef.current?.(now.answered);
  };

  // Dictation needs a Dutch voice: without one the exercise is skipped and counted once.
  // One that was answered before the voice was looked for stays.
  const skipDictation = !!current && isListening(current) && !listening && !s.feedback && !s.busy;
  // The later ones go at once, before the next paint.
  useLayoutEffect(() => {
    if (!listening) dispatch({ type: "no-voice" });
  }, [listening]);
  const skippedAt = useRef("");
  useEffect(() => {
    if (!skipDictation || skippedAt.current === shown) return;
    skippedAt.current = shown;
    dispatch({ type: "skip-unheard" });
  }, [skipDictation, shown]);

  /** The answer sent last, for sending it again. */
  const unsent = useRef<{ step: number; sub: ExerciseSubmit; ms: number } | null>(null);

  const submit = async (sub: ExerciseSubmit) => {
    if (!current || s.busy || s.feedback || s.leaving) return;
    const step = s.step;
    // The same answer once more after a failed save took as long as it did the first time.
    const before = unsent.current;
    const ms =
      before?.step === step && before.sub.answer === sub.answer
        ? before.ms
        : Date.now() - shownAt.current;
    unsent.current = { step, sub, ms };
    dispatch({ type: "answer-sent" });
    // Leaving stops an AI check, and that sentence stays unanswered.
    sending.current = current.kind !== "use";
    try {
      // Try again is a second go: it moves no date.
      const sent = s.retried.has(current.id) ? { ...current, repeat: true as const } : current;
      const result = await saving(
        services.answerExercise(
          sent,
          {
            exerciseId: current.id,
            answer: sub.answer,
            hintsUsed: sub.hintsUsed,
            ms,
          },
          left.current?.signal,
        ),
      );
      refreshAfterAnswer(client);
      // One second go per word: not again after a retry, and not for a second go itself.
      const again =
        !result.correct && !current.id.endsWith("-again") && !s.retried.has(current.id)
          ? ((await services.comeBack?.(current).catch(() => null)) ?? null)
          : null;
      sending.current = false;
      settle({ type: "answered", step, exercise: current, answer: sub.answer, result, again });
      if (left.current?.signal.aborted) return;
      playSound(result.correct ? "right" : "wrong", feel);
      if (!result.correct) buzz(feel);
    } catch (e) {
      const unsaved = sending.current && left.current?.signal.aborted;
      sending.current = false;
      const failed = failure(e);
      settle({ type: "answer-failed", step, ...failed });
      if (unsaved) toast(UNSAVED, errorText(e));
    }
  };

  /** After a failed save: the same answer again. */
  const sendAgain = () => {
    if (unsent.current?.step === s.step) void submit(unsent.current.sub);
  };

  /** "I said it right" on its way to be saved; true once it is. */
  const overriding = useRef<Promise<boolean> | null>(null);
  /**
   * The recogniser misheard "Say this sentence": save a right answer in the place of the miss, show
   * it as right, and take back the second go that the miss added.
   */
  const saidRight = async () => {
    if (!current || s.busy) return;
    const step = s.step;
    dispatch({ type: "answer-sent", saidRight: true });
    let done!: (saved: boolean) => void;
    overriding.current = new Promise<boolean>((r) => (done = r));
    try {
      const result = await saving(
        services.answerExercise(current, {
          exerciseId: current.id,
          answer: current.answer,
          hintsUsed: 0,
          ms: Date.now() - shownAt.current,
          saidRight: true,
        }),
      );
      refreshAfterAnswer(client);
      settle({ type: "said-right", step, exercise: current, result });
      done(true);
    } catch (e) {
      const why = errorText(e, UNSAVED);
      // The page or the exercise is gone, and with it the panel that would say it.
      if (left.current?.signal.aborted || latestRef.current.step !== step) toast(UNSAVED, why);
      dispatch({
        type: "answer-failed",
        step,
        message: why === UNSAVED ? UNSAVED : `${UNSAVED} ${why}`,
      });
      done(false);
    }
  };

  // Two presses before the screen updates move once.
  const movedAt = useRef(-1);
  const once = () => {
    if (movedAt.current === s.step) return false;
    movedAt.current = s.step;
    return true;
  };

  /**
   * Moves on. From the last exercise the lesson ends, and takes no answer after that: an "I said it
   * right" that is still out is waited for. One that fails keeps the lesson where it says so.
   */
  const move = (event: SessionEvent) => {
    const out = overriding.current;
    if (!out || s.index < s.exercises.length - 1) return dispatch(event);
    void Promise.race([out, answersSaved().then(() => true)]).then((saved) => {
      if (saved) dispatch(event);
      else movedAt.current = -1;
    });
  };

  // "I know it" or its Undo being saved: a second press does nothing.
  const marking = useRef(false);
  /** When the word on the screen was marked. */
  const markedAt = useRef(0);

  /** Continue: the old exercise slides out, then the next slides in. */
  const goNext = () => {
    if (marking.current || s.leaving) return;
    if (s.marked && Date.now() - markedAt.current < MARK_REST_MS) return;
    if (!once()) return;
    move({ type: "continue", moving: moving(feel) });
  };

  const wordChanged = () => {
    for (const k of ["inspect", "inspect-word", ...WORD_VIEWS])
      void client.invalidateQueries({ queryKey: [k] });
  };

  /** The mark or its Undo is saved. */
  const saved = (event: SessionEvent) => {
    marking.current = false;
    settle(event);
  };

  /** "I know it" on a new word: marked as its word card does. The card stays. */
  const markKnown = async () => {
    if (!current || marking.current || s.busy || s.leaving || s.marked) return;
    marking.current = true;
    const { step } = s;
    const { key } = current;
    dispatch({ type: "answer-sent" });
    try {
      const mark =
        services.keepKnown?.(key) ??
        (() => services.inspectWord(key).then((word) => services.markKnown(word)));
      const { undo } = await saving(mark());
      markedAt.current = Date.now();
      saved({ type: "known", step, key, undo: undo ?? null });
      wordChanged();
    } catch (e) {
      // The card stays, and both buttons work again.
      marking.current = false;
      dispatch({ type: "answer-failed", step, message: null });
      toast("Could not mark the word as known", errorText(e));
    }
  };

  const undoKnown = async () => {
    const undo = s.marked?.undo;
    if (!undo || marking.current || s.busy || s.leaving) return;
    marking.current = true;
    const { step } = s;
    dispatch({ type: "answer-sent" });
    try {
      await saving(services.undoKnown!(undo));
      saved({ type: "known-undone" });
      wordChanged();
    } catch (e) {
      marking.current = false;
      dispatch({ type: "answer-failed", step, message: null });
      toast("Could not undo", errorText(e));
    }
  };

  /** Continue after a failed check: the sentence stays ungraded. */
  const goOnUnchecked = () => {
    if (!s.leaving && once()) move({ type: "skip-unchecked", moving: moving(feel) });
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
    if (once()) move({ type: "skip-speaking" });
  };

  /** Skip: this one only. */
  const skipOne = () => {
    if (once()) move({ type: "skip-one" });
  };

  return {
    state: s,
    current,
    skipDictation,
    submit,
    sendAgain,
    edited: () => dispatch({ type: "edited" }),
    saidRight,
    goNext,
    goOnUnchecked,
    markKnown,
    undoKnown,
    another,
    tryAgain,
    skipSpeaking,
    skipOne,
  };
}
