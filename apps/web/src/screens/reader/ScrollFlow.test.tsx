import { act, fireEvent, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { itemAtChar } from "./bookMath.js";
import { MarginMarks } from "./annotations/MarginMarks.js";
import { FADE_PX, ScrollFlow, type ScrollHandle } from "./ScrollFlow.js";

const VIEW = 200;
const WORDS = 40;
let lineH = 20;
/** The height of what sits above the first word (a note), in px. */
let above = 0;
/** A word broken over two lines by a hyphen: it starts on the line of the word before it. */
let split: number | null = null;
/** The furthest the text can scroll, in px. */
let maxTop = Infinity;
let observers: (() => void)[] = [];

const charOf = (i: number) => i * 10;

function words() {
  return Array.from({ length: WORDS }, (_, i) => (
    <span key={i} className="k-tok" data-i={i}>
      w{i}
    </span>
  ));
}

function setup(props: Partial<React.ComponentProps<typeof ScrollFlow>> = {}) {
  const onAnchor = vi.fn();
  const onOpen = vi.fn();
  const onReflow = vi.fn();
  const onLift = vi.fn();
  const onMiddle = vi.fn();
  const handle = createRef<ScrollHandle>();
  const flow = (more: typeof props) => (
    <ScrollFlow
      start={null}
      charOf={charOf}
      onOpen={onOpen}
      onAnchor={onAnchor}
      onReflow={onReflow}
      onMiddle={onMiddle}
      lift={0}
      onLift={onLift}
      handle={handle}
      {...props}
      {...more}
    >
      <div className="k-reader" style={{ lineHeight: `${lineH}px` }}>
        {words()}
      </div>
    </ScrollFlow>
  );
  const view = render(flow({}));
  const scroller = view.container.querySelector<HTMLElement>(".scroll-flow")!;
  /** Render again with other props, as the reader page does when a setting changes. */
  const change = (more: typeof props) => view.rerender(flow(more));
  const step = (dir: 1 | -1) => act(() => handle.current!.step(dir));
  const goTo = (char: number, to?: { down?: number }) => {
    let moved = false;
    act(() => {
      moved = to ? handle.current!.goTo(char, to) : handle.current!.goTo(char);
    });
    return moved;
  };
  return { onAnchor, onOpen, onReflow, onLift, onMiddle, step, goTo, scroller, change, ...view };
}

/** Scroll like a finger: several events, then the quiet that settles. */
function scrollTo(scroller: HTMLElement, top: number) {
  for (const f of [0.3, 0.6, 1]) {
    scroller.scrollTop = top * f;
    scroller.dispatchEvent(new Event("scroll"));
    act(() => void vi.advanceTimersByTime(16));
  }
  act(() => void vi.advanceTimersByTime(500));
}

/** The lines move: the observers run, and a scroll they make fires its event, as in a browser. */
function reflow(scroller: HTMLElement) {
  const was = scroller.scrollTop;
  act(() => observers.forEach((cb) => cb()));
  if (scroller.scrollTop !== was) scroller.dispatchEvent(new Event("scroll"));
  act(() => void vi.advanceTimersByTime(16));
}

/** How far the text is lifted above the word sheet, as its own style says. */
const liftOf = (el: Element | null | undefined) =>
  parseFloat(
    el?.closest<HTMLElement>(".scroll-lift")?.style.getPropertyValue("--book-lift") ?? "",
  ) || 0;

const protos = {
  top: Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop"),
  rect: Element.prototype.getBoundingClientRect,
  rects: Element.prototype.getClientRects,
};

beforeEach(() => {
  vi.useFakeTimers();
  lineH = 20;
  above = 0;
  split = null;
  maxTop = Infinity;
  observers = [];
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: { _st?: number }) {
      return this._st ?? 0;
    },
    set(this: { _st?: number }, v: number) {
      this._st = Math.max(0, Math.min(maxTop, v));
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => VIEW,
  });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => FADE_PX + above + WORDS * lineH,
  });
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList.contains("scroll-flow"))
      return { top: 0, bottom: VIEW, left: 0, right: 300, width: 300, height: VIEW } as DOMRect;
    const scroller = this.closest<HTMLElement>(".scroll-flow");
    const st = scroller ? scroller.scrollTop : 0;
    const i = Number(this.dataset["i"] ?? 0);
    // The text starts FADE_PX down (the top padding); the first clear line is under the fade.
    const top = FADE_PX + above + (i === split ? i - 1 : i) * lineH - st - liftOf(this);
    const height = i === split ? 2 * lineH : lineH;
    return { top, bottom: top + height, left: 0, right: 10, width: 10, height } as DOMRect;
  };
  Element.prototype.getClientRects = function (this: HTMLElement) {
    const box = this.getBoundingClientRect();
    if (Number(this.dataset["i"]) !== split) return [box] as unknown as DOMRectList;
    const line = (top: number) => ({ ...box, top, bottom: top + lineH, height: lineH });
    return [line(box.top), line(box.top + lineH)] as unknown as DOMRectList;
  };
  // The stylesheet's transform, which jsdom does not have.
  const style = window.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (el: Element) =>
    el.classList.contains("scroll-lift") ? { transform: String(liftOf(el)) } : style(el),
  );
  vi.stubGlobal(
    "DOMMatrixReadOnly",
    class {
      m42: number;
      constructor(transform: string) {
        this.m42 = -Number(transform);
      }
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Element.prototype.getBoundingClientRect = protos.rect;
  Element.prototype.getClientRects = protos.rects;
  if (protos.top) Object.defineProperty(Element.prototype, "scrollTop", protos.top);
  delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
  delete (HTMLElement.prototype as { scrollHeight?: unknown }).scrollHeight;
});

describe("ScrollFlow", () => {
  it("mounts scrolled to the word at start.char", () => {
    const { scroller } = setup({ start: { char: 100 } });
    // Word 10 sits at 10 * 20.
    expect(scroller.scrollTop).toBe(200);
  });

  it("reports the anchor once per settle, not per frame", () => {
    const { onAnchor, scroller } = setup({ start: { char: 0 } });
    onAnchor.mockClear();
    scrollTo(scroller, 400);
    expect(onAnchor).toHaveBeenCalledTimes(1);
    expect(onAnchor).toHaveBeenCalledWith({ first: 20, i: 20, char: 200, last: 29 }, false);
  });

  it("opens on the same word as Book when the start is a quote before it", () => {
    // Word 9 is at 90 and word 10 at 100: the saved place is the quote at 95.
    const { scroller, onOpen, onAnchor } = setup({ start: { char: 95 } });
    const book = itemAtChar(
      Array.from({ length: WORDS }, (_, i) => charOf(i)),
      95,
    );
    expect(scroller.scrollTop).toBe(book * 20);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ first: book, i: book, char: charOf(book), last: 19 });
    // Opening is not a move of the reader's.
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("a tap away from a word is the middle tap; a word's is its own", () => {
    const { container, onMiddle } = setup();
    fireEvent.click(container.querySelector(".k-tok")!);
    expect(onMiddle).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector(".k-reader")!);
    expect(onMiddle).toHaveBeenCalledTimes(1);
  });

  it("keeps the first word at the top when the text reflows", () => {
    const { scroller } = setup({ start: { char: 0 } });
    scrollTo(scroller, 400); // word 20 at the top
    lineH = 40; // bigger text
    act(() => observers.forEach((cb) => cb()));
    expect(scroller.scrollTop).toBe(800);
  });

  it("opens on the saved word when the lines move twice while opening", () => {
    const { onAnchor, scroller } = setup({ start: { char: 200 } });
    expect(scroller.scrollTop).toBe(400);
    lineH = 24; // a late font
    reflow(scroller);
    lineH = 30; // and another change before the scroll settles
    reflow(scroller);
    expect(scroller.scrollTop).toBe(600);
    act(() => void vi.advanceTimersByTime(500));
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("a text size step and back puts the text where it was, and reads no new place", () => {
    const { onAnchor, scroller } = setup({ start: { char: 0 } });
    scrollTo(scroller, 415); // word 20 at the top, partly above the edge
    expect(onAnchor).toHaveBeenLastCalledWith({ first: 20, i: 20, char: 200, last: 30 }, false);
    onAnchor.mockClear();
    lineH = 10; // smaller text: word 20 goes above the edge
    reflow(scroller);
    act(() => void vi.advanceTimersByTime(500));
    lineH = 20;
    reflow(scroller);
    act(() => void vi.advanceTimersByTime(500));
    expect(scroller.scrollTop).toBe(415);
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("says what is on screen once the lines have moved, with no new place", () => {
    const { onAnchor, onReflow, scroller } = setup({ start: { char: 0 } });
    lineH = 40; // the English came in under every word
    reflow(scroller);
    reflow(scroller);
    expect(onReflow).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(500));
    expect(onReflow).toHaveBeenCalledTimes(1);
    expect(onReflow).toHaveBeenCalledWith({ first: 0, i: 0, char: 0, last: 4 });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  for (const more of [{ justify: true }, { margins: "wide" as const }]) {
    it(`keeps the first word at the top when ${Object.keys(more)[0]} changes`, () => {
      const { onAnchor, scroller, change } = setup({ start: { char: 200 } });
      expect(scroller.scrollTop).toBe(400);
      // The lines break in other places and the words move down, but no size changes.
      above = 20;
      change(more);
      expect(scroller.scrollTop).toBe(420);
      scroller.dispatchEvent(new Event("scroll"));
      act(() => void vi.advanceTimersByTime(500));
      expect(onAnchor).not.toHaveBeenCalled();
    });
  }

  it("keeps the line of a word broken by a hyphen when Justify is turned off", () => {
    split = 20;
    const { scroller, change } = setup({ start: { char: 200 }, justify: true });
    // Opening shows the word's first half, on the line above its second.
    expect(scroller.scrollTop).toBe(380);
    // Without hyphens the word moves whole to the line of its second half.
    split = null;
    change({ justify: false });
    expect(scroller.scrollTop).toBe(380);
  });

  it("keeps the line of a word that Justify breaks with a hyphen", () => {
    const { onAnchor, scroller, change } = setup({ start: { char: 200 } });
    expect(scroller.scrollTop).toBe(400);
    // With hyphens the word's first half goes up to the line before it.
    split = 20;
    change({ justify: true });
    expect(scroller.scrollTop).toBe(400);
    scroller.dispatchEvent(new Event("scroll"));
    act(() => void vi.advanceTimersByTime(500));
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("opening at the first word shows what sits above it, also after a resize", () => {
    above = 60;
    const { scroller } = setup({ start: { char: 0 } });
    expect(scroller.scrollTop).toBe(0);
    above = 90; // a narrower window: the note has a line more
    act(() => observers.forEach((cb) => cb()));
    expect(scroller.scrollTop).toBe(0);
  });

  it("takes the focus on opening, with a name, and leaves a control its own", () => {
    const first = setup({ label: "Een dag in Utrecht" });
    expect(first.scroller).toHaveFocus();
    expect(first.getByRole("region", { name: "Een dag in Utrecht" })).toBe(first.scroller);
    first.unmount();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    setup();
    expect(field).toHaveFocus();
    field.remove();
  });

  describe("a reflow while the reader scrolls", () => {
    it("keeps the word the reader scrolled to", () => {
      const { onAnchor, scroller } = setup({ start: { char: 0 } });
      scroller.scrollTop = 400; // word 20
      scroller.dispatchEvent(new Event("scroll"));
      lineH = 24; // an answer lands before the scroll has settled
      reflow(scroller);
      expect(scroller.scrollTop).toBe(480);
      act(() => void vi.advanceTimersByTime(500));
      expect(onAnchor).toHaveBeenCalledTimes(1);
      expect(onAnchor.mock.calls[0]![0]).toMatchObject({ i: 20, char: 200 });
    });

    it("also when the next scroll event comes before the size is seen", () => {
      const { onAnchor, scroller } = setup({ start: { char: 0 } });
      scroller.scrollTop = 400;
      scroller.dispatchEvent(new Event("scroll"));
      lineH = 24;
      scroller.scrollTop = 410; // the finger is still moving
      scroller.dispatchEvent(new Event("scroll"));
      expect(scroller.scrollTop).toBe(490);
      reflow(scroller);
      expect(scroller.scrollTop).toBe(490);
      act(() => void vi.advanceTimersByTime(500));
      expect(onAnchor.mock.calls[0]![0]).toMatchObject({ i: 20, char: 200 });
    });

    it("also when the size is seen before the scroll event", () => {
      const { scroller } = setup({ start: { char: 0 } });
      scroller.scrollTop = 400;
      scroller.dispatchEvent(new Event("scroll"));
      lineH = 24;
      scroller.scrollTop = 410;
      reflow(scroller);
      expect(scroller.scrollTop).toBe(490);
    });

    it("the words are read once, as a scroll, not first as moved lines", () => {
      const { onAnchor, onReflow, scroller } = setup({ start: { char: 200 } });
      lineH = 24; // a picture lands above while the reader scrolls back
      reflow(scroller);
      scrollTo(scroller, 120);
      expect(onAnchor).toHaveBeenCalledTimes(1);
      expect(onAnchor.mock.calls[0]![0]).toMatchObject({ i: 5 });
      expect(onReflow).not.toHaveBeenCalled();
    });

    it("at the end of the text, shorter lines and back put the text where it was", () => {
      maxTop = FADE_PX + WORDS * 20 - VIEW;
      const { scroller } = setup({ start: { char: 0 } });
      scrollTo(scroller, maxTop);
      const top = maxTop;
      // The browser holds the scroll to the shorter text.
      lineH = 15;
      maxTop = FADE_PX + WORDS * 15 - VIEW;
      scroller.scrollTop = maxTop;
      reflow(scroller);
      act(() => void vi.advanceTimersByTime(500));
      lineH = 20;
      maxTop = top;
      reflow(scroller);
      expect(scroller.scrollTop).toBe(top);
    });

    it("a step goes on to its end, and the next one starts there", () => {
      const { scroller, step } = setup({ start: { char: 0 } });
      const to = vi.fn();
      scroller.scrollTo = to as never;
      step(1);
      expect(to.mock.lastCall![0].top).toBe(168);
      scroller.scrollTop = 100; // part of the way, at word 5
      scroller.dispatchEvent(new Event("scroll"));
      lineH = 24;
      reflow(scroller);
      expect(scroller.scrollTop).toBe(120);
      expect(to.mock.lastCall![0]).toEqual({ top: 188, behavior: "smooth" });
      step(1);
      expect(to.mock.lastCall![0].top).toBe(188 + 168);
    });
  });

  describe("goTo, a jump from Contents", () => {
    it("puts the word at the clear top, as the flow opens on start, and reads it as the place", () => {
      const { scroller, onAnchor, goTo } = setup({ start: { char: 0 } });
      onAnchor.mockClear();
      expect(goTo(250)).toBe(true);
      // The first word at or after 250 is word 25, at 25 * 20.
      expect(scroller.scrollTop).toBe(500);
      act(() => void vi.advanceTimersByTime(500));
      // The jump moved the reader: the new place is read, once.
      expect(onAnchor).toHaveBeenCalledTimes(1);
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ first: 25, i: 25, char: 250 });
    });

    it("back to the first word goes to the very top", () => {
      const { scroller, goTo } = setup({ start: { char: 200 } });
      expect(scroller.scrollTop).toBe(400);
      goTo(0);
      expect(scroller.scrollTop).toBe(0);
    });

    it("down: puts the word that share of the clear area down, never above the top", () => {
      const { scroller, goTo } = setup({ start: { char: 0 } });
      // The clear area is the view under the fade.
      expect(goTo(250, { down: 0.3 })).toBe(true);
      expect(scroller.scrollTop).toBe(500 - Math.round(0.3 * (VIEW - FADE_PX)));
      // Again: the word is there already.
      expect(goTo(250, { down: 0.3 })).toBe(false);
      // Near the start there is no room above: the top.
      goTo(20, { down: 0.3 });
      expect(scroller.scrollTop).toBe(0);
    });

    it("says when the word is already at the top, so nothing moved", () => {
      const { goTo } = setup({ start: { char: 200 } });
      expect(goTo(200)).toBe(false);
      expect(goTo(999)).toBe(true);
    });
  });

  describe("the lift above the word sheet", () => {
    const wrapper = (scroller: HTMLElement) => scroller.querySelector<HTMLElement>(".scroll-lift")!;

    it("has one writer: the flow, also while the lift lands", () => {
      const { scroller, change, onLift } = setup({ start: { char: 0 } });
      scrollTo(scroller, 400);
      change({ lift: 60 });
      expect(liftOf(wrapper(scroller))).toBe(60);
      // At the end of the text only part of the lift has room to become scroll.
      maxTop = 430;
      scrollTo(scroller, 410);
      expect(scroller.scrollTop).toBe(430);
      expect(onLift).toHaveBeenLastCalledWith(40);
      expect(liftOf(wrapper(scroller))).toBe(40);
      // The page draws again before it has the new lift: the landed one stays.
      change({ lift: 60 });
      expect(liftOf(wrapper(scroller))).toBe(40);
      change({ lift: 40 });
      expect(liftOf(wrapper(scroller))).toBe(40);
      change({ lift: 0 });
      expect(liftOf(wrapper(scroller))).toBe(0);
    });

    it("a word tapped as the scroll stops is lifted, and closing its sheet gives the page back", () => {
      const { scroller, change, onAnchor, onLift } = setup({ start: { char: 0 } });
      // The finger stops the scroll and taps a word before the place is read.
      scroller.scrollTop = 400;
      scroller.dispatchEvent(new Event("scroll"));
      act(() => void vi.advanceTimersByTime(16));
      change({ lift: 60 });
      act(() => void vi.advanceTimersByTime(500));
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ i: 20 });
      expect(scroller.scrollTop).toBe(400);
      expect(liftOf(wrapper(scroller))).toBe(60);
      expect(onLift).not.toHaveBeenCalled();
      change({ lift: 0 });
      act(() => void vi.advanceTimersByTime(500));
      expect(scroller.scrollTop).toBe(400);
    });

    it("tells a place the lift moved from one the reader scrolled to", () => {
      const { scroller, change, onAnchor } = setup({ start: { char: 0 } });
      scrollTo(scroller, 400);
      change({ lift: 60 });
      scrollTo(scroller, 405); // within the line: only the lift, three lines, moves the word
      expect(scroller.scrollTop).toBe(465);
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ i: 23 });
      expect(onAnchor.mock.lastCall![1]).toBe(true);
      change({ lift: 0 });
      scrollTo(scroller, 500);
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ i: 25 });
      expect(onAnchor.mock.lastCall![1]).toBe(false);
      // Lifted again, and the reader scrolls to another word.
      change({ lift: 60 });
      scrollTo(scroller, 600);
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ i: 33 });
      expect(onAnchor.mock.lastCall![1]).toBe(false);
    });

    it("the text that comes down as the sheet closes is not a scroll of the reader's", () => {
      const { scroller, change, onAnchor } = setup({ start: { char: 0 } });
      maxTop = 420;
      scrollTo(scroller, 420);
      change({ lift: 60 });
      scrollTo(scroller, 400); // 20 of the lift lands, 40 stays
      change({ lift: 40 });
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ i: 23 });
      onAnchor.mockClear();
      change({ lift: 0 });
      act(() => void vi.advanceTimersByTime(500));
      expect(onAnchor).toHaveBeenCalledTimes(1);
      expect(onAnchor.mock.lastCall![0]).toMatchObject({ i: 21 });
      expect(onAnchor.mock.lastCall![1]).toBe(true);
    });
  });

  describe("a step", () => {
    it("scrolls by the clear height minus one line of the text", () => {
      const { scroller, step } = setup({ start: { char: 0 } });
      step(1);
      expect(scroller.scrollTop).toBe(VIEW - FADE_PX - 20);
      step(-1);
      expect(scroller.scrollTop).toBe(0);
    });

    it("goes on from where the one before ends, up to the end of the text", () => {
      const { scroller, step } = setup({ start: { char: 0 } });
      // A smooth scroll that has not moved yet.
      const to = vi.fn();
      scroller.scrollTo = to as never;
      for (let k = 0; k < 5; k++) step(1);
      const end = FADE_PX + WORDS * 20 - VIEW;
      expect(to.mock.calls.map((c) => c[0].top)).toEqual([168, 336, 504, end, end]);
      expect(to.mock.calls[0]![0].behavior).toBe("smooth");
      // A finger on the text takes over: the next step starts where the text is.
      scroller.dispatchEvent(new Event("touchstart"));
      step(1);
      expect(to.mock.lastCall![0].top).toBe(168);
    });

    it("jumps without a movement under reduced motion", () => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion") }));
      const { scroller, step } = setup({ start: { char: 0 } });
      const to = vi.fn();
      scroller.scrollTo = to as never;
      step(1);
      expect(to).toHaveBeenCalledWith({ top: 168, behavior: "auto" });
    });
  });

  describe("margin marks", () => {
    // Paragraphs start at words 0, 5 and 12 (chars 0, 50, 120); each is bookmarked.
    const marks = [
      { char: 0, annId: "a", quote: "Het begin van de reis" },
      { char: 50, annId: "b", quote: "Op het perron staan veel mensen te wachten" },
      { char: 120, annId: "c", quote: "Het station" },
    ];
    const margin = (topChar: number, removable: boolean, onRemove = vi.fn()) => (
      <MarginMarks
        marks={marks}
        topChar={topChar}
        removable={removable}
        onRemove={onRemove}
        charOf={charOf}
      />
    );
    const shown = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLElement>(".margin-mark")].map((m) => m.dataset["ann"]);

    it("a mark beside each bookmarked paragraph but the one at the top", () => {
      const { container, change } = setup({ start: { char: 0 }, margin: margin(0, true) });
      expect(shown(container)).toEqual(["b", "c"]);
      change({ margin: margin(50, true) });
      expect(shown(container)).toEqual(["a", "c"]);
    });

    it("level with the paragraph's first line, and they scroll with the text", () => {
      const { container } = setup({ start: { char: 0 }, margin: margin(0, true) });
      const b = container.querySelector<HTMLElement>('[data-ann="b"]')!;
      // Word 5 is 100 px below the first; the 32 px target is centered on its 20 px line.
      expect(b.style.top).toBe("94px");
      expect(b.closest(".scroll-lift")).not.toBeNull();
    });

    it("on a phone a mark takes no taps", () => {
      const { container } = setup({ start: { char: 0 }, margin: margin(0, false) });
      const b = container.querySelector<HTMLElement>('[data-ann="b"]')!;
      expect(b.tagName).toBe("SPAN");
      expect(b).toHaveClass("margin-mark--still");
      expect(container.querySelector(".margin-mark button, button.margin-mark")).toBeNull();
    });

    it("on a computer a click removes that bookmark and does not hide the bars", () => {
      const onRemove = vi.fn();
      const { container, onMiddle } = setup({
        start: { char: 0 },
        margin: margin(0, true, onRemove),
      });
      const b = container.querySelector<HTMLElement>('[data-ann="b"]')!;
      expect(b.tagName).toBe("BUTTON");
      expect(b).toHaveAttribute(
        "aria-label",
        "Remove the bookmark at Op het perron staan veel mensen",
      );
      expect(b).not.toHaveClass("margin-mark--still");
      fireEvent.click(b);
      expect(onRemove).toHaveBeenCalledWith("b");
      expect(onMiddle).not.toHaveBeenCalled();
    });
  });
});
