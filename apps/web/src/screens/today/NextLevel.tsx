/** The way on to the next level under the card of the day, asked before it is done. */
import { useState } from "react";
import { STOPS, type StopLevel } from "@app/core";
import { goesOnFrom } from "../../shell/routeGoals.js";
import { GoOn } from "../route/GoOn.js";
import { useRoute } from "./useRoute.js";
import "./coast.css";

export function NextLevel() {
  const { data } = useRoute();
  // While the question is open its link stays, whatever a sync brings.
  const [asking, setAsking] = useState<StopLevel | null>(null);
  const level = asking ?? (data ? goesOnFrom(data) : null);
  const next = level && STOPS[STOPS.indexOf(level) + 1];
  if (!data || !level || !next) return null;
  return (
    <p className="co-next">
      {data.listUsedUp && data.current.words ? (
        <span>You have started every {level} word.</span>
      ) : null}{" "}
      <GoOn from={level} to={next} className="co-go" onAsk={setAsking} />
    </p>
  );
}
