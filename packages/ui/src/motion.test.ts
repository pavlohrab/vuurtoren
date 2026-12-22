/// <reference types="node" />
import { renderHook } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { flipFrom, MOTION, motionAttr, scrollBehavior, useMotion } from "./motion.js";
import { SPRING } from "./spring.js";
import { cssRules, mockMatchMedia } from "./test-fixtures.js";

const css = readFileSync("src/styles.css", "utf8");

describe("MOTION", () => {
  it("mirrors the CSS tokens", () => {
    const token = (n: string) => new RegExp(`--${n}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
    expect(`${MOTION.fast}ms`).toBe(token("dur-fast"));
    expect(`${MOTION.base}ms`).toBe(token("dur"));
    expect(`${MOTION.slow}ms`).toBe(token("dur-slow"));
    expect(`${MOTION.fill}ms`).toBe(token("dur-fill"));
    expect(`${MOTION.pair}ms`).toBe(token("dur-pair"));
    expect(MOTION.easeOut).toBe(token("ease-out"));
    expect(MOTION.easeFill).toBe(token("ease-fill"));
    expect(MOTION.easeInOut).toBe(token("ease-in-out"));
    // The curves where the browser draws linear(); outside that block they are --ease-out.
    const linear = cssRules(css).find((r) =>
      r.at.includes("@supports (transition-timing-function: linear(0, 1))"),
    )!.body;
    for (const [k, s] of Object.entries(SPRING)) {
      expect(new RegExp(`--spring-${k}:\\s*([^;]+);`).exec(linear)?.[1]?.trim()).toBe(s.css);
      expect(token(`spring-${k}-d`)).toBe(`${s.ms}ms`);
      expect(MOTION.spring[k as keyof typeof SPRING]).toEqual({
        type: "spring",
        stiffness: s.stiffness,
        damping: s.damping,
        mass: 1,
      });
    }
    expect(`${MOTION.reward}ms`).toBe(token("dur-reward"));
  });
});

describe("cssRules", () => {
  it("finds a rule inside its media query", () => {
    const r = cssRules("@media (hover: hover) { .a:hover { color: red } } .b { x: y }");
    expect(r).toEqual([
      { selector: ".a:hover", body: "color: red", at: ["@media (hover: hover)"] },
      { selector: ".b", body: "x: y", at: [] },
    ]);
  });
  it("skips comments and returns keyframe stops with their at-rule", () => {
    const r = cssRules(
      "/* { not } */ @keyframes k-x {\n  from { opacity: 0 }\n  to { opacity: 1 } }",
    );
    expect(r).toEqual([
      { selector: "from", body: "opacity: 0", at: ["@keyframes k-x"] },
      { selector: "to", body: "opacity: 1", at: ["@keyframes k-x"] },
    ]);
  });
});

describe("the motion switch", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("useMotion is off under reduced motion and when the caller says so", () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    expect(renderHook(() => useMotion()).result.current).toBe(false);
    mockMatchMedia({});
    expect(renderHook(() => useMotion(false)).result.current).toBe(false);
    expect(renderHook(() => useMotion()).result.current).toBe(true);
  });
  it("motionAttr names the switch for CSS", () => {
    expect(motionAttr(true)).toEqual({ "data-motion": "on" });
    expect(motionAttr(false)).toEqual({ "data-motion": "off" });
  });
  it("scrolls jump under reduced motion", () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    expect(scrollBehavior()).toBe("auto");
    mockMatchMedia({});
    expect(scrollBehavior()).toBe("smooth");
  });
  it("flipFrom does nothing under reduced motion", () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    expect(flipFrom(document.createElement("div"), new DOMRect(0, 40, 10, 10))).toBeNull();
  });
  it("flipFrom plays from the old box to the new one", () => {
    mockMatchMedia({});
    const el = document.createElement("div");
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 10, 10));
    const animate = vi.fn(() => ({}) as Animation);
    el.animate = animate;
    flipFrom(el, new DOMRect(0, 40, 10, 10));
    expect(animate).toHaveBeenCalledWith(
      [{ transform: "translate(0px, 40px)" }, { transform: "none" }],
      { duration: 200, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
    expect(flipFrom(el, new DOMRect(0, 0.2, 10, 10))).toBeNull();
  });
});
