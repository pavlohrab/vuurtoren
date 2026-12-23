/**
 * The part of the list that is drawn: what is in sight and ten rows beyond, against the page's own
 * scroll. The rows have different heights, so the page is kept in place here whenever a height or
 * the part above the list changes.
 */
import { useLocation } from "@tanstack/react-router";
import { type Range, defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

const page = () => document.getElementById("content");

/** Where a visit to the page ended: the row at the top edge and how far it was past it. */
interface Place {
  key: string;
  past: number;
  sizes: ReturnType<ReturnType<typeof useVirtualizer>["takeSnapshot"]>;
}
/** By the entry of the history, so that only Back leads to the old place. */
const places = new Map<string, Place>();
const MOST_PLACES = 20;

export function useWordWindow({
  box,
  keys,
  estimate,
  shape,
  kept,
}: {
  box: RefObject<HTMLElement | null>;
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
    ...(back ? { initialMeasurementsCache: back.sizes as never } : {}),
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

  const turned = useRef<(() => void) | null>(null);
  /** Until there are rows there is no list to measure. */
  const some = keys.length > 0;
  // The part above the list got another height, or the page another width.
  useLayoutEffect(() => {
    const el = box.current;
    const scroller = page();
    if (!el || !scroller) return;
    let width = el.offsetWidth;
    let place: { key: string; past: number } | null = null;
    let turning = false;
    let frame = 0;
    const note = () => {
      const { list, margin, keys } = now.current;
      if (turning) return;
      const top = scroller.scrollTop;
      const at = top > margin ? list.getVirtualItemForOffset(top) : undefined;
      place = at ? { key: keys[at.index]!, past: top - at.start } : null;
    };
    const stand = () => {
      const { list, keys } = now.current;
      const start = place && list.getOffsetForIndex(keys.indexOf(place.key), "start")?.[0];
      if (place && start != null) scroller.scrollTop = start + place.past;
      turning = false;
    };
    // Every height is another one. The row at the top edge stays there, also when the page takes
    // its new shape in more than one step.
    const turn = () => {
      turning = true;
      now.current.list.measure();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(stand)));
    };
    turned.current = turn;
    const look = () => {
      const { margin } = now.current;
      const top = Math.round(
        el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop,
      );
      const inList = scroller.scrollTop > margin;
      if (el.offsetWidth !== width) {
        width = el.offsetWidth;
        setMargin(top);
        turn();
      } else if (top !== margin) {
        setMargin(top);
        if (inList && !turning) scroller.scrollTop += top - margin;
      }
    };
    look();
    const sizes = new ResizeObserver(look);
    // What stands above the list is in the page beside it or beside its parents.
    for (let at: Element | null = el; at && at !== scroller; at = at.parentElement)
      sizes.observe(at);
    note();
    scroller.addEventListener("scroll", note, { passive: true });
    return () => {
      turned.current = null;
      scroller.removeEventListener("scroll", note);
      cancelAnimationFrame(frame);
      sizes.disconnect();
    };
  }, [box, some]);

  // A row of a phone has other heights than one of a computer.
  const was = useRef(shape);
  useLayoutEffect(() => {
    if (was.current !== shape) turned.current?.();
    was.current = shape;
  }, [shape]);

  // Back on the page: to the row that stood at the top edge.
  const returned = useRef(false);
  useLayoutEffect(() => {
    const scroller = page();
    const el = box.current;
    if (!back || returned.current || !some || !scroller || !el) return;
    returned.current = true;
    const i = now.current.keys.indexOf(back.key);
    const item = i < 0 ? undefined : now.current.list.measurementsCache[i];
    if (!item) return;
    const top =
      el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = item.start - now.current.list.options.scrollMargin + top + back.past;
  }, [back, box, some]);
  useEffect(
    () => () => {
      const { list, margin, visit, keys } = now.current;
      const top = list.scrollOffset ?? 0;
      const at = top > margin ? list.getVirtualItemForOffset(top) : undefined;
      places.delete(visit);
      if (!at) return;
      places.set(visit, { key: keys[at.index]!, past: top - at.start, sizes: list.takeSnapshot() });
      for (const old of places.keys()) if (places.size > MOST_PLACES) places.delete(old);
    },
    [],
  );
  return { list, margin };
}
