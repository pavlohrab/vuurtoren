/** The card of a finished day. */
import type { TodayView } from "../../services/types.js";
import { doneLine, tomorrowLine } from "../../todayText.js";
import { CommonWordsLine } from "./CommonWords.js";
import { MoreWords } from "./MoreWords.js";
import { NextLevel } from "./NextLevel.js";
import { PlateRows } from "./PlateRows.js";
import { useFirstWeek, useMoreToday } from "./useMoreToday.js";

export function DoneCard({ view }: { view: TodayView }) {
  const { lessons } = view.progress;
  const { now, tomorrow } = useMoreToday();
  const firstWeek = useFirstWeek();
  return (
    <>
      <PlateRows
        view={view}
        title="Done for today"
        line={doneLine(view)}
        oneLine
        action={<MoreWords finished />}
        under={
          <>
            <CommonWordsLine view={view} />
            <NextLevel />
          </>
        }
        beam={{ lessons, done: lessons, lit: true }}
      />
      {firstWeek ? (
        // Its room is kept while tomorrow is asked, and when the card itself says the line.
        <p className="td-tomorrow">
          {tomorrow && now.name !== "tomorrow" ? tomorrowLine(tomorrow, true) : null}
        </p>
      ) : null}
    </>
  );
}
