import { describe, expect, it } from "vitest";
import type { Exercise, ExerciseKind, ItemState } from "@app/core";
import type { AnswerResult } from "../services/types.js";
import { lessonCounts, rightFirst } from "./lessonCounts.js";
import { type SessionState, initSession, practiceSession } from "./practiceSession.js";

function ex(id: string, kind: ExerciseKind = "cloze-typed", key = id): Exercise {
  return {
    id,
    kind,
    skill: "recall",
    key,
    instruction: "Fill in the word",
    prompt: { text: "____" },
    answer: id,
  } as Exercise;
}
const words = (n: number) => Array.from({ length: n }, (_, i) => ex(`w${i}`));
const meetCard = (key: string): Exercise => ({
  ...ex(`meet-${key}`, "meet", key),
  prompt: { text: key },
});
const exerciseOf = (key: string) => ex(`${key}-ask`, "cloze-typed", key);
const pairsCard = () => ex("pairs", "pairs");

const result = (correct: boolean): AnswerResult => ({
  grade: correct ? "good" : "again",
  correct,
  next: {} as ItemState,
});

/** Answers the exercise on the screen; a miss brings its second go. */
function reply(s: SessionState, correct: boolean): SessionState {
  const exercise = s.exercises[s.index]!;
  const sent = practiceSession(s, { type: "answer-sent" });
  return practiceSession(sent, {
    type: "answered",
    step: sent.step,
    exercise,
    answer: "x",
    result: result(correct),
    again: correct ? null : { ...exercise, id: `${exercise.id}-again` },
  });
}
const onward = (s: SessionState) => practiceSession(s, { type: "continue", moving: false });
const answerNext = (s: SessionState, correct: boolean) => onward(reply(s, correct));

/** Answers what is left of the lesson's own exercises; `wrong` are their places. */
function answerAll(from: SessionState, { wrong = [] as number[] }): SessionState {
  let s = from;
  while (!s.ended && !s.exercises[s.index]!.id.endsWith("-again"))
    s = answerNext(s, !wrong.includes(s.index));
  return s;
}
/** A miss, Try again, right, and the rest right. */
function retriedRight(s: SessionState, at: number): SessionState {
  let t = s;
  while (t.index < at) t = answerNext(t, true);
  const again = practiceSession(reply(t, false), { type: "try-again" });
  return answerAll(onward(reply(again, true)), {});
}
/** A miss, then "I said it right", and the rest right. */
function saidRight(s: SessionState, at: number): SessionState {
  let t = s;
  while (t.index < at) t = answerNext(t, true);
  const missed = reply(t, false);
  const sent = practiceSession(missed, { type: "answer-sent", saidRight: true });
  const said = practiceSession(sent, {
    type: "said-right",
    step: sent.step,
    exercise: missed.exercises[missed.index]!,
    result: result(true),
  });
  return answerAll(onward(said), {});
}
/** "Another example" after the first answer. */
function withAnother(s: SessionState): SessionState {
  const answered = reply(s, true);
  const asked = practiceSession(answered, { type: "another-asked" });
  return practiceSession(asked, {
    type: "another-found",
    step: asked.step,
    more: { ...asked.exercises[asked.index]!, id: "w0-more" },
  });
}

describe("the counts of a lesson", () => {
  it("nothing answered yet", () => {
    expect(lessonCounts(initSession(words(10)))).toEqual({
      answered: 0,
      toRetry: 0,
      toGo: 10,
      total: 10,
      share: 0,
    });
  });

  it("a miss waits under to retry and the bar ends full", () => {
    let s = answerAll(initSession(words(10)), { wrong: [3] });
    expect(lessonCounts(s)).toMatchObject({ answered: 10, toRetry: 1, toGo: 0, share: 10 / 11 });
    s = answerNext(s, true);
    expect(lessonCounts(s)).toMatchObject({ answered: 10, toRetry: 0, share: 1 });
  });

  it("a new word's card, the pairs and Another example count for nothing", () => {
    expect(lessonCounts(initSession([pairsCard(), meetCard("huis"), ...words(2)])).total).toBe(2);
    expect(lessonCounts(withAnother(initSession(words(2)))).total).toBe(2);
  });

  it("a lesson that goes on starts at its answered items", () => {
    const s = initSession(words(4), undefined, { done: 6, right: 5 });
    expect(lessonCounts(s)).toMatchObject({ answered: 6, toGo: 4, total: 10 });
    expect(rightFirst(answerAll(s, {}))).toBe(9);
  });

  it("an exercise passed over leaves the total, and the bar ends full", () => {
    const say = practiceSession(initSession([ex("s", "say"), ...words(2)]), {
      type: "skip-speaking",
    });
    expect(lessonCounts(say)).toMatchObject({ answered: 0, toGo: 2, total: 2 });
    expect(lessonCounts(answerAll(say, {}))).toMatchObject({ answered: 2, total: 2, share: 1 });
    const failed = practiceSession(
      { ...initSession([ex("u", "use"), ...words(2)]), checkFailed: {} },
      { type: "skip-unchecked", moving: false },
    );
    expect(lessonCounts(answerNext(failed, true))).toMatchObject({
      answered: 1,
      toGo: 1,
      total: 2,
    });
  });

  it("an exercise passed over is not to go", () => {
    const s = practiceSession(initSession([ex("d", "dictation"), ...words(2)]), {
      type: "skip-unheard",
    });
    expect(lessonCounts(s)).toMatchObject({ answered: 0, toGo: 2, total: 2 });
    const last = practiceSession(initSession([ex("d", "dictation")]), { type: "skip-unheard" });
    expect(lessonCounts(last).toGo).toBe(0);
  });

  it("a word marked known leaves the total", () => {
    const s = practiceSession(initSession([meetCard("kat"), exerciseOf("kat"), ...words(2)]), {
      type: "known",
      step: 0,
      key: "kat",
      undo: null,
    });
    expect(lessonCounts(s)).toMatchObject({ total: 2, toGo: 2 });
  });

  it("right the first time: a retry does not mend it, said right does", () => {
    expect(rightFirst(answerAll(initSession(words(10)), { wrong: [3] }))).toBe(9);
    expect(rightFirst(retriedRight(initSession(words(2)), 0))).toBe(1);
    expect(rightFirst(saidRight(initSession(words(2)), 0))).toBe(2);
  });

  it("what was missed is kept when the lesson comes back", () => {
    const s = answerNext(initSession(words(3), undefined, { done: 2, right: 1 }), false);
    const { index, answered, skipped, missed, before, exercises } = s;
    const back = initSession(exercises, { index, answered, skipped, missed, before });
    expect(rightFirst(back)).toBe(1);
    expect(lessonCounts(back)).toEqual(lessonCounts(s));
  });
});
