/** One stop of the route: its lighthouse, what it is to the learner, and what it asks. */
import { useId, type ReactNode } from "react";
import { type GoalTimes, type MonthRange, STOP_NAMES, type StopLevel } from "@app/core";
import type { goalsOf } from "../../shell/routeGoals.js";

const n = (count: number) => count.toLocaleString("en-US");

/** "about 1 to 2 months"; nothing for a goal without a time, or one that is done. */
const about = (range: MonthRange | null | undefined) =>
  range && range[1] > 0
    ? range[1] === 1
      ? "about 1 month"
      : `about ${range[0]} to ${range[1]} months`
    : null;

const TIME_OF = { words: "words", Grammar: "grammar", Reading: "reading" } as const;

export function RouteStop({
  stop,
  line,
  here,
  action,
  goals,
  times,
  note,
  children,
}: {
  stop: StopLevel;
  line: string | null;
  here: boolean;
  action?: ReactNode;
  goals: ReturnType<typeof goalsOf>;
  /** Null: the goals have their numbers only. */
  times: GoalTimes | null;
  /** The line under the goals. */
  note: string | null;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <li aria-labelledby={`${id}-l ${id}-n`} data-next={here || undefined}>
      <div className="route-stop">
        <span className="route-lv" id={`${id}-l`}>
          {stop}
        </span>
        <span className="route-t">
          <b lang="nl" id={`${id}-n`}>
            {STOP_NAMES[stop]}
          </b>
          {line ? <span>{line}</span> : null}
        </span>
        {action}
      </div>
      {goals.length || children ? (
        <div className="route-more">
          {goals.length ? (
            <ul>
              {goals.map((g) => {
                const time = about(times?.[TIME_OF[g.key as keyof typeof TIME_OF]]);
                return (
                  <li key={g.key}>
                    <span>
                      {g.name}
                      <small>{`${n(g.have)} of ${n(g.need)}${g.unit}`}</small>
                    </span>
                    {time ? <b>{time}</b> : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {note ? <p>{note}</p> : null}
          {children}
        </div>
      ) : null}
    </li>
  );
}
