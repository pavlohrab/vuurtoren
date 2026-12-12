/**
 * Scroll mode: the whole text as one flow in its own scroller, the way Book shows it in pages.
 * It tells the reader the first word on screen once the scrolling settles, and which pages
 * the reader has passed.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { takeVolumeKeys } from "../../platform/volumeKeys.js";
import { PHONE_WIDTH, SPREAD_MIN_HEIGHT } from "./bookMath.js";
import { type Margins, SIDE_MARGINS } from "./readerPrefs.js";
import { firstVisibleWord, segmentAtChar } from "./flowAnchor.js";

/** Quiet time after the last scroll event before the place is read. */
const SETTLE_MS = 120;
/** The soft edge at the top of the scroller, in px: a line leaving there fades out. */
export const FADE_PX = 12;

export interface FlowAnchor {
  /** Token index of the first word on screen. */
  i: number;
  char: number;
  /** Words before the anchor, over all words. */
  share: number;
}

interface Props {
  /** Open on the word at `char`; `segment` is the page it is in (nothing is passed on opening). */
  start?: { segment: number; char: number };
  /** The pages, to tell which one a word is in. */
  plans: readonly { segment: { charStart: number; charEnd: number } }[];
  /** The character offset of token `i`. */
  charOf: (i: number) => number | undefined;
  onAnchor: (a: FlowAnchor) => void;
  /** A page was left behind going forward. A jump over three pages reports each once. */
  onPass: (segment: number) => void;
  /** Android: the volume keys scroll by a screen. */
  volumeKeys: boolean;
  /** The margin setting: the side space on a phone, as in the book. */
  margins?: Margins;
  /** Justified text, as in the book. */
  justify?: boolean;
  /** The text's language, for hyphenation. */
  lang?: string;
  children: ReactNode;
}

const WORD = ".k-tok[data-i]";

export function ScrollFlow(props: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  // The word at the top and how far its line is from the top edge, kept across a reflow.
  const anchor = useRef<{ i: number; offset: number } | null>(null);
  // The page the reader is in; passes are counted from here.
  const at = useRef(props.start?.segment ?? -1);
  const timer = useRef(0);
  // Where opening put the scroll: that scroll is not the reader's, so it is not read as a place.
  const openTop = useRef<number | null>(null);

  /** Where the text is clear: under the fade, right below the margin row. */
  const viewTop = (root: HTMLElement) => root.getBoundingClientRect().top + FADE_PX;

  /** Read the first word on screen (once per settle: it walks the words) and tell the reader. */
  const settle = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    const root = rootRef.current;
    if (!root) return;
    const { plans, charOf, onAnchor, onPass } = latest.current;
    const r = root.getBoundingClientRect();
    const top = viewTop(root);
    const hit = firstVisibleWord(root, top, r.bottom, charOf);
    if (!hit) return;
    const list = root.querySelectorAll<HTMLElement>(WORD);
    let before = 0;
    for (const el of list) {
      if (Number(el.dataset["i"]) === hit.i) {
        anchor.current = { i: hit.i, offset: el.getBoundingClientRect().top - top };
        break;
      }
      before++;
    }
    onAnchor({ i: hit.i, char: hit.char, share: list.length ? before / list.length : 0 });
    const seg = segmentAtChar(plans, hit.char);
    if (seg < 0) return;
    if (at.current >= 0) for (let k = at.current; k < seg; k++) onPass(k);
    at.current = seg;
  };

  // Open on the saved word.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const start = latest.current.start;
    if (!root || !start) return;
    let target: HTMLElement | null = null;
    for (const el of root.querySelectorAll<HTMLElement>(WORD)) {
      const c = latest.current.charOf(Number(el.dataset["i"]));
      if (c === undefined) continue;
      if (c > start.char) break;
      target = el;
    }
    if (!target) return;
    root.scrollTop += target.getBoundingClientRect().top - viewTop(root);
    anchor.current = { i: Number(target.dataset["i"]), offset: 0 };
    openTop.current = root.scrollTop;
    // Only on opening.
  }, []);

  // Scrolling: read the place when it has been still for a moment.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onScroll = () => {
      // The scroll made by opening: reading the place after a late font has moved the lines
      // would take a different word for the saved one. The reflow below puts the word back.
      if (openTop.current !== null && Math.abs(root.scrollTop - openTop.current) < 1) return;
      openTop.current = null;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(settle, SETTLE_MS);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer.current);
    };
    // settle reads everything from refs.
  }, []);

  /** The space at each side of the text: the book's, so a line is as long in both. */
  const setSide = (root: HTMLElement) => {
    const phone = root.clientWidth < PHONE_WIDTH || window.innerHeight < SPREAD_MIN_HEIGHT;
    const px = phone ? SIDE_MARGINS[latest.current.margins ?? "normal"] : 32;
    root.style.setProperty("--scroll-side", `${px}px`);
    root.style.setProperty("--scroll-fade", `${FADE_PX}px`);
  };
  useLayoutEffect(() => {
    if (rootRef.current) setSide(rootRef.current);
  }, [props.margins]);

  // A resize (text size, rotation) moves the words: put the first word back where it was.
  useEffect(() => {
    const root = rootRef.current;
    const inner = innerRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      setSide(root);
      // A scroll still unread counts: read it before the words move.
      if (timer.current) settle();
      const a = anchor.current;
      if (!a) return;
      const el = root.querySelector<HTMLElement>(`.k-tok[data-i="${a.i}"]`);
      if (!el) return;
      const off = el.getBoundingClientRect().top - viewTop(root);
      if (off !== a.offset) root.scrollTop += off - a.offset;
    });
    ro.observe(root);
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
    // settle reads everything from refs.
  }, []);

  // Android: the volume keys scroll a screen, less one line so the last line stays in view.
  useEffect(() => {
    if (!props.volumeKeys) return;
    return takeVolumeKeys((dir) => {
      const root = rootRef.current;
      if (!root) return;
      const cs = getComputedStyle(root);
      const line = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.5;
      const top = root.scrollTop + dir * Math.max(line, root.clientHeight - line);
      if (typeof root.scrollTo === "function") root.scrollTo({ top, behavior: "smooth" });
      else root.scrollTop = top;
    });
  }, [props.volumeKeys]);

  return (
    <div
      ref={rootRef}
      className="scroll-flow"
      lang={props.lang}
      {...(props.justify ? { "data-justify": "" } : {})}
    >
      <div ref={innerRef} className="scroll-flow-inner">
        {props.children}
      </div>
    </div>
  );
}
