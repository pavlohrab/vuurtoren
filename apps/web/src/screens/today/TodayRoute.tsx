/** Today on a computer: the coast on the sheet, and the goals of the level in a row under it. */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useEffect } from "react";
import { STOP_NAMES } from "@app/core";
import { CoastMap, type Goal, Goals, NoticeLine } from "@app/ui";
import "@app/ui/coast-map.css";
import { atOf, goalsOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { NEW_TEXTS } from "../../texts050.js";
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

const linkOf = (g: Goal) => <Link to={PAGE_OF[g.key]} />;

/** Set when a goal had a line under its bar at the last look: then its room is kept too. */
const NOTE_KEY = "vuurtoren.today.goalNote";

/** The goals, each a link to its page. Bars and the line of a failed read are as high as they are. */
export function TodayGoals() {
  const { data, isError, refetch } = useRoute();
  const goals = data && goalsOf(data.current);
  const note = goals?.some((g) => g.started);
  useEffect(() => {
    if (note !== undefined) writeLocal(NOTE_KEY, note ? "1" : null);
  }, [note]);
  return (
    <div className="td-goals">
      {goals ? (
        <Goals goals={goals} link={linkOf} />
      ) : isError ? (
        <NoticeLine tone="problem" action={{ label: "Try again", onAct: () => void refetch() }}>
          {NEW_TEXTS.goalsFailed}
        </NoticeLine>
      ) : (
        <Goals waiting={readLocal(NOTE_KEY) ? "note" : true} link={linkOf} />
      )}
    </div>
  );
}
