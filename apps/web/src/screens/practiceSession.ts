/**
 * ARCH8 · A practice lesson's steps as one pure function. The screen sends what happened
 * (an answer saved, Continue, the slide done, Esc) and shows the state that comes back; the
 * service calls, the timer and the sounds stay outside.
 */
import type { Exercise } from "@app/core";
import type { ExerciseFeedback } from "@app/ui";
import type { AnswerResult } from "../services/types.js";

/** One answered exercise of the running session. */
export interface Answered {
  exercise: Exercise;
  result: AnswerResult;
}

/** A lesson coming back from a grammar page (P4). */
export interface Resume {
  index: number;
  answered: Answered[];
  skipped: number;
}

export interface SessionState {
  /** The lesson grows by a missed word's second go at the end (algorithms.md 4.7.6). */
  exercises: Exercise[];
  index: number;
  /** Bumped on every move or end; async results carry the step they started on. */
  step: number;
  feedback: ExerciseFeedback | null;
  submitted: string | null;
  /** After a miss, the word comes back at the end of the lesson (comeBack). */
  comesBack: boolean;
  /** Right answers in a row, for "On a roll". */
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
  ended: null | { answered: Answered[]; skipped: number; left: number };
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
  | { type: "answer-failed"; step: number; message: string }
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
    ended: null,
  };
}

const isAgain = (x: Exercise) => x.id.endsWith("-again");

/** The lesson ends. Ended early, `left` counts what was still open (JR6). */
function finish(s: SessionState, early: boolean): SessionState {
  // The exercises after this one, and this one unless it was answered (RC4).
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
  return {
    ...s,
    exercises,
    index: s.index + 1,
    step: s.step + 1,
    feedback: null,
    submitted: null,
    error: null,
    comesBack: false,
    leaving: false,
  };
}

/** The second go of this word is taken back (a right retry, or said right). */
function withoutSecondGo(s: SessionState, current: Exercise): Exercise[] {
  return s.exercises.filter((x, i) => i <= s.index || !(x.key === current.key && isAgain(x)));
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
      if (!current || s.busy) return s;
      if (e.saidRight) return { ...s, busy: true, saidRight: new Set(s.saidRight).add(current.id) };
      if (s.feedback) return s;
      return { ...s, busy: true, error: null };
    }

    case "answered": {
      // A retry replaces the earlier miss in the summary.
      const retried = s.retried.has(e.exercise.id);
      const answered = [
        ...s.answered.filter((a) => !(retried && a.exercise.id === e.exercise.id)),
        { exercise: e.exercise, result: e.result },
      ];
      // Moved on meanwhile: saved, so it counts in the lesson, but nothing shows on the next
      // exercise and a second go is not added.
      if (e.step !== s.step || !current) return settled({ ...s, busy: false, answered });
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
      return settled({ ...s, busy: false, error: e.message });
    }

    case "said-right": {
      const answered = [
        ...s.answered.filter((a) => a.exercise.id !== e.exercise.id),
        { exercise: e.exercise, result: e.result },
      ];
      // Moved on meanwhile: it counts as right, and nothing else changes.
      if (e.step !== s.step || !current) return settled({ ...s, busy: false, answered });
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
      // Moved on meanwhile: the late result is dropped (RC4).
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
      return advance({ ...s, exercises });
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
      // The summary waits for the answer being saved, which counts as done (RC4).
      if (s.busy) return { ...s, confirmEnd: false, endWhenSaved: true };
      return finish(s, true);
    }
  }
}
