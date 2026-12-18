/**
 * A flick: a short drag let go while still moving fast. Review's cards and the word stack both
 * take one as an answer, with the same numbers.
 */

/** A flick goes at least this far (px) … */
export const FLICK_MIN = 28;
/** … and this fast (px per ms) at the end. */
export const FLICK_SPEED = 0.45;
/** Let go later than this (ms) after the last move, the finger had stopped. */
const STILL_MS = 100;

/**
 * The speed (px per ms) over the last two points of a drag, and whether it was a flick. A
 * finger that held still before letting go (`at` is when it let go) throws nothing: speed 0.
 */
export function isFlick(
  trail: readonly { x: number; y: number; t: number }[],
  at: number,
): { fast: boolean; speed: number } {
  const [a, b] = trail.slice(-2);
  if (!a || !b || at - b.t >= STILL_MS) return { fast: false, speed: 0 };
  const speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, b.t - a.t);
  return { fast: speed >= FLICK_SPEED, speed };
}

/** The tilt of a card dragged `dx` px: one degree for every `per` px. */
export function tilt(dx: number, per: number): string {
  return `${+(dx / per).toFixed(2)}deg`;
}
