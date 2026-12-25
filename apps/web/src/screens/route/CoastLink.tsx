/** The coast on the sheet of Today and Progress, on a computer: one link to Your route. */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { STOP_NAMES } from "@app/core";
import { CoastMap } from "@app/ui";
import "@app/ui/coast-map.css";
import { atOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
import { useRoute } from "../today/useRoute.js";
import "./coastLink.css";

/** For `aside` of `PageSheet`: it fills the right half of the sheet. */
export function CoastLink() {
  const { data } = useRoute();
  return (
    <Link to="/route" className="rt-sea">
      {data ? (
        <CoastMap
          ground
          stops={stopsOf(data).map((s) => ({ ...s, name: STOP_NAMES[s.stop] }))}
          at={atOf(data)}
          end={routeReached(data.state)}
        />
      ) : null}
      <span className="k-link rt-sea-go">
        Your route <ArrowRight size={14} aria-hidden />
      </span>
    </Link>
  );
}
