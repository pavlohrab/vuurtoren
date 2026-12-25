/** What the two drawings of the coast share. */
import type { CSSProperties } from "react";
import { WIDTH } from "./coast.js";

type Legs = readonly (readonly number[])[];

/** The point of the sea lane this far along it. */
export function onLane(legs: Legs, far: number) {
  let left = far;
  let i = 0;
  while (i < legs.length - 1 && left > legs[i]![8]!) left -= legs[i++]![8]!;
  const p = legs[i]!;
  const t = Math.min(1, left / p[8]!);
  const u = 1 - t;
  const along = (n: number) =>
    u * u * u * p[n]! +
    3 * u * u * t * p[n + 2]! +
    3 * u * t * t * p[n + 4]! +
    t * t * t * p[n + 6]!;
  return { cx: along(0).toFixed(1), cy: along(1).toFixed(1) };
}

/** The lines in the sea that follow the shore: a wide line with the sea drawn over it. */
export function Rings({ shore }: { shore: string }) {
  const ring = Math.max(2.6, WIDTH / 150);
  return [6, 5, 4, 3, 2, 1].map((i) => (
    <g key={i} style={{ "--i": i } as CSSProperties}>
      <use
        href={`#${shore}`}
        className="cm-ring"
        style={{ opacity: (0.95 - i * 0.12).toFixed(2) }}
        strokeWidth={(2 * i * ring + 0.9).toFixed(1)}
      />
      <use href={`#${shore}`} className="cm-sea-st" strokeWidth={(2 * i * ring - 0.9).toFixed(1)} />
    </g>
  ));
}
