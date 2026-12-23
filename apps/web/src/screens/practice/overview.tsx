/** What is ready now and what comes later: the numbers Practice and a lesson's end both say. */
import { useQuery } from "@tanstack/react-query";
import { nextStudyDayStart, type Skill } from "@app/core";
import { plural } from "../../format.js";
import { useServices } from "../../services/context.js";
import type { PracticeOverview } from "../../services/types.js";

export function dueFor(overview: PracticeOverview | undefined, skills: Skill[]): number {
  const bySkill = overview?.dueBySkill;
  return bySkill ? skills.reduce((n, skill) => n + (bySkill[skill] ?? 0), 0) : (overview?.due ?? 0);
}

export function practiceForecast(overview: PracticeOverview, head?: string): string {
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
  overview: PracticeOverview;
  done?: boolean;
}) {
  const shown: PracticeOverview = { ...overview };
  if (done) delete shown.tomorrow;
  const later = practiceForecast(shown, "");
  if (!later) return null;
  return <p className="k-hint practice-note">{later}</p>;
}

export function usePracticeOverview() {
  const services = useServices();
  return useQuery({
    queryKey: ["practice", "overview"],
    queryFn: () => services.practiceOverview(),
    refetchInterval: ({ state }) => {
      if (!state.data) return false;
      const now = Date.now();
      const next = Math.min(state.data.nextDueAt ?? Infinity, nextStudyDayStart(now));
      return Math.max(1000, next - now + 100);
    },
  });
}
