/**
 * Springs in Apple's terms: how long the move feels (seconds) and how much it bounces (0 to 1).
 * A port of the mock's spring.mjs, with the same math, sampling and output. spring() gives the
 * same spring three ways: a CSS linear() curve with the time it needs to settle (for
 * transitions and the Web Animations API), stiffness and damping (for Motion's animate() and
 * for a move that starts with the finger's speed), and `at(t)`, its position at t seconds.
 * styles.css holds each curve as a token; motion.test.ts keeps the two equal.
 */
export interface Spring {
  /** The curve as CSS `linear()`, 36 steps from 0 to 1. */
  css: string;
  /** The time it needs to settle within 0.003 of its rest, in ms, rounded to 10. */
  ms: number;
  stiffness: number;
  damping: number;
  /** Its position at t seconds, from 0 to its rest at 1. */
  at(t: number): number;
}

export function spring(duration: number, bounce: number): Spring {
  const w0 = (2 * Math.PI) / duration;
  const z = 1 - bounce;
  const wd = w0 * Math.sqrt(Math.max(0, 1 - z * z));
  const at = (t: number) =>
    z < 1
      ? 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t))
      : 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  let T = duration;
  for (let t = 0; t < 3; t += 0.004) if (Math.abs(1 - at(t)) > 0.003) T = t + 0.004;
  const n = 36;
  const pts = Array.from({ length: n + 1 }, (_, i) => +at((T * i) / n).toFixed(4));
  pts[0] = 0;
  pts[n] = 1;
  return {
    css: `linear(${pts.join(", ")})`,
    ms: Math.round(T * 100) * 10,
    stiffness: +(w0 * w0).toFixed(1),
    damping: +(2 * z * w0).toFixed(2),
    at,
  };
}

export const SPRING = {
  /** Sheets: the word card, More, a toast you let go. */
  sheet: spring(0.38, 0.1),
  /** Things you throw or drop: a card, a tile. */
  card: spring(0.42, 0.26),
  /** Small marks: a chip, a pair, the stamp settling. */
  pop: spring(0.3, 0.38),
};

export interface SpringState {
  /** Position in px. */
  x: number;
  /** Speed in px/s. */
  v: number;
}

/**
 * One frame of a spring drawn frame by frame (proto.js): `dt` seconds, at most 0.034, in four
 * sub-steps, toward `to` with stiffness `k` and damping `c` (mass 1).
 */
export function stepSpring(
  s: SpringState,
  to: number,
  dt: number,
  k: number,
  c: number,
): SpringState {
  const step = Math.min(0.034, dt);
  let { x, v } = s;
  for (let i = 0; i < 4; i++) {
    const h = step / 4;
    v += (-k * (x - to) - c * v) * h;
    x += v * h;
  }
  return { x, v };
}

/** The spring has come to rest: within 0.4 px of `to` and slower than 12 px/s. */
export function springSettled(s: SpringState, to: number): boolean {
  return Math.abs(s.x - to) < 0.4 && Math.abs(s.v) < 12;
}
