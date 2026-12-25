/**
 * Every page starts at its top when it opens, not where the page before was scrolled to: all pages
 * share one scroller. A step back or forward stands where the person was on that page. The reader
 * scrolls in its own box and keeps its own place.
 */
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { pageOf, READER } from "./pages.js";

interface At {
  pathname: string;
  search: unknown;
  state: { __TSR_key?: string };
}

/** Settings has its pages in `section`, and an exam runs under its part's address with `mode`. */
function nameOf({ pathname, search }: At): string {
  const { section, mode } = search as { section?: string; mode?: string };
  return [pageOf(pathname), section, mode].join(" ");
}

let placed = false;
/** For a page that opens at a place of its own, such as the word a lesson was made from. */
export function opensAtOwnPlace(): void {
  placed = true;
}

/** What a page loads can come late: until then it may be too short for the place. */
const SETTLES_MS = 1500;
const TOUCHED = ["pointerdown", "wheel", "keydown", "touchstart"] as const;

/** Scrolls to `top`, again while the page grows. Returns what stops it. */
function standAt(page: HTMLElement, top: number): () => void {
  const stand = () => void (page.scrollTop = top);
  stand();
  if (page.scrollTop >= top - 1) return () => {};
  const grows = new ResizeObserver(() => {
    stand();
    if (page.scrollTop >= top - 1) stop();
  });
  const watch = () => {
    for (const child of page.children) grows.observe(child);
  };
  const added = new MutationObserver(watch);
  const stop = () => {
    grows.disconnect();
    added.disconnect();
    clearTimeout(timer);
    for (const e of TOUCHED) window.removeEventListener(e, stop);
  };
  const timer = setTimeout(stop, SETTLES_MS);
  for (const e of TOUCHED) window.addEventListener(e, stop, { passive: true });
  added.observe(page, { childList: true });
  watch();
  return stop;
}

export function useOpenAtTop(page: HTMLElement | null): void {
  const router = useRouter();
  useEffect(() => {
    if (!page) return;
    /** Where each page of the history was left, by its entry. */
    const places = new Map<string, number>();
    let stop = () => {};
    const leaves = router.subscribe("onBeforeLoad", ({ fromLocation: from }) => {
      stop();
      placed = false;
      if (from?.state.__TSR_key) places.set(from.state.__TSR_key, page.scrollTop);
    });
    const shows = router.subscribe("onRendered", ({ fromLocation: from, toLocation: to }) => {
      if (!from || nameOf(from) === nameOf(to)) return;
      if (placed || pageOf(to.pathname) === READER) return;
      // A link makes a new entry, which has no place yet.
      stop = standAt(page, places.get(to.state.__TSR_key ?? "") ?? 0);
    });
    return () => {
      stop();
      leaves();
      shows();
    };
  }, [page, router]);
}
