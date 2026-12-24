import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTE, SHIP, TOWER_DAY, TOWER_NIGHT } from "./art.js";
import { canDraw } from "./canDraw.js";
import { createStage, type Stage, type StageOptions } from "./stage.js";
import { Story } from "./story.js";
import { INTRO_BUTTONS, INTRO_NAME, INTRO_SENTENCE, INTRO_TEXTS, INTRO_WORDS } from "./texts.js";

/** The page as the intro's screen draws it. */
const page = () => `<canvas></canvas>
<div class="st-map">${ROUTE}</div>
<div class="st-tower" data-off="mist ivy moss rust glass light">${TOWER_DAY}${TOWER_NIGHT}</div>
<div class="st-boat">${SHIP}</div>
<div class="st-glow"><div class="st-halo"></div><div class="st-flare"></div></div>
<h1 class="st-name"><b lang="nl">${INTRO_NAME.nl}</b><i>${INTRO_NAME.en}</i></h1>
<p class="st-words">${INTRO_WORDS.map(([nl, en]) => `<span>${nl}${en && `<i>${en}</i>`}</span>`).join(" ")}</p>
<p class="st-txt" data-t="1">${INTRO_TEXTS[1]}</p>
<p class="st-txt" data-t="2">${INTRO_TEXTS[2]}</p>
<p class="st-txt" data-t="2b">${INTRO_TEXTS["2b"]} <span class="sr"><span lang="nl">${INTRO_SENTENCE.nl}</span> ${INTRO_SENTENCE.en}</span></p>
<p class="st-txt" data-t="3">${INTRO_TEXTS[3]}</p>
<p class="st-txt st-day" data-t="3" aria-hidden="true">${INTRO_TEXTS[3]}</p>
<button class="st-lamp" type="button"></button>
<button class="st-btn" type="button"><span data-l="next" data-on>Next</span><span data-l="lamp">Light the lamp</span><span data-l="start">Start</span></button>
<div class="st-top"><b></b><b></b><b></b><button class="st-skip" type="button">Skip</button></div>
<i class="st-probe" hidden></i><div class="st-say" role="status"></div>`;

const nothing = () => {};
const gradient = () => ({ addColorStop: nothing });
/** A 2D context that takes every call and draws nothing. */
const fakeContext = () =>
  new Proxy(
    {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      createLinearGradient: gradient,
      createRadialGradient: gradient,
    } as Record<string, unknown>,
    { get: (kept, name: string) => kept[name] ?? nothing },
  );

let frames: Map<number, FrameRequestCallback>;
let clock: number;
let size: { w: number; h: number };
let watchers: Set<Watcher>;
let canvases: Set<HTMLCanvasElement>;
let hidden: boolean;
let root: HTMLElement;
let stage: Stage;
let steps: [number, boolean][];
let left: string[];
let highs: boolean[];

/** Both observers: a test calls `tell` for the browser. */
class Watcher {
  constructor(readonly tell: (entries: { isIntersecting: boolean }[]) => void) {}
  observe() {
    watchers.add(this);
  }
  disconnect() {
    watchers.delete(this);
  }
}
class Resize extends Watcher {}
class Sight extends Watcher {}
const watcher = (kind: typeof Watcher) => [...watchers].find((w) => w instanceof kind)!;

function frame(ms = 1000 / 60) {
  clock += ms;
  const due = [...frames.values()];
  frames.clear();
  for (const f of due) f(clock);
}
function run(seconds: number) {
  for (let i = 0; i < seconds * 60; i++) frame();
}
function resize(w: number, h: number) {
  size = { w, h };
  watcher(Resize).tell([]);
}
const tower = () => root.querySelector<HTMLElement>(".st-tower")!;
const button = () => root.querySelector<HTMLButtonElement>(".st-btn")!;
const said = () => root.querySelector(".st-say")!.textContent;
const scene = () => [root.dataset.scene, root.dataset.lamp];

function click(el: Element, at?: { t: number; x: number; y: number }) {
  const e = new MouseEvent("click", {
    bubbles: true,
    detail: at ? 1 : 0,
    clientX: at?.x ?? 0,
    clientY: at?.y ?? 0,
  });
  if (at) Object.defineProperty(e, "timeStamp", { value: at.t });
  el.dispatchEvent(e);
}
function drag(from: [number, number], to: [number, number]) {
  for (const [type, [clientX, clientY]] of [
    ["pointerdown", from],
    ["pointerup", to],
  ] as const)
    root
      .querySelector("canvas")!
      .dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
}
const key = (init: KeyboardEventInit, on: EventTarget = document.body) =>
  on.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));

function open(o: Partial<StageOptions> = {}): Stage {
  stage = createStage(root, {
    dark: false,
    still: false,
    textScale: 1,
    textZoom: 1,
    start: "drawn",
    onStep: (step, lamp) => steps.push([step, lamp]),
    onLeave: (how) => left.push(how),
    onHigh: (high) => highs.push(high),
    ...o,
  });
  return stage;
}
/** Opens it and goes to a step, with the lamp lit or not. */
async function openAt(taps: number, o: Partial<StageOptions> = {}) {
  open(o);
  await stage.ready;
  for (let i = 0; i < taps; i++) {
    stage.next();
    // Long frames get to the end of a step with less drawing.
    for (let f = 0; f < 60; f++) frame(100);
  }
}

beforeEach(() => {
  frames = new Map();
  clock = 1000;
  size = { w: 412, h: 892 };
  watchers = new Set();
  canvases = new Set();
  hidden = false;
  steps = [];
  left = [];
  highs = [];
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => {
    frames.set(++id, f);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (i: number) => frames.delete(i));
  vi.stubGlobal("ResizeObserver", Resize);
  vi.stubGlobal("IntersectionObserver", Sight);
  vi.stubGlobal("Path2D", class {});
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvases.add(this);
    if (!contexts.has(this)) contexts.set(this, fakeContext());
    return contexts.get(this) as never;
  });
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  root = document.createElement("div");
  root.className = "intro";
  root.innerHTML = page();
  Object.defineProperty(root, "clientWidth", { get: () => size.w });
  Object.defineProperty(root, "clientHeight", { get: () => size.h });
  document.body.append(root);
});
afterEach(() => {
  stage?.destroy();
  root.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "fonts");
});

describe("the finished logo of a first start", () => {
  it("is laid out as the loading screen lays it, and scaled once it moves", async () => {
    await openAt(0);
    // 36 % of 892 high, its foot at 60 %, in the middle of 412. A layout engine cuts each of
    // these to 1/64 of a pixel: the numbers are the loading screen's box in Chromium.
    const style = tower().style;
    expect(style.transform).toBe("none");
    expect([style.left, style.top, style.width, style.height]).toEqual([
      "116.797px",
      "216.297px",
      "178.391px",
      "321.109px",
    ]);
    stage.next();
    frame(100);
    expect(style.transform).toContain("scale(");
    expect([style.left, style.top, style.width, style.height]).toEqual(["", "", "", ""]);
  });

  it("is only scaled when the lines draw themselves", async () => {
    await openAt(0, { start: "draw" });
    expect(tower().style.transform).toContain("scale(");
  });
});

describe("taps", () => {
  it("a double tap counts once", async () => {
    await openAt(1);
    click(button(), { t: 1000, x: 200, y: 800 });
    click(button(), { t: 1200, x: 210, y: 805 });
    expect(scene()).toEqual(["2", "off"]);
    click(button(), { t: 1310, x: 210, y: 805 });
    expect(scene()).toEqual(["2", "on"]);
  });
  it("a double tap is one within 300 ms and 30 px", async () => {
    await openAt(1);
    click(button(), { t: 1000, x: 200, y: 800 });
    click(button(), { t: 1299, x: 229, y: 800 });
    expect(scene()).toEqual(["2", "off"]);
    click(button(), { t: 1300, x: 200, y: 800 });
    expect(scene()).toEqual(["2", "on"]);
    click(button(), { t: 1310, x: 230, y: 800 });
    expect(scene()).toEqual(["3", "off"]);
  });
  it("the tap on the logo does not also press the button that appears under it", async () => {
    await openAt(0);
    const at = (type: string, on: Element, t: number, detail: number) => {
      const e = new MouseEvent(type, { bubbles: true, detail, clientX: 200, clientY: 830 });
      Object.defineProperty(e, "timeStamp", { value: t });
      on.dispatchEvent(e);
    };
    const canvas = root.querySelector("canvas")!;
    at("pointerdown", canvas, 5000, 0);
    at("pointerup", canvas, 5000, 0);
    at("click", button(), 5001, 1);
    expect(steps).toEqual([[1, false]]);
    at("click", button(), 5400, 1);
    expect(scene()).toEqual(["2", "off"]);
  });
  it("a quick tap at another place counts", async () => {
    await openAt(1);
    click(button(), { t: 1000, x: 60, y: 800 });
    click(button(), { t: 1100, x: 200, y: 800 });
    expect(scene()).toEqual(["2", "on"]);
  });
  it("from the keyboard both count", async () => {
    await openAt(1);
    click(button());
    click(button());
    expect(scene()).toEqual(["2", "on"]);
  });
  it("a tap on the logo goes to step 1 at once, a tap on the later steps does nothing", async () => {
    await openAt(0);
    drag([200, 300], [203, 301]);
    expect(steps).toEqual([[1, false]]);
    drag([200, 300], [203, 301]);
    expect(steps).toHaveLength(1);
  });
  it("a swipe goes on and back", async () => {
    await openAt(1);
    drag([300, 400], [200, 410]);
    expect(scene()).toEqual(["2", "off"]);
    drag([100, 400], [200, 410]);
    expect(scene()).toEqual(["1", "off"]);
    drag([100, 400], [130, 600]);
    expect(steps).toHaveLength(3);
  });
  it("a swipe of 5 px is none", async () => {
    await openAt(1);
    drag([200, 400], [195, 400]);
    drag([200, 400], [205, 400]);
    expect(steps).toHaveLength(1);
  });
  it.each([1, 2, 3])("two fingers are no swipe, at step %i", async (step) => {
    await openAt(step === 3 ? 3 : step);
    const finger = (type: string, id: number, x: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 400 });
      Object.defineProperties(e, {
        pointerId: { value: id },
        isPrimary: { value: id === 1 },
      });
      root.querySelector("canvas")!.dispatchEvent(e);
    };
    const before = [scene(), steps.length, left.length];
    // They do not move: what lies between them is no way that one of them went.
    for (const first of [1, 2]) {
      finger("pointerdown", 1, 320);
      finger("pointerdown", 2, 100);
      finger("pointerup", first, first === 1 ? 320 : 100);
      finger("pointerup", 3 - first, first === 1 ? 100 : 320);
    }
    // A third one does not begin a swipe while the others are down.
    finger("pointerdown", 1, 320);
    finger("pointerdown", 2, 100);
    finger("pointerdown", 3, 200);
    finger("pointerup", 3, 20);
    expect([scene(), steps.length, left.length]).toEqual(before);
  });
  it("the arrow keys work wherever the focus is, and not with Alt, Ctrl or Cmd", async () => {
    await openAt(1);
    key({ key: "ArrowRight" });
    expect(scene()).toEqual(["2", "off"]);
    key({ key: "ArrowLeft" }, button());
    expect(scene()).toEqual(["1", "off"]);
    for (const held of ["altKey", "ctrlKey", "metaKey"]) key({ key: "ArrowRight", [held]: true });
    expect(scene()).toEqual(["1", "off"]);
  });
  it("a key held down does one step at most", async () => {
    await openAt(0);
    key({ key: "ArrowRight" });
    for (let i = 0; i < 10; i++) key({ key: "ArrowRight", repeat: true });
    expect(steps).toEqual([[1, false]]);
    key({ key: "ArrowRight" });
    key({ key: "ArrowLeft", repeat: true });
    expect(scene()).toEqual(["2", "off"]);
    expect(left).toEqual([]);
  });
  it("Enter held down on the button presses it once", async () => {
    await openAt(1);
    // The browser clicks on each keydown that is not prevented.
    expect(key({ key: "Enter" }, button())).toBe(true);
    expect(key({ key: "Enter", repeat: true }, button())).toBe(false);
  });
  it("the arrow keys do nothing while the page is inert", async () => {
    await openAt(1);
    const around = document.createElement("div");
    document.body.append(around);
    around.append(root);
    for (const el of [root, around]) {
      el.setAttribute("inert", "");
      key({ key: "ArrowRight" });
      expect(scene()).toEqual(["1", "off"]);
      el.removeAttribute("inert");
    }
    key({ key: "ArrowRight" });
    expect(scene()).toEqual(["2", "off"]);
    around.remove();
  });
  it("the lamp itself can be tapped", async () => {
    await openAt(2);
    click(root.querySelector(".st-lamp")!, { t: 1, x: 1, y: 1 });
    expect(scene()).toEqual(["2", "on"]);
  });
});

describe("the page", () => {
  it("the button says what it does", async () => {
    await openAt(0);
    const word = () => button().querySelector("[data-on]")!.textContent;
    expect(button().disabled).toBe(true);
    stage.begin();
    expect(button().disabled).toBe(false);
    expect(word()).toBe("Next");
    stage.next();
    expect(word()).toBe("Light the lamp");
    stage.next();
    expect(word()).toBe("Next");
    stage.next();
    expect(word()).toBe("Start");
  });

  it("begin goes from the logo to step 1, and only from there", async () => {
    await openAt(0);
    stage.begin();
    stage.begin();
    expect(steps).toEqual([[1, false]]);
  });

  it("waits 1.5 s for the fonts, and a step asked for before that comes right after", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "fonts", {
      value: { load: () => new Promise(() => {}) },
      configurable: true,
    });
    open();
    stage.next();
    await vi.advanceTimersByTimeAsync(1499);
    expect(steps).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(steps).toEqual([[1, false]]);
  });

  it("a new size keeps the step and the lamp", async () => {
    await openAt(3);
    const before = tower().style.transform;
    const off = tower().dataset.off;
    expect(off).toContain("ivy");
    resize(892, 412);
    expect(scene()).toEqual(["2", "on"]);
    expect(tower().dataset.off).toBe(off);
    expect(root.hasAttribute("data-wide")).toBe(true);
    frame();
    expect(tower().style.transform).not.toBe(before);
    expect(steps).toHaveLength(3);
  });

  it("the same size again moves nothing", async () => {
    await openAt(1);
    stage.next();
    run(0.2);
    const half = tower().style.transform;
    watcher(Resize).tell([]);
    frame(0);
    expect(tower().style.transform).toBe(half);
  });

  it("larger letters keep the step, and how small a text may get counts both sizes", async () => {
    await openAt(1);
    stage.set({ textScale: 1.5 });
    expect(root.style.getPropertyValue("--fs")).toBe("1.5");
    stage.set({ textZoom: 1.3 });
    expect(root.style.getPropertyValue("--tz")).toBe("1.3");
    expect(root.style.getPropertyValue("--fs")).toBe("1.5");
    expect(scene()).toEqual(["1", "off"]);
  });

  it.each([
    ["Next", 1],
    ["the lamp", 2],
    ["the map", 3],
  ])("a long frame after a tap is no jump: %s", async (_, taps) => {
    await openAt(taps);
    frame();
    const tick = vi.spyOn(Story.prototype, "tick");
    stage.next();
    for (let i = 0; i < 3; i++) frame(70);
    const [first, second, third] = tick.mock.calls.map(([dt]) => dt);
    // The first two ticks after a step are at most 1/60 s long. The next one counts in full.
    expect(first).toBeLessThanOrEqual(1 / 60);
    expect(second).toBeLessThanOrEqual(1 / 60);
    expect(third).toBeCloseTo(0.07);
  });

  it("hidden: no frames, and the story waits", async () => {
    await openAt(1);
    stage.next();
    run(0.3);
    const half = tower().style.transform;
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(frames.size).toBe(0);
    clock += 60_000;
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(frames.size).toBe(1);
    // The minute did not count: the door opens 0.7 s after the tap, and 0.3 s have passed.
    frame();
    expect(tower().hasAttribute("data-door")).toBe(false);
    expect(tower().style.transform).not.toBe(half);
    run(0.3);
    expect(tower().hasAttribute("data-door")).toBe(false);
    run(0.2);
    expect(tower().hasAttribute("data-door")).toBe(true);
  });

  it("out of sight: no frames", async () => {
    await openAt(1);
    watcher(Sight).tell([{ isIntersecting: false }]);
    expect(frames.size).toBe(0);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(frames.size).toBe(0);
    watcher(Sight).tell([{ isIntersecting: false }, { isIntersecting: true }]);
    expect(frames.size).toBe(1);
  });

  it("the map stands: no more frames", async () => {
    await openAt(4);
    expect(root.hasAttribute("data-landed")).toBe(true);
    expect(frames.size).toBe(0);
  });

  it("reduced motion: each step is there after one frame, and then nothing runs", async () => {
    await openAt(0, { still: true });
    for (let i = 0; i < 4; i++) {
      stage.next();
      frame();
      const at = tower().style.transform;
      expect(frames.size).toBe(0);
      frame();
      expect(tower().style.transform).toBe(at);
    }
    expect(root.hasAttribute("data-landed")).toBe(true);
    expect(tower().dataset.off).toContain("rust");
  });

  it("reduced motion turned on in the middle of a move ends it", async () => {
    await openAt(1);
    stage.next();
    run(0.2);
    stage.set({ still: true });
    frame();
    expect(frames.size).toBe(0);
    expect(root.hasAttribute("data-rm")).toBe(true);
    expect(tower().hasAttribute("data-window")).toBe(true);
    expect(scene()).toEqual(["2", "off"]);
    expect(steps).toHaveLength(2);
  });

  it("the lines draw themselves only when asked, and the lamp comes on after them", async () => {
    open({ start: "draw" });
    await stage.ready;
    expect(root.hasAttribute("data-draw")).toBe(true);
    expect(tower().hasAttribute("data-lit")).toBe(false);
    run(1.2);
    expect(tower().hasAttribute("data-lit")).toBe(true);
    stage.destroy();
    open();
    expect(root.hasAttribute("data-draw")).toBe(false);
    expect(tower().hasAttribute("data-lit")).toBe(true);
  });

  it("without a canvas it says so", () => {
    expect(canDraw()).toBe(true);
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => null);
    expect(canDraw()).toBe(false);
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(canDraw()).toBe(false);
  });
});

describe("in step with the mock", () => {
  /** The heights that the mock's page has at 412 x 892. jsdom measures nothing. */
  function measured() {
    const set = (selector: string, sizes: Record<string, number>) => {
      for (const el of root.querySelectorAll(selector))
        for (const [name, value] of Object.entries(sizes))
          Object.defineProperty(el, name, { get: () => value, configurable: true });
    };
    set(".st-top", { offsetTop: 14, offsetHeight: 44 });
    set(".st-btn", { offsetHeight: 54, offsetWidth: 364 });
    for (const [id, height] of Object.entries({ 1: 105, 2: 70, "2b": 175, 3: 140 }))
      set(`.st-txt[data-t="${id}"]`, { offsetHeight: height });
  }
  const PAGE = ["dawn", "morning", "high", "full"] as const;
  const read = (): Record<string, string | boolean> => ({
    off: tower().dataset.off!,
    ...Object.fromEntries(
      ["lit", "door", "window"].map((k) => [k, tower().hasAttribute(`data-${k}`)]),
    ),
    ...Object.fromEntries(PAGE.map((k) => [k, root.hasAttribute(`data-${k}`)])),
  });
  /** What changes, and after how many frames of 1/60 s. */
  function changes(call: () => void, count: number): string[] {
    const out: string[] = [];
    let was = read();
    call();
    for (let i = 0; i <= count; i++) {
      if (i) frame();
      const is = read();
      for (const k in is) if (is[k] !== was[k]) out.push(`${i}: ${k} ${is[k]}`);
      was = is;
    }
    return out;
  }

  // Taken from the mock's page, its clock moved by hand.
  it("the tower and the page change when the mock's do", async () => {
    measured();
    await openAt(0);
    run(3);
    expect(changes(stage.next, 360), "0 to 1").toEqual(["214: lit false", "234: off mist"]);
    expect(changes(stage.next, 240), "1 to 2").toEqual(["43: door true", "61: window true"]);
    expect(changes(stage.next, 300), "the lamp").toEqual([
      "0: off mist glass light",
      "0: lit true",
      "58: off mist glass light ivy",
      "118: off mist glass light ivy moss",
      "178: off mist ivy moss rust glass light",
    ]);
    expect(changes(stage.next, 360), "2 to 3").toEqual([
      "0: door false",
      "0: window false",
      "63: dawn true",
      "80: morning true",
      "94: high true",
      "117: full true",
    ]);
    expect(changes(stage.back, 240), "back from the map").toEqual([
      "0: off mist",
      "0: lit false",
      "1: dawn false",
      "1: morning false",
      "1: high false",
      "1: full false",
      "43: door true",
      "61: window true",
    ]);
  });

  it("says when the day reaches the top, and when it leaves it", async () => {
    await openAt(3);
    expect(highs).toEqual([]);
    stage.next();
    run(5);
    expect(highs).toEqual([true]);
    stage.back();
    run(1);
    expect(highs).toEqual([true, false]);
  });
});

describe("the end", () => {
  const pokeAll = () => {
    click(button());
    click(root.querySelector(".st-lamp")!);
    click(root.querySelector(".st-skip")!);
    drag([300, 400], [200, 410]);
    key({ key: "ArrowRight" });
    key({ key: "ArrowRight" }, root);
    document.dispatchEvent(new Event("visibilitychange"));
    stage.begin();
    stage.next();
    stage.skip();
    stage.set({ dark: true, still: true, textScale: 2 });
    expect(stage.back()).toBe(false);
  };

  it("destroy stops everything", async () => {
    vi.useFakeTimers();
    const animation = { cancel: vi.fn(), finish: vi.fn() };
    root.getAnimations = () => [animation as unknown as Animation];
    await openAt(2);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    stage.destroy();
    const html = root.outerHTML;
    steps = [];
    expect(frames.size).toBe(0);
    expect(watchers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(animation.cancel).toHaveBeenCalled();
    expect([...canvases].map((c) => [c.width, c.height])).toEqual([...canvases].map(() => [0, 0]));
    pokeAll();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(steps).toEqual([]);
    expect(left).toEqual([]);
    expect(root.outerHTML).toBe(html);
    stage.destroy();
  });

  it("destroy before ready: the promise stays open and nothing is drawn", async () => {
    vi.useFakeTimers();
    let load = () => {};
    const loaded = new Promise<void>((r) => (load = r));
    Object.defineProperty(document, "fonts", {
      value: { load: () => loaded },
      configurable: true,
    });
    open();
    const ready = vi.fn();
    void stage.ready.then(ready);
    stage.begin();
    stage.destroy();
    const html = root.outerHTML;
    load();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ready).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    expect(watchers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(steps).toEqual([]);
    expect(root.outerHTML).toBe(html);
  });

  it("a second stage works on the same page after the first is destroyed", async () => {
    await openAt(3);
    stage.destroy();
    await openAt(0);
    expect(scene()).toEqual(["0", "off"]);
    expect(tower().hasAttribute("data-door")).toBe(false);
    steps = [];
    stage.next();
    expect(steps).toEqual([[1, false]]);
    run(5);
    expect(tower().dataset.off).toBe("mist");
  });

  it("skip leaves once, at any step", async () => {
    for (const taps of [0, 1, 2, 3, 4]) {
      left = [];
      await openAt(taps);
      const last = root.outerHTML;
      click(root.querySelector(".st-skip")!, { t: 1, x: 1, y: 1 });
      expect(left).toEqual(["skip"]);
      pokeAll();
      expect(left).toEqual(["skip"]);
      expect(frames.size).toBe(0);
      expect(watchers.size).toBe(0);
      // Its last picture stays until it is destroyed.
      expect(root.outerHTML).toBe(last);
      expect(root.querySelector("canvas")!.width).toBeGreaterThan(0);
      stage.destroy();
    }
  });

  it("Start leaves once", async () => {
    await openAt(4);
    click(button());
    click(button());
    expect(left).toEqual(["start"]);
    expect(frames.size).toBe(0);
  });
});

describe("the texts", () => {
  it("each text is said once", async () => {
    vi.useFakeTimers();
    await openAt(0);
    expect(said()).toBe("");
    const heard: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      stage.next();
      heard.push(said());
      await vi.advanceTimersByTimeAsync(4000);
      expect(said()).toBe("");
    }
    expect(heard).toEqual([
      INTRO_TEXTS[1],
      INTRO_TEXTS[2],
      `${INTRO_TEXTS["2b"]} Het licht gaat aan. The light goes on.`,
      INTRO_TEXTS[3],
    ]);
    resize(892, 412);
    stage.set({ dark: true, still: true, textScale: 1.2 });
    expect(said()).toBe("");
  });

  it("the words are the mock's", () => {
    expect(INTRO_TEXTS).toEqual({
      1: "The lighthouses on the Dutch coast have gone dark.",
      2: "You arrived at the closest one.",
      "2b": "Vuurtoren helps you learn Dutch by reading. When you finish a story, the lamp stays on for the rest of the day.",
      3: "There are four lighthouses between A1 and B2, and you light them as you learn.",
    });
    expect(INTRO_WORDS).toEqual([
      ["Het", ""],
      ["licht", "light"],
      ["gaat", "goes"],
      ["aan.", "on"],
    ]);
    expect(INTRO_SENTENCE).toEqual({ nl: "Het licht gaat aan.", en: "The light goes on." });
    expect(INTRO_NAME).toEqual({ nl: "Vuurtoren", en: "lighthouse" });
    expect(INTRO_BUTTONS).toEqual({
      next: "Next",
      lamp: "Light the lamp",
      start: "Start",
      skip: "Skip",
      skipName: "Skip the story",
    });
    const names = [...ROUTE.matchAll(/>([^<>\n]+)<\/text>/g)].map((m) => m[1]);
    expect(names).toEqual([
      "Noordzee",
      "Waddenzee",
      "IJsselmeer",
      "A1",
      "Westkapelle",
      "A2",
      "Scheveningen",
      "B1",
      "Egmond aan Zee",
      "B2",
      "Terschelling",
      "You",
    ]);
  });
});
