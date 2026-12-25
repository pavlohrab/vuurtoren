import { useEffect, useRef } from "react";

/**
 * The button is off while it works, so the focus falls to the page. The result takes it when it
 * comes. One that was there when the step opened does not: then the title has the focus.
 */
export function useFocusResult(result: unknown) {
  const ref = useRef<HTMLParagraphElement>(null);
  const before = useRef(result);
  useEffect(() => {
    if (result && result !== before.current) ref.current?.focus({ preventScroll: true });
    before.current = result;
  }, [result]);
  return ref;
}
