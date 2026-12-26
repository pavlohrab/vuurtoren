/** The coast as a strip and as a map, in the mock's states (`route`, `route-b1`, `route-end`). */
import { useState } from "react";
import type { StopLevel } from "@app/core";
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

const PLACES = [
  { id: "a1", label: "To A1", stops: stops("next", "later", "later", "later") },
  { id: "a2", label: "To A2", stops: stops("lit", "next", "later", "later") },
  { id: "b1", label: "To B1", stops: stops("lit", "lit", "next", "later") },
  { id: "b2", label: "To B2", stops: stops("lit", "lit", "lit", "next") },
  { id: "end", label: "The end", stops: stops("lit", "lit", "lit", "lit"), end: true },
];
/** The boxes of the mock at 1440 x 900. */
const SIZES = [
  { id: "today", width: 521, height: 438 },
  { id: "progress", width: 640, height: 538 },
  { id: "route", width: 664, height: 848 },
];

/** The map as the ground of Today, Progress and Your route on a computer. */
function Grounds() {
  const [place, setPlace] = useState(PLACES[1]!);
  const [at, setAt] = useState(0.62);
  const [open, setOpen] = useState<StopLevel>("A2");
  return (
    <div data-coast="grounds" style={{ marginTop: 32 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {PLACES.map((p) => (
          <Button
            key={p.id}
            variant={p === place ? "primary" : "secondary"}
            onClick={() => setPlace(p)}
          >
            {p.label}
          </Button>
        ))}
        <input
          type="range"
          aria-label="How far to the next stop"
          min={0}
          max={1}
          step={0.01}
          value={at}
          onChange={(e) => setAt(Number(e.target.value))}
        />
      </div>
      {SIZES.map(({ id, ...size }) => (
        <div
          key={id}
          data-ground={id}
          style={{
            ...size,
            marginTop: 24,
            background: "var(--sheet)",
            resize: "both",
            overflow: "hidden",
          }}
        >
          <CoastMap
            ground
            stops={place.stops}
            at={at}
            end={place.end}
            {...(id === "route" ? { beams: true, open, onStop: setOpen } : {})}
          />
        </div>
      ))}
    </div>
  );
}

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
      <Grounds />
    </section>
  );
}
