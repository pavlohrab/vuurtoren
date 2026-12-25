/** Today on a computer: the coast on the sheet, and the goals of the level in a row under it. */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useEffect } from "react";
import { STOP_NAMES } from "@app/core";
import { CoastMap, type Goal, Goals, Skeleton } from "@app/ui";
import "@app/ui/coast-map.css";
import { atOf, goalsOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { useRoute } from "./useRoute.js";
import "./todayDesk.css";

/** The map is one link to Your route. It fills the right half of the sheet. */
export function TodayCoast() {
  const { data } = useRoute();
  return (
    <Link to="/route" className="td-sea">
      {data ? (
        <CoastMap
          ground
          stops={stopsOf(data).map((s) => ({ ...s, name: STOP_NAMES[s.stop] }))}
          at={atOf(data)}
          end={routeReached(data.state)}
        />
      ) : null}
      <span className="k-link td-sea-go">
        Your route <ArrowRight size={14} aria-hidden />
      </span>
    </Link>
  );
}

const PAGE_OF: Record<Goal["key"], "/words" | "/grammar" | "/library"> = {
  words: "/words",
  Grammar: "/grammar",
  Reading: "/library",
};

/** Set when a goal had a line under its bar at the last look: then its room is kept too. */
const NOTE_KEY = "vuurtoren.today.goalNote";

/** The goals, each a link to its page. Their room is kept while they load and when they fail. */
export function TodayGoals() {
  const { data, isError } = useRoute();
  const goals = data && goalsOf(data.current);
  const note = goals?.some((g) => g.started);
  useEffect(() => {
    if (note !== undefined) writeLocal(NOTE_KEY, note ? "1" : null);
  }, [note]);
  return (
    <div className="td-goals">
      {goals ? (
        <Goals goals={goals} link={(g) => <Link to={PAGE_OF[g.key]} />} />
      ) : (
        <div
          className="td-goals-wait"
          data-note={readLocal(NOTE_KEY) ?? undefined}
          aria-hidden="true"
        >
          {isError
            ? null
            : [0, 1, 2].map((i) => (
                <span key={i}>
                  <Skeleton style={{ width: "50%", height: "14px" }} />
                  <Skeleton style={{ height: "6px" }} />
                </span>
              ))}
        </div>
      )}
    </div>
  );
}
