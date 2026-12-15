import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FADE_PX, ScrollFlow } from "./ScrollFlow.js";

const VIEW = 200;
const WORDS = 40;
let lineH = 20;
/** The height of what sits above the first word (a note), in px. */
let above = 0;
/** A word broken over two lines by a hyphen: it starts on the line of the word before it. */
let split: number | null = null;
let observers: (() => void)[] = [];

const charOf = (i: number) => i * 10;
// Ten words a page: page 0 is chars 0 to 100, and so on.
const plans = Array.from({ length: 4 }, (_, k) => ({
  segment: { charStart: k * 100, charEnd: (k + 1) * 100 },
}));

function words() {
  return Array.from({ length: WORDS }, (_, i) => (
    <span key={i} className="k-tok" data-i={i}>
      w{i}
    </span>
  ));
}

function setup(props: Partial<React.ComponentProps<typeof ScrollFlow>> = {}) {
  const onAnchor = vi.fn();
  const onPass = vi.fn();
  const flow = (more: typeof props) => (
    <ScrollFlow
      plans={plans}
      charOf={charOf}
      onAnchor={onAnchor}
      onPass={onPass}
      volumeKeys={false}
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
  return { onAnchor, onPass, scroller, change, ...view };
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
  observers = [];
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: { _st?: number }) {
      return this._st ?? 0;
    },
    set(this: { _st?: number }, v: number) {
      this._st = v;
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
    const top = FADE_PX + above + (i === split ? i - 1 : i) * lineH - st;
    const height = i === split ? 2 * lineH : lineH;
    return { top, bottom: top + height, left: 0, right: 10, width: 10, height } as DOMRect;
  };
  Element.prototype.getClientRects = function (this: HTMLElement) {
    const box = this.getBoundingClientRect();
    if (Number(this.dataset["i"]) !== split) return [box] as unknown as DOMRectList;
    const line = (top: number) => ({ ...box, top, bottom: top + lineH, height: lineH });
    return [line(box.top), line(box.top + lineH)] as unknown as DOMRectList;
  };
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
  delete (window as { VuurtorenKeys?: unknown }).VuurtorenKeys;
  delete (window as { __vuurtorenVolumeKey?: unknown }).__vuurtorenVolumeKey;
});

describe("ScrollFlow", () => {
  it("mounts scrolled to the word at start.char", () => {
    const { scroller } = setup({ start: { segment: 1, char: 100 } });
    // Word 10 sits at 10 * 20.
    expect(scroller.scrollTop).toBe(200);
  });

  it("reports the anchor once per settle, not per frame", () => {
    const { onAnchor, scroller } = setup({ start: { segment: 0, char: 0 } });
    onAnchor.mockClear();
    scrollTo(scroller, 400);
    expect(onAnchor).toHaveBeenCalledTimes(1);
    expect(onAnchor).toHaveBeenCalledWith({ i: 20, char: 200, share: 20 / WORDS });
  });

  it("reports each page passed once, also across a jump of three pages", () => {
    const { onPass, scroller } = setup({ start: { segment: 0, char: 0 } });
    scrollTo(scroller, 600); // word 30, page 3
    expect(onPass.mock.calls.map((c) => c[0])).toEqual([0, 1, 2]);
    scrollTo(scroller, 620);
    expect(onPass).toHaveBeenCalledTimes(3);
  });

  it("going back reports no pass", () => {
    const { onPass, scroller } = setup({ start: { segment: 2, char: 200 } });
    scrollTo(scroller, 20);
    expect(onPass).not.toHaveBeenCalled();
  });

  it("keeps the first word at the top when the text reflows", () => {
    const { scroller } = setup({ start: { segment: 0, char: 0 } });
    scrollTo(scroller, 400); // word 20 at the top
    lineH = 40; // bigger text
    act(() => observers.forEach((cb) => cb()));
    expect(scroller.scrollTop).toBe(800);
  });

  it("opens on the saved word when the lines move twice while opening", () => {
    const { onAnchor, scroller } = setup({ start: { segment: 2, char: 200 } });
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
    const { onAnchor, scroller } = setup({ start: { segment: 0, char: 0 } });
    scrollTo(scroller, 415); // word 20 at the top, partly above the edge
    expect(onAnchor).toHaveBeenLastCalledWith({ i: 20, char: 200, share: 20 / WORDS });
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

  for (const more of [{ justify: true }, { margins: "wide" as const }]) {
    it(`keeps the first word at the top when ${Object.keys(more)[0]} changes`, () => {
      const { onAnchor, scroller, change } = setup({ start: { segment: 2, char: 200 } });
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
    const { scroller, change } = setup({ start: { segment: 2, char: 200 }, justify: true });
    // Opening shows the word's first half, on the line above its second.
    expect(scroller.scrollTop).toBe(380);
    // Without hyphens the word moves whole to the line of its second half.
    split = null;
    change({ justify: false });
    expect(scroller.scrollTop).toBe(380);
  });

  it("keeps the line of a word that Justify breaks with a hyphen", () => {
    const { onAnchor, scroller, change } = setup({ start: { segment: 2, char: 200 } });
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
    const { scroller } = setup({ start: { segment: 0, char: 0 } });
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

  describe("volume keys", () => {
    const bridge = () => {
      (window as { VuurtorenKeys?: unknown }).VuurtorenKeys = { setVolumeKeys: vi.fn() };
    };

    it("scroll by the clear height minus one line of the text", () => {
      bridge();
      const { scroller } = setup({ volumeKeys: true, start: { segment: 0, char: 0 } });
      act(() => window.__vuurtorenVolumeKey?.(1));
      expect(scroller.scrollTop).toBe(VIEW - FADE_PX - 20);
      act(() => window.__vuurtorenVolumeKey?.(-1));
      expect(scroller.scrollTop).toBe(0);
    });

    it("a second press goes on from where the first one ends, up to the end of the text", () => {
      bridge();
      const { scroller } = setup({ volumeKeys: true, start: { segment: 0, char: 0 } });
      // A smooth scroll that has not moved yet.
      const to = vi.fn();
      scroller.scrollTo = to as never;
      for (let k = 0; k < 5; k++) act(() => window.__vuurtorenVolumeKey?.(1));
      const end = FADE_PX + WORDS * 20 - VIEW;
      expect(to.mock.calls.map((c) => c[0].top)).toEqual([168, 336, 504, end, end]);
      expect(to.mock.calls[0]![0].behavior).toBe("smooth");
      // A finger on the text takes over: the next step starts where the text is.
      scroller.dispatchEvent(new Event("touchstart"));
      act(() => window.__vuurtorenVolumeKey?.(1));
      expect(to.mock.lastCall![0].top).toBe(168);
    });

    it("jump without a movement under reduced motion", () => {
      bridge();
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion") }));
      const { scroller } = setup({ volumeKeys: true, start: { segment: 0, char: 0 } });
      const to = vi.fn();
      scroller.scrollTo = to as never;
      act(() => window.__vuurtorenVolumeKey?.(1));
      expect(to).toHaveBeenCalledWith({ top: 168, behavior: "auto" });
    });

    it("are left alone when the setting is off", () => {
      bridge();
      setup({ volumeKeys: false });
      expect(window.__vuurtorenVolumeKey).toBeUndefined();
    });
  });
});
