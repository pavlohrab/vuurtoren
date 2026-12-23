import { useRef } from "react";
import { GESTURE } from "./gesture.js";

/**
 * R4's arming rule for a button: a press counts only if its pointerdown starts more than 100 ms
 * after the screen arrived (`arrivedAt`, a `performance.now()` time). Put `onPointerDownCapture`
 * on the button and call `take()` in its `onClick`. A click with no pointerdown before it (a key
 * on a focused button) counts.
 */
export function useArmed(arrivedAt: number): {
  onPointerDownCapture(): void;
  take(): boolean;
} {
  const armed = useRef<boolean | null>(null);
  return {
    onPointerDownCapture() {
      armed.current = performance.now() > arrivedAt + GESTURE.armMs;
    },
    take() {
      const was = armed.current;
      armed.current = null;
      return was ?? true;
    },
  };
}
