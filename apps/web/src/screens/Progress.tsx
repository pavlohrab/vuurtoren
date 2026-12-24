import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, TrendingUp } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Count, EmptyState, formatNumber as fmt, Skeleton } from "@app/ui";
import { usePracticeOverview } from "./practiceOverview.js";
import { useServices } from "../services/context.js";
import { groupWeeks, streak, type ActivityWeek, type KnownPoint } from "../services/activity.js";
import { PageHeader, SectionHeader } from "../shell/PageHeader.js";
import { pct, relativeTime } from "../format.js";
import type { TextListItem } from "../services/types.js";
import { WordsRoom } from "./words/WordsRoom.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import "./progress.css";
import { OPENED } from "../shell/pages.js";

const WEEKS = 12;
/** The known-words line is drawn from this many known words (below it is a flat line). */
const KNOWN_CHART_MIN = 20;
const DAY_FMT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dayOf = (iso: string) => DAY_FMT.format(new Date(`${iso}T12:00:00`));

/** Coverage of Your texts: analyzed texts weighted by length. Null when nothing is analyzed. */
export function libraryCoverage(texts: readonly TextListItem[]): number | null {
  let words = 0;
  let known = 0;
  for (const t of texts) {
    if (t.coverage === null) continue;
    words += t.wordCount;
    known += t.coverage * t.wordCount;
  }
  return words > 0 ? known / words : null;
}

/** Progress (a tab of Words): your words and your reading over the last weeks, in calm charts. */
export function Progress() {
  const services = useServices();
  const q = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  // The counts may be refetched as the page opens (another screen had them). Those show without
  // a roll, and counts after them (a sync while the page is open) roll: NumberFlow would roll
  // counts that come in the same render that lets them roll.
  const [roll, setRoll] = useState(false);
  const fetched = q.isFetchedAfterMount;
  useEffect(() => {
    if (!fetched) return;
    const frame = requestAnimationFrame(() => setRoll(true));
    return () => cancelAnimationFrame(frame);
  }, [fetched]);
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const coverage = texts.data ? libraryCoverage(texts.data) : null;
  const { from }: { from?: string } = useSearch({ from: "/progress" });
  // Back goes where it was opened from; without that it goes to Today, as Android's Back does.
  const origin = from === "more" || from === "practice" ? from : "today";
  const activity = useQuery({
    queryKey: ["activity", WEEKS * 7],
    queryFn: () => services.activity(WEEKS * 7),
    staleTime: 60_000,
  });
  // Until the first week has anything, the charts would be rows of zeros.
  const s = q.data;
  // Words from Anki count too: they are not on day one with no lesson in the app.
  const dayOne =
    activity.data !== undefined &&
    s !== undefined &&
    s.known + s.learning === 0 &&
    activity.data.every((d) => d.reviews + d.exercises + d.pages + d.added === 0);
  const synced = Boolean(s?.lastSync) || s?.native === true;

  // Nothing synced and nothing read yet: one next step instead of a wall of zeros.
  if (s && !synced && s.known + s.learning === 0) {
    return (
      <div className="page page--list">
        <WordsRoom origin={origin} />
        <PageHeader title="Progress" />
        <EmptyState
          icon={<TrendingUp size={20} />}
          title="Nothing to measure yet"
          description="Read a story and add a few words to see how many Dutch words you know."
          action={
            <Link to="/settings" search={{ section: "words" }} className="k-btn k-btn--primary">
              Set up your words
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="page page--list progress">
      <WordsRoom origin={origin} />
      <PageHeader
        title="Progress"
        lede={
          s?.native
            ? "Based on your cards in Vuurtoren and your reading."
            : s?.lastSync
              ? `Based on your Anki collection, synced ${relativeTime(s.lastSync)}.`
              : "Based on your reading so far. Connect Anki (Cards and new words) to include your decks."
        }
      />
      {q.isPending ? (
        <Skeleton style={{ height: 110, borderRadius: 10 }} />
      ) : s ? (
        // A sync that brings new counts while the page is open rolls them.
        <div className="stat-grid">
          {/* The estimate is only meaningful once there is a collection to read, and words in
              it: below 200 it shows its floor (200), which read as 200 words beside 0 known. */}
          {synced && s.known + s.learning >= 200 ? (
            <Stat value={s.vocabEstimate} label="Estimated vocabulary" animated={roll} />
          ) : null}
          <Stat value={s.known} label="Known words" animated={roll} state="known" />
          <Stat value={s.learning} label="Learning" animated={roll} state="learning" />
          <Stat value={s.unknown} label="New words" animated={roll} state="unknown" />
          {coverage !== null ? (
            <Stat value={pct(coverage)} label="Words you know in your texts" />
          ) : null}
        </div>
      ) : (
        <ErrorNotice
          title="Your word counts could not be loaded."
          error={q.error}
          onRetry={() => void q.refetch()}
        />
      )}
      {s && s.learning > 0 && s.known < s.learning ? (
        <p className="progress-note">
          A word is known when you still remember it three weeks later. Until then it's learning.
        </p>
      ) : null}
      {/* Day one is known only once the word counts are in too. Before that the week would show
          its zeros for a moment and then give way to the line. */}
      {activity.isPending || q.isPending ? (
        <Skeleton style={{ height: 160 }} />
      ) : dayOne ? (
        <p className="progress-note">Your weeks show here after your first lesson.</p>
      ) : (
        <>
          <ThisWeek />
          <div className="progress-charts">
            {/* Known words grow only from three weeks on: the reviews show the work from day one,
            and the known line joins once there are enough known words to draw. */}
            <WeeklyChart kind="reviews" />
            <WeeklyChart kind="exercises" />
            <WeeklyChart kind="pages" />
            {s && s.known >= KNOWN_CHART_MIN ? <KnownChart /> : null}
          </div>
          <PracticeSection />
        </>
      )}
    </div>
  );
}

/**
 * A number; with `state` it opens Words filtered to that state. A number (not text) rolls to its
 * new value when sync brings one while the page is open, never when the page opens.
 */
function Stat({
  value: raw,
  label,
  state,
  animated = true,
}: {
  value: number | string;
  label: string;
  state?: "known" | "learning" | "unknown";
  animated?: boolean;
}) {
  const value = typeof raw === "number" ? <Count value={raw} animated={animated} /> : raw;
  if (state) {
    return (
      <Link to="/words" search={{ state }} state={OPENED} className="stat stat--link">
        <div className="stat-value">{value}</div>
        <div className="stat-label">
          {label} <ArrowRight size={12} aria-hidden />
        </div>
      </Link>
    );
  }
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

/** Chart frame: section header, one line on what it shows, the plot and a table for screen readers. */
function ChartSection({
  id,
  title,
  note,
  children,
  table,
}: {
  id: string;
  title: string;
  note: string;
  children: ReactNode;
  table: { head: [string, string]; rows: [string, string][] } | null;
}) {
  return (
    <section className="progress-chart" aria-labelledby={id}>
      <SectionHeader id={id} title={title} />
      <p className="progress-note">{note}</p>
      {children}
      {table ? (
        // The hiding goes on a wrapper: a table never gets narrower than its cells, so hidden
        // itself it stuck out of the panel and Progress panned sideways on a phone.
        <div className="k-sr">
          <table>
            <caption>{title}</caption>
            <thead>
              <tr>
                <th scope="col">{table.head[0]}</th>
                <th scope="col">{table.head[1]}</th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map(([a, b]) => (
                <tr key={a}>
                  <td>{a}</td>
                  <td>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

/** Known words at the end of each week: one line, the last value labelled. */
function KnownChart() {
  const services = useServices();
  const q = useQuery({
    queryKey: ["progress", "known", WEEKS],
    queryFn: () => services.knownOverTime(WEEKS),
    staleTime: 60_000,
  });
  const points = q.data ?? [];
  return (
    <ChartSection
      id="progress-known-h"
      // What it counts, not a history it isn't: today's known words, by when they came.
      title="Cards added in the last 12 weeks that you know today"
      note={`Words you know today, by the week you added them, over the last ${WEEKS} weeks.`}
      table={
        q.data
          ? {
              head: ["Week ending", "Known words"],
              rows: points.map((p) => [dayOf(p.date), fmt(p.known)]),
            }
          : null
      }
    >
      {q.isPending ? (
        <Skeleton style={{ height: 160 }} />
      ) : q.isError ? (
        <ErrorNotice
          title="The history could not be loaded."
          error={q.error}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <LineChart points={points} />
      )}
    </ChartSection>
  );
}

const H = 100;

function LineChart({ points }: { points: KnownPoint[] }) {
  if (points.length < 2) return null;
  const values = points.map((p) => p.known);
  const max = Math.max(...values);
  const min = Math.min(...values);
  // A flat history sits in the upper part of the plot, not on the floor.
  const lo = Math.max(0, min - Math.max(1, (max - min) * 0.25));
  const span = Math.max(1, max - lo);
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (v: number) => H - ((v - lo) / span) * H * 0.9;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.known)}`).join(" ");
  const last = points.at(-1)!;
  const gained = last.known - points[0]!.known;
  const lastTop = `${(y(last.known) / H) * 100}%`;
  const step = 100 / (points.length - 1);
  return (
    <figure className="pchart" aria-hidden>
      <div className="pchart-plot">
        <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="pchart-svg">
          <path d={`${line} L100,${H} L0,${H} Z`} className="pchart-area" />
          <path d={line} className="pchart-line" vectorEffect="non-scaling-stroke" />
          {points.map((p, i) => (
            <rect
              key={p.date}
              x={Math.max(0, x(i) - step / 2)}
              y={0}
              width={step}
              height={H}
              className="pchart-hit"
            >
              <title>{`${dayOf(p.date)}: ${fmt(p.known)} known`}</title>
            </rect>
          ))}
        </svg>
        <span className="pchart-dot" style={{ top: lastTop }} />
        <span className="pchart-end" style={{ top: lastTop }}>
          {fmt(last.known)}
        </span>
      </div>
      <figcaption className="pchart-axis">
        <span>{dayOf(points[0]!.date)}</span>
        <span>{gained > 0 ? `+${fmt(gained)} in ${WEEKS} weeks` : "No change"}</span>
        <span>Today</span>
      </figcaption>
    </figure>
  );
}

const WEEKLY = {
  pages: {
    title: "Reading per week",
    note: "Pages read, week by week.",
    unit: ["page", "pages"],
    none: "Nothing read yet",
    error: "Your reading could not be loaded.",
  },
  exercises: {
    title: "Practice per week",
    note: "Exercises you answered, week by week.",
    unit: ["exercise", "exercises"],
    none: "No practice yet",
    error: "Your practice could not be loaded.",
  },
  reviews: {
    title: "Reviews per week",
    note: "Cards you answered, week by week.",
    unit: ["review", "reviews"],
    none: "No reviews yet",
    error: "Your reviews could not be loaded.",
  },
} as const;

/** One count per week (pages read, cards reviewed): thin bars, this week labelled. */
function WeeklyChart({ kind }: { kind: keyof typeof WEEKLY }) {
  const services = useServices();
  const q = useQuery({
    queryKey: ["activity", WEEKS * 7],
    queryFn: () => services.activity(WEEKS * 7),
    staleTime: 60_000,
  });
  const weeks = q.data ? groupWeeks(q.data) : [];
  const c = WEEKLY[kind];
  return (
    <ChartSection
      id={`progress-${kind}-h`}
      title={c.title}
      note={c.note}
      table={
        q.data
          ? {
              head: ["Week from", c.unit[1].replace(/^./, (x) => x.toUpperCase())],
              rows: weeks.map((w) => [dayOf(w.start), fmt(w[kind])]),
            }
          : null
      }
    >
      {q.isPending ? (
        <Skeleton style={{ height: 160 }} />
      ) : q.isError ? (
        <ErrorNotice title={c.error} error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <BarChart weeks={weeks} kind={kind} />
      )}
    </ChartSection>
  );
}

function BarChart({ weeks, kind }: { weeks: ActivityWeek[]; kind: keyof typeof WEEKLY }) {
  if (weeks.length === 0) return null;
  const c = WEEKLY[kind];
  const n = (w: ActivityWeek) => w[kind];
  const max = Math.max(1, ...weeks.map(n));
  const total = weeks.reduce((sum, w) => sum + n(w), 0);
  const unit = (v: number) => (v === 1 ? c.unit[0] : c.unit[1]);
  return (
    <figure className="pchart" aria-hidden>
      <div className="pchart-plot pchart-bars">
        {weeks.map((w, i) => (
          <span
            key={w.start}
            className="pchart-bar"
            data-now={i === weeks.length - 1 || undefined}
            title={`Week from ${dayOf(w.start)}: ${n(w)} ${unit(n(w))}`}
          >
            <span style={{ height: `${(n(w) / max) * 100}%` }} />
          </span>
        ))}
      </div>
      <figcaption className="pchart-axis">
        <span>{dayOf(weeks[0]!.start)}</span>
        <span>{total ? `${fmt(total)} ${unit(total)} in ${WEEKS} weeks` : c.none}</span>
        <span>This week · {fmt(n(weeks.at(-1)!))}</span>
      </figcaption>
    </figure>
  );
}

/** The last seven days: what moved, from the first day on. */
function ThisWeek() {
  const services = useServices();
  const q = useQuery({
    queryKey: ["activity", WEEKS * 7],
    queryFn: () => services.activity(WEEKS * 7),
    staleTime: 60_000,
  });
  if (!q.data) return null;
  const week = q.data.slice(-7);
  const sum = (k: "reviews" | "added" | "pages" | "exercises") =>
    week.reduce((n, d) => n + d[k], 0);
  const days = streak(q.data);
  return (
    <section className="k-section progress-section" aria-labelledby="progress-week-h">
      <SectionHeader id="progress-week-h" title="This week" />
      <div className="stat-grid">
        <Stat value={sum("reviews")} label="Cards reviewed" />
        <Stat value={sum("added")} label="Words added" />
        <Stat value={sum("pages")} label="Pages read" />
        <Stat value={sum("exercises")} label="Exercises done" />
        <Stat value={days} label={days === 1 ? "Day in a row" : "Days in a row"} />
      </div>
    </section>
  );
}

const SKILL_LABEL = {
  recognition: "Recognizing the meaning",
  recall: "Recalling the word",
  form: "Word forms",
  gender: "de or het",
  listening: "Listening",
} as const;

/** Practice: what is due and what is learned, the skills in a disclosure. */
function PracticeSection() {
  const p = usePracticeOverview({ live: true }).data;
  if (!p) return null;
  const skills = Object.keys(SKILL_LABEL) as (keyof typeof SKILL_LABEL)[];
  const top = Math.max(1, ...skills.map((k) => p.bySkill[k]));
  return (
    <section className="k-section progress-section" aria-labelledby="progress-practice-h">
      <SectionHeader id="progress-practice-h" title="Practice" />
      <div className="stat-grid">
        <Link to="/practice" className="stat stat--link">
          <div className="stat-value">
            {p.due === undefined ? (
              <span className="k-skeleton" style={{ width: "1.5em" }}>
                {"\u00a0"}
              </span>
            ) : (
              fmt(p.due)
            )}
          </div>
          <div className="stat-label">
            Exercises due <ArrowRight size={12} aria-hidden />
          </div>
        </Link>
        <Stat value={p.learned} label="Learned in practice" />
        {p.lastSession ? <Stat value={relativeTime(p.lastSession)} label="Last practiced" /> : null}
      </div>
      <details className="k-disclosure progress-skills">
        <summary>
          <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
          By skill
        </summary>
        <ul className="k-disclosure-body progress-skill-list">
          {skills.map((k) => (
            <li key={k}>
              <span>{SKILL_LABEL[k]}</span>
              <span className="progress-skill-bar" aria-hidden>
                <span style={{ transform: `scaleX(${p.bySkill[k] / top})` }} />
              </span>
              <span className="progress-skill-n">{fmt(p.bySkill[k])}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
