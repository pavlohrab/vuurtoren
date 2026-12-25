/** The button at the end of a text that starts a lesson of its words. */
import { useQuery } from "@tanstack/react-query";
import { LESSON_SIZE } from "@app/core";
import { plural } from "../format.js";
import { useServices } from "../services/context.js";
import { lessonSizeOf } from "../services/todayInput.js";

/** What the button says for `count` words: a lesson has as many as Settings says. */
export function usePracticeTheseWords(count: number): string {
  const services = useServices();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const size = settings.data ? lessonSizeOf(settings.data) : LESSON_SIZE;
  if (count === 1) return "Practice this word";
  return count > size
    ? `Practice ${size} of these words`
    : `Practice these ${plural(count, "word")}`;
}
