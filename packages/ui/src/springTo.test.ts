import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MOTION } from "./motion.js";
import { springTo } from "./springTo.js";
import { mockMatchMedia } from "./test-fixtures.js";

type Opts = {
  velocity: number;
  onUpdate(v: number): void;
  onComplete(): void;
} & Record<string, unknown>;
const runs = vi.hoisted(
  () => [] as { from: number; to: number; opts: Opts; stop: ReturnType<typeof vi.fn> }[],
);
vi.mock("motion", () => ({
  animate: (from: number, to: number, opts: Opts) => {
    const run = { from, to, opts, stop: vi.fn() };
    runs.push(run);
    return { stop: run.stop, finished: new Promise(() => {}) };
  },
}));

let el: HTMLElement;
beforeEach(() => {
  runs.length = 0;
  el = document.createElement("div");
});
afterEach(() => vi.unstubAllGlobals());

it("springs each value on the named spring, with the speed in px/s, and draws it on the element", async () => {
  el.style.transform = "translate(40px, -20px)";
  const s = springTo(el, { x: 0, y: 0 }, "card", { x: 900, y: -300 });
  expect(runs.map((r) => [r.from, r.to, r.opts.velocity])).toEqual([
    [40, 0, 900],
    [-20, 0, -300],
  ]);
  for (const r of runs) expect(r.opts).toMatchObject(MOTION.spring.card);
  runs[0]!.opts.onUpdate(12);
  expect(el.style.transform).toBe("translate(12px, -20px)");
  let done = false;
  void s.finished.then(() => (done = true));
  runs[0]!.opts.onUpdate(0);
  runs[0]!.opts.onComplete();
  await Promise.resolve();
  expect(done).toBe(false);
  runs[1]!.opts.onUpdate(0);
  runs[1]!.opts.onComplete();
  await s.finished;
  expect(el.style.transform).toBe("");
});

it("a stop leaves it where it is and says where that is", () => {
  el.style.transform = "translate(0px, 300px)";
  const s = springTo(el, { y: 0 }, "sheet", { y: -500 });
  expect(runs).toHaveLength(1);
  expect(runs[0]!.opts).toMatchObject(MOTION.spring.sheet);
  runs[0]!.opts.onUpdate(120);
  expect(s.stop()).toEqual({ x: 0, y: 120 });
  expect(runs[0]!.stop).toHaveBeenCalledOnce();
  expect(el.style.transform).toBe("translate(0px, 120px)");
});

it("springs scale and opacity without a speed, and a value already there is not animated", () => {
  el.style.transform = "translate(0px, 8px) scale(0.96)";
  el.style.opacity = "0.6";
  springTo(el, { y: 0, scale: 1, opacity: 1, x: 0 }, "pop", { x: 50 });
  expect(runs.map((r) => [r.from, r.to, r.opts.velocity])).toEqual([
    [0, 0, 50],
    [8, 0, 0],
    [0.96, 1, 0],
    [0.6, 1, 0],
  ]);
  runs[2]!.opts.onUpdate(0.98);
  runs[3]!.opts.onUpdate(0.8);
  expect(el.style.transform).toBe("translate(0px, 8px) scale(0.98)");
  expect(el.style.opacity).toBe("0.8");
});

it("starts from a given place and draws through a given function", () => {
  const draw = vi.fn();
  springTo(el, { x: 0 }, "card", { x: 100 }, { from: { x: 30, y: 5 }, draw });
  expect(runs[0]!.from).toBe(30);
  runs[0]!.opts.onUpdate(10);
  expect(draw).toHaveBeenLastCalledWith({ x: 10, y: 5, scale: 1, opacity: 1 });
  expect(el.style.transform).toBe("");
});

it("reduced motion: it sets the end at once and resolves", async () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  el.style.transform = "translate(40px, 10px)";
  const s = springTo(el, { x: 0, y: 0 }, "card", { x: 900 });
  expect(runs).toHaveLength(0);
  expect(el.style.transform).toBe("");
  await s.finished;
  expect(s.stop()).toEqual({ x: 0, y: 0 });
});
