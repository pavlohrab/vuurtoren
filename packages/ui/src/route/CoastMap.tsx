/**
 * The coast as a map (the mock's `coastMap`), for the page Your route. Its shapes are worked out
 * beforehand (coast.ts). It is not read aloud: the rows beside it say the same. The page that shows
 * it loads `@app/ui/coast-map.css`.
 */
import type { StopLevel } from "@app/core";
import { type CSSProperties, useId, useLayoutEffect, useRef, useState } from "react";
import { useMotion } from "../motion.js";
import * as coast from "./coast.js";
import { type StopLook, Tower } from "./RouteStrip.js";

export interface MapStop {
  stop: StopLevel;
  name: string;
  look: StopLook;
}

const TOTAL = coast.LEGS.reduce((sum, leg) => sum + leg[8]!, 0);
const before = (legs: number) => coast.LEGS.slice(0, legs).reduce((sum, leg) => sum + leg[8]!, 0);

/** The point of the sea lane this far along it. */
function onLane(far: number) {
  let left = far;
  let i = 0;
  while (i < coast.LEGS.length - 1 && left > coast.LEGS[i]![8]!) left -= coast.LEGS[i++]![8]!;
  const p = coast.LEGS[i]!;
  const t = Math.min(1, left / p[8]!);
  const u = 1 - t;
  const along = (n: number) =>
    u * u * u * p[n]! +
    3 * u * u * t * p[n + 2]! +
    3 * u * t * t * p[n + 4]! +
    t * t * t * p[n + 6]!;
  return { cx: along(0).toFixed(1), cy: along(1).toFixed(1) };
}

/** The two cones of a lit lantern. */
function Beams({ x, y }: { x: number; y: number }) {
  const w = coast.TOWER;
  return (
    <>
      <path
        className="cm-beam cm-beam--west"
        d={`M${x + 2} ${y}L${x - w * 2.6} ${y - w * 0.75}V${y + w * 0.75}Z`}
      />
      <path
        className="cm-beam cm-beam--east"
        d={`M${x - 2} ${y}L${x + w * 1.6} ${y - w * 0.5}V${y + w * 0.5}Z`}
      />
    </>
  );
}

/**
 * `at` is how far the learner is from the last lit stop to the next, 0 to 1. `end` is the route's
 * end. `lighting` is the stop whose lighthouse lights now; `movement={false}` is the Movement
 * setting off.
 */
export function CoastMap({
  stops,
  at,
  end,
  lighting,
  movement,
}: {
  stops: readonly MapStop[];
  at: number;
  end?: boolean | undefined;
  lighting?: StopLevel | undefined;
  movement?: boolean | undefined;
}) {
  const moves = useMotion(movement);
  const shore = useId();
  const next = stops.findIndex((s) => s.look === "next");
  const from = before(next > 0 ? coast.STOP_AT[next - 1]! : 0);
  const done = end || next < 0 ? TOTAL : from + (before(coast.STOP_AT[next]!) - from) * at;
  const you = end || next < 0 ? null : onLane(done);
  // 12 px of the screen at any width the map is drawn at.
  const ref = useRef<SVGSVGElement>(null);
  const [unit, setUnit] = useState(1);
  useLayoutEffect(() => {
    const svg = ref.current!;
    const measure = () => {
      // Without the border, which is 2 px on each side.
      const drawn = svg.getBoundingClientRect().width - 4;
      setUnit(drawn > 0 ? coast.WIDTH / drawn : 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(svg);
    return () => seen.disconnect();
  }, []);
  const top = end ? +(12 * unit).toFixed(1) : 0;
  const ring = Math.max(2.6, coast.WIDTH / 150);
  return (
    <div className="cm-box">
      <svg
        ref={ref}
        className="cm-map"
        viewBox={`0 ${top && -top} ${coast.WIDTH} ${coast.HEIGHT + top}`}
        width={coast.WIDTH}
        height={coast.HEIGHT + top}
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <path id={shore} d={coast.LAND + coast.ABROAD} />
        </defs>
        <path className="cm-sea" d={coast.SEA} />
        {/* The lines in the sea that follow the shore: a wide line with the sea drawn over it. */}
        {[6, 5, 4, 3, 2, 1].map((i) => (
          <g key={i} style={{ "--i": i } as CSSProperties}>
            <use
              href={`#${shore}`}
              className="cm-ring"
              style={{ opacity: (0.95 - i * 0.12).toFixed(2) }}
              strokeWidth={(2 * i * ring + 0.9).toFixed(1)}
            />
            <use
              href={`#${shore}`}
              className="cm-sea-st"
              strokeWidth={(2 * i * ring - 0.9).toFixed(1)}
            />
          </g>
        ))}
        <path className="cm-land" d={coast.LAND} />
        <path className="cm-abroad" d={coast.ABROAD} />
        <path className="cm-lake" fillRule="evenodd" d={coast.LAKES} />
        {coast.WATER.map((w) => (
          <text
            key={w.name}
            className="cm-water"
            lang="nl"
            x={w.x}
            y={w.y}
            transform={`rotate(${w.turn} ${w.x} ${w.y})`}
            style={{ letterSpacing: `${w.space}em` }}
          >
            {w.name}
          </text>
        ))}
        <path className="cm-lane" d={coast.LANE} />
        {done > 0 ? (
          <path
            className="cm-lane-done"
            d={coast.LANE}
            pathLength={TOTAL.toFixed(1)}
            strokeDasharray={`${done.toFixed(1)} ${TOTAL.toFixed(1)}`}
          />
        ) : null}
        {stops.map((s, i) => {
          const t = coast.TOWERS[i]!;
          const lit = s.look === "lit";
          const now = lit && moves && s.stop === lighting;
          return (
            <g
              key={s.stop}
              className="cm-tower"
              data-look={s.look}
              data-lighting={now || undefined}
            >
              {lit ? <Beams x={t.lantern[0]} y={t.lantern[1]} /> : null}
              <g transform={`translate(${t.x} ${t.y}) scale(${(coast.TOWER / 40).toFixed(3)})`}>
                <Tower lit={lit} faint={s.look === "later"} under={now} />
              </g>
            </g>
          );
        })}
        {you ? (
          <>
            <circle className="cm-you-ring" {...you} r={(coast.TOWER * 0.42).toFixed(1)} />
            <circle className="cm-you" {...you} r={(coast.TOWER * 0.2).toFixed(1)} />
          </>
        ) : null}
        {stops.map((s, i) => (
          <text
            key={s.stop}
            className={`cm-tag cm-tag--${s.look}`}
            x={coast.TOWERS[i]!.tag[0]}
            y={coast.TOWERS[i]!.tag[1]}
          >
            <tspan className="cm-lv">{s.stop}</tspan>
            <tspan className="cm-name" dx={+(5 * Math.min(1, unit)).toFixed(1)}>
              {s.name}
            </tspan>
          </text>
        ))}
      </svg>
    </div>
  );
}
