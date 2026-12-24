import { MOTION } from "./motion.js";

/**
 * The gesture values of the redesign (spec R4, `proto.js`). Distances in px, times in ms,
 * speeds in px/ms.
 */
export const GESTURE = {
  /** A press becomes a drag: mouse and pen. */
  dragMouse: 10,
  /** A press becomes a drag: a finger. */
  dragTouch: 16,
  /** A swipe decides at this distance. */
  decides: 90,
  /** A flick goes at least this far… */
  flickMin: 28,
  /** …and at least this fast, the way the finger goes. */
  flickSpeed: 0.45,
  /** One degree of tilt per this many px sideways. */
  tiltPer: 30,
  /** The first px of a press pick its axis. */
  axisLock: 10,
  /** Android's back zone from the screen's edge. */
  backZone: 20,
  /** The speed is measured over at least this window before the release. */
  speedWindow: 90,
  /** Still for longer than this before the release, the speed is 0. */
  stillMs: 100,
  /** Review's card names its answer from here. */
  leanAt: 45,
  /** The sort card's label starts to show from here. */
  labelFrom: 20,
  /** A captured drag that ends this close to its start is still a tap. */
  stillATap: 24,
  /** A let-go sheet heads where 150 ms of its speed takes it. */
  sheetAhead: 150,
  /** A sheet moving down faster than this closes once it is past its peek. */
  sheetCloseSpeed: 0.9,
  /** A sheet heading past this share of the way from the peek to closed closes. */
  sheetCloseAt: 0.45,
  /** A pull past an end gives this share of the finger's travel… */
  pullShare: 1 / 3,
  /** …of at most this much travel. */
  pullMax: 140,
  /** A button counts a press only this long after its screen arrived. */
  armMs: 100,
} as const;

export type Direction = "left" | "right" | "up" | "down";
/** A speed in px/ms. */
export type Velocity = { vx: number; vy: number; speed: number };

const STILL: Velocity = { vx: 0, vy: 0, speed: 0 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A press has moved far enough to be a drag: 16 px with a finger, 10 px otherwise. */
export function isDrag(dx: number, dy: number, pointerType: string): boolean {
  const at = pointerType === "touch" ? GESTURE.dragTouch : GESTURE.dragMouse;
  return Math.hypot(dx, dy) >= at;
}

/**
 * The finger's speed at release, as `proto.js` `tracker()`. The caller passes each point's time
 * (the event's `timeStamp`); the tracker reads no clock of its own.
 */
export function createTracker(): {
  add(x: number, y: number, t: number): void;
  velocity(at: number): Velocity;
  reset(): void;
} {
  let pts: { x: number; y: number; t: number }[] = [];
  return {
    add(x, y, t) {
      pts.push({ x, y, t });
      while (pts.length > 2 && t - pts[1]!.t > GESTURE.speedWindow) pts.shift();
    },
    velocity(at) {
      const last = pts[pts.length - 1];
      if (pts.length < 2 || !last || at - last.t > GESTURE.stillMs) return { ...STILL };
      // The base is the last point that still has one after it at least 90 ms before `at`.
      let b = 0;
      while (b < pts.length - 2 && at - pts[b + 1]!.t >= GESTURE.speedWindow) b++;
      const base = pts[b]!;
      const dt = at - base.t;
      if (dt <= 0) return { ...STILL };
      const vx = (last.x - base.x) / dt;
      const vy = (last.y - base.y) / dt;
      return { vx, vy, speed: Math.hypot(vx, vy) };
    },
    reset() {
      pts = [];
    },
  };
}

/**
 * The way a move goes when it reaches `at`: the larger axis, or null. With `"x"` only the
 * sideways axis counts.
 */
export function directionOf(x: number, y: number, at: number, axes: "x" | "xy"): Direction | null {
  const a = Math.abs(x);
  const b = axes === "x" ? 0 : Math.abs(y);
  if (a >= at && a > b) return x < 0 ? "left" : "right";
  if (b >= at && b > a) return y < 0 ? "up" : "down";
  return null;
}

/** A let-go drag decides at 90 px, or by a flick of 28 px at 0.45 px/ms the way the finger goes. */
export function decideSwipe(
  dx: number,
  dy: number,
  v: Velocity,
  axes: "x" | "xy",
): Direction | null {
  const far = directionOf(dx, dy, GESTURE.decides, axes);
  if (far) return far;
  const speed = axes === "x" ? Math.abs(v.vx) : v.speed;
  if (speed < GESTURE.flickSpeed) return null;
  const flick = directionOf(dx, dy, GESTURE.flickMin, axes);
  return flick && flick === directionOf(v.vx, v.vy, 0, axes) ? flick : null;
}

/** The tilt in degrees of a card `dx` px sideways, with two decimals. */
export function tiltDeg(dx: number): number {
  return +(dx / GESTURE.tiltPer).toFixed(2);
}

const THROW_MIN = 200;
const THROW_MAX = 700;
const throwRaw = (distanceLeft: number, speed: number) =>
  speed ? (4.3 * distanceLeft) / Math.abs(speed) : Infinity;

/** How long a thrown card flies: clamp(4.3 × distance left / speed, 200, 700) ms. */
export function throwMs(distanceLeft: number, speed: number): number {
  return clamp(throwRaw(distanceLeft, speed), THROW_MIN, THROW_MAX);
}

/** The throw's curve: ease-out, and at the 700 ms cap one whose start matches the finger. */
export function throwEasing(distanceLeft: number, speed: number): string {
  if (throwRaw(distanceLeft, speed) < THROW_MAX) return MOTION.easeOut;
  const s = clamp((Math.abs(speed) * THROW_MAX) / Math.max(1, distanceLeft), 0.5, 4.3);
  return `cubic-bezier(0.25, ${(0.25 * s).toFixed(4)}, 0.4, 1)`;
}

/**
 * Where a thrown card ends, from where it was let go (`at`). Sideways it goes 1.25 card widths
 * from rest; up or down 40 px past the screen's edge with the sideways offset halved. `card.top`
 * is the card's top at rest in the viewport. The distance left is `1.25 w − |x|` for `"x"` and
 * the straight line to the end for `"xy"`.
 */
export function throwEnd(
  dir: Direction,
  at: { x: number; y: number },
  card: { width: number; height: number; top: number },
  viewport: { height: number },
  axes: "x" | "xy",
): { x: number; y: number; rotate: number; distance: number } {
  const side = card.width * 1.25;
  let x: number;
  let y: number;
  if (dir === "left" || dir === "right") {
    x = dir === "left" ? -side : side;
    y = axes === "x" ? 0 : at.y + (at.y / Math.max(1, Math.abs(at.x))) * side * 0.3;
  } else {
    x = at.x * 0.5;
    y = dir === "up" ? -(card.top + card.height + 40) : viewport.height - card.top + 40;
  }
  const distance = axes === "x" ? side - Math.abs(at.x) : Math.hypot(x - at.x, y - at.y);
  return { x, y, rotate: tiltDeg(x), distance };
}

/**
 * Where a let-go sheet goes, as `proto.js` line 215, measured from full (spec R4). `y` in px,
 * down positive; `v` in px/ms, down positive. One let go above its peek never closes, however
 * fast, so a flick from full goes to the peek first. A sheet with no peek treats full as its peek and
 * reports "full" where one with a peek would report "peek".
 */
export function sheetRelease(o: {
  y: number;
  v: number;
  rests: { full: number; peek?: number; closed: number };
}): "full" | "peek" | "closed" {
  const { full, closed } = o.rests;
  const peek = o.rests.peek ?? full;
  const at = Math.max(full, o.y);
  const ahead = at + GESTURE.sheetAhead * o.v;
  const held = o.rests.peek !== undefined && at <= peek;
  if (
    !held &&
    (ahead > peek + (closed - peek) * GESTURE.sheetCloseAt ||
      (o.v > GESTURE.sheetCloseSpeed && at > peek))
  )
    return "closed";
  if (ahead < (full + peek) / 2 || o.rests.peek === undefined) return "full";
  return "peek";
}

/** How far a pull past an end moves the thing: a third of the travel, at most 140 px of it. */
export function pullPast(travel: number): number {
  return Math.sign(travel) * Math.min(Math.abs(travel), GESTURE.pullMax) * GESTURE.pullShare;
}

/** The most a spring goes past its end. */
const OVERSHOOT = 48;
/** The fastest (px/ms) a sheet or the word card leaves at when let go: moves in one millisecond read as more. */
export const SHEET_MAX_SPEED = 5;

/** A spring `over` px past its end, held back more and more: never past 48 px, however fast. */
export function rubber(over: number): number {
  return over <= 0 ? 0 : (OVERSHOOT * over) / (over + OVERSHOOT);
}
