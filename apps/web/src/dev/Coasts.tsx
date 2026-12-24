/** The coast as a strip and as a map, in the mock's states (`route`, `route-b1`, `route-end`). */
import { useState } from "react";
import { Button, CoastMap, type MapStop, RouteStrip, type StopLook } from "@app/ui";
import "@app/ui/coast-map.css";

const STOPS = [
  { stop: "A1", name: "Westkapelle" },
  { stop: "A2", name: "Scheveningen" },
  { stop: "B1", name: "Egmond aan Zee" },
  { stop: "B2", name: "Terschelling" },
] as const;

const stops = (...looks: StopLook[]): MapStop[] => STOPS.map((s, i) => ({ ...s, look: looks[i]! }));

const STATES = [
  { id: "route", at: 0.62, stops: stops("lit", "next", "later", "later") },
  { id: "route-b1", at: 0.18, stops: stops("lit", "lit", "next", "later") },
  { id: "route-done", at: 0, stops: stops("lit", "lit", "next", "later") },
  { id: "route-end", at: 1, stops: stops("lit", "lit", "lit", "lit"), end: true },
];

export function Coasts() {
  const [plays, setPlays] = useState(0);
  return (
    <section>
      <h2 className="k-section-title">The coast</h2>
      {STATES.map((s) => (
        <div key={s.id} data-coast={s.id} style={{ marginBottom: 16, maxWidth: 560 }}>
          <RouteStrip stops={s.stops} at={s.at} />
          <CoastMap stops={s.stops} at={s.at} end={s.end} />
        </div>
      ))}
      <div data-coast="lighting" style={{ maxWidth: 560 }}>
        <CoastMap
          key={plays}
          stops={stops("lit", "lit", "next", "later")}
          at={0}
          lighting={plays ? "A2" : undefined}
        />
        <Button onClick={() => setPlays(plays + 1)}>Light A2</Button>
      </div>
    </section>
  );
}
