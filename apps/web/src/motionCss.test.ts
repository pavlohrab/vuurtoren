import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cssRules } from "../../../packages/ui/src/test-fixtures.js";

/** Every file under `dir` whose name ends with `ext`, tests left out. */
function files(dir: string, ext: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name), ext)
      : e.name.endsWith(ext) && !e.name.includes(".test.")
        ? [join(dir, e.name)]
        : [],
  );
}
const read = (f: string) => readFileSync(f, "utf8");
const APP_CSS = ["src/index.css", ...files("src/screens", ".css")];
const APP_TSX = files("src", ".tsx");
const indexCss = read("src/index.css");
const siteLookCss = read("src/siteLook.css");
const readerCss = read("src/screens/reader/reader.css");

describe("app motion CSS", () => {
  it.each(APP_CSS)("%s: every --dur-fill motion uses --ease-fill", (f) => {
    expect(read(f)).not.toMatch(/var\(--dur-fill\)\s+var\(--ease-(?!fill)/);
  });
});

describe("reduced motion in the app (D2)", () => {
  it("every dialog, popover, tooltip and menu the app renders itself is marked", () => {
    const tag =
      /<[A-Z][\w.]*\s[^>]*className=\{?[^>]*?"k-(overlay|dialog|popover|tooltip|select-content)(?![\w-])[^"]*"[^>]*>/g;
    for (const f of APP_TSX)
      for (const m of read(f).matchAll(tag)) expect(m[0], f).toContain("data-rm-fade");
  });
});

describe("the tab bar (B3)", () => {
  it("the pill grows on the tapped tab only: off at once, on in --dur-fast", () => {
    const rules = cssRules(indexCss);
    const off = rules.find((r) => r.selector.startsWith(".nav-link .nav-icon::before"))!;
    expect(off.body).toMatch(/transform:\s*scaleX\(0\.6\)/);
    expect(off.body).toMatch(/opacity:\s*0/);
    expect(off.body).not.toMatch(/transition/);
    const on = rules.find((r) => r.selector.includes('[data-status="active"] .nav-icon::before'))!;
    expect(on.selector).toContain('.nav-more[aria-expanded="true"] .nav-icon::before');
    expect(on.body).toMatch(/transition:[^;]*transform var\(--dur-fast\) var\(--ease-out\)/);
    expect(on.body).toMatch(/transform-origin:\s*center/);
  });
  it("the phone's pill stays round", () => {
    const round = cssRules(siteLookCss).find(
      (r) => r.at.includes("@media (max-width: 699px)") && r.body.includes("999px"),
    )!;
    expect(round.selector).toContain(".nav-link .nav-icon::before");
    expect(round.selector).toContain(".nav-more .nav-icon::before");
  });
});

describe("the word sheet (C3, C5)", () => {
  it("the phone sheet closes in --dur from the first frame (C3)", () => {
    const closed = cssRules(indexCss).find(
      (r) =>
        r.selector === ".inspector-panel" &&
        r.at.includes("@media (max-width: 899px)") &&
        /translateY\(100%\)/.test(r.body),
    )!;
    expect(closed.body).toMatch(
      /transition:\s*transform var\(--dur\) var\(--ease-out\),\s*visibility 0s linear var\(--dur\)/,
    );
  });
  it("the text lifts with the sheet, in --dur-slow (C5)", () => {
    const lift = cssRules(readerCss).find(
      (r) => r.selector.includes(".scroll-lift") && r.body.includes("--book-lift"),
    )!;
    expect(lift.body).toMatch(/transition:\s*transform var\(--dur-slow\) var\(--ease-out\)/);
  });
});
