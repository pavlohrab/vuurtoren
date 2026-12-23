import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useArmed } from "./useArmed.js";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
    ],
  });
});
afterEach(() => vi.useRealTimers());

const at = (ms: number) => act(() => void vi.advanceTimersByTime(ms - performance.now()));

it("a press counts only if it starts more than 100 ms after the screen arrived", () => {
  at(1000);
  const { result, rerender } = renderHook(({ t }) => useArmed(t), { initialProps: { t: 1000 } });
  at(1050);
  result.current.onPointerDownCapture();
  at(1200);
  expect(result.current.take()).toBe(false);
  // taken once: a later click with no pointerdown counts (a key on a focused button)
  expect(result.current.take()).toBe(true);
  // the next card arrived at 1200: 100 ms after is still too soon, 101 ms counts
  rerender({ t: 1200 });
  at(1300);
  result.current.onPointerDownCapture();
  expect(result.current.take()).toBe(false);
  at(1301);
  result.current.onPointerDownCapture();
  expect(result.current.take()).toBe(true);
});
