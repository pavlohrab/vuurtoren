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
  // The scroll width is never less than the width inside, so a word that fits would seem as wide as
  // the room with the padding at the right. A border in its place keeps that out of both.
  const { paddingRight: ownPadding, borderRight: ownBorder } = el.style;
  el.style.paddingRight = "0";
  el.style.borderRight = `${paddingRight || "0px"} solid transparent`;
  const word = el.scrollWidth - left;
  el.style.paddingRight = ownPadding;
  el.style.borderRight = ownBorder;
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
