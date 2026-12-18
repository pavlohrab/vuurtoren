/**
 * Swipe a card to answer: left, right, up or down past a threshold, or a quick flick a shorter
 * way, calls the matching action; a slow, short drag springs back. The handlers go on the whole
 * screen, so a swipe can start anywhere, on a button too: the pointer is captured only once it
 * moves, so a tap stays a tap. The card follows the finger (or mouse) and tilts a little, and
 * `direction` names the answer it would give, so the screen can show it before letting go.
 * The drag writes the card's transform itself: a render on every move costs most of a frame at
 * 120 Hz, so the hook renders only when `direction` changes.
 *
 * On letting go the card stays where the finger left it and flies off the way it was thrown, as
 * fast as it was thrown; the action runs once it is gone, so even a quick flick shows the card
 * leave.
 */
import { MOTION } from "@app/ui";
import {
  type CSSProperties,
  type PointerEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FLICK_MIN, isFlick, tilt } from "../../shell/flick.js";

/** How far (px) a drag must go to count as a swipe. */
const THRESHOLD = 90;
/** Below this (px) a press is a tap; a finger moves more than a mouse while it taps. */
const MOVES = 10;
const MOVES_TOUCH = 16;
/** A drag that ends this close to where it started, without a swipe, was a tap after all. */
const STILL_A_TAP = 24;
/**
 * A swipe that starts this close (px) to the top of the page, just under the status bar, is
 * left to the system: on Android a swipe down from there opens the notification shade.
 */
const TOP_EDGE = 24;
/** The card tilts one degree for every this many px it is dragged sideways. */
const TILT_PER = 30;

type Direction = "left" | "right" | "up" | "down";

/**
 * How long (ms) a thrown card takes to fly the `remaining` px at the `speed` (px per ms) it was
 * let go, kept between `--dur-fast` and `--dur-slow`. Without a speed it takes the longest.
 */
export function flightMs(remaining: number, speed: number): number {
  if (speed <= 0) return MOTION.slow;
  return Math.round(Math.min(MOTION.slow, Math.max(MOTION.fast, remaining / speed)));
}

export function useSwipe(opts: {
  enabled: boolean;
  /** The card that follows the finger. */
  card: RefObject<HTMLElement | null>;
  onLeft: () => void;
  onRight: () => void;
  onUp: () => void;
  onDown: () => void;
  /**
   * A press that moved a little but was no swipe: on a phone the finger moves while it taps,
   * and once the pointer was captured the card's own click never came (two taps to show the
   * answer). `target` is where the press started.
   */
  onTap?: (target: EventTarget | null) => void;
  /**
   * The screen went during a flight (Back, the ×): the answer for `dir`, in place of the action,
   * since the screen that would show the next card is gone.
   */
  onGone?: (dir: Direction) => void;
}) {
  // A ref by name, so the drag may write its element's style.
  const { enabled, card: cardRef } = opts;
  const start = useRef<{
    x: number;
    y: number;
    id: number;
    moved: boolean;
    touch: boolean;
    target: EventTarget | null;
  } | null>(null);
  /** The last two moves, for the speed at letting go. */
  const trail = useRef<{ x: number; y: number; t: number }[]>([]);
  /** The answer the drag would give if let go now, at half the threshold. */
  const [leaning, setLeaning] = useState<Direction | null>(null);
  const leaningNow = useRef<Direction | null>(null);
  /** Flying off: where to, how long it takes, and the answer to give once there. */
  const [leaving, setLeaving] = useState<{
    x: number;
    y: number;
    ms: number;
    dir: Direction;
  } | null>(null);
  const actions = useRef(opts);
  useLayoutEffect(() => {
    actions.current = opts;
  });

  /**
   * The card goes back to where its CSS puts it: from where it is, with its CSS transition (it
   * springs back). React never wrote these two, so it would not clear them.
   */
  const release = () => {
    const el = cardRef.current;
    if (el) {
      el.style.transform = "";
      el.style.transition = "";
    }
    leaningNow.current = null;
    setLeaning(null);
  };

  /** The flight under way, if any, as the last render had it. */
  const flying = useRef(leaving);
  useLayoutEffect(() => {
    flying.current = leaving;
  }, [leaving]);

  /** The card has gone: clear it and give its answer. */
  const land = (dir: Direction) => {
    flying.current = null;
    setLeaving(null);
    release();
    const a = actions.current;
    if (dir === "left") a.onLeft();
    else if (dir === "right") a.onRight();
    else if (dir === "down") a.onDown();
    else a.onUp();
  };

  const landed = useEffectEvent(land);
  useEffect(() => {
    if (!leaving) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const t = window.setTimeout(() => landed(leaving.dir), still ? 0 : leaving.ms);
    return () => window.clearTimeout(t);
  }, [leaving]);
  // Leaving the screen during a flight (Back, the ×) gives the card's answer now: it is saved.
  const gone = useEffectEvent((dir: Direction) => {
    const onGone = actions.current.onGone;
    if (onGone) onGone(dir);
    else land(dir);
  });
  useEffect(
    () => () => {
      if (flying.current) gone(flying.current.dir);
    },
    [],
  );

  const directionOf = (x: number, y: number, at: number): Direction | null => {
    if (Math.abs(x) >= at && Math.abs(x) > Math.abs(y)) return x < 0 ? "left" : "right";
    if (Math.abs(y) >= at && Math.abs(y) > Math.abs(x)) return y < 0 ? "up" : "down";
    return null;
  };

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!enabled || leaving) return;
      const top = Math.max(0, e.currentTarget.getBoundingClientRect().top);
      if (e.clientY - top < TOP_EDGE) return;
      start.current = {
        x: e.clientX,
        y: e.clientY,
        id: e.pointerId,
        moved: false,
        touch: e.pointerType === "touch",
        target: e.target,
      };
      trail.current = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const x = e.clientX - s.x;
      const y = e.clientY - s.y;
      if (!s.moved) {
        if (Math.hypot(x, y) < (s.touch ? MOVES_TOUCH : MOVES)) return;
        s.moved = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      trail.current = [...trail.current.slice(-1), { x: e.clientX, y: e.clientY, t: e.timeStamp }];
      const el = cardRef.current;
      if (el) {
        el.style.transition = "none";
        el.style.transform = `translate(${x}px, ${y}px) rotate(${tilt(x, TILT_PER)})`;
      }
      // A render only when the answer it would give changes.
      const lean = directionOf(x, y, THRESHOLD / 2);
      if (lean !== leaningNow.current) setLeaning((leaningNow.current = lean));
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const s = start.current;
      start.current = null;
      if (!s || s.id !== e.pointerId || !s.moved) return;
      const x = e.clientX - s.x;
      const y = e.clientY - s.y;
      // Fast at the end, and let go while still moving (not after holding still).
      // A flick goes the way the finger was going: a quick pull back toward the middle, or a
      // throw across the way the card sits, is no answer.
      const { fast, speed, vx, vy } = isFlick(trail.current, e.timeStamp);
      const flick = fast ? directionOf(x, y, FLICK_MIN) : null;
      const dir = directionOf(x, y, THRESHOLD) ?? (flick === directionOf(vx, vy, 0) ? flick : null);
      if (!dir) {
        release();
        if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < STILL_A_TAP) opts.onTap?.(s.target);
        return;
      }
      // Off screen along the throw: far enough that it is gone, from where it was let go.
      const far = Math.max(window.innerWidth, window.innerHeight) * 1.1;
      const to =
        dir === "up" || dir === "down"
          ? { x: x * 0.5, y: Math.sign(y) * far }
          : { x: Math.sign(x) * far, y: y + (y / Math.max(1, Math.abs(x))) * far * 0.3 };
      const ms = flightMs(Math.hypot(to.x - x, to.y - y), speed);
      setLeaving({ ...to, ms, dir });
    },
    onPointerCancel() {
      start.current = null;
      if (!leaving) release();
    },
  };

  /**
   * Throw the card the way an answer goes (a button or a key), as if it had been swiped: the
   * same flight, then the same action.
   */
  const fling = (dir: Direction) => {
    // A quick second answer: the card in flight lands now, so the next one is there for the
    // next tap. Not a second answer: that one is for a card not seen yet.
    if (leaving) {
      land(leaving.dir);
      return;
    }
    if (!enabled) return;
    const far = Math.max(window.innerWidth, window.innerHeight) * 1.1;
    const ms = MOTION.base;
    setLeaving(
      dir === "up"
        ? { x: 0, y: -far, ms, dir }
        : dir === "down"
          ? { x: 0, y: far, ms, dir }
          : { x: (dir === "left" ? -1 : 1) * far, y: 0, ms, dir },
    );
  };

  // The flight: from where the drag left the card (its own transform) to off the screen.
  const style: CSSProperties | undefined = leaving
    ? {
        transform: `translate(${leaving.x}px, ${leaving.y}px) rotate(${tilt(leaving.x, TILT_PER)})`,
        transition: `transform ${leaving.ms}ms ${MOTION.easeOut}`,
        pointerEvents: "none",
      }
    : undefined;

  return {
    handlers,
    fling,
    style,
    leaving: !!leaving,
    direction: leaving ? leaving.dir : enabled ? leaning : null,
  };
}
