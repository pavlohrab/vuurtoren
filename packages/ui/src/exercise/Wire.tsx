import { useLayoutEffect, useRef } from "react";

/**
 * The thin green line from the lit word, or the filled blank, down to the right answer. The words
 * and the tick say the same, so a screen reader hears nothing of it. An answer in a second row has
 * none: the line would run through the first.
 */
export function Wire() {
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = ref.current;
    const card = svg?.closest<HTMLElement>(".ex-card");
    if (!svg || !card) return;
    const draw = () => {
      const from = card.querySelector(".ex-q :is(.k-lit, .ex-blank)");
      const to = card.querySelector(".ex-choice--right");
      const first = card.querySelector(".ex-choice");
      const path = svg.querySelector("path");
      if (!from || !to || !first || !path) return;
      const box = card.getBoundingClientRect();
      // The word can stand on two lines: the line leaves its last one.
      const lines = from.getClientRects?.() ?? [];
      const a = lines[lines.length - 1] ?? from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      const row = b.top - first.getBoundingClientRect().top < 4;
      const x = a.left - box.left + 14;
      const end = b.left - box.left + 20;
      const top = b.top - box.top;
      // Down through the sheet's line, along over the answers, and into the right one.
      path.setAttribute(
        "d",
        row ? `M${x} ${a.bottom - box.top + 6}V${top - 14}H${end}V${top}` : "",
      );
    };
    draw();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(draw);
    for (const el of [card, ...card.querySelectorAll(".ex-q, .ex-q-main, .ex-a")]) ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <svg className="ex-wire" ref={ref} aria-hidden="true">
      <path pathLength={1} />
    </svg>
  );
}
