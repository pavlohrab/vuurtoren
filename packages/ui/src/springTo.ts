import { animate } from "motion";
import { MOTION, prefersLessMotion } from "./motion.js";

/** What a spring moves: offsets in px, scale and opacity. */
export interface SpringValues {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

export interface SpringRun {
  /** Stops it where it is and says where that is. A stopped spring's `finished` never resolves. */
  stop(): { x: number; y: number };
  /** Resolves once every value has reached its end. */
  finished: Promise<void>;
}

const KEYS = ["x", "y", "scale", "opacity"] as const;
const num = (s: string | undefined) => (s === undefined ? undefined : Number(s));

/** Where the element is now, read from its own style. */
function readValues(el: HTMLElement): SpringValues {
  const t = el.style.transform;
  const both = /translate\(\s*(-?[\d.e+-]+)px,\s*(-?[\d.e+-]+)px\s*\)/.exec(t);
  const scale = /scale\(\s*(-?[\d.e+-]+)\s*\)/.exec(t);
  return {
    x: num(both?.[1]) ?? num(/translateX\(\s*(-?[\d.e+-]+)px\s*\)/.exec(t)?.[1]) ?? 0,
    y: num(both?.[2]) ?? num(/translateY\(\s*(-?[\d.e+-]+)px\s*\)/.exec(t)?.[1]) ?? 0,
    scale: num(scale?.[1]) ?? 1,
    opacity: el.style.opacity === "" ? 1 : Number(el.style.opacity),
  };
}

/** Writes the values on the element; at rest it clears what it wrote. */
function writeValues(el: HTMLElement, v: SpringValues): void {
  const rest = v.x === 0 && v.y === 0 && v.scale === 1;
  el.style.transform = rest
    ? ""
    : `translate(${v.x}px, ${v.y}px)${v.scale === 1 ? "" : ` scale(${v.scale})`}`;
  el.style.opacity = v.opacity === 1 ? "" : String(v.opacity);
}

/**
 * Springs an element to `to` on one of the app's springs with Motion's `animate()`, one spring
 * per value, each starting at the finger's speed (`velocity`, px/s, for x and y). It starts from
 * the element's own transform and opacity, or from `o.from`, and draws each frame on the element,
 * or through `o.draw` when the caller writes its own transform. Under reduced motion it sets the
 * end at once and resolves.
 */
export function springTo(
  el: HTMLElement,
  to: Partial<SpringValues>,
  spring: "sheet" | "card" | "pop",
  velocity: { x?: number; y?: number } = {},
  o: { from?: Partial<SpringValues>; draw?: (v: SpringValues) => void } = {},
): SpringRun {
  const now: SpringValues = { ...readValues(el), ...o.from };
  const draw = o.draw ?? ((v: SpringValues) => writeValues(el, v));
  const where = () => ({ x: now.x, y: now.y });
  if (prefersLessMotion()) {
    Object.assign(now, to);
    draw({ ...now });
    return { stop: where, finished: Promise.resolve() };
  }
  const runs: { stop(): void }[] = [];
  const ends: Promise<void>[] = [];
  for (const key of KEYS) {
    const end = to[key];
    if (end === undefined) continue;
    const v = key === "x" || key === "y" ? (velocity[key] ?? 0) : 0;
    if (end === now[key] && v === 0) continue;
    ends.push(
      new Promise<void>((done) => {
        runs.push(
          animate(now[key], end, {
            ...MOTION.spring[spring],
            velocity: v,
            onUpdate: (n: number) => {
              now[key] = n;
              draw({ ...now });
            },
            onComplete: () => done(),
          }),
        );
      }),
    );
  }
  if (!runs.length) draw({ ...now });
  return {
    stop() {
      for (const r of runs) r.stop();
      return where();
    },
    finished: Promise.all(ends).then(() => undefined),
  };
}
