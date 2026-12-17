import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cssRules } from "./test-fixtures.js";

const css = readFileSync("src/styles.css", "utf8");
const read = (f: string) => readFileSync(f, "utf8");
const RM = "@media (prefers-reduced-motion: reduce)";
const rm = () => cssRules(css).filter((r) => r.at.includes(RM));
const frames = (n: string) =>
  cssRules(css)
    .filter((r) => r.at.includes(`@keyframes ${n}`))
    .map((r) => r.body)
    .join();
/** Where @app/ui renders a dialog, popover, tooltip or menu. */
const UI_TSX = ["Overlay.tsx", "Select.tsx", "AddToAnki.tsx", "CommandPalette.tsx"].map(
  (f) => `src/${f}`,
);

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

describe("reduced motion (D2)", () => {
  it("the global rule spares data-rm-fade, which may only fade", () => {
    const global = rm().find((r) => r.body.includes("animation-duration: 0.001ms"))!;
    expect(global.selector).toBe(
      "*:not([data-rm-fade]), *:not([data-rm-fade])::before, *:not([data-rm-fade])::after",
    );
    expect(rm().find((r) => r.selector === "[data-rm-fade]")?.body).toMatch(
      /transition-property:\s*opacity, visibility !important/,
    );
  });
  it("dialogs, popovers, tooltips and menus fade in and out without moving", () => {
    const swap = rm().find((r) => r.selector.includes(".k-dialog[data-rm-fade]"))!;
    for (const c of [".k-overlay", ".k-dialog", ".k-popover", ".k-tooltip", ".k-select-content"])
      expect(swap.selector).toContain(`${c}[data-rm-fade]`);
    expect(swap.body).toMatch(/animation-name:\s*k-appear/);
    expect(frames("k-appear")).not.toMatch(/transform/);
    expect(frames("k-fade-out-plain")).not.toMatch(/transform/);
  });
  it("every dialog and popover in @app/ui is marked", () => {
    const tag =
      /<[A-Z][\w.]*\s[^>]*className=\{?[^>]*?"k-(overlay|dialog|popover|tooltip|select-content)(?![\w-])[^"]*"[^>]*>/g;
    const found = UI_TSX.flatMap((f) => [...read(f).matchAll(tag)].map((m) => m[0]));
    expect(found.length).toBeGreaterThanOrEqual(7);
    for (const m of found) expect(m).toContain("data-rm-fade");
  });
});
