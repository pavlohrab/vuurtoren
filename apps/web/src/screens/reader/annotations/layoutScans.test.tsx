/**
 * The selection, its bar, Translate and the highlights look the words up by index: nothing scans
 * the whole text while nothing moves, and a Book page turn measures no highlight again (its
 * layout did not change). Scans are counted as calls of querySelectorAll for the words from the
 * annotations' code.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../../App.js";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { createMockServices } from "../../../services/mock.js";
import { fakeBookLayout, fakeFlowLayout, LINE } from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";

const SLOW = { timeout: 4000 };
const TEXT = "t-utrecht";

function ptr(type: string, x: number, y: number) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: 1 });
  Object.defineProperty(e, "isPrimary", { value: true });
  Object.defineProperty(e, "pointerType", { value: "touch" });
  return e;
}
const fire = (el: EventTarget, e: Event) => act(() => void el.dispatchEvent(e));
const wait = (ms: number) => act(() => new Promise<void>((r) => window.setTimeout(r, ms)));
const word = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
    (e) => e.textContent === text && !e.closest(".book-leaves"),
  )!;
const pageLine = () => document.querySelector(".book-left")?.textContent ?? "";

/** Counts the scans of the text for its words from now on. */
function countScans(): { scans: () => number; frames: () => number; stop: () => void } {
  const qsa = Element.prototype.querySelectorAll;
  const raf = window.requestAnimationFrame;
  let scans = 0;
  let frames = 0;
  Element.prototype.querySelectorAll = function (this: Element, s: string) {
    // The annotations' own scans (Book's page turn has its own, which this PR leaves alone).
    const by = (new Error().stack ?? "").split("\n").slice(2).join("\n");
    if (s.includes("k-tok") && by.includes("/annotations/") && !by.includes("layoutScans.test"))
      scans++;
    return qsa.call(this, s);
  } as typeof qsa;
  window.requestAnimationFrame = (cb) => {
    frames++;
    return raf(cb);
  };
  return {
    scans: () => scans,
    frames: () => frames,
    stop: () => {
      Element.prototype.querySelectorAll = qsa;
      window.requestAnimationFrame = raf;
    },
  };
}

async function open(highlight?: string) {
  const base = createMockServices({ latencyMs: 0, demoLibrary: true });
  if (highlight) {
    const content = (await base.getReading(TEXT))!.text.content;
    const start = content.indexOf(highlight);
    await base.addAnnotation!({
      textId: TEXT,
      kind: "highlight",
      start,
      end: start + highlight.length,
      segment: 0,
      quote: highlight,
      color: "green",
    });
  }
  render(
    <App services={base} history={createMemoryHistory({ initialEntries: [`/read/${TEXT}`] })} />,
  );
  await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
}

let restore = () => {};
let counter: ReturnType<typeof countScans> | null = null;
beforeAll(() => import("../../ReaderPage.js"), 30_000);
beforeEach(() => localStorage.clear());
afterEach(() => {
  counter?.stop();
  counter = null;
  restore();
  restore = () => {};
});

describe("Scroll: nothing scans the text while nothing moves", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restore = fakeFlowLayout();
  });

  it("a selection with its bar open, then Translate open: no scan and no frame loop", async () => {
    await open("mijn zus op");
    const w = word("Utrecht");
    const y = FADE_PX + Number(w.dataset["i"]) * LINE + LINE / 2;
    fire(w, ptr("pointerdown", 100, y));
    await wait(LONG_PRESS_MS + 60);
    fire(w, ptr("pointerup", 100, y));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await wait(200);
    counter = countScans();
    await wait(400);
    expect(counter.scans()).toBe(0);
    // A frame or two to settle, never one each frame (about 24 in 400 ms).
    expect(counter.frames()).toBeLessThan(6);

    await userEvent.click(within(bar).getByRole("button", { name: "Translate" }));
    await waitFor(() => expect(bar.querySelector(".tr-w")).toBeInTheDocument(), SLOW);
    await wait(200);
    counter.stop();
    counter = countScans();
    await wait(400);
    expect(counter.scans()).toBe(0);
    expect(counter.frames()).toBeLessThan(6);
  });

  it("a scroll with a selection open scans the text at most once", async () => {
    await open();
    const w = word("Utrecht");
    const y = FADE_PX + Number(w.dataset["i"]) * LINE + LINE / 2;
    fire(w, ptr("pointerdown", 100, y));
    await wait(LONG_PRESS_MS + 60);
    fire(w, ptr("pointerup", 100, y));
    await screen.findByRole("dialog", { name: "Selection" });
    await wait(200);
    counter = countScans();
    const flow = document.querySelector<HTMLElement>(".scroll-flow")!;
    for (let k = 1; k <= 5; k++) {
      flow.scrollTop = k * 10;
      fireEvent.scroll(flow);
      await wait(20);
    }
    await wait(200);
    expect(counter.scans()).toBeLessThanOrEqual(1);
  });
});

describe("Book: a page turn measures no highlight again", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restore = fakeBookLayout();
  });

  for (const hl of [undefined, "mijn zus op"])
    it(`${hl ? "with" : "without"} highlights: no scan of the text on a turn`, async () => {
      await open(hl);
      await waitFor(() => expect(pageLine()).toMatch(/^Page 1 of/));
      await wait(200);
      counter = countScans();
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await waitFor(() => expect(pageLine()).toMatch(/^Page 2 of/));
      await wait(200);
      expect(counter.scans()).toBe(0);
    });
});
