/** The exam clock: a countdown that survives re-renders and reports when time is up. */
import { useEffect, useRef, useState } from "react";

/** "mm:ss" (or "h:mm:ss" from an hour), rounding up so 0:00 means time is up. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** Milliseconds left of `limitMs` after `elapsedMs` (never below 0). */
export function remainingMs(limitMs: number, elapsedMs: number): number {
  return Math.max(0, limitMs - elapsedMs);
}

/**
 * A ticking clock. `limitMs` null = count up only (practice). `onExpire` fires once when a limit
 * is reached while running. `startMs` is time spent before. Returns elapsed and remaining time in
 * ms.
 *
 * It follows the browser's monotonic clock, so a change of the device's clock moves nothing. That
 * clock can stand still while a device sleeps, so time in the background is the longer of the two.
 */
export function useExamClock(
  limitMs: number | null,
  running: boolean,
  onExpire?: () => void,
  tickMs = 250,
  startMs = 0,
): { elapsed: number; remaining: number | null } {
  const [elapsed, setElapsed] = useState(startMs);
  const spent = useRef(startMs);
  const expired = useRef(false);
  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  });

  useEffect(() => {
    if (!running) return;
    let steady = performance.now();
    let wall = Date.now();
    let hidden = document.hidden;
    const count = () => {
      const ran = performance.now() - steady;
      const passed = Date.now() - wall;
      steady += ran;
      wall += passed;
      spent.current += hidden ? Math.max(ran, passed) : ran;
      hidden = document.hidden;
    };
    const tick = () => {
      count();
      setElapsed(spent.current);
      if (limitMs !== null && spent.current >= limitMs && !expired.current) {
        expired.current = true;
        expire.current?.();
      }
    };
    const id = setInterval(tick, tickMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      count();
    };
  }, [running, limitMs, tickMs]);

  return { elapsed, remaining: limitMs === null ? null : remainingMs(limitMs, elapsed) };
}
