/**
 * The part of the list that is drawn: what is in sight and ten rows beyond, against the page's own
 * scroll. The rows have different heights, so the page is kept in place here whenever a height or
 * the part above the list changes.
 */
import { useLocation } from "@tanstack/react-router";
import { type Range, defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

const page = () => document.getElementById("content");

/** The row at the top edge of the page, and how far the page is past its top. */
interface Place {
  key: string;
  past: number;
}
/** Where a visit to the page ended, with the heights that were measured at that width. */
interface Visit extends Place {
  width: number;
  sizes: ReturnType<ReturnType<typeof useVirtualizer>["takeSnapshot"]>;
}
/** By the entry of the history, so that only Back leads to the old place. */
const places = new Map<string, Visit>();
const MOST_PLACES = 20;
/** The row stands when it did not move for this many frames, and it is not held for longer than these. */
const STILL_FRAMES = 3;
const MOST_FRAMES = 60;
/** Of a row that got lower, at least this much stays in sight. */
const LEAST_SEEN = 8;

export function useWordWindow({
  box,
  keys,
  estimate,
  shape,
  kept,
  asked,
  drawn: some,
}: {
  box: RefObject<HTMLElement | null>;
  /** The list is on the page. Before it there is nothing to measure. */
  drawn: boolean;
  /** Another one is another list, so its rows are not followed. */
  asked: string;
  keys: readonly string[];
  estimate: (index: number) => number;
  /** Another one means other heights. */
  shape: string;
  /** Rows that stay drawn wherever the page is. */
  kept: readonly number[];
}) {
  // On the way out the address is the next page's already, and the list is still drawn.
  const here = useLocation({ select: (l) => `${l.pathname}\n${l.state.__TSR_key ?? ""}` });
  const [first] = useState(here);
  const [visit, setVisit] = useState(here);
  if (here !== visit && here.split("\n")[0] === first.split("\n")[0]) setVisit(here);
  const [back] = useState(() => places.get(visit));
  const [margin, setMargin] = useState(0);
  // Heights of another width are guesses at best.
  const [sizes] = useState(() => (back?.width === page()?.clientWidth ? back?.sizes : undefined));
  // eslint-disable-next-line react-hooks/incompatible-library -- nothing of it is memoized here
  const list = useVirtualizer<HTMLElement, HTMLElement, string>({
    count: keys.length,
    getScrollElement: page,
    estimateSize: estimate,
    getItemKey: (i) => keys[i]!,
    // To the part of a pixel: rounded, a screen of rows is some pixels too long or too short.
    measureElement: (el) => el.getBoundingClientRect().height || el.offsetHeight,
    overscan: 10,
    scrollMargin: margin,
    ...(sizes ? { initialMeasurementsCache: sizes as never } : {}),
    rangeExtractor: (range: Range) => {
      const drawn = defaultRangeExtractor(range);
      const more = kept.filter((i) => i < range.count && !drawn.includes(i));
      return more.length ? [...drawn, ...more].sort((a, b) => a - b) : drawn;
    },
  });

  // The latest, for the effects that listen.
  const now = useRef({ list, margin, keys, visit });
  useLayoutEffect(() => {
    now.current = { list, margin, keys, visit };
  });

  /** Null above the list. */
  const place = useRef<Place | null>(back ?? null);
  /** What the page is told to do by the effects below. */
  const moves = useRef<{
    note(): void;
    stand(): void;
    hold(): void;
    turn(): void;
    drawn(): void;
  } | null>(null);
  // The part above the list got another height, or the page another width.
  useLayoutEffect(() => {
    const el = box.current;
    const scroller = page();
    if (!some || !el || !scroller) return;
    let width = el.offsetWidth;
    let holding = false;
    let frame = 0;
    /**
     * Where `stand` left the page. The place stays as it is until something else scrolls: a row
     * with one line on one side can have two on the other.
     */
    let left: number | null = null;
    /** Null when the page was scrolled. Until then `stand` follows the heights, not the library. */
    const leave = (at: number | null) => {
      left = at;
      now.current.list.shouldAdjustScrollPositionOnItemSizeChange =
        at === null ? undefined : () => false;
    };
    const topOf = () =>
      el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const note = () => {
      // The browser can move a page that is turned before its rows have their new heights.
      if (holding || el.offsetWidth !== width) return;
      const top = scroller.scrollTop;
      if (left !== null && Math.abs(top - left) < 1) return;
      leave(null);
      const { list, margin, keys } = now.current;
      const at = top > margin ? list.getVirtualItemForOffset(top) : undefined;
      place.current = at
        ? { key: keys[at.index]!, past: top - topOf() - at.start + list.options.scrollMargin }
        : null;
    };
    /** Puts the row of the place back at the top edge. False when it stood there. */
    const stand = (): boolean => {
      const { list, keys } = now.current;
      const at = place.current;
      const i = at ? keys.indexOf(at.key) : -1;
      // Brings the measurements up to date.
      list.getTotalSize();
      const item = list.measurementsCache[i];
      if (!at || !item) return false;
      const past = at.past < item.size ? at.past : Math.max(0, item.size - LEAST_SEEN);
      const was = scroller.scrollTop;
      const to = item.start - list.options.scrollMargin + topOf() + past;
      if (Math.abs(to - was) >= 0.5) scroller.scrollTop = to;
      const stood = scroller.scrollTop;
      leave(stood);
      return Math.abs(stood - was) >= 0.5;
    };
    // The rows get their real heights once they are drawn, and the page can take its new shape in
    // more than one step.
    const hold = () => {
      holding = true;
      cancelAnimationFrame(frame);
      let still = 0;
      let frames = 0;
      const next = () => {
        still = stand() ? 0 : still + 1;
        if (still < STILL_FRAMES && ++frames < MOST_FRAMES) frame = requestAnimationFrame(next);
        else holding = false;
      };
      next();
    };
    const letGo = () => {
      cancelAnimationFrame(frame);
      // Under a finger the page is not brought to its place any more.
      if (holding) leave(null);
      holding = false;
    };
    // A height can change without a scroll event, and the place is another one then.
    const drawn = () => {
      if (holding || el.offsetWidth !== width) return;
      if (left !== null && Math.abs(scroller.scrollTop - left) < 1) stand();
      else note();
    };
    // Every height is another one.
    const turn = () => {
      const { list } = now.current;
      // The rows are drawn between the measurements, and those are not the place.
      holding = true;
      list.measure();
      // A drawn row that has its new height already does not report it again.
      for (const row of el.querySelectorAll<HTMLElement>("[data-index]"))
        list.resizeItem(Number(row.dataset["index"]), row.getBoundingClientRect().height);
      hold();
    };
    moves.current = { note, stand, hold, turn, drawn };
    const look = () => {
      const { margin } = now.current;
      const top = Math.round(topOf());
      const inList = scroller.scrollTop > margin;
      if (el.offsetWidth !== width) {
        width = el.offsetWidth;
        setMargin(top);
        turn();
      } else if (top !== margin) {
        setMargin(top);
        if (!inList || holding) return;
        if (left !== null && Math.abs(scroller.scrollTop - left) < 1) stand();
        else scroller.scrollTop += top - margin;
      }
    };
    look();
    const sizes = new ResizeObserver(look);
    // What stands above the list is in the page beside it or beside its parents.
    for (let at: Element | null = el; at && at !== scroller; at = at.parentElement)
      sizes.observe(at);
    // Back on the page: to the row that stood at the top edge.
    if (place.current) hold();
    else note();
    scroller.addEventListener("scroll", note, { passive: true });
    const hands = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const h of hands) scroller.addEventListener(h, letGo, { passive: true });
    return () => {
      moves.current = null;
      leave(null);
      scroller.removeEventListener("scroll", note);
      for (const h of hands) scroller.removeEventListener(h, letGo);
      cancelAnimationFrame(frame);
      sizes.disconnect();
    };
  }, [box, some]);

  // A row of a phone has other heights than one of a computer.
  const was = useRef(shape);
  useLayoutEffect(() => {
    if (was.current !== shape) moves.current?.turn();
    was.current = shape;
  }, [shape]);

  // Words came or went above the row at the top edge: it stays, or the next one that is left does.
  const before = useRef({ keys, asked });
  useLayoutEffect(() => {
    const old = before.current;
    before.current = { keys, asked };
    const at = place.current;
    if (!at || old.keys === keys) return;
    if (old.asked !== asked) return moves.current?.note();
    const here = new Set(keys);
    const key = old.keys.slice(old.keys.indexOf(at.key)).find((k) => here.has(k));
    if (key === undefined) return;
    place.current = { ...at, key };
    moves.current?.stand();
  }, [keys, asked]);

  // After every drawing, for the heights that came with it.
  const stood = useRef("");
  useLayoutEffect(() => {
    const row = place.current && list.measurementsCache[keys.indexOf(place.current.key)];
    const at = row ? `${row.start} ${row.size} ${margin}` : "";
    if (at && at !== stood.current) moves.current?.drawn();
    stood.current = at;
  });

  useEffect(
    () => () => {
      const { list, visit } = now.current;
      places.delete(visit);
      if (!place.current) return;
      places.set(visit, {
        ...place.current,
        width: page()?.clientWidth ?? 0,
        sizes: list.takeSnapshot(),
      });
      for (const old of places.keys()) if (places.size > MOST_PLACES) places.delete(old);
    },
    [],
  );
  return { list, margin };
}
