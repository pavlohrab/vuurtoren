/**
 * The bar over a fresh selection: the five highlight colors, then Note, then Translate. It sits
 * above the selection, or below it when there is no room above.
 */
import type { HighlightColor } from "@app/db";
import { AnchoredPopover } from "@app/ui";
import { Languages, Pencil } from "lucide-react";
import type { CSSProperties } from "react";
import { wordEnd, wordStart } from "../flowAnchor.js";
import type { Sel } from "./selection.js";
import { wordEl } from "./SelectionLayer.js";

/** How far a handle's knob reaches past the line (reader.css, .sel-handle::after), and a gap. */
const KNOB = 16;

const HIGHLIGHT_COLORS: readonly HighlightColor[] = ["yellow", "green", "blue", "pink", "purple"];

export function SelectionBar(props: {
  /** The text (`.reader-turn`). */
  root: HTMLElement | null;
  /** Null closes the bar. */
  sel: Sel | null;
  onColor: (c: HighlightColor) => void;
  onNote: () => void;
  onTranslate: () => void;
  onClose: () => void;
  /** The text area: the bar stays inside it, so it never covers the bars above the text. */
  area?: HTMLElement | null;
  /** The selection is out of view (scrolled away): the bar hides until it is back. */
  away?: boolean;
  /** The reading theme's custom properties: the bar sits on the text. */
  style?: CSSProperties;
}) {
  const { root: el, sel } = props;
  const first = sel && el ? wordEl(el, sel.first) : null;
  /** The selection's box: from its first word's first line to its last word's last line. */
  const measure = () => {
    const a = el && sel ? wordEl(el, sel.first) : null;
    const b = el && sel ? wordEl(el, sel.last) : null;
    if (!a || !b) return new DOMRect();
    const ra = wordStart(a);
    const rb = wordEnd(b);
    const left = ra.top === rb.top ? ra.left : Math.min(ra.left, rb.left);
    const right = ra.top === rb.top ? rb.right : Math.max(ra.right, rb.right);
    // Room for the handles' knobs above and below the selection.
    return new DOMRect(left, ra.top - KNOB, right - left, rb.bottom - ra.top + 2 * KNOB);
  };
  return (
    <AnchoredPopover
      anchor={first}
      onClose={props.onClose}
      label="Selection"
      measure={measure}
      side="top"
      align="center"
      className={props.away ? "sel-bar sel-bar--away" : "sel-bar"}
      // The selection decides: a tap outside closes it, a scroll does not.
      closeOnPressOutside={false}
      collisionBoundary={props.area ?? null}
      {...(props.style ? { style: props.style } : {})}
    >
      <div className="sel-bar-row">
        <div className="sel-bar-colors">
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className="sel-swatch"
              data-c={c}
              aria-label={`Highlight in ${c}`}
              title={`Highlight in ${c}`}
              onClick={() => props.onColor(c)}
            >
              <span />
            </button>
          ))}
        </div>
        <button type="button" className="sel-bar-act" onClick={props.onNote}>
          <Pencil aria-hidden />
          Note
        </button>
        <button type="button" className="sel-bar-act" onClick={props.onTranslate}>
          <Languages aria-hidden />
          Translate
        </button>
      </div>
    </AnchoredPopover>
  );
}
