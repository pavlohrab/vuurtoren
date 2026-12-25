import { useLayoutEffect, useRef } from "react";

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

/** Where the card has words or a control, without the two that the line joins. */
function taken(card: Element, joined: readonly Element[]): Box[] {
  const free = (el: Element | null) => !!el && !joined.some((j) => j.contains(el));
  const boxes: Box[] = [];
  for (const part of card.querySelectorAll(".ex-q-main, .ex-a")) {
    for (const el of part.querySelectorAll("button, input, textarea"))
      if (free(el)) boxes.push(el.getBoundingClientRect());
    const words = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      if (!free(words.currentNode.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      // jsdom has no boxes for a range.
      boxes.push(...(range.getClientRects?.() ?? []));
    }
  }
  return boxes;
}

/**
 * The thin green line from the lit word, or the filled blank, down to the right answer. The words
 * and the tick say the same, so a screen reader hears nothing of it. It never runs through words or
 * another answer: where they are in its way there is no line.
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
      const path = svg.querySelector("path");
      if (!from || !to || !path) return;
      // The word can stand on two lines: the line leaves its last one.
      const lines = from.getClientRects?.() ?? [];
      const a = lines[lines.length - 1] ?? from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      const end = b.left + 20;
      // A small step to the side would look like a mistake.
      const x = Math.abs(a.left + 14 - end) < 24 ? end : a.left + 14;
      const start = a.bottom + 6;
      const turn = b.top - 14;
      // Down through the sheet's line, along over the answers, and into the right one.
      const meets = taken(card, [from, to]).some(
        (w) =>
          (w.left < x + 3 && w.right > x - 3 && w.bottom > start && w.top < turn) ||
          (w.left < Math.max(x, end) &&
            w.right > Math.min(x, end) &&
            w.bottom > turn &&
            w.top < turn) ||
          (w.left < end && w.right > end && w.bottom > turn && w.top < b.top),
      );
      const box = card.getBoundingClientRect();
      const [l, t] = [box.left, box.top];
      path.setAttribute(
        "d",
        meets ? "" : `M${x - l} ${start - t}V${turn - t}H${end - l}V${b.top - t}`,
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
