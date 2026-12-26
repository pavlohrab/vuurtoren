/** Today on a computer: the goals of the level in a row under the sheet. */
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { type Goal, Goals, NoticeLine } from "@app/ui";
import { retryToHeading } from "../../shell/focusHeading.js";
import { goalsOf } from "../../shell/routeGoals.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { NEW_TEXTS } from "../../texts050.js";
import { useRoute } from "./useRoute.js";
import "./todayDesk.css";

/** The page of each goal, on a computer: the words have their picture there. */
export const PAGE_OF: Record<Goal["key"], "/words/map" | "/grammar" | "/library"> = {
  words: "/words/map",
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
        <NoticeLine
          tone="problem"
          action={{ label: "Try again", onAct: () => retryToHeading(refetch) }}
        >
          {NEW_TEXTS.goalsFailed}
        </NoticeLine>
      ) : (
        <Goals waiting={readLocal(NOTE_KEY) ? "note" : true} link={linkOf} />
      )}
    </div>
  );
}
