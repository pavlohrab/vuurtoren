/** Today in demo mode: a normal day (spec 4.1), 4 lessons and nothing done yet. */
import {
  type DayPlan,
  type Exercise,
  LESSON_SIZE,
  type LanguageProfile,
  MINUTES_DEFAULT,
  minutesFor,
  nextLesson,
  nextStudyDayStart,
  planProgress,
  ref,
  studyDayStart,
  wordsHere,
} from "@app/core";
import type { TodayServices } from "./types.js";

const NAMES = ["Your words", "Separable verbs"];
/** Seconds an item, so that 40 items are 20 minutes. */
const PACE = 30;
const NOTHING_DONE = {
  items: new Set<string>(),
  keys: new Set<string>(),
  cards: new Set<number>(),
  planRefs: new Set<string>(),
  marked: new Set<string>(),
};

export function createMockToday(
  wait: () => Promise<void>,
  deps: {
    profile: () => LanguageProfile;
    lesson: (kind: "words" | "grammar") => Promise<Exercise[]>;
    now?: () => number;
  },
): TodayServices {
  const plan = (): DayPlan => {
    const now = (deps.now ?? Date.now)();
    const list = <T>(n: number, item: (i: number) => T) =>
      Array.from({ length: n }, (_, i) => item(i));
    return {
      day: studyDayStart(now),
      dayEnd: nextStudyDayStart(now),
      stop: "A2",
      minutes: MINUTES_DEFAULT,
      pace: PACE,
      lessonSize: LESSON_SIZE,
      steps: [
        {
          kind: "words",
          items: [
            ...list(22, (i) => ref.card(i + 1)),
            ...list(10, (i) => ref.newWord(`woord${i + 1}`)),
          ],
        },
        {
          kind: "grammar",
          topic: "separable-verbs",
          items: list(8, (i) => ref.grammar("separable-verbs", i + 1)),
        },
      ],
      spread: 0,
      grammarSaved: 0,
    };
  };
  return {
    async today() {
      await wait();
      if (!wordsHere(deps.profile())) return null;
      const p = plan();
      const progress = planProgress(p, NOTHING_DONE, LESSON_SIZE);
      return {
        plan: p,
        progress,
        size: LESSON_SIZE,
        minutes: minutesFor(progress.total, PACE),
        minutesLeft: minutesFor(progress.left, PACE),
        stepNames: NAMES,
      };
    },
    async startToday() {
      await wait();
      if (!wordsHere(deps.profile())) return null;
      const lesson = nextLesson(plan(), NOTHING_DONE, LESSON_SIZE)!;
      return {
        lesson,
        stepName: NAMES[lesson.step === "grammar" ? 1 : 0]!,
        exercises: await deps.lesson(lesson.step),
      };
    },
  };
}
