/** Your route: the four lighthouses on the coast, where the learner is and what each stop asks. */
import { ArrowLeft } from "lucide-react";
import { useContext } from "react";
import { STOP_NAMES } from "@app/core";
import {
  CoastMap,
  ComputerFrameContext,
  NoticeLine,
  PageSheet,
  Skeleton,
  useMotion,
} from "@app/ui";
import "@app/ui/coast-map.css";
import { useFeel } from "../../practice/feel.js";
import { retryToHeading } from "../../shell/focusHeading.js";
import { atOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
import { UpLink } from "../../shell/UpLink.js";
import { useRouteTimes } from "../today/useRoute.js";
import { GoalsDoneSheet } from "./GoalsDoneSheet.js";
import { useLighting } from "./goalsDone.js";
import { PhoneStops } from "./PhoneStops.js";
import { OpenStops, OpenStopsWait, useOpenStop } from "./OpenStops.js";
import { RouteMap } from "./RouteMap.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import "./route.css";

export function RoutePage() {
  const desk = useContext(ComputerFrameContext);
  const q = useRouteTimes();
  const movement = useFeel().movement;
  const route = q.data;
  const { lighting, waits } = useLighting(route, useMotion(movement));
  const end = route ? routeReached(route.state) : false;
  const stops = useOpenStop(route);
  const map = route && {
    stops: stopsOf(route).map((s) => ({
      ...s,
      name: STOP_NAMES[s.stop],
      look: s.stop === waits ? ("past" as const) : s.look,
    })),
    at: atOf(route),
    end,
    lighting,
    movement,
  };
  return (
    <div className="page route" data-look="0.5">
      <PageSheet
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
        notice={
          route || !q.isError ? null : desk ? (
            <ErrorNotice
              title="Your route could not be loaded."
              error={q.error}
              onRetry={() => retryToHeading(q.refetch)}
            />
          ) : (
            <NoticeLine
              tone="problem"
              action={{
                label: "Try again",
                onAct: () => void q.refetch(),
              }}
            >
              Your route could not be loaded.
            </NoticeLine>
          )
        }
        waiting={q.isPending && <OpenStopsWait />}
        next={route ? <OpenStops route={route} timing={q.isPlaceholderData} {...stops} /> : null}
        // Without the map its half is kept, so the bars and the line stand where the stops will.
        aside={
          map ? (
            <RouteMap {...map} open={stops.open} onStop={stops.fromMap} />
          ) : (
            <div className="rt-map" />
          )
        }
      >
        {desk ? null : route && map ? (
          <div className="route-cols">
            <div className="route-map" role="img" aria-label="Your route along the coast">
              <CoastMap {...map} />
            </div>
            <PhoneStops route={route} timing={q.isPlaceholderData} />
          </div>
        ) : q.isError ? null : (
          <div className="route-cols" aria-hidden="true">
            <Skeleton className="route-wait-map" />
            <Skeleton className="route-wait-stops" />
          </div>
        )}
      </PageSheet>
      <GoalsDoneSheet route={route} ready />
    </div>
  );
}
