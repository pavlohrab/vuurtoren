/** More words after the day's list: those that are due, then new ones, then tomorrow's number. */
import { Link } from "@tanstack/react-router";
import { NEW_TEXTS } from "../../texts050.js";
import { moreNewWords, tomorrowLine } from "../../todayText.js";
import { Bar } from "./PlateRows.js";
import { useFirstWeek, useMoreToday } from "./useMoreToday.js";

/** `finished` is false on a day that had nothing to do. */
export function MoreWords({ finished }: { finished: boolean }) {
  const { now } = useMoreToday();
  const firstWeek = useFirstWeek();
  return <div className="td-more">{part()}</div>;

  function part() {
    if (now.name === "tomorrow") {
      if (now.tomorrow === null) return null;
      const line = now.tomorrow && tomorrowLine(now.tomorrow, firstWeek);
      return <p className="td-hint">{now.tomorrow ? line : <Bar width="60%" />}</p>;
    }
    if (now.name === "wait")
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
