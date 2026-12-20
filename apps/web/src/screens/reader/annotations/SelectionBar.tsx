/**
 * The bar over a fresh selection: the five highlight colors, then Note, then Translate, whose
 * pane opens under them. It sits above the selection, or below it when there is no room above.
 */
import type { HighlightColor } from "@app/db";
import { AnchoredPopover } from "@app/ui";
import { Languages, Pencil } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { wordEnd, wordStart } from "../flowAnchor.js";
import type { Sel } from "./selection.js";
import { pageAt, pageEdges, wordEl } from "./SelectionLayer.js";

/** How far a handle's knob reaches past the line (reader.css, .sel-handle::after), and a gap. */
const KNOB = 16;

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

/**
 * The box of the words from `sel.first` to `sel.last`, with room for the handles' knobs. In a
 * Book spread a selection can run over both pages: the box is then the part on the page of word
 * `at` (the held word), as wide as that page, so the bar never sits across the spine.
 */
export function selBox(el: HTMLElement | null, sel: Sel | null, at?: number): DOMRect {
  if (!el || !sel) return new DOMRect();
  let a = wordEl(el, sel.first);
  let b = wordEl(el, sel.last);
  if (!a || !b) return new DOMRect();
  let across: { left: number; right: number } | null = null;
  const area = el.closest<HTMLElement>(".book");
  const edges = area ? pageEdges(area) : null;
  if (area && edges) {
    const pageOf = pageAt(area);
    const page = (w: HTMLElement) => {
      const r = wordStart(w);
      return pageOf((r.left + r.right) / 2);
    };
    const held = wordEl(el, Math.min(Math.max(at ?? sel.first, sel.first), sel.last)) ?? a;
    const p = page(held);
    if (page(a) !== p || page(b) !== p) {
      let first: HTMLElement | null = null;
      let last: HTMLElement | null = null;
      for (let i = sel.first; i <= sel.last; i++) {
        const w = wordEl(el, i);
        if (!w || page(w) !== p) continue;
        first ??= w;
        last = w;
      }
      if (first && last) {
        a = first;
        b = last;
        across = edges(p);
      }
    }
  }
  const ra = wordStart(a);
  const rb = wordEnd(b);
  const left = across?.left ?? (ra.top === rb.top ? ra.left : Math.min(ra.left, rb.left));
  const right = across?.right ?? (ra.top === rb.top ? rb.right : Math.max(ra.right, rb.right));
  // Room for the handles' knobs above and below the selection.
  return new DOMRect(left, ra.top - KNOB, right - left, rb.bottom - ra.top + 2 * KNOB);
}

/** The five highlight colors; `current` shows pressed. */
export function Swatches(props: {
  current?: HighlightColor;
  onColor: (c: HighlightColor) => void;
}) {
  return (
    <div className="sel-bar-colors">
      {HIGHLIGHT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className="sel-swatch"
          data-c={c}
          aria-label={`Highlight in ${c}`}
          title={`Highlight in ${c}`}
          {...(props.current ? { "aria-pressed": c === props.current } : {})}
          onClick={() => props.onColor(c)}
        >
          <span />
        </button>
      ))}
    </div>
  );
}

export function SelectionBar(props: {
  /** The text (`.reader-turn`). */
  root: HTMLElement | null;
  /** Null closes the bar. */
  sel: Sel | null;
  /** The word the hold started on: over both pages of a spread, the bar sits on its page. */
  held?: number;
  onColor: (c: HighlightColor) => void;
  onNote: () => void;
  onTranslate: () => void;
  /** Translate is open: its pane (`children`) sits under the row. */
  translating?: boolean;
  children?: ReactNode;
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
  return (
    <AnchoredPopover
      anchor={first}
      onClose={props.onClose}
      label="Selection"
      measure={() => selBox(el, sel, props.held)}
      side="top"
      align="center"
      className={props.away ? "sel-bar sel-bar--away" : "sel-bar"}
      // The selection decides: a tap outside closes it, a scroll does not.
      closeOnPressOutside={false}
      collisionBoundary={props.area ?? null}
      {...(props.style ? { style: props.style } : {})}
    >
      <div className="sel-bar-row">
        <Swatches onColor={props.onColor} />
        <button type="button" className="sel-bar-act" onClick={props.onNote}>
          <Pencil aria-hidden />
          Note
        </button>
        <button
          type="button"
          className="sel-bar-act"
          aria-expanded={!!props.translating}
          onClick={props.onTranslate}
        >
          <Languages aria-hidden />
          Translate
        </button>
      </div>
      {props.translating ? props.children : null}
    </AnchoredPopover>
  );
}
