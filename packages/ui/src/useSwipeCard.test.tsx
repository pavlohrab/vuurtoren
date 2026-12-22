import { act, createEvent, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MOTION } from "./motion.js";
import { mockMatchMedia } from "./test-fixtures.js";
import { type SwipeCard, useSwipeCard } from "./useSwipeCard.js";

type SpringOpts = {
  velocity: number;
  onUpdate(v: number): void;
  onComplete(): void;
} & Record<string, unknown>;
const springs = vi.hoisted(
  () => [] as { from: number; to: number; opts: SpringOpts; stop: ReturnType<typeof vi.fn> }[],
);
vi.mock("motion", () => ({
  animate: (from: number, to: number, opts: SpringOpts) => {
    const run = { from, to, opts, stop: vi.fn() };
    springs.push(run);
    return { stop: run.stop, finished: new Promise(() => {}) };
  },
}));

type Played = {
  el: Element;
  keyframes: Keyframe[];
  timing: KeyframeAnimationOptions;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  cancel(): void;
};
let played: Played[] = [];
const lastAnimate = (el: Element) => played.filter((p) => p.el === el).at(-1)!;

beforeEach(() => {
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
  // React reads a zero timeStamp as missing, so the clock starts later; at 63 frames of 16 ms,
  // so a frame comes every 16 ms after it.
  vi.advanceTimersByTime(1008);
  springs.length = 0;
  played = [];
  // jsdom has no Element.animate: a recorder that never finishes on its own.
  Element.prototype.animate = function (this: Element, keyframes, timing) {
    const p: Played = {
      el: this,
      keyframes: keyframes as Keyframe[],
      timing: timing as KeyframeAnimationOptions,
      onfinish: null,
      oncancel: null,
      cancel: () => p.oncancel?.(),
    };
    played.push(p);
    return p as unknown as Animation;
  };
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

let hook: SwipeCard;
type Props = Partial<Parameters<typeof useSwipeCard>[0]> & { axes: "x" | "xy" };
function Harness(p: Props) {
  const card = useRef<HTMLDivElement>(null);
  hook = useSwipeCard({ card, enabled: true, onDecide: () => {}, ...p });
  return (
    <div data-testid="zone" {...hook.handlers}>
      <div ref={card} data-testid="card" data-swipe-card={p.axes}>
        <span>word</span>
      </div>
    </div>
  );
}
function setup(p: Props) {
  const onDecide = vi.fn();
  const onTap = vi.fn();
  const r = render(<Harness onDecide={onDecide} onTap={onTap} {...p} />);
  const card = r.getByTestId("card");
  return {
    card,
    zone: r.getByTestId("zone"),
    onDecide,
    onTap,
    unmount: r.unmount,
    rerender: (q: Props) => r.rerender(<Harness onDecide={onDecide} onTap={onTap} {...q} />),
  };
}

/** Presses land away from the zone's top edge. */
const ORIGIN = { x: 100, y: 300 };
type Kind = "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel";
type Init = { id?: number; isPrimary?: boolean; button?: number; buttons?: number };
/** As a browser sends it: the first pointer is primary, and a button is down until the release. */
function fire(
  el: Element,
  kind: Kind,
  [x, y]: [number, number],
  type = "touch",
  { id = 1, ...init }: Init = {},
) {
  const down = kind === "pointerDown" || kind === "pointerMove";
  const ev = createEvent[kind](el, {
    pointerId: id,
    pointerType: type,
    isPrimary: id === 1,
    button: kind === "pointerMove" ? -1 : 0,
    buttons: down ? 1 : 0,
    ...init,
    clientX: ORIGIN.x + x,
    clientY: ORIGIN.y + y,
  });
  Object.defineProperty(ev, "timeStamp", { value: performance.now() });
  act(() => void fireEvent(el, ev));
}
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
/** A drag through `pts`, 16 ms a step, held `holdMs` before it is let go. */
function drag(
  el: Element,
  pts: [number, number][],
  type = "touch",
  o: { holdMs?: number; end?: "pointerUp" | "pointerCancel" | null } & Init = {},
) {
  fire(el, "pointerDown", pts[0]!, type, o);
  for (const p of pts.slice(1)) {
    wait(16);
    fire(el, "pointerMove", p, type, o);
  }
  if (o.holdMs) wait(o.holdMs);
  if (o.end !== null) fire(el, o.end ?? "pointerUp", pts.at(-1)!, type, o);
}
/** The numbers of a transform in the one format: translate, rotate, and scale while rising. */
function parse(t: string) {
  const m =
    /^translate\((-?[\d.]+)px(?:, (-?[\d.]+)px)?\) rotate\((-?[\d.]+)deg\)(?: scale\(([\d.]+)\))?$/.exec(
      t,
    );
  if (!m) throw new Error(`not the card's transform: "${t}"`);
  return { x: +m[1]!, y: +(m[2] ?? 0), rotate: +m[3]!, scale: m[4] === undefined ? 1 : +m[4] };
}
/** The card's transform as numbers (jsdom prints translate(x, 0px) as translate(x)). */
const at = (el: HTMLElement) => parse(el.style.transform);
const placed = (x: number, y: number, rotate: number) => ({ x, y, rotate, scale: 1 });
const box = (el: HTMLElement, r: { left: number; top: number; width: number; height: number }) =>
  vi
    .spyOn(el, "getBoundingClientRect")
    .mockReturnValue({ ...r, right: r.left + r.width, bottom: r.top + r.height } as DOMRect);
const copies = () => document.querySelectorAll(".k-swipe-copy");
const settleSprings = () =>
  act(() => {
    for (const s of springs) {
      s.opts.onUpdate(s.to);
      s.opts.onComplete();
    }
  });

it("a press under 16 px with a finger is left to the native click", () => {
  const { card, onDecide, onTap } = setup({ axes: "x" });
  drag(card, [
    [0, 0],
    [15, 0],
  ]);
  expect(onTap).not.toHaveBeenCalled();
  expect(onDecide).not.toHaveBeenCalled();
  expect(card.style.transform).toBe("");
});

it("a mouse becomes a drag at 10 px and the card follows it with its tilt", () => {
  const { card } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [9, 0],
    ],
    "mouse",
    { end: null },
  );
  expect(card.style.transform).toBe("");
  fire(card, "pointerMove", [30, -12], "mouse");
  expect(at(card)).toEqual(placed(30, -12, 1));
});

it("the sort card moves sideways only", () => {
  const { card } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [60, 40],
    ],
    "touch",
    { end: null },
  );
  expect(at(card)).toEqual(placed(60, 0, 2));
});

it("a captured drag let go within 24 px of its start is still a tap", () => {
  const { card, onDecide, onTap } = setup({ axes: "x" });
  drag(card, [
    [0, 0],
    [20, 0],
    [10, 0],
  ]);
  expect(onTap).toHaveBeenCalledExactlyOnceWith(card);
  expect(onDecide).not.toHaveBeenCalled();
  settleSprings();
  expect(card.style.transform).toBe("");
});

it("a drag let go farther than 24 px from its start is no tap", () => {
  const { card, onTap } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [20, 0],
      [20, 30],
    ],
    "touch",
    { holdMs: 150 },
  );
  expect(onTap).not.toHaveBeenCalled();
});

it("a press at the zone's top edge is left to the system", () => {
  const { card, zone } = setup({ axes: "xy" });
  for (const kind of ["pointerDown", "pointerMove"] as const) {
    const ev = createEvent[kind](zone, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: kind === "pointerDown" ? 10 : 120,
    });
    act(() => void fireEvent(card, ev));
  }
  expect(card.style.transform).toBe("");
});

it("past 90 px it answers at once and throws a copy, so the card is ready", () => {
  const { card, onDecide } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [50, 0],
      [95, 0],
    ],
    "touch",
    { holdMs: 150 },
  );
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
  expect(card.style.transform).toBe("");
  const copy = card.nextElementSibling as HTMLElement;
  expect(copy).toHaveClass("k-swipe-copy");
  expect(copy).toHaveAttribute("aria-hidden", "true");
  expect(copy.inert).toBe(true);
  expect(copy).toHaveTextContent("word");
  // held still: speed 0, so the 700 ms cap on the cap curve
  expect(lastAnimate(copy).timing).toMatchObject({
    duration: 700,
    easing: "cubic-bezier(0.25, 0.1250, 0.4, 1)",
  });
  expect(lastAnimate(copy).keyframes[0]!.opacity).toBe(1);
  expect(parse(lastAnimate(copy).keyframes[0]!.transform as string)).toEqual(placed(95, 0, 3.17));
  expect(lastAnimate(copy).keyframes[1]).toMatchObject({ opacity: 1, offset: 0.6 });
  expect(lastAnimate(copy).keyframes[2]).toMatchObject({ opacity: 0 });
  wait(699);
  expect(copies()).toHaveLength(1);
  wait(1);
  expect(copies()).toHaveLength(0);
});

it("a fast throw takes 4.3 × distance left / speed on --ease-out, to 1.25 card widths", () => {
  const { card } = setup({ axes: "x" });
  box(card, { left: 20, top: 100, width: 300, height: 400 });
  drag(card, [
    [0, 0],
    [30, 0],
    [60, 0],
    [100, 0],
  ]);
  const copy = copies()[0]!;
  // 100 px in 48 ms: 2.083 px/ms; 275 px left of 375
  expect(lastAnimate(copy).timing.duration).toBeCloseTo((4.3 * 275) / (100 / 48), 5);
  expect(lastAnimate(copy).timing.easing).toBe(MOTION.easeOut);
  expect(lastAnimate(copy).keyframes[2]!.transform).toBe("translate(375px, 0px) rotate(12.5deg)");
});

it("a flick of 28 px the way the finger goes answers", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  drag(card, [
    [0, 0],
    [0, -14],
    [0, -30],
  ]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("up", "swipe");
});

it("Review's copy goes on its host at the card's box", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const { card } = setup({ axes: "xy", copyHost: () => host });
  box(card, { left: 24, top: 180, width: 320, height: 420 });
  drag(
    card,
    [
      [0, 0],
      [0, 50],
      [0, 100],
    ],
    "touch",
    { holdMs: 150 },
  );
  const copy = host.lastElementChild as HTMLElement;
  expect(copy).toHaveClass("k-swipe-copy");
  expect(card.nextElementSibling).toBeNull();
  expect(copy.style).toMatchObject({
    position: "fixed",
    left: "24px",
    top: "180px",
    width: "320px",
  });
  // down: 40 px past the screen's edge, from the card's top
  expect(lastAnimate(copy).keyframes[2]!.transform).toBe(
    `translate(0px, ${window.innerHeight - 180 + 40}px) rotate(0deg)`,
  );
});

it("a second swipe during a flight answers the next card and lands the first copy", () => {
  const { card, onDecide } = setup({ axes: "x" });
  const swipe = () =>
    drag(
      card,
      [
        [0, 0],
        [-60, 0],
        [-120, 0],
      ],
      "touch",
    );
  swipe();
  const first = copies()[0]!;
  wait(18);
  swipe();
  expect(onDecide).toHaveBeenCalledTimes(2);
  expect(onDecide).toHaveBeenLastCalledWith("left", "swipe");
  expect(copies()).toHaveLength(1);
  expect(first.isConnected).toBe(false);
});

it("three fast keys give three answers and throw nothing", () => {
  const { onDecide } = setup({ axes: "xy" });
  act(() => {
    hook.decide("right", "key");
    hook.decide("right", "key");
    hook.decide("up", "key");
  });
  expect(onDecide.mock.calls).toEqual([
    ["right", "key"],
    ["right", "key"],
    ["up", "key"],
  ]);
  expect(copies()).toHaveLength(0);
  expect(played).toHaveLength(0);
});

it("a key during a flight lands the copy and answers", () => {
  const { onDecide } = setup({ axes: "x" });
  act(() => hook.decide("left", "button"));
  expect(copies()).toHaveLength(1);
  act(() => hook.decide("right", "key"));
  expect(copies()).toHaveLength(0);
  expect(onDecide).toHaveBeenCalledTimes(2);
});

it("a key while the card is off leaves the flying copy alone", () => {
  const { onDecide, rerender } = setup({ axes: "x" });
  act(() => hook.decide("left", "button"));
  expect(copies()).toHaveLength(1);
  // The answer is being saved: the screen turns the card off, and a key comes.
  rerender({ axes: "x", enabled: false });
  act(() => hook.decide("right", "key"));
  expect(copies()).toHaveLength(1);
  expect(onDecide).toHaveBeenCalledOnce();
  wait(200);
  expect(copies()).toHaveLength(0);
});

it("the copy flies without the attributes named in copyStrip; the card keeps them", () => {
  const { card } = setup({ axes: "x", copyStrip: ["data-enter", "data-swipe"] });
  card.setAttribute("data-enter", "");
  card.setAttribute("data-swipe", "right");
  card.setAttribute("data-other", "kept");
  act(() => hook.decide("right", "button"));
  const copy = copies()[0]!;
  expect(copy).not.toHaveAttribute("data-enter");
  expect(copy).not.toHaveAttribute("data-swipe");
  expect(copy).toHaveAttribute("data-other", "kept");
  expect(card).toHaveAttribute("data-enter");
  expect(card).toHaveAttribute("data-swipe", "right");
});

it("the sort card names the side it leans to from 20 px, for its label", () => {
  const { card } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [20, 0],
    ],
    "mouse",
    { end: null },
  );
  expect(card).not.toHaveAttribute("data-lean");
  fire(card, "pointerMove", [21, 0], "mouse");
  expect(card).toHaveAttribute("data-lean", "right");
  fire(card, "pointerMove", [-30, 0], "mouse");
  expect(card).toHaveAttribute("data-lean", "left");
  fire(card, "pointerMove", [100, 0], "mouse");
  fire(card, "pointerUp", [100, 0], "mouse");
  // The copy keeps its label; the card at rest has none.
  expect(copies()[0]).toHaveAttribute("data-lean", "right");
  expect(card).not.toHaveAttribute("data-lean");
});

it("Review's card names no side: its colored edge comes from `leaning`", () => {
  const { card } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [60, 0],
    ],
    "mouse",
    { end: null },
  );
  expect(card).not.toHaveAttribute("data-lean");
});

it("the sort card takes a press at the zone's top edge: it has no swipe down", () => {
  const { card } = setup({ axes: "x" });
  for (const kind of ["pointerDown", "pointerMove"] as const) {
    const ev = createEvent[kind](card, {
      pointerId: 1,
      pointerType: "touch",
      clientX: kind === "pointerDown" ? 100 : 160,
      clientY: 10,
    });
    act(() => void fireEvent(card, ev));
  }
  expect(at(card)).toEqual(placed(60, 0, 2));
});

it("a button's copy on the sort card shows its label in full", () => {
  const { card } = setup({ axes: "x" });
  act(() => hook.decide("left", "button"));
  const copy = copies()[0] as HTMLElement;
  expect(copy).toHaveAttribute("data-lean", "left");
  expect(copy.style.getPropertyValue("--lean")).toBe("1");
  expect(card).not.toHaveAttribute("data-lean");
  expect(card.style.getPropertyValue("--lean")).toBe("");
  act(() => hook.decide("right", "button"));
  expect(copies()[0]).toHaveAttribute("data-lean", "right");
});

it("a button's copy on Review names no side", () => {
  setup({ axes: "xy" });
  act(() => hook.decide("up", "button"));
  expect(copies()[0]).not.toHaveAttribute("data-lean");
});

it("the copy keeps the card's scroll, so a scrolled card flies as it was", () => {
  const { card } = setup({ axes: "x" });
  const set = vi.spyOn(Element.prototype, "scrollTop", "set");
  Object.defineProperty(card, "scrollTop", { configurable: true, get: () => 120 });
  act(() => hook.decide("right", "button"));
  const copy = copies()[0]!;
  expect(set.mock.contexts).toContain(copy);
  expect(set.mock.calls[set.mock.contexts.indexOf(copy)]).toEqual([120]);
  set.mockRestore();
});

it("a button throws in 200 ms on --ease-out", () => {
  const { card, onDecide } = setup({ axes: "x" });
  box(card, { left: 0, top: 100, width: 300, height: 400 });
  act(() => hook.decide("left", "button"));
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("left", "button");
  const copy = copies()[0]!;
  expect(lastAnimate(copy).timing).toMatchObject({ duration: 200, easing: MOTION.easeOut });
  expect(lastAnimate(copy).keyframes[0]!.transform).toBe("none");
  expect(lastAnimate(copy).keyframes[2]!.transform).toBe("translate(-375px, 0px) rotate(-12.5deg)");
  wait(200);
  expect(copies()).toHaveLength(0);
});

it("a disabled card does not move or answer", () => {
  const { card, onDecide } = setup({ axes: "x", enabled: false });
  drag(card, [
    [0, 0],
    [120, 0],
  ]);
  act(() => hook.decide("left", "button"));
  expect(card.style.transform).toBe("");
  expect(onDecide).not.toHaveBeenCalled();
});

it("a short drag springs back on the card spring with the release speed, one spring per axis", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [12, 10],
      [25, 20],
    ],
    "mouse",
  );
  expect(onDecide).not.toHaveBeenCalled();
  // 25 px and 20 px in 32 ms, in px/s
  expect(springs.map((s) => [s.from, s.to, s.opts.velocity])).toEqual([
    [25, 0, (25 / 32) * 1000],
    [20, 0, (20 / 32) * 1000],
  ]);
  for (const s of springs) expect(s.opts).toMatchObject(MOTION.spring.card);
  act(() => springs[0]!.opts.onUpdate(15));
  expect(at(card)).toEqual(placed(15, 20, 0.5));
  settleSprings();
  expect(card.style.transform).toBe("");
});

it("a press on a card springing back takes it at once, with no threshold", () => {
  const { card } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [12, 10],
      [25, 20],
    ],
    "mouse",
  );
  act(() => {
    springs[0]!.opts.onUpdate(15);
    springs[1]!.opts.onUpdate(8);
  });
  fire(card, "pointerDown", [40, 40], "mouse");
  for (const s of springs) expect(s.stop).toHaveBeenCalledOnce();
  fire(card, "pointerMove", [43, 40], "mouse");
  expect(at(card)).toEqual(placed(18, 8, 0.6));
});

it("a caught card let go without a move springs back and is no tap, as in proto.js", () => {
  const { card, onTap, onDecide } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [12, 10],
      [25, 20],
    ],
    "mouse",
  );
  act(() => springs[0]!.opts.onUpdate(15));
  fire(card, "pointerDown", [40, 40], "mouse");
  fire(card, "pointerUp", [40, 40], "mouse");
  expect(onTap).not.toHaveBeenCalled();
  expect(onDecide).not.toHaveBeenCalled();
  expect(springs.slice(2).map((s) => [s.from, s.to])).toEqual([
    [15, 0],
    [20, 0],
  ]);
});

it("the next card rises in 200 ms on --ease-out from 0.96 and 8 px lower", () => {
  const { card } = setup({ axes: "x" });
  act(() => hook.rise());
  expect(parse(card.style.transform)).toEqual({ x: 0, y: 8, rotate: 0, scale: 0.96 });
  expect(card.style.opacity).toBe("");
  wait(96);
  // --ease-out at 96 / 200 is 0.95995
  const mid = parse(card.style.transform);
  expect(mid.scale).toBeCloseTo(0.96 + 0.04 * 0.95995, 4);
  expect(mid.y).toBeCloseTo(8 * (1 - 0.95995), 2);
  expect(card.style.opacity).toBe("");
  wait(104);
  expect(card.style.transform).toBe("");
});

it("settle() ends a running rise at once: a card that comes back is simply there", () => {
  const { card } = setup({ axes: "xy", riseOpacity: true });
  act(() => hook.rise());
  wait(48);
  expect(card.style.transform).toMatch(/scale\(/);
  act(() => hook.settle());
  expect(card.style.transform).toBe("");
  expect(card.style.opacity).toBe("");
  // No frame or timer of the rise is left to draw it again.
  expect(vi.getTimerCount()).toBe(0);
});

it("Review's card also rises from opacity 0.6", () => {
  const { card } = setup({ axes: "xy", riseOpacity: true });
  act(() => hook.rise());
  expect(card.style.opacity).toBe("0.6");
  wait(96);
  expect(+card.style.opacity).toBeCloseTo(0.6 + 0.4 * 0.95995, 2);
  wait(104);
  expect(card.style.opacity).toBe("");
  expect(card.style.transform).toBe("");
});

it("a grab during the rise takes the card and the rise finishes under the finger", () => {
  const { card } = setup({ axes: "xy" });
  act(() => hook.rise());
  wait(100);
  fire(card, "pointerDown", [0, 0]);
  fire(card, "pointerMove", [20, 0]);
  const t = parse(card.style.transform);
  expect(t.x).toBe(20);
  expect(t.y).toBeGreaterThan(0);
  expect(t.scale).toBeLessThan(1);
  wait(100);
  expect(at(card)).toEqual(placed(20, 0, 0.67));
});

it("pointercancel springs the card back and decides nothing", () => {
  const { card, onDecide } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [50, 0],
      [100, 0],
    ],
    "touch",
    { end: "pointerCancel" },
  );
  expect(onDecide).not.toHaveBeenCalled();
  expect(springs.map((s) => [s.from, s.to, s.opts.velocity])).toEqual([[100, 0, 0]]);
});

it("a lost pointer capture on the zone springs the card back too", () => {
  const { card, zone, onDecide } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [100, 0],
    ],
    "touch",
    { end: null },
  );
  act(() => void fireEvent.lostPointerCapture(zone, { pointerId: 1 }));
  expect(onDecide).not.toHaveBeenCalled();
  expect(springs.map((s) => s.to)).toEqual([0]);
});

it("the card losing a finger's own capture to the zone does not end the drag", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [0, 30],
    ],
    "touch",
    { end: null },
  );
  // A browser captures a touch to the element it starts on; the zone taking the capture fires
  // lostpointercapture on the card, and it bubbles to the zone's handler.
  act(() => void fireEvent.lostPointerCapture(card, { pointerId: 1 }));
  expect(springs).toHaveLength(0);
  wait(16);
  fire(card, "pointerMove", [0, 150]);
  wait(16);
  fire(card, "pointerUp", [0, 150]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("down", "swipe");
});

it("a second finger is ignored while the first is down", () => {
  const { card, onDecide, onTap } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [30, 0],
    ],
    "touch",
    { end: null },
  );
  drag(
    card,
    [
      [200, 0],
      [0, 200],
    ],
    "touch",
    { id: 2 },
  );
  expect(at(card)).toEqual(placed(30, 0, 1));
  expect(onDecide).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
  fire(card, "pointerMove", [40, 0]);
  expect(at(card)).toEqual(placed(40, 0, 1.33));
});

it("reduced motion: the copy fades where it was let go and goes even without an animation end", () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  const { card, onDecide } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [50, 0],
    ],
    "touch",
    { end: null },
  );
  // a drag still follows the finger
  expect(at(card)).toEqual(placed(50, 0, 1.67));
  fire(card, "pointerMove", [100, 0]);
  fire(card, "pointerUp", [100, 0]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
  const copy = copies()[0] as HTMLElement;
  expect(parse(copy.style.transform)).toEqual(placed(100, 0, 3.33));
  expect(lastAnimate(copy).keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  expect(lastAnimate(copy).timing).toMatchObject({ duration: 150 });
  wait(150);
  expect(copies()).toHaveLength(0);
});

it("reduced motion: a short drag lands at once", () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  const { card } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [20, 10],
    ],
    "mouse",
    { holdMs: 150 },
  );
  expect(card.style.transform).toBe("");
  expect(springs).toHaveLength(0);
});

it("reduced motion: the next card fades in where it rests, with no rise", () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  const { card } = setup({ axes: "xy", riseOpacity: true });
  act(() => hook.rise());
  expect(card.style.transform).toBe("");
  expect(card.style.opacity).toBe("");
  expect(lastAnimate(card).keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(lastAnimate(card).timing).toMatchObject({ duration: 150 });
});

it("reduced motion: a button's copy fades too", () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  setup({ axes: "x" });
  act(() => hook.decide("left", "button"));
  const copy = copies()[0]!;
  expect(lastAnimate(copy).keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
});

it("the screen's own Movement setting off moves like reduced motion", () => {
  const { card } = setup({ axes: "x", motion: false });
  act(() => hook.rise());
  expect(card.style.transform).toBe("");
  act(() => hook.decide("right", "button"));
  expect(lastAnimate(copies()[0]!).keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
});

it("leaving the screen during a flight removes the copy and answers nothing more", () => {
  // The copy on a host outside the screen outlives it unless the hook removes it.
  const { card, onDecide, unmount } = setup({ axes: "x", copyHost: () => document.body });
  drag(
    card,
    [
      [0, 0],
      [60, 0],
      [120, 0],
    ],
    "touch",
    { holdMs: 150 },
  );
  expect(copies()).toHaveLength(1);
  // a rise and a spring back are under way too
  act(() => hook.rise());
  drag(
    card,
    [
      [0, 0],
      [20, 0],
    ],
    "mouse",
  );
  expect(springs).toHaveLength(1);
  const drawn = card.style.transform;
  unmount();
  expect(onDecide).toHaveBeenCalledTimes(1);
  expect(copies()).toHaveLength(0);
  expect(springs[0]!.stop).toHaveBeenCalledOnce();
  // no copy timer, rise frame or rise timer is left to run
  expect(vi.getTimerCount()).toBe(0);
  wait(1000);
  expect(card.style.transform).toBe(drawn);
  expect(onDecide).toHaveBeenCalledTimes(1);
});

it("the thrown copy keeps the lean and the rise it had when let go", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const { card } = setup({ axes: "x", riseOpacity: true, copyHost: () => host });
  act(() => hook.rise());
  wait(48);
  drag(card, [
    [0, 0],
    [50, 0],
    [95, 0],
  ]);
  const copy = copies()[0] as HTMLElement;
  expect(copy.style.getPropertyValue("--lean")).toBe("1");
  expect(+copy.style.opacity).toBeGreaterThan(0.6);
  expect(+copy.style.opacity).toBeLessThan(1);
  expect(card.style.getPropertyValue("--lean")).toBe("");
  expect(card.style.opacity).toBe("");
});

it("the lean names the answer at 45 px and the label grows from 20 to 90 px", () => {
  const { card } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [20, 0],
    ],
    "mouse",
    { end: null },
  );
  expect([hook.leaning, hook.lean]).toEqual([null, 0]);
  fire(card, "pointerMove", [44, 0], "mouse");
  expect(hook.leaning).toBeNull();
  fire(card, "pointerMove", [45, 0], "mouse");
  expect(hook.leaning).toBe("right");
  fire(card, "pointerMove", [55, 0], "mouse");
  expect(hook.lean).toBe(0.5);
  expect(card.style.getPropertyValue("--lean")).toBe("0.5");
  fire(card, "pointerMove", [-90, 0], "mouse");
  expect([hook.leaning, hook.lean]).toEqual(["left", 1]);
  fire(card, "pointerMove", [-200, 0], "mouse");
  expect(hook.lean).toBe(1);
});

it("Review's lean goes by the larger axis", () => {
  const { card } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [20, -50],
    ],
    "mouse",
    { end: null },
  );
  expect(hook.leaning).toBe("up");
});

it("Review's card renders only when the answer it would give changes, not with the lean", () => {
  let renders = 0;
  function Counting() {
    renders++;
    const card = useRef<HTMLDivElement>(null);
    hook = useSwipeCard({ card, axes: "xy", enabled: true, onDecide: () => {} });
    return (
      <div {...hook.handlers}>
        <div ref={card} data-testid="card" />
      </div>
    );
  }
  const r = render(<Counting />);
  const card = r.getByTestId("card");
  fire(card, "pointerDown", [0, 0], "mouse");
  const before = renders;
  for (let i = 1; i <= 10; i++) {
    wait(16);
    fire(card, "pointerMove", [i * 10, 0], "mouse");
  }
  expect(hook.leaning).toBe("right");
  expect(hook.lean).toBe(0);
  expect(card.style.getPropertyValue("--lean")).toBe("1");
  // One render, when "right" is named at 45 px.
  expect(renders - before).toBe(1);
});

/** A plain click: a press and a release in one place. */
function click(el: Element, at: [number, number], type = "mouse") {
  fire(el, "pointerDown", at, type);
  fire(el, "pointerUp", at, type);
}
/** A drag past 90 px, still held. */
const held = (el: Element, type = "mouse", o: Init = {}) =>
  drag(
    el,
    [
      [0, 0],
      [60, 0],
      [130, 0],
    ],
    type,
    { ...o, end: null },
  );
const onWindow = (kind: string) => act(() => void window.dispatchEvent(new Event(kind)));

for (const type of ["mouse", "pen"]) {
  it(`a ${type} released where the card never heard it: the card stays and the next click answers nothing`, () => {
    const { card, onDecide, onTap } = setup({ axes: "xy" });
    fire(card, "pointerDown", [0, 0], type);
    fire(card, "pointerMove", [130, 0], type, { buttons: 0 });
    expect(card.style.transform).toBe("");
    click(card, [130, 0], type);
    expect(onDecide).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
  });

  it(`a ${type} drag whose release was lost springs back, and a click on the way answers nothing`, () => {
    const { card, onDecide } = setup({ axes: "xy" });
    held(card, type);
    fire(card, "pointerMove", [140, 0], type, { buttons: 0 });
    expect(springs.map((s) => [s.from, s.to, s.opts.velocity])).toEqual([[130, 0, 0]]);
    act(() => springs[0]!.opts.onUpdate(110));
    click(card, [110, 0], type);
    expect(onDecide).not.toHaveBeenCalled();
    expect(card.style.transform).toBe("");
  });

  it.each([
    ["the right button", 2, 2],
    ["the middle button", 1, 4],
  ])(`a drag with %s of a ${type} moves and answers nothing`, (_, button, buttons) => {
    const { card, onDecide } = setup({ axes: "xy" });
    held(card, type, { button, buttons });
    expect(card.style.transform).toBe("");
    fire(card, "pointerUp", [130, 0], type, { button });
    expect(onDecide).not.toHaveBeenCalled();
  });
}

it("a release outside the zone ends the press", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  fire(card, "pointerDown", [0, 0], "mouse");
  fire(document.body, "pointerUp", [-9, 0], "mouse");
  fire(card, "pointerMove", [130, 0], "mouse");
  expect(card.style.transform).toBe("");
  fire(card, "pointerUp", [130, 0], "mouse");
  expect(onDecide).not.toHaveBeenCalled();
});

it("a new first press takes over from one whose end was lost, from the card's rest", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  held(card);
  // Nothing was heard since: the card still leans at 130 px.
  click(card, [130, 0]);
  expect(onDecide).not.toHaveBeenCalled();
  expect(card.style.transform).toBe("");
  held(card);
  drag(card, [
    [0, 0],
    [20, 0],
  ]);
  expect(onDecide).not.toHaveBeenCalled();
  drag(
    card,
    [
      [0, 0],
      [60, 0],
      [130, 0],
    ],
    "mouse",
  );
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
});

it("a finger whose end was lost gives way to the next first finger", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  held(card, "touch");
  const next = { id: 7, isPrimary: true };
  fire(card, "pointerDown", [0, 0], "touch", next);
  expect(card.style.transform).toBe("");
  fire(card, "pointerMove", [100, 0], "touch", next);
  fire(card, "pointerUp", [100, 0], "touch", next);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
});

it.each(["contextmenu", "blur"])("a mouse drag ends with no answer on %s", (kind) => {
  const { card, onDecide } = setup({ axes: "xy" });
  held(card);
  onWindow(kind);
  expect(springs.map((s) => [s.from, s.to])).toEqual([[130, 0]]);
  fire(card, "pointerUp", [130, 0], "mouse");
  click(card, [130, 0]);
  expect(onDecide).not.toHaveBeenCalled();
});

it.each(["contextmenu", "blur"])("a finger's drag goes on through %s", (kind) => {
  const { card, onDecide } = setup({ axes: "xy" });
  held(card, "touch");
  onWindow(kind);
  expect(at(card).x).toBe(130);
  fire(card, "pointerUp", [130, 0]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
});

it("a finger's moves count whatever `buttons` says", () => {
  const { card, onDecide } = setup({ axes: "xy" });
  held(card, "touch", { buttons: 0 });
  fire(card, "pointerUp", [130, 0]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
});

it.each(["mouse", "touch"])("a %s drag ends when the card is disabled in the middle", (type) => {
  const { card, onDecide, rerender } = setup({ axes: "xy" });
  held(card, type);
  rerender({ axes: "xy", enabled: false });
  expect(springs.map((s) => [s.from, s.to])).toEqual([[130, 0]]);
  // On again before the release: that press is over all the same.
  rerender({ axes: "xy", enabled: true });
  fire(card, "pointerUp", [130, 0], type);
  // A short drag right after starts from the card's rest.
  drag(
    card,
    [
      [0, 0],
      [18, 0],
    ],
    type,
    { holdMs: 150 },
  );
  expect(onDecide).not.toHaveBeenCalled();
});

it("settle() ends a drag too: the card that comes back does not take the last card's swipe", () => {
  const { card, onDecide } = setup({ axes: "x" });
  held(card);
  act(() => hook.settle());
  expect(card.style.transform).toBe("");
  fire(card, "pointerUp", [130, 0], "mouse");
  expect(onDecide).not.toHaveBeenCalled();
});

it("settle() ends a spring back", () => {
  const { card } = setup({ axes: "x" });
  drag(
    card,
    [
      [0, 0],
      [30, 0],
    ],
    "mouse",
    { holdMs: 150 },
  );
  expect(springs).toHaveLength(1);
  act(() => hook.settle());
  expect(springs[0]!.stop).toHaveBeenCalledOnce();
  expect(card.style.transform).toBe("");
});

it("leaving the screen takes the window's listeners along", () => {
  const { card, unmount } = setup({ axes: "x" });
  held(card);
  unmount();
  onWindow("blur");
  expect(springs).toHaveLength(0);
});

/** A press that lands while the last answer is being saved, and what it does before that ends. */
function early(type = "touch") {
  const r = setup({ axes: "xy", enabled: false });
  fire(r.card, "pointerDown", [0, 0], type);
  wait(16);
  fire(r.card, "pointerMove", [40, 0], type);
  expect(r.card.style.transform).toBe("");
  return { ...r, enable: () => r.rerender({ axes: "xy", enabled: true }) };
}

it("a press that lands while disabled is followed from the finger's place once enabled", () => {
  const { card, onDecide, enable } = early();
  enable();
  expect(card.style.transform).toBe("");
  wait(16);
  fire(card, "pointerMove", [55, 0]);
  // 15 px since then: not a drag yet.
  expect(card.style.transform).toBe("");
  fire(card, "pointerMove", [140, 0]);
  expect(at(card)).toEqual(placed(100, 0, 3.33));
  fire(card, "pointerUp", [140, 0]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
});

it("what a finger did while disabled does not count toward an answer or a tap", () => {
  const { card, onDecide, onTap, enable } = early();
  fire(card, "pointerMove", [150, 0]);
  enable();
  wait(200);
  fire(card, "pointerMove", [170, 0]);
  wait(200);
  fire(card, "pointerUp", [170, 0]);
  expect(springs.map((s) => [s.from, s.to])).toEqual([[20, 0]]);
  expect(onDecide).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
});

it.each([
  ["let go", "touch", (c: Element) => fire(c, "pointerUp", [40, 0])],
  ["let go outside", "touch", () => fire(document.body, "pointerUp", [40, 0])],
  ["cancelled", "touch", (c: Element) => fire(c, "pointerCancel", [40, 0])],
  ["lost", "mouse", (c: Element) => fire(c, "pointerMove", [60, 0], "mouse", { buttons: 0 })],
  ["cut by a menu", "mouse", () => onWindow("contextmenu")],
  ["cut by a blur", "mouse", () => onWindow("blur")],
])("a press that is %s while disabled never answers", (_, type, end) => {
  const { card, onDecide, enable } = early(type);
  end(card);
  enable();
  fire(card, "pointerMove", [200, 0], type);
  expect(card.style.transform).toBe("");
  fire(card, "pointerUp", [200, 0], type);
  expect(onDecide).not.toHaveBeenCalled();
});

it("a kept press passes on to the card that is there when the finger moves", () => {
  const { card, onDecide, enable } = early();
  enable();
  // The card changes before the finger has moved again.
  act(() => hook.settle());
  wait(16);
  fire(card, "pointerMove", [160, 0]);
  fire(card, "pointerUp", [160, 0]);
  expect(onDecide).toHaveBeenCalledExactlyOnceWith("right", "swipe");
});

it("a press beside a card on its way back starts from where the card is by then", async () => {
  const { card, zone, onDecide } = setup({ axes: "xy" });
  drag(
    card,
    [
      [0, 0],
      [60, 0],
    ],
    "mouse",
    { holdMs: 150 },
  );
  fire(zone, "pointerDown", [0, 200], "mouse");
  settleSprings();
  await act(async () => {});
  expect(card.style.transform).toBe("");
  fire(zone, "pointerMove", [40, 200], "mouse");
  expect(at(card).x).toBe(40);
  wait(150);
  fire(zone, "pointerUp", [40, 200], "mouse");
  expect(onDecide).not.toHaveBeenCalled();
});
