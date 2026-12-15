import { act, renderHook } from "@testing-library/react";
import type { PointerEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSwipe } from "./useSwipe.js";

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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
    drag(result.current.handlers, 10, 140);
    expect(result.current.direction).toBe("down");
    expect(result.current.style?.transform).toMatch(/^translate\(10px, 140px\)/);
    act(() => result.current.handlers.onPointerUp(ev(210, 440, 1000)));
    // On its way down, off the screen.
    expect(result.current.style?.transform).toMatch(/^translate\([-\d.]+px, \d{3,}/);
    act(() => vi.advanceTimersByTime(300));
    expect(on.onDown).toHaveBeenCalledOnce();
    expect(on.onUp).not.toHaveBeenCalled();
  });

  it("a quick flick down answers down; a short slow drag down springs back", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
    for (const dy of [160, -160]) {
      drag(result.current.handlers, 0, dy);
      act(() => result.current.handlers.onPointerCancel());
      act(() => vi.advanceTimersByTime(300));
    }
    expect(on.onDown).not.toHaveBeenCalled();
    expect(on.onUp).not.toHaveBeenCalled();
    expect(result.current.style).toBeUndefined();
  });

  it("a swipe that starts at the top edge is left to the system (the notification shade)", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
    const h = () => result.current.handlers;
    // At the very top of the window, and just under a 32 px status bar.
    for (const [y, top] of [
      [6, 0],
      [40, 32],
    ] as const) {
      act(() => h().onPointerDown(ev(200, y, 0, top)));
      act(() => h().onPointerMove(ev(200, y + 200, 300, top)));
      expect(result.current.style).toBeUndefined();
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
    drag(result.current.handlers, 50, 0, 1000);
    letGo(result, 50, 0, 1000);
    expect(on.onRight).not.toHaveBeenCalled();
    // 50 px in 40 ms.
    drag(result.current.handlers, 50, 0, 40);
    letGo(result, 60, 0, 60);
    expect(on.onRight).toHaveBeenCalledOnce();
  });

  it("a tap is not a swipe, wherever it starts (a button keeps its click)", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
    const touch = (x: number, y: number) =>
      ({ ...ev(x, y), pointerType: "touch" }) as unknown as PointerEvent<HTMLElement>;
    // 12 px: under the touch threshold, nothing moves (the click comes as usual).
    act(() => result.current.handlers.onPointerDown(touch(200, 300)));
    act(() => result.current.handlers.onPointerMove(touch(212, 300)));
    expect(result.current.style).toBeUndefined();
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
    const { result } = renderHook(() => useSwipe({ enabled: true, ...on }));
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

  it("does nothing while it is turned off", () => {
    const on = { onLeft: vi.fn(), onRight: vi.fn(), onUp: vi.fn(), onDown: vi.fn() };
    const { result } = renderHook(() => useSwipe({ enabled: false, ...on }));
    act(() => result.current.handlers.onPointerDown(ev(200, 300)));
    act(() => result.current.handlers.onPointerUp(ev(0, 300)));
    expect(on.onLeft).not.toHaveBeenCalled();
    expect(result.current.style).toBeUndefined();
  });
});
