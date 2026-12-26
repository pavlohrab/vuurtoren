/** What a lesson is made of before it runs. */
import { useQueryClient } from "@tanstack/react-query";
import type { Exercise, Skill } from "@app/core";
import { writePracticeAgain } from "../../lastPractice.js";
import type { AppServices } from "../../services/types.js";
import { readStartOptions, SKILLS } from "../practiceOptions.js";
import { liveLesson } from "../practiceReturn.js";
import type { Answered, Resume } from "../practiceSession.js";

export type Phase =
  | { name: "start" }
  | { name: "loading" }
  | {
      name: "session";
      exercises: Exercise[];
      listening: boolean;
      /** Back from a grammar page: where the lesson was. */
      resume?: Resume;
    }
  | {
      name: "summary";
      answered: Answered[];
      skipped: number;
      unchecked?: number;
      /** Every pair of a game of pairs was matched. */
      matched?: boolean;
      /** New words' cards only. */
      newOnly?: boolean;
      counts?: { total: number; right: number };
      empty: boolean;
      ms?: number;
    };

/** A lesson left for a grammar page goes on where it was. */
export function resumed(focusKey: string): Phase {
  const live = liveLesson<Exercise, Answered>(focusKey);
  return live
    ? {
        name: "session",
        exercises: live.exercises,
        listening: live.listening,
        resume: live,
      }
    : { name: "start" };
}

/** The skills that are switched off in Practice's options. */
export function offSkills(): Skill[] {
  const { skills } = readStartOptions();
  return SKILLS.map((s) => s.skill).filter((s) => !skills.includes(s));
}

/** After a lesson: the pages that count answers read again, and Words has the missed ones. */
export function useLessonSaved(): (answered: Answered[]) => void {
  const client = useQueryClient();
  return (answered) => {
    for (const key of ["practice", "review", "activity"])
      void client.invalidateQueries({ queryKey: [key] });
    writePracticeAgain(answered.filter((a) => !a.result.correct).map((a) => a.exercise.key));
  };
}

/** The lesson of the start options, or of `focus`: the words of `?words=`. */
export function makeLesson(
  services: AppServices,
  {
    size,
    skills,
    aiSentences,
    dueOnly,
    noVoice,
    focus,
    atRung,
  }: {
    size: number;
    skills: Skill[];
    aiSentences: boolean;
    dueOnly: boolean;
    noVoice: boolean;
    focus: string[] | null;
    /** The rung that the words of `focus` are asked at. */
    atRung?: 1 | 2 | 3 | undefined;
  },
) {
  return services.startPractice({
    size,
    skills,
    ...(noVoice ? { noVoice } : {}),
    ...(dueOnly ? { dueOnly: true } : {}),
    ...(focus ? { keys: focus, ...(atRung ? { atRung } : {}) } : {}),
    ...(aiSentences ? { aiSentences } : {}),
  });
}

/** Exercises that need the Dutch voice. */
export const isListening = (e: Exercise) => e.kind === "dictation" || e.kind === "listen-build";

/** The order while the voice check still runs: an exercise that needs no voice comes first. */
export function voiceLater(exercises: Exercise[]): Exercise[] {
  const first = exercises.findIndex((e) => !isListening(e));
  const ordered =
    first > 0 ? [exercises[first]!, ...exercises.filter((_, i) => i !== first)] : exercises;
  return ordered;
}
