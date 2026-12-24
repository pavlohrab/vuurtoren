/**
 * The coast drawn, one lighthouse for each level (the mock's `routeStrip`). Today draws it, and
 * Progress draws the same one. It is not read aloud: the goals beside it are.
 */
import type { StopLevel } from "@app/core";
import { useLayoutEffect, useRef, useState } from "react";

/** Lit is reached, next is where the learner is, past is behind them and not reached. */
export type StopLook = "lit" | "next" | "past" | "later";

const HEIGHT = 96;
const SHORE = 62;
/** The width it is drawn for until its own is known. */
const PHONE = 380;
const xl = (y: number) => (14.5 - (y - 27) * 0.0909).toFixed(2);
const xr = (y: number) => (25.5 + (y - 27) * 0.0909).toFixed(2);
const band = (a: number, b: number) => `M${xl(a)} ${a}L${xr(a)} ${a}L${xr(b)} ${b}L${xl(b)} ${b}Z`;

/** A small lighthouse, 40 by 72. `under` keeps the unlit glass behind the fire, to fade it in. */
export function Tower({ lit, faint, under }: { lit: boolean; faint: boolean; under?: boolean }) {
  return (
    <g className={faint ? "co-lh co-lh--faint" : "co-lh"}>
      <path className="co-rock" d="M1.5 71.5C5 67.2 9 65.6 13 65.6H27C31 65.6 35 67.2 38.5 71.5Z" />
      <path
        className="co-hatch"
        d="M5.5 70.6l3.2-3M9.6 70.8l3.4-3.8M27 70.8l3.4-3.8M31.3 70.6l3.2-3"
      />
      <path className="co-body" d="M11 65.6L14.5 27H25.5L29 65.6Z" />
      <path className="co-ink" d={band(35, 41) + band(50, 56)} />
      <path className="co-line" d="M18.2 65.6V61.6a1.8 1.8 0 0 1 3.6 0V65.6" />
      <path className="co-ink" d="M19.1 45h1.8v2.8h-1.8zM12 25h16v2.2h-16z" />
      <path
        className="co-rail"
        d="M12.6 21.2H27.4M12.6 21.2V25M16.3 21.2V25M20 21.2V25M23.7 21.2V25M27.4 21.2V25"
      />
      {under ? <rect className="co-glass" x="15.4" y="12.6" width="9.2" height="8.6" /> : null}
      <rect className={lit ? "co-fire" : "co-glass"} x="15.4" y="12.6" width="9.2" height="8.6" />
      {lit ? <circle className="co-core" cx="20" cy="16.9" r="2.6" /> : null}
      <path className="co-rail" d="M15.4 12.6h9.2v8.6h-9.2zM18.5 12.6v8.6M21.5 12.6v8.6" />
      <path className="co-ink" d="M14.4 12.8Q14.6 7.4 20 6.4Q25.4 7.4 25.6 12.8Z" />
      <circle className="co-ink" cx="20" cy="4.7" r="1.35" />
      <path className="co-line" d="M20 3.3V1" />
    </g>
  );
}

/** `at` is how far the learner is from the last lit stop to the next, 0 to 1. */
export function RouteStrip({
  stops,
  at,
  upTo,
}: {
  stops: readonly { stop: StopLevel; look: StopLook }[];
  at: number;
  /** Drawn at most this wide: in a wider place the whole coast grows, towers and names with it. */
  upTo?: number;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(PHONE);
  // Drawn at the width it has, so that the levels keep their size.
  useLayoutEffect(() => {
    const svg = ref.current!;
    const measure = () =>
      setWidth(Math.min(Math.round(svg.getBoundingClientRect().width) || PHONE, upTo ?? Infinity));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(svg);
    return () => seen.disconnect();
  }, [upTo]);

  const xs = stops.map((_, i) => 28 + (i * (width - 56)) / (stops.length - 1));
  const wave = " q4 -2.4 8 0 t8 0".repeat(Math.ceil(width / 16));
  const shore = `M0 ${SHORE}C${width * 0.2} ${SHORE - 4} ${width * 0.35} ${SHORE + 3} ${width * 0.5} ${SHORE}S${width * 0.8} ${SHORE - 3} ${width} ${SHORE + 1}`;
  const next = stops.findIndex((s) => s.look === "next");
  const from = next > 0 ? xs[next - 1]! : 6;
  // With no next stop the route is at its end.
  const reach = (next < 0 ? width - 6 : from + (xs[next]! - from) * at).toFixed(1);
  const track = SHORE + 12;

  return (
    <svg
      ref={ref}
      className="co-strip"
      width={width}
      height={HEIGHT}
      viewBox={`0 0 ${width} ${HEIGHT}`}
      aria-hidden="true"
      focusable="false"
    >
      {[0, 1, 2, 3].map((r) => (
        <path
          key={r}
          className="co-wave"
          style={{ opacity: 0.55 - r * 0.1 }}
          d={`M0 ${14 + r * 9}${wave}`}
        />
      ))}
      <path className="co-land" d={`${shore}V${HEIGHT}H0Z`} />
      <path className="co-shore" d={shore} />
      <path className="co-track" d={`M6 ${track}H${width - 6}`} />
      <path className="co-done" d={`M6 ${track}H${reach}`} />
      {next < 0 ? null : <circle className="co-you" cx={reach} cy={track} r="3.6" />}
      {stops.map((s, i) => (
        <g key={s.stop}>
          <g transform={`translate(${xs[i]! - 11} ${SHORE + 3 - 39.6}) scale(0.55)`}>
            <Tower lit={s.look === "lit"} faint={s.look === "later"} />
          </g>
          <text className={`co-lv co-lv--${s.look}`} x={xs[i]} y={HEIGHT - 6} textAnchor="middle">
            {s.stop}
          </text>
        </g>
      ))}
    </svg>
  );
}
