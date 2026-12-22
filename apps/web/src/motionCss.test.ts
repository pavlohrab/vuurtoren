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
/** Every stylesheet and every source file of the app, tests left out. */
const CSS_FILES = files("src", ".css");
const TS_FILES = [...files("src", ".ts"), ...APP_TSX];
const indexCss = read("src/index.css");
const siteLookCss = read("src/siteLook.css");

describe("app motion CSS", () => {
  it.each(APP_CSS)("%s: every --dur-fill motion uses --ease-fill", (f) => {
    expect(read(f)).not.toMatch(/var\(--dur-fill\)\s+var\(--ease-(?!fill)/);
  });
});

describe("springs in the app", () => {
  it.each(CSS_FILES)("%s: no linear() curve (the springs are tokens in @app/ui)", (f) => {
    expect(read(f)).not.toMatch(/linear\(/);
  });
  it.each(CSS_FILES)("%s: each spring is used once, with its own time", (f) => {
    for (const r of cssRules(read(f))) {
      const decls = r.body
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean);
      for (const d of decls) {
        const m = /var\(--spring-(sheet|card|pop)\)/.exec(d);
        if (!m) continue;
        expect(d, `${f} ${r.selector}`).toContain(`var(--spring-${m[1]}-d) var(--spring-${m[1]})`);
        const prop = d.split(":")[0];
        expect(
          decls.filter((e) => e.split(":")[0] === prop),
          `${f} ${r.selector}`,
        ).toHaveLength(1);
      }
    }
  });
  it("no retired curve is left", () => {
    for (const f of [...CSS_FILES, ...TS_FILES])
      expect(read(f), f).not.toMatch(/--ease-(pop|spring)|easePop|easeSpring/);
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

describe("the word sheet (C3)", () => {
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
});

describe("presses (E3)", () => {
  const todayCss = read("src/screens/library/today.css");
  const onboardingCss = read("src/screens/onboarding/onboarding.css");
  const PRESS: [string, string][] = [
    [".practice-option", indexCss],
    [".today-tile", todayCss],
    [".ob-choice", onboardingCss],
  ];
  it.each(PRESS)("%s presses 1px at once and lets go in --dur-fast", (sel, text) => {
    const active = cssRules(text).find((r) => r.selector.startsWith(`${sel}:active`))!;
    expect(active.body).toMatch(/transform:\s*translateY\(1px\)/);
    expect(active.body).toMatch(/transition-duration:\s*0s/);
    expect(cssRules(text).find((r) => r.selector === sel)!.body).toMatch(
      /transform var\(--dur-fast\) var\(--ease-out\)/,
    );
  });
  it("no hover shade outside a hover-capable pointer (E4)", () => {
    const loose = cssRules(indexCss).filter(
      (r) =>
        r.selector.includes(":hover") &&
        !r.at.some((a) => a.includes("(hover: hover) and (pointer: fine)")),
    );
    expect(loose.map((r) => r.selector)).toEqual([]);
  });
  it("a tab tints on press and does not move", () => {
    const tab = cssRules(indexCss).find((r) => r.selector.startsWith(".nav-link:active"))!;
    expect(tab.body).toMatch(/background:\s*var\(--surface-2\)/);
    expect(tab.body).not.toMatch(/transform/);
  });
  it("the current tab keeps its fill on press", () => {
    const tab = cssRules(indexCss).find((r) => r.selector.startsWith(".nav-link:active"))!;
    expect(tab.selector).toMatch(/:not\(\[data-status="active"\],\s*\[data-active\]\)/);
  });
});

describe("cascades once (E9, E10)", () => {
  it("covers cascade at 0, 40, 70, 90, 105 ms with a 6px rise, only on the first visit", () => {
    const r = cssRules(indexCss).filter((x) => x.selector.includes(".shelf[data-first]"));
    expect(r.map((x) => /animation-delay:\s*(\d+)ms/.exec(x.body)?.[1]).filter(Boolean)).toEqual([
      "40",
      "70",
      "90",
      "105",
    ]);
    expect(indexCss).toMatch(
      /@keyframes k-cascade-in\s*\{\s*from\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(6px\)/,
    );
  });
  it("no cover or row cascades without the first-visit mark", () => {
    const loose = cssRules(indexCss).filter(
      (x) =>
        /\.shelf|\.lib-row|\.words-row/.test(x.selector) &&
        /animation(-name)?:\s*k-(appear|fade-in|cascade-in)/.test(x.body) &&
        !x.selector.includes("[data-first]"),
    );
    expect(loose.map((x) => x.selector)).toEqual([]);
  });
});

describe("bars move by scale (I3, I5)", () => {
  const onboardingCss = read("src/screens/onboarding/onboarding.css");
  it("the onboarding bar scales in --dur-slow --ease-out; the setup bar is linear", () => {
    expect(cssRules(onboardingCss).find((r) => r.selector === ".ob-progress b")!.body).toMatch(
      /transform:\s*scaleX\(var\(--p\)\);[\s\S]*transform-origin:\s*left;[\s\S]*transition:\s*transform var\(--dur-slow\) var\(--ease-out\)/,
    );
    expect(
      cssRules(indexCss).find((r) => r.selector === ".desktop-setup-bar > span")!.body,
    ).toMatch(
      /transform:\s*scaleX\(var\(--p\)\);[\s\S]*transition:\s*transform var\(--dur-slow\) linear/,
    );
  });
});

describe("one lesson step (G5, G6, G9)", () => {
  it("the lesson's top bar moves only with Movement on", () => {
    const rules = cssRules(indexCss);
    expect(
      rules.find((r) => r.selector === '.practice-top[data-motion="on"] .ex-progress-bar')!.body,
    ).toMatch(/transition:\s*transform var\(--dur-slow\) var\(--ease-out\)/);
    expect(
      rules.find((r) => r.selector === '.practice-top[data-motion="off"] .ex-progress-bar')!.body,
    ).toMatch(/transition:\s*none/);
  });
  it("a card slides in only after Continue, never the first one", () => {
    const rules = cssRules(indexCss);
    expect(rules.find((r) => r.selector === ".practice-move .ex-card")).toBeUndefined();
    expect(
      rules.find((r) => r.selector === ".practice-move:not(.practice-first) .ex-card")!.body,
    ).toMatch(/animation:\s*practice-in var\(--dur\) var\(--ease-out\)/);
  });
  it("the band rises in --dur and the speaker pulses twice in --dur-slow", () => {
    const rules = cssRules(indexCss);
    expect(rules.find((r) => r.selector === ".practice-move .ex-strip")!.body).toMatch(
      /animation:\s*practice-rise var\(--dur\) var\(--ease-out\)/,
    );
    expect(
      rules.find((r) => r.selector.endsWith(".ex-say") && r.selector.includes(".practice-move"))!
        .body,
    ).toMatch(/animation:\s*practice-pulse var\(--dur-slow\) var\(--ease-in-out\) 2/);
  });
});

describe("pairs and a miss (G7, G8)", () => {
  it("one shake: from rest, 4, 4, 3, 2 px", () => {
    const k = cssRules(indexCss).filter((r) => r.at.includes("@keyframes practice-shake"));
    expect(k.map((r) => [r.selector, r.body])).toEqual([
      ["0%", "transform: none;"],
      ["20%", "transform: translateX(-4px);"],
      ["40%", "transform: translateX(4px);"],
      ["60%", "transform: translateX(-3px);"],
      ["80%", "transform: translateX(2px);"],
      ["100%", "transform: none;"],
    ]);
  });
  it("a miss shakes in --dur-slow and a done pair pops on the pop spring", () => {
    const rules = cssRules(indexCss);
    const miss = rules.find((r) => r.selector.includes(".practice-move .ex-pair--miss"))!;
    expect(miss.selector).toContain(".practice-move .ex-choice--wrong");
    expect(miss.body).toMatch(/animation:\s*practice-shake var\(--dur-slow\) var\(--ease-in-out\)/);
    expect(rules.find((r) => r.selector === ".practice-move .ex-pair--done")!.body).toMatch(
      /^animation:\s*practice-pop var\(--spring-pop-d\) var\(--spring-pop\);$/,
    );
  });
  it("lesson motion uses tokens only", () => {
    const move = cssRules(indexCss).filter(
      (r) => r.selector.includes(".practice-move") || r.selector.includes(".practice-top["),
    );
    expect(move.map((r) => r.body).join("\n")).not.toMatch(/\d(\.\d+)?m?s\b|cubic-bezier\(/);
  });
});

describe("review cards (H3, H4)", () => {
  const reviewCss = read("src/screens/review/review.css");
  it("the card after an answer rises from .6 opacity in --dur by translate and scale, which a drag can take over", () => {
    const rules = cssRules(reviewCss);
    expect(rules.find((r) => r.selector === ".review-card[data-enter]")!.body).toMatch(
      /animation:\s*review-card-in var\(--dur\) var\(--ease-out\)/,
    );
    // Not `transform`: an animation on it would hold the card still under a finger until it ends.
    const k = rules.filter((r) => r.at.includes("@keyframes review-card-in"));
    expect(k.map((r) => [r.selector, r.body])).toEqual([
      ["from", "translate: 0 8px; scale: 0.96; opacity: 0.6;"],
    ]);
  });
  it("with reduced motion the card after an answer does not rise: the override is as specific", () => {
    const off = cssRules(reviewCss).find(
      (r) =>
        r.at.includes("@media (prefers-reduced-motion: reduce)") &&
        r.selector === ".review-card[data-enter]",
    );
    expect(off?.body).toMatch(/animation:\s*none/);
  });
  it("a short drag springs back in --dur --ease-out", () => {
    const card = cssRules(reviewCss).filter((r) => r.selector === ".review-card" && !r.at.length);
    expect(card.map((r) => r.body).join("\n")).toMatch(
      /transition:\s*transform var\(--dur\) var\(--ease-out\)/,
    );
  });
});

describe("the word stack (H5, H7, H9)", () => {
  const stackCss = read("src/screens/words/wordStack.css");
  it("the card has no drag variables; it flies in --dur --ease-out", () => {
    const rules = cssRules(stackCss);
    expect(stackCss).not.toMatch(/--drag-/);
    expect(rules.find((r) => r.selector === ".word-stack-card[data-leaving]")!.body).toBe(
      "transition: transform var(--dur) var(--ease-out);",
    );
  });
  it("the next card rises by translate and scale, which a drag can take over", () => {
    const k = cssRules(stackCss).filter((r) => r.at.includes("@keyframes word-stack-in"));
    expect(k.map((r) => [r.selector, r.body])).toEqual([
      ["from", "translate: 0 10px; scale: 0.96;"],
    ]);
  });
});
