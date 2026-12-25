import { describe, expect, it } from "vitest";
import {
  type Exercise,
  type ExerciseKind,
  type ItemState,
  type Rng,
  type WordData,
  UNGRADED,
  buildLesson,
  comeBack,
  createRng,
} from "@app/core";
import type { AnswerResult } from "../services/types.js";
import { isPlanned, lessonCounts, rightFirst } from "./lessonCounts.js";
import {
  type SessionEvent,
  type SessionState,
  initSession,
  isAgain,
  practiceSession,
} from "./practiceSession.js";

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
function reply(
  s: SessionState,
  correct: boolean,
  again: Exercise | null = { ...s.exercises[s.index]!, id: `${s.exercises[s.index]!.id}-again` },
): SessionState {
  const exercise = s.exercises[s.index]!;
  const sent = practiceSession(s, { type: "answer-sent" });
  return practiceSession(sent, {
    type: "answered",
    step: sent.step,
    exercise,
    answer: "x",
    result: result(correct),
    again: correct ? null : again,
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

/** Numbers from 0 to 1 that are the same at each run. */
function dice(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
const does = (s: SessionState, ...events: SessionEvent[]) => events.reduce(practiceSession, s);
const isHeard = (x: Exercise) => x.kind === "dictation" || x.kind === "listen-build";

/** What still comes when the rest is answered right and nothing is left out. An open Try again is
 * missed, as a right one takes its second go away. */
function rest(from: SessionState) {
  let s = from.feedback || from.marked ? onward(from) : from;
  const asked: Exercise[] = [];
  while (!s.ended) {
    const x = s.exercises[s.index]!;
    // Answered before, and open for Try again: no new exercise.
    const retry = s.answered.some((a) => a.exercise.id === x.id);
    if (!retry) asked.push(x);
    s = answerNext(s, !retry);
  }
  return { end: s, asked };
}

function agrees(s: SessionState, tale: string[]) {
  const said = lessonCounts(s);
  const { asked, end } = rest(s);
  const why = tale.join(", ");
  expect(said.toGo, why).toBe(asked.filter(isPlanned).length);
  expect(said.toRetry, why).toBe(asked.filter(isAgain).length);
  const after = lessonCounts(end);
  expect(after, why).toMatchObject({
    answered: said.answered + said.toGo,
    toRetry: 0,
    toGo: 0,
    share: said.total ? 1 : 0,
  });
  if (!s.feedback) return;
  // The panel says that the word comes back only when it does.
  const own = `${s.exercises[s.index]!.id}-again`;
  expect(s.comesBack, why).toBe(!s.feedback.correct && asked.some((x) => x.id === own));
}

const KINDS: ExerciseKind[] = ["cloze-typed", "say", "dictation", "use", "gender", "say"];

/** One lesson of `n` with chance deciding each answer. */
function wholeLesson(seed: number, n: number) {
  const roll = dice(seed);
  const pick = <T>(of: readonly T[]) => of[Math.floor(roll() * of.length)]!;
  // Fewer words than exercises: a word is asked more than once.
  const own = Array.from({ length: n }, (_, i) => ex(`e${i}`, pick(KINDS), `w${i % 4}`));
  const meets = ["w0", "w2"].filter(() => roll() < 0.4).map(meetCard);
  let s = initSession([...(roll() < 0.3 ? [pairsCard()] : []), ...meets, ...own], undefined, {
    done: pick([0, 0, 3]),
    right: 0,
  });
  let hears = true;
  const tale = [`seed ${seed}`];
  const note = (what: string) => {
    tale.push(what);
    agrees(s, tale);
  };
  note("start");
  while (!s.ended) {
    const x = s.exercises[s.index]!;
    if (hears && roll() < 0.05) {
      hears = false;
      s = does(s, { type: "no-voice" });
      note("no voice");
    }
    if (!hears && isHeard(x)) {
      s = does(s, { type: "skip-unheard" });
      note(`${x.id} unheard`);
      continue;
    }
    if (x.kind === "meet" && roll() < 0.4) {
      s = does(s, { type: "known", step: s.step, key: x.key, undo: null });
      note(`${x.id} known`);
      s = onward(s);
      continue;
    }
    const chance = roll();
    if (x.kind === "say" && chance < 0.2) {
      s = does(s, { type: chance < 0.05 ? "skip-speaking" : "skip-one" });
      note(`${x.id} left out`);
      continue;
    }
    if (x.kind === "use" && chance < 0.3) {
      s = does({ ...s, checkFailed: {} }, { type: "skip-unchecked", moving: false });
      note(`${x.id} not checked`);
      continue;
    }
    const right = roll() < 0.5;
    s = isAgain(x) || roll() < 0.9 ? reply(s, right) : reply(s, right, null);
    note(`${x.id} ${right ? "right" : "wrong"}`);
    if (x.kind === "say" && !right && roll() < 0.6) {
      if (roll() < 0.4) {
        const sent = does(s, { type: "answer-sent", saidRight: true });
        s = does(sent, { type: "said-right", step: s.step, exercise: x, result: result(true) });
        note(`${x.id} said right`);
      } else {
        s = does(s, { type: "try-again" });
        note(`${x.id} try again`);
        if (roll() < 0.4) s = resumed(s);
        note("left and back");
        const better = roll() < 0.5;
        s = reply(s, better);
        note(`${x.id} again ${better ? "right" : "wrong"}`);
      }
    }
    if (right && !/-(again|more)$/.test(x.id) && roll() < 0.15) {
      const more = { ...x, id: `${x.id}-more` };
      s = does(s, { type: "another-asked" }, { type: "another-found", step: s.step, more });
      note(`${x.id} another`);
      continue;
    }
    s = onward(s);
    note("on");
  }
}

/** The lesson left and opened again, as it was kept. */
const resumed = (s: SessionState) => initSession(s.exercises, s);

describe("a whole lesson", () => {
  it.each([1, 2, 5, 10, 20])(
    "of %i: what it says is still to come does come, and it ends then",
    (n) => {
      for (let seed = 1; seed <= 300; seed++) wholeLesson(seed * 100 + n, n);
    },
  );

  it("a device without a Dutch voice: what it can't play is not to go", () => {
    const all = [ex("a"), ex("d1", "dictation"), ex("b"), ex("d2", "listen-build")];
    const s = does(initSession(all), { type: "no-voice" });
    expect(lessonCounts(s)).toMatchObject({ toGo: 2, total: 2 });
    expect(rest(s).end.ended).toMatchObject({ skipped: 2 });
  });
});

/** Words of many kinds, some with only a meaning to ask: no sentence, no other word of their kind. */
function madeUpWords(rng: Rng): WordData[] {
  const kinds = ["NOUN", "NOUN", "NOUN", "VERB", "ADJ", "DET", "AUX", "PRON", "ADP"];
  return Array.from({ length: 6 + Math.floor(rng() * 14) }, (_, i) => {
    const lemma = `woord${i}`;
    const text = `Wij zien ${lemma} niet.`;
    return {
      key: rng() < 0.2 ? `${lemma}~meaning-${i}` : lemma,
      lemma,
      pos: kinds[Math.floor(rng() * kinds.length)]!,
      glosses: [`meaning ${i}`],
      zipf: 5,
      state: "seen",
      pKnown: 0.2,
      sentences:
        rng() < 0.4
          ? [
              {
                text,
                target: [9, 9 + lemma.length],
                source: "text",
                translation: `We do not see ${i}.`,
              },
            ]
          : [],
    } satisfies WordData;
  });
}

describe("every missed word comes back once, and the numbers stay right", () => {
  it("over 400 made-up lessons", () => {
    let same = 0;
    let other = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const rng = createRng(seed);
      const list = madeUpWords(rng);
      const input = {
        words: list,
        signals: list.map((w) => ({
          key: w.key,
          state: w.state,
          pKnown: w.pKnown,
          hasCard: rng() < 0.5,
          zipf: w.zipf,
          taps: 1,
          recentTaps: 1,
          netClozes: 0,
          reviewedToday: false,
          practiceSafe: false,
          onPage: false,
          onNextPages: false,
          dismissed: false,
        })),
        states: [],
        answers: [],
        now: Date.UTC(2026, 11, 25, 9),
        meaningFirst: true,
      };
      const lesson = buildLesson(input, rng);
      const size = lesson.filter((x) => !UNGRADED.has(x.kind)).length;
      let s = initSession(lesson);
      const missed: string[] = [];
      const back: string[] = [];
      let answered = 0;
      for (let steps = 0; !s.ended; steps++) {
        const at = `lesson ${seed}, step ${steps}`;
        expect(steps, at).toBeLessThan(100);
        const now = s.exercises[s.index]!;
        const waiting = missed.length - back.length;
        expect(lessonCounts(s), at).toMatchObject({
          answered,
          toGo: size - answered,
          total: size,
          toRetry: waiting,
        });
        if (UNGRADED.has(now.kind)) {
          s = onward(s);
          continue;
        }
        const right = rng() < 0.6;
        if (isAgain(now)) back.push(now.key);
        else {
          answered++;
          if (!right) missed.push(now.key);
        }
        const made = comeBack(now, input, rng);
        if (!right && !isAgain(now)) {
          if (made.kind === now.kind) same++;
          else other++;
        }
        s = reply(s, right, isAgain(now) ? null : { ...made, id: `${made.id}-again` });
        // The panel says it exactly when the word does come back.
        expect(s.comesBack, at).toBe(!right && !isAgain(now));
        expect(lessonCounts(s), at).toMatchObject({
          answered,
          toGo: size - answered,
          total: size,
          toRetry: missed.length - back.length,
        });
        s = onward(s);
      }
      expect(back, `lesson ${seed}`).toEqual(missed);
      expect(lessonCounts(s)).toMatchObject({ answered: size, toGo: 0, total: size, toRetry: 0 });
    }
    // Both ways of coming back were played.
    expect(Math.min(same, other)).toBeGreaterThan(50);
  });
});
