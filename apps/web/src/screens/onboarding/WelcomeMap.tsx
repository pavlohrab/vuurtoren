/**
 * The coast beside the first questions on a computer. It stands where the intro's last picture had
 * it and stays there from step to step. You stand at the level that was chosen, as on Your route.
 */
import { useQuery } from "@tanstack/react-query";
import { MINUTES_DEFAULT, STOP_NAMES, STOPS, type StopLevel } from "@app/core";
import { CoastMap } from "@app/ui";
import "@app/ui/coast-map.css";
import { goalMonths, minutesStart } from "../../minutesText.js";
import { useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { atOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
import type { Draft } from "./unfinished.js";

/** The route of a learner who starts at `level` and has done nothing yet. */
const startsAt = (level: StopLevel) => {
  const here = STOPS.indexOf(level);
  return {
    stops: STOPS.map((stop, i) => ({
      stop,
      look: i < here ? ("past" as const) : i === here ? ("next" as const) : ("later" as const),
    })),
    at: 0,
    end: false,
  };
};

export function WelcomeMap({
  draft,
  fromReviews,
  joined,
}: {
  draft: Draft;
  /** The level that the reviews from Anki say. */
  fromReviews: StopLevel | undefined;
  /** The words of another device are here, and so is its route. */
  joined: boolean;
}) {
  const services = useServices();
  const route = useQuery({
    queryKey: ["route", "joined"],
    queryFn: () => services.route(),
    enabled: joined,
  }).data;
  const level = draft.level ?? (draft.estimate?.band as StopLevel) ?? fromReviews ?? "A1";
  const map =
    joined && route
      ? { stops: stopsOf(route), at: atOf(route), end: routeReached(route.state) }
      : startsAt(level);
  const months =
    draft.step === "minutes"
      ? goalMonths(minutesStart(level), draft.minutes ?? MINUTES_DEFAULT)
      : {};
  return (
    <div className="ob-map">
      <CoastMap
        ground
        beams
        glide
        stops={map.stops.map((s) => ({ ...s, name: STOP_NAMES[s.stop], note: months[s.stop] }))}
        at={map.at}
        end={map.end}
        movement={useFeel().movement}
      />
    </div>
  );
}
