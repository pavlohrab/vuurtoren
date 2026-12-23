import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { createTracker, GESTURE, pullPast, rubber, SHEET_MAX_SPEED } from "./gesture.js";
import { onPressLost, otherButton } from "./press.js";
import { type SpringRun, springTo } from "./springTo.js";

/** What needs the finger for itself: a swipe never starts there. */
const CONTROL = "input, textarea, select, [contenteditable='true'], [role='slider'], .k-slider";
const round = (n: number) => Math.round(n * 100) / 100 + 0;

function newLive() {
  return {
    press: null as {
      id: number;
      x: number;
      y: number;
      /** A swipe may start here; not at the screen's edge or on what scrolls sideways itself. */
      may: boolean;
      /** Null until the first 10 px. `"none"`: sideways, and nobody's. */
      axis: "x" | "none" | null;
      /** Where the track was when the finger took it. */
      base: number;
    } | null,
    tracker: createTracker(),
    /** Where the track is while it moves; null at rest, where CSS places it. */
    x: null as number | null,
    width: 1,
    /** The tab it is going to. */
    goal: 0,
    spring: null as SpringRun | null,
    /** The browser's click after a drag or a catch is no press. */
    noClick: false,
  };
}

/** Something from `target` up to `view` scrolls sideways by itself. */
function scrollsSideways(target: EventTarget | null, view: Element): boolean {
  let el = target instanceof Element ? target : view;
  while (el !== view && view.contains(el)) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX))
      return true;
    el = el.parentElement ?? view;
  }
  return false;
}

type Handler = (e: PointerEvent<HTMLElement>) => void;
export interface TabSwipe {
  handlers: {
    onPointerDown: Handler;
    onPointerMove: Handler;
    onPointerUp: Handler;
    onPointerCancel: Handler;
    onLostPointerCapture: Handler;
    onClickCapture(e: MouseEvent): void;
  };
  /** The panes move: the neighbors are live too. */
  sliding: boolean;
  /**
   * The tab changed. While the panes move they go on to it from where they are, and it says true;
   * at rest it does nothing.
   */
  follow(index: number): boolean;
  /** Ends any move at once, for another word. */
  stop(): void;
}

/**
 * The swipe between the panes of a card (element 8), side by side in `track`. The first 10 px pick
 * the axis for the whole press: sideways the panes and the rule under the tabs follow the finger,
 * and up or down is left to the pane's scroll and the sheet. It is a finger's or a pen's: a mouse
 * selects text there.
 */
export function useTabSwipe(o: {
  view: RefObject<HTMLElement | null>;
  track: RefObject<HTMLElement | null>;
  rule: RefObject<HTMLElement | null>;
  index: number;
  count: number;
  enabled: boolean;
  onIndex(i: number): void;
}): TabSwipe {
  const { view } = o;
  const opts = useRef(o);
  useLayoutEffect(() => {
    opts.current = o;
  });
  const live = useRef(newLive());
  const [sliding, setSliding] = useState(false);

  const place = (x: number) => {
    const s = live.current;
    const { track, rule } = opts.current;
    s.x = x;
    if (track.current) track.current.style.transform = `translateX(${round(x)}px)`;
    if (!rule.current) return;
    rule.current.style.transition = "none";
    rule.current.style.transform = `translateX(${round((-x / s.width) * 100)}%)`;
  };
  /** Stops the spring where it is. */
  const halt = () => {
    live.current.spring?.stop();
    live.current.spring = null;
  };
  /** At rest: CSS takes over from the transforms. */
  const rest = () => {
    const s = live.current;
    halt();
    s.press = null;
    s.x = null;
    for (const el of [opts.current.track.current, opts.current.rule.current])
      if (el) el.style.transform = el.style.transition = "";
    setSliding(false);
  };
  /** On the sheet spring to a tab, at the finger's speed `v` (px/ms). */
  const go = (index: number, v: number) => {
    const s = live.current;
    const el = opts.current.track.current;
    if (!el || s.x === null) return;
    halt();
    s.goal = index;
    const from = s.x;
    const goal = 0 - index * s.width;
    const speed = Math.max(-SHEET_MAX_SPEED, Math.min(SHEET_MAX_SPEED, v));
    const toward = Math.sign(goal - from) || Math.sign(speed);
    const run = springTo(
      el,
      { x: goal },
      "sheet",
      { x: speed * 1000 },
      {
        from: { x: from },
        draw: (c) => {
          const past = (c.x - goal) * toward;
          place(past > 0 ? goal + toward * rubber(past) : c.x);
        },
      },
    );
    s.spring = run;
    void run.finished.then(() => {
      if (s.spring === run) rest();
    });
  };

  /** From here the panes go where the finger goes. */
  const begin = (el: HTMLElement, id: number) => {
    const s = live.current;
    const p = s.press!;
    halt();
    if (s.x === null) {
      s.width = view.current?.clientWidth || 1;
      s.goal = opts.current.index;
      s.x = -s.goal * s.width;
    }
    const end = -(opts.current.count - 1) * s.width;
    // Past an end it gave a third of the pull: caught there, it counts back.
    const past = s.x > 0 ? s.x : Math.min(0, s.x - end);
    p.base = s.x - past + past / GESTURE.pullShare;
    p.axis = "x";
    s.noClick = true;
    el.setPointerCapture?.(id);
    setSliding(true);
  };
  /** The finger is gone without a word: back to its tab. */
  const drop = () => {
    const p = live.current.press;
    live.current.press = null;
    if (p?.axis === "x") go(opts.current.index, 0);
  };
  const lost = useEffectEvent(drop);
  useEffect(
    () =>
      onPressLost(
        () => {
          const p = live.current.press;
          return p && { id: p.id, type: "touch" };
        },
        () => lost(),
      ),
    [],
  );

  // Until the axis is known the sheet waits too, and once it is sideways the sheet never gets it.
  // The sheet listens on the box around this one.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const move = (e: TouchEvent) => {
      const p = live.current.press;
      if (!p) return;
      e.stopPropagation();
      if (p.axis === "x" && e.cancelable) e.preventDefault();
    };
    el.addEventListener("touchmove", move, { passive: false });
    return () => el.removeEventListener("touchmove", move);
  }, [view]);

  // A turned phone: the move was for the old width, so it ends.
  const turned = useEffectEvent(() => {
    const s = live.current;
    if (s.x !== null && view.current?.clientWidth !== s.width) rest();
  });
  useEffect(() => {
    const s = live.current;
    const onResize = () => turned();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      s.spring?.stop();
    };
  }, []);

  return {
    sliding,
    follow(index) {
      const s = live.current;
      if (s.x === null) return false;
      if (s.goal !== index) {
        s.press = null;
        go(index, 0);
      }
      return true;
    },
    stop() {
      if (live.current.x !== null) rest();
    },
    handlers: {
      onPointerDown(e) {
        const s = live.current;
        const el = e.currentTarget;
        // React also sends the events of a dialog that the content opened.
        if (!opts.current.enabled || !el.contains(e.target as Node)) return;
        if (!e.isPrimary || otherButton(e)) return;
        s.noClick = false;
        s.press = null;
        // The sheet moves: this press catches the sheet.
        if (e.pointerType === "mouse" || el.closest(".k-sheet[data-moving]")) return;
        const { clientX: x, clientY: y } = e;
        const edge = x < GESTURE.backZone || x > window.innerWidth - GESTURE.backZone;
        const own = e.target instanceof Element && e.target.closest(CONTROL) !== null;
        const may = !edge && !own && !scrollsSideways(e.target, el);
        s.press = { id: e.pointerId, x, y, may, axis: null, base: 0 };
        s.tracker.reset();
        s.tracker.add(x, y, e.timeStamp);
        if (s.spring) begin(el, e.pointerId);
      },
      onPointerMove(e) {
        const s = live.current;
        const p = s.press;
        if (!p || p.id !== e.pointerId) return;
        const dx = e.clientX - p.x;
        const dy = e.clientY - p.y;
        s.tracker.add(e.clientX, e.clientY, e.timeStamp);
        if (p.axis === null) {
          if (Math.hypot(dx, dy) < GESTURE.axisLock) return;
          if (Math.abs(dy) >= Math.abs(dx)) return void (s.press = null);
          if (!p.may) return void (p.axis = "none");
          begin(e.currentTarget, e.pointerId);
        }
        if (p.axis !== "x") return;
        const end = -(opts.current.count - 1) * s.width;
        const x = p.base + dx;
        place(x > 0 ? pullPast(x) : x < end ? end + pullPast(x - end) : x);
      },
      onPointerUp(e) {
        const s = live.current;
        const p = s.press;
        if (!p || p.id !== e.pointerId) return;
        s.press = null;
        if (p.axis !== "x" || s.x === null) return;
        const { index, count } = opts.current;
        const { vx } = s.tracker.velocity(e.timeStamp);
        // Where it is heading, and one tab at most.
        const ahead = s.x + index * s.width + GESTURE.sheetAhead * vx;
        const step = ahead < -s.width / 2 ? 1 : ahead > s.width / 2 ? -1 : 0;
        const to = Math.min(count - 1, Math.max(0, index + step));
        if (to !== index) {
          s.goal = to;
          flushSync(() => opts.current.onIndex(to));
        }
        // The caller may have kept the old tab.
        const now = opts.current.index;
        go(now, now === to ? vx : 0);
      },
      onPointerCancel(e) {
        if (live.current.press?.id === e.pointerId) drop();
      },
      // Only its own capture: a touch starts captured to the element under it.
      onLostPointerCapture(e) {
        if (e.target === e.currentTarget && live.current.press?.id === e.pointerId) drop();
      },
      onClickCapture(e) {
        // A key's or a screen reader's click has no press behind it.
        if (!live.current.noClick || e.detail === 0) return;
        live.current.noClick = false;
        e.preventDefault();
        e.stopPropagation();
      },
    },
  };
}
