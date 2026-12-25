/**
 * The bar over a fresh selection: the five highlight colors, then Note, then Translate, whose
 * pane opens under them. It sits above the selection, or below it when there is no room above.
 */
import type { HighlightColor } from "@app/db";
import { AnchoredPopover } from "@app/ui";
import { Languages, Pencil } from "lucide-react";
import { createPortal } from "react-dom";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { HIGHLIGHT_COLORS } from "../../wordcard/pairMarks.js";
import { wordEnd, wordStart } from "../flowAnchor.js";
import type { Sel } from "./selection.js";
import { followLayout } from "./followLayout.js";
import { usePaneButton } from "./NotePop.js";
import { pageAt, pageEdges } from "./SelectionLayer.js";
import { wordEl } from "./wordIndex.js";

/** How far a handle's knob reaches past the line (reader.css, .sel-handle::after), and a gap. */
const KNOB = 16;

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

/**
 * The Dutch tokens whose English Translate marks. A selection of whole sentences has none, and
 * marks no English.
 */
export function selectedWords(
  tokens: readonly { i: number; sent: number; is_word: boolean }[],
  sel: Sel,
): ReadonlySet<number> | undefined {
  const run = sentenceRun(tokens, sel);
  if (run.first === sel.first && run.last === sel.last) return undefined;
  return new Set(Array.from({ length: sel.last - sel.first + 1 }, (_, k) => sel.first + k));
}

/** The popover's gap to its anchor (sideOffset 8) and to the edge (collisionPadding 12). */
const GAP = 20;

/** The room for a bar above and under `box`, inside `bounds`. */
function roomAround(box: DOMRect, bounds: { top: number; bottom: number }) {
  return {
    top: Math.floor(box.top - bounds.top - GAP),
    bottom: Math.floor(bounds.bottom - box.bottom - GAP),
  };
}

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
  const room = roomAround(box, bounds);
  const other = current === "top" ? "bottom" : "top";
  const side = room[current] >= need || room[current] >= room[other] ? current : other;
  return { side, room: room[side] };
}

/**
 * The side of the words' box a bar opens on: above them when the bar fits there with its note's
 * pane open (`need`), else under them when it fits there, else the side with more room. The bar
 * keeps that side while it is open, so Note never moves it across the words.
 */
export function openSide(
  box: DOMRect,
  bounds: { top: number; bottom: number },
  need: number,
): "top" | "bottom" {
  const room = roomAround(box, bounds);
  if (room.top >= need) return "top";
  if (room.bottom >= need) return "bottom";
  return room.top >= room.bottom ? "top" : "bottom";
}

/** A phone: the bar's colors take a row of their own (reader.css). */
const PHONE = "(max-width: 699px), (max-height: 559px)";
/**
 * A bar's height with its note's pane open, in px: its row (two on a phone) and the pane (the
 * note box, Cancel and Save), as select.css draws them.
 */
export const barNeed = () => (window.matchMedia?.(PHONE).matches ? 89 : 44) + 171;
/** The least a bar with its note's pane takes: its row and the pane with a short note box. */
const barLeast = () => (window.matchMedia?.(PHONE).matches ? 89 : 44) + 110;

/** The box a bar stays inside: its text area within the window. */
function boundsOf(area: HTMLElement | null) {
  const r = area?.getBoundingClientRect();
  return {
    top: Math.max(r?.top ?? 0, 0),
    bottom: Math.min(r?.bottom ?? window.innerHeight, window.innerHeight),
  };
}

/**
 * The side a bar opened on (openSide), kept while it stays open on `key` (its selection or its
 * highlight) and while it closes. `prefer` is a side handed over, as from the selection's bar to
 * the highlight's bar a note saved.
 */
export function useOpenSide(
  key: object | null,
  box: () => DOMRect,
  area: HTMLElement | null,
  prefer?: "top" | "bottom",
): "top" | "bottom" {
  const [kept, setKept] = useState<{ key: object; side: "top" | "bottom" } | null>(null);
  if (key && kept?.key !== key) {
    const next = { key, side: prefer ?? openSide(box(), boundsOf(area), barNeed()) };
    setKept(next);
    return next.side;
  }
  return kept?.side ?? "top";
}

/**
 * With its note's pane open a bar is no taller than the room on its side (`--bar-room`), so it
 * never flips across the words; the room follows the text as it scrolls. Null while closed.
 */
export function useNoteRoom(
  noting: boolean,
  side: "top" | "bottom",
  box: () => DOMRect,
  el: HTMLElement | null,
  area: HTMLElement | null,
): number | null {
  const [room, setRoom] = useState<number | null>(null);
  const latest = useRef(box);
  useLayoutEffect(() => {
    latest.current = box;
  });
  useLayoutEffect(() => {
    if (!noting || !el) return;
    const least = barLeast();
    // followLayout places once at once, then again as the text moves.
    const f = followLayout(area ? [el, area] : [el], () => {
      const r = Math.max(roomAround(latest.current(), boundsOf(area))[side], least);
      setRoom((cur) => (cur !== null && Math.abs(cur - r) < 1 ? cur : r));
      return r;
    });
    return f.stop;
  }, [noting, side, el, area]);
  return noting ? room : null;
}

/** Puts `box` over the page word `at` is on (see usePageBoundary). */
function placePage(box: HTMLElement, root: HTMLElement, at: number, area: HTMLElement): void {
  const edges = pageEdges(area);
  const w = wordEl(root, at);
  const a = area.getBoundingClientRect();
  const paper = area.querySelector(".book-paper")?.getBoundingClientRect();
  const outer = paper && paper.width > 0 ? paper : a;
  let left = outer.left;
  let right = outer.right;
  if (edges && w) {
    const r = wordStart(w);
    const p = pageAt(area)((r.left + r.right) / 2);
    const [prev, page, next] = [edges(p - 1), edges(p), edges(p + 1)];
    if (prev.right > outer.left && page.left > outer.left) left = (prev.right + page.left) / 2;
    if (next.left < outer.right && page.right < outer.right) right = (page.right + next.left) / 2;
  }
  Object.assign(box.style, {
    position: "fixed",
    left: `${left}px`,
    top: `${a.top}px`,
    width: `${right - left}px`,
    height: `${a.height}px`,
    visibility: "hidden",
    pointerEvents: "none",
  });
}

/**
 * In Book, the page word `at` is on, from the paper's edge to the spine (the middle of the gap
 * between the pages): an invisible box (`node`, to render) a bar keeps inside, so it never sits
 * across the spine or past the paper. Scroll has none: the text area is the bar's box.
 */
export function usePageBoundary(
  root: HTMLElement | null,
  at: number | undefined,
  area: HTMLElement | null,
): { box: HTMLElement | null; node: ReactNode } {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const book = !!area?.matches(".book") && !!root && at !== undefined;
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      if (el && root && area && at !== undefined) placePage(el, root, at, area);
      setBox(el);
    },
    [root, at, area],
  );
  // The window resized under an open bar: the box follows the page.
  useEffect(() => {
    if (!box || !root || !area || at === undefined) return;
    const again = () => placePage(box, root, at, area);
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [box, root, at, area]);
  const node = book
    ? createPortal(<div className="sel-page" aria-hidden ref={ref} />, document.body)
    : null;
  return { box: book ? box : null, node };
}

/**
 * For the row of an opening bar: the bar takes the focus itself, before the popover gives it to the
 * first color, whose ring would look like a chosen color.
 */
export const focusBar = (row: HTMLDivElement | null) =>
  row?.closest<HTMLElement>(".sel-bar")?.focus({ preventScroll: true });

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
  /** The note's pane is open: it (`children`) sits under the row. */
  noting?: boolean;
  onTranslate: () => void;
  /** Translate is open: its pane (`children`) sits under the row. */
  translating?: boolean;
  /** The pane's id (Translate controls it). */
  paneId?: string;
  /** The note's pane's id (Note controls it). */
  notePaneId?: string;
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
  /** Told the side the bar sits on (above or under the words), as it opens and when it moves. */
  onSide?: (side: "top" | "bottom") => void;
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
  const held = sel ? Math.min(Math.max(props.held ?? sel.first, sel.first), sel.last) : undefined;
  const page = usePageBoundary(el, held, area);
  const bounds = () => boundsOf(area);
  // The side it opened on, kept while the note's pane opens and closes.
  const opensOn = useOpenSide(sel, () => selBox(el, sel, props.held), area);
  const noting = !!props.noting && !!sel && !translating;
  const noteRoom = useNoteRoom(noting, opensOn, () => selBox(el, sel, props.held), el, area);
  const barSide = tr?.side ?? opensOn;
  const onSide = props.onSide;
  useLayoutEffect(() => {
    if (sel) onSide?.(barSide);
  }, [sel, barSide, onSide]);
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
    const current = opensOn;
    const around = props.around ?? sel;
    const { side, room } = translateSide(selBox(el, around, props.held), bounds(), current, need);
    setOpened({ side, room: Math.max(room, least), least });
  };
  // The text scrolls and reflows under the bar: its height follows, its side stays.
  const side = tr?.side;
  const least = tr?.least ?? 0;
  // Followed only while something moves (a scroll, a resize, a reflow), never every frame.
  useEffect(() => {
    if (!side || !el) return;
    const f = followLayout(area ? [el, area] : [el], () => {
      const b = latest.current();
      const r = boundsRef.current();
      const now = Math.max(
        Math.floor(side === "top" ? b.top - r.top - GAP : r.bottom - b.bottom - GAP),
        least,
      );
      setOpened((cur) => (cur && Math.abs(cur.room - now) >= 1 ? { ...cur, room: now } : cur));
      return now;
    });
    return f.stop;
  }, [side, least, el, area]);
  const room = tr?.room ?? (noting ? noteRoom : null);
  const style: CSSProperties = {
    ...props.style,
    ...(room !== null ? ({ "--bar-room": `${room}px` } as CSSProperties) : {}),
  };
  const classes = [
    "sel-bar",
    barSide === "top" ? "sel-bar--above" : "sel-bar--below",
    props.away && "sel-bar--away",
    room !== null && "sel-bar--fit",
  ];
  const pane = props.translating || props.noting ? props.children : null;
  // Not when the other pane takes its place.
  const noteRef = usePaneButton(!!props.noting, !!sel && !props.translating);
  const translateRef = usePaneButton(!!props.translating, !!sel && !props.noting);
  return (
    <AnchoredPopover
      anchor={first}
      onClose={props.onClose}
      label="Selection"
      measure={() => latest.current()}
      side={barSide}
      align="center"
      className={classes.filter(Boolean).join(" ")}
      // The selection decides: a tap outside closes it, a scroll does not.
      closeOnPressOutside={false}
      collisionBoundary={page.box ?? area}
      style={style}
    >
      {page.node}
      <div ref={focusBar} className="sel-bar-row">
        <Swatches onColor={props.onColor} />
        <button
          ref={noteRef}
          type="button"
          className="sel-bar-act"
          aria-expanded={!!props.noting}
          {...(props.noting && props.notePaneId ? { "aria-controls": props.notePaneId } : {})}
          onClick={props.onNote}
        >
          <Pencil aria-hidden />
          Note
        </button>
        <button
          ref={translateRef}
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
      {pane}
    </AnchoredPopover>
  );
}
