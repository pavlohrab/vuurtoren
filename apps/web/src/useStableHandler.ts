import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A handler whose identity never changes, that always runs the latest `fn`. Passed to a memo'd
 * child (the Reader, which draws every word of a text), it keeps the child from drawing again
 * when only the parent's state moved (review 3 Dec, P1: a word tap drew the whole text 4–6
 * times). Call it from events, not during render.
 */
export function useStableHandler<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
