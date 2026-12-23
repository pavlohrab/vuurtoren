/** What is ready now and what comes later: the numbers Practice and a lesson's end both say. */
import type { ReactNode } from "react";
import type { Skill } from "@app/core";
import { plural } from "../../format.js";
import type { CountedOverview } from "../../services/types.js";

export const sumOf = (bySkill: Partial<Record<Skill, number>>, skills: Skill[]) =>
  skills.reduce((n, skill) => n + (bySkill[skill] ?? 0), 0);

/** Exercises in the lesson of due words; undefined until it is counted. */
export function dueFor(overview: CountedOverview | undefined, skills: Skill[]): number | undefined {
  if (overview?.due === undefined) return undefined;
  return overview.dueBySkill ? sumOf(overview.dueBySkill, skills) : overview.due;
}
/** Is there a lesson of due words? Before it is counted: is anything due? */
export function hasDue(overview: CountedOverview | undefined, skills: Skill[]): boolean {
  return (dueFor(overview, skills) ?? sumOf(overview?.waitingBySkill ?? {}, skills)) > 0;
}

/** The place of a line that is still being counted, so nothing below it moves when it comes. */
export function Place({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" style={{ visibility: "hidden" }}>
      {children}
    </span>
  );
}
/** The place of a number that is still being counted. */
export function NumberPlace() {
  return (
    <span className="k-skeleton" style={{ width: "6rem" }} aria-hidden>
      {"\u00a0"}
    </span>
  );
}

export function practiceForecast(overview: CountedOverview, head?: string): string {
  const today =
    head ?? (overview.due ? `${plural(overview.due, "exercise")} ready` : "No exercises ready");
  const only = head === "";
  const later = overview.laterToday
    ? ` · ${plural(overview.laterToday, "exercise")} later today`
    : "";
  const tomorrow =
    overview.tomorrow === undefined ? "" : ` · ${plural(overview.tomorrow, "exercise")} tomorrow`;
  return only ? `${later}${tomorrow}`.replace(/^ · /, "") : `${today}${later}${tomorrow}`;
}

/** Before starting: what comes later. The card above says today's count, and the Done card says
 * tomorrow's, so `done` drops it here. */
export function PracticeToday({
  overview,
  done = false,
}: {
  overview: CountedOverview;
  done?: boolean;
}) {
  const shown: CountedOverview = { ...overview };
  if (done) delete shown.tomorrow;
  const waits = !done && overview.counting && overview.tomorrow === undefined;
  const later = waits ? <Place>10 exercises tomorrow</Place> : practiceForecast(shown, "");
  if (!later) return null;
  return <p className="k-hint practice-note">{later}</p>;
}
