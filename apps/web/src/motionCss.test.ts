import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cssRules } from "../../../packages/ui/src/test-fixtures.js";
import { PHONE } from "./shell/isComputer.js";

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
    const on = rules.find((r) => r.selector.includes(".nav-link[data-active] .nav-icon::before"))!;
    // Not the router's own mark, which stays on the page's tab while More is open.
    expect(on.selector).not.toContain("data-status");
    expect(on.selector).toContain('.nav-more[aria-expanded="true"] .nav-icon::before');
    expect(on.body).toMatch(/transition:[^;]*transform var\(--dur-fast\) var\(--ease-out\)/);
    expect(on.body).toMatch(/transform-origin:\s*center/);
  });
  it("the phone's pill stays round", () => {
    const round = cssRules(siteLookCss).find(
      (r) => r.at.includes(`@media ${PHONE}`) && r.body.includes("999px"),
    )!;
    expect(round.selector).toContain(".nav-link .nav-icon::before");
    expect(round.selector).toContain(".nav-more .nav-icon::before");
  });
});

describe("presses (E3)", () => {
  const onboardingCss = read("src/screens/onboarding/onboarding.css");
  const PRESS: [string, string][] = [
    [".practice-option", indexCss],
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
  it("a finished text's band unrolls by transform, from its own end", () => {
    const css = read("../../packages/ui/src/textCover.css");
    const frames = /@keyframes k-band-unroll\s*\{([\s\S]*?\})\s*\}/.exec(css)![1]!;
    expect(frames).toMatch(/transform: rotate\(-45deg\) translateX\(-50%\) scaleX\(0\)/);
    expect(frames).not.toMatch(/clip-path/);
  });
  it("without motion a cover fades in with the others and is not lifted", () => {
    const wave = cssRules(indexCss).find((x) => x.selector.includes('[data-motion="off"]'))!;
    expect(wave.body).toMatch(/animation-name:\s*k-appear;\s*animation-delay:\s*0ms/);
    const cover = cssRules(read("src/screens/library/library.css")).find((x) =>
      x.selector.includes('[data-motion="off"] .lib-open'),
    )!;
    expect(cover.body).toMatch(/transform:\s*none/);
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
  it("a card slides in only after Continue, never the first one", () => {
    const rules = cssRules(indexCss);
    expect(rules.find((r) => r.selector === ".practice-move .ex-card")).toBeUndefined();
    expect(
      rules.find((r) => r.selector === ".practice-move:not(.practice-first) .ex-card")!.body,
    ).toMatch(/animation:\s*practice-in var\(--dur\) var\(--ease-out\)/);
  });
  // The panel's own way in, k-result-in, is in packages/ui/src/motionCss.test.ts.
  it("the band has no movement of its own, and the speaker pulses twice in --dur-slow", () => {
    const rules = cssRules(indexCss);
    expect(rules.filter((r) => /ex-strip|k-result/.test(r.selector))).toEqual([]);
    expect(
      // Only the speaker that sounds: the others are quiet.
      rules.find((r) => r.selector === ".practice-move .ex-card--saying .ex-say:not([data-quiet])")!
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
    const move = cssRules(indexCss).filter((r) => r.selector.includes(".practice-move"));
    expect(move.map((r) => r.body).join("\n")).not.toMatch(/\d(\.\d+)?m?s\b|cubic-bezier\(/);
  });
});

describe("review cards (H3, H4)", () => {
  const reviewCss = read("src/screens/review/review.css");
  it("the card after an answer has no CSS entrance: the rise is drawn in the drag's own transform", () => {
    const rules = cssRules(reviewCss);
    // A keyframe entrance as well would draw the rise twice (useSwipeCard's `rise()` draws it).
    expect(rules.filter((r) => r.selector.includes("[data-enter]"))).toEqual([]);
    expect(reviewCss).not.toMatch(/@keyframes\s+review-card-in/);
  });
  it("with reduced motion no CSS moves the card either: the rise is a fade in useSwipeCard", () => {
    const card = cssRules(reviewCss).filter((r) => r.selector.startsWith(".review-card"));
    expect(card.map((r) => r.body).join("\n")).not.toMatch(/animation|transition/);
  });
  it("a short drag springs back on the card spring, with no CSS transition in the way", () => {
    const card = cssRules(reviewCss).filter((r) => r.selector === ".review-card");
    expect(card.length).toBeGreaterThan(0);
    expect(card.map((r) => r.body).join("\n")).not.toMatch(/transition/);
  });
});

describe("the word stack (H5, H7, H9)", () => {
  const stackCss = read("src/screens/words/wordStack.css");
  const rules = cssRules(stackCss);
  it("the card has no drag variables and no CSS flight or transition: useSwipeCard draws its moves", () => {
    expect(stackCss).not.toMatch(/--drag-/);
    expect(rules.filter((r) => r.selector.includes("[data-leaving]"))).toEqual([]);
    expect(rules.filter((r) => r.selector.includes("[data-dragging]"))).toEqual([]);
    const card = rules.filter((r) => r.selector.startsWith(".word-stack-card"));
    expect(card.length).toBeGreaterThan(0);
    expect(card.map((r) => r.body).join("\n")).not.toMatch(/transition|animation:\s*word/);
  });
  it("the card after an answer has no CSS entrance: the rise is drawn in the drag's own transform", () => {
    // A keyframe entrance as well would draw the rise twice (useSwipeCard's `rise()` draws it).
    expect(rules.filter((r) => r.selector.includes("[data-enter]"))).toEqual([]);
    expect(stackCss).not.toMatch(/@keyframes\s+word-stack-in/);
  });
  it("the thrown copy sits over the card and takes no room while it flies", () => {
    expect(rules.find((r) => r.selector === ".word-stack-deck > .k-swipe-copy")!.body).toBe(
      "position: absolute; inset: 0; z-index: 1;",
    );
  });
  it("the label shows on the side the card leans to, as much as it leans, with no transition", () => {
    const sides = rules.find((r) => r.selector.includes('.word-stack-card[data-lean="right"]'))!;
    expect(sides.selector.split(",").map((x) => x.trim())).toEqual([
      '.word-stack-card[data-lean="right"] .word-stack-stamp--known',
      '.word-stack-card[data-lean="left"] .word-stack-stamp--learn',
    ]);
    expect(
      rules.find((r) => r.selector.includes('.word-stack-card[data-lean="right"]'))!.body,
    ).toBe("opacity: var(--lean, 0);");
    const stamp = rules.filter((r) => r.selector.includes(".word-stack-stamp"));
    expect(stamp.map((r) => r.body).join("\n")).not.toMatch(/transition/);
  });
});

describe("the page's edge", () => {
  const of = (css: string, selector: string) =>
    cssRules(css).filter((r) => r.selector === selector && r.at.length === 0);
  it("is the mock's on a computer and on a phone", () => {
    expect(of(indexCss, ".page")[0]!.body).toMatch(/padding:\s*36px 40px 48px/);
    const phone = cssRules(indexCss).filter(
      (r) => r.selector === ".page" && /28px 16px 40px/.test(r.body),
    );
    expect(phone.map((r) => r.at)).toEqual([[]]);
  });
  it.each([
    // On a phone its sheet has the whole width too, and what is under it a column of 704 - 2 x 16.
    ["progress", "Progress", ".k-psheet-phone ~ .progress-cols", 672],
    ["route", "RoutePage", ".route-stops", 672],
  ])("%s has the whole width on a computer, from the page's sheet", (name, page, column, wide) => {
    const sheet = of(indexCss, ".page:has(> .k-psheet)")[0]!.body;
    expect(sheet).toMatch(/max-width:\s*none/);
    expect(sheet).toMatch(/minmax\(0, 1440px\)/);
    expect(read(`src/screens/${name}/${page}.tsx`)).toMatch(
      new RegExp(`className="page ${name}"[^>]*>\\s*<PageSheet`),
    );
    // The page's own column, for a phone, is weaker than the sheet's.
    const own = cssRules(read(`src/screens/${name}/${name}.css`)).filter((r) =>
      /max-width/.test(r.body),
    );
    expect(own.find((r) => r.selector.split(/,\s*/).includes(column))!.body).toMatch(
      new RegExp(`max-width:\\s*${wide}px`),
    );
    for (const r of own) expect(r.selector).not.toMatch(new RegExp(`\\S\\.${name}(?![\\w-])`));
  });
  it("comes from one place", () => {
    for (const f of CSS_FILES.filter((f) => !f.endsWith("index.css")))
      expect(read(f), f).not.toMatch(/36px 40px/);
  });
});

// A word card that moves changes attributes on the page. Each rule here made the browser work out
// the style of every word of the text again for that, and the card stuttered.
describe("a change outside the text leaves its words alone", () => {
  it.each(CSS_FILES)("%s", (f) => {
    for (const { selector, body } of cssRules(read(f))) {
      expect(selector, "a :has() over the words").not.toMatch(
        /:has\((?:[^()]|\([^()]*\))*\)\)?\s+\.k-tok/,
      );
      if (/:has\([^)]*\.k-sheet[^)]*\)$/.test(selector.trim()))
        expect(body, `${selector} sets a value that every word inherits`).not.toMatch(
          /--[\w-]+\s*:/,
        );
    }
  });
});
