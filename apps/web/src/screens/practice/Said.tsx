import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { NEW_TEXTS } from "../../texts050.js";
import type { ChosenLesson, Failed, StartChosen } from "./PracticeGroups.js";

/** At what was pressed: its lesson came back empty, or could not be made. */
export function Said({
  failed,
  from,
  lesson,
  onStart,
}: {
  failed: Failed | null;
  from: string;
  lesson: ChosenLesson;
  onStart: StartChosen;
}) {
  if (failed?.from !== from) return null;
  return failed.error === null ? (
    <p className="k-hint pg-said" role="status">
      {NEW_TEXTS.nothingHere}
    </p>
  ) : (
    <ErrorNotice
      error={failed.error}
      title="The lesson could not be prepared."
      onRetry={() => onStart(lesson, from)}
    />
  );
}
