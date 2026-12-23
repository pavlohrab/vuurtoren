/** The card of a finished day. */
import type { TodayView } from "../../services/types.js";
import { doneLine } from "../../todayText.js";
import { MoreWords } from "./MoreWords.js";
import { PlateRows } from "./PlateRows.js";

export function DoneCard({ view }: { view: TodayView }) {
  const { lessons } = view.progress;
  return (
    <PlateRows
      view={view}
      title="Done for today"
      line={doneLine(view)}
      action={<MoreWords finished />}
      beam={{ lessons, done: lessons, lit: true }}
    />
  );
}
