import { describe, expect, it } from "vitest";
import { SPRING, springSettled, stepSpring } from "./spring.js";

describe("spring", () => {
  it("gives the decided springs", () => {
    expect([SPRING.sheet.stiffness, SPRING.sheet.damping, SPRING.sheet.ms]).toEqual([
      273.4, 29.76, 340,
    ]);
    expect([SPRING.card.stiffness, SPRING.card.damping, SPRING.card.ms]).toEqual([
      223.8, 22.14, 500,
    ]);
    expect([SPRING.pop.stiffness, SPRING.pop.damping, SPRING.pop.ms]).toEqual([438.6, 25.97, 460]);
    expect(SPRING.sheet.css.startsWith("linear(0, 0.0114, 0.0413, 0.0847,")).toBe(true);
    expect(SPRING.sheet.css.endsWith(", 1)")).toBe(true);
  });
  it("the sheet spring passes its rest a little and ends there", () => {
    const xs = Array.from({ length: 601 }, (_, i) => SPRING.sheet.at(i / 1000)); // 0 to 600 ms; the peak is near 436 ms
    expect(Math.max(...xs)).toBeCloseTo(1.0015, 4);
    expect(SPRING.sheet.at(0.6)).toBeCloseTo(1, 3);
  });
  it("stepSpring from rest over 300 px settles in about the spring's time", () => {
    let s = { x: 0, v: 0 },
      t = 0;
    while (!springSettled(s, 300) && t < 2) {
      s = stepSpring(s, 300, 1 / 60, 273.4, 29.76);
      t += 1 / 60;
    }
    expect(Math.round(t * 60)).toBe(25); // 300 px from rest, at 60 frames a second
  });
  it("stepSpring carries a starting speed: a flick toward the goal lands sooner", () => {
    const first = stepSpring({ x: 0, v: 2000 }, 300, 1 / 60, 273.4, 29.76);
    expect(first.x).toBeGreaterThan(stepSpring({ x: 0, v: 0 }, 300, 1 / 60, 273.4, 29.76).x + 20);
    let s = first,
      n = 1;
    while (!springSettled(s, 300) && n < 120) {
      s = stepSpring(s, 300, 1 / 60, 273.4, 29.76);
      n++;
    }
    expect(n).toBe(23); // against 25 from rest
  });
  it("stepSpring takes a long frame as 0.034 s at most", () => {
    const s = { x: 0, v: 500 };
    const capped = stepSpring(s, 300, 0.034, 273.4, 29.76);
    expect(stepSpring(s, 300, 0.1, 273.4, 29.76)).toEqual(capped);
    expect(stepSpring(s, 300, 2, 273.4, 29.76)).toEqual(capped);
    expect(stepSpring(s, 300, 0.03, 273.4, 29.76).x).toBeLessThan(capped.x);
  });
});
