/** What a lesson is made of before it runs. */
import type { Exercise, Skill } from "@app/core";
import type { AppServices } from "../../services/types.js";
import { liveLesson } from "../practiceReturn.js";
import type { Answered } from "../practiceSession.js";

export type Phase =
  | { name: "start" }
  | { name: "loading" }
  | {
      name: "session";
      exercises: Exercise[];
      listening: boolean;
      /** Back from a grammar page: where the lesson was. */
      resume?: { index: number; answered: Answered[]; skipped: number };
    }
  | {
      name: "summary";
      answered: Answered[];
      skipped: number;
      empty: boolean;
      ms?: number;
      /** Exercises still open when the lesson was ended early. */
      left?: number;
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
  }: {
    size: number;
    skills: Skill[];
    aiSentences: boolean;
    dueOnly: boolean;
    noVoice: boolean;
    focus: string[] | null;
  },
) {
  return services.startPractice({
    size,
    skills,
    ...(noVoice ? { noVoice } : {}),
    ...(dueOnly ? { dueOnly: true } : {}),
    ...(focus ? { keys: focus } : {}),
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
