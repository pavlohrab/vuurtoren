/**
 * For tests only. jsdom has no layout: here each word of the Scroll flow sits LINE px below the
 * one before it (by token index), the first one FADE_PX down (the text's top padding), and the scroller shows VIEW px, so a scroll moves the place.
 */
import { fireEvent } from "@testing-library/react";
import { FADE_PX } from "./ScrollFlow.js";

export const LINE = 20;
export const VIEW = 200;

const box = (top: number, height: number) =>
  ({ top, bottom: top + height, left: 0, right: 300, width: 300, height, x: 0, y: top }) as DOMRect;

/** Put the fake layout in place; returns the function that takes it away. */
export function fakeFlowLayout(): () => void {
  const rect = Element.prototype.getBoundingClientRect;
  const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: { _st?: number }) {
      return this._st ?? 0;
    },
    set(this: { _st?: number }, v: number) {
      this._st = v;
    },
  });
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList.contains("scroll-flow")) return box(0, VIEW);
    const scroller = this.closest<HTMLElement>(".scroll-flow");
    if (!scroller || this.dataset["i"] === undefined) return rect.call(this);
    return box(FADE_PX + Number(this.dataset["i"]) * LINE - scroller.scrollTop, LINE);
  };
  return () => {
    Element.prototype.getBoundingClientRect = rect;
    if (scrollTop) Object.defineProperty(Element.prototype, "scrollTop", scrollTop);
  };
}

export const flowScroller = () => document.querySelector<HTMLElement>(".scroll-flow")!;

/** The flow's word with this text. */
export const flowWord = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")].find(
    (e) => e.textContent === text,
  )!;

/** Scroll so the word `text` is the first on screen; the place is read once it settles. */
export function scrollToWord(text: string): void {
  flowScroller().scrollTop = Number(flowWord(text).dataset["i"]) * LINE;
  fireEvent.scroll(flowScroller());
}
