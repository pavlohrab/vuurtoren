/** /lesson: the day's lesson. */
import { useSearch } from "@tanstack/react-router";
import { DayLesson } from "../Practice.js";

export function LessonPage() {
  const { from } = useSearch({ from: "/lesson" });
  return <DayLesson origin={from} />;
}
