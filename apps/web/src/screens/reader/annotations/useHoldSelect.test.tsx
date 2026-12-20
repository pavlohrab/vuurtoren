/**
 * Press and hold selects a word, the handles extend the selection, and the selection bar opens on
 * it. In Book the hold sits on top of the page turn: after it the page never turns, and the click
 * after it neither turns the page nor opens the word card.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readingThemeStyle } from "@app/ui";
import { App } from "../../../App.js";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { fakeBookLayout, fakeFlowLayout, LINE } from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";
import type { Sel, SelBounds } from "./selection.js";
import { lineBoxes } from "./SelectionLayer.js";
import { swallowClickAfter, useHoldSelect } from "./useHoldSelect.js";

const SLOW = { timeout: 4000 };

type Kind = "touch" | "pen" | "mouse";

/** A pointer event jsdom can dispatch (it has no PointerEvent). */
function ptr(type: string, x: number, y: number, kind: Kind = "touch", id = 1) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: id });
  Object.defineProperty(e, "isPrimary", { value: true });
  Object.defineProperty(e, "pointerType", { value: kind });
  return e;
}
const fire = (el: EventTarget, e: Event) => act(() => void el.dispatchEvent(e));
const wait = (ms: number) => act(() => new Promise<void>((r) => window.setTimeout(r, ms)));
/** Down on `el` and held past the long press. */
async function hold(el: Element, x: number, y: number, kind: Kind = "touch") {
  fire(el, ptr("pointerdown", x, y, kind));
  await wait(LONG_PRESS_MS + 60);
}

/** The text's word with this text (the live text, never a turn's copy). */
const word = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
    (e) => e.textContent === text && !e.closest(".book-leaves"),
  )!;
const selected = () =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-sel]")].map(
    (e) => e.textContent,
  );
const bar = () => screen.queryByRole("dialog", { name: "Selection" });
const cardOpen = () => document.querySelector(".shell")?.getAttribute("data-inspector") === "open";
const pageLine = () => document.querySelector(".book-left")?.textContent ?? "";
const handle = (which: "start" | "end") =>
  document.querySelector<HTMLElement>(`[data-sel-handle="${which}"]`)!;

/** Services that count recordLookup calls. */
const counting = (calls: string[]) => (s: AppServices) => ({
  ...s,
  recordLookup: async (textId: string, key: string) => {
    calls.push(key);
    return s.recordLookup(textId, key);
  },
});

function open(id: string, wrap: (s: AppServices) => AppServices = (s) => s) {
  // The demo library has the texts with headings.
  const services = wrap(createMockServices({ latencyMs: 0, demoLibrary: true }));
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: [`/read/${id}`] })} />,
  );
  return services;
}

let restore = () => {};
beforeAll(() => import("../../ReaderPage.js"), 30_000);
beforeEach(() => localStorage.clear());
afterEach(() => {
  restore();
  restore = () => {};
});

/** Scroll: word i is a line of its own, LINE px high, FADE_PX down from the top. */
const scrollY = (el: HTMLElement) => FADE_PX + Number(el.dataset["i"]) * LINE + LINE / 2;

describe("Scroll: press and hold", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restore = fakeFlowLayout();
  });

  it("a touch hold selects the word and opens the bar, with no word card and no lookup", async () => {
    const lookups: string[] = [];
    open("t-utrecht", counting(lookups));
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    await hold(zus, 100, scrollY(zus));
    expect(selected()).toEqual(["zus"]);
    // The bar waits for the finger to lift.
    expect(bar()).toBeNull();
    fire(zus, ptr("pointerup", 100, scrollY(zus)));
    // The phone's mouse events for the hold: they move no focus (which would close the bar).
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    fire(zus, down);
    expect(down.defaultPrevented).toBe(true);
    fire(zus, new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(await screen.findByRole("dialog", { name: "Selection" })).toBeInTheDocument();
    for (const c of ["yellow", "green", "blue", "pink", "purple"])
      expect(screen.getByRole("button", { name: `Highlight in ${c}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Note" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Translate" })).toBeInTheDocument();
    await wait(50);
    expect(cardOpen()).toBe(false);
    expect(lookups).toEqual([]);
  });

  it("a short tap still opens the word card and records the lookup", async () => {
    const lookups: string[] = [];
    open("t-utrecht", counting(lookups));
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    fire(zus, ptr("pointerdown", 100, scrollY(zus)));
    await wait(100);
    fire(zus, ptr("pointerup", 100, scrollY(zus)));
    fire(zus, new MouseEvent("click", { bubbles: true, cancelable: true }));
    await waitFor(() => expect(cardOpen()).toBe(true));
    await waitFor(() => expect(lookups).toHaveLength(1));
    await wait(LONG_PRESS_MS);
    expect(selected()).toEqual([]);
    expect(bar()).toBeNull();
  });

  it("a finger that moves 10 px cancels the hold", async () => {
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    const y = scrollY(zus);
    fire(zus, ptr("pointerdown", 100, y));
    fire(zus, ptr("pointermove", 106, y + 8));
    await wait(LONG_PRESS_MS + 60);
    expect(selected()).toEqual([]);
    expect(zus).not.toHaveAttribute("data-pressing");
  });

  it("a finger that moves less than 10 px still holds", async () => {
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    const y = scrollY(zus);
    fire(zus, ptr("pointerdown", 100, y));
    fire(zus, ptr("pointermove", 105, y + 8));
    await wait(LONG_PRESS_MS + 60);
    expect(selected()).toEqual(["zus"]);
  });

  it("a mouse drag over three words selects them, and its click opens no card", async () => {
    const lookups: string[] = [];
    open("t-utrecht", counting(lookups));
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const bel = word("bel");
    const zus = word("zus");
    fire(bel, ptr("pointerdown", 100, scrollY(bel), "mouse"));
    fire(bel, ptr("pointermove", 100, scrollY(word("mijn")), "mouse"));
    fire(bel, ptr("pointermove", 100, scrollY(zus), "mouse"));
    expect(selected()).toEqual(["bel", "mijn", "zus"]);
    fire(zus, ptr("pointerup", 100, scrollY(zus), "mouse"));
    fire(zus, new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(await screen.findByRole("dialog", { name: "Selection" })).toBeInTheDocument();
    await wait(50);
    expect(cardOpen()).toBe(false);
    expect(lookups).toEqual([]);
  });

  it("the tint is one box per line: word i is a line of its own here", async () => {
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const bel = word("bel");
    const zus = word("zus");
    fire(bel, ptr("pointerdown", 100, scrollY(bel), "mouse"));
    fire(bel, ptr("pointermove", 100, scrollY(zus), "mouse"));
    fire(zus, ptr("pointerup", 100, scrollY(zus), "mouse"));
    await wait(50);
    const boxes = [...document.querySelectorAll<HTMLElement>(".sel-clip .sel-box")];
    // bel, mijn, zus: three lines in the fake layout, three boxes, one on each line.
    expect(boxes).toHaveLength(3);
    const tops = boxes.map((b) => parseFloat(b.style.top));
    const clipTop = parseFloat(document.querySelector<HTMLElement>(".sel-clip")!.style.top);
    expect(tops.map((t) => t + clipTop)).toEqual(
      [bel, word("mijn"), zus].map((w) => scrollY(w) - LINE / 2),
    );
  });

  it("scrolled out of view the bar hides and the handles stay in the text area; back in view both return", async () => {
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    await hold(zus, 100, scrollY(zus));
    fire(zus, ptr("pointerup", 100, scrollY(zus)));
    const b = await screen.findByRole("dialog", { name: "Selection" });
    expect(b).not.toHaveClass("sel-bar--away");
    // The handles live in a box the size of the text area, which clips them.
    const clip = document.querySelector<HTMLElement>(".sel-clip")!;
    expect(clip.contains(handle("end"))).toBe(true);
    const area = document.querySelector<HTMLElement>(".scroll-flow")!.getBoundingClientRect();
    expect([clip.style.top, clip.style.height]).toEqual([`${area.top}px`, `${area.height}px`]);
    const flow = document.querySelector<HTMLElement>(".scroll-flow")!;
    flow.scrollTop = 600;
    fireEvent.scroll(flow);
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Selection" })).toHaveClass("sel-bar--away"),
    );
    expect(selected()).toEqual(["zus"]);
    flow.scrollTop = 0;
    fireEvent.scroll(flow);
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Selection" })).not.toHaveClass("sel-bar--away"),
    );
  });

  it("a finger that scrolls keeps the selection; a tap closes it", async () => {
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    await hold(zus, 100, scrollY(zus));
    fire(zus, ptr("pointerup", 100, scrollY(zus)));
    await screen.findByRole("dialog", { name: "Selection" });
    await wait(450);
    const op = word("op");
    fire(op, ptr("pointerdown", 100, scrollY(op), "touch", 2));
    fire(op, ptr("pointermove", 100, scrollY(op) - 40, "touch", 2));
    fire(op, ptr("pointerup", 100, scrollY(op) - 40, "touch", 2));
    await wait(50);
    expect(selected()).toEqual(["zus"]);
    expect(bar()).not.toBeNull();
    fire(op, ptr("pointerdown", 100, scrollY(op), "touch", 3));
    fire(op, ptr("pointerup", 100, scrollY(op), "touch", 3));
    await waitFor(() => expect(bar()).toBeNull());
    expect(selected()).toEqual([]);
  });

  it("Esc closes the bar and the selection", async () => {
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    await hold(zus, 100, scrollY(zus));
    fire(zus, ptr("pointerup", 100, scrollY(zus)));
    const b = await screen.findByRole("dialog", { name: "Selection" });
    fireEvent.keyDown(b, { key: "Escape" });
    await waitFor(() => expect(bar()).toBeNull());
    expect(selected()).toEqual([]);
    expect(document.querySelector("[data-sel-handle]")).toBeNull();
  });

  it("the bar and the handles wear the reading theme, as the text does", async () => {
    localStorage.setItem(
      "vuurtoren-reader-prefs",
      JSON.stringify({ pages: "scroll", theme: "night" }),
    );
    open("t-utrecht");
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    await hold(zus, 100, scrollY(zus));
    fire(zus, ptr("pointerup", 100, scrollY(zus)));
    const b = await screen.findByRole("dialog", { name: "Selection" });
    const night = readingThemeStyle("night");
    expect(b.style.getPropertyValue("--hl-yellow")).toBe(night["--hl-yellow"]);
    expect(b.style.getPropertyValue("--surface")).toBe(night["--surface"]);
    // The handles and the tint take it from the box that holds them.
    const clip = handle("end").closest<HTMLElement>(".sel-clip")!;
    expect(clip.style.getPropertyValue("--accent")).toBe(night["--accent"]);
  });

  it("a selection that starts in a heading runs on into the text", async () => {
    open("t-trein");
    await screen.findAllByText("Vandaag", { selector: "[data-tok]" }, SLOW);
    const reis = word("reis");
    expect(reis.closest(".k-head")).not.toBeNull();
    expect(word("Vandaag").closest(".k-head")).toBeNull();
    await hold(reis, 100, scrollY(reis));
    fire(reis, ptr("pointerup", 100, scrollY(reis)));
    await screen.findByRole("dialog", { name: "Selection" });
    const end = handle("end");
    const target = word("Vandaag");
    fire(end, ptr("pointerdown", 100, scrollY(reis)));
    // The finger holds the knob below the line: the handle aims a little above it.
    fire(end, ptr("pointermove", 100, scrollY(target) + 22));
    fire(end, ptr("pointerup", 100, scrollY(target) + 22));
    expect(selected()).toEqual(["reis", "Vandaag"]);
    expect(await screen.findByRole("dialog", { name: "Selection" })).toBeInTheDocument();
  });
});

describe("Book: press and hold on top of the page turn", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restore = fakeBookLayout();
  });

  async function openBook(wrap?: (s: AppServices) => AppServices) {
    open("t-utrecht", wrap);
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    await waitFor(() => expect(pageLine()).toMatch(/^Page 1 of \d+/));
  }

  it("a hold, an 80 px move and the release: the page stays, and the click after it does nothing", async () => {
    const lookups: string[] = [];
    await openBook(counting(lookups));
    const stage = document.querySelector<HTMLElement>(".book")!;
    const cancels: number[] = [];
    stage.addEventListener("pointercancel", (e) => cancels.push((e as PointerEvent).pointerId));
    const bare = document.documentElement.hasAttribute("data-book-bare");
    const was = pageLine();
    const bel = word("bel");
    await hold(bel, 200, 10);
    // The book's own cancel, for this finger.
    expect(cancels).toEqual([1]);
    expect(selected()).toEqual(["bel"]);
    fire(bel, ptr("pointermove", 120, 10));
    fire(bel, ptr("pointermove", 0, 10));
    fire(bel, ptr("pointerup", 0, 10));
    fire(stage, new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 300 }));
    await wait(400);
    expect(pageLine()).toBe(was);
    expect(document.documentElement.hasAttribute("data-book-bare")).toBe(bare);
    expect(cardOpen()).toBe(false);
    expect(lookups).toEqual([]);
    expect(await screen.findByRole("dialog", { name: "Selection" })).toBeInTheDocument();
  });

  it("the click after a hold on a word opens no word card", async () => {
    await openBook();
    const bel = word("bel");
    await hold(bel, 200, 10);
    fire(bel, ptr("pointerup", 200, 10));
    fire(bel, new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200 }));
    await wait(100);
    expect(cardOpen()).toBe(false);
  });

  it("a pen that hovers after a hold makes no stray swipe", async () => {
    await openBook();
    const stage = document.querySelector<HTMLElement>(".book")!;
    const was = pageLine();
    const bel = word("bel");
    await hold(bel, 300, 10, "pen");
    fire(bel, ptr("pointerup", 300, 10, "pen"));
    // The pen hovers far across the page, then touches down out of the book's reach.
    for (const x of [280, 200, 100, 40]) fire(stage, ptr("pointermove", x, 10, "pen"));
    fire(stage, ptr("pointerup", 40, 10, "pen"));
    await wait(400);
    expect(pageLine()).toBe(was);
  });

  it("the end handle dragged past the page's last word stops at it", async () => {
    await openBook();
    const bel = word("bel");
    await hold(bel, 200, 10);
    fire(bel, ptr("pointerup", 200, 10));
    await screen.findByRole("dialog", { name: "Selection" });
    const stage = document.querySelector<HTMLElement>(".book")!;
    const step =
      parseFloat(stage.style.getPropertyValue("--book-vw")) +
      parseFloat(stage.style.getPropertyValue("--book-gap"));
    // The words of the first screen; the next screen starts one step to the right.
    const onScreen = [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")]
      .filter((e) => e.getBoundingClientRect().left === 0)
      .map((e) => e.textContent);
    const end = handle("end");
    fire(end, ptr("pointerdown", 5, 10));
    fire(end, ptr("pointermove", step + 5, 10 - 22));
    fire(end, ptr("pointerup", step + 5, 10 - 22));
    const sel = selected();
    expect(sel.at(-1)).toBe(onScreen.at(-1));
    expect(sel[0]).toBe("bel");
    expect(pageLine()).toMatch(/^Page 1 of/);
  });

  it("a handle drag does not turn the page", async () => {
    await openBook();
    const was = pageLine();
    const bel = word("bel");
    await hold(bel, 200, 10);
    fire(bel, ptr("pointerup", 200, 10));
    await screen.findByRole("dialog", { name: "Selection" });
    const start = handle("start");
    fire(start, ptr("pointerdown", 300, 10));
    for (const x of [280, 200, 60]) fire(start, ptr("pointermove", x, 10));
    fire(start, ptr("pointerup", 60, 10));
    fire(start, new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 60 }));
    await wait(400);
    expect(pageLine()).toBe(was);
  });

  it("a tap outside closes the bar and does not turn the page", async () => {
    await openBook();
    const was = pageLine();
    const bel = word("bel");
    await hold(bel, 200, 10);
    fire(bel, ptr("pointerup", 200, 10));
    await screen.findByRole("dialog", { name: "Selection" });
    const stage = document.querySelector<HTMLElement>(".book")!;
    fire(stage, ptr("pointerdown", 300, 400));
    fire(stage, ptr("pointerup", 300, 400));
    fire(stage, new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 300 }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(selected()).toEqual([]);
    await wait(400);
    expect(pageLine()).toBe(was);
    // The next tap turns as before.
    fire(stage, new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 300 }));
    await waitFor(() => expect(pageLine()).not.toBe(was));
  });
});

/** The hook on its own, on a plain list of words. */
function Words(props: { bounds: SelBounds | null; got: Sel[] }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useHoldSelect({
    root,
    stage: () => null,
    enabled: true,
    bounds: props.bounds,
    onSelect: (s) => props.got.push(s),
  });
  return (
    <div ref={setRoot}>
      {["een", "twee", "drie"].map((w, i) => (
        <span key={w} className="k-tok" data-i={i}>
          {w}
        </span>
      ))}
      <input className="k-cloze" data-blank={3} aria-label="blank" />
    </div>
  );
}

describe("useHoldSelect", () => {
  it("holds nothing while the words on screen are not known", async () => {
    const got: Sel[] = [];
    render(<Words bounds={null} got={got} />);
    await hold(screen.getByText("twee"), 10, 10);
    expect(got).toEqual([]);
  });

  it("holds nothing on a word outside the bounds", async () => {
    const got: Sel[] = [];
    render(<Words bounds={{ min: 0, max: 0 }} got={got} />);
    await hold(screen.getByText("twee"), 10, 10);
    expect(got).toEqual([]);
    await hold(screen.getByText("een"), 10, 10);
    expect(got).toEqual([{ first: 0, last: 0 }]);
  });

  it("a hold whose release never comes (the window lost focus) ends, and the next hold works", async () => {
    const got: Sel[] = [];
    render(<Words bounds={{ min: 0, max: 2 }} got={got} />);
    await hold(screen.getByText("een"), 10, 10);
    expect(got).toEqual([{ first: 0, last: 0 }]);
    // The pointerup went to another window.
    fire(window, new Event("blur"));
    await hold(screen.getByText("drie"), 10, 10);
    expect(got).toEqual([
      { first: 0, last: 0 },
      { first: 2, last: 2 },
    ]);
  });

  it("a hold on a Cloze blank selects nothing: the blank keeps the tap to answer", async () => {
    const got: Sel[] = [];
    render(<Words bounds={{ min: 0, max: 3 }} got={got} />);
    await hold(screen.getByLabelText("blank"), 10, 10);
    expect(got).toEqual([]);
  });
});

describe("swallowClickAfter", () => {
  /** The text with one word, and a bar with a swatch outside it (as the portaled bar is). */
  function page() {
    document.body.innerHTML = `
      <div class="scroll-flow"><div class="reader-turn"><span class="k-tok" data-i="0">zus</span></div></div>
      <div class="sel-bar"><button>yellow</button></div>`;
    return {
      word: document.querySelector<HTMLElement>(".k-tok")!,
      swatch: document.querySelector<HTMLElement>(".sel-bar button")!,
    };
  }
  const click = (el: Element) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  };
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("takes the gesture's own click on the text", () => {
    const { word } = page();
    swallowClickAfter(1);
    word.dispatchEvent(ptr("pointerup", 0, 0));
    expect(click(word)).toBe(true);
  });

  it("never takes a click on the selection bar, even right after a drag that made no click", () => {
    const { word, swatch } = page();
    swallowClickAfter(1);
    word.dispatchEvent(ptr("pointerup", 0, 0));
    expect(click(swatch)).toBe(false);
    // ... and the text's click after it is still the gesture's.
    expect(click(word)).toBe(true);
  });

  it("ends on the next press: a word tapped after a short scroll gets its click", () => {
    const { word } = page();
    swallowClickAfter(1);
    // The press was a scroll: released with no click.
    word.dispatchEvent(ptr("pointerup", 0, 0));
    word.dispatchEvent(ptr("pointerdown", 0, 0, "touch", 2));
    word.dispatchEvent(ptr("pointerup", 0, 0, "touch", 2));
    expect(click(word)).toBe(false);
  });
});

describe("lineBoxes", () => {
  const r = (left: number, right: number, top: number, bottom = top + 20) =>
    ({ left, right, top, bottom, width: right - left, height: bottom - top }) as DOMRect;

  it("runs across a space and punctuation on one line as one box", () => {
    // «prachtig» «,» « » «ze»: the text between the words has boxes of its own.
    expect(lineBoxes([r(0, 60, 100), r(60, 64, 100), r(64, 69, 100), r(69, 85, 100)])).toEqual([
      { left: 0, right: 85, top: 100, bottom: 120 },
    ]);
  });

  it("draws one box per line over a line break", () => {
    expect(lineBoxes([r(200, 260, 100), r(260, 265, 100), r(0, 40, 124), r(40, 44, 124)])).toEqual([
      { left: 200, right: 265, top: 100, bottom: 120 },
      { left: 0, right: 44, top: 124, bottom: 144 },
    ]);
  });

  it("draws each page of a spread on its own: no box crosses the spine", () => {
    // Two pages 400 px wide, 60 px apart: the same line height on both.
    const page = (x: number) => (x < 430 ? 0 : 1);
    expect(
      lineBoxes([r(300, 400, 100), r(460, 520, 100), r(0, 400, 124), r(460, 860, 124)], page),
    ).toEqual([
      { left: 300, right: 400, top: 100, bottom: 120 },
      { left: 460, right: 520, top: 100, bottom: 120 },
      { left: 0, right: 400, top: 124, bottom: 144 },
      { left: 460, right: 860, top: 124, bottom: 144 },
    ]);
  });

  it("leaves out empty boxes", () => {
    expect(lineBoxes([r(10, 10, 0, 0), r(0, 30, 50)])).toEqual([
      { left: 0, right: 30, top: 50, bottom: 70 },
    ]);
  });
});
