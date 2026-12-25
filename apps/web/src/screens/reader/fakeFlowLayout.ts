/**
 * For tests only. jsdom has no layout: here each word of the Scroll flow sits LINE px below the
 * one before it (by token index), the first one FADE_PX down (the text's top padding), and the
 * scroller shows VIEW px, so a scroll moves the place.
 */
import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import { FADE_PX } from "./ScrollFlow.js";

export const LINE = 20;
const VIEW = 200;

const box = (top: number, height: number) =>
  ({ top, bottom: top + height, left: 0, right: 300, width: 300, height, x: 0, y: top }) as DOMRect;

/** How far the text around `el` is lifted above the word sheet, as its own style says. */
const liftOf = (el: Element) =>
  parseFloat(
    el.closest<HTMLElement>(".scroll-lift")?.style.getPropertyValue("--book-lift") ?? "",
  ) || 0;

/**
 * Put the fake layout in place; returns the function that takes it away. `maxTop` is the furthest
 * the text scrolls, in px; `line` is the height of a line (a larger text has taller lines).
 */
export function fakeFlowLayout(maxTop = Infinity, line = LINE): () => void {
  const rect = Element.prototype.getBoundingClientRect;
  const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: { _st?: number }) {
      return this._st ?? 0;
    },
    set(this: { _st?: number }, v: number) {
      this._st = Math.min(maxTop, v);
    },
  });
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList.contains("scroll-flow")) return box(0, VIEW);
    const scroller = this.closest<HTMLElement>(".scroll-flow");
    const index = this.dataset["i"] ?? this.dataset["blank"];
    if (!scroller || index === undefined) return rect.call(this);
    const top = FADE_PX + Number(index) * line - scroller.scrollTop - liftOf(this);
    return box(top, line);
  };
  return () => {
    Element.prototype.getBoundingClientRect = rect;
    if (scrollTop) Object.defineProperty(Element.prototype, "scrollTop", scrollTop);
  };
}

/**
 * A phone so low that the word card's peek leaves the top two lines, so a word below them is
 * lifted. The lift shows in the stylesheet's transform, which jsdom does not have.
 * `vi.unstubAllGlobals` takes it away.
 */
export function fakePhoneSheet(): void {
  vi.stubGlobal("innerHeight", 4 * LINE);
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const style = window.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (el: Element, pseudo?: string) => {
    if (!el.classList.contains("scroll-lift")) return style(el, pseudo);
    const own = style(el);
    return new Proxy(own, {
      get: (_s, name) =>
        name === "transform"
          ? String(liftOf(el))
          : (own as unknown as Record<PropertyKey, unknown>)[name],
    });
  });
  vi.stubGlobal(
    "DOMMatrixReadOnly",
    class {
      m42: number;
      constructor(transform: string) {
        this.m42 = -Number(transform) || 0;
      }
    },
  );
}

/** How far down a jump to a word (a highlight, a search result) puts it: 30% of the clear view. */
export const WORD_JUMP_DOWN = Math.round(0.3 * (VIEW - FADE_PX));

/** The first word whose line is at least partly in the clear view: the place Scroll reads. */
export const firstWordInView = () =>
  [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")].find(
    (e) => Number(e.dataset["i"]) * LINE + LINE > flowScroller().scrollTop,
  )!;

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

/** The book measures its words again, as after a change of its width. */
export const cutAgain = () => document.querySelector(".book-flow")!.append("");

/** Book's fake: the words on one screen. */
const BOOK_WORDS = 4;

/**
 * For tests only. Book on a phone 412 px wide, with BOOK_WORDS words (by token index) on each
 * screen, so a turn moves the first word on the screen. A screen starts at token `start`; `words`
 * is another number of words on a screen, as in a wider or a narrower page.
 */
export function fakeBookLayout(start = 0, words = BOOK_WORDS): () => void {
  const shift = (words - (start % words)) % words;
  const rect = Element.prototype.getBoundingClientRect;
  const width = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
  Object.defineProperty(Element.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("book") ? 412 : 0;
    },
  });
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const flow = this.closest<HTMLElement>(".book-flow");
    const stage = this.closest<HTMLElement>(".book");
    if (!flow || !stage || this === flow) return rect.call(this);
    // The book's own step, from the layout it measured.
    const css = (name: string) => parseFloat(stage.style.getPropertyValue(name)) || 0;
    const step = css("--book-vw") + css("--book-gap");
    const last = () =>
      Math.max(...[...flow.querySelectorAll<HTMLElement>("[data-i]")].map((e) => +e.dataset["i"]!));
    // A grammar mark is at its sentence's first word. Anything else without an index is the end.
    const all = () => [...flow.querySelectorAll<HTMLElement>("[data-i]")];
    const at = this.classList.contains("k-gmark")
      ? all().find((w) => this.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING)
      : this;
    // An open blank has its index in data-blank.
    const index = at?.dataset["i"] ?? at?.dataset["blank"];
    const i = index !== undefined ? Number(index) : last();
    const left = Math.floor((i + shift) / words) * step;
    return { ...box(0, LINE), left, right: left + 10, x: left, width: 10 } as DOMRect;
  };
  return () => {
    Element.prototype.getBoundingClientRect = rect;
    if (width) Object.defineProperty(Element.prototype, "clientWidth", width);
  };
}
