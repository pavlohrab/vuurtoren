import { useCallback, useEffect, useRef } from "react";

/** Gives work a signal that stops it when its page is left. */
export function useStopOnLeave(): () => AbortSignal {
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  return useCallback(() => (running.current = new AbortController()).signal, []);
}
