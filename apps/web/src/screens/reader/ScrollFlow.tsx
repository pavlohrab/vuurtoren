/**
 * Scroll mode: the whole text as one flow in its own scroller, the way Book shows it in pages
 * (BookPages.tsx). It tells the reader the first word on screen once the scrolling settles.
 */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { liftedBy } from "../../shell/revealAboveSheet.js";
import { useStableHandler } from "../../useStableHandler.js";
import { firstOnScreen, sideMargin } from "./bookMath.js";
import {
  type FlowAnchor,
  firstVisibleWord,
  isOwnTap,
  reducedMotion,
  WORD,
  wordAtChar,
  wordEnd,
  wordStart,
} from "./flowAnchor.js";
import type { Margins } from "./readerPrefs.js";

/** Quiet time after the last scroll event before the place is read. */
const SETTLE_MS = 120;
/** The soft edge at the top of the scroller, in px: a line leaving there fades out. */
export const FADE_PX = 12;

export interface ScrollHandle {
  /** Scroll one screen on (1) or back (-1). */
  step: (dir: 1 | -1) => void;
  /**
   * Jump: the first word at or after `char` to the clear top, as the flow opens on `start`. The
   * reader moved, so the place is read again once it settles. False when the word was already
   * there and nothing moved. `down`: the word goes that share of the clear area down instead
   * (0.3 for a highlight or a search result), or as far as the text's start allows.
   */
  goTo: (char: number, to?: { down?: number }) => boolean;
}

interface Props {
  /** Open on the first word at or after `char`, once. */
  start: { char: number } | null;
  /** The character offset of token `i`. */
  charOf: (i: number) => number | undefined;
  /** The text has opened on `start`: the word there. */
  onOpen: (a: FlowAnchor) => void;
  /**
   * The words on screen once the scrolling settles. `byLift`: the first one changed only because
   * the lift became scroll, or the text came down as the sheet closed.
   */
  onAnchor: (a: FlowAnchor, byLift: boolean) => void;
  /**
   * The words on screen after the lines moved (an answer or a font came in, the text size
   * changed). The reader did not move, so this is not a place to save.
   */
  onReflow: (a: FlowAnchor) => void;
  /** A tap that is not on a word: hide or show the bars. */
  onMiddle: () => void;
  /** Lift the text by this much, so a word stays above the word sheet (px). */
  lift: number;
  /** The lift became scroll; `rest` is what had no room (the end of the text) and stays a lift. */
  onLift: (rest: number) => void;
  handle: RefObject<ScrollHandle | null>;
  /** The name of the scroller for screen readers. */
  label?: string;
  /** The margin setting: the side space on a phone, as in the book. */
  margins?: Margins;
  /** Justified text, as in the book. */
  justify?: boolean;
  /** The text's language, for hyphenation. */
  lang?: string;
  /** Some words have the dots of Show grammar, so every word has their room (scroll.css). */
  dots?: boolean;
  /** A layer over the text that scrolls and lifts with it: the bookmarks' margin marks. */
  margin?: ReactNode;
  children: ReactNode;
}

/** The word kept in its place when the lines move. */
interface Kept {
  i: number;
  /** How far its last line is below the clear top, in px. */
  offset: number;
  /** How far that line is below the start of what scrolls: it changes only when the lines move. */
  depth: number;
}

export function ScrollFlow({ margins = "normal", lift, ...props }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const liftRef = useRef<HTMLDivElement>(null);
  const kept = useRef<Kept | null>(null);
  // What the last read found: the first word, and how much lift was left.
  const read = useRef({ i: -1, lift: 0 });
  const timer = useRef(0);
  // A read of the place waits for the scroll to be still.
  const settling = useRef(false);
  const reflowTimer = useRef(0);
  // Where the flow last put the scroll itself, on opening or after a reflow: that scroll is not
  // the reader's, so it is not read as a place.
  const ownTop = useRef<number | null>(null);
  // Where a step is scrolling to, until the scroll settles.
  const stepTo = useRef<number | null>(null);

  /** Where the text is clear: under the fade, right below the margin row. */
  const viewTop = (root: HTMLElement) => root.getBoundingClientRect().top + FADE_PX;

  /** How far a word's line is below the clear top, without the lift. */
  const below = (root: HTMLElement, line: DOMRect) =>
    line.top - viewTop(root) + liftedBy(liftRef.current);

  const wordOf = (root: HTMLElement, i: number) =>
    root.querySelector<HTMLElement>(`.k-tok[data-i="${i}"]`);

  /** Keep this word where it is now when the lines move. */
  const keepWord = (root: HTMLElement, el: HTMLElement) => {
    const offset = below(root, wordEnd(el));
    kept.current = { i: Number(el.dataset["i"]), offset, depth: offset + root.scrollTop };
  };

  /** The one writer of the lift on the text. */
  const showLift = (px: number) => liftRef.current?.style.setProperty("--book-lift", `${px}px`);

  /**
   * Turn the lift above the word sheet into scroll, so nothing moves on the screen and the place
   * is the word the reader sees. Returns the lift that had no room.
   */
  const landLift = (root: HTMLElement, px: number): number => {
    const el = liftRef.current;
    if (!el || px < 1) return 0;
    const from = root.scrollTop;
    root.scrollTop = from + px;
    const left = px - (root.scrollTop - from);
    const rest = left < 1 ? 0 : left;
    el.style.transition = "none";
    showLift(rest);
    // Laid out once without the transition, so the lift does not ease back.
    void el.offsetHeight;
    el.style.transition = "";
    props.onLift(rest);
    return rest;
  };

  /** The words on screen now. It walks the words, so ask once per settle. */
  const wordsSeen = (root: HTMLElement) =>
    firstVisibleWord(root, viewTop(root), root.getBoundingClientRect().bottom, props.charOf);

  /**
   * Read the first word on screen (once per settle: it walks the words) and tell the reader.
   * False while the text is still coming down (the sheet closed).
   */
  const settle = useStableHandler((): boolean => {
    const root = rootRef.current;
    if (!root) return true;
    stepTo.current = null;
    const lifted = liftedBy(liftRef.current);
    if (lifted >= 1 && !lift) return false;
    const rest = landLift(root, lifted);
    const top = viewTop(root);
    const bottom = root.getBoundingClientRect().bottom;
    const hit = firstVisibleWord(root, top, bottom, props.charOf);
    // The word that would be first with the lift of the last read.
    const moved = lifted - read.current.lift;
    const unlifted =
      Math.abs(moved) < 1
        ? null
        : firstVisibleWord(root, top - moved, bottom - moved, props.charOf);
    const byLift = unlifted !== null && unlifted.i === read.current.i;
    read.current.lift = rest;
    if (!hit) return true;
    read.current.i = hit.i;
    keepWord(root, wordOf(root, hit.i)!);
    props.onAnchor(hit, byLift);
    return true;
  });

  const settleSoon = useStableHandler(() => {
    const later = () => {
      window.clearTimeout(timer.current);
      settling.current = true;
      timer.current = window.setTimeout(() => {
        settling.current = false;
        if (!settle()) later();
      }, SETTLE_MS);
    };
    later();
  });

  // The lift is set before the text opens, because the opening word is measured without it.
  // A word tapped as the scroll stops lifts the text before the place is read. The place is then
  // read first, where the scroll stopped, or the lift would be taken for a scroll of the reader's.
  const liftWas = useRef(lift);
  useLayoutEffect(() => {
    if (lift && !liftWas.current && settling.current) {
      window.clearTimeout(timer.current);
      settling.current = false;
      settle();
    }
    liftWas.current = lift;
    showLift(lift);
  }, [lift, settle]);

  /** Scroll towards `to` (a step), as far as the text goes. */
  const stepTowards = (root: HTMLElement, to: number) => {
    const top = Math.max(0, Math.min(root.scrollHeight - root.clientHeight, to));
    stepTo.current = top;
    if (typeof root.scrollTo === "function")
      root.scrollTo({ top, behavior: reducedMotion() ? "auto" : "smooth" });
    else root.scrollTop = top;
  };

  /** The lines moved by `dy`: scroll as far. A step under way goes on to its end. */
  const follow = (root: HTMLElement, dy: number) => {
    root.scrollTop += dy;
    ownTop.current = root.scrollTop;
    if (stepTo.current !== null) stepTowards(root, stepTo.current + dy);
  };

  /** The scroll went up by `-since` because the browser held it to the end of a shorter text. */
  const heldAtEnd = (root: HTMLElement, since: number) =>
    since < 0 && root.scrollTop >= root.scrollHeight - root.clientHeight - 1;

  /** The words have moved: put the kept word back where it was. */
  const keep = useStableHandler(() => {
    const root = rootRef.current;
    const a = kept.current;
    const el = root && a && wordOf(root, a.i);
    if (!root || !a || !el) return;
    const offset = below(root, wordEnd(el));
    // The reader can have scrolled since the last scroll event: that part stays. At the end of
    // the text it is the browser, holding the scroll to a text that got shorter.
    const own = ownTop.current !== null && Math.abs(root.scrollTop - ownTop.current) < 1;
    const since = own ? 0 : root.scrollTop - (a.depth - a.offset);
    if (!heldAtEnd(root, since)) a.offset -= since;
    a.depth = offset + root.scrollTop;
    // At the top of the text it stays at the top, with the Cloze notice above the first word.
    if (root.scrollTop < 1 && el === root.querySelector(WORD)) a.offset = offset;
    else if (offset !== a.offset) follow(root, offset - a.offset);
  });

  const onScroll = useStableHandler(() => {
    const root = rootRef.current;
    if (!root) return;
    // A scroll the flow made itself is skipped. Reading the place while the lines still move,
    // after a late font or a text size step, would take a different word for the saved one.
    // The ResizeObserver below puts the word back.
    if (ownTop.current !== null && Math.abs(root.scrollTop - ownTop.current) < 1) return;
    ownTop.current = null;
    // The lines can have moved since the last event (an answer came in), before the observer
    // has seen it.
    const a = kept.current;
    const el = a && wordOf(root, a.i);
    if (a && el) {
      const grown = below(root, wordEnd(el)) + root.scrollTop - a.depth;
      // A text that got shorter at its end: the browser moved the scroll, so the word goes back.
      if (grown <= -1 && heldAtEnd(root, root.scrollTop - (a.depth - a.offset))) return keep();
      if (Math.abs(grown) >= 1) follow(root, grown);
    }
    // Until the place is read, a word at the top is kept. A few words are measured per event.
    const words = root.querySelectorAll<HTMLElement>(WORD);
    const top = viewTop(root);
    const k = firstOnScreen(
      words.length,
      (n) => (words[n]!.getBoundingClientRect().bottom > top ? 1 : 0),
      1,
    );
    if (k >= 0) keepWord(root, words[k]!);
    settleSoon();
  });

  // Scrolling: read the place when it has been still for a moment.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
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
  }, [onScroll]);

  /** The space at each side of the text: the book's, so a line is as long in both. */
  const setSide = useStableHandler(() => {
    const root = rootRef.current;
    if (!root) return;
    const px = sideMargin(root.clientWidth, window.innerHeight, margins);
    root.style.setProperty("--scroll-side", `${px}px`);
    root.style.setProperty("--scroll-fade", `${FADE_PX}px`);
  });

  // Justify and the margins break the lines in other places, and no size has to change.
  const laidOut = useRef(false);
  useLayoutEffect(() => {
    setSide();
    if (laidOut.current) keep();
    laidOut.current = true;
  }, [props.justify, margins, setSide, keep]);

  // After the side space, which breaks the lines.
  const open = useStableHandler(() => {
    const root = rootRef.current;
    const el = root && props.start ? wordAtChar(root, props.start.char, props.charOf) : null;
    if (!root || !el) return;
    // At the first word of the text the scroll stays at the top, so the Cloze notice above the
    // first word stays in view.
    if (el !== root.querySelector(WORD)) root.scrollTop += below(root, wordStart(el));
    keepWord(root, el);
    ownTop.current = root.scrollTop;
    const i = Number(el.dataset["i"]);
    read.current.i = i;
    const seen = wordsSeen(root);
    props.onOpen({
      first: seen?.first ?? null,
      i,
      char: props.charOf(i) ?? 0,
      last: seen?.last ?? null,
    });
  });
  useLayoutEffect(() => open(), [open]);

  /** Report the words on screen once the lines are still. */
  const reflowed = useStableHandler(() => {
    window.clearTimeout(reflowTimer.current);
    reflowTimer.current = window.setTimeout(() => {
      // The reader is scrolling: `settle` reads the words, as the place they went to.
      if (settling.current) return;
      const seen = rootRef.current && wordsSeen(rootRef.current);
      if (seen) props.onReflow(seen);
    }, SETTLE_MS);
  });

  // A resize (text size, rotation) moves the words: put the first word back where it was.
  useEffect(() => {
    const root = rootRef.current;
    const inner = innerRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      setSide();
      keep();
      reflowed();
    });
    ro.observe(root);
    if (inner) ro.observe(inner);
    return () => {
      ro.disconnect();
      window.clearTimeout(reflowTimer.current);
    };
  }, [setSide, keep, reflowed]);

  // The sheet closed on a text that was still lifted: the text comes down, so the place moves.
  useEffect(() => {
    if (!lift && read.current.lift > 0) settleSoon();
  }, [lift, settleSoon]);

  /** A screen on or back, less the fade and one line, so a line cut at the edge shows whole. */
  const step = useStableHandler((dir: 1 | -1) => {
    const root = rootRef.current;
    if (!root) return;
    // The text has its own line height, larger in Gloss.
    const cs = getComputedStyle(root.querySelector(".k-reader, .k-sbs") ?? root);
    const line = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.5;
    const screen = Math.floor(Math.max(line, root.clientHeight - line - FADE_PX));
    // A press during a step goes on from where that step ends.
    stepTowards(root, (stepTo.current ?? root.scrollTop) + dir * screen);
  });
  const goTo = useStableHandler((char: number, to?: { down?: number }): boolean => {
    const root = rootRef.current;
    const el = root ? wordAtChar(root, char, props.charOf) : null;
    if (!root || !el) return false;
    stepTo.current = null;
    const from = root.scrollTop;
    // The first word of the text goes to the very top, with what sits above it in view.
    if (el === root.querySelector(WORD)) root.scrollTop = 0;
    else {
      const box = root.getBoundingClientRect();
      const down = to?.down ? Math.round(to.down * (box.bottom - viewTop(root))) : 0;
      root.scrollTop = Math.max(0, root.scrollTop + below(root, wordStart(el)) - down);
    }
    keepWord(root, el);
    if (Math.abs(root.scrollTop - from) < 1) return false;
    settleSoon();
    return true;
  });
  useImperativeHandle(props.handle, () => ({ step, goTo }), [step, goTo]);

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
      {...(props.dots ? { "data-dots": "" } : {})}
    >
      <div ref={innerRef} className="scroll-flow-inner">
        <div
          ref={liftRef}
          className="scroll-lift"
          onClick={(e) => {
            // Book's tap in the middle; Scroll has no sides to turn.
            if (e.defaultPrevented || !(e.target instanceof Element)) return;
            if (!isOwnTap(e.target)) props.onMiddle();
          }}
        >
          {props.children}
          {props.margin}
        </div>
      </div>
    </div>
  );
}
