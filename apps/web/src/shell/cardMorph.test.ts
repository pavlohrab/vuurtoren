/** The word card between its peek and its full layout: the parts move with the card. */
import { rubber } from "@app/ui";
import { describe, expect, it, vi } from "vitest";
import {
  loadingPeek,
  partStyle,
  planPart,
  prepareMorph,
  sheetYForDrag,
  startMorph,
} from "./cardMorph.js";

/** "Saeftinghe" on Pavlo's phone: each part's top (px from the sheet's top), peek -> full. */
const PHONE = {
  head: [37, 105],
  pos: [85, 175],
  senses: [119, 218],
  sentence: [249, 355],
  buttons: [446, 674],
} as const;
/** The peek sat 199 px below the full card. */
const TRAVEL = 199;

const offsetOf = (t: string) => Number(/translateY\((-?[\d.]+)px\)/.exec(t)?.[1] ?? 0);

describe("the card's parts as it is pulled up", () => {
  it("never move against the card: each part's place on the screen only rises", () => {
    for (const [name, [first, last]] of Object.entries(PHONE)) {
      const part = planPart({ top: first, height: 40 }, { top: last, height: 40 }, TRAVEL, 1)!;
      let prev = Infinity;
      for (let k = 0; k <= 20; k++) {
        const p = k / 20;
        const s = partStyle(part, p);
        // The card goes from 199 px down to 0; the part sits at its full place plus its offset.
        const y = TRAVEL * (1 - p) + last + offsetOf(s.transform);
        // A part that is out of sight for a moment (a hop) starts again where it shows.
        if (s.opacity === 0) prev = Infinity;
        else {
          expect(y, `${name} at ${p}`).toBeLessThanOrEqual(prev + 1e-6);
          prev = y;
        }
      }
    }
  });

  it("start where the peek showed them and end in the full layout", () => {
    const [first, last] = PHONE.head;
    const part = planPart({ top: first, height: 44 }, { top: last, height: 44 }, TRAVEL, 1)!;
    expect(last + offsetOf(partStyle(part, 0).transform)).toBe(first);
    expect(partStyle(part, 1)).toEqual({ transform: "none", opacity: 1 });
  });

  it("a part that moves further than the card fades out with the card and in at its new place", () => {
    // 228 px down inside the card while the card rises 199: gliding would take it down.
    const part = planPart({ top: 446, height: 48 }, { top: 674, height: 48 }, TRAVEL, 1)!;
    expect(part.kind).toBe("hop");
    expect(partStyle(part, 0)).toEqual({ transform: "translateY(-228px)", opacity: 1 });
    expect(partStyle(part, 0.25).opacity).toBeCloseTo(0.5);
    expect(partStyle(part, 1)).toEqual({ transform: "none", opacity: 1 });
  });

  it("parts only the full card has fade in, rising with it", () => {
    const tabs = planPart(null, { top: 37, height: 40 }, TRAVEL, 1)!;
    expect(tabs.kind).toBe("in");
    expect(partStyle(tabs, 0).opacity).toBe(0);
    expect(offsetOf(partStyle(tabs, 0).transform)).toBeGreaterThan(0);
    expect(partStyle(tabs, 1)).toEqual({ transform: "none", opacity: 1 });
    const details = planPart({ top: 366, height: 44 }, null, TRAVEL, 1)!;
    expect(details.kind).toBe("out");
    expect(partStyle(details, 1).opacity).toBe(0);
    expect(offsetOf(partStyle(details, 1).transform)).toBeLessThanOrEqual(0);
  });

  it("going down, the same parts move down with the card", () => {
    const [peek, full] = PHONE.senses;
    const part = planPart({ top: full, height: 121 }, { top: peek, height: 121 }, TRAVEL, -1)!;
    let prev = -Infinity;
    for (let k = 0; k <= 20; k++) {
      const p = k / 20;
      const y = TRAVEL * p + peek + offsetOf(partStyle(part, p).transform);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-6);
      prev = y;
    }
  });
});

describe("the card under the finger", () => {
  it("follows the finger all the way up, and only past the top gives way", () => {
    expect(sheetYForDrag(199, -50)).toBe(149);
    expect(sheetYForDrag(199, -150)).toBe(49);
    expect(sheetYForDrag(199, -199)).toBe(0);
    const past = sheetYForDrag(199, -299);
    expect(past).toBeLessThan(0);
    expect(past).toBeGreaterThan(-100);
    expect(sheetYForDrag(199, -999)).toBeGreaterThan(-60);
  });

  it("the rubber band starts at the finger's pace and then stiffens", () => {
    expect(rubber(0)).toBe(0);
    expect(rubber(4)).toBeGreaterThan(3);
    expect(rubber(400)).toBeLessThan(60);
  });

  it("the shared rubber band gives the card what its own gave: 48 px at most, by over / (over + 48)", () => {
    for (let over = -20; over <= 1000; over += 0.25)
      expect(rubber(over)).toBe(over <= 0 ? 0 : (48 * over) / (over + 48));
  });
});

describe("opening the card", () => {
  it("while the word loads, the card opens at the last word's peek", () => {
    expect(loadingPeek(93, 535, true, 250, 600)).toBe(535);
    // The last peek is a guess for this screen: never taller than the cap.
    expect(loadingPeek(93, 800, true, 250, 600)).toBe(600);
    // The first card of a visit waits out of sight while its word loads, so it rises once.
    expect(loadingPeek(93, null, true, 250, 600)).toBeNull();
    // Past the wait (an error, no word): the loading line, up to the usual share; not the last peek.
    expect(loadingPeek(93, 535, false, 250, 600)).toBe(93);
    expect(loadingPeek(400, null, false, 250, 600)).toBe(250);
  });
});

/** A sheet with a card of three parts, whose boxes depend on the layout (`data-sheet`). */
function fakeSheet() {
  const panel = document.createElement("aside");
  panel.className = "inspector-panel";
  panel.dataset["sheet"] = "peek";
  panel.style.setProperty("--sheet-peek", "535px");
  panel.innerHTML = `<div class="inspector-body"><div class="k-inspector">
    <div class="k-inspector-tabs"></div>
    <div class="k-inspector-peek"><div class="card-senses"></div>
      <button class="k-inspector-expand"><span id="expand-label"></span></button>
      <div class="k-inspector-quick"><button class="quick-btn"></button></div></div></div></div>`;
  document.body.append(panel);
  // peek: senses at 119, the expand button at 366, no tabs. full: tabs at 37, senses at 218.
  const boxes: Record<string, Record<string, number | null>> = {
    // The buttons' bar gets more padding at full: the bar moves 221 px, its buttons 228.
    peek: {
      "k-inspector-tabs": null,
      "card-senses": 119,
      "k-inspector-expand": 366,
      "k-inspector-quick": 442,
      "quick-btn": 446,
    },
    full: {
      "k-inspector-tabs": 37,
      "card-senses": 218,
      "k-inspector-expand": null,
      "k-inspector-quick": 663,
      "quick-btn": 674,
    },
  };
  const rect = (top: number, height: number) =>
    ({
      top,
      bottom: top + height,
      left: 0,
      right: 375,
      width: 375,
      height,
      x: 0,
      y: top,
    }) as DOMRect;
  const orig = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this === panel) return rect(0, 734);
    const layout = panel.dataset["sheet"] ?? "peek";
    for (const [cls, top] of Object.entries(boxes[layout]!))
      if (this.classList.contains(cls)) return top === null ? rect(0, 0) : rect(top, 40);
    return orig.call(this);
  };
  Object.defineProperty(panel, "offsetHeight", { configurable: true, get: () => 734 });
  Object.defineProperty(panel, "clientTop", { configurable: true, get: () => 1 });
  return {
    panel,
    part: (cls: string) => panel.querySelector<HTMLElement>(`.${cls}`)!,
    restore: () => {
      Element.prototype.getBoundingClientRect = orig;
      panel.remove();
    },
  };
}

describe("the morph on a card", () => {
  it("swaps the layout at once and holds each part where it was, then lets go", async () => {
    const s = fakeSheet();
    try {
      // The peek rests 199 px below the full card (734 - 535).
      const m = startMorph(s.panel, "full")!;
      expect(s.panel.dataset["sheet"]).toBe("full");
      m.set(199);
      expect(s.panel.style.transform).toBe("translateY(199px)");
      expect(s.part("card-senses").style.transform).toBe("translateY(-99px)");
      expect(s.part("k-inspector-tabs").style.opacity).toBe("0");
      // A part is held by what it shows: its buttons.
      expect(s.part("k-inspector-quick").style.transform).toBe("translateY(-228px)");
      // The peek's "Word details" button has no place in the full card: a copy fades out, where
      // it was (the copy sits in the panel's padding box, inside its 1 px top border).
      const ghost = s.panel.querySelector<HTMLElement>("[data-morph-ghost]");
      expect(ghost?.style.opacity).toBe("1");
      expect(ghost?.style.top).toBe("365px");
      expect(ghost?.querySelector("[id]")).toBeNull();
      m.set(0);
      expect(s.part("card-senses").style.transform).toBe("none");
      await m.finish(true);
      expect(s.panel.dataset["sheet"]).toBe("full");
      expect(s.panel.style.transform).toBe("");
      expect(s.part("card-senses").style.transform).toBe("");
      expect(s.panel.querySelector("[data-morph-ghost]")).toBeNull();
    } finally {
      s.restore();
    }
  });

  it("let go past the top, the parts settle in their places and do not swing past them", async () => {
    const s = fakeSheet();
    const raf = window.requestAnimationFrame;
    const seen: number[] = [];
    window.requestAnimationFrame = (cb) =>
      window.setTimeout(() => {
        cb(performance.now());
        seen.push(offsetOf(s.part("card-senses").style.transform));
      }, 16);
    try {
      const m = startMorph(s.panel, "full")!;
      // The finger took the card 29 px past its top: it gives way, then springs back.
      m.set(-29);
      await m.finish(true);
      // The senses move up inside the card (-99 px at the start): never down past their place.
      expect(seen.length).toBeGreaterThan(3);
      for (const v of seen) expect(v).toBeLessThanOrEqual(0);
    } finally {
      window.requestAnimationFrame = raf;
      s.restore();
    }
  });

  it("let go before the decision: back to the peek layout", async () => {
    const s = fakeSheet();
    try {
      const m = startMorph(s.panel, "full")!;
      m.set(170);
      await m.finish(false);
      expect(s.panel.dataset["sheet"]).toBe("peek");
      expect(s.part("card-senses").style.transform).toBe("");
      expect(s.part("k-inspector-tabs").style.opacity).toBe("");
    } finally {
      s.restore();
    }
  });
});

describe("a quick flick", () => {
  it("the card's parts get layers of their own at touch-down and lose them after", async () => {
    const s = fakeSheet();
    try {
      const undo = prepareMorph(s.panel);
      expect(s.panel.style.willChange).toBe("transform");
      expect(s.part("card-senses").style.willChange).toBe("transform, opacity");
      const m = startMorph(s.panel, "full")!;
      m.set(100);
      await m.finish(true, 0);
      undo();
      expect(s.panel.style.willChange).toBe("");
      expect(s.part("card-senses").style.willChange).toBe("");
    } finally {
      s.restore();
    }
  });

  it("let go, the card moves in the very next frame", async () => {
    const s = fakeSheet();
    const raf = window.requestAnimationFrame;
    const ys: number[] = [];
    window.requestAnimationFrame = (cb) =>
      window.setTimeout(() => {
        cb(performance.now());
        const t = s.panel.style.transform;
        if (t) ys.push(offsetOf(t));
      }, 16);
    try {
      const m = startMorph(s.panel, "full")!;
      m.set(120);
      await m.finish(true, 2);
      expect(ys[0]).toBeLessThan(120);
    } finally {
      window.requestAnimationFrame = raf;
      s.restore();
    }
  });

  it("a quick flick lands sooner than a let-go at rest", async () => {
    // 2 px/ms toward the full card, which is up (speed is down positive): 23 frames, against 25
    // at rest.
    expect(await framesToLand(-2)).toMatchObject({ frames: 23, y: 0 });
  });

  it("a flick faster than 5 px/ms leaves at 5 px/ms", async () => {
    // Events in one millisecond read as 40 px/ms: the card goes past its top by no more than it
    // gives way under the finger (48 px), and lands as at 5 px/ms.
    const wild = await framesToLand(-40);
    expect(wild.least).toBeGreaterThanOrEqual(-48);
    expect(wild).toEqual(await framesToLand(-5));
  });

  it.each([20, 5])(
    "let go %i px short at 5 px/ms, the card goes past its top by no more than 48 px",
    async (short) => {
      const { least, y } = await framesToLand(-5, short);
      expect(least).toBeGreaterThanOrEqual(-48);
      expect(least).toBeLessThan(0);
      expect(y).toBe(0);
    },
  );

  it("the first frame after a flick moves by about the finger's speed", async () => {
    // 2 px/ms is 2000 px/s: in 1/60 s about 33 px, the spring's own pull included.
    const { first } = await framesToLand(-2);
    const move = 300 - first;
    expect(move).toBeGreaterThan(0.9 * ((2 * 1000) / 60));
    expect(move).toBeLessThan(1.3 * ((2 * 1000) / 60));
  });
});

/**
 * Let the test card go `from` px below its full place at `speed` (px/ms, down positive) and
 * count the frames until its finish resolves, each frame exactly 1/60 s after the last. `least`
 * is the highest the card went (px below its full place, negative past its top), `first` where
 * the first frame put it.
 */
async function framesToLand(
  speed: number,
  from = 300,
): Promise<{ frames: number; y: number; least: number; first: number }> {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
    ],
  });
  const s = fakeSheet();
  const raf = window.requestAnimationFrame;
  let queue: FrameRequestCallback[] = [];
  window.requestAnimationFrame = (cb) => {
    queue.push(cb);
    return queue.length;
  };
  try {
    const m = startMorph(s.panel, "full")!;
    m.set(from);
    let done = false;
    const times = [performance.now()];
    void m.finish(true, speed).then(() => (done = true));
    let frames = 0;
    let least = m.y;
    let first = m.y;
    while (!done && frames < 120) {
      vi.advanceTimersByTime(1000 / 60);
      times.push(performance.now());
      const now = queue;
      queue = [];
      for (const cb of now) cb(performance.now());
      least = Math.min(least, m.y);
      if (frames === 0) first = m.y;
      frames++;
      await Promise.resolve();
    }
    // The clock the card reads moves 1/60 s a frame, not 16 ms.
    for (let k = 1; k < times.length; k++)
      expect(times[k]! - times[k - 1]!).toBeCloseTo(1000 / 60, 4);
    return { frames, y: m.y, least, first };
  } finally {
    window.requestAnimationFrame = raf;
    s.restore();
    vi.useRealTimers();
  }
}

describe("the card's spring", () => {
  it("the card's finish runs the sheet spring", async () => {
    // At 60 frames a second the stepped sheet spring settles before its 0.15% overshoot.
    expect(await framesToLand(0)).toMatchObject({ frames: 25, y: 0 });
  });
});

describe("a morph that is taken over", () => {
  it("stops where it is, and says so to the one waiting for it", async () => {
    const s = fakeSheet();
    try {
      const m = startMorph(s.panel, "full")!;
      m.set(150);
      const first = m.finish(true, 0);
      await new Promise((r) => setTimeout(r, 60));
      const y = m.stop();
      expect(y).toBeLessThan(150);
      expect(y).toBeGreaterThan(0);
      expect(await first).toBe(false);
      // Taken back down from there, it ends in the peek layout.
      expect(await m.finish(false, 0)).toBe(true);
      expect(s.panel.dataset["sheet"]).toBe("peek");
    } finally {
      s.restore();
    }
  });

  it("ends at once when it must (the card closes)", () => {
    const s = fakeSheet();
    try {
      const m = startMorph(s.panel, "full")!;
      m.set(100);
      m.end(false);
      expect(s.panel.dataset["sheet"]).toBe("peek");
      expect(s.panel.style.transform).toBe("");
      expect(s.part("card-senses").style.transform).toBe("");
      expect(s.panel.querySelector("[data-morph-ghost]")).toBeNull();
    } finally {
      s.restore();
    }
  });
});

/**
 * The sheet with what jsdom has no CSS for: `computed` overrides what getComputedStyle gives
 * (a transition's start value, a rule that hides a part at the peek, a transform mid-spring).
 */
function withComputed(computed: (el: Element, prop: string) => string | undefined): () => void {
  const orig = window.getComputedStyle;
  window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
    const cs = orig.call(window, el, pseudo);
    return new Proxy(cs, {
      get(t, k) {
        if (typeof k === "string") {
          const v = computed(el, k);
          if (v !== undefined) return v;
        }
        const v = Reflect.get(t, k, t) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
  }) as typeof window.getComputedStyle;
  return () => {
    window.getComputedStyle = orig;
  };
}

describe("the morph, against the card's own CSS", () => {
  it("a part whose opacity has a CSS transition is read at the end of its transition", () => {
    const s = fakeSheet();
    const more = document.createElement("div");
    more.className = "k-inspector-more";
    s.panel.querySelector(".k-inspector")!.append(more);
    // index.css fades .k-inspector-more in over 300 ms when the card goes full: unless its
    // transition is off, it reads 0 at the moment the layout changes.
    const undo = withComputed((el, prop) =>
      el === more && prop === "opacity"
        ? s.panel.dataset["sheet"] === "full" && more.style.transition !== "none"
          ? "0"
          : "1"
        : undefined,
    );
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this === more)
        return { top: 542, bottom: 700, left: 0, right: 375, width: 375, height: 158 } as DOMRect;
      return rect.call(this);
    };
    try {
      startMorph(s.panel, "full")!.set(150);
      // It fades in with the card's move.
      expect(more.style.opacity).not.toBe("");
    } finally {
      Element.prototype.getBoundingClientRect = rect;
      undo();
      s.restore();
    }
  });

  it("the copy of a part the peek hides stays shown while it fades", () => {
    const s = fakeSheet();
    s.panel.dataset["sheet"] = "full";
    const yours = document.createElement("div");
    yours.className = "k-card-yours";
    s.panel.querySelector(".k-inspector")!.append(yours);
    // index.css: at the peek .k-card-yours { display: none }.
    const undo = withComputed((el, prop) =>
      prop === "display" && el.classList.contains("k-card-yours")
        ? s.panel.dataset["sheet"] === "peek" && !(el as HTMLElement).style.display
          ? "none"
          : "block"
        : undefined,
    );
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this === yours)
        return s.panel.dataset["sheet"] === "full"
          ? ({ top: 500, bottom: 540, left: 0, right: 375, width: 375, height: 40 } as DOMRect)
          : ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect);
      return rect.call(this);
    };
    try {
      startMorph(s.panel, "peek");
      const ghost = s.panel.querySelector<HTMLElement>(".k-card-yours[data-morph-ghost]");
      expect(ghost?.style.display).toBe("block");
    } finally {
      Element.prototype.getBoundingClientRect = rect;
      undo();
      s.restore();
    }
  });

  it("going to the peek with the details scrolled, they are back at their top before measuring", () => {
    const s = fakeSheet();
    s.panel.dataset["sheet"] = "full";
    const body = s.panel.querySelector<HTMLElement>(".inspector-body")!;
    const scroll = document.createElement("div");
    scroll.className = "inspector-scroll";
    body.replaceWith(scroll);
    scroll.append(body);
    scroll.scrollTop = 80;
    try {
      startMorph(s.panel, "peek");
      expect(scroll.scrollTop).toBe(0);
    } finally {
      s.restore();
    }
  });

  it("a move that starts while the card is still springing starts where the card is", () => {
    const s = fakeSheet();
    const undo = withComputed((el, prop) =>
      el === s.panel && prop === "transform" ? "matrix(1, 0, 0, 1, 0, 150)" : undefined,
    );
    try {
      const m = startMorph(s.panel, "full")!;
      expect(m.y).toBe(150);
      expect(s.panel.style.transform).toBe("translateY(150px)");
    } finally {
      undo();
      s.restore();
    }
  });

  it("a part leaving from under the header leaves no copy over it, and one half under it is cut there", () => {
    const s = fakeSheet();
    s.panel.dataset["sheet"] = "full";
    const body = s.panel.querySelector<HTMLElement>(".inspector-body")!;
    const scroll = document.createElement("div");
    scroll.className = "inspector-scroll";
    body.replaceWith(scroll);
    scroll.append(body);
    const card = s.panel.querySelector(".k-inspector")!;
    const hidden = document.createElement("div");
    hidden.className = "k-gone-hidden";
    const half = document.createElement("div");
    half.className = "k-gone-half";
    card.append(hidden, half);
    // The details are scrolled: the visible part of them starts 60 px below the sheet's top.
    const rect = Element.prototype.getBoundingClientRect;
    const box = (top: number, height: number) =>
      ({ top, bottom: top + height, left: 0, right: 375, width: 375, height }) as DOMRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this === scroll) return box(60, 674);
      const full = s.panel.dataset["sheet"] === "full";
      if (this === hidden) return full ? box(10, 40) : box(0, 0);
      if (this === half) return full ? box(40, 60) : box(0, 0);
      return rect.call(this);
    };
    try {
      startMorph(s.panel, "peek");
      expect(s.panel.querySelector(".k-gone-hidden[data-morph-ghost]")).toBeNull();
      const ghost = s.panel.querySelector<HTMLElement>(".k-gone-half[data-morph-ghost]");
      expect(ghost?.style.clipPath).toBe("inset(20px 0px 0px)");
    } finally {
      Element.prototype.getBoundingClientRect = rect;
      s.restore();
    }
  });
});
