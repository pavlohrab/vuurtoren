/** The coast as the ground of a computer page: the sea has the color of the sheet. */
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useMotion } from "../motion.js";
import * as coast from "./coast.js";
import type { CoastGroundProps } from "./CoastMap.js";
import { onLane, Rings } from "./coastParts.js";
import { groundSizes, groundView, tagAt, youAt } from "./groundLabels.js";
import { Tower } from "./RouteStrip.js";

const { GROUND } = coast;
const TOTAL = GROUND.legs.reduce((sum, leg) => sum + leg[8]!, 0);
const LANE = GROUND.legs
  .map((p, i) => `${i ? "" : `M${p[0]} ${p[1]}`}C${p.slice(2, 8).join(" ")}`)
  .join("");

/** The land, which does not change with the page's size. */
const Land = memo(function Land() {
  const id = useId();
  const all = { x: -300, y: -100, width: 1100, height: 1100 };
  return (
    <>
      <defs>
        <path id={id} d={coast.LAND + coast.ABROAD} />
        {/* South of Zeeland the coast goes on over the cut edge of the shapes, so it fades out. */}
        <linearGradient id={`${id}w`} gradientUnits="userSpaceOnUse" x1="-40" x2="31" y1="0" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <linearGradient
          id={`${id}s`}
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2="-23"
          y1="369"
          y2="418"
        >
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" />
        </linearGradient>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" {...all}>
          <rect {...all} fill={`url(#${id}w)`} />
          <rect {...all} y="361.6" fill={`url(#${id}s)`} />
        </mask>
      </defs>
      <g mask={`url(#${id}m)`}>
        <Rings shore={id} />
        <path className="cm-land" d={coast.LAND} />
        <path className="cm-abroad" d={coast.ABROAD} />
        <path className="cm-lake" fillRule="evenodd" d={coast.LAKES} />
        <path className="cm-south" d={GROUND.south} />
      </g>
    </>
  );
});

const GLIDE_MS = 900;

/** `far`, or while it travels there the way so far. At once without motion. */
function useGlide(far: number, on: boolean) {
  const [now, setNow] = useState(far);
  const last = useRef(far);
  useEffect(() => {
    const from = last.current;
    if (from === far) return;
    let frame = 0;
    let began: number | undefined;
    const step = (t: number) => {
      const part = on ? Math.min(1, (t - (began ??= t)) / GLIDE_MS) : 1;
      // Slow at both ends.
      last.current = from + (far - from) * part * part * (3 - 2 * part);
      setNow(last.current);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [far, on]);
  return now;
}

function Beams({ x, y }: { x: number; y: number }) {
  const w = GROUND.tower;
  return (
    <>
      <path
        className="cm-beam cm-beam--west"
        d={`M${x} ${y - 1.3}L${x - w * 1.9} ${y - w * 0.4}V${y + w * 0.4}L${x} ${y + 1.3}Z`}
      />
      <path
        className="cm-beam cm-beam--east"
        d={`M${x} ${y - 1.3}L${x + w * 1.4} ${y - w * 0.32}V${y + w * 0.32}L${x} ${y + 1.3}Z`}
      />
    </>
  );
}

export function CoastGround({
  stops,
  at,
  end,
  lighting,
  movement,
  beams,
  glide = false,
  onStop,
  open,
}: CoastGroundProps) {
  const moves = useMotion(movement);
  const ref = useRef<HTMLDivElement>(null);
  // Today's size in the mock, until the page's own is known.
  const [[width, height], setSize] = useState([521, 438]);
  useLayoutEffect(() => {
    const box = ref.current!;
    const measure = () => {
      const { clientWidth: w, clientHeight: h } = box;
      if (w && h) setSize((was) => (was[0] === w && was[1] === h ? was : [w, h]));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(box);
    return () => seen.disconnect();
  }, []);

  const view = groundView(width, height);
  const sizes = groundSizes(view.scale);
  const next = stops.findIndex((s) => s.look === "next");
  const atEnd = end || next < 0;
  const from = next > 0 ? GROUND.stops[next - 1]! : 0;
  const goal = atEnd ? TOTAL : from + (GROUND.stops[next]! - from) * at;
  const travelled = useGlide(goal, glide && moves);
  const done = glide ? travelled : goal;
  const you = atEnd ? null : onLane(GROUND.legs, done);
  const label =
    you &&
    done === goal &&
    youAt(
      { x: Number(you.cx), y: Number(you.cy) },
      stops.map((s) => s.name),
      sizes,
    );
  const k = GROUND.tower / 40;
  return (
    <div className="cm-ground" data-glide={glide || undefined} ref={ref}>
      <svg
        className="cm-map"
        viewBox={[view.x, view.y, view.width, view.height].map((n) => n.toFixed(1)).join(" ")}
        aria-hidden="true"
        focusable="false"
      >
        <Land />
        {GROUND.water
          .filter((w) => sizes.water <= w.most)
          .map((w) => (
            <text
              key={w.name}
              className="cm-water"
              lang="nl"
              x={w.x}
              y={w.y}
              dy="0.32em"
              transform={`rotate(${w.turn} ${w.x} ${w.y})`}
              style={{ fontSize: sizes.water, letterSpacing: `${w.space}em` }}
            >
              {w.name}
            </text>
          ))}
        <path className="cm-lane" d={LANE} />
        {done > 0 ? (
          <path
            className="cm-lane-done"
            d={LANE}
            pathLength={TOTAL.toFixed(1)}
            strokeDasharray={`${done.toFixed(1)} ${TOTAL.toFixed(1)}`}
          />
        ) : null}
        {stops.map((s, i) => {
          const { x, y } = GROUND.feet[i]!;
          const top = y + 1.8 - 71.5 * k;
          const lit = s.look === "lit";
          const now = lit && moves && s.stop === lighting;
          return (
            <g
              key={s.stop}
              className="cm-tower"
              data-look={s.look}
              data-lighting={now || undefined}
            >
              {lit && beams ? <Beams x={x} y={top + 16.9 * k} /> : null}
              <g transform={`translate(${(x - 20 * k).toFixed(1)} ${top.toFixed(1)}) scale(${k})`}>
                <Tower lit={lit} faint={s.look === "later"} under={now} />
              </g>
            </g>
          );
        })}
        {you ? (
          // Without motion the mark fades in at its new place.
          <g className="cm-you-mark" key={glide && !moves ? done : undefined}>
            <circle className="cm-you-ring" {...you} r="7.4" />
            <circle className="cm-you" {...you} r="4.2" />
          </g>
        ) : null}
        {label ? (
          <text
            className="cm-you-tag"
            x={label.x}
            y={label.y}
            dy="0.36em"
            style={{ fontSize: sizes.you }}
          >
            You
          </text>
        ) : null}
        {stops.map((s, i) => {
          const tag = tagAt(i, sizes);
          return (
            <text key={s.stop} className={`cm-tag cm-tag--${s.look}`}>
              {s.note ? (
                <tspan
                  className="cm-note"
                  x={tag.x - sizes.level * 1.6}
                  y={tag.levelY}
                  style={{ fontSize: sizes.name }}
                >
                  {s.note}
                </tspan>
              ) : null}
              <tspan className="cm-lv" x={tag.x} y={tag.levelY} style={{ fontSize: sizes.level }}>
                {s.stop}
              </tspan>
              <tspan
                className="cm-name"
                lang="nl"
                x={tag.x}
                y={tag.y}
                style={{ fontSize: sizes.name }}
              >
                {s.name}
              </tspan>
            </text>
          );
        })}
      </svg>
      {onStop
        ? stops.map((s, i) => {
            const { x, y } = GROUND.feet[i]!;
            return (
              <button
                key={s.stop}
                type="button"
                className="cm-stop"
                aria-current={s.stop === open ? "true" : undefined}
                aria-label={`${s.stop} ${s.name}`}
                style={{
                  left: (x - view.x) * view.scale,
                  top: (y - GROUND.tower * 0.86 - view.y) * view.scale,
                  width: 60 * view.scale,
                }}
                onClick={() => onStop(s.stop)}
              />
            );
          })
        : null}
    </div>
  );
}
