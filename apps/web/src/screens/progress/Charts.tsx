/** The charts of Progress: the last twelve weeks, and the cards added in them that you know. */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useState, type CSSProperties } from "react";
import { countText, formatNumber as fmt, SectionHead, Skeleton, useMotion } from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import type { ActivityWeek, KnownPoint } from "../../services/activity.js";
import { useServices } from "../../services/context.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { ChartTable, dayOf, KNOWN_CHART_MIN } from "./shared.js";
import "./charts.css";

const FIRST_WEEK = "Your first week shows here as you study.";

const WEEKLY = {
  reviews: {
    title: "Reviews per week",
    head: "Reviews",
    unit: ["card", "cards"],
    none: "No reviews yet",
    error: "Your reviews could not be loaded.",
  },
  exercises: {
    title: "Practice per week",
    head: "Exercises",
    unit: ["exercise", "exercises"],
    none: "No practice yet",
    error: "Your practice could not be loaded.",
  },
  pages: {
    title: "Reading per week",
    head: "Pages",
    unit: ["page", "pages"],
    none: "Nothing read yet",
    error: "Your reading could not be loaded.",
  },
} as const;

type Kind = keyof typeof WEEKLY;

/** The bars have grown once since the app was opened. */
let grown = false;

/** "Each week": reviews (not with words in Anki), practice and reading, from Monday to Sunday. */
export function WeekCharts({
  firstDay,
  native,
  wait = false,
}: {
  firstDay: boolean;
  native: boolean;
  /** It is not known yet whether this is the first day: no week is drawn before. */
  wait?: boolean;
}) {
  const services = useServices();
  // One query for the three, asked here: a chart that asked by itself when it appeared would ask
  // again after every failure.
  const q = useQuery({
    queryKey: ["activity", "weeks"],
    queryFn: () => services.activityWeeks(),
    staleTime: 60_000,
    enabled: !firstDay,
  });
  const moves = useMotion(useFeel().movement);
  const [first] = useState(() => !grown);
  const grow = first && moves;
  const drawn = !firstDay && q.data !== undefined;
  useEffect(() => {
    if (drawn) grown = true;
  }, [drawn]);
  const kinds: Kind[] = native ? ["reviews", "exercises", "pages"] : ["exercises", "pages"];
  return (
    <section className="k-section" aria-labelledby="progress-each-week-h">
      <SectionHead id="progress-each-week-h" title="Each week" />
      {firstDay ? <p className="wchart-none">{FIRST_WEEK}</p> : null}
      <div className="wcharts">
        {kinds.map((kind) =>
          firstDay ? (
            <div key={kind} className="wchart wchart--empty">
              <h3 className="wchart-t">{WEEKLY[kind].title}</h3>
              <div className="wchart-bars" aria-hidden />
            </div>
          ) : (
            <WeeklyChart key={kind} kind={kind} q={q} grow={grow} wait={wait} />
          ),
        )}
      </div>
    </section>
  );
}

function WeeklyChart({
  kind,
  q,
  grow,
  wait,
}: {
  wait: boolean;
  kind: Kind;
  q: UseQueryResult<ActivityWeek[]>;
  grow: boolean;
}) {
  const c = WEEKLY[kind];
  return (
    <div className="wchart">
      <h3 className="wchart-t">{c.title}</h3>
      {q.data && !wait ? (
        <Bars kind={kind} weeks={q.data} grow={grow} />
      ) : q.isError ? (
        <ErrorNotice title={c.error} error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <Skeleton style={{ height: 110 }} />
      )}
    </div>
  );
}

function Bars({ kind, weeks, grow }: { kind: Kind; weeks: ActivityWeek[]; grow: boolean }) {
  if (weeks.length === 0) return null;
  const c = WEEKLY[kind];
  const max = Math.max(1, ...weeks.map((w) => w[kind]));
  const total = weeks.reduce((sum, w) => sum + w[kind], 0);
  return (
    <>
      <ChartTable
        title={c.title}
        table={{
          head: ["Week from", c.head],
          rows: weeks.map((w, i) => [
            i === weeks.length - 1 ? `${dayOf(w.start)}, this week so far` : dayOf(w.start),
            fmt(w[kind]),
          ]),
        }}
      />
      <div className="wchart-bars" data-grow={grow || undefined} aria-hidden>
        {weeks.map((w, i) => (
          <span
            key={w.start}
            className="wchart-bar"
            data-now={i === weeks.length - 1 || undefined}
            data-zero={w[kind] === 0 || undefined}
            title={`Week from ${dayOf(w.start)}: ${countText(w[kind], c.unit[0], c.unit[1])}`}
          >
            <i style={{ "--h": w[kind] / max } as CSSProperties} />
          </span>
        ))}
      </div>
      <p className="wchart-x" aria-hidden>
        <span>{dayOf(weeks[0]!.start)}</span>
        <span>{total ? `${fmt(total)} in ${weeks.length} weeks` : c.none}</span>
        <span>This week so far: {fmt(weeks.at(-1)![kind])}</span>
      </p>
    </>
  );
}

const ADDED = "Cards added in the last 12 weeks that you know today";

/**
 * The line of the cards added that the learner knows today, from 20 known words. Empty on the
 * first day. The page leaves it out with words in Anki.
 */
export function AddedChart({
  firstDay,
  known,
  learner,
}: {
  firstDay: boolean;
  known: number;
  /** Set when the number of known words could not be read. */
  learner?: { error: unknown; retry: () => void } | undefined;
}) {
  const services = useServices();
  const shown = !firstDay && known >= KNOWN_CHART_MIN;
  const q = useQuery({
    queryKey: ["activity", "added"],
    queryFn: () => services.addedOverTime(),
    staleTime: 60_000,
    enabled: shown,
  });
  if (!firstDay && !shown && !learner) return null;
  return (
    <div className={firstDay ? "wchart wchart--empty" : "wchart"}>
      <h3 className="wchart-t">{ADDED}</h3>
      {firstDay ? (
        <>
          <p className="wchart-none">{FIRST_WEEK}</p>
          <div className="wchart-bars" aria-hidden />
        </>
      ) : q.data ? (
        <Line points={q.data} />
      ) : learner || q.isError ? (
        <ErrorNotice
          title="The history could not be loaded."
          error={learner ? learner.error : q.error}
          onRetry={learner ? learner.retry : () => void q.refetch()}
        />
      ) : (
        <Skeleton style={{ height: 118 }} />
      )}
    </div>
  );
}

/** The plot of the line, in the units of its `viewBox`. The top keeps room for the stroke. */
const W = 300;
const H = 96;
const RISE = 86;

function Line({ points }: { points: KnownPoint[] }) {
  if (points.length < 2) return null;
  const max = Math.max(1, ...points.map((p) => p.known));
  // Each point stands by its date: the running week is as wide as its days.
  const since = (p: KnownPoint) => Date.parse(p.date) - Date.parse(points[0]!.date);
  const span = since(points.at(-1)!);
  const xs = points.map((p) => (since(p) * W) / span);
  const line = points
    .map((p, i) => `${i ? "L" : "M"}${xs[i]},${H - (p.known / max) * RISE}`)
    .join("");
  return (
    <>
      <ChartTable
        title={ADDED}
        table={{
          head: ["Week ending", "Known words"],
          // The first point is the 0 the line starts from, and ends no week.
          rows: points.slice(1).map((p) => [dayOf(p.date), fmt(p.known)]),
        }}
      />
      <svg className="wchart-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <path className="wchart-area" d={`${line}L${W},${H}Z`} />
        <path className="wchart-line" d={line} vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => {
          // From halfway to the point before to halfway to the one after.
          const from = (xs[Math.max(0, i - 1)]! + xs[i]!) / 2;
          const to = (xs[i]! + xs[Math.min(xs.length - 1, i + 1)]!) / 2;
          return (
            <rect key={p.date} className="wchart-hit" x={from} width={to - from} height={H}>
              <title>{`${dayOf(p.date)}: ${fmt(p.known)} known`}</title>
            </rect>
          );
        })}
      </svg>
      <p className="wchart-x" aria-hidden>
        <span>{dayOf(points[0]!.date)}</span>
        <span>Today: {fmt(points.at(-1)!.known)}</span>
      </p>
    </>
  );
}
