import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOTION } from "./motion.js";
import { cssRules } from "./test-fixtures.js";

describe("MOTION", () => {
  it("mirrors the CSS tokens", () => {
    const css = readFileSync("src/styles.css", "utf8");
    const token = (n: string) => new RegExp(`--${n}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
    expect(`${MOTION.fast}ms`).toBe(token("dur-fast"));
    expect(`${MOTION.base}ms`).toBe(token("dur"));
    expect(`${MOTION.slow}ms`).toBe(token("dur-slow"));
    expect(`${MOTION.fill}ms`).toBe(token("dur-fill"));
    expect(`${MOTION.pair}ms`).toBe(token("dur-pair"));
    expect(MOTION.easeOut).toBe(token("ease-out"));
    expect(MOTION.easeFill).toBe(token("ease-fill"));
    expect(MOTION.easeInOut).toBe(token("ease-in-out"));
    expect(MOTION.easePop).toBe(token("ease-pop"));
    expect(MOTION.easeSpring).toBe(token("ease-spring"));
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
