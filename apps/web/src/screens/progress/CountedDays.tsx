/** The days that counted: the run or the month's number, and the month itself. */
import { type DayMark, studyDayStart } from "@app/core";
import { useId, useState } from "react";
import { SectionHead, Skeleton } from "@app/ui";
import { monthCalendar } from "../../services/progressData.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { middle, SHAPES } from "../today/WeekMarks.js";
import { PostcardSheet } from "./PostcardSheet.js";
import { useDays } from "./reads.js";
import "./sections.css";

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long" });
const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
type Mark = DayMark | "today";
const SAID: Partial<Record<Mark, string>> = {
  counted: "a day that counts",
  free: "your free day",
  today: "today",
};

/** A day's sun or moon, cut out of the week's drawing. */
function Sun({ mark }: { mark: Mark }) {
  const x = middle(0);
  const box = mark === "free" ? `${x - 10.3} 2.4 20.6 13.2` : `${x - 9} 9 18 11`;
  return (
    <svg className="ps-sun" width="18" height="11" viewBox={box} aria-hidden="true">
      <path data-mark={mark} d={SHAPES[mark](x)} />
    </svg>
  );
}

export function CountedDays() {
  const id = useId();
  const { data, isError, error, refetch } = useDays();
  const [opened] = useState(() => Date.now());
  const now = data?.now ?? opened;
  const today = new Date(studyDayStart(now));
  // Off, the history has no run: no free day is drawn then.
  const on = data?.current !== undefined;
  const days = monthCalendar(data?.marks ?? {}, now, on);
  const display = data?.display;
  const run = display?.kind === "run";
  const has = (mark: Mark) => days.some((d) => d.mark === mark);
  const title = run ? "Days in a row" : `Days that counted in ${MONTH.format(today)}`;
  const before = MONTH.format(new Date(today.getFullYear(), today.getMonth() - 1, 1));
  if (isError && !data)
    return (
      <section className="ps" data-look="0.5" aria-labelledby={id}>
        <SectionHead id={id} title={title} />
        <ErrorNotice
          title="The history could not be loaded."
          error={error}
          onRetry={() => void refetch()}
        />
      </section>
    );
  return (
    <section
      className="ps ps-days"
      data-look="0.5"
      data-waiting={data ? undefined : ""}
      aria-labelledby={id}
    >
      <SectionHead id={id} title={title} />
      {!data ? (
        <div className="ps-big">
          <Skeleton style={{ width: "3em", height: "1em" }} />
        </div>
      ) : data.display.days > 0 ? (
        <p className="ps-big">
          {data.display.days}
          <small>{data.display.days === 1 ? "day" : "days"}</small>
        </p>
      ) : null}
      <div className="ps-cal ps-letters" aria-hidden="true">
        {LETTERS.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
      <ul className="ps-cal" aria-labelledby={id}>
        {days.map((d) => {
          const isToday = d.inMonth && d.day === today.getDate();
          const mark = data ? d.mark : null;
          const says = [mark && SAID[mark], isToday && mark !== "today" ? SAID.today : null];
          return (
            <li key={`${d.inMonth}${d.day}`} data-today={isToday || undefined}>
              {mark ? <Sun mark={mark} /> : null}
              <small aria-hidden="true">{d.day}</small>
              <span className="k-sr">
                {[`${d.day} ${d.inMonth ? MONTH.format(today) : before}`, ...says]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="ps-key">
        {data && has("counted") ? (
          <span>
            <Sun mark="counted" /> A day that counts
          </span>
        ) : null}
        {data && on && has("counted") ? (
          <span>
            <Sun mark="free" /> Your free day
          </span>
        ) : null}
        <span>
          <Sun mark="today" /> Today
        </span>
      </p>
      <PostcardSheet />
    </section>
  );
}
