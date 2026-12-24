/** Your route: the four lighthouses on the coast, where the learner is and what each stop asks. */
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useState } from "react";
import { routeTimeText, STOP_NAMES, STOPS, type StopLevel } from "@app/core";
import { CoastMap, NoticeLine, PageHead, Skeleton, useMotion } from "@app/ui";
import "@app/ui/coast-map.css";
import { useFeel } from "../../practice/feel.js";
import type { RouteView } from "../../services/types.js";
import { MoveWordsLine } from "../../shell/MoveWordsLine.js";
import { atOf, goalsOf, goesOnFrom, routeReached, stopsOf } from "../../shell/routeGoals.js";
import { UpLink } from "../../shell/UpLink.js";
import { useRoute } from "../today/useRoute.js";
import { GoalsDoneSheet } from "./GoalsDoneSheet.js";
import { useLighting } from "./goalsDone.js";
import { GoOn } from "./GoOn.js";
import { RouteStop } from "./RouteStop.js";
import "./route.css";

/** "2 November", with the year when it is not this one. */
function day(at: number): string {
  const d = new Date(at);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
}

function Stops({ route }: { route: RouteView }) {
  const { state, times } = route;
  // While the question is open its link stays, whatever a sync brings.
  const [asking, setAsking] = useState<StopLevel | null>(null);
  const reached = routeReached(state);
  return (
    <ol className="route-stops" aria-label="Your route">
      {state.stops.map(({ stop, status, reachedAt, goals }, i) => {
        const here = status === "current";
        const done = here && (reachedAt !== null || goals.done);
        const anki = goals.words === null;
        const next = STOPS[i + 1];
        const line =
          status === "skipped"
            ? "You started at a higher level."
            : status === "left"
              ? null
              : status === "open"
                ? "It is open to you now."
                : status === "later"
                  ? `It comes after ${STOPS[i - 1]}.`
                  : reachedAt !== null
                    ? `You reached it on ${day(reachedAt)}.`
                    : "You are on your way here.";
        const timed = here && !done ? times : null;
        const level = timed?.level && timed.level[1] > 0 ? timed.level : null;
        const some =
          timed && [timed.words, timed.grammar, timed.reading].some((t) => t && t[1] > 0);
        // With words in Anki there is no time for the level to put in words.
        const note =
          level && !anki ? routeTimeText(stop, level) : some ? "This is an estimate." : null;
        return (
          <RouteStop
            key={stop}
            stop={stop}
            line={line}
            here={here && !reached}
            action={
              next && (asking === stop || goesOnFrom(route) === stop) ? (
                <GoOn
                  from={stop}
                  to={next}
                  icon={<ArrowRight size={14} aria-hidden />}
                  onAsk={setAsking}
                />
              ) : null
            }
            goals={status === "left" || timed ? goalsOf(goals) : []}
            times={timed}
            note={note}
          >
            {here && anki ? <MoveWordsLine /> : null}
          </RouteStop>
        );
      })}
    </ol>
  );
}

export function RoutePage() {
  const q = useRoute();
  const movement = useFeel().movement;
  const route = q.data;
  const { lighting, waits } = useLighting(route, useMotion(movement));
  const end = route ? routeReached(route.state) : false;
  return (
    <div className="page route" data-look="0.5">
      <PageHead
        title="Your route"
        line={
          end
            ? "You reached B2."
            : "Your route has four lighthouses on the Dutch coast, from A1 to B2."
        }
        back={
          <UpLink to="/progress">
            <ArrowLeft size={16} aria-hidden /> Progress
          </UpLink>
        }
      />
      {route ? (
        <div className="route-cols">
          <div className="route-map" role="img" aria-label="Your route along the coast">
            <CoastMap
              stops={stopsOf(route).map((s) => ({
                ...s,
                name: STOP_NAMES[s.stop],
                look: s.stop === waits ? "past" : s.look,
              }))}
              at={atOf(route)}
              end={end}
              lighting={lighting}
              movement={movement}
            />
          </div>
          <Stops route={route} />
        </div>
      ) : q.isError ? (
        <NoticeLine tone="problem" action={{ label: "Try again", onAct: () => void q.refetch() }}>
          Your route could not be loaded.
        </NoticeLine>
      ) : (
        <div className="route-cols" aria-hidden="true">
          <Skeleton className="route-wait-map" />
          <Skeleton className="route-wait-stops" />
        </div>
      )}
      <GoalsDoneSheet route={route} ready />
    </div>
  );
}
