import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FADE_PX, ScrollFlow } from "./ScrollFlow.js";

const VIEW = 200;
const WORDS = 40;
let lineH = 20;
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
  const view = render(
    <ScrollFlow
      plans={plans}
      charOf={charOf}
      onAnchor={onAnchor}
      onPass={onPass}
      volumeKeys={false}
      {...props}
    >
      {words()}
    </ScrollFlow>,
  );
  const scroller = view.container.querySelector<HTMLElement>(".scroll-flow")!;
  return { onAnchor, onPass, scroller, ...view };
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

const protos = {
  top: Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop"),
  rect: Element.prototype.getBoundingClientRect,
};

beforeEach(() => {
  vi.useFakeTimers();
  lineH = 20;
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
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList.contains("scroll-flow"))
      return { top: 0, bottom: VIEW, left: 0, right: 300, width: 300, height: VIEW } as DOMRect;
    const scroller = this.closest<HTMLElement>(".scroll-flow");
    const st = scroller ? scroller.scrollTop : 0;
    const i = Number(this.dataset["i"] ?? 0);
    // The text starts FADE_PX down (the top padding); the first clear line is under the fade.
    const top = FADE_PX + i * lineH - st;
    return { top, bottom: top + lineH, left: 0, right: 10, width: 10, height: lineH } as DOMRect;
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
  if (protos.top) Object.defineProperty(Element.prototype, "scrollTop", protos.top);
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

  describe("volume keys", () => {
    const bridge = () => {
      (window as { VuurtorenKeys?: unknown }).VuurtorenKeys = { setVolumeKeys: vi.fn() };
    };

    it("scroll by the visible height minus one line", () => {
      bridge();
      const { scroller } = setup({ volumeKeys: true, start: { segment: 0, char: 0 } });
      scroller.style.lineHeight = "20px";
      act(() => window.__vuurtorenVolumeKey?.(1));
      expect(scroller.scrollTop).toBe(180);
      act(() => window.__vuurtorenVolumeKey?.(-1));
      expect(scroller.scrollTop).toBe(0);
    });

    it("are left alone when the setting is off", () => {
      bridge();
      setup({ volumeKeys: false });
      expect(window.__vuurtorenVolumeKey).toBeUndefined();
    });
  });
});
