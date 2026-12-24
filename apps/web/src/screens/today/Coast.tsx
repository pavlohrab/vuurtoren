/** Where the level stands: the coast and the goals under it, as one link to Progress. */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Fragment } from "react";
import { RouteStrip, Skeleton } from "@app/ui";
import { goalsOf, stopsOf } from "../../shell/routeGoals.js";
import { useRoute } from "./useRoute.js";

const n = (count: number) => count.toLocaleString("en-US");

/** Bars of the coast's own size. They stay, unseen, when the route fails: nothing moves then. */
function CoastRoom({ failed }: { failed: boolean }) {
  return (
    <div
      className="co-row co-wait"
      aria-hidden="true"
      style={failed ? { visibility: "hidden" } : undefined}
    >
      <Skeleton style={{ height: "96px" }} />
      <span className="co-goals">
        {[0, 1, 2].map((i) => (
          <span key={i}>
            <small>
              <Skeleton style={{ width: "70px", height: "0.72em" }} />
            </small>
            <Skeleton style={{ width: "90px", height: "0.72em" }} />
          </span>
        ))}
      </span>
    </div>
  );
}

export function Coast() {
  const { data, isError } = useRoute();
  if (!data) return <CoastRoom failed={isError} />;
  const goals = goalsOf(data.current);
  // The way along the coast is the mean of what each goal has.
  const part =
    goals.reduce((sum, g) => sum + (g.need ? Math.min(1, g.have / g.need) : 0), 0) / goals.length;
  return (
    <Link to="/progress" className="co-row">
      <RouteStrip stops={stopsOf(data)} at={part} />
      <span className="co-goals" data-two={goals.length === 2 || undefined}>
        {goals.map((g) => (
          <Fragment key={g.name}>
            <span>
              <small>{g.name}</small> {`${n(g.have)} of ${n(g.need)}${g.unit}`}
              {g.started ? (
                <>
                  <span className="co-sep">, </span>
                  <span className="co-more">{g.started} started</span>
                </>
              ) : null}
            </span>{" "}
          </Fragment>
        ))}
        <ArrowRight size={16} aria-hidden />
      </span>{" "}
      <span className="k-sr">Open Progress</span>
    </Link>
  );
}
