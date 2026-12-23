/**
 * The rows of the card, the same on every kind of day: the beam, the title, the line, the button
 * and the day's count. They never change place, so nothing moves under the thumb after a lesson.
 */
import { ChevronDown } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Plate, Skeleton } from "@app/ui";
import type { TodayView } from "../../services/types.js";
import { countLine } from "../../todayText.js";
import { Beam } from "./Beam.js";
import { DayList } from "./DayList.js";
import { Lighthouse } from "./Lighthouse.js";

/** A line of the card whose words are not known yet: a bar in its place. */
export function Bar({ width }: { width: string }) {
  return (
    <span className="td-bar">
      <Skeleton style={{ width, height: "0.72em" }} />
    </span>
  );
}

/** The day's count with its number in bold. It will open the day's list (Task 8). */
function CountRow({ view }: { view: TodayView }) {
  const line = countLine(view);
  if (line === null)
    return (
      <div className="td-count">
        <Bar width="170px" />
      </div>
    );
  const [, number, words] = /^(\d+(?: of \d+)?)(.*)$/.exec(line)!;
  return (
    <button type="button" className="td-count" aria-expanded={false}>
      <span>
        <b>{number}</b>
        {words}
      </span>
      <ChevronDown size={16} aria-hidden />
    </button>
  );
}

export function PlateRows({
  view,
  title,
  line,
  note,
  action,
  beam,
  busy = false,
}: {
  /** Null while the day is read. */
  view: TodayView | null;
  title: string | null;
  line: ReactNode;
  /** A line of its own above the button, under a thin rule. */
  note?: string | null;
  action: ReactNode;
  beam: { lessons: number; done: number; lit: boolean };
  busy?: boolean;
}) {
  const id = useId();
  return (
    <section
      className="td-plate"
      aria-busy={busy || undefined}
      {...(title ? { "aria-labelledby": id } : {})}
    >
      <Plate as="div">
        <Beam {...beam} holds={view?.holds ?? []} />
        {title ? (
          <h2 className="td-title" id={id}>
            {title}
          </h2>
        ) : (
          <div className="td-title">
            <Bar width="62%" />
          </div>
        )}
        <div className="td-line">{line}</div>
        {note ? <p className="td-note">{note}</p> : null}
        {view ? <Lighthouse view={view} /> : null}
        {action ? <div className="td-act">{action}</div> : null}
        {view ? (
          <CountRow view={view} />
        ) : (
          <div className="td-count">
            <Bar width="170px" />
          </div>
        )}
        {view ? <DayList view={view} /> : null}
      </Plate>
    </section>
  );
}
