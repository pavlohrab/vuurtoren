import { act, renderHook } from "@testing-library/react";
import type { PointerEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flightMs, useSwipe } from "./useSwipe.js";

/** The card the hook moves, as Review passes it. */
const newCard = () => ({ current: document.createElement("div") });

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

/** Let go at (dx, dy) from the start, then let the card fly off. */
function letGo(r: { current: ReturnType<typeof useSwipe> }, dx: number, dy: number, ms = 1000) {
  act(() => r.current.handlers.onPointerUp(ev(200 + dx, 300 + dy, ms)));
  act(() => vi.advanceTimersByTime(300));
}

describe("swiping a card", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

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
    // On its way down, off the screen.
    expect(result.current.style?.transform).toMatch(/^translate\([-\d.]+px, \d{3,}/);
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
    expect(result.current.style).toBeUndefined();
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
      act(() => result.current.handlers.onPointerCancel());
      expect(card.current.style.transform).toBe("");
      act(() => vi.advanceTimersByTime(300));
    }
    expect(on.onDown).not.toHaveBeenCalled();
    expect(on.onUp).not.toHaveBeenCalled();
    expect(result.current.style).toBeUndefined();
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
      expect(result.current.style).toBeUndefined();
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

  it("flies the card off from where it was let go, then answers", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, 120, 0);
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 1000)));
    // Still on its way: nothing answered yet, the card moves off to the right.
    expect(on.onRight).not.toHaveBeenCalled();
    expect(result.current.leaving).toBe(true);
    expect(result.current.style?.transform).toMatch(/^translate\(\d{3,}/);
    act(() => vi.advanceTimersByTime(300));
    expect(on.onRight).toHaveBeenCalledOnce();
    expect(result.current.leaving).toBe(false);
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
    expect(result.current.leaving).toBe(false);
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
    expect(result.current.style).toBeUndefined();
    expect(card.current.style.transform).toBe("");
    act(() => result.current.handlers.onPointerUp(touch(212, 300)));
    // 20 px: the card follows, then lets go close by: a tap after all, not a swipe.
    act(() => result.current.handlers.onPointerDown(touch(200, 300)));
    act(() => result.current.handlers.onPointerMove(touch(220, 300)));
    act(() => result.current.handlers.onPointerUp(touch(218, 302)));
    expect(on.onTap).toHaveBeenCalledOnce();
    expect(on.onRight).not.toHaveBeenCalled();
  });

  it("a second answer during the flight lands the card at once, answered once", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("right"));
    expect(result.current.leaving).toBe(true);
    // Tapped again 50 ms into the 220 ms flight.
    act(() => vi.advanceTimersByTime(50));
    act(() => result.current.fling("right"));
    expect(on.onRight).toHaveBeenCalledOnce();
    expect(result.current.leaving).toBe(false);
    // Nothing more lands later.
    act(() => vi.advanceTimersByTime(500));
    expect(on.onRight).toHaveBeenCalledOnce();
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
    expect(card.current.style.transition).toBe("none");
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

  it("a short drag springs back: the card's own transform is cleared", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.handlers.onPointerDown(ev(200, 300, 0)));
    act(() => result.current.handlers.onPointerMove(ev(240, 300, 1000)));
    act(() => result.current.handlers.onPointerUp(ev(240, 300, 1500)));
    expect(card.current.style.transform).toBe("");
    expect(card.current.style.transition).toBe("");
  });

  it("a flight takes the remaining distance over the throw's speed, 150 to 300 ms", () => {
    expect(flightMs(600, 4)).toBe(150);
    expect(flightMs(600, 2.4)).toBe(250);
    expect(flightMs(600, 0.5)).toBe(300);
    expect(flightMs(600, 0)).toBe(300);
  });

  it("a fast throw flies quicker than a slow push past the threshold", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    const ms = () => Number(/transform (\d+)ms/.exec(result.current.style?.transition ?? "")?.[1]);
    // 120 px pushed slowly, held, let go.
    drag(result.current.handlers, 120, 0, 1000);
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 1500)));
    expect(ms()).toBe(300);
    expect(result.current.style?.transition).toMatch(/cubic-bezier\(0\.23, 1, 0\.32, 1\)$/);
    act(() => vi.advanceTimersByTime(400));
    // 120 px in 30 ms, the last 60 in 5 ms, let go at once.
    act(() => result.current.handlers.onPointerDown(ev(200, 300, 2000)));
    act(() => result.current.handlers.onPointerMove(ev(260, 300, 2025)));
    act(() => result.current.handlers.onPointerMove(ev(320, 300, 2030)));
    act(() => result.current.handlers.onPointerUp(ev(320, 300, 2035)));
    expect(ms()).toBe(150);
    act(() => vi.advanceTimersByTime(400));
    expect(on.onRight).toHaveBeenCalledTimes(2);
  });

  it("a button flies in --dur, and the card is clean after it lands", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("right"));
    expect(result.current.style?.transition).toBe("transform 200ms cubic-bezier(0.23, 1, 0.32, 1)");
    act(() => vi.advanceTimersByTime(300));
    expect(on.onRight).toHaveBeenCalledOnce();
    expect(card.current.style.transform).toBe("");
  });

  it("a card in flight when the screen goes still gives its answer, once", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result, unmount } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    drag(result.current.handlers, -120, 10);
    act(() => result.current.handlers.onPointerUp(ev(80, 310, 1000)));
    act(() => vi.advanceTimersByTime(50));
    unmount();
    act(() => vi.advanceTimersByTime(300));
    expect(on.onLeft).toHaveBeenCalledOnce();
  });

  it("a button's flight cut short by leaving gives its answer, once", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result, unmount } = renderHook(() => useSwipe({ enabled: true, card, ...on }));
    act(() => result.current.fling("right"));
    unmount();
    act(() => vi.advanceTimersByTime(300));
    expect(on.onRight).toHaveBeenCalledOnce();
  });

  it("a card in flight when the screen goes gives its answer to onGone alone", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const onGone = vi.fn();
    const card = newCard();
    const { result, unmount } = renderHook(() => useSwipe({ enabled: true, card, ...on, onGone }));
    act(() => result.current.fling("down"));
    unmount();
    act(() => vi.advanceTimersByTime(300));
    expect(onGone).toHaveBeenCalledExactlyOnceWith("down");
    expect(on.onDown).not.toHaveBeenCalled();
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

  it("does nothing while it is turned off", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const card = newCard();
    const { result } = renderHook(() => useSwipe({ enabled: false, card, ...on }));
    act(() => result.current.handlers.onPointerDown(ev(200, 300)));
    act(() => result.current.handlers.onPointerUp(ev(0, 300)));
    expect(on.onLeft).not.toHaveBeenCalled();
    expect(result.current.style).toBeUndefined();
  });
});
