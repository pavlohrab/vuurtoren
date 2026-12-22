import { readFileSync } from "node:fs";
import { MOTION, throwEasing, throwEnd, throwMs } from "@app/ui";
import { act, renderHook } from "@testing-library/react";
import type { PointerEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSwipe } from "./useSwipe.js";

type SpringOpts = {
  velocity: number;
  stiffness: number;
  damping: number;
  onUpdate(v: number): void;
  onComplete(): void;
};
/** Every spring started; by default one lands at once, and a test that watches one turns that off. */
const springs = vi.hoisted(() => ({
  auto: true,
  runs: [] as { from: number; to: number; opts: SpringOpts }[],
}));
// `motion` is a dependency of @app/ui, not of the app: mocked where @app/ui finds it.
vi.mock("../../../../../packages/ui/node_modules/motion/dist/es/index.mjs", () => ({
  animate: (from: number, to: number, opts: SpringOpts) => {
    springs.runs.push({ from, to, opts });
    if (springs.auto) {
      opts.onUpdate(to);
      opts.onComplete();
    }
    return { stop: () => undefined, finished: Promise.resolve() };
  },
}));

type Played = {
  el: Element;
  keyframes: Keyframe[];
  timing: KeyframeAnimationOptions;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  cancel(): void;
};
let played: Played[] = [];

/** Where the card sits at rest: 300 x 400 px, 200 px from the top. */
const BOX = { left: 50, top: 200, width: 300, height: 400 };
/** The card the hook moves, as Review passes it. */
const newCard = () => {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ ...BOX, right: 350, bottom: 600 }) as DOMRect;
  return { current: el };
};
const copies = () => [...document.querySelectorAll<HTMLElement>(".k-swipe-copy")];
/** The copy's animation. */
const flight = (copy: Element) => played.filter((p) => p.el === copy).at(-1)!;

/** A pointer event as the card would get it; the screen it swipes on starts `top` px down. */
const ev = (x: number, y: number, t = 0, top = 0) =>
  ({
    clientX: x,
    clientY: y,
    timeStamp: t,
    pointerId: 1,
    target: document.createElement("div"),
    currentTarget: { setPointerCapture: () => undefined, getBoundingClientRect: () => ({ top }) },
  }) as unknown as PointerEvent<HTMLElement>;

/** A drag of (dx, dy) that takes `ms` (slow by default: not a flick). */
function drag(h: ReturnType<typeof useSwipe>["handlers"], dx: number, dy: number, ms = 1000) {
  act(() => h.onPointerDown(ev(200, 300, 0)));
  act(() => h.onPointerMove(ev(200 + dx, 300 + dy, ms)));
}

/** Let go at (dx, dy) from the start, then let the copy fly off. */
function letGo(r: { current: ReturnType<typeof useSwipe> }, dx: number, dy: number, ms = 1000) {
  act(() => r.current.handlers.onPointerUp(ev(200 + dx, 300 + dy, ms)));
  act(() => vi.advanceTimersByTime(300));
}

describe("swiping a card", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    springs.auto = true;
    springs.runs = [];
    played = [];
    // jsdom has no Element.animate: a recorder that never finishes on its own.
    Element.prototype.animate = function (this: Element, keyframes, timing) {
      const p: Played = {
        el: this,
        keyframes: keyframes as Keyframe[],
        timing: timing as KeyframeAnimationOptions,
        onfinish: null,
        oncancel: null,
        cancel: () => p.oncancel?.(),
      };
      played.push(p);
      return p as unknown as Animation;
    };
  });
  afterEach(() => {
    delete (Element.prototype as { animate?: unknown }).animate;
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("answers left, right and up past the threshold; a short drag springs back", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, -120, 10);
    expect(result.current.direction).toBe("left");
    letGo(result, -120, 10);
    expect(on.onLeft).toHaveBeenCalledOnce();
    drag(result.current.handlers, 130, -10);
    letGo(result, 130, -10);
    expect(on.onRight).toHaveBeenCalledOnce();
    drag(result.current.handlers, 10, -150);
    letGo(result, 10, -150);
    expect(on.onUp).toHaveBeenCalledOnce();
    drag(result.current.handlers, 40, 0);
    letGo(result, 40, 0);
    expect(on.onLeft).toHaveBeenCalledOnce();
    expect(on.onRight).toHaveBeenCalledOnce();
    expect(result.current.direction).toBeNull();
  });

  it("answers down past the threshold, and shows down while it is dragged", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 10, 140);
    expect(result.current.direction).toBe("down");
    expect(card.current.style.transform).toMatch(/^translate\(10px, 140px\)/);
    act(() => result.current.handlers.onPointerUp(ev(210, 440, 1000)));
    // The copy ends its flight below the screen.
    const end = flight(copies()[0]!).keyframes.at(-1)!;
    expect(end.transform).toMatch(/^translate\([-\d.]+px, \d{3,}/);
    act(() => vi.advanceTimersByTime(300));
    expect(on.onDown).toHaveBeenCalledOnce();
    expect(on.onUp).not.toHaveBeenCalled();
  });

  it("a quick flick down answers down; a short slow drag down springs back", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 0, 50, 1000);
    letGo(result, 0, 50, 1000);
    expect(on.onDown).not.toHaveBeenCalled();
    expect(result.current.direction).toBeNull();
    expect(card.current.style.transform).toBe("");
    expect(copies()).toHaveLength(0);
    // 50 px in 40 ms.
    drag(result.current.handlers, 0, 50, 40);
    letGo(result, 0, 60, 60);
    expect(on.onDown).toHaveBeenCalledOnce();
  });

  it("a diagonal drag answers along its larger part", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 100, 130);
    letGo(result, 100, 130);
    expect(on.onDown).toHaveBeenCalledOnce();
    expect(on.onRight).not.toHaveBeenCalled();
    drag(result.current.handlers, -130, 100);
    letGo(result, -130, 100);
    expect(on.onLeft).toHaveBeenCalledOnce();
    expect(on.onDown).toHaveBeenCalledOnce();
  });

  it("a long card that scrolls takes the drag: the browser cancels it, and nothing answers", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    for (const dy of [160, -160]) {
      drag(result.current.handlers, 0, dy);
      act(() => result.current.handlers.onPointerCancel(ev(200, 300 + dy, 1000)));
      // It springs back from where it was, with no speed, and lands at rest.
      expect(springs.runs.at(-1)).toMatchObject({ from: dy, to: 0, opts: { velocity: 0 } });
      expect(card.current.style.transform).toBe("");
      act(() => vi.advanceTimersByTime(300));
    }
    expect(on.onDown).not.toHaveBeenCalled();
    expect(on.onUp).not.toHaveBeenCalled();
    expect(copies()).toHaveLength(0);
  });

  it("a swipe that starts at the top edge is left to the system (the notification shade)", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    const h = () => result.current.handlers;
    // At the very top of the window, and just under a 32 px status bar.
    for (const [y, top] of [
      [6, 0],
      [40, 32],
    ] as const) {
      act(() => h().onPointerDown(ev(200, y, 0, top)));
      act(() => h().onPointerMove(ev(200, y + 200, 300, top)));
      expect(copies()).toHaveLength(0);
      expect(card.current.style.transform).toBe("");
      act(() => h().onPointerUp(ev(200, y + 200, 300, top)));
      act(() => vi.advanceTimersByTime(300));
    }
    expect(on.onDown).not.toHaveBeenCalled();
    // A little lower down it is a swipe.
    act(() => h().onPointerDown(ev(200, 80, 0, 32)));
    act(() => h().onPointerMove(ev(200, 280, 300, 32)));
    act(() => h().onPointerUp(ev(200, 280, 300, 32)));
    act(() => vi.advanceTimersByTime(300));
    expect(on.onDown).toHaveBeenCalledOnce();
  });

  it("answers when let go, and a copy flies from where it was let go", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 120, 0);
    const dragged = card.current.style.transform;
    expect(dragged).toMatch(/^translate\(120px/);
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 1000)));
    expect(on.onRight).toHaveBeenCalledOnce();
    const [copy] = copies();
    expect(flight(copy!).keyframes[0]!.transform).toBe(dragged);
    expect(card.current.style.transform).toBe("");
    act(() => vi.advanceTimersByTime(300));
    expect(on.onRight).toHaveBeenCalledOnce();
  });

  it("the copy goes on the app root, without the card's lean or rise marker", () => {
    const root = document.createElement("div");
    root.id = "root";
    document.body.append(root);
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 120, 0);
    // As Review renders them: the answer it would give, and the rise still running.
    card.current.setAttribute("data-swipe", "right");
    card.current.setAttribute("data-enter", "");
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 1000)));
    const [copy] = copies();
    expect(copy!.parentElement).toBe(root);
    expect(copy).not.toHaveAttribute("data-swipe");
    expect(copy).not.toHaveAttribute("data-enter");
    expect(card.current).toHaveAttribute("data-swipe", "right");
  });

  it("a quick flick counts though it is short; the same distance slowly springs back", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 50, 0, 1000);
    letGo(result, 50, 0, 1000);
    expect(on.onRight).not.toHaveBeenCalled();
    // 50 px in 40 ms.
    drag(result.current.handlers, 50, 0, 40);
    letGo(result, 60, 0, 60);
    expect(on.onRight).toHaveBeenCalledOnce();
  });

  it("a quick pull back toward the middle is no answer the other way", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    // Slowly 70 px right, then quickly 20 px back: let go 50 px right, moving left.
    drag(result.current.handlers, 70, 0, 1000);
    act(() => result.current.handlers.onPointerMove(ev(250, 300, 1020)));
    letGo(result, 50, 0, 1025);
    expect(copies()).toHaveLength(0);
    expect(on.onRight).not.toHaveBeenCalled();
    expect(on.onLeft).not.toHaveBeenCalled();
    expect(card.current.style.transform).toBe("");
  });

  it("a flick answers the way the finger was going, not the way the card sits", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    // Slowly 50 px right, then quickly 3 px right and 40 px down: let go at (53, 40).
    drag(result.current.handlers, 50, 0, 1000);
    act(() => result.current.handlers.onPointerMove(ev(253, 340, 1020)));
    letGo(result, 53, 40, 1025);
    expect(on.onRight).not.toHaveBeenCalled();
    expect(on.onDown).not.toHaveBeenCalled();
  });

  it("a tap is not a swipe, wherever it starts (a button keeps its click)", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.handlers.onPointerDown(ev(200, 300)));
    act(() => result.current.handlers.onPointerMove(ev(204, 302)));
    act(() => result.current.handlers.onPointerUp(ev(204, 302)));
    expect(result.current.direction).toBeNull();
    expect(on.onLeft).not.toHaveBeenCalled();
    expect(on.onRight).not.toHaveBeenCalled();
  });

  it("a finger that moves a little while tapping is still a tap (the answer shows on one tap)", () => {
    const on = {
      onLeft: vi.fn(),
      onRight: vi.fn(),
      onUp: vi.fn(),
      onDown: vi.fn(),
      onTap: vi.fn(),
    };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    const touch = (x: number, y: number) =>
      ({ ...ev(x, y), pointerType: "touch" }) as unknown as PointerEvent<HTMLElement>;
    // 12 px: under the touch threshold, nothing moves (the click comes as usual).
    act(() => result.current.handlers.onPointerDown(touch(200, 300)));
    act(() => result.current.handlers.onPointerMove(touch(212, 300)));
    expect(copies()).toHaveLength(0);
    expect(card.current.style.transform).toBe("");
    act(() => result.current.handlers.onPointerUp(touch(212, 300)));
    // 20 px: the card follows, then lets go close by: a tap after all, not a swipe.
    act(() => result.current.handlers.onPointerDown(touch(200, 300)));
    act(() => result.current.handlers.onPointerMove(touch(220, 300)));
    act(() => result.current.handlers.onPointerUp(touch(218, 302)));
    expect(on.onTap).toHaveBeenCalledOnce();
    expect(on.onRight).not.toHaveBeenCalled();
  });

  it("a second answer during a flight answers the next card and lands the first copy", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("right"));
    const [first] = copies();
    expect(on.onRight).toHaveBeenCalledOnce();
    // Tapped again 50 ms into the 200 ms throw.
    act(() => vi.advanceTimersByTime(50));
    act(() => result.current.fling("right"));
    expect(on.onRight).toHaveBeenCalledTimes(2);
    expect(first!.isConnected).toBe(false);
    expect(copies()).toHaveLength(1);
    act(() => vi.advanceTimersByTime(500));
    expect(on.onRight).toHaveBeenCalledTimes(2);
    expect(copies()).toHaveLength(0);
  });

  it("a drag moves the card without a render", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    let renders = 0;
    const { result } = renderHook(() => (renders++, useSwipe({ enabled: true, card, ...on })));
    act(() => result.current.handlers.onPointerDown(ev(200, 300, 0)));
    const before = renders;
    for (let i = 1; i <= 5; i++)
      act(() => result.current.handlers.onPointerMove(ev(200 + i * 4, 300, i * 16)));
    // jsdom writes `translate(20px, 0px)` back as `translate(20px)`.
    expect(card.current.style.transform).toBe("translate(20px) rotate(0.67deg)");
    // No transition holds the card back from the finger: none on the element, none in the CSS.
    expect(card.current.style.transition).toBe("");
    const css = readFileSync("src/screens/review/review.css", "utf8");
    expect(css).not.toMatch(/\.review-card\s*\{[^}]*transition/);
    // The first move names no direction yet.
    expect(renders - before).toBeLessThanOrEqual(1);
  });

  it("renders once when the direction it would answer changes, not on every move", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    let renders = 0;
    const { result } = renderHook(() => (renders++, useSwipe({ enabled: true, card, ...on })));
    act(() => result.current.handlers.onPointerDown(ev(200, 300, 0)));
    const before = renders;
    for (let i = 1; i <= 10; i++)
      act(() => result.current.handlers.onPointerMove(ev(200 + i * 10, 300, i * 16)));
    expect(result.current.direction).toBe("right");
    expect(renders - before).toBe(1);
  });

  it("a short drag springs back on the card spring to no transform", () => {
    springs.auto = false;
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.handlers.onPointerDown(ev(200, 300, 0)));
    act(() => result.current.handlers.onPointerMove(ev(240, 300, 1000)));
    act(() => result.current.handlers.onPointerUp(ev(240, 300, 1500)));
    // From where it was let go, on the card spring.
    expect(springs.runs).toHaveLength(1);
    const [run] = springs.runs;
    expect(run).toMatchObject({ from: 40, to: 0, opts: { ...MOTION.spring.card, velocity: 0 } });
    expect(card.current.style.transform).toMatch(/^translate\(40px/);
    act(() => run!.opts.onUpdate(12));
    expect(card.current.style.transform).toBe("translate(12px) rotate(0.4deg)");
    act(() => {
      run!.opts.onUpdate(0);
      run!.opts.onComplete();
    });
    expect(card.current.style.transform).toBe("");
    expect(on.onRight).not.toHaveBeenCalled();
  });

  it("a throw takes 4.3 × distance / speed, 200 to 700 ms", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    const h = () => result.current.handlers;
    const expected = (speed: number) =>
      throwMs(
        throwEnd("right", { x: 120, y: 0 }, BOX, { height: window.innerHeight }, "xy").distance,
        speed,
      );
    // Fast: 120 px in 12 ms (10 px/ms).
    act(() => h().onPointerDown(ev(200, 300, 1000)));
    act(() => h().onPointerMove(ev(320, 300, 1010)));
    act(() => h().onPointerUp(ev(320, 300, 1012)));
    expect(flight(copies()[0]!).timing.duration).toBe(expected(10));
    expect(expected(10)).toBe(200);
    act(() => vi.advanceTimersByTime(800));
    // A middle speed: 120 px in 35 ms.
    act(() => h().onPointerDown(ev(200, 300, 2000)));
    act(() => h().onPointerMove(ev(260, 300, 2025)));
    act(() => h().onPointerMove(ev(320, 300, 2030)));
    act(() => h().onPointerUp(ev(320, 300, 2035)));
    expect(flight(copies()[0]!).timing.duration).toBe(expected(120 / 35));
    expect(expected(120 / 35)).toBeCloseTo((4.3 * 255) / (120 / 35), 6);
    act(() => vi.advanceTimersByTime(800));
    // Held still before it is let go: no speed, the longest throw.
    act(() => h().onPointerDown(ev(200, 300, 3000)));
    act(() => h().onPointerMove(ev(320, 300, 4000)));
    act(() => h().onPointerUp(ev(320, 300, 4500)));
    expect(flight(copies()[0]!).timing.duration).toBe(700);
    expect(on.onRight).toHaveBeenCalledTimes(3);
  });

  it("a fast throw flies quicker than a slow push past the threshold", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    const distance = throwEnd(
      "right",
      { x: 120, y: 0 },
      BOX,
      { height: window.innerHeight },
      "xy",
    ).distance;
    // 120 px pushed slowly, held, let go.
    drag(result.current.handlers, 120, 0, 1000);
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 1500)));
    const held = flight(copies()[0]!).timing;
    expect(held.duration).toBe(700);
    expect(held.easing).toBe(throwEasing(distance, 0));
    act(() => vi.advanceTimersByTime(800));
    // 120 px in 30 ms, the last 60 in 5 ms, let go at once.
    act(() => result.current.handlers.onPointerDown(ev(200, 300, 2000)));
    act(() => result.current.handlers.onPointerMove(ev(260, 300, 2025)));
    act(() => result.current.handlers.onPointerMove(ev(320, 300, 2030)));
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 2035)));
    const fast = flight(copies()[0]!).timing;
    expect(fast.duration).toBe(throwMs(distance, 120 / 35));
    expect(fast.duration).toBeLessThan(held.duration as number);
    expect(fast.easing).toBe(MOTION.easeOut);
    act(() => vi.advanceTimersByTime(800));
    expect(on.onRight).toHaveBeenCalledTimes(2);
  });

  it("a button throws a copy in 200 ms, and the card is clean at once", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("right"));
    expect(on.onRight).toHaveBeenCalledOnce();
    const { timing } = flight(copies()[0]!);
    expect(timing.duration).toBe(200);
    expect(timing.easing).toBe(MOTION.easeOut);
    expect(card.current.style.transform).toBe("");
  });

  it("the answer is given at the throw, so a screen that goes during a flight answers nothing more", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result, unmount } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, -120, 10);
    act(() => result.current.handlers.onPointerUp(ev(80, 310, 1000)));
    expect(on.onLeft).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(100));
    expect(copies()).toHaveLength(1);
    unmount();
    expect(copies()).toHaveLength(0);
    act(() => vi.advanceTimersByTime(800));
    expect(on.onLeft).toHaveBeenCalledOnce();
  });

  it("a button's throw answers at once; leaving during it answers nothing more", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result, unmount } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("right"));
    expect(on.onRight).toHaveBeenCalledOnce();
    expect(copies()).toHaveLength(1);
    unmount();
    expect(copies()).toHaveLength(0);
    act(() => vi.advanceTimersByTime(300));
    expect(on.onRight).toHaveBeenCalledOnce();
  });

  it("a card that landed is not answered again when the screen goes", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result, unmount } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("up"));
    act(() => vi.advanceTimersByTime(300));
    unmount();
    expect(on.onUp).toHaveBeenCalledOnce();
  });

  it("under reduced motion a button's copy fades where it is, and the next card fades in", () => {
    const media = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      ...media(query),
      matches: query.includes("reduce"),
    })) as typeof window.matchMedia;
    try {
      const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
      const card = newCard();
      const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
      act(() => result.current.fling("right"));
      expect(on.onRight).toHaveBeenCalledOnce();
      const fade = flight(copies()[0]!);
      expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
      expect(fade.timing.duration).toBe(MOTION.fast);
      act(() => result.current.rise());
      expect(card.current.style.transform).toBe("");
      const rise = flight(card.current);
      expect(rise.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(rise.timing.duration).toBe(150);
    } finally {
      window.matchMedia = media;
    }
  });

  it("a key answers at once with nothing thrown, and ends a rise that is running", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.rise());
    expect(card.current.style.transform).toMatch(/scale\(0\.96\)/);
    act(() => result.current.key("left"));
    expect(on.onLeft).toHaveBeenCalledExactlyOnceWith(false);
    expect(copies()).toHaveLength(0);
    expect(card.current.style.transform).toBe("");
    expect(card.current.style.opacity).toBe("");
    act(() => vi.advanceTimersByTime(300));
    expect(card.current.style.transform).toBe("");
    // A swipe or a button says it threw the card.
    act(() => result.current.fling("right"));
    expect(on.onRight).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("does nothing while it is turned off", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: false, card, ...on }));
    act(() => result.current.handlers.onPointerDown(ev(200, 300)));
    act(() => result.current.handlers.onPointerUp(ev(0, 300)));
    expect(on.onLeft).not.toHaveBeenCalled();
    expect(copies()).toHaveLength(0);
    expect(card.current.style.transform).toBe("");
  });
});
