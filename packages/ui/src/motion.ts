import { useEffect, useState } from "react";
import { SPRING, type Spring } from "./spring.js";

/** A spring for Motion's animate(), in stiffness and damping. */
const motionSpring = (s: Spring) =>
  ({ type: "spring", stiffness: s.stiffness, damping: s.damping, mass: 1 }) as const;

/**
 * The motion tokens of styles.css for code that animates with WAAPI. motion.test.ts keeps the
 * two equal.
 */
export const MOTION = {
  fast: 150,
  base: 200,
  slow: 300,
  fill: 700,
  pair: 180,
  reward: 500,
  easeOut: "cubic-bezier(0.23, 1, 0.32, 1)",
  easeFill: "cubic-bezier(0.2, 0.7, 0.2, 1)",
  easeInOut: "cubic-bezier(0.45, 0, 0.2, 1)",
  easePop: "cubic-bezier(0.3, 1.4, 0.5, 1)",
  easeSpring: "cubic-bezier(0.25, 1.12, 0.4, 1)",
  /** The springs of spring.ts for Motion's animate(), with `velocity` in px/s. */
  spring: {
    sheet: motionSpring(SPRING.sheet),
    card: motionSpring(SPRING.card),
    pop: motionSpring(SPRING.pop),
  },
} as const;

const LESS = "(prefers-reduced-motion: reduce)";

/** The system asks for less motion. False where there is no `matchMedia` (tests, old engines). */
export function prefersLessMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia(LESS).matches;
}

/**
 * Whether this part of the page may move: not when the system asks for less motion, and not
 * when the caller says no (`allowed === false`, such as Practice's Movement setting). It
 * follows the system setting while the page is open.
 */
export function useMotion(allowed?: boolean): boolean {
  const [less, setLess] = useState(prefersLessMotion);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(LESS);
    const changed = () => setLess(query.matches);
    query.addEventListener?.("change", changed);
    return () => query.removeEventListener?.("change", changed);
  }, []);
  return !less && allowed !== false;
}

/** The motion switch as an attribute, for CSS: `[data-motion="on"]`. */
export function motionAttr(on: boolean): { "data-motion": "on" | "off" } {
  return { "data-motion": on ? "on" : "off" };
}

/** For `scrollIntoView` and `scrollTo`: a jump under reduced motion, else smooth. */
export function scrollBehavior(): ScrollBehavior {
  return prefersLessMotion() ? "auto" : "smooth";
}

/**
 * Plays an element from the box it had (`from`) to the box it has now (FLIP). Returns null when
 * less motion is asked or it moved less than half a pixel. `property: "translate"` leaves the
 * element's own `transform` alone (a toast being swiped, for one).
 */
export function flipFrom(
  el: Element,
  from: DOMRect,
  opts: { duration?: number; easing?: string; property?: "transform" | "translate" } = {},
): Animation | null {
  if (prefersLessMotion()) return null;
  const now = el.getBoundingClientRect();
  const dx = from.left - now.left;
  const dy = from.top - now.top;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null;
  const timing = { duration: opts.duration ?? MOTION.base, easing: opts.easing ?? MOTION.easeOut };
  return opts.property === "translate"
    ? el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "none" }], timing)
    : el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], timing);
}
