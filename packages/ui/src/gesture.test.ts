import { describe, expect, it } from "vitest";
import {
  createTracker,
  decideSwipe,
  directionOf,
  GESTURE,
  isDrag,
  pullPast,
  rubber,
  sheetRelease,
  throwEasing,
  throwEnd,
  throwMs,
  tiltDeg,
} from "./gesture.js";
import { MOTION } from "./motion.js";

describe("gesture", () => {
  it("gives the decided values", () => {
    expect(GESTURE).toEqual({
      dragMouse: 10,
      dragTouch: 16,
      decides: 90,
      flickMin: 28,
      flickSpeed: 0.45,
      tiltPer: 30,
      axisLock: 10,
      backZone: 20,
      speedWindow: 90,
      stillMs: 100,
      leanAt: 45,
      labelFrom: 20,
      stillATap: 24,
      sheetAhead: 150,
      sheetCloseSpeed: 0.9,
      sheetCloseAt: 0.45,
      pullShare: 1 / 3,
      pullMax: 140,
      armMs: 100,
    });
  });
  it("a press becomes a drag at 16 px with a finger and 10 px otherwise", () => {
    expect([
      isDrag(9, 0, "mouse"),
      isDrag(6, 8, "mouse"),
      isDrag(15, 0, "touch"),
      isDrag(16, 0, "touch"),
      isDrag(10, 0, "pen"),
    ]).toEqual([false, true, false, true, true]);
  });
  it("speed is measured up to the release and is 0 after more than 100 ms still", () => {
    const t = createTracker();
    // slow (0.1 px/ms) until 50 ms, then 1 px/ms until 200 ms
    for (let ms = 0; ms <= 200; ms += 10) t.add(ms < 50 ? ms * 0.1 : 5 + (ms - 50), 0, ms);
    expect(t.velocity(200).vx).toBeCloseTo(1, 5);
    expect(t.velocity(299).vx).toBeCloseTo(10 / 109, 5); // a finger that slowed hands over a slower speed
    expect(t.velocity(300).vx).toBeCloseTo(10 / 110, 5);
    expect(t.velocity(301)).toEqual({ vx: 0, vy: 0, speed: 0 });
  });
  it("the tracker gives no speed with one point or after a reset", () => {
    const t = createTracker();
    t.add(0, 0, 0);
    expect(t.velocity(10)).toEqual({ vx: 0, vy: 0, speed: 0 });
    t.add(30, 40, 10);
    expect(t.velocity(10)).toEqual({ vx: 3, vy: 4, speed: 5 });
    t.reset();
    expect(t.velocity(10)).toEqual({ vx: 0, vy: 0, speed: 0 });
  });
  it("the tracker keeps the sign, so a pull back reads as going back", () => {
    const t = createTracker();
    t.add(70, 0, 0);
    t.add(50, -10, 20);
    expect(t.velocity(20)).toEqual({ vx: -1, vy: -0.5, speed: Math.hypot(1, 0.5) });
  });
  it("the direction is the larger axis at the given distance", () => {
    expect(directionOf(-90, 10, 90, "xy")).toBe("left");
    expect(directionOf(10, 95, 90, "xy")).toBe("down");
    expect(directionOf(50, 50, 10, "xy")).toBeNull();
    expect(directionOf(10, 95, 90, "x")).toBeNull();
    expect(directionOf(0, 0, 0, "xy")).toBeNull();
  });
  it("a swipe decides at 90 px or by a flick the way the finger goes", () => {
    const still = { vx: 0, vy: 0, speed: 0 };
    expect(decideSwipe(90, 0, still, "x")).toBe("right");
    expect(decideSwipe(-89, 0, still, "x")).toBeNull();
    expect(decideSwipe(28, 0, { vx: 0.45, vy: 0, speed: 0.45 }, "x")).toBe("right");
    expect(decideSwipe(30, 0, { vx: -0.5, vy: 0, speed: 0.5 }, "x")).toBeNull();
    expect(decideSwipe(27, 0, { vx: 2, vy: 0, speed: 2 }, "x")).toBeNull();
    // Moving, but slower than a flick.
    expect(decideSwipe(40, 0, { vx: 0.44, vy: 0, speed: 0.44 }, "x")).toBeNull();
    expect(decideSwipe(10, -95, still, "xy")).toBe("up");
    expect(decideSwipe(0, 120, still, "x")).toBeNull();
  });
  it("an xy flick goes by the full speed and the way the finger goes", () => {
    expect(decideSwipe(5, -30, { vx: 0, vy: -0.5, speed: 0.5 }, "xy")).toBe("up");
    expect(decideSwipe(5, -30, { vx: 0.5, vy: 0, speed: 0.5 }, "xy")).toBeNull();
  });
  it("the tilt is one degree per 30 px, with two decimals", () => {
    expect([tiltDeg(60), tiltDeg(-20), tiltDeg(0)]).toEqual([2, -0.67, 0]);
  });
  it("a throw takes 4.3 × distance / speed, between 200 and 700 ms", () => {
    expect([throwMs(300, 2), throwMs(300, 10), throwMs(300, 0.5), throwMs(300, 0)]).toEqual([
      645, 200, 700, 700,
    ]);
    expect(throwEasing(300, 2)).toBe(MOTION.easeOut);
    expect(throwEasing(300, 0.5)).toBe("cubic-bezier(0.25, 0.2917, 0.4, 1)");
    expect(throwEasing(300, 0.05)).toBe("cubic-bezier(0.25, 0.1250, 0.4, 1)");
  });
  it("where a throw ends, and how far it has to go", () => {
    const card = { width: 300, height: 400, top: 200 },
      vp = { height: 915 };
    expect(throwEnd("right", { x: 100, y: 0 }, card, vp, "x")).toEqual({
      x: 375,
      y: 0,
      rotate: 12.5,
      distance: 275,
    });
    const rv = throwEnd("right", { x: 100, y: 20 }, card, vp, "xy");
    expect([rv.x, rv.y, rv.rotate]).toEqual([375, 42.5, 12.5]);
    expect(rv.distance).toBeCloseTo(Math.hypot(275, 22.5), 5);
    expect(throwEnd("up", { x: 60, y: -100 }, card, vp, "xy")).toMatchObject({
      x: 30,
      y: -640,
      rotate: 1,
    });
    expect(throwEnd("down", { x: 0, y: 100 }, card, vp, "xy").y).toBe(755);
  });
  it("a let-go sheet follows proto.js", () => {
    const rests = { full: 0, peek: 400, closed: 800 };
    expect(sheetRelease({ y: 380, v: 0, rests })).toBe("peek");
    expect(sheetRelease({ y: 150, v: 0, rests })).toBe("full");
    expect(sheetRelease({ y: 400, v: -0.6, rests })).toBe("peek"); // no flick-up rule: 310 is below the midpoint
    expect(sheetRelease({ y: 100, v: -1, rests })).toBe("full");
    expect(sheetRelease({ y: 300, v: 1, rests })).toBe("peek"); // not past the peek yet
    expect(sheetRelease({ y: 420, v: 1, rests })).toBe("closed"); // past the peek and flicking
    expect(sheetRelease({ y: 200, v: 1, rests })).toBe("peek"); // a flick down from near full goes to the peek
    expect(sheetRelease({ y: 560, v: 0.2, rests })).toBe("closed");
    // no peek: full stands in for the peek and the result is reported as "full"
    expect(sheetRelease({ y: 300, v: 0.2, rests: { full: 0, closed: 800 } })).toBe("full");
    expect(sheetRelease({ y: 100, v: 1, rests: { full: 0, closed: 800 } })).toBe("closed");
  });
  it("a let-go sheet measures from full when full is not at 0", () => {
    const rests = { full: 100, peek: 500, closed: 900 };
    expect(sheetRelease({ y: 480, v: 1, rests })).toBe("peek");
    expect(sheetRelease({ y: 520, v: 1, rests })).toBe("closed");
    // the midpoint between full and the peek is 300, not 250
    expect(sheetRelease({ y: 280, v: 0, rests })).toBe("full");
    expect(sheetRelease({ y: 320, v: 0, rests })).toBe("peek");
  });
  it("from full, a person's flick or pull goes to the peek before the card is lost", () => {
    const rests = { full: 0, peek: 360, closed: 760 };
    // quick and short, quick and long, and a fast 160 px: all let go above the peek
    expect(sheetRelease({ y: 90, v: 1.5, rests })).toBe("peek");
    expect(sheetRelease({ y: 280, v: 2, rests })).toBe("peek");
    expect(sheetRelease({ y: 160, v: 5, rests })).toBe("peek");
    // slow
    expect(sheetRelease({ y: 160, v: 0, rests })).toBe("full");
    expect(sheetRelease({ y: 300, v: 0, rests })).toBe("peek");
    // far below the peek
    expect(sheetRelease({ y: 560, v: 0, rests })).toBe("closed");
  });
  it("from the peek, a flick down or a long pull closes", () => {
    const rests = { full: 0, peek: 360, closed: 760 };
    expect(sheetRelease({ y: 420, v: 1.5, rests })).toBe("closed");
    expect(sheetRelease({ y: 400, v: 0.1, rests })).toBe("peek");
    expect(sheetRelease({ y: 560, v: 0, rests })).toBe("closed");
  });
  it("a pull past an end gives a third, up to 140 px of travel", () => {
    expect(pullPast(30)).toBe(10);
    expect(pullPast(300)).toBeCloseTo(46.67, 2);
  });
});

describe("rubber", () => {
  it("starts at the speed it had and never gives more than 48 px", () => {
    expect(rubber(-5)).toBe(0);
    expect(rubber(0)).toBe(0);
    expect(rubber(1)).toBeCloseTo(0.98, 2);
    expect(rubber(48)).toBe(24);
    expect(rubber(100_000)).toBeLessThan(48);
  });
});
