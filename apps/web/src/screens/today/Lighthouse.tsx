/** The day's lighthouse, with the weather of the days away on it (weathering.ts). */
import { type CSSProperties, useId, useSyncExternalStore } from "react";
import { motionAttr, useMotion } from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import type { Weather } from "../../services/todayTypes.js";
import { FACE, FOOT, LANTERN, MIST, type Piece } from "./weatherArt.js";
import { type Drawn, drawnOf, isOn } from "./weathering.js";
import "./lighthouse.css";

/** The tower's walls lean, so its bands are cut to them. */
const left = (y: number) => (14.5 - (y - 27) * 0.0909).toFixed(2);
const right = (y: number) => (25.5 + (y - 27) * 0.0909).toFixed(2);
const band = (a: number, b: number) =>
  `M${left(a)} ${a}L${right(a)} ${a}L${right(b)} ${b}L${left(b)} ${b}Z`;
const BODY = "M11 65.6L14.5 27H25.5L29 65.6Z";

/** A piece stays in the page when it is gone, so that it can leave with a movement. */
function Pieces({ of, drawn }: { of: readonly Piece[]; drawn: Drawn }) {
  return of.map((piece, i) => (
    <g
      key={i}
      className={`wx-piece wx-piece--${piece.leaves}`}
      data-layer={piece.layer}
      data-on={isOn(piece, drawn) ? "" : undefined}
      data-rm-fade=""
      style={{ "--d": `${piece.delay}ms` } as CSSProperties}
    >
      {piece.shapes.map(({ look, d, rect, ellipse, transform }, k) => {
        const own = { className: `wx-${look}`, transform };
        if (rect) {
          const [x, y, width, height, rx] = rect;
          return <rect key={k} {...own} {...{ x, y, width, height, rx }} />;
        }
        if (ellipse) {
          const [cx, cy, rx, ry] = ellipse;
          return <ellipse key={k} {...own} {...{ cx, cy, rx, ry }} />;
        }
        return <path key={k} {...own} d={d} />;
      })}
    </g>
  ));
}

const onShow = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const isSeen = () => document.visibilityState !== "hidden";

/** The mist, which drifts only while someone can see it. */
function Mist({ drawn }: { drawn: Drawn }) {
  const moves = useMotion(useFeel().movement);
  const seen = useSyncExternalStore(onShow, isSeen);
  const drifts = moves && seen && MIST.some((piece) => isOn(piece, drawn));
  return (
    <g className="wx-mist" data-drift={drifts ? "" : undefined}>
      <Pieces of={MIST} drawn={drawn} />
    </g>
  );
}

export function Lighthouse({ weather, lit }: { weather: Weather | null; lit: boolean }) {
  const drawn = drawnOf(weather);
  const cut = useId();
  const moves = useMotion(useFeel().movement);
  return (
    <svg
      className="td-lh"
      width="40"
      height="72"
      viewBox="0 0 40 72"
      aria-hidden="true"
      focusable="false"
      {...(drawn && {
        "data-wx": drawn.stage,
        "data-off": drawn.off.join(" "),
        ...motionAttr(moves),
      })}
    >
      <path
        className="td-lh-rock"
        d="M1.5 71.5C5 67.2 9 65.6 13 65.6H27C31 65.6 35 67.2 38.5 71.5Z"
      />
      <path
        className="td-lh-hatch"
        d="M5.5 70.6l3.2-3M9.6 70.8l3.4-3.8M27 70.8l3.4-3.8M31.3 70.6l3.2-3"
      />
      <path className="td-lh-body" d={BODY} />
      <path className="td-lh-ink td-lh-band" d={band(35, 41) + band(50, 56)} />
      <path className="td-lh-line" d="M18.2 65.6V61.6a1.8 1.8 0 0 1 3.6 0V65.6M20 3.3V1" />
      {drawn ? (
        <>
          <clipPath id={cut}>
            <path d={BODY} />
          </clipPath>
          <g clipPath={`url(#${cut})`}>
            <Pieces of={FACE} drawn={drawn} />
          </g>
          <path className="wx-edge" d={BODY} />
          <Pieces of={FOOT} drawn={drawn} />
        </>
      ) : null}
      <path className="td-lh-ink" d="M19.1 45h1.8v2.8h-1.8zM12 25h16v2.2h-16z" />
      <path
        className="td-lh-rail"
        d="M12.6 21.2H27.4M12.6 21.2V25M16.3 21.2V25M20 21.2V25M23.7 21.2V25M27.4 21.2V25"
      />
      <rect
        className={lit ? "td-lh-fire" : "td-lh-glass"}
        x="15.4"
        y="12.6"
        width="9.2"
        height="8.6"
      />
      {lit ? <circle className="td-lh-core" cx="20" cy="16.9" r="2.6" /> : null}
      {drawn ? <Pieces of={LANTERN} drawn={drawn} /> : null}
      <path className="td-lh-rail" d="M15.4 12.6h9.2v8.6h-9.2zM18.5 12.6v8.6M21.5 12.6v8.6" />
      <path className="td-lh-ink" d="M14.4 12.8Q14.6 7.4 20 6.4Q25.4 7.4 25.6 12.8Z" />
      <circle className="td-lh-ink" cx="20" cy="4.7" r="1.35" />
      {drawn ? <Mist drawn={drawn} /> : null}
    </svg>
  );
}
