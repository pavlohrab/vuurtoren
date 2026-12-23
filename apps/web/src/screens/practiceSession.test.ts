import { describe, expect, it } from "vitest";
import type { Exercise, ExerciseKind, ItemState } from "@app/core";
import type { AnswerResult } from "../services/types.js";
import {
  type Answered,
  type SessionEvent,
  type SessionState,
  initSession,
  practiceSession,
} from "./practiceSession.js";

function ex(id: string, kind: ExerciseKind = "cloze-typed", key = id): Exercise {
  return {
    id,
    kind,
    skill: "recall",
    key,
    instruction: "Fill in the word",
    prompt: { text: "____", sentence: "Ik loop naar huis." },
    answer: id,
  } as Exercise;
}

function result(correct: boolean, note?: string): AnswerResult {
  return {
    grade: correct ? "good" : "again",
    correct,
    ...(note ? { note } : {}),
    next: {} as ItemState,
  };
}

function run(s: SessionState, ...events: SessionEvent[]): SessionState {
  return events.reduce(practiceSession, s);
}

/** Send an answer and let it settle on the current step. */
function answer(
  s: SessionState,
  correct: boolean,
  again: Exercise | null = null,
  text = "x",
): SessionState {
  const sent = practiceSession(s, { type: "answer-sent" });
  return practiceSession(sent, {
    type: "answered",
    step: sent.step,
    exercise: s.exercises[s.index]!,
    answer: text,
    result: result(correct),
    again,
  });
}

const ids = (s: SessionState) => s.exercises.map((x) => x.id);

describe("practiceSession", () => {
  it("starts at the first exercise, or where a resumed lesson was", () => {
    const fresh = initSession([ex("a"), ex("b")]);
    expect(fresh.index).toBe(0);
    expect(fresh.answered).toEqual([]);
    expect(fresh.skipped).toBe(0);
    expect(fresh.ended).toBeNull();

    const answered: Answered[] = [{ exercise: ex("a"), result: result(true) }];
    const resumed = initSession([ex("a"), ex("b"), ex("c")], { index: 1, answered, skipped: 2 });
    expect(resumed.index).toBe(1);
    expect(resumed.answered).toEqual(answered);
    expect(resumed.skipped).toBe(2);
    // The resumed answers count for the end check.
    expect(practiceSession(resumed, { type: "end-asked" }).confirmEnd).toBe(true);
  });

  it("shows the answer, counts the streak, and moves on with Continue", () => {
    let s = initSession([ex("a"), ex("b"), ex("c")]);
    s = answer(s, true, null, "loop");
    expect(s.feedback).toEqual({ correct: true });
    expect(s.submitted).toBe("loop");
    expect(s.streak).toBe(1);
    expect(s.busy).toBe(false);
    s = run(s, { type: "continue", moving: false });
    expect(s.index).toBe(1);
    expect(s.feedback).toBeNull();
    expect(s.submitted).toBeNull();
    s = answer(s, true);
    expect(s.streak).toBe(2);
    s = answer(run(s, { type: "continue", moving: false }), false);
    expect(s.streak).toBe(0);
  });

  it("appends a missed word's second go once, and says it comes back", () => {
    const again = ex("a-again", "cloze-typed", "a");
    let s = answer(initSession([ex("a"), ex("b")]), false, again);
    expect(ids(s)).toEqual(["a", "b", "a-again"]);
    expect(s.comesBack).toBe(true);
    // A second go already in the lesson is not added twice.
    const twice = practiceSession(
      { ...s, feedback: null },
      {
        type: "answered",
        step: s.step,
        exercise: ex("a"),
        answer: "x",
        result: result(false),
        again,
      },
    );
    expect(ids(twice)).toEqual(["a", "b", "a-again"]);
    expect(twice.comesBack).toBe(true);
    // No second go for a second go itself.
    s = run(s, { type: "continue", moving: false }, { type: "continue", moving: false });
    expect(s.exercises[s.index]?.id).toBe("a-again");
    s = answer(s, false, ex("a-again-again", "cloze-typed", "a"));
    expect(ids(s)).toEqual(["a", "b", "a-again"]);
    expect(s.comesBack).toBe(false);
  });

  it("removes the second go after a right retry, and the retry replaces the miss", () => {
    const again = ex("a-again", "say", "a");
    let s = answer(initSession([ex("a", "say"), ex("b")]), false, again);
    expect(ids(s)).toEqual(["a", "b", "a-again"]);
    s = run(s, { type: "try-again" });
    expect(s.feedback).toBeNull();
    expect(s.submitted).toBeNull();
    expect(s.retried.has("a")).toBe(true);
    s = answer(s, true);
    expect(ids(s)).toEqual(["a", "b"]);
    expect(s.answered.map((a) => a.result.correct)).toEqual([true]);
  });

  it("adds no second go after a missed retry", () => {
    let s = answer(initSession([ex("a", "say"), ex("b")]), false, null);
    s = run(s, { type: "try-again" });
    s = answer(s, false, ex("a-again", "say", "a"));
    expect(ids(s)).toEqual(["a", "b"]);
    expect(s.answered).toHaveLength(1);
  });

  it("takes the second go back when the learner said it right", () => {
    const again = ex("a-again", "say", "a");
    let s = answer(initSession([ex("a", "say"), ex("b")]), false, again);
    s = practiceSession(s, { type: "answer-sent", saidRight: true });
    expect(s.busy).toBe(true);
    expect(s.saidRight.has("a")).toBe(true);
    s = practiceSession(s, {
      type: "said-right",
      step: s.step,
      exercise: ex("a", "say"),
      result: result(true),
    });
    expect(ids(s)).toEqual(["a", "b"]);
    expect(s.feedback).toEqual({ correct: true });
    expect(s.answered.map((a) => [a.exercise.id, a.result.correct])).toEqual([["a", true]]);
    expect(s.busy).toBe(false);
  });

  it("adds no second go for an exercise said right before its miss settled", () => {
    let s = initSession([ex("a", "say"), ex("b")]);
    s = { ...s, saidRight: new Set(["a"]) };
    s = answer(s, false, ex("a-again", "say", "a"));
    expect(ids(s)).toEqual(["a", "b"]);
    expect(s.comesBack).toBe(false);
  });

  it("puts another example next, also on the last question", () => {
    let s = answer(initSession([ex("a"), ex("b")]), true);
    s = run(s, { type: "continue", moving: false });
    s = answer(s, true);
    s = practiceSession(s, { type: "another-asked" });
    expect(s.askedAnother.has("b")).toBe(true);
    expect(s.feedback?.note).toBe("Finding another example…");
    s = practiceSession(s, { type: "another-found", step: s.step, more: ex("b-more") });
    expect(ids(s)).toEqual(["a", "b", "b-more"]);
    expect(s.index).toBe(2);
    expect(s.feedback).toBeNull();
    expect(s.ended).toBeNull();
  });

  it("stays on the answer when there is no other example", () => {
    let s = answer(initSession([ex("a"), ex("b")]), true);
    s = run(s, { type: "another-asked" });
    s = practiceSession(s, { type: "another-found", step: s.step, more: null });
    expect(s.index).toBe(0);
    expect(s.feedback).toEqual({ correct: true, note: "No other example for this word yet." });
  });

  it("drops a late example on the last question, and ends the lesson once", () => {
    let s = answer(initSession([ex("a"), ex("b")]), true);
    s = run(s, { type: "continue", moving: false });
    s = answer(s, true);
    s = run(s, { type: "another-asked" });
    const asked = s.step;
    s = run(s, { type: "continue", moving: true });
    // The late example in the slide: dropped, so the slide's end is still the lesson's end.
    expect(practiceSession(s, { type: "another-found", step: asked, more: ex("b-more") })).toBe(s);
    s = run(s, { type: "left", step: s.step });
    const ended = s.ended;
    expect(ended).toEqual({ answered: s.answered, skipped: 0, left: 0 });
    expect(ids(s)).toEqual(["a", "b"]);
    // Nothing after it ends it again or moves it.
    const after = run(
      s,
      { type: "another-found", step: asked, more: ex("b-more") },
      { type: "left", step: s.step },
      { type: "continue", moving: false },
      { type: "end" },
    );
    expect(after).toBe(s);
    expect(after.ended).toBe(ended);
  });

  it("drops another example that comes after Continue", () => {
    let s = answer(initSession([ex("a"), ex("b")]), true);
    s = run(s, { type: "another-asked" });
    const asked = s.step;
    s = run(s, { type: "continue", moving: true });
    const late = practiceSession(s, { type: "another-found", step: asked, more: ex("a-more") });
    expect(late).toBe(s);
    s = run(late, { type: "left", step: s.step });
    expect(ids(s)).toEqual(["a", "b"]);
    expect(s.index).toBe(1);
  });

  it("counts a late answer but shows nothing of it, and drops a late leave", () => {
    let s = initSession([ex("a", "say"), ex("b"), ex("c")]);
    s = run(s, { type: "answer-sent" });
    const sent = s.step;
    s = run(s, { type: "skip-speaking" });
    expect(s.index).toBe(1);
    s = practiceSession(s, {
      type: "answered",
      step: sent,
      exercise: ex("a", "say"),
      answer: "x",
      result: result(false),
      again: ex("a-again", "say", "a"),
    });
    // Saved, so it counts in the lesson; nothing shows on the next exercise, no second go.
    expect(s.index).toBe(1);
    expect(s.feedback).toBeNull();
    expect(s.submitted).toBeNull();
    expect(s.streak).toBe(0);
    expect(s.comesBack).toBe(false);
    expect(ids(s)).toEqual(["a", "b", "c"]);
    expect(s.busy).toBe(false);
    expect(s.answered.map((a) => [a.exercise.id, a.result.correct])).toEqual([["a", false]]);

    s = answer(s, true);
    s = run(s, { type: "continue", moving: true });
    const slide = s.step;
    s = run(s, { type: "left", step: slide });
    expect(s.index).toBe(2);
    expect(practiceSession(s, { type: "left", step: slide })).toBe(s);
  });

  it("counts a late said-right as right after Continue, and drops its second go", () => {
    const again = ex("a-again", "say", "a");
    let s = answer(initSession([ex("a", "say"), ex("b"), ex("c")]), false, again);
    s = practiceSession(s, { type: "answer-sent", saidRight: true });
    const sent = s.step;
    s = run(s, { type: "continue", moving: false });
    expect(s.index).toBe(1);
    s = practiceSession(s, {
      type: "said-right",
      step: sent,
      exercise: ex("a", "say"),
      result: result(true),
    });
    expect(s.answered.map((a) => [a.exercise.id, a.result.correct])).toEqual([["a", true]]);
    expect(s.feedback).toBeNull();
    // The second go still ahead is taken back, as before; nothing shows on b.
    expect(ids(s)).toEqual(["a", "b", "c"]);
    expect(s.index).toBe(1);
    expect(s.busy).toBe(false);
  });

  it("drops the second go after a right retry that settles after a skip", () => {
    // Not a speaking card, so skip-speaking itself leaves it in the lesson.
    const again = ex("a-again", "cloze-typed", "a");
    let s = answer(initSession([ex("a", "say"), ex("b"), ex("c")]), false, again);
    s = run(s, { type: "try-again" }, { type: "answer-sent" });
    const sent = s.step;
    s = run(s, { type: "skip-speaking" });
    expect(s.exercises[s.index]?.id).toBe("b");
    s = practiceSession(s, {
      type: "answered",
      step: sent,
      exercise: ex("a", "say"),
      answer: "x",
      result: result(true),
      again: null,
    });
    expect(ids(s)).toEqual(["a", "b", "c"]);
    expect(s.answered.map((a) => [a.exercise.id, a.result.correct])).toEqual([["a", true]]);
    expect(s.feedback).toBeNull();
    expect(s.streak).toBe(0);
  });

  it("keeps a second go that is already showing when a late right answer settles", () => {
    const again = ex("a-again", "say", "a");
    let s = answer(initSession([ex("a", "say"), again]), false, null);
    s = practiceSession(s, { type: "answer-sent", saidRight: true });
    const sent = s.step;
    s = run(s, { type: "continue", moving: false });
    expect(s.exercises[s.index]?.id).toBe("a-again");
    s = practiceSession(s, {
      type: "said-right",
      step: sent,
      exercise: ex("a", "say"),
      result: result(true),
    });
    expect(ids(s)).toEqual(["a", "a-again"]);
    expect(s.index).toBe(1);
  });

  it("ends with a late said-right counted when Esc came while it saved", () => {
    let s = answer(initSession([ex("a", "say"), ex("b")]), false, null);
    s = practiceSession(s, { type: "answer-sent", saidRight: true });
    const sent = s.step;
    s = run(s, { type: "continue", moving: false }, { type: "end" });
    expect(s.ended).toBeNull();
    s = practiceSession(s, {
      type: "said-right",
      step: sent,
      exercise: ex("a", "say"),
      result: result(true),
    });
    expect(s.ended?.answered.map((a) => [a.exercise.id, a.result.correct])).toEqual([["a", true]]);
    expect(s.ended?.left).toBe(1);
  });

  it("drops a late failure", () => {
    let s = run(initSession([ex("a"), ex("b")]), { type: "answer-sent" });
    const sent = s.step;
    s = run(s, { type: "skip-speaking" }, { type: "answer-failed", step: sent, message: "Nope" });
    expect(s.error).toBeNull();
    expect(s.busy).toBe(false);
  });

  it("moves on once when Continue is pressed twice while the exercise slides out", () => {
    let s = answer(initSession([ex("a"), ex("b"), ex("c")]), true);
    s = run(s, { type: "continue", moving: true });
    expect(s.leaving).toBe(true);
    expect(s.index).toBe(0);
    const again = practiceSession(s, { type: "continue", moving: true });
    expect(again).toBe(s);
    s = run(s, { type: "left", step: s.step });
    expect(s.leaving).toBe(false);
    expect(s.index).toBe(1);
  });

  it("ends with Continue on the last exercise", () => {
    let s = answer(initSession([ex("a")]), true);
    const step = s.step;
    s = run(s, { type: "continue", moving: false });
    expect(s.ended).toEqual({ answered: s.answered, skipped: 0, left: 0 });
    expect(s.step).toBeGreaterThan(step);
    // Nothing moves after the end.
    expect(practiceSession(s, { type: "continue", moving: false })).toBe(s);
    expect(practiceSession(s, { type: "end" })).toBe(s);
  });

  it("asks before ending once something was answered or is being saved", () => {
    const s = initSession([ex("a"), ex("b")]);
    const straight = practiceSession(s, { type: "end-asked" });
    expect(straight.confirmEnd).toBe(false);
    expect(straight.ended).toEqual({ answered: [], skipped: 0, left: 2 });

    const saving = run(s, { type: "answer-sent" }, { type: "end-asked" });
    expect(saving.confirmEnd).toBe(true);
    expect(saving.ended).toBeNull();
    expect(run(saving, { type: "end-cancelled" }).confirmEnd).toBe(false);
  });

  it("counts what was left open when ended early", () => {
    let s = initSession([ex("a"), ex("b"), ex("c"), ex("d")]);
    s = answer(run(answer(s, true), { type: "continue", moving: false }), true);
    // On b, answered: c and d are left.
    expect(run(s, { type: "end" }).ended?.left).toBe(2);
    // On c, not answered: c and d are left.
    s = run(s, { type: "continue", moving: false });
    expect(run(s, { type: "end" }).ended?.left).toBe(2);
    // In the slide, a leave from an older step does not move it.
    s = run(answer(s, true), { type: "continue", moving: true });
    const stale = practiceSession(s, { type: "left", step: s.step - 1 });
    expect(stale).toBe(s);
    expect(stale.index).toBe(2);
    // Ended in the slide: the answered one is done, and the slide's own leave moves nothing.
    const slide = s.step;
    s = run(s, { type: "end" });
    expect(s.ended?.left).toBe(1);
    expect(s.ended?.answered).toHaveLength(3);
    expect(run(s, { type: "left", step: slide }).index).toBe(2);
  });

  it("ends once the answer being saved settles, and counts it as done", () => {
    let s = initSession([ex("a"), ex("b"), ex("c")]);
    s = run(s, { type: "answer-sent" });
    const sent = s.step;
    s = run(s, { type: "end-asked" }, { type: "end" });
    expect(s.ended).toBeNull();
    expect(s.endWhenSaved).toBe(true);
    expect(s.confirmEnd).toBe(true);
    s = practiceSession(s, {
      type: "answered",
      step: sent,
      exercise: ex("a"),
      answer: "x",
      result: result(false),
      again: ex("a-again", "cloze-typed", "a"),
    });
    // The answer is in the summary; the second go it brought is not counted as left (as today).
    expect(s.ended?.answered.map((a) => a.exercise.id)).toEqual(["a"]);
    expect(s.ended?.left).toBe(2);
  });

  it("keeps the end question while the answer saves, unless Enter hid it first", () => {
    const asking = run(
      initSession([ex("a"), ex("b")]),
      { type: "answer-sent" },
      { type: "end-asked" },
    );
    // The End session button: the question stays until the summary.
    const clicked = practiceSession(asking, { type: "end" });
    expect(clicked.confirmEnd).toBe(true);
    expect(clicked.endWhenSaved).toBe(true);
    // Enter in the question: the screen hides it, then ends.
    const entered = run(asking, { type: "end-cancelled" }, { type: "end" });
    expect(entered.confirmEnd).toBe(false);
    expect(entered.endWhenSaved).toBe(true);
    // Keep going after End: hidden, and it still ends once saved.
    const kept = run(clicked, { type: "end-cancelled" });
    expect(kept.endWhenSaved).toBe(true);
    const done = run(kept, { type: "answer-failed", step: kept.step, message: "x" });
    expect(done.ended).not.toBeNull();
  });

  it("ends without the answer when saving it failed", () => {
    let s = run(initSession([ex("a"), ex("b")]), { type: "answer-sent" });
    s = run(s, { type: "end" }, { type: "answer-failed", step: s.step, message: "Offline" });
    expect(s.ended).toEqual({ answered: [], skipped: 0, left: 2 });
  });

  it("shows a failed save and lets the learner answer again", () => {
    let s = run(initSession([ex("a")]), { type: "answer-sent" });
    expect(practiceSession(s, { type: "answer-sent" })).toBe(s);
    s = practiceSession(s, { type: "answer-failed", step: s.step, message: "Offline" });
    expect(s.error).toBe("Offline");
    expect(s.busy).toBe(false);
    s = practiceSession(s, { type: "answer-sent" });
    expect(s.error).toBeNull();
    expect(s.busy).toBe(true);
  });

  it("skips a dictation without a voice and counts it once", () => {
    let s = initSession([ex("a"), ex("d", "dictation"), ex("c")]);
    expect(practiceSession(s, { type: "skip-unheard" })).toBe(s);
    s = answer(s, true);
    s = run(s, { type: "continue", moving: false }, { type: "skip-unheard" });
    expect(s.index).toBe(2);
    expect(s.skipped).toBe(1);
    expect(practiceSession(s, { type: "skip-unheard" })).toBe(s);
  });

  it("drops the later speaking exercises with skip-speaking and moves on", () => {
    let s = initSession([ex("a", "say"), ex("b", "say"), ex("c"), ex("d", "say")]);
    s = run(s, { type: "skip-speaking" });
    expect(ids(s)).toEqual(["a", "c"]);
    expect(s.index).toBe(1);
    expect(s.exercises[s.index]?.id).toBe("c");
  });

  it("ends, not goes blank, with skip-speaking when only speaking exercises are left", () => {
    let s = answer(initSession([ex("a"), ex("b", "say"), ex("c", "say")]), true);
    s = run(s, { type: "continue", moving: false }, { type: "skip-speaking" });
    // Today the index passed the end of the shorter list and the lesson went blank.
    expect(s.ended).toEqual({ answered: s.answered, skipped: 0, left: 0 });
  });

  const go = { section: "ai" as const, label: "AI settings" };
  /** A check of the current sentence that the AI could not do. */
  const failCheck = (s: SessionState) => {
    const sent = practiceSession(s, { type: "answer-sent" });
    return practiceSession(sent, {
      type: "answer-failed",
      step: sent.step,
      message: "No answer",
      check: { go },
    });
  };
  const skip: SessionEvent = { type: "skip-unchecked", moving: false };

  it("goes on ungraded after a failed check, keeping the streak and adding no second go", () => {
    let s = answer(initSession([ex("a"), ex("b", "use"), ex("c")]), true);
    s = failCheck(run(s, { type: "continue", moving: false }));
    expect(s.error).toBe("No answer");
    expect(s.checkFailed).toEqual({ go });
    s = run(s, skip);
    expect(s.index).toBe(2);
    expect(s.error).toBeNull();
    expect(s.checkFailed).toBeNull();
    expect(ids(s)).toEqual(["a", "b", "c"]);
    expect(s.answered.map((a) => a.exercise.id)).toEqual(["a"]);
    expect(s.streak).toBe(1);
    expect(s.skipped).toBe(0);
  });

  it("ends the lesson with Continue on a failed last check, without the sentence in it", () => {
    const s = run(failCheck(initSession([ex("b", "use")])), skip);
    expect(s.ended).toEqual({ answered: [], skipped: 0, left: 0 });
  });

  it("takes the error away while the sentence is checked again", () => {
    const s = run(failCheck(initSession([ex("b", "use")])), { type: "answer-sent" });
    expect(s.error).toBeNull();
    expect(s.checkFailed).toBeNull();
    expect(run(s, skip)).toBe(s);
  });

  it("offers no Continue for a failed save", () => {
    let s = run(initSession([ex("a"), ex("b")]), { type: "answer-sent" });
    s = practiceSession(s, { type: "answer-failed", step: s.step, message: "Disk is full" });
    expect(s.checkFailed).toBeNull();
    expect(run(s, skip)).toBe(s);
  });

  it("moves once when Continue after a failed check is pressed twice", () => {
    const failed = failCheck(initSession([ex("a", "use"), ex("b"), ex("c")]));
    expect(run(failed, skip, skip).index).toBe(1);
    let s = run(failed, { type: "skip-unchecked", moving: true });
    expect(s.leaving).toBe(true);
    expect(run(s, { type: "skip-unchecked", moving: true })).toBe(s);
    // Nothing is sent from the card that is leaving.
    expect(run(s, { type: "answer-sent" })).toBe(s);
    s = run(s, { type: "left", step: s.step });
    expect(s.index).toBe(1);
  });

  it("shows nothing for a failure that arrives after Continue", () => {
    const failed = failCheck(initSession([ex("a", "use"), ex("b")]));
    const late = run(failed, skip, {
      type: "answer-failed",
      step: failed.step,
      message: "late",
      check: {},
    });
    expect(late.index).toBe(1);
    expect(late.error).toBeNull();
    expect(late.checkFailed).toBeNull();
  });
});

describe("I know it on a new word", () => {
  const meet = (key: string) => ({ ...ex(`meet-${key}`, "meet", key), prompt: { text: key } });
  const choice = (key: string) => ex(`choice-${key}`, "word-choice", key);
  const pairs = (words: string[], id = "pairs") => ({
    ...ex(id, "pairs", words[0]),
    pairs: words.map((nl) => ({ nl, en: `${nl}-en` })),
  });
  const known = (key: string, step = 0): SessionEvent => ({ type: "known", step, key });
  const undone = (key: string): SessionEvent => ({ type: "known-undone", key });
  const go: SessionEvent = { type: "continue", moving: false };
  const from = (s: SessionState, at = s.index) => s.exercises.slice(at).map((e) => [e.kind, e.key]);
  const words = (s: SessionState, i = s.index) => s.exercises[i]!.pairs?.map((p) => p.nl);
  const lesson = [meet("kat"), choice("huis"), choice("kat"), choice("brug")];

  it("takes the word out and goes on", () => {
    const s = run(initSession(lesson), known("kat"));
    expect(from(s)).toEqual([
      ["word-choice", "huis"],
      ["word-choice", "brug"],
    ]);
    expect(s.step).toBe(1);
  });

  it("Undo brings the word and its exercises back", () => {
    const s = run(initSession(lesson), known("kat"), undone("kat"));
    expect(from(s)).toEqual([
      ["meet", "kat"],
      ["word-choice", "huis"],
      ["word-choice", "kat"],
      ["word-choice", "brug"],
    ]);
    // Once: a second Undo of the same mark does nothing.
    expect(run(s, undone("kat"))).toBe(s);
    // And the word can be marked again.
    expect(from(run(s, known("kat", s.step)))).toEqual([
      ["word-choice", "huis"],
      ["word-choice", "brug"],
    ]);
  });

  it("Undo after the next answer: the answer stays, and the word comes next", () => {
    const s = run(answer(run(initSession(lesson), known("kat")), true), undone("kat"));
    expect(s.answered.map((a) => a.exercise.key)).toEqual(["huis"]);
    expect(s.feedback).toEqual({ correct: true });
    expect(from(s, s.index + 1)).toEqual([
      ["meet", "kat"],
      ["word-choice", "kat"],
      ["word-choice", "brug"],
    ]);
  });

  it("Undo while an answer is saved leaves the exercise, and its answer counts", () => {
    const sent = run(initSession(lesson), known("kat"), { type: "answer-sent" });
    const s = run(sent, undone("kat"));
    expect([s.step, s.busy, s.exercises[s.index]!.key]).toEqual([sent.step, true, "huis"]);
    expect(from(s, s.index + 1)[0]).toEqual(["meet", "kat"]);
  });

  it("the warm-up loses the known word and keeps the others, also when it has that word's key", () => {
    const four = [
      meet("kat"),
      pairs(["kat", "huis", "brug", "boom"]),
      choice("kat"),
      choice("huis"),
    ];
    const s = run(initSession(four), known("kat"));
    expect([s.exercises[s.index]!.kind, words(s)]).toEqual(["pairs", ["huis", "brug", "boom"]]);
    const three = [meet("kat"), pairs(["kat", "huis", "brug"]), choice("huis")];
    expect(from(run(initSession(three), known("kat")))).toEqual([["word-choice", "huis"]]);
  });

  it("Undo gives the warm-up back as it was, while it is still ahead", () => {
    const four = [
      meet("kat"),
      pairs(["kat", "huis", "brug", "boom"]),
      choice("kat"),
      choice("huis"),
    ];
    const back = run(initSession(four), known("kat"), undone("kat"));
    expect(back.exercises).toEqual(four);
    const three = [meet("kat"), pairs(["kat", "huis", "brug"]), choice("huis"), choice("kat")];
    const gone = run(initSession(three), known("kat"));
    expect(run(gone, undone("kat")).exercises).toEqual(three);
    // An exercise that came after it was answered: its place has passed.
    expect(from(run(answer(gone, true), undone("kat")), 1)).toEqual([
      ["meet", "kat"],
      ["word-choice", "kat"],
    ]);
  });

  it("two known words: each Undo gives its own word back", () => {
    const five = [
      meet("kat"),
      meet("huis"),
      pairs(["kat", "huis", "brug", "boom"]),
      choice("huis"),
      choice("kat"),
      choice("brug"),
    ];
    const both = run(initSession(five), known("kat"), known("huis", 1));
    expect(from(both)).toEqual([["word-choice", "brug"]]);
    const one = run(both, undone("kat"));
    expect(from(one)).toEqual([
      ["meet", "kat"],
      ["pairs", "kat"],
      ["word-choice", "kat"],
      ["word-choice", "brug"],
    ]);
    expect(words(one, one.index + 1)).toEqual(["kat", "brug", "boom"]);
    expect(run(one, undone("huis")).exercises).toEqual([five[1], five[0], ...five.slice(2)]);
  });

  it("Undo brings no speaking back after I can't talk now", () => {
    const say = (key: string) => ex(`say-${key}`, "say", key);
    const s = run(
      initSession([meet("kat"), say("huis"), say("kat"), choice("kat"), choice("brug")]),
      known("kat"),
      { type: "skip-speaking" },
      undone("kat"),
    );
    expect(from(s)).toEqual([
      ["meet", "kat"],
      ["word-choice", "kat"],
      ["word-choice", "brug"],
    ]);
  });

  it("the only word: the lesson ends, and Undo then changes nothing", () => {
    const s = run(initSession([meet("kat"), choice("kat")]), known("kat"));
    expect(s.ended).toEqual({ answered: [], skipped: 0, left: 0 });
    expect(run(s, undone("kat"))).toBe(s);
  });

  it("a mark that settles after the word was passed only takes its exercises out", () => {
    const s = run(initSession(lesson), { type: "answer-sent" }, go, known("kat"));
    expect(s.exercises[s.index]!.key).toBe("huis");
    expect([s.step, s.busy]).toEqual([1, false]);
    expect(from(s)).toEqual([
      ["word-choice", "huis"],
      ["word-choice", "brug"],
    ]);
  });

  it("ends when the end was asked for while the mark was saved", () => {
    const s = run(initSession(lesson), { type: "answer-sent" }, { type: "end" }, known("kat"));
    expect(s.ended).toEqual({ answered: [], skipped: 0, left: 2 });
  });

  it("a mark that fails keeps the card, without a line under it", () => {
    const s = run(
      initSession(lesson),
      { type: "answer-sent" },
      { type: "answer-failed", step: 0, message: null },
    );
    expect([s.busy, s.error, s.index, s.exercises.length]).toEqual([false, null, 0, 4]);
  });
});
