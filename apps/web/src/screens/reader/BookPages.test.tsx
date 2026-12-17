/**
 * Book mode's page turns, on a fake layout: jsdom has none, so here each word sits on screen
 * floor(i / PER) by its token index, and the stage is STAGE px wide.
 */
import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BookHandle, type BookScreen, BookPages } from "./BookPages.js";
import { DEFAULT_PREFS, type ReaderPrefs } from "./readerPrefs.js";

const STAGE = 400;
/** The stage's width now (a test can change the room mid-turn). */
let stageW = STAGE;
const PER = 10;
const WORDS = 50;

const box = (left: number) =>
  ({ left, right: left + 10, top: 0, bottom: 10, width: 10, height: 10, x: left, y: 0 }) as DOMRect;

/** The layout's step, from the column and gap the book set on the stage. */
const step = (el: Element) => {
  const stage = el.closest<HTMLElement>(".book");
  if (!stage) return STAGE;
  const px = (k: string) => parseFloat(stage.style.getPropertyValue(k)) || 0;
  return px("--book-col") + px("--book-gap");
};

let restore: () => void = () => {};
/** Animations that are playing; `finishAll` ends them. */
let playing: Array<() => void> = [];

function fakeLayout() {
  const rect = Element.prototype.getBoundingClientRect;
  const cw = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
  const ch = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
  const animate = (Element.prototype as { animate?: unknown }).animate;
  const getAnimations = (Element.prototype as { getAnimations?: unknown }).getAnimations;
  const raf = window.requestAnimationFrame;
  // jsdom's frame time runs behind performance.now(). A browser's can too, on a slow phone.
  window.requestAnimationFrame = (cb) => window.setTimeout(() => cb(performance.now()), 16);
  const caf = window.cancelAnimationFrame;
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList.contains("book-flow") || this.classList.contains("book")) return box(0);
    if (this.classList.contains("book-end")) return box(Math.floor((WORDS - 1) / PER) * step(this));
    const i = this.dataset["i"];
    if (i !== undefined && this.classList.contains("k-tok"))
      return box(Math.floor(Number(i) / PER) * step(this));
    return rect.call(this);
  };
  Object.defineProperty(Element.prototype, "clientWidth", {
    configurable: true,
    get(this: Element) {
      return this.classList.contains("book") ? stageW : 0;
    },
  });
  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get(this: Element) {
      return this.classList.contains("book") ? 800 : 0;
    },
  });
  // A Web Animation that runs until the test ends it.
  (Element.prototype as { animate?: unknown }).animate = function () {
    let done: () => void = () => {};
    const finished = new Promise<void>((r) => (done = r));
    playing.push(done);
    return { finished, finish: done, cancel: done };
  };
  // jsdom has none: a tap during a turn finds no Web Animation to finish (paper uses frames).
  (Element.prototype as { getAnimations?: unknown }).getAnimations = () => [];
  restore = () => {
    Element.prototype.getBoundingClientRect = rect;
    if (cw) Object.defineProperty(Element.prototype, "clientWidth", cw);
    if (ch) Object.defineProperty(Element.prototype, "clientHeight", ch);
    (Element.prototype as { animate?: unknown }).animate = animate;
    (Element.prototype as { getAnimations?: unknown }).getAnimations = getAnimations;
    window.requestAnimationFrame = raf;
    window.cancelAnimationFrame = caf;
  };
}

/**
 * Lets `ms` pass on the test's clock. Timers, frames and performance.now() all run on it, so a
 * busy machine cannot stretch a turn past a check made halfway through it.
 */
const frames = (ms = 60) => act(() => vi.advanceTimersByTimeAsync(ms).then(() => {}));
async function finishAll() {
  await act(async () => {
    const list = playing;
    playing = [];
    for (const f of list) f();
    await Promise.resolve();
  });
  await frames();
}

/** Screen `n`, on its first word, as the book reports it. */
const first = (n: number) => ({
  first: n * PER,
  i: n * PER,
  char: n * PER * 10,
  last: n * PER + PER - 1,
});

function renderBook(
  turn: ReaderPrefs["turn"],
  more: Partial<React.ComponentProps<typeof BookPages>> = {},
) {
  const handle = createRef<BookHandle>();
  const seen: BookScreen[] = [];
  const book = (layoutKey: string) => (
    <BookPages
      pageKey="p"
      layoutKey={layoutKey}
      prefs={{ ...DEFAULT_PREFS, turn, justify: false }}
      lang="nl"
      start={null}
      charOf={(i) => i * 10}
      onOpen={() => {}}
      canLeave={() => false}
      onLeave={() => {}}
      onScreen={(s) => seen.push(s)}
      onMiddle={() => {}}
      lift={0}
      handle={handle}
      {...more}
    >
      {Array.from({ length: WORDS }, (_, i) => (
        <span key={i} className="k-tok" data-i={i}>
          w{i}{" "}
        </span>
      ))}
    </BookPages>
  );
  const view = render(book("l"));
  const flow = document.querySelector<HTMLElement>(".book > .book-inner .book-flow")!;
  // As the browser writes it back.
  const at = (n: number) => {
    const el = document.createElement("div");
    el.style.transform = `translate3d(${-n * step(flow)}px,0,0)`;
    return el.style.transform;
  };
  /** The book laid out again, as after a text size change. */
  const relayout = (key: string) => act(() => view.rerender(book(key)));
  return { handle, seen, flow, at, relayout, last: () => seen[seen.length - 1] };
}

/** Something new in the flow, as a gloss answer is: the book measures again. */
const grow = (flow: HTMLElement) => act(() => void flow.appendChild(document.createTextNode("")));

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"],
  });
  playing = [];
  stageW = STAGE;
  fakeLayout();
});
afterEach(() => {
  restore();
  vi.useRealTimers();
});

describe("a turn keeps its page", () => {
  // Paper turns with requestAnimationFrame, not a Web Animation; the drag tests cover it.
  it.each(["fade", "follow"] as const)(
    "%s: a node added mid-turn does not pull the book back",
    async (turn) => {
      const b = renderBook(turn);
      await frames();
      expect(b.last()).toMatchObject({ screen: 0, screens: 5, anchor: first(0) });
      act(() => b.handle.current!.turn(1));
      expect(playing.length).toBeGreaterThan(0);
      await grow(b.flow);
      await frames();
      await finishAll();
      expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
      expect(b.flow.style.transform).toBe(b.at(1));
      // The next turn starts from the new screen: the fade's leaf shows screen 1.
      act(() => b.handle.current!.turn(1));
      if (turn === "fade") {
        const leaf = document.querySelector<HTMLElement>(".book-leaves .book-flow");
        expect(offsetOf(leaf?.style.transform ?? "")).toBe(offsetOf(b.at(1)));
      }
      await finishAll();
      expect(b.last()).toMatchObject({ screen: 2, anchor: first(2) });
    },
  );

  it("a node added after the turn does not move the flow", async () => {
    const b = renderBook("fade");
    await frames();
    act(() => b.handle.current!.turn(1));
    await grow(b.flow);
    await frames();
    await finishAll();
    await grow(b.flow);
    await frames();
    expect(b.flow.style.transform).toBe(b.at(1));
    expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
  });

  it("a drag that goes back keeps the old page", async () => {
    const b = renderBook("paper");
    await frames();
    // 20 % of the way: the corner goes back.
    await drag(b, 300 - (0.2 * 400) / 1.4 / 2);
    expect(b.last()).toMatchObject({ screen: 0, anchor: first(0) });
    expect(b.flow.style.transform).toBe(b.at(0));
    act(() => b.handle.current!.turn(1));
    await frames(700);
    expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
  });

  it("a drag that turns lands on the new page, its first word reported", async () => {
    const b = renderBook("paper");
    await frames();
    await drag(b, 60);
    expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
    expect(b.flow.style.transform).toBe(b.at(1));
    await grow(b.flow);
    await frames();
    expect(b.flow.style.transform).toBe(b.at(1));
  });

  it("a text size change mid-turn lands once on the new page", async () => {
    const b = renderBook("fade");
    await frames();
    const before = b.seen.length;
    act(() => b.handle.current!.turn(1));
    // The room changes while the page turns: the book is laid out again.
    stageW = 300;
    b.relayout("l2");
    await frames();
    await finishAll();
    expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
    expect(b.seen.length - before).toBe(1);
    expect(b.flow.style.transform).toBe(b.at(1));
  });

  it("a turn at the last screen reports nothing", async () => {
    const b = renderBook("fade");
    await frames();
    act(() => b.handle.current!.go(4));
    await frames();
    const before = b.seen.length;
    expect(b.last()).toMatchObject({ screen: 4, anchor: first(4) });
    act(() => b.handle.current!.turn(1));
    await finishAll();
    expect(b.seen.length).toBe(before);
    expect(b.flow.style.transform).toBe(b.at(4));
  });
});

/** A CSS polygon clip (nonzero or evenodd) as its points and fill rule. */
function polygonOf(clip: string) {
  const pts = [...clip.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map(
    (m) => [+m[1]!, +m[2]!] as const,
  );
  return { pts, evenodd: /polygon\(\s*evenodd/.test(clip) };
}
/** Whether a CSS polygon clip shows the point (x, y). */
function shows(clip: string, x: number, y: number): boolean {
  const { pts, evenodd } = polygonOf(clip);
  let crossings = 0;
  let winding = 0;
  for (let k = 0; k < pts.length; k++) {
    const [x1, y1] = pts[k]!;
    const [x2, y2] = pts[(k + 1) % pts.length]!;
    if (y1 <= y !== y2 <= y) {
      const xc = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1);
      if (xc > x) {
        crossings++;
        winding += y2 > y1 ? 1 : -1;
      }
    }
  }
  return evenodd ? crossings % 2 === 1 : winding !== 0;
}
/** The share of the stage (STAGE x 800) a clip shows, sampled on a grid. */
function shownShare(clip: string): number {
  let n = 0;
  let on = 0;
  for (let x = 2.5; x < STAGE; x += 5)
    for (let y = 2.5; y < 800; y += 5) {
      n++;
      if (shows(clip, x, y)) on++;
    }
  return on / n;
}
/** The offset in px of a transform that moves the text sideways (2D or 3D). */
function offsetOf(t: string): number {
  const m = /translate(?:3d|X)?\((-?[\d.]+)px/.exec(t);
  if (!m) throw new Error(`no sideways move in "${t}"`);
  return Number(m[1]);
}

describe("the paper turn of a tap or a key", () => {
  it("the old page only goes away, also when the first frame started before the tap's work ended", async () => {
    const b = renderBook("paper");
    await frames();
    // On a phone the turn's work (the copy) can run past the start of the next frame, so that
    // frame's time is before the turn's start.
    let late = 30;
    const kept: number[] = [];
    window.requestAnimationFrame = (cb) =>
      window.setTimeout(() => {
        cb(performance.now() - late);
        late = 0;
        // The copy of the new page lies over the old one where the fold has revealed it.
        const leaf = document.querySelector<HTMLElement>(".book-leaf");
        if (leaf?.style.clipPath) kept.push(1 - shownShare(leaf.style.clipPath));
      }, 16);
    act(() => b.handle.current!.turn(1));
    await frames(700);
    expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
    expect(kept.length).toBeGreaterThan(3);
    // The first frame shows the old page all but its lifted corner.
    expect(kept[0]).toBeGreaterThan(0.95);
    for (let k = 1; k < kept.length; k++)
      expect(kept[k], `frame ${k}: ${kept.join(", ")}`).toBeLessThanOrEqual(kept[k - 1]!);
  });

  it("the text stays on the old page while the fold reveals a copy of the new one", async () => {
    const b = renderBook("paper");
    await frames();
    act(() => b.handle.current!.turn(1));
    // The copy shows nothing before the fold's first frame.
    const leaf = document.querySelector<HTMLElement>(".book-leaves > .book-leaf")!;
    expect(b.flow.style.transform).toBe(b.at(0));
    expect(shownShare(leaf.style.clipPath)).toBe(0);
    await frames(200);
    // Halfway the flow still shows the old page, and the copy shows the new page beside the fold.
    expect(b.flow.style.transform).toBe(b.at(0));
    const copyFlow = leaf.querySelector<HTMLElement>(".book-flow")!;
    expect(offsetOf(copyFlow.style.transform)).toBe(offsetOf(b.at(1)));
    const share = shownShare(leaf.style.clipPath);
    expect(share).toBeGreaterThan(0.05);
    expect(share).toBeLessThan(1);
    // The page's right edge is revealed, its left edge is still the old page.
    expect(shows(leaf.style.clipPath, STAGE - 1, 790)).toBe(true);
    expect(shows(leaf.style.clipPath, 1, 10)).toBe(false);
    await frames(500);
    expect(b.flow.style.transform).toBe(b.at(1));
    expect(document.querySelector(".book-leaves")!.childElementCount).toBe(0);
    expect(b.last()).toMatchObject({ screen: 1, anchor: first(1) });
  });

  it("a drag on keeps the text on the old page until the turn lands", async () => {
    const b = renderBook("paper");
    await frames();
    const stage = document.querySelector<HTMLElement>(".book")!;
    act(() => void stage.dispatchEvent(pointer("pointerdown", 300)));
    act(() => void stage.dispatchEvent(pointer("pointermove", 285)));
    act(() => void stage.dispatchEvent(pointer("pointermove", 200)));
    const leaf = document.querySelector<HTMLElement>(".book-leaves > .book-leaf")!;
    expect(b.flow.style.transform).toBe(b.at(0));
    expect(offsetOf(leaf.querySelector<HTMLElement>(".book-flow")!.style.transform)).toBe(
      offsetOf(b.at(1)),
    );
    expect(shows(leaf.style.clipPath, STAGE - 1, 790)).toBe(true);
    expect(shows(leaf.style.clipPath, 1, 10)).toBe(false);
    act(() => void stage.dispatchEvent(pointer("pointerup", 60)));
    await frames(500);
    expect(b.flow.style.transform).toBe(b.at(1));
    expect(document.querySelector(".book-leaves")!.childElementCount).toBe(0);
  });

  it("on a spread the flap shows nothing of the new spread before the fold's first frame", async () => {
    stageW = 1600;
    const b = renderBook("paper");
    await frames();
    expect(document.querySelector(".book")!.hasAttribute("data-spread")).toBe(true);
    act(() => b.handle.current!.turn(1));
    const wrap = document.querySelector<HTMLElement>(".book-leaves > .book-flapwrap")!;
    expect(wrap).not.toBeNull();
    expect(wrap.style.clipPath).not.toBe("");
    expect(shownShare(wrap.style.clipPath)).toBe(0);
    await frames(1000);
  });

  it.each(["tap", "drag"] as const)(
    "%s: the copy stays up for the frames after the text moves to the new page",
    async (how) => {
      const b = renderBook("paper");
      await frames();
      const copies = () => document.querySelectorAll(".book-leaves > .book-leaf").length;
      // The copies on the stage when the text moves, and in each frame after it.
      const atMove: number[] = [];
      const after: number[] = [];
      new MutationObserver(() => {
        if (b.flow.style.transform !== b.at(1) || atMove.length) return;
        atMove.push(copies());
        for (let k = 1; k <= 3; k++) window.setTimeout(() => after.push(copies()), 16 * k - 8);
      }).observe(b.flow, { attributes: true, attributeFilter: ["style"] });
      if (how === "tap") act(() => b.handle.current!.turn(1));
      else {
        const stage = document.querySelector<HTMLElement>(".book")!;
        act(() => void stage.dispatchEvent(pointer("pointerdown", 300)));
        act(() => void stage.dispatchEvent(pointer("pointermove", 285)));
        act(() => void stage.dispatchEvent(pointer("pointermove", 200)));
        act(() => void stage.dispatchEvent(pointer("pointerup", 60)));
      }
      await frames(700);
      expect(atMove).toEqual([1]);
      // Kept for the next frame, gone after the second.
      expect(after[0]).toBe(1);
      expect(after[2]).toBe(0);
      expect(document.querySelector(".book-leaves")!.childElementCount).toBe(0);
    },
  );

  it("a tap that comes during a turn turns again with one copy, and none is left after", async () => {
    const b = renderBook("paper");
    await frames();
    act(() => b.handle.current!.turn(1));
    act(() => b.handle.current!.turn(1));
    await frames(200);
    // The second turn: its own copy only, of screen 2, the old one gone.
    const leaves = document.querySelectorAll<HTMLElement>(".book-leaves > .book-leaf");
    expect(leaves.length).toBe(1);
    expect(offsetOf(leaves[0]!.querySelector<HTMLElement>(".book-flow")!.style.transform)).toBe(
      offsetOf(b.at(2)),
    );
    expect(shownShare(leaves[0]!.style.clipPath)).toBeGreaterThan(0);
    expect(b.flow.style.transform).toBe(b.at(1));
    await frames(700);
    expect(b.flow.style.transform).toBe(b.at(2));
    expect(b.last()).toMatchObject({ screen: 2, anchor: first(2) });
    expect(document.querySelector(".book-leaves")!.childElementCount).toBe(0);
  });

  it("a drag that starts just after a turn lands keeps its copy, and the old one goes", async () => {
    const b = renderBook("paper");
    await frames();
    const stage = document.querySelector<HTMLElement>(".book")!;
    let started = false;
    new MutationObserver(() => {
      if (b.flow.style.transform !== b.at(1) || started) return;
      started = true;
      stage.dispatchEvent(pointer("pointerdown", 300));
      stage.dispatchEvent(pointer("pointermove", 285));
      stage.dispatchEvent(pointer("pointermove", 200));
    }).observe(b.flow, { attributes: true, attributeFilter: ["style"] });
    act(() => b.handle.current!.turn(1));
    await frames(700);
    expect(started).toBe(true);
    // The finger still holds the page: one copy, of screen 2, past the old copy's frames.
    const leaves = document.querySelectorAll<HTMLElement>(".book-leaves > .book-leaf");
    expect(leaves.length).toBe(1);
    expect(offsetOf(leaves[0]!.querySelector<HTMLElement>(".book-flow")!.style.transform)).toBe(
      offsetOf(b.at(2)),
    );
    expect(document.querySelectorAll(".book-leaves > svg").length).toBe(1);
    act(() => void stage.dispatchEvent(pointer("pointerup", 60)));
    await frames(500);
    expect(b.flow.style.transform).toBe(b.at(2));
    expect(document.querySelector(".book-leaves")!.childElementCount).toBe(0);
  });
});

describe("a turn's copy of a page is small", () => {
  it("has no layer of its own, and none of the text past the screen after its own", async () => {
    const b = renderBook("paper");
    await frames();
    act(() => b.handle.current!.turn(1));
    const copy = document.querySelector<HTMLElement>(".book-leaves > .book-leaf")!;
    const flow = copy.querySelector<HTMLElement>(".book-flow")!;
    // Its text moves with a 2D translate, so it paints with the leaf.
    expect(flow.style.transform).not.toContain("3d");
    const kept = [...copy.querySelectorAll<HTMLElement>(".k-tok")].map((t) =>
      Number(t.dataset["i"]),
    );
    // The copy keeps the text up to screen 1 and screen 2 after it, whose first line decides how
    // screen 1's last line is set.
    expect(kept).toEqual(Array.from({ length: 3 * PER }, (_, i) => i));
    await frames(700);
    // The book itself keeps all of its text.
    expect(b.flow.querySelectorAll(".k-tok").length).toBe(WORDS);
  });
});

describe("opening", () => {
  it("opens on the first word at or after the start, and says so before its report", async () => {
    const calls: unknown[] = [];
    // Word 19 is at 190 and word 20 at 200: the start is the quote before word 20.
    const b = renderBook("fade", {
      start: { char: 195 },
      onOpen: (a) => calls.push(a),
      onScreen: (s) => calls.push(s),
    });
    await frames();
    expect(b.flow.style.transform).toBe(b.at(2));
    expect(calls).toEqual([first(2), { screen: 2, screens: 5, anchor: first(2) }]);
  });

  it("opened on a word in the middle of a screen, it reports the screen's first word too", async () => {
    const b = renderBook("fade", { start: { char: 230 } });
    await frames();
    expect(b.last()).toMatchObject({
      screen: 2,
      anchor: { first: 20, i: 23, char: 230, last: 29 },
    });
  });
});

describe("the end of the text", () => {
  it("a book laid out again while the text finishes stays on its last screen", async () => {
    const onLeave = vi.fn();
    const b = renderBook("fade", { canLeave: (dir) => dir > 0, onLeave });
    await frames();
    act(() => b.handle.current!.go(4));
    act(() => b.handle.current!.turn(1));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".book-leaf")).not.toBeNull();
    stageW = 300;
    b.relayout("l2");
    await frames();
    expect(b.last()).toMatchObject({ screen: 4, anchor: first(4) });
    expect(b.flow.style.transform).toBe(b.at(4));
  });
});

/** A pointer event jsdom can dispatch (it has no PointerEvent). */
function pointer(type: string, x: number, y = 400) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: 1 });
  Object.defineProperty(e, "isPrimary", { value: true });
  Object.defineProperty(e, "pointerType", { value: "touch" });
  return e;
}

/** A paper drag from x 300 to `to`, the flow growing in the middle; it plays to its end. */
async function drag(b: ReturnType<typeof renderBook>, to: number) {
  const stage = document.querySelector<HTMLElement>(".book")!;
  act(() => void stage.dispatchEvent(pointer("pointerdown", 300)));
  act(() => void stage.dispatchEvent(pointer("pointermove", 285)));
  await grow(b.flow);
  await frames();
  act(() => void stage.dispatchEvent(pointer("pointermove", to)));
  act(() => void stage.dispatchEvent(pointer("pointerup", to)));
  // The corner moves to its place in requestAnimationFrame, for up to 340 ms.
  await frames(500);
}
