/** The last seven study days at the right of the head, a link to Progress. */
import { type DayMark, studyDayStart, weekMarks } from "@app/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { useServices } from "../../services/context.js";
import type { TodayView } from "../../services/types.js";
import "./weekMarks.css";

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
/** The middle of a day's place in the drawing, which is 140 wide. */
export const middle = (i: number) => 10 + 20 * i;
const arc = (cx: number, r: number) => `M${cx - r},18 A${r},${r} 0 0 1 ${cx + r},18 Z`;

/** A sun for a day that counted, a moon for a free day, an outline, and today's open sun. */
export const SHAPES: Record<DayMark | "today", (cx: number) => string> = {
  counted: (cx) => arc(cx, 8),
  free: (cx) => `M${cx + 1.5},3 A6,6 0 1 0 ${cx + 1.5},15 A8,8 0 0 1 ${cx + 1.5},3 Z`,
  missed: (cx) => arc(cx, 7.5),
  today: (cx) => arc(cx, 7.25),
};

/** A day's mark in words, for a screen reader. A missed day gets only its name. */
export const SAID: Partial<Record<DayMark | "today", string>> = {
  counted: "a day that counts",
  free: "your free day",
  today: "today",
};

export function WeekMarks({ view }: { view: TodayView | null | undefined }): ReactNode {
  const services = useServices();
  const names = useId();
  const { data } = useQuery({
    // By the clock of the read, so that the days and their marks are of the same moment.
    queryKey: ["todayHistory", "week"],
    queryFn: async () => ({
      history: await services.todayHistory(),
      today: studyDayStart(Date.now()),
    }),
    refetchOnMount: "always",
  });

  const marks = new Map(
    Object.entries(data?.history.marks ?? {}).map(([day, m]) => [Number(day), m]),
  );
  // Days before the first one on record are not missed days: their places stay empty. So do
  // the days of a break, on a day back.
  const today = data?.today ?? 0;
  const first = Math.min(today, ...marks.keys());
  const shown = new Set(weekMarks(marks, today, !!view?.plan.away).map((m) => m.day));
  const days = weekMarks(marks, today).map(({ day, mark }) => {
    const here =
      data !== undefined &&
      day >= first &&
      shown.has(day) &&
      (view !== undefined || mark !== "missed");
    const name = here ? WEEKDAY.format(day) : "";
    const says = here ? SAID[mark] : undefined;
    return { day, mark: here ? mark : null, name, said: says ? `${name}, ${says}` : name };
  });
  const run = data?.history.display.kind === "run" ? data.history.display.days : null;

  return (
    <Link
      to="/progress"
      className="td-week"
      aria-label={run === null ? "Open Progress" : `Days in a row: ${run}. Open Progress`}
      aria-describedby={data ? names : undefined}
    >
      <span className="td-week-grid" aria-hidden="true">
        <svg width="140" height="20" viewBox="0 0 140 20" focusable="false">
          <path className="td-week-ground" d="M0,18.5 H140" />
          {days.map(
            ({ day, mark }, i) =>
              mark && <path key={day} data-mark={mark} d={SHAPES[mark](middle(i))} />,
          )}
        </svg>
        {days.map(({ day, name }) => (
          <i key={day}>{name.slice(0, 1)}</i>
        ))}
      </span>
      <span id={names} hidden>
        {days.flatMap((d) => d.said || []).join(", ")}
      </span>
    </Link>
  );
}
