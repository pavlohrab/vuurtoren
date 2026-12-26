/**
 * The coast as a map (the mock's `coastMap`), for the page Your route, and with `ground` for the
 * sheets of Today, Progress and Your route on a computer. Its shapes are worked out beforehand
 * (coast.ts). It is not read aloud: the rows beside it say the same. The page that shows it loads
 * `@app/ui/coast-map.css`.
 */
import type { StopLevel } from "@app/core";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useMotion } from "../motion.js";
import * as coast from "./coast.js";
import { CoastGround } from "./CoastGround.js";
import { onLane, Rings } from "./coastParts.js";
import { type StopLook, Tower } from "./RouteStrip.js";

export interface MapStop {
  stop: StopLevel;
  name: string;
  look: StopLook;
  /** A few words beside the level, such as how long its goals take. Only on the ground of a page. */
  note?: string | undefined;
}

const TOTAL = coast.LEGS.reduce((sum, leg) => sum + leg[8]!, 0);
const before = (legs: number) => coast.LEGS.slice(0, legs).reduce((sum, leg) => sum + leg[8]!, 0);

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

interface CoastMapProps {
  stops: readonly MapStop[];
  /** How far the learner is from the last lit stop to the next, 0 to 1. */
  at: number;
  /** The route's end. */
  end?: boolean | undefined;
  /** The stop whose lighthouse lights now. */
  lighting?: StopLevel | undefined;
  /** False is the Movement setting off. */
  movement?: boolean | undefined;
}

export interface CoastGroundProps extends CoastMapProps {
  /** The lit lighthouses have their beams, as on Your route. */
  beams?: boolean | undefined;
  /**
   * Each lighthouse is a button, in the order of the route. The map may then not stand in an
   * element with `role="img"` or in a link: both hide the buttons.
   */
  onStop?: ((stop: StopLevel) => void) | undefined;
  /** The mark of the learner travels to a new place, and what changes with it fades. */
  glide?: boolean | undefined;
  /** The stop that is open beside the map. Its lighthouse has a ring. */
  open?: StopLevel | undefined;
}

type Props =
  | (CoastMapProps & { ground?: false })
  /** No box: the map fills its parent, which has a height, and the land runs off the right edge. */
  | (CoastGroundProps & { ground: true });

export function CoastMap(props: Props) {
  return props.ground ? <CoastGround {...props} /> : <CoastBox {...props} />;
}

function CoastBox({ stops, at, end, lighting, movement }: CoastMapProps) {
  const moves = useMotion(movement);
  const shore = useId();
  const next = stops.findIndex((s) => s.look === "next");
  const from = before(next > 0 ? coast.STOP_AT[next - 1]! : 0);
  const done = end || next < 0 ? TOTAL : from + (before(coast.STOP_AT[next]!) - from) * at;
  const you = end || next < 0 ? null : onLane(coast.LEGS, done);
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
        <Rings shore={shore} />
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
