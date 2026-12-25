import { useEffect, useRef } from "react";
import { GESTURE } from "./gesture.js";

/**
 * R4's arming rule for a button: a press counts only if its pointerdown starts more than 100 ms
 * after the screen arrived (`arrivedAt`, a `performance.now()` time). Put `onPointerDownCapture`
 * on the button and call `take()` in its `onClick`. A click with no pointerdown before it (a key
 * on a focused button) counts, also after a press that the browser took for a scroll: that one
 * ends in a pointercancel and gives no click.
 */
export function useArmed(arrivedAt: number): {
  onPointerDownCapture(): void;
  take(): boolean;
} {
  const armed = useRef<boolean | null>(null);
  useEffect(() => {
    const forget = () => {
      armed.current = null;
    };
    window.addEventListener("pointercancel", forget, true);
    return () => window.removeEventListener("pointercancel", forget, true);
  }, []);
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
