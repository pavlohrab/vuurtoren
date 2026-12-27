import type { GoalTimes, MonthRange } from "@app/core";
import { Check } from "lucide-react";
import { cloneElement } from "react";
import { Count } from "./Count.js";
import { Skeleton, TextWait } from "./Feedback.js";
import { motionAttr, useMotion } from "./motion.js";
import { formatNumber } from "./numbers.js";
import type { LinkElement } from "./Opener.js";

export interface Goal {
  key: "words" | "Grammar" | "Reading";
  name: string;
  have: number;
  need: number;
  /** After the number that is needed, with its space: " topics". */
  unit: string;
  /** Words on the way that do not count yet. */
  started?: number | undefined;
}

const TIME_OF = { words: "words", Grammar: "grammar", Reading: "reading" } as const;

const about = (range: MonthRange | null) =>
  range && range[1] > 0
    ? range[1] === 1
      ? "about 1 month"
      : `about ${range[0]} to ${range[1]} months`
    : null;

/** "about 1 to 2 months"; nothing for a goal without a time, or one that is done. */
export const goalTime = (times: GoalTimes | null | undefined, key: Goal["key"]): string | null =>
  times ? about(times[TIME_OF[key]]) : null;

/**
 * The goals of a level, three in a row or stacked, each a link to its page. On a phone they are
 * stacked and not links: then each bar is a meter that says its numbers. With words in Anki there
 * are two. The row goes to one column when it is narrow for its text.
 */
export function Goals({
  goals = [],
  waiting = false,
  as = "row",
  times,
  timesWait = false,
  link,
  roll = false,
  fill,
  motion,
}: {
  goals?: readonly Goal[];
  /** They are still loading: three quiet bars, as high as the goals. `"note"` keeps the line's room. */
  waiting?: boolean | "note";
  as?: "row" | "stack";
  /** With it each goal says its estimated time. */
  times?: GoalTimes | null | undefined;
  /** The times are still read: each open goal keeps a quiet place for its own. */
  timesWait?: boolean;
  /** The caller's link for a goal, without children: `<Link to="/grammar" />`. */
  link?: (goal: Goal) => LinkElement;
  /** The numbers roll to a new value. */
  roll?: boolean;
  /** The goals, by key, whose bar draws itself full once. */
  fill?: readonly Goal["key"][];
  /** Practice's Movement setting. */
  motion?: boolean | undefined;
}) {
  const moves = useMotion(motion);
  if (waiting)
    return (
      <div className="k-goals" data-as={as} aria-busy="true">
        <ul aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <span className="k-goal">
                <span className="k-goal-head">
                  <Skeleton className="k-goal-name" style={{ width: "40%", height: 14 }} />{" "}
                  <span className="k-goal-n" style={{ visibility: "hidden" }}>
                    <b>
                      <Count value={0} />
                    </b>{" "}
                    <small>of</small>
                  </span>
                </span>
                <Skeleton className="k-goal-bar" style={{ height: 6 }} />
                {waiting === "note" ? <span className="k-goal-note">&nbsp;</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="k-goals" data-as={as} {...motionAttr(moves)}>
      <ul>
        {goals.map((g) => {
          const part = g.need > 0 ? Math.min(1, g.have / g.need) : 0;
          const note = [
            g.started ? `${formatNumber(g.started)} started` : null,
            goalTime(times, g.key),
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <li key={g.key}>
              {cloneElement(
                link?.(g) ?? <div />,
                { className: "k-goal" },
                <span className="k-goal-head" aria-hidden={link ? undefined : true}>
                  <span className="k-goal-name">{g.name}</span>{" "}
                  <span className="k-goal-n">
                    <b>
                      <Count value={g.have} animated={roll && moves} />
                      {part === 1 ? <Check className="k-goal-tick" size={16} aria-hidden /> : null}
                    </b>{" "}
                    <small>{`of ${formatNumber(g.need)}${g.unit}`}</small>
                  </span>
                </span>,
                " ",
                <span
                  className="k-share k-goal-bar"
                  {...(link
                    ? { "aria-hidden": true }
                    : {
                        role: "meter",
                        "aria-label": g.name,
                        "aria-valuemin": 0,
                        "aria-valuemax": g.need,
                        "aria-valuenow": Math.min(g.have, g.need),
                        "aria-valuetext": `${formatNumber(g.have)} of ${formatNumber(g.need)}${g.unit}`,
                      })}
                  data-fill={fill?.includes(g.key) || undefined}
                >
                  <i style={{ width: `${part * 100}%` }} />
                </span>,
                note ? <span className="k-goal-note">{note}</span> : null,
                timesWait && part < 1 ? (
                  <span className="k-goal-note">
                    <TextWait>about 5 to 7 months</TextWait>
                  </span>
                ) : null,
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
