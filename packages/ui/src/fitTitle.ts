import { type RefObject, useEffect, useLayoutEffect } from "react";

/**
 * The title gets smaller until its longest word fits on a line, by `--title-fit`. A word that needs
 * less than `smallest` of the title's size is broken instead. While `data-measure` is on, the
 * title's CSS breaks no word.
 */
function fitTitle(el: HTMLElement, smallest: number) {
  el.style.removeProperty("--title-fit");
  el.dataset["measure"] = "";
  const { paddingLeft, paddingRight } = getComputedStyle(el);
  const left = parseFloat(paddingLeft) || 0;
  const room = el.clientWidth - left - (parseFloat(paddingRight) || 0);
  // What does not fit goes over the padding at the right, so the scroll width has only the left one.
  const word = el.scrollWidth - left;
  const part = Math.floor((room / word) * 100) / 100;
  delete el.dataset["measure"];
  if (part < 1 && part >= smallest) el.style.setProperty("--title-fit", String(part));
}

/** Keeps the title that `find` gives fitting, also when the room, the text size or the font changes. */
export function useFitTitle<T extends HTMLElement>(
  ref: RefObject<T | null>,
  find: (at: T) => HTMLElement | null,
  smallest: number,
  title: unknown,
) {
  const fit = () => {
    const el = ref.current && find(ref.current);
    if (el) fitTitle(el, smallest);
  };
  useLayoutEffect(fit, [title]);
  useEffect(() => {
    const el = ref.current && find(ref.current);
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, []);
}
