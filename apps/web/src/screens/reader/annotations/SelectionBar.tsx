/**
 * The bar over a fresh selection: the five highlight colors, then Note, then Translate, whose
 * pane opens under them. It sits above the selection, or below it when there is no room above.
 */
import type { HighlightColor } from "@app/db";
import { AnchoredPopover } from "@app/ui";
import { Languages, Pencil } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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

/**
 * The whole sentences of a selection, from the first word of its first sentence to the last word
 * of its last: with Translate open the bar sits against them, so it never covers the Dutch that
 * a tap colors.
 */
export function sentenceRun(
  tokens: readonly { i: number; sent: number; is_word: boolean }[],
  sel: Sel,
): Sel {
  const from = tokens.find((t) => t.i === sel.first)?.sent;
  const to = tokens.find((t) => t.i === sel.last)?.sent;
  if (from === undefined || to === undefined) return sel;
  let { first, last } = sel;
  for (const t of tokens) {
    if (!t.is_word || t.sent < from || t.sent > to) continue;
    first = Math.min(first, t.i);
    last = Math.max(last, t.i);
  }
  return { first, last };
}

/** The popover's gap to its anchor (sideOffset 8) and to the edge (collisionPadding 12). */
const GAP = 20;

/**
 * The side of the sentences' box the bar with Translate opens on, and the height it has there.
 * It keeps the side it had (`current`) when `need` fits there, so opening Translate never moves
 * the button away; else the side with more room.
 */
export function translateSide(
  box: DOMRect,
  bounds: { top: number; bottom: number },
  current: "top" | "bottom",
  need: number,
): { side: "top" | "bottom"; room: number } {
  const room = {
    top: Math.floor(box.top - bounds.top - GAP),
    bottom: Math.floor(bounds.bottom - box.bottom - GAP),
  };
  const other = current === "top" ? "bottom" : "top";
  const side = room[current] >= need || room[current] >= room[other] ? current : other;
  return { side, room: room[side] };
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
  /** The pane's id (Translate controls it). */
  paneId?: string;
  /** The selected sentences: with Translate open the bar sits against them. */
  around?: Sel;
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
  const translating = !!props.translating && !!sel;
  const box = () => selBox(el, translating && props.around ? props.around : sel, props.held);
  const latest = useRef(box);
  useLayoutEffect(() => {
    latest.current = box;
  });
  /** With Translate open: its side (kept while open), the height it has there, and the least. */
  const [opened, setOpened] = useState<{
    side: "top" | "bottom";
    room: number;
    least: number;
  } | null>(null);
  const tr = translating ? opened : null;
  const area = props.area ?? null;
  const bounds = () => {
    const r = area?.getBoundingClientRect();
    return {
      top: Math.max(r?.top ?? 0, 0),
      bottom: Math.min(r?.bottom ?? window.innerHeight, window.innerHeight),
    };
  };
  const boundsRef = useRef(bounds);
  useLayoutEffect(() => {
    boundsRef.current = bounds;
  });
  /** Translate pressed: the side it opens on, from where the bar is now and the sentences' room. */
  const openTranslate = (bar: HTMLElement | null) => {
    const row = bar?.querySelector<HTMLElement>(".sel-bar-row")?.offsetHeight || 44;
    // One line of English and the hint under the row (the pane's padding, 24 px of English,
    // the hint and its margin).
    const need = row + 78;
    const least = row + 50;
    const current = bar?.dataset["side"] === "bottom" ? "bottom" : "top";
    const around = props.around ?? sel;
    const { side, room } = translateSide(selBox(el, around, props.held), bounds(), current, need);
    setOpened({ side, room: Math.max(room, least), least });
  };
  // The text scrolls and reflows under the bar: its height follows, its side stays.
  const side = tr?.side;
  const least = tr?.least ?? 0;
  useEffect(() => {
    if (!side) return;
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const b = latest.current();
      const r = boundsRef.current();
      const now = Math.max(
        Math.floor(side === "top" ? b.top - r.top - GAP : r.bottom - b.bottom - GAP),
        least,
      );
      setOpened((cur) => (cur && Math.abs(cur.room - now) >= 1 ? { ...cur, room: now } : cur));
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [side, least]);
  const style: CSSProperties = {
    ...props.style,
    ...(tr ? ({ "--bar-room": `${tr.room}px` } as CSSProperties) : {}),
  };
  const classes = ["sel-bar", props.away && "sel-bar--away", tr && "sel-bar--tr"];
  return (
    <AnchoredPopover
      anchor={first}
      onClose={props.onClose}
      label="Selection"
      measure={() => latest.current()}
      side={tr?.side ?? "top"}
      align="center"
      className={classes.filter(Boolean).join(" ")}
      // The selection decides: a tap outside closes it, a scroll does not.
      closeOnPressOutside={false}
      collisionBoundary={area}
      style={style}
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
          {...(props.translating && props.paneId ? { "aria-controls": props.paneId } : {})}
          onClick={(e) => {
            if (!props.translating) openTranslate(e.currentTarget.closest<HTMLElement>(".sel-bar"));
            props.onTranslate();
          }}
        >
          <Languages aria-hidden />
          Translate
        </button>
      </div>
      {props.translating ? props.children : null}
    </AnchoredPopover>
  );
}
