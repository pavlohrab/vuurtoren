import { type RefObject, useLayoutEffect } from "react";

/** The lines of a button's own words, without what stands in an element beside them. */
function wordLines(button: Element): number {
  const range = document.createRange();
  if (typeof range.getClientRects !== "function") return 1;
  return Math.max(
    0,
    ...[...button.childNodes].map((node) => {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return 0;
      range.selectNodeContents(node);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    }),
  );
}

/**
 * A button shows its key only where the two stand in one line. Looked at again after each
 * drawing and when the box changes its width.
 */
export function useKeysThatFit(box: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      for (const key of el.querySelectorAll<HTMLElement>(".k-btn kbd")) {
        const button = key.closest(".k-btn")!;
        key.hidden = false;
        key.hidden = wordLines(button) > 1 || button.scrollWidth > button.clientWidth + 1;
      }
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(fit);
    sized.observe(el);
    return () => sized.disconnect();
  });
}
