/** Every word of the level is started: the way on to the next one, asked before it is done. */
import { useState } from "react";
import { STOPS, type StopLevel } from "@app/core";
import type { RouteView } from "../../services/types.js";
import { GoOn } from "../route/GoOn.js";
import { useRoute } from "./useRoute.js";
import "./coast.css";

/** The learner's level when its word list is used up, else null. */
export function levelUsedUp(route: RouteView): StopLevel | null {
  return route.listUsedUp ? route.state.place : null;
}

export function NextLevel() {
  const { data } = useRoute();
  // While the question is open its link stays, whatever a sync brings.
  const [asking, setAsking] = useState<StopLevel | null>(null);
  const level = asking ?? (data ? levelUsedUp(data) : null);
  const next = level && STOPS[STOPS.indexOf(level) + 1];
  if (!data || !level || !next) return null;
  return (
    <p className="co-next">
      {data.current.words ? <span>You have started every {level} word.</span> : null}{" "}
      <GoOn from={level} to={next} className="co-go" onAsk={setAsking} />
    </p>
  );
}
