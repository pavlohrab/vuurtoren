import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  createTracker,
  GESTURE,
  isDrag,
  pullPast,
  rubber,
  SHEET_MAX_SPEED,
  sheetRelease,
} from "./gesture.js";
import { MOTION } from "./motion.js";
import { letGoUnheard, onPressLost, otherButton } from "./press.js";
import { type SpringRun, springTo } from "./springTo.js";

export type SheetSize = "peek" | "full";
type Rest = SheetSize | "closed";
/** Where a sheet is while it moves, in px below its full place, and where its peek is. */
export type SheetPlace = { y: number; peek: number };

/** Below the screen it goes this much further, so its shadow leaves too. */
const SHADOW = 32;
/** What needs the finger for itself: a drag never starts there. */
const CONTROL = "input, textarea, select, [contenteditable='true'], [role='slider'], .k-slider";
/** What a tap on any part of it presses. */
const PRESSED =
  "button, a, label, summary, input, textarea, select, [role='button'], [role='link'], [role='tab'], [role='radio'], [role='checkbox'], [role='switch'], [role='option'], [role^='menuitem']";
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 100) / 100 + 0;

/** Everything the sheet keeps between events. Heights in px, `y` from its full place, down positive. */
function newLive() {
  return {
    /** Laid out in full and placed by its transform. */
    moving: false,
    /** A finger has dragged it since it last came to rest. */
    byFinger: false,
    y: 0,
    /** Where it rests at the peek, and where it is out of sight below the screen. */
    peek: 0,
    closed: 0,
    gone: 0,
    /** Its bottom edge at rest, from the top of the window. */
    floor: 0,
    /** Where it last came to rest, and where it is going. */
    rest: "closed" as Rest,
    goal: "closed" as Rest,
    spring: null as SpringRun | null,
    /** The spring's last frame and its speed there (px/ms). */
    frame: { y: 0, t: 0, v: 0 },
    /** The 200 ms exit, or a fade. */
    played: null as {
      anims: Animation[];
      timer: ReturnType<typeof setTimeout>;
      /** When the exit ends; null for a fade. */
      until: number | null;
    } | null,
    /** The scrim on its way to what belongs to the sheet's place, after a stopped fade. */
    catchUp: null as Animation | null,
    press: null as {
      id: number;
      type: string;
      x: number;
      y: number;
      /** Where the finger's travel is counted from. */
      from: number;
      base: number;
      /** Where the finger is now. */
      now: number;
      /** It may move the sheet: not a press on content that scrolls, until that is at its top. */
      free: boolean;
      following: boolean;
      /** It has gone far enough to be a drag. */
      dragged: boolean;
      /** The furthest it has been from its start: a drag that comes back is no tap. */
      far: number;
      /** It caught a sheet that was moving. */
      caught: boolean;
      /** What it caught was on its way out. */
      leaving: boolean;
      target: EventTarget | null;
    } | null,
    tracker: createTracker(),
    /**
     * A drag has just ended, or the press caught a moving sheet: the browser's click that follows
     * counts only in `only`, and nowhere when that is null.
     */
    mark: null as { only: Element | null; end(): void } | null,
  };
}

export interface DragSheetOptions {
  /** The sheet, its scrim and its scroll box, once they are in the page; null for a menu sheet. */
  el: HTMLElement | null;
  scrim: HTMLElement | null;
  body: HTMLElement | null;
  open: boolean;
  /** It has a peek under its full height. */
  peek: boolean;
  /** Where it rests: the caller's `size`. */
  at: SheetSize;
  /** The page stays live at the peek: the scrim comes in from halfway. */
  pageLive: boolean;
  /** It may move: no reduced motion. */
  moves: boolean;
  onSize(s: SheetSize): void;
  onClose(): void;
  /** Caught on its way out: it asks to be open again. */
  onReopen(): void;
  /** It has left; the caller unmounts it. */
  onGone(): void;
  /** Each place it is drawn at while it moves, and null once CSS lays it out at rest. */
  onPlace?: ((at: SheetPlace | null) => void) | undefined;
}

type Handler = (e: PointerEvent<HTMLElement>) => void;
export interface DragSheet {
  handlers: {
    onPointerDown: Handler;
    onPointerMove: Handler;
    onPointerUp: Handler;
    onPointerCancel: Handler;
    onLostPointerCapture: Handler;
  };
  /** While a finger drags it, whether it is past halfway to full; null otherwise. */
  pastHalf: boolean | null;
  /**
   * Calls `then` once no finger moves it and it rests again: now if none did, and never if the
   * return is called first.
   */
  afterDrag(then: () => void): () => void;
}

const within = (target: EventTarget | null, selector: string) =>
  target instanceof Element && target.closest(selector) !== null;

/** React also sends the sheet the events of a dialog that its content opened. */
const own = (e: { target: EventTarget; currentTarget: Element }) =>
  e.target instanceof Node && e.currentTarget.contains(e.target);

/** How far the finger is from where it went down. */
const away = (p: { x: number; y: number }, e: { clientX: number; clientY: number }) =>
  Math.hypot(e.clientX - p.x, e.clientY - p.y);

/** Every scroll box from `target` up to `body` is at its top. */
function atTop(target: EventTarget | null, body: HTMLElement): boolean {
  let el = target instanceof Element ? target : body;
  while (el !== body && body.contains(el)) {
    if (el.scrollTop > 0) return false;
    el = el.parentElement ?? body;
  }
  return body.scrollTop <= 0;
}

/**
 * The sheet that follows the finger (elements 7 and 8, `proto.js` `Card`). At rest CSS lays it
 * out at its peek or at full; while it moves it is laid out in full and only its transform
 * changes. It opens and lets go on the sheet spring, and a close by a tap or a key takes 200 ms.
 */
export function useDragSheet(o: DragSheetOptions): DragSheet {
  const { el, body, open, at, moves } = o;
  const opts = useRef(o);
  useLayoutEffect(() => {
    opts.current = o;
  });
  const live = useRef(newLive());
  const [pastHalf, setPastHalf] = useState<boolean | null>(null);
  const waiting = useRef(new Set<() => void>());

  const yAt = (r: Rest) => {
    const s = live.current;
    return r === "full" ? 0 : r === "peek" ? s.peek : s.gone;
  };

  /** Draws it `y` px below its full place, with the scrim that belongs there. */
  const place = (y: number) => {
    const s = live.current;
    const { el, scrim, pageLive } = opts.current;
    s.y = y;
    if (!el) return;
    opts.current.onPlace?.({ y, peek: s.peek });
    el.style.transform = `translateY(${round(y)}px)`;
    if (y < 0) el.style.setProperty("--sheet-over", `${round(-y)}px`);
    else el.style.removeProperty("--sheet-over");
    if (!scrim) return;
    const shade = pageLive
      ? s.peek > 0
        ? clamp01((0.5 - y / s.peek) / 0.5)
        : Number(s.goal === "full")
      : 1 - clamp01((y - s.peek) / Math.max(1, s.closed - s.peek));
    scrim.style.opacity = String(round(shade));
    scrim.style.visibility = shade > 0 ? "" : "hidden";
  };

  /** Measures both layouts, with the scroll kept, and leaves it laid out in full. */
  const measure = () => {
    const s = live.current;
    const { el, body, peek } = opts.current;
    if (!el) return;
    const scroll = body?.scrollTop ?? 0;
    const size = el.dataset["size"];
    el.removeAttribute("data-moving");
    if (peek) el.dataset["size"] = "peek";
    const short = el.offsetHeight;
    el.setAttribute("data-moving", "");
    const tall = el.offsetHeight;
    if (size) el.dataset["size"] = size;
    if (body && body.scrollTop !== scroll) body.scrollTop = scroll;
    const bottom = parseFloat(getComputedStyle(el).bottom) || 0;
    s.peek = peek ? tall - short : 0;
    s.closed = tall;
    s.gone = tall + bottom + SHADOW;
    s.floor = window.innerHeight - bottom;
  };

  /** Laid out in full, where it rests now. */
  const lift = () => {
    const s = live.current;
    if (!opts.current.el || s.moving) return;
    measure();
    s.moving = true;
    place(yAt(s.rest));
  };

  /** At rest: CSS takes over from the transform. */
  const land = (r: SheetSize) => {
    const s = live.current;
    const { el } = opts.current;
    place(yAt(r));
    s.moving = s.byFinger = false;
    s.rest = s.goal = r;
    el?.removeAttribute("data-moving");
    if (el) el.style.transform = "";
    opts.current.onPlace?.(null);
    for (const then of [...waiting.current]) then();
    waiting.current.clear();
  };

  /** Stops what moves it, where it is, with the scrim as it shows. */
  const halt = () => {
    const s = live.current;
    s.spring?.stop();
    s.spring = null;
    const { played, catchUp } = s;
    if (!played && !catchUp) return;
    s.played = s.catchUp = null;
    const { el, scrim } = opts.current;
    const seen = scrim ? getComputedStyle(scrim).opacity : "";
    if (played) {
      clearTimeout(played.timer);
      // The exit runs outside `place`, so where it is comes from the page.
      const now = el && s.moving ? getComputedStyle(el).transform : "";
      const y = typeof DOMMatrix === "function" && now ? new DOMMatrix(now).m42 : s.y;
      for (const a of played.anims) a.cancel();
      if (s.moving) place(y);
    }
    catchUp?.cancel();
    if (!scrim || !seen) return;
    scrim.style.opacity = seen;
    scrim.style.visibility = Number(seen) > 0 ? "" : "hidden";
  };

  /**
   * The exit's fade is ahead of the sheet, so a sheet caught early shows less scrim than belongs
   * to its place. It gets there in 200 ms at an even pace. The animation has no end of its own: it
   * goes to the opacity in the style, which `place` keeps with the finger.
   */
  const shade = () => {
    const s = live.current;
    const { scrim } = opts.current;
    if (!scrim) return;
    const seen = scrim.style.opacity || "1";
    place(s.y);
    if (Math.abs(Number(seen) - Number(scrim.style.opacity)) < 0.01) return;
    s.catchUp =
      scrim.animate?.([{ opacity: seen, visibility: "visible" }, {}], {
        duration: MOTION.base,
        easing: "linear",
      }) ?? null;
  };

  /** Plays it to an end and calls `then`, by a timer: an animation's own event may not come. */
  const play = (
    el: HTMLElement,
    frames: Keyframe[],
    ms: number,
    then: () => void,
    until: number | null = null,
  ) => {
    const { scrim } = opts.current;
    const timing = { duration: ms, easing: MOTION.easeOut, fill: "both" } as const;
    const out = live.current.goal === "closed";
    const shade = scrim?.style.opacity || "1";
    const anims = [
      el.animate?.(frames, timing),
      scrim?.animate?.([{ opacity: out ? shade : 0 }, { opacity: out ? 0 : shade }], timing),
    ].filter((a) => a !== undefined);
    const run = {
      anims,
      until,
      timer: setTimeout(() => {
        if (live.current.played !== run) return;
        live.current.played = null;
        // One that has left keeps its last frame until it is off the page.
        if (!out || opts.current.open) for (const a of anims) a.cancel();
        then();
      }, ms),
    };
    live.current.played = run;
  };

  /** It has left. A caller that kept it open gets it back. */
  const left = () => {
    const s = live.current;
    s.rest = "closed";
    if (!opts.current.open) return opts.current.onGone();
    if (s.moving) place(s.gone);
    go(opts.current.at);
  };
  const fadeOut = (el: HTMLElement) =>
    play(el, [{ opacity: 1 }, { opacity: 0 }], MOTION.fast, left);

  /** Out from where it is, in what is left of the 200 ms. */
  const leave = (until: number) => {
    const s = live.current;
    const { el } = opts.current;
    const at = (y: number) => ({ transform: `translateY(${round(y)}px)` });
    const ms = Math.max(0, until - performance.now());
    if (el) play(el, [at(s.y), at(s.gone)], ms, left, until);
  };

  /** On the sheet spring to a rest, or out, at the finger's speed `v` (px/ms, down positive). */
  const spring = (to: Rest, v: number) => {
    const s = live.current;
    const { el } = opts.current;
    if (!el) return;
    const goal = yAt(to);
    // Pulled past the top, a flick up has nowhere to go.
    const speed = s.y < 0 && v < 0 ? 0 : Math.max(-SHEET_MAX_SPEED, Math.min(SHEET_MAX_SPEED, v));
    const toward = Math.sign(goal - s.y) || Math.sign(speed);
    s.frame = { y: s.y, t: performance.now(), v: speed };
    const run = springTo(
      el,
      { y: goal },
      "sheet",
      { y: speed * 1000 },
      {
        from: { y: s.y },
        draw: (c) => {
          const t = performance.now();
          const { frame } = s;
          if (t <= frame.t) s.frame = { ...frame, y: c.y };
          else s.frame = { y: c.y, t, v: (c.y - frame.y) / (t - frame.t) };
          const past = (c.y - goal) * toward;
          place(past > 0 ? goal + toward * rubber(past) : c.y);
          // Nothing to see any more: it rests, so the next touch is for the content.
          if (to !== "closed" && Math.abs(past) < 0.5 && Math.abs(s.frame.v) < 0.02 && s.spring) {
            s.spring.stop();
            s.spring = null;
            land(to);
          }
        },
      },
    );
    s.spring = run;
    void run.finished.then(() => {
      if (s.spring !== run) return;
      s.spring = null;
      if (to === "closed") left();
      else land(to);
    });
  };

  /** Goes to a rest, or out. Under reduced motion a rest is taken at once and an exit fades. */
  const go = (to: Rest, v = 0) => {
    const s = live.current;
    const { el, moves } = opts.current;
    if (!el) return;
    halt();
    s.goal = to;
    lift();
    if (!moves && to === "closed") return fadeOut(el);
    shade();
    if (moves || to === "closed") spring(to, v);
    else land(to);
  };

  /** A finger let go, or was lost: it settles there, and the caller hears of a new rest. */
  const settle = (to: Rest, v: number) => {
    const s = live.current;
    const { at, open } = opts.current;
    // Caught on its way out by a finger, but its owner kept it closed: it goes on out.
    if (!open) to = "closed";
    if (to === "closed" || to === at) {
      setPastHalf(null);
      go(to, v);
      if (to === "closed" && open) opts.current.onClose();
      return;
    }
    // The caller may keep the old size, so it answers before anything moves.
    s.goal = to;
    flushSync(() => {
      setPastHalf(null);
      opts.current.onSize(to);
    });
    const now = opts.current;
    if (now.open) go(now.at, now.at === to ? v : 0);
  };

  /**
   * Its content or the window changed size while it moves: its top edge stays where it is on the
   * screen, but no higher than a pull takes it, and it goes on to where its rest is now.
   */
  const remeasure = () => {
    const s = live.current;
    const was = { tall: s.closed, floor: s.floor, peek: s.peek };
    if (!s.moving) return;
    measure();
    if (s.closed === was.tall && s.floor === was.floor && s.peek === was.peek) return;
    const run = s.spring;
    const until = s.played?.until ?? null;
    // The browser draws an exit, so it is stopped to know where it is.
    if (until !== null) halt();
    const grown = s.closed - was.tall - (s.floor - was.floor);
    const y = Math.max(pullPast(-Infinity), s.y + grown);
    const p = s.press;
    if (p?.following) {
      p.from = p.now;
      p.base = y < 0 ? y / GESTURE.pullShare : y;
    }
    if (until !== null) {
      // The scrim fades on from what it shows, which is not what `place` gives for `y`.
      s.y = y;
      return leave(until);
    }
    run?.stop();
    s.spring = null;
    place(y);
    if (run) {
      const on = s.frame.v * (yAt(s.goal) - y) > 0;
      spring(s.goal, on ? s.frame.v : 0);
    }
  };

  // It opens, or turns round if it was leaving; it closes unless a flick already took it.
  useLayoutEffect(() => {
    const s = live.current;
    if (!el) return;
    if (open) {
      const { at, moves } = opts.current;
      if (s.goal === at) return;
      // Caught on its way out and opened at another size: the finger lets go of it.
      drop();
      setPastHalf(null);
      go(at);
      if (!moves) play(el, [{ opacity: 0 }, { opacity: 1 }], MOTION.fast, () => {});
      return;
    }
    drop();
    setPastHalf(null);
    if (s.goal === "closed") return;
    halt();
    s.goal = "closed";
    if (!opts.current.moves) return fadeOut(el);
    lift();
    leave(performance.now() + MOTION.base);
  }, [el, open]);

  // The caller, or the handle, gave it another size.
  useLayoutEffect(() => {
    const s = live.current;
    if (!el || !open || s.goal === at || s.goal === "closed") return;
    drop();
    s.byFinger = false;
    setPastHalf(null);
    go(at);
    if (!moves) play(el, [{ opacity: 0 }, { opacity: 1 }], MOTION.fast, () => {});
  }, [at]);

  // Reduced motion came while it was on its way: it is there at once, or fades out.
  useLayoutEffect(() => {
    const s = live.current;
    if (moves || !el || !s.spring) return;
    go(s.goal);
  }, [moves]);

  // Gone from the page: nothing keeps drawing, and the next opening starts afresh.
  useLayoutEffect(() => {
    if (!el) return;
    return () => {
      const s = live.current;
      s.spring?.stop();
      if (s.played) clearTimeout(s.played.timer);
      unmark();
      live.current = newLive();
    };
  }, [el]);

  const drop = () => {
    const s = live.current;
    const p = s.press;
    s.press = null;
    for (const mark of ["data-drag", "data-held"]) opts.current.el?.removeAttribute(mark);
    return p;
  };
  const lost = () => {
    const p = drop();
    if (p && (p.following || p.caught)) settle(opts.current.at, 0);
  };
  useEffect(() => {
    if (!el) return;
    return onPressLost(() => live.current.press, lost);
  }, [el]);

  useEffect(() => {
    if (!el || typeof ResizeObserver !== "function") return;
    const seen = new ResizeObserver(remeasure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);

  // A pull down at the top of the content moves the sheet. Only a listener that is not passive
  // can keep the browser from scrolling, and React adds passive ones.
  useEffect(() => {
    if (!body || !el) return;
    let x = 0;
    let y = 0;
    const start = (e: TouchEvent) => {
      x = e.touches[0]?.clientX ?? 0;
      y = e.touches[0]?.clientY ?? 0;
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length > 1 || !e.cancelable) return;
      const p = live.current.press;
      if (p?.free) return e.preventDefault();
      if (within(e.target, CONTROL)) return;
      const down = t.clientY - y;
      if (down <= Math.abs(t.clientX - x) || !atTop(e.target, body)) return;
      e.preventDefault();
      if (!p) return;
      p.free = true;
      p.from = p.now = t.clientY;
      follow(p);
    };
    body.addEventListener("touchstart", start, { passive: true });
    body.addEventListener("touchmove", move, { passive: false });
    return () => {
      body.removeEventListener("touchstart", start);
      body.removeEventListener("touchmove", move);
    };
  }, [el, body]);

  type Press = NonNullable<ReturnType<typeof newLive>["press"]>;
  /** From here the sheet goes where the finger goes. */
  const follow = (p: Press) => {
    const s = live.current;
    halt();
    lift();
    shade();
    p.following = s.byFinger = true;
    // The pull past the top is a third of the finger's: caught there, it counts back.
    p.base = s.y < 0 ? s.y / GESTURE.pullShare : s.y;
    opts.current.el?.setAttribute("data-drag", "");
  };

  const unmark = () => {
    live.current.mark?.end();
    live.current.mark = null;
  };
  /**
   * The browser may send the click of the press that is ending now, or of one that caught the
   * sheet, where the finger is by then: on another row, the scrim or the page. It counts only in
   * `only`. The focus moves on mousedown, and with it a phone's keyboard comes up, so that goes
   * the same way. It holds until that click, the next press anywhere, or the end of the sheet.
   *
   * A finger's or a mouse's click counts from 1. A key's, a screen reader's or a voice's has 0: it
   * has no press behind it, so it passes and the mark stays.
   */
  const mark = (only: Element | null) => {
    unmark();
    const late = (e: MouseEvent) => {
      if (e.detail === 0) return;
      if (!(e.target instanceof Node && live.current.mark?.only?.contains(e.target))) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (e.type === "click") unmark();
    };
    const pressed = (e: globalThis.PointerEvent) => {
      // A second finger is no new press while the first one is down.
      if (!live.current.press || e.isPrimary) unmark();
    };
    window.addEventListener("mousedown", late, true);
    window.addEventListener("click", late, true);
    window.addEventListener("pointerdown", pressed, true);
    live.current.mark = {
      only,
      end() {
        window.removeEventListener("mousedown", late, true);
        window.removeEventListener("click", late, true);
        window.removeEventListener("pointerdown", pressed, true);
      },
    };
  };

  return {
    pastHalf,
    afterDrag(then) {
      if (!live.current.byFinger) then();
      else waiting.current.add(then);
      return () => void waiting.current.delete(then);
    },
    handlers: {
      onPointerDown(e) {
        if (!own(e)) return;
        const s = live.current;
        const { el, at, peek } = opts.current;
        // A second finger waits; a first one means the end of the last press was never heard.
        if (s.press && !e.isPrimary) return;
        if (!el || otherButton(e)) return;
        drop();
        const leaving = s.goal === "closed";
        const caught = leaving ? s.spring !== null || s.played !== null : s.moving;
        if (leaving ? !caught : !caught && within(e.target, CONTROL)) return;
        const p: Press = {
          id: e.pointerId,
          type: e.pointerType,
          x: e.clientX,
          y: e.clientY,
          from: e.clientY,
          now: e.clientY,
          base: 0,
          free: caught || within(e.target, ".k-sheet-strip") || (peek && at === "peek"),
          following: false,
          dragged: false,
          far: 0,
          caught,
          leaving,
          target: e.target,
        };
        s.press = p;
        // Its layers are there before the first move (sheet.css).
        if (p.free) el.setAttribute("data-held", "");
        s.tracker.reset();
        s.tracker.add(e.clientX, e.clientY, e.timeStamp);
        // On the pressed element, so that its click stays its own.
        if (p.free && e.target instanceof Element) e.target.setPointerCapture?.(e.pointerId);
        if (leaving) s.goal = at;
        if (caught) follow(p);
        // Its handle only catches it, and so does anything on one that was leaving.
        if (caught && e.target instanceof Element)
          mark(
            leaving || within(e.target, ".k-sheet-strip")
              ? null
              : (e.target.closest("label") ?? e.target.closest(PRESSED) ?? e.target),
          );
        if (!leaving) return;
        opts.current.onReopen();
      },
      onPointerMove(e) {
        const s = live.current;
        const p = s.press;
        if (!p || p.id !== e.pointerId) return;
        p.far = Math.max(p.far, away(p, e));
        if (!p.free) return;
        if (letGoUnheard(p.type, e.buttons)) return lost();
        p.now = e.clientY;
        s.tracker.add(e.clientX, e.clientY, e.timeStamp);
        if (!p.dragged && isDrag(e.clientX - p.x, e.clientY - p.y, p.type)) {
          p.dragged = true;
          if (!p.following) follow(p);
          // Not before: a captured press gives no click on what is under it.
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }
        if (!p.following) return;
        const y = p.base + (e.clientY - p.from);
        place(y < 0 ? pullPast(y) : y);
        if (opts.current.pageLive && s.peek > 0) setPastHalf(s.y < s.peek / 2);
      },
      onPointerUp(e) {
        const s = live.current;
        if (s.press?.id !== e.pointerId) return;
        const p = drop()!;
        if (!p.following) return;
        const { at, peek } = opts.current;
        // Caught and let go where it was, it goes on. One on its way out goes where it is nearer.
        if (!p.dragged && !p.leaving) return settle(at, 0);
        const { vy } = s.tracker.velocity(e.timeStamp);
        const rests = { full: 0, closed: s.closed, ...(peek ? { peek: s.peek } : {}) };
        const to = sheetRelease({ y: s.y, v: vy, rests });
        settle(to, vy);
        const near = Math.max(p.far, away(p, e)) <= GESTURE.stillATap;
        // On a phone the finger moves while it taps, and a captured press gives no click.
        if (near && !p.caught && to === at)
          p.target?.dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              clientX: p.x,
              clientY: p.y,
            }),
          );
        // The press that caught it has its mark already, and now it is a drag.
        if (s.mark) return void (s.mark.only = null);
        mark(null);
        const { mark: mine } = s;
        setTimeout(() => {
          if (live.current.mark === mine) unmark();
        }, 0);
      },
      onPointerCancel(e) {
        if (live.current.press?.id === e.pointerId) lost();
      },
      // Only the sheet's own capture: a touch starts captured to the element under it, and the
      // sheet taking the capture fires lostpointercapture there, which bubbles here.
      onLostPointerCapture(e) {
        if (e.target === e.currentTarget && live.current.press?.id === e.pointerId) lost();
      },
    },
  };
}
