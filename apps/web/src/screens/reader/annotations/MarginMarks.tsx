/**
 * Scroll's marks in the margin: a filled ribbon beside the first line of each bookmarked
 * paragraph, except the one at the top, whose ribbon in the bar is filled instead. It is a layer
 * in the scrolling text (ScrollFlow's `margin`), so the marks move with the lines. On a computer
 * a click removes the bookmark, and × shows beside the mark under the mouse; on a phone a mark
 * takes no taps, since it would cover words.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useStableHandler } from "../../../useStableHandler.js";
import { itemAtChar } from "../bookMath.js";
import { WORD, wordStart } from "../flowAnchor.js";
import { removeBookmarkLabel } from "./places.js";

/** The mark's ribbon, phone and computer. */
const PHONE = { w: 8, h: 14 };
const COMPUTER = { w: 12, h: 20 };
/** A computer's click target around the ribbon, in px. */
const HIT = 32;
/** On a computer the ribbon stands this far right of the text, in px. */
const GAP = 20;

interface Spot {
  left: number;
  top: number;
}

export function MarginMarks({
  marks,
  topChar,
  removable,
  onRemove,
  charOf,
}: {
  /** The bookmarks: the start of each marked paragraph. */
  marks: readonly { char: number; annId: string; quote: string }[];
  /** The start of the paragraph at the top of the view. */
  topChar: number;
  /** A computer: a click removes. */
  removable: boolean;
  onRemove(annId: string): void;
  /** The character offset of token `i`. */
  charOf: (i: number) => number | undefined;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<ReadonlyMap<string, Spot>>(new Map());
  const shown = marks.filter((m) => m.char !== topChar);
  const size = removable ? COMPUTER : PHONE;
  const box = removable ? { w: HIT, h: HIT } : size;

  // Measured from the words after each layout, and again when the lines move.
  const measure = useStableHandler(() => {
    const layer = layerRef.current;
    const text = layer?.parentElement;
    if (!layer || !text) return;
    const origin = layer.getBoundingClientRect();
    const column = (text.querySelector(".k-reader, .k-sbs") ?? text).getBoundingClientRect();
    // A phone: the middle of the side space. A computer: GAP right of the text.
    const center = removable
      ? column.right - origin.left + GAP + size.w / 2
      : (column.right + origin.right) / 2 - origin.left;
    // The words' starts once per measure; each mark looks its word up in them.
    const words = text.querySelectorAll<HTMLElement>(WORD);
    const starts = Array.from(words, (el) => charOf(Number(el.dataset["i"])) ?? 0);
    const next = new Map<string, Spot>();
    for (const m of marks) {
      const word = words.length ? words[itemAtChar(starts, m.char)] : undefined;
      if (!word) continue;
      const line = wordStart(word);
      next.set(m.annId, {
        left: Math.round(center - box.w / 2),
        top: Math.round(line.top - origin.top + (line.height - box.h) / 2),
      });
    }
    setSpots(next);
  });
  useLayoutEffect(() => measure(), [measure, marks, removable, charOf]);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(layer);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div ref={layerRef} className="margin-marks">
      {shown.map((m) => {
        const at = spots.get(m.annId);
        const style = at ? { left: at.left, top: at.top } : { visibility: "hidden" as const };
        const ribbon = (
          <svg
            className="margin-mark-icon"
            width={size.w}
            height={size.h}
            viewBox={`0 0 ${size.w} ${size.h}`}
            aria-hidden
          >
            <path d={`M0 0H${size.w}V${size.h}L${size.w / 2} ${size.h - 5}L0 ${size.h}Z`} />
          </svg>
        );
        return removable ? (
          <button
            key={m.annId}
            type="button"
            className="margin-mark"
            data-ann={m.annId}
            aria-label={removeBookmarkLabel(m.quote)}
            title="Remove the bookmark"
            style={style}
            onClick={() => onRemove(m.annId)}
          >
            {ribbon}
            <span className="margin-mark-x" aria-hidden>
              <X size={14} />
            </span>
          </button>
        ) : (
          <span
            key={m.annId}
            className="margin-mark margin-mark--still"
            data-ann={m.annId}
            aria-hidden
            style={style}
          >
            {ribbon}
          </span>
        );
      })}
    </div>
  );
}
