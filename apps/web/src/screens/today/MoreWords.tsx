/** More words after the day's list: those that are due, then new ones, then tomorrow's number. */
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import type { TodayView } from "../../services/types.js";
import { NEW_TEXTS } from "../../texts050.js";
import { TODAY_KEY, TODAY_KEYS } from "../../todayQuery.js";
import { moreNewWords, tomorrowLine } from "../../todayText.js";
import { Bar } from "./PlateRows.js";
import { isOld } from "./startNext.js";
import { useFirstWeek, useMoreToday } from "./useMoreToday.js";

/**
 * `finished` is false on a day that had nothing to do. There `last` stands where no words are left
 * to offer, and `waiting` holds the room while the page still asks something else.
 */
export function MoreWords({
  finished,
  waiting = false,
  last,
}: {
  finished: boolean;
  waiting?: boolean;
  last?: ReactNode;
}) {
  const { now } = useMoreToday();
  const firstWeek = useFirstWeek();
  const qc = useQueryClient();
  // Over 4:00 the offer is of the old day: the new one is read, and nothing is started.
  const onClick = (e: MouseEvent) => {
    // A new tab or window reads the day itself.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!isOld(qc.getQueryState<TodayView | null>(TODAY_KEY))) return;
    e.preventDefault();
    for (const queryKey of TODAY_KEYS) void qc.invalidateQueries({ queryKey });
  };
  return <div className="td-more">{part()}</div>;

  function part() {
    if (now.name === "tomorrow" && !waiting) {
      const line = now.tomorrow && tomorrowLine(now.tomorrow, firstWeek);
      return (
        <>
          {now.tomorrow === null ? null : (
            <p className="td-hint">{now.tomorrow ? line : <Bar width="60%" />}</p>
          )}
          {last}
        </>
      );
    }
    if (waiting || now.name === "wait" || now.name === "tomorrow")
      return (
        <span className="td-late">
          <span className="k-btn k-btn--lg td-act-wait k-skeleton" aria-hidden />
        </span>
      );
    const due = now.name === "due";
    const says = due ? NEW_TEXTS.moreDue(now.words) : moreNewWords(now.words, finished);
    const look = "k-btn k-btn--lg k-btn--secondary";
    return (
      <>
        {now.old ? (
          <span className={look}>{says}</span>
        ) : (
          <Link
            to="/lesson"
            search={{ [due ? "due" : "more"]: "1", from: "today" }}
            className={look}
            onClick={onClick}
          >
            {says}
          </Link>
        )}
        <p className="td-hint">
          {due ? NEW_TEXTS.moreDueHint : "They come back in the next days."}
        </p>
      </>
    );
  }
}
