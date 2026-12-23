/**
 * A phone that turns keeps its place on the page: the text gets other lines, so the same scroll
 * height is another place. What stood at the top edge stands there again.
 */
import { useEffect } from "react";

/** The innermost element at `top`, or the first one under it. */
export function placeAt(page: Element, top: number): Element {
  let at = page;
  for (;;) {
    const next = [...at.children].find((el) => {
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.bottom > top;
    });
    if (!next) return at;
    at = next;
    if (at.getBoundingClientRect().top >= top) return at;
  }
}

/** `on`: a phone, and not the reader, which keeps its own place. */
export function useKeepPlace(page: HTMLElement | null, on: boolean): void {
  useEffect(() => {
    if (!page || !on || typeof ResizeObserver === "undefined") return;
    let width = window.innerWidth;
    let place: { el: Element; from: number } | null = null;
    let timer = 0;
    const edge = () => page.getBoundingClientRect().top;
    const note = () => {
      timer = 0;
      const top = edge();
      // At its start a page stays at its start.
      const el = page.scrollTop > 0 ? placeAt(page, top) : null;
      place = el ? { el, from: el.getBoundingClientRect().top - top } : null;
    };
    const onScroll = () => {
      // The scroll that comes with turning is no new place.
      if (window.innerWidth !== width) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(note, 100);
    };
    const resized = new ResizeObserver(() => {
      // The page's content got another size under the same width: the place is noted anew.
      if (window.innerWidth === width) return onScroll();
      width = window.innerWidth;
      window.clearTimeout(timer);
      if (place?.el.isConnected)
        page.scrollTop += place.el.getBoundingClientRect().top - edge() - place.from;
    });
    note();
    page.addEventListener("scroll", onScroll, { passive: true });
    // The page and what it holds, which is another element after a change of page.
    const watch = () => {
      resized.observe(page);
      for (const child of page.children) resized.observe(child);
    };
    watch();
    const added = new MutationObserver(watch);
    added.observe(page, { childList: true });
    return () => {
      window.clearTimeout(timer);
      page.removeEventListener("scroll", onScroll);
      resized.disconnect();
      added.disconnect();
    };
  }, [page, on]);
}
