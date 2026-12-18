import { describe, expect, it } from "vitest";
import { FLICK_MIN, FLICK_SPEED, isFlick, tilt } from "./flick.js";

describe("flick", () => {
  it("keeps Review's numbers", () => {
    expect(FLICK_MIN).toBe(28);
    expect(FLICK_SPEED).toBe(0.45);
  });

  it("tilts by a rounded angle", () => {
    expect(tilt(20, 30)).toBe("0.67deg");
    expect(tilt(30, 18)).toBe("1.67deg");
    expect(tilt(0, 30)).toBe("0deg");
  });

  it("reads the speed over the last two points, fast when let go while moving", () => {
    const trail = [
      { x: 0, y: 0, t: 0 },
      { x: 30, y: 40, t: 50 },
    ];
    expect(isFlick(trail, 60)).toEqual({ fast: true, speed: 1, vx: 0.6, vy: 0.8 });
    // 50 px in 500 ms: moving, but slowly.
    expect(isFlick([trail[0]!, { x: 30, y: 40, t: 500 }], 510)).toEqual({
      fast: false,
      speed: 0.1,
      vx: 0.06,
      vy: 0.08,
    });
  });

  it("a finger that held still before letting go throws nothing", () => {
    const trail = [
      { x: 0, y: 0, t: 0 },
      { x: 30, y: 40, t: 50 },
    ];
    expect(isFlick(trail, 200)).toEqual({ fast: false, speed: 0, vx: 0, vy: 0 });
    expect(isFlick([{ x: 0, y: 0, t: 0 }], 10)).toEqual({ fast: false, speed: 0, vx: 0, vy: 0 });
  });

  it("gives the velocity with its sign, so a pull back reads as going back", () => {
    const back = [
      { x: 70, y: 0, t: 0 },
      { x: 50, y: -10, t: 20 },
    ];
    const { vx, vy } = isFlick(back, 25);
    expect(vx).toBe(-1);
    expect(vy).toBe(-0.5);
  });
});
