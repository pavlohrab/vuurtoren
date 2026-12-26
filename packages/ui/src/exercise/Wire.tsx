import { useLayoutEffect, useRef } from "react";

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

/** An exercise's words, and those of Review's card. */
const PARTS = ".ex-q-main, .ex-a, [data-wire-part]";

/** Where the card has words or a control, without the two that the line joins. */
function taken(card: Element, joined: readonly Element[]): Box[] {
  const free = (el: Element | null) => !!el && !joined.some((j) => j.contains(el));
  const boxes: Box[] = [];
  for (const part of card.querySelectorAll(PARTS)) {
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
 * The thin line from a word on the sheet down to what it means under the line: green ("right") to
 * the right answer, brown ("word") from a new word. `from` and `to` are selectors in the card. The
 * words say the same, so a screen reader hears nothing of it. It never runs through words or a
 * control: where they are in its way there is no line.
 */
export function Wire({ from, to, tone }: { from: string; to: string; tone: "right" | "word" }) {
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = ref.current;
    const card = svg?.closest<HTMLElement>(".ex-card, [data-swipe-card]");
    if (!svg || !card) return;
    // A new exercise slides in, and the line comes when its words stand still.
    const arrives = (card.getAnimations?.({ subtree: true }) ?? []).filter((a) => {
      const el = (a.effect as KeyframeEffect | null)?.target;
      return !!el && el !== svg && !!el.parentElement?.matches(".ex-q, .ex-a");
    });
    let waits = arrives.length > 0;
    const draw = () => {
      if (waits) return;
      const word = card.querySelector(from);
      const answer = card.querySelector(to);
      const path = svg.querySelector("path");
      if (!word || !answer || !path) return;
      // The word can stand on two lines: the line leaves its last one.
      const lines = word.getClientRects?.() ?? [];
      const a = lines[lines.length - 1] ?? word.getBoundingClientRect();
      const b = answer.getBoundingClientRect();
      const end = b.left + 20;
      // A small step to the side would look like a mistake.
      const x = Math.abs(a.left + 14 - end) < 24 ? end : a.left + 14;
      const start = a.bottom + 6;
      // It goes into a button, and stops over words.
      const stop = b.top - (answer.matches("button") ? 0 : 8);
      const turn = x === end ? stop : b.top - 14;
      // Down through the sheet's line, along over the answers, and down to the one.
      const blocked =
        start >= turn ||
        taken(card, [word, answer]).some(
          (w) =>
            (w.left < x + 3 && w.right > x - 3 && w.bottom > start && w.top < turn) ||
            (w.left < Math.max(x, end) &&
              w.right > Math.min(x, end) &&
              w.bottom > turn &&
              w.top < turn) ||
            (w.left < end && w.right > end && w.bottom > turn && w.top < stop),
        );
      const { left, top } = card.getBoundingClientRect();
      path.setAttribute(
        "d",
        blocked ? "" : `M${x - left} ${start - top}V${turn - top}H${end - left}V${stop - top}`,
      );
    };
    draw();
    let gone = false;
    const again = () => {
      waits = false;
      if (!gone) draw();
    };
    // The first draw asked for the reading font, which is taller than the one before it.
    void Promise.allSettled([document.fonts?.ready, ...arrives.map((a) => a.finished)]).then(again);
    // jsdom has no ResizeObserver.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
    for (const el of [card, ...card.querySelectorAll(`.ex-q, ${PARTS}`)]) ro?.observe(el);
    return () => {
      gone = true;
      ro?.disconnect();
    };
  }, [from, to]);
  return (
    <svg className="ex-wire" data-tone={tone} ref={ref} aria-hidden="true">
      <path pathLength={1} />
    </svg>
  );
}
