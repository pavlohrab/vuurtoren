import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cssRules } from "./test-fixtures.js";

const css = readFileSync("src/styles.css", "utf8");

describe("motion tokens", () => {
  it("--ease-out is the stronger curve; --ease-fill keeps the old one (D1)", () => {
    expect(css).toMatch(/--ease-out:\s*cubic-bezier\(0\.23, 1, 0\.32, 1\);/);
    expect(css).toMatch(/--ease-fill:\s*cubic-bezier\(0\.2, 0\.7, 0\.2, 1\);/);
  });
  it("every --dur-fill motion uses --ease-fill", () => {
    expect(css).not.toMatch(/var\(--dur-fill\)\s+var\(--ease-(?!fill)/);
  });
  it("cssRules sees the token block", () => {
    expect(cssRules(css).some((r) => r.body.includes("--dur-fast: 150ms"))).toBe(true);
  });
});
