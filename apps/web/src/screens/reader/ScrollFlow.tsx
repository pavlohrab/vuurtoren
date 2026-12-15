/**
 * Scroll mode: the whole text as one flow in its own scroller, the way Book shows it in pages.
 * It tells the reader the first word on screen once the scrolling settles, and which pages
 * the reader has passed.
 */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { takeVolumeKeys } from "../../platform/volumeKeys.js";
import { liftedBy } from "../../shell/revealAboveSheet.js";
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

export interface ScrollHandle {
  /** Scroll one screen on (1) or back (-1). */
  step: (dir: 1 | -1) => void;
}

interface Props {
  /** Open on the word at `char`; `segment` is the page it is in. */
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
  /** How far the text (`.scroll-lift`) is lifted above the word sheet, in px. */
  lift?: number;
  /** The lift became scroll; `rest` is what had no room (the end of the text) and stays a lift. */
  onLift?: (rest: number) => void;
  handle?: RefObject<ScrollHandle | null>;
  /** The name of the scroller for screen readers. */
  label?: string;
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
  // Where the flow last put the scroll itself, on opening or after a reflow: that scroll is not
  // the reader's, so it is not read as a place.
  const ownTop = useRef<number | null>(null);

  // Where a step is scrolling to, until the scroll settles.
  const stepTo = useRef<number | null>(null);
  // Part of the lift stayed when the place was read: read it again when the sheet closes.
  const liftLeft = useRef(false);

  /** Where the text is clear: under the fade, right below the margin row. */
  const viewTop = (root: HTMLElement) => root.getBoundingClientRect().top + FADE_PX;

  /**
   * How far `el` is below the clear top, without the lift. A word broken over two lines by a
   * hyphen is measured on its last line: that line stays when Justify is turned off.
   */
  const offsetOf = (root: HTMLElement, el: HTMLElement, whole = false) => {
    const lines = el.getClientRects();
    const box = whole
      ? el.getBoundingClientRect()
      : (lines[lines.length - 1] ?? el.getBoundingClientRect());
    return box.top - viewTop(root) + liftedBy(el.closest(".scroll-lift"));
  };

  /**
   * Turn the lift above the word sheet into scroll, so nothing moves on the screen and the place
   * is the word the reader sees. False while the text is still coming down (the sheet closed).
   */
  const landLift = (root: HTMLElement): boolean => {
    const el = root.querySelector<HTMLElement>(".scroll-lift");
    const px = liftedBy(el);
    if (!el || px < 1) return true;
    if (!latest.current.lift) return false;
    const from = root.scrollTop;
    root.scrollTop = from + px;
    const left = px - (root.scrollTop - from);
    const rest = left < 1 ? 0 : left;
    liftLeft.current = rest > 0;
    el.style.transition = "none";
    el.style.setProperty("--book-lift", `${rest}px`);
    // Laid out once without the transition, so the lift does not ease back.
    void el.offsetHeight;
    el.style.transition = "";
    latest.current.onLift?.(rest);
    return true;
  };

  /** Read the first word on screen (once per settle: it walks the words) and tell the reader. */
  const settle = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    const root = rootRef.current;
    if (!root) return;
    stepTo.current = null;
    if (!landLift(root)) {
      timer.current = window.setTimeout(settle, SETTLE_MS);
      return;
    }
    const { plans, charOf, onAnchor, onPass } = latest.current;
    const r = root.getBoundingClientRect();
    const top = viewTop(root);
    const hit = firstVisibleWord(root, top, r.bottom, charOf);
    if (!hit) return;
    const list = root.querySelectorAll<HTMLElement>(WORD);
    let before = 0;
    for (const el of list) {
      if (Number(el.dataset["i"]) === hit.i) {
        anchor.current = { i: hit.i, offset: offsetOf(root, el) };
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
    // At the first word of the text the scroll stays at the top, so the Cloze notice above the
    // first word stays in view.
    const first = target === root.querySelector(WORD);
    // The whole word shows, also the first half of a word broken by a hyphen.
    if (!first) root.scrollTop += offsetOf(root, target, true);
    anchor.current = { i: Number(target.dataset["i"]), offset: offsetOf(root, target) };
    ownTop.current = root.scrollTop;
    // Only on opening.
  }, []);

  // Scrolling: read the place when it has been still for a moment.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onScroll = () => {
      // A scroll the flow made itself is skipped. Reading the place while the lines still move,
      // after a late font or a text size step, would take a different word for the saved one.
      // The ResizeObserver below puts the word back.
      if (ownTop.current !== null && Math.abs(root.scrollTop - ownTop.current) < 1) return;
      ownTop.current = null;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(settle, SETTLE_MS);
    };
    // A finger or the wheel takes over from a step.
    const onHand = () => {
      stepTo.current = null;
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    root.addEventListener("touchstart", onHand, { passive: true });
    root.addEventListener("wheel", onHand, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      root.removeEventListener("touchstart", onHand);
      root.removeEventListener("wheel", onHand);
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

  /** The words have moved: put the first word back where it was. */
  const keep = (root: HTMLElement) => {
    // A scroll still unread counts: read the place now, or the correction below would undo it.
    if (timer.current) settle();
    const a = anchor.current;
    if (!a) return;
    const el = root.querySelector<HTMLElement>(`.k-tok[data-i="${a.i}"]`);
    if (!el) return;
    const off = offsetOf(root, el);
    // At the top of the text it stays at the top, with the Cloze notice above the first word.
    if (root.scrollTop < 1 && el === root.querySelector(WORD)) a.offset = off;
    else if (off !== a.offset) {
      root.scrollTop += off - a.offset;
      ownTop.current = root.scrollTop;
    }
  };

  // Justify and the margins break the lines in other places, and no size has to change.
  const laidOut = useRef(false);
  useLayoutEffect(() => {
    if (laidOut.current && rootRef.current) keep(rootRef.current);
    laidOut.current = true;
    // keep reads everything from refs.
  }, [props.justify, props.margins]);

  // A resize (text size, rotation) moves the words: put the first word back where it was.
  useEffect(() => {
    const root = rootRef.current;
    const inner = innerRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      setSide(root);
      keep(root);
    });
    ro.observe(root);
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
    // keep reads everything from refs.
  }, []);

  // The sheet closed on a text that was still lifted: the text comes down, so the place moves.
  useEffect(() => {
    if (props.lift || !liftLeft.current) return;
    liftLeft.current = false;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, SETTLE_MS);
    // settle reads everything from refs.
  }, [props.lift]);

  /** A screen on or back, less the fade and one line, so a line cut at the edge shows whole. */
  const step = (dir: 1 | -1) => {
    const root = rootRef.current;
    if (!root) return;
    // The text has its own line height, larger in Gloss.
    const cs = getComputedStyle(root.querySelector(".k-reader, .k-sbs") ?? root);
    const line = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.5;
    const screen = Math.floor(Math.max(line, root.clientHeight - line - FADE_PX));
    const end = root.scrollHeight - root.clientHeight;
    // A press during a step goes on from where that step ends.
    const from = stepTo.current ?? root.scrollTop;
    const top = Math.max(0, Math.min(end, from + dir * screen));
    stepTo.current = top;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (typeof root.scrollTo === "function")
      root.scrollTo({ top, behavior: still ? "auto" : "smooth" });
    else root.scrollTop = top;
  };
  useImperativeHandle(props.handle, () => ({ step }));

  // Android: the volume keys scroll a screen.
  useEffect(() => {
    if (!props.volumeKeys) return;
    return takeVolumeKeys((dir) => step(dir));
    // step reads everything from refs.
  }, [props.volumeKeys]);

  // The keys that scroll (Space, Page Down, ↓) work from the start, unless a control has the focus.
  useEffect(() => {
    const root = rootRef.current;
    const on = document.activeElement;
    if (root && (!on || on.contains(root))) root.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={rootRef}
      className="scroll-flow"
      tabIndex={-1}
      role="region"
      aria-label={props.label}
      lang={props.lang}
      {...(props.justify ? { "data-justify": "" } : {})}
    >
      <div ref={innerRef} className="scroll-flow-inner">
        {props.children}
      </div>
    </div>
  );
}
