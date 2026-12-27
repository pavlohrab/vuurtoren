/** One stop of the route: its lighthouse, what it is to the learner, and what it asks. */
import { useId, type ReactNode } from "react";
import { type GoalTimes, STOP_NAMES, type StopLevel } from "@app/core";
import { goalTime, TextWait } from "@app/ui";
import type { goalsOf } from "../../shell/routeGoals.js";

const n = (count: number) => count.toLocaleString("en-US");

export function RouteStop({
  stop,
  line,
  here,
  action,
  goals,
  times,
  waits,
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
  /** The times are still read: quiet places for them and for the line. */
  waits: boolean;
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
                const time = goalTime(times, g.key);
                return (
                  <li key={g.key}>
                    <span>
                      {g.name}
                      <small>{`${n(g.have)} of ${n(g.need)}${g.unit}`}</small>
                    </span>
                    {time ? <b>{time}</b> : null}
                    {waits && g.have < g.need ? (
                      <b>
                        <TextWait>about 5 to 7 months</TextWait>
                      </b>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {note ? <p>{waits ? <TextWait>{note}</TextWait> : note}</p> : null}
          {children}
        </div>
      ) : null}
    </li>
  );
}
