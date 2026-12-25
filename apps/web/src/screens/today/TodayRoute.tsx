/** Today on a computer: the coast on the sheet, and the goals of the level in a row under it. */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { STOP_NAMES } from "@app/core";
import { CoastMap, type Goal, Goals, Skeleton } from "@app/ui";
import "@app/ui/coast-map.css";
import { atOf, goalsOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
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

/** The goals, each a link to its page. Their room is kept while they load and when they fail. */
export function TodayGoals() {
  const { data, isError } = useRoute();
  return (
    <div className="td-goals">
      {data ? (
        <Goals goals={goalsOf(data.current)} link={(g) => <Link to={PAGE_OF[g.key]} />} />
      ) : (
        <div className="td-goals-wait" aria-hidden="true">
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
