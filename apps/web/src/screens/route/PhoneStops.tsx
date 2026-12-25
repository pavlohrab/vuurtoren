/** The stops under the map on a phone, all in view. */
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import type { StopLevel } from "@app/core";
import type { RouteView } from "../../services/types.js";
import { MoveWordsLine } from "../../shell/MoveWordsLine.js";
import { goalsOf } from "../../shell/routeGoals.js";
import { GoOn } from "./GoOn.js";
import { RouteStop } from "./RouteStop.js";
import { factsOf } from "./stopFacts.js";

export function PhoneStops({ route }: { route: RouteView }) {
  const [asking, setAsking] = useState<StopLevel | null>(null);
  return (
    <ol className="route-stops" aria-label="Your route">
      {factsOf(route, asking).map(
        ({ stop, status, goals, here, anki, line, times, note, onTo }) => (
          <RouteStop
            key={stop}
            stop={stop}
            line={line}
            here={here}
            action={
              onTo ? (
                <GoOn
                  from={stop}
                  to={onTo}
                  icon={<ArrowRight size={14} aria-hidden />}
                  onAsk={setAsking}
                />
              ) : null
            }
            goals={status === "left" || times ? goalsOf(goals) : []}
            times={times}
            note={note}
          >
            {status === "current" && anki ? <MoveWordsLine /> : null}
          </RouteStop>
        ),
      )}
    </ol>
  );
}
