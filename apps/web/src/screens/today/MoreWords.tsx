/** More words after the day's list: those that are due, then new ones, then tomorrow's number. */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { NEW_TEXTS } from "../../texts050.js";
import { moreNewWords, tomorrowLine } from "../../todayText.js";
import { Bar } from "./PlateRows.js";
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
    return (
      <>
        <Link
          to="/lesson"
          search={{ [due ? "due" : "more"]: "1", from: "today" }}
          className="k-btn k-btn--lg k-btn--secondary"
        >
          {due ? NEW_TEXTS.moreDue(now.words) : moreNewWords(now.words, finished)}
        </Link>
        <p className="td-hint">
          {due ? NEW_TEXTS.moreDueHint : "They come back in the next days."}
        </p>
      </>
    );
  }
}
