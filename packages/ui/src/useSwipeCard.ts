/**
 * The card that swipes (spec R5), one hook for Sort new words (`axes: "x"`) and Review
 * (`"xy"`). The handlers go on the screen's zone, so a swipe can start anywhere; the pointer is
 * captured only once the press passes R4's threshold, so a tap stays a native click. The card
 * follows the finger 1 to 1 with its tilt, written on the element: the hook renders only when
 * `leaning` or the tenth of `lean` changes.
 *
 * A decided card is answered at once and a copy of it flies off, so the real card is ready for
 * the next answer. A short drag springs back on the card spring and can be caught on the way.
 * The next card rises (`rise()`) in the same transform the drag writes, so a grab during the
 * rise takes it and the rise finishes under the finger.
 *
 * On `"x"` the card also carries `data-lean="left|right"` while it leans, beside `--lean`, so the
 * sort card's label can show on its side; a button's copy gets its side with `--lean: 1`.
 */
import {
  type PointerEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  createTracker,
  decideSwipe,
  type Direction,
  directionOf,
  GESTURE,
  isDrag,
  throwEasing,
  throwEnd,
  throwMs,
  tiltDeg,
  type Velocity,
} from "./gesture.js";
import { MOTION, useMotion } from "./motion.js";
import { hovers, letGoUnheard, onPressLost, otherButton } from "./press.js";
import { type SpringRun, springTo } from "./springTo.js";

/**
 * On a card that swipes down (`"xy"`), a press this close (px) to the top of the zone is left to
 * the system: on Android a swipe down from there opens the notification shade.
 */
const TOP_EDGE = 24;
const STILL: Velocity = { vx: 0, vy: 0, speed: 0 };

/** `--ease-out` for motion drawn frame by frame, as `proto.js` `bezier()`. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const f = (t: number, a: number, b: number) =>
    3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 24; i++) {
      t = (lo + hi) / 2;
      if (f(t, x1, x2) < x) lo = t;
      else hi = t;
    }
    return f(t, y1, y2);
  };
}
const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = (MOTION.easeOut.match(/[\d.]+/g) ?? []).map(Number);
const easeOut = bezier(x1, y1, x2, y2);
/** Rounded, so a value near 0 never prints as "1e-7", which CSS does not read. */
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places + 0;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Everything the gesture keeps between events. */
function newLive() {
  return {
    x: 0,
    y: 0,
    leaning: null as Direction | null,
    lean: 0,
    press: null as {
      /** Where the card's travel is counted from. */
      x: number;
      y: number;
      /** Where the pointer went down. */
      start: { x: number; y: number };
      /**
       * It landed while the card was disabled (the last answer is being saved): the card follows
       * it from the finger's place once it is enabled.
       */
      waiting: boolean;
      id: number;
      type: string;
      moved: boolean;
      /** It caught a card on its way back: no tap, as in `proto.js`. */
      caught: boolean;
      base: { x: number; y: number };
      target: EventTarget | null;
    } | null,
    tracker: createTracker(),
    rise: { p: 1, t0: 0, raf: 0, timer: 0 as ReturnType<typeof setTimeout> | 0 },
    spring: null as SpringRun | null,
    /** The card goes back after a press whose end was lost: the next press finds it at rest. */
    astray: false,
    copy: null as {
      el: HTMLElement;
      anim: Animation;
      timer: ReturnType<typeof setTimeout>;
    } | null,
  };
}
type Live = ReturnType<typeof newLive>;

/** The copy in flight lands at once. */
function landCopy(s: Live) {
  const c = s.copy;
  if (!c) return;
  s.copy = null;
  clearTimeout(c.timer);
  c.anim.cancel();
  c.el.remove();
}

export interface SwipeCardOptions {
  /** The card that follows the finger. */
  card: RefObject<HTMLElement | null>;
  /** `"x"`: sideways only (the sort card). `"xy"`: four ways by the larger axis (Review). */
  axes: "x" | "xy";
  enabled: boolean;
  /** The screen's own Movement setting; off moves as under reduced motion. */
  motion?: boolean;
  /** The rise also goes from opacity 0.6 (Review). */
  riseOpacity?: boolean;
  /**
   * Where the thrown copy goes. By default right after the card, in its parent; with a host
   * (Review passes the app root, since its zone may clip the copy) it is placed fixed at the
   * card's box.
   */
  copyHost?: () => HTMLElement;
  /**
   * Attributes the screen renders on the card that the thrown copy must not carry (Review's
   * colored edge, the rise's `data-enter`): taken off the copy before it is placed.
   */
  copyStrip?: readonly string[];
  onDecide(dir: Direction, via: "swipe" | "button" | "key"): void;
  /**
   * A captured drag that ended within 24 px of its start with no answer: still a tap. On a
   * phone the finger moves while it taps, and once the pointer is captured the card's own click
   * never comes. `target` is where the press started.
   */
  onTap?(target: EventTarget | null): void;
}

type Handler = (e: PointerEvent<HTMLElement>) => void;
export interface SwipeCard {
  handlers: {
    onPointerDown: Handler;
    onPointerMove: Handler;
    onPointerUp: Handler;
    onPointerCancel: Handler;
    onLostPointerCapture: Handler;
  };
  /** The answer a let-go would give, named from 45 px (Review's colored edge). */
  leaning: Direction | null;
  /**
   * 0 at 20 px sideways to 1 at 90 px, in tenths (the sort card's label); `--lean` on the card is
   * exact. Always 0 on `"xy"`, which has no label.
   */
  lean: number;
  /** Answers by a button (the card is thrown in 200 ms) or a key (nothing flies). */
  decide(dir: Direction, via: "button" | "key"): void;
  /** The next card rises from scale 0.96 and 8 px lower in 200 ms; under reduced motion it fades in. */
  rise(): void;
  /**
   * Ends a running rise, drag or spring back at once: a card that comes back (an undo, a failed
   * save) is simply there, and a swipe of the last card does not answer it. Under reduced
   * motion the 150 ms fade goes on to its end.
   */
  settle(): void;
}

export function useSwipeCard(o: SwipeCardOptions): SwipeCard {
  const { card, axes } = o;
  const moving = useMotion(o.motion);
  const opts = useRef(o);
  const movingNow = useRef(moving);
  useLayoutEffect(() => {
    opts.current = o;
    movingNow.current = moving;
  });
  const [leaning, setLeaning] = useState<Direction | null>(null);
  const [lean, setLean] = useState(0);
  /** Everything the gesture keeps between events; none of it renders. */
  const live = useRef(newLive());

  /** Draws the card at (x, y) with its tilt, and the rise while it runs (`proto.js` `place`). */
  const place = (x: number, y: number) => {
    const s = live.current;
    s.x = x;
    s.y = y;
    const el = card.current;
    if (!el) return;
    const e = easeOut(s.rise.p);
    const rising = e < 1;
    const px = round(x, 3);
    el.style.transform =
      px || y || rising
        ? `translate(${px}px, ${round(y + 8 * (1 - e), 3)}px) rotate(${tiltDeg(px)}deg)` +
          (rising ? ` scale(${round(0.96 + 0.04 * e, 4)})` : "")
        : "";
    if (opts.current.riseOpacity) el.style.opacity = rising ? String(round(0.6 + 0.4 * e, 3)) : "";
    const side = clamp01((Math.abs(x) - GESTURE.labelFrom) / (GESTURE.decides - GESTURE.labelFrom));
    if (side) el.style.setProperty("--lean", String(round(side, 3)));
    else el.style.removeProperty("--lean");
    // The sort card's label shows on the side it leans to, as much as `--lean` says.
    if (axes === "x" && side) el.setAttribute("data-lean", x < 0 ? "left" : "right");
    else if (axes === "x") el.removeAttribute("data-lean");
    const d = directionOf(x, y, GESTURE.leanAt, axes);
    if (d !== s.leaning) setLeaning((s.leaning = d));
    // Only the sort card shows a label that grows with the lean; Review's card renders only
    // when the answer it would give changes.
    const tenth = axes === "x" ? Math.round(side * 10) / 10 : 0;
    if (tenth !== s.lean) setLean((s.lean = tenth));
  };

  const endRise = () => {
    const r = live.current.rise;
    cancelAnimationFrame(r.raf);
    if (r.timer) clearTimeout(r.timer);
    r.raf = 0;
    r.timer = 0;
    r.p = 1;
  };

  /** Stops a spring back where it is; returns that place, or null when none ran. */
  const halt = () => {
    const s = live.current;
    s.astray = false;
    const run = s.spring;
    s.spring = null;
    return run ? run.stop() : null;
  };

  const springBack = (v: Velocity) => {
    const el = card.current;
    if (!el) return;
    const s = live.current;
    if (!movingNow.current) return place(0, 0);
    const run = springTo(
      el,
      axes === "x" ? { x: 0 } : { x: 0, y: 0 },
      "card",
      { x: v.vx * 1000, y: v.vy * 1000 },
      { from: { x: s.x, y: s.y }, draw: (c) => place(c.x, c.y) },
    );
    s.spring = run;
    void run.finished.then(() => {
      if (s.spring === run) s.spring = null;
    });
  };

  /** A copy of the card flies off along R4's throw from where it was let go (`proto.js` `fly`). */
  const throwCopy = (
    el: HTMLElement,
    copy: HTMLElement,
    dir: Direction,
    via: "swipe" | "button",
    at: { x: number; y: number },
    from: string,
    v: Velocity,
  ) => {
    copy.removeAttribute("id");
    for (const n of copy.querySelectorAll("[id]")) n.removeAttribute("id");
    copy.removeAttribute("data-swipe-card");
    for (const name of opts.current.copyStrip ?? []) copy.removeAttribute(name);
    copy.setAttribute("aria-hidden", "true");
    copy.inert = true;
    copy.classList.add("k-swipe-copy");
    // Measured with the card back at rest.
    const r = el.getBoundingClientRect();
    const host = opts.current.copyHost?.();
    if (host) {
      Object.assign(copy.style, {
        position: "fixed",
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        margin: "0",
      });
      host.append(copy);
    } else el.after(copy);
    // A clone starts at its top: a card scrolled down flies as it was.
    if (el.scrollTop) copy.scrollTop = el.scrollTop;
    // A button throws the card with its label in full, as a drag past 90 px would.
    if (via === "button" && axes === "x") {
      copy.setAttribute("data-lean", dir === "left" ? "left" : "right");
      copy.style.setProperty("--lean", "1");
    }
    let anim: Animation;
    let ms: number;
    if (!movingNow.current) {
      // Under reduced motion it fades out where it was let go.
      copy.style.opacity = "";
      ms = MOTION.fast;
      anim = copy.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: ms,
        easing: MOTION.easeOut,
        fill: "forwards",
      });
    } else {
      const end = throwEnd(
        dir,
        at,
        { width: r.width, height: r.height, top: r.top },
        { height: window.innerHeight },
        axes,
      );
      const speed = axes === "x" ? Math.abs(v.vx) : v.speed;
      ms = via === "button" ? MOTION.base : throwMs(end.distance, speed);
      const easing = via === "button" ? MOTION.easeOut : throwEasing(end.distance, speed);
      anim = copy.animate(
        [
          { transform: from, opacity: 1 },
          { opacity: 1, offset: 0.6 },
          { transform: `translate(${end.x}px, ${end.y}px) rotate(${end.rotate}deg)`, opacity: 0 },
        ],
        { duration: ms, easing, fill: "forwards" },
      );
    }
    const s = live.current;
    // Gone on finish, on cancel, or at its time even when no animation event comes.
    const done = () => {
      if (s.copy?.el !== copy) return;
      landCopy(s);
    };
    anim.onfinish = done;
    anim.oncancel = done;
    s.copy = { el: copy, anim, timer: setTimeout(done, ms) };
  };

  const answer = (dir: Direction, via: "swipe" | "button" | "key", v: Velocity = STILL) => {
    if (!opts.current.enabled) return;
    const s = live.current;
    // A second answer during a flight lands the first copy, then answers the next card.
    landCopy(s);
    halt();
    s.press = null;
    endRise();
    const el = card.current;
    const at = { x: s.x, y: s.y };
    const from = el?.style.transform || "none";
    // Cloned before the card goes back to rest, so the copy keeps its lean and rise.
    const copy = el && via !== "key" ? (el.cloneNode(true) as HTMLElement) : null;
    place(0, 0);
    if (el && copy && via !== "key") throwCopy(el, copy, dir, via, at, from, v);
    opts.current.onDecide(dir, via);
  };

  const rise = () => {
    const s = live.current;
    const r = s.rise;
    endRise();
    if (!movingNow.current) {
      place(s.x, s.y);
      card.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: MOTION.fast,
        easing: MOTION.easeOut,
      });
      return;
    }
    r.t0 = performance.now();
    r.p = 0;
    place(s.x, s.y);
    const tick = () => {
      r.p = Math.min(1, (performance.now() - r.t0) / MOTION.base);
      place(s.x, s.y);
      r.raf = r.p < 1 ? requestAnimationFrame(tick) : 0;
    };
    r.raf = requestAnimationFrame(tick);
    // The end lands on time even when frames do not come (a hidden tab).
    r.timer = setTimeout(() => {
      endRise();
      place(s.x, s.y);
    }, MOTION.base);
  };

  // Leaving the screen: the copy goes and nothing keeps drawing. The answer was given at the throw.
  useEffect(() => {
    const s = live.current;
    return () => {
      landCopy(s);
      cancelAnimationFrame(s.rise.raf);
      if (s.rise.timer) clearTimeout(s.rise.timer);
      s.spring?.stop();
      s.spring = null;
    };
  }, []);

  /** The press is over with no answer. What a finger let go can be caught on its way back. */
  const drop = (astray: boolean) => {
    const s = live.current;
    const p = s.press;
    s.press = null;
    if (!p?.moved) return;
    springBack(STILL);
    s.astray = astray;
  };
  const cancel: Handler = (e) => {
    const p = live.current.press;
    if (p?.id === e.pointerId) drop(hovers(p.type));
  };

  // A finger's drag goes on when the window loses the focus: its release still comes.
  const lost = useEffectEvent((why: "end" | "menu" | "blur") => {
    if (why === "blur" && !hovers(live.current.press?.type ?? "")) return;
    drop(true);
  });
  useEffect(() => onPressLost(() => live.current.press, lost), []);

  const enabledIs = useEffectEvent((on: boolean) => {
    const p = live.current.press;
    if (!p) return;
    if (on) p.waiting = false;
    // Disabled in the middle of a drag (Undo by a key): the release belongs to another card.
    else if (!p.waiting) drop(true);
  });
  useLayoutEffect(() => enabledIs(o.enabled), [o.enabled]);

  return {
    handlers: {
      onPointerDown(e) {
        const s = live.current;
        // A second finger waits; a first one means the end of the last press was never heard.
        if (s.press && !e.isPrimary) return;
        if (otherButton(e)) return;
        drop(true);
        if (s.astray) {
          halt();
          place(0, 0);
        }
        const el = card.current;
        // A card on its way back is caught at once, wherever the press lands on it.
        const waiting = !opts.current.enabled;
        const caught = !waiting && !!s.spring && !!el && el.contains(e.target as Node);
        // Only a card that swipes down meets the notification shade.
        if (!caught && axes === "xy") {
          const top = Math.max(0, e.currentTarget.getBoundingClientRect().top);
          if (e.clientY - top < TOP_EDGE) return;
        }
        const base = caught ? (halt() ?? { x: s.x, y: s.y }) : { x: s.x, y: s.y };
        s.press = {
          x: e.clientX,
          y: e.clientY,
          start: { x: e.clientX, y: e.clientY },
          waiting,
          id: e.pointerId,
          type: e.pointerType,
          moved: caught,
          caught,
          base,
          target: e.target,
        };
        s.tracker.reset();
        s.tracker.add(e.clientX, e.clientY, e.timeStamp);
        if (caught) e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      onPointerMove(e) {
        const p = live.current.press;
        if (!p || p.id !== e.pointerId) return;
        if (letGoUnheard(p.type, e.buttons)) return drop(true);
        if (p.waiting) {
          p.x = e.clientX;
          p.y = e.clientY;
          live.current.tracker.reset();
          live.current.tracker.add(e.clientX, e.clientY, e.timeStamp);
          return;
        }
        const dx = e.clientX - p.x;
        const dy = e.clientY - p.y;
        if (!p.moved) {
          if (!isDrag(dx, dy, p.type)) return;
          p.moved = true;
          p.base = halt() ?? { x: live.current.x, y: live.current.y };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }
        live.current.tracker.add(e.clientX, e.clientY, e.timeStamp);
        place(p.base.x + dx, axes === "x" ? p.base.y : p.base.y + dy);
      },
      onPointerUp(e) {
        const s = live.current;
        const p = s.press;
        if (!p || p.id !== e.pointerId) return;
        s.press = null;
        if (!p.moved) return;
        const v = s.tracker.velocity(e.timeStamp);
        const dir = decideSwipe(s.x, s.y, v, axes);
        if (dir) return answer(dir, "swipe", v);
        springBack(v);
        if (
          !p.caught &&
          Math.hypot(e.clientX - p.start.x, e.clientY - p.start.y) < GESTURE.stillATap
        )
          opts.current.onTap?.(p.target);
      },
      onPointerCancel: cancel,
      // Only the zone's own capture: a touch starts captured to the element under it (the card),
      // and the zone taking the capture fires lostpointercapture there, which bubbles here.
      onLostPointerCapture(e) {
        if (e.target === e.currentTarget) cancel(e);
      },
    },
    leaning,
    lean,
    decide: (dir, via) => answer(dir, via),
    rise,
    settle() {
      const s = live.current;
      const rising = s.rise.p < 1;
      if (!s.press?.moved && !s.spring && !rising) return;
      // A press that has not moved yet may still take the card that is here now.
      if (s.press?.moved) s.press = null;
      halt();
      endRise();
      place(0, 0);
    },
  };
}
