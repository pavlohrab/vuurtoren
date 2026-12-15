/**
 * Book mode's page turns, on a fake layout: jsdom has none, so here each word sits on screen
 * floor(i / PER) by its token index, and the stage is STAGE px wide.
 */
import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
  const raf = window.requestAnimationFrame;
  // jsdom's frame time runs behind performance.now(); a browser's does not.
  window.requestAnimationFrame = (cb) => window.setTimeout(() => cb(performance.now()), 16);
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
  restore = () => {
    Element.prototype.getBoundingClientRect = rect;
    if (cw) Object.defineProperty(Element.prototype, "clientWidth", cw);
    if (ch) Object.defineProperty(Element.prototype, "clientHeight", ch);
    (Element.prototype as { animate?: unknown }).animate = animate;
    window.requestAnimationFrame = raf;
  };
}

const frames = (ms = 60) => act(() => new Promise((r) => setTimeout(r, ms)));
async function finishAll() {
  await act(async () => {
    const list = playing;
    playing = [];
    for (const f of list) f();
    await Promise.resolve();
  });
  await frames();
}

function renderBook(turn: ReaderPrefs["turn"]) {
  const handle = createRef<BookHandle>();
  const seen: BookScreen[] = [];
  const book = (layoutKey: string) => (
    <BookPages
      pageKey="p"
      layoutKey={layoutKey}
      prefs={{ ...DEFAULT_PREFS, turn, justify: false }}
      lang="nl"
      start={null}
      charOf={(i) => i}
      canLeave={() => false}
      onLeave={() => {}}
      onScreen={(s) => seen.push(s)}
      onMiddle={() => {}}
      lift={0}
      handle={handle}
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
  playing = [];
  stageW = STAGE;
  fakeLayout();
});
afterEach(() => restore());

describe("a turn keeps its page", () => {
  // Paper turns with requestAnimationFrame, not a Web Animation; the drag tests cover it.
  it.each(["fade", "follow"] as const)(
    "%s: a node added mid-turn does not pull the book back",
    async (turn) => {
      const b = renderBook(turn);
      await frames();
      expect(b.last()).toMatchObject({ screen: 0, screens: 5, anchor: 0 });
      act(() => b.handle.current!.turn(1));
      expect(playing.length).toBeGreaterThan(0);
      await grow(b.flow);
      await frames();
      await finishAll();
      expect(b.last()).toMatchObject({ screen: 1, anchor: PER });
      expect(b.flow.style.transform).toBe(b.at(1));
      // The next turn starts from the new screen: the fade's leaf shows screen 1.
      act(() => b.handle.current!.turn(1));
      if (turn === "fade") {
        const leaf = document.querySelector<HTMLElement>(".book-leaves .book-flow");
        expect(leaf?.style.transform).toBe(b.at(1));
      }
      await finishAll();
      expect(b.last()).toMatchObject({ screen: 2, anchor: 2 * PER });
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
    expect(b.last()).toMatchObject({ screen: 1, anchor: PER });
  });

  it("a drag that goes back keeps the old page", async () => {
    const b = renderBook("paper");
    await frames();
    // 20 % of the way: the corner goes back.
    await drag(b, 300 - (0.2 * 400) / 1.4 / 2);
    expect(b.last()).toMatchObject({ screen: 0, anchor: 0 });
    expect(b.flow.style.transform).toBe(b.at(0));
    act(() => b.handle.current!.turn(1));
    await frames(700);
    expect(b.last()).toMatchObject({ screen: 1, anchor: PER });
  });

  it("a drag that turns lands on the new page, its first word reported", async () => {
    const b = renderBook("paper");
    await frames();
    await drag(b, 60);
    expect(b.last()).toMatchObject({ screen: 1, anchor: PER });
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
    expect(b.last()).toMatchObject({ screen: 1, anchor: PER });
    expect(b.seen.length - before).toBe(1);
    expect(b.flow.style.transform).toBe(b.at(1));
  });

  it("a turn at the last screen reports nothing", async () => {
    const b = renderBook("fade");
    await frames();
    act(() => b.handle.current!.go(4));
    await frames();
    const before = b.seen.length;
    expect(b.last()).toMatchObject({ screen: 4, anchor: 4 * PER });
    act(() => b.handle.current!.turn(1));
    await finishAll();
    expect(b.seen.length).toBe(before);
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
