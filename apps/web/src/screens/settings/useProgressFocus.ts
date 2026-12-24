import { useCallback, useRef } from "react";

/**
 * A download's button makes way for how far it is, and the focus goes there with it. `pressed` is
 * for the button, `progress` the ref of what takes its place (with `tabIndex={-1}`).
 */
export function useProgressFocus() {
  const waiting = useRef(false);
  const pressed = () => {
    waiting.current = true;
  };
  const progress = useCallback((el: HTMLElement | null) => {
    if (el && waiting.current) el.focus();
    if (el) waiting.current = false;
  }, []);
  return { pressed, progress };
}
