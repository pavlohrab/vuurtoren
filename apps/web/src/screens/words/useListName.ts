/** What the list holds, in words: its view, and the level or the source that narrows it. */
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";
import { bandName, parseLevel } from "./levels.js";
import type { WordsSearch } from "./Words.js";
import { loadStarterIndex } from "./WordsRoom.js";
import { VIEWS, parseSource, parseView } from "./wordsList.js";

export function useListName(params: WordsSearch) {
  const services = useServices();
  const source = parseSource(params.source);
  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  }).data;
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() }).data;
  const unit = useQuery({
    queryKey: [
      "unit",
      source?.kind === "unit" ? source.courseId : null,
      source?.kind === "unit" ? source.unit : null,
    ],
    queryFn: () => (source?.kind === "unit" ? services.unit(source.courseId, source.unit) : null),
    enabled: source?.kind === "unit",
  }).data;
  const level = parseLevel(params.level, index);
  const levelName =
    level === null ? null : level === "other" ? "Other words" : bandName(index, level);
  const sourceName =
    source?.kind === "text"
      ? (texts?.find((t) => t.id === source.textId)?.title ?? "a text")
      : source?.kind === "unit"
        ? unit
          ? `${unit.course.title}, ${unit.unit.title}`
          : `Unit ${source.unit}`
        : source?.kind === "practice-again"
          ? "Last practice session"
          : null;
  const view = parseView(params.state);
  const viewName = view === "all" ? null : VIEWS.find((v) => v.id === view)!.label;
  return {
    index,
    texts,
    level,
    levelName,
    source,
    sourceName,
    name: [sourceName, levelName, viewName].filter(Boolean).join(", ") || "All words",
  };
}
