import { describe, expect, it } from "vitest";
import { seenClock } from "./seenClock.js";

/** A clock the test moves, and the ranges written as [start, end, at]. */
function setup() {
  let t = 1000;
  const written: [number, number, number][] = [];
  const clock = seenClock(
    (start, end, at) => {
      written.push([start, end, at]);
    },
    () => t,
  );
  return { clock, written, pass: (ms: number) => (t += ms) };
}
const range = (start: number, end: number) => ({ start, end });

describe("seenClock: what was on screen long enough", () => {
  it("a range on screen under 2 s is not recorded", () => {
    const { clock, written, pass } = setup();
    clock.show(range(0, 500));
    pass(1999);
    clock.show(range(500, 1000));
    expect(written).toEqual([]);
  });

  it("a range on screen 2 s or more is recorded once, when the learner leaves it", () => {
    const { clock, written, pass } = setup();
    clock.show(range(0, 500));
    pass(2000);
    expect(written).toEqual([]);
    // The same range reported again (the lines moved) keeps its time.
    clock.show(range(0, 500));
    pass(5000);
    clock.show(range(500, 1000));
    expect(written).toEqual([[0, 500, 3000]]);
  });

  it("a scrub across 20 pages records none of them, only the page it rests on", () => {
    const { clock, written, pass } = setup();
    for (let k = 0; k < 20; k++) {
      clock.show(range(k * 100, k * 100 + 100));
      pass(80);
    }
    expect(written).toEqual([]);
    pass(3000);
    clock.show(null);
    expect(written).toEqual([[1900, 2000, 1000 + 19 * 80 + 2000]]);
  });

  it("the app hidden records the range only after its 2 s, and timing starts again on return", () => {
    const { clock, written, pass } = setup();
    clock.show(range(0, 500));
    pass(1500);
    clock.hide();
    expect(written).toEqual([]);
    pass(60_000);
    clock.show(range(0, 500));
    pass(1500);
    clock.hide();
    expect(written).toEqual([]);
    clock.show(range(0, 500));
    pass(2500);
    clock.hide();
    expect(written).toHaveLength(1);
  });

  it("writes only what this visit has not written: touching ranges, overlapping scrolls", () => {
    const { clock, written, pass } = setup();
    const stay = (start: number, end: number) => {
      clock.show(range(start, end));
      pass(2000);
    };
    stay(0, 500);
    stay(500, 1000);
    // Scroll: a small scroll on, then back to what was read.
    stay(800, 1200);
    stay(0, 600);
    clock.show(null);
    // Each character once; a part that left the screen first is written first.
    expect(written.map(([s, e]) => [s, e])).toEqual([
      [0, 500],
      [500, 800],
      [800, 1000],
      [1000, 1200],
    ]);
  });

  it("stopped, it records nothing more until it goes on", () => {
    const { clock, written, pass } = setup();
    clock.show(range(0, 500));
    pass(2500);
    clock.stop();
    expect(written).toHaveLength(1);
    clock.show(range(500, 1000));
    pass(2500);
    clock.hide();
    expect(written).toHaveLength(1);
    clock.go();
    clock.show(range(500, 1000));
    pass(2500);
    clock.hide();
    expect(written).toHaveLength(2);
  });

  it("tells how much of a page this visit has seen, from where the visit started reading", () => {
    const { clock, pass } = setup();
    expect(clock.seenOf(0, 1000)).toBe(0);
    // Opened at character 400 (the saved place): the page before it counts from there.
    clock.show(range(400, 700));
    pass(2000);
    clock.show(range(700, 1000));
    expect(clock.seenOf(0, 1000)).toBe(0.5);
    pass(2000);
    clock.hide();
    expect(clock.seenOf(0, 1000)).toBe(1);
    expect(clock.seenOf(1000, 2000)).toBe(0);
  });

  it("a small scroll keeps the time of what stays on screen; only the new part starts at 0", () => {
    const { clock, written, pass } = setup();
    clock.show(range(0, 500));
    pass(1500);
    clock.show(range(100, 600));
    // 0 to 100 left after 1.5 s: not written.
    expect(written).toEqual([]);
    pass(1000);
    clock.show(null);
    // 100 to 500 stayed 2.5 s, from the first show; 500 to 600 only 1 s.
    expect(written).toEqual([[100, 500, 3000]]);
  });

  it("nudging the text every second still counts what stays on screen", () => {
    const { clock, written, pass } = setup();
    for (let k = 0; k < 6; k++) {
      clock.show(range(k * 20, k * 20 + 400));
      pass(1000);
    }
    clock.hide();
    expect(written.length).toBeGreaterThan(0);
    expect(written[0]![0]).toBeLessThanOrEqual(60);
  });

  it("a range whose write gives up does not count as written once the writes settle", async () => {
    let t = 1000;
    const clock = seenClock(
      (start) => (start === 0 ? Promise.reject(new Error("Disk is full")) : Promise.resolve()),
      () => t,
    );
    clock.show(range(0, 500));
    t += 2500;
    clock.show(range(500, 1000));
    t += 2500;
    clock.show(range(1000, 1500));
    await clock.settled();
    expect(clock.seenOf(0, 500)).toBe(0);
    expect(clock.seenOf(500, 1000)).toBe(1);
  });

  it("gives the ranges this visit has written, merged", () => {
    const { clock, pass } = setup();
    clock.show(range(0, 500));
    pass(2500);
    clock.show(range(500, 1000));
    pass(500);
    clock.show(range(1000, 1500));
    pass(2500);
    clock.hide();
    expect(clock.ranges()).toEqual([range(0, 500), range(1000, 1500)]);
  });
});
