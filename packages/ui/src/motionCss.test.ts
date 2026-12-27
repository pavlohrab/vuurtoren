/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SPRING } from "./spring.js";
import { cssRules } from "./test-fixtures.js";

const read = (f: string) => readFileSync(f, "utf8");
/** Every file under `dir` whose name ends with one of `exts`, tests left out. */
function files(dir: string, exts: string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name), exts)
      : exts.some((x) => e.name.endsWith(x)) && !e.name.includes(".test.")
        ? [join(dir, e.name)]
        : [],
  );
}
const CSS_FILES = files("src", [".css"]);
const TS_FILES = files("src", [".ts", ".tsx"]);
const css = read("src/styles.css");
const commandPalette = read("src/CommandPalette.tsx");
const RM = "@media (prefers-reduced-motion: reduce)";
const rm = () => cssRules(css).filter((r) => r.at.includes(RM));
const frames = (n: string) =>
  cssRules(css)
    .filter((r) => r.at.includes(`@keyframes ${n}`))
    .map((r) => r.body)
    .join();
/** Where @app/ui renders a dialog, popover, tooltip or menu. */
const UI_TSX = ["Overlay.tsx", "Select.tsx", "AddToAnki.tsx", "CommandPalette.tsx"].map((f) =>
  read(`src/${f}`),
);

describe("the sweep of a loading placeholder", () => {
  it("moves by its transform alone, as it runs all the while a page loads", () => {
    expect(frames("k-shimmer")).toMatch(/^\s*transform: [^;]+;\s*$/);
  });
  it("stands still in the Android app, in the plain color of the shape", () => {
    const still = cssRules(css).filter(
      (r) => r.selector === ':root[data-app="android"] .k-skeleton::before',
    );
    expect(still.map((r) => r.body).join()).toMatch(/animation: none;/);
    expect(still.map((r) => r.body).join()).toMatch(/background: var\(--sk, var\(--surface-2\)\);/);
  });
});

describe("motion tokens", () => {
  it("--ease-out is the stronger curve; --ease-fill keeps the old one (D1)", () => {
    expect(css).toMatch(/--ease-out:\s*cubic-bezier\(0\.23, 1, 0\.32, 1\);/);
    expect(css).toMatch(/--ease-fill:\s*cubic-bezier\(0\.2, 0\.7, 0\.2, 1\);/);
  });
  it("every --dur-fill motion uses --ease-fill", () => {
    expect(css).not.toMatch(/var\(--dur-fill\)\s+var\(--ease-(?!fill)/);
  });
  it("the beam and the sheet shadow have light and dark values", () => {
    const light = cssRules(css).find(
      (r) => r.selector === ":root" && r.body.includes("--bg: #ece5d9"),
    )!.body;
    const darks = cssRules(css)
      .filter((r) => r.body.includes("--bg: #151210"))
      .map((r) => r.body);
    expect(darks).toHaveLength(2);
    expect(light).toMatch(/--beam-c:\s*rgb\(255 204 118\);/);
    expect(light).toMatch(/--shadow-sheet:\s*0 -8px 24px rgb\(46 39 33 \/ 0\.14\);/);
    for (const d of darks) {
      expect(d).toMatch(/--beam-c:\s*color-mix\(in srgb, var\(--accent\) 85%, #fff2d6\);/);
      expect(d).toMatch(/--shadow-sheet:\s*0 -8px 24px rgb\(0 0 0 \/ 0\.5\);/);
    }
  });
  it("the paper, the ruled edge, the title font and the corners are shared tokens", () => {
    const plain = cssRules(css).filter((r) => r.selector === ":root" && r.at.length === 0);
    const light = plain.map((r) => r.body).join(" ");
    expect(light).toMatch(/--sheet:\s*#f7f2ea;/);
    expect(light).toMatch(/--tower:\s*#5b4636;/);
    expect(light).toMatch(
      /--font-title:\s*"Bricolage Grotesque", "Inter Variable", system-ui, sans-serif;/,
    );
    expect(light).toMatch(
      /--chart-rule:\s*inset 0 0 0 5px var\(--sheet\), inset 0 0 0 6px var\(--tower\);/,
    );
    for (const c of ["control", "card", "chip"])
      expect(light).toMatch(new RegExp(`--radius-${c}:\\s*0px;`));
    const darks = cssRules(css).filter((r) => r.body.includes("--bg: #151210"));
    expect(darks).toHaveLength(2);
    for (const d of darks) {
      expect(d.body).toMatch(/--sheet:\s*#211c18;/);
      expect(d.body).toMatch(/--tower:\s*#cbb9a2;/);
    }
  });
  it("each spring token is --ease-out unless the browser draws linear()", () => {
    const LINEAR = "@supports (transition-timing-function: linear(0, 1))";
    const base = cssRules(css).find(
      (r) => r.selector === ":root" && r.body.includes("--dur-fast"),
    )!;
    expect(base.at).toEqual([]);
    const sure = cssRules(css).filter((r) => r.at.includes(LINEAR));
    expect(sure.map((r) => r.selector)).toEqual([":root"]);
    for (const [k, s] of Object.entries(SPRING)) {
      expect(base.body).toContain(`--spring-${k}: var(--ease-out);`);
      expect(base.body).toContain(`--spring-${k}-d: ${s.ms}ms;`);
      expect(sure[0]!.body).toContain(`--spring-${k}: ${s.css};`);
      expect(sure[0]!.body).not.toMatch(/-d:/);
    }
  });
  it.each(CSS_FILES)("%s: a linear() curve is set only where the browser draws it", (f) => {
    const LINEAR = "@supports (transition-timing-function: linear(0, 1))";
    for (const r of cssRules(read(f)))
      if (!r.at.includes(LINEAR)) expect(r.body, `${f} ${r.selector}`).not.toMatch(/linear\(/);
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
  it("cssRules sees the token block", () => {
    expect(cssRules(css).some((r) => r.body.includes("--dur-fast: 150ms"))).toBe(true);
  });
});

describe("reduced motion (D2)", () => {
  it("the global rule spares data-rm-fade and data-rm-stroke", () => {
    const global = rm().find((r) => r.body.includes("animation-duration: 0.001ms"))!;
    expect(global.selector).toBe(
      "*:not([data-rm-fade]):not([data-rm-stroke]), *:not([data-rm-fade]):not([data-rm-stroke])::before, *:not([data-rm-fade]):not([data-rm-stroke])::after",
    );
    expect(rm().find((r) => r.selector === "[data-rm-fade]")?.body).toMatch(
      /transition-property:\s*opacity, visibility !important/,
    );
  });
  it("under reduced motion a stroke draws in --dur-fast", () => {
    expect(rm().find((r) => r.selector === "[data-rm-stroke]")?.body).toMatch(
      /animation-duration:\s*var\(--dur-fast\) !important/,
    );
    // A marked element that moves by a transition stays still, as under the global rule.
    expect(rm().find((r) => r.selector === "[data-rm-stroke]")?.body).toMatch(
      /transition-duration:\s*0\.001ms !important/,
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
    const found = UI_TSX.flatMap((f) => [...f.matchAll(tag)].map((m) => m[0]));
    expect(found.length).toBeGreaterThanOrEqual(7);
    for (const m of found) expect(m).toContain("data-rm-fade");
  });
});

describe("the command palette and the field shake (B8, D6)", () => {
  it("the command palette opens and closes at once", () => {
    const rules = cssRules(css);
    expect(
      rules.some((r) => r.selector.includes(".k-command") && /animation:\s*k-/.test(r.body)),
    ).toBe(false);
    const still = rules.find((r) => r.selector.includes('.k-overlay--still[data-state="closed"]'))!;
    expect(still.selector).toContain(".k-overlay--still,");
    expect(still.body).toMatch(/animation:\s*none/);
    // Later than the shared closed rule, so it wins at equal specificity.
    expect(rules.indexOf(still)).toBeGreaterThan(
      rules.findIndex((r) => r.selector.startsWith('.k-overlay[data-state="closed"]')),
    );
  });
  it("the palette's overlay is the still one", () => {
    expect(commandPalette).toMatch(/className="k-overlay k-overlay--still"/);
  });
  it("the field shake uses the tokens", () => {
    expect(css).toMatch(/animation:\s*k-shake var\(--dur-slow\) var\(--ease-in-out\) 1;/);
  });
});

describe("toasts (D4, D5)", () => {
  it("enter by transition from below and swipe down", () => {
    const rules = cssRules(css);
    expect(
      rules.find((r) => r.at.includes("@starting-style") && r.selector.includes(".k-toast"))?.body,
    ).toMatch(/transform:\s*translateY\(100%\)/);
    expect(rules.find((r) => r.selector === '.k-toast[data-swipe="move"]')?.body).toMatch(
      /translateY\(var\(--radix-toast-swipe-move-y\)\)/,
    );
  });
  it("the rise is only for Radix toasts, not the update banner that borrows .k-toast", () => {
    const rules = cssRules(css);
    const rise = rules.filter(
      (r) =>
        r.selector.split(",").some((s) => s.trim().startsWith(".k-toast")) &&
        (r.at.includes("@starting-style") || /(^|;)\s*transition:/.test(r.body)) &&
        !r.selector.includes("data-swipe"),
    );
    expect(rise.length).toBeGreaterThan(0);
    for (const r of rise) expect(r.selector).toMatch(/^\.k-toast\[data-(state|rm-fade)\]/);
  });
  it("leave the way they came, and only fade under reduced motion", () => {
    expect(frames("k-toast-out")).toMatch(/opacity:\s*0; transform:\s*translateY\(100%\)/);
    const rmExit = rm().find((r) =>
      r.selector.includes('.k-toast[data-rm-fade][data-state="closed"]'),
    );
    expect(rmExit?.body).toMatch(/animation-name:\s*k-fade-out-plain/);
  });
});

describe("presses and hovers (E3, E4, E5, E7)", () => {
  const PRESS = [".ex-choice", ".ex-piece", ".ex-pair"];
  it.each(PRESS)("%s presses 1px at once and lets go in --dur-fast", (sel) => {
    const active = cssRules(css).find((r) => r.selector.startsWith(`${sel}:active`))!;
    expect(active.body).toMatch(/transform:\s*translateY\(1px\)/);
    expect(active.body).toMatch(/transition-duration:\s*0s/);
    expect(cssRules(css).find((r) => r.selector === sel)!.body).toMatch(
      /transform var\(--dur-fast\) var\(--ease-out\)/,
    );
  });
  it("rows tint on press and do not move", () => {
    const row = cssRules(css).find((r) => r.selector.startsWith(".k-row:active"))!;
    expect(row.body).toMatch(/background:\s*var\(--surface-2\)/);
    expect(row.body).not.toMatch(/transform/);
  });
  it("no hover shade outside a hover-capable pointer (E4)", () => {
    const loose = cssRules(css).filter(
      (r) =>
        r.selector.includes(":hover") &&
        !r.at.some((a) => a.includes("(hover: hover) and (pointer: fine)")),
    );
    expect(loose.map((r) => r.selector)).toEqual([]);
  });
});

describe("the lesson's progress bar (G9, G10)", () => {
  it("draws its share by scale from the left, with no shine", () => {
    const bar = cssRules(read("src/lessonFrame.css")).filter(
      (r) => /^\.k-lesson-bar(\[data-motion="on"\])?::before$/.test(r.selector) && !r.at.length,
    );
    const body = bar.map((r) => r.body).join("\n");
    expect(body).toMatch(/transform:\s*scaleX\(var\(--share\)\)/);
    expect(body).toMatch(/transform-origin:\s*left/);
    expect(body).toMatch(/transition:\s*transform var\(--dur-slow\) var\(--ease-out\)/);
    expect(body).not.toMatch(/width var/);
    expect(css).not.toMatch(/ex-shine|ex-progress-shine/);
  });
});

describe("pairs (G8)", () => {
  it("the line draws in --dur and the matched pair bounces on the pop spring", () => {
    const rules = cssRules(css);
    expect(rules.find((r) => r.selector === ".practice-move .ex-pair-link line")!.body).toMatch(
      /animation:\s*ex-draw-line var\(--dur\) var\(--ease-out\) both,\s*ex-line-out var\(--spring-pop-d\) both/,
    );
    expect(rules.find((r) => r.selector === ".practice-move .ex-pair--match")!.body).toMatch(
      /^animation:\s*ex-bounce var\(--spring-pop-d\) var\(--spring-pop\);$/,
    );
  });
  it("a pair that left is not there anymore, and its place stays", () => {
    const rules = cssRules(read("src/exercise/exercise.css"));
    const of = (state: string) =>
      rules.filter((r) => r.selector.endsWith(` .ex-pair--${state}`) && !r.at.length);
    expect(of("done").map((r) => r.body)).toEqual(["visibility: hidden;"]);
    // Green while it leaves, also where nothing moves.
    expect(of("match").at(-1)!.body).toMatch(/visibility:\s*visible/);
  });
});

describe("the panel after an answer (G5)", () => {
  it("rises in --dur, and only fades with Movement off", () => {
    const rules = cssRules(read("src/lessonFrame.css"));
    const way = (on: string) =>
      rules.find((r) => r.selector === `.k-result[data-motion="${on}"]`)!.body;
    expect(way("on")).toMatch(/animation:\s*k-result-in var\(--dur\) var\(--ease-out\)/);
    expect(way("off")).toMatch(/animation:\s*k-appear var\(--dur-fast\)/);
  });
  it("the round tick grows and draws itself only where the panel moves", () => {
    const tick = cssRules(css).filter((r) => /ex-tick-(grow|draw)/.test(r.body));
    expect(tick.map((r) => r.selector)).toEqual([
      '.k-result[data-motion="on"] .ex-tick circle',
      '.k-result[data-motion="on"] .ex-tick path',
    ]);
  });
});

describe("the chosen answer (G12, G13, G15)", () => {
  const rules = () => cssRules(read("src/exercise/exercise.css"));
  const body = (selector: string) => rules().find((r) => r.selector === selector)!.body;

  it("right: the tick draws at 150 ms, and one ring of 3 px leaves the answer in 300 ms", () => {
    expect(body(".practice-move .ex-mark--right path")).toMatch(
      /animation:\s*ex-mark-draw var\(--dur\) var\(--ease-out\) var\(--mark-delay, 150ms\) backwards/,
    );
    expect(body(".practice-move .ex-card:not(.ex-card--missed) .ex-choice--right::after")).toMatch(
      /animation:\s*ex-ring var\(--dur-slow\) var\(--ease-out\) 150ms/,
    );
    const ring = rules().filter((r) => r.at.includes("@keyframes ex-ring"));
    expect(ring.at(-1)!.body).toMatch(/0 0 0 3px/);
  });
  it("the sparks leave as the tick finishes, and end gone", () => {
    expect(body(".practice-move .ex-sparks i")).toMatch(
      /ex-spark-fly var\(--dur-slow\) var\(--ease-out\) calc\(300ms \+ var\(--d\)\) both/,
    );
    expect(
      rules()
        .filter((r) => r.at.includes("@keyframes ex-spark-fade"))
        .at(-1)!.body,
    ).toMatch(/opacity:\s*0/);
  });
  it("wrong: the right answer turns green after the shake has begun, and nothing leaves it", () => {
    expect(body(".practice-move .ex-card--missed .ex-choice--right")).toMatch(
      /transition-delay:\s*200ms/,
    );
    expect(css + read("src/exercise/exercise.css")).not.toMatch(
      /ex-card--missed \.ex-choice--right[^{]*\{[^}]*animation/,
    );
  });
  it("all of it waits for a system that allows movement", () => {
    for (const r of rules().filter((r) => r.selector.includes(".practice-move")))
      expect(r.at, r.selector).toContain("@media (prefers-reduced-motion: no-preference)");
  });
});

describe("a right answer (G14)", () => {
  it("Continue does not breathe", () => {
    expect(css).not.toMatch(/ex-breathe/);
  });
});

describe("the sheet (R6)", () => {
  const rules = () => cssRules(read("src/sheet.css"));
  const rule = (selector: string) =>
    rules()
      .filter((r) => r.selector === selector && r.at.length === 0)
      .map((r) => r.body)
      .join(" ");
  it("is part of the app's styles", () => {
    expect(css).toMatch(/@import "\.\/sheet\.css";/);
  });
  it("the word card's low height stands in one place", () => {
    const web = "../../apps/web/src";
    const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    // The same number is also a server's answer to a refused sign-in.
    const at = [...CSS_FILES, ...TS_FILES, ...files(web, [".css", ".ts", ".tsx"])].filter((f) =>
      code(f)
        .split("\n")
        .some((line) => /(?<![\w.])401(px)?\b(?!\.\d)/.test(line) && !line.includes("status")),
    );
    expect(at).toEqual(["src/styles.css"]);
    // The phone's home bar comes under it, and takes nothing of the sentence and its English.
    expect(css).toMatch(/--card-peek:\s*calc\(min\(401px, 50dvh\) \+ var\(--safe-bottom\)\);/);
  });
  it("the sheet's look and size hold at large text and with the keyboard", () => {
    const sheet = rule(".k-sheet");
    expect(sheet).toMatch(/background:\s*var\(--sheet\)/);
    // 78% of the screen, unless the caller says otherwise (Sheet.tsx sets --sheet-full).
    expect(sheet).toMatch(/--sheet-full:\s*78dvh/);
    expect(sheet).toMatch(/max-height:\s*var\(--sheet-full\)/);
    expect(rule('.k-sheet[data-size="peek"]:not([data-moving])')).toMatch(
      /max-height:\s*min\(var\(--sheet-full\), var\(--sheet-peek\)\)/,
    );
    expect(sheet).toMatch(/border-radius:\s*16px 16px 0 0/);
    expect(sheet).toMatch(/border-top:\s*1px solid var\(--line-strong\)/);
    expect(sheet).toMatch(/box-shadow:\s*var\(--shadow-sheet\)/);
    expect(sheet).toMatch(/bottom:\s*var\(--sheet-bottom\)/);
    // At the peek the height is capped too, never set.
    for (const r of rules().filter((r) =>
      /^\.k-sheet(\[[^\]]*\]|:not\([^)]*\))*$/.test(r.selector),
    ))
      expect(r.body, r.selector).not.toMatch(/(^|;)\s*height:/);
    const body = rule(".k-sheet-body");
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(body).toMatch(/min-height:\s*0/);
    expect(body).toMatch(
      /padding:\s*10px calc\(16px \+ var\(--safe-right\)\) calc\(20px \+ var\(--safe-bottom\)\)/,
    );
  });
  it("above the tab bar it ends at the bar's top; with the tabs live the scrim does too, and both go behind the bar", () => {
    expect(rule(".k-sheet[data-above]")).toMatch(/--sheet-bottom:\s*var\(--tabbar-h, 0px\)/);
    expect(rule('.k-sheet-scrim[data-live="tabs"]')).toMatch(/bottom:\s*var\(--tabbar-h, 0px\)/);
    // The phone's tab bar is at 30 (apps/web/src/index.css).
    expect(rule('.k-sheet[data-live="tabs"]')).toMatch(/z-index:\s*29/);
    expect(rule('.k-sheet-scrim[data-live="tabs"]')).toMatch(/z-index:\s*28/);
  });
  it("a leaving menu sheet lets a tap through; a leaving drag sheet takes it, to be caught", () => {
    const off = rules().filter((r) => /pointer-events:\s*none/.test(r.body));
    expect(off.map((r) => r.selector)).toEqual([
      '.k-sheet-scrim[data-state="closed"], .k-sheet--menu[data-state="closed"]',
    ]);
    expect(rule('.k-sheet[data-state="closed"]')).toMatch(/touch-action:\s*none/);
  });
  it("the gap's height is not inherited, so a pull restyles only the paper under the sheet", () => {
    const reg = read("src/sheet.css").match(/@property --sheet-over \{[^}]*\}/)![0];
    expect(reg).toMatch(/inherits:\s*false/);
    expect(reg).toMatch(/initial-value:\s*0px/);
    expect(rule(".k-sheet[data-above]::after")).toMatch(/--sheet-over:\s*inherit/);
  });
  it("the paper under the sheet goes 2 px up behind it, so no line shows where an edge falls between two pixels", () => {
    const paper = rule(".k-sheet::after");
    expect(paper).toMatch(/inset:\s*calc\(100% - 2px\) 0 auto/);
    // A pull lifts it 46.67 px and a spring less than 48.
    expect(paper).toMatch(/height:\s*66px/);
    // Behind the content, which reaches the same edge.
    expect(paper).toMatch(/z-index:\s*-1/);
    expect(rule(".k-sheet[data-above]::after")).toMatch(
      /height:\s*calc\(var\(--sheet-over, 0px\) \+ 2px\)/,
    );
  });
  it("the sheet itself has no focus ring, also after a key, and what is in it keeps its own", () => {
    // As heavy as styles.css's :focus-visible and earlier in the file, .k-sheet alone would lose.
    expect(rule(".k-sheet:focus-visible")).toMatch(/outline:\s*none/);
    const off = rules().filter((r) => /outline(-width|-style)?:\s*(none|0)/.test(r.body));
    expect(off.map((r) => r.selector)).toEqual([".k-sheet:focus-visible"]);
  });
  it("content starts right under a 32 px strip, and More's padding is 8, 16 and 12 px, as in the mock", () => {
    // 4 of the 32 px are the content's own, so a focus ring at its top is not cut off.
    expect(rule(".k-sheet-strip")).toMatch(/margin-bottom:\s*-4px/);
    const under = rule(".k-sheet-strip + .k-sheet-title, .k-sheet-strip + .k-sheet-body");
    expect(under).toMatch(/padding-top:\s*4px/);
    const more = rule('.k-sheet[data-live="tabs"] .k-sheet-body');
    expect(more).toMatch(/padding-top:\s*8px/);
    expect(more).toMatch(/padding-bottom:\s*12px/);
    const at = (s: string) => rules().findIndex((r) => r.selector === s);
    expect(at('.k-sheet[data-live="tabs"] .k-sheet-body')).toBeGreaterThan(
      at(".k-sheet[data-above] .k-sheet-body"),
    );
  });
  it("the handle is a 36 x 4 grip in a 32 px strip with a 44 px target (F19)", () => {
    expect(rule(".k-sheet-strip")).toMatch(/height:\s*32px/);
    expect(rule(".k-sheet-strip")).toMatch(/touch-action:\s*none/);
    expect(rule(".k-sheet-handle")).toMatch(/min-height:\s*44px/);
    const grip = rule(".k-sheet-handle::before");
    expect(grip).toMatch(/width:\s*36px/);
    expect(grip).toMatch(/height:\s*4px/);
    expect(grip).toMatch(/background:\s*var\(--ink-muted\)/);
    // Forced colors paint the handle's fill over, so it takes a system color.
    const forced = rules().find(
      (r) =>
        r.selector === ".k-sheet-handle::before" && r.at.includes("@media (forced-colors: active)"),
    );
    expect(forced?.body).toMatch(/background:\s*ButtonText/);
  });
  it("the menu sheet rises on the sheet spring and leaves in --dur", () => {
    expect(rule(".k-sheet--menu")).toMatch(
      /animation:\s*k-sheet-in var\(--spring-sheet-d\) var\(--spring-sheet\)/,
    );
    expect(rule('.k-sheet--menu[data-state="closed"]')).toMatch(
      /animation:\s*k-sheet-out var\(--dur\) var\(--ease-out\) forwards/,
    );
    const moves = rules().filter((r) => r.at.includes("@keyframes k-sheet-out"));
    expect(moves.at(-1)!.body).toMatch(/translateY\(calc\(100% \+ var\(--sheet-bottom\)\)\)/);
  });
  it("under reduced motion every sheet fades in 150 ms and nothing moves (F8)", () => {
    const quiet = (closed: boolean, off: boolean) =>
      rules().find(
        (r) =>
          r.selector.includes(".k-sheet--menu[data-rm-fade]") &&
          r.selector.includes('[data-state="closed"]') === closed &&
          r.selector.includes('[data-motion="off"]') === off &&
          r.at.includes(RM) === !off,
      )!;
    for (const off of [false, true]) {
      expect(quiet(false, off).body).toMatch(/animation:\s*k-appear var\(--dur-fast\)/);
      expect(quiet(true, off).body).toMatch(/animation:\s*k-fade-out-plain var\(--dur-fast\)/);
      for (const closed of [false, true])
        expect(quiet(closed, off).selector).toContain(".k-sheet-scrim--menu[data-rm-fade]");
    }
  });
});

describe("menus (R7)", () => {
  const rules = () => cssRules(read("src/menu.css"));
  const find = (selector: string, rm = false) =>
    rules()
      .filter((r) => r.selector === selector && r.at.includes(RM) === rm)
      .map((r) => r.body)
      .join(" ");
  it("a menu grows from its button in --dur-fast (D3)", () => {
    expect(css).toMatch(/@import "\.\/menu\.css";/);
    const open = find('.k-menu[data-state="open"]');
    expect(open).toMatch(/animation:\s*k-pop-in var\(--dur-fast\) var\(--ease-out\)/);
    expect(open).toMatch(
      /transform-origin:\s*var\(--radix-dropdown-menu-content-transform-origin\)/,
    );
    expect(find('.k-menu[data-state="closed"]')).toMatch(
      /animation:\s*k-fade-out-plain var\(--dur-fast\) var\(--ease-in-out\) forwards/,
    );
    expect(frames("k-pop-in")).toMatch(/transform:\s*scale\(0\.96\)/);
  });
  it("under reduced motion a menu fades and never grows (F8)", () => {
    expect(find('.k-menu[data-rm-fade][data-state="open"]', true)).toMatch(
      /animation-name:\s*k-appear/,
    );
    expect(find('.k-menu[data-rm-fade][data-state="closed"]', true)).toMatch(
      /animation-name:\s*k-fade-out-plain/,
    );
  });
});

describe("what opens over the page on a computer", () => {
  const all = CSS_FILES.flatMap((f) => cssRules(read(f)));
  it("menus, lists and popovers are one sheet in the tower's line, with no shadow", () => {
    const pop = cssRules(read("src/menu.css")).filter((r) =>
      r.selector.endsWith(":is(.k-popover, .k-select-content)"),
    );
    expect(pop).toHaveLength(1);
    expect(pop[0]!.at.join()).toMatch(/min-width: 700px/);
    expect(pop[0]!.body).toMatch(/border:\s*2px solid var\(--tower\)/);
    expect(pop[0]!.body).toMatch(/background:\s*var\(--sheet\)/);
    expect(pop[0]!.body).toMatch(/box-shadow:\s*none/);
  });
  it("in forced colors a word to learn is underlined, thinner when it comes again", () => {
    const forced = (selector: string) =>
      all
        .filter((r) => r.selector === selector && r.at.includes("@media (forced-colors: active)"))
        .map((r) => r.body)
        .join(" ");
    const word = '.k-tok[data-label="introduce"]';
    expect(forced(word)).toMatch(/text-decoration:\s*underline 2px/);
    expect(forced(`${word}[data-repeat]`)).toMatch(/text-decoration-thickness:\s*1px/);
  });
});

describe("switches and checkboxes (R7)", () => {
  const rules = () => cssRules(read("src/controls.css"));
  const rule = (selector: string) =>
    rules()
      .filter((r) => r.selector === selector && r.at.length === 0)
      .map((r) => r.body)
      .join(" ");
  it("the controls' sizes, edges and motion", () => {
    expect(css).toMatch(/@import "\.\/controls\.css";/);
    const track = rule(".k-switch");
    expect(track).toMatch(/width:\s*44px/);
    expect(track).toMatch(/height:\s*26px/);
    expect(track).toMatch(/border-radius:\s*999px/);
    expect(track).toMatch(/background:\s*var\(--ink-muted\)/);
    expect(track).toMatch(/transition:\s*background-color var\(--dur-fast\) var\(--ease-out\)/);
    expect(rule(".k-switch:checked")).toMatch(/background:\s*var\(--accent\)/);
    const knob = rule(".k-switch-knob");
    expect(knob).toMatch(/width:\s*20px/);
    expect(knob).toMatch(/height:\s*20px/);
    expect(knob).toMatch(/top:\s*3px/);
    expect(knob).toMatch(/left:\s*3px/);
    expect(knob).toMatch(/background:\s*var\(--sheet\)/);
    expect(knob).toMatch(/transition:\s*transform var\(--dur-fast\) var\(--ease-out\)/);
    expect(rule(".k-switch:checked + .k-switch-knob")).toMatch(/transform:\s*translateX\(18px\)/);
    const box = rule(".k-checkbox");
    expect(box).toMatch(/width:\s*20px/);
    expect(box).toMatch(/height:\s*20px/);
    expect(box).toMatch(/border:\s*1\.5px solid var\(--ink-muted\)/);
    const hit = rule(".k-checkbox::before");
    expect(hit).toMatch(/min-width:\s*44px/);
    expect(hit).toMatch(/min-height:\s*44px/);
    expect(hit).toMatch(/transform:\s*translate\(-50%, -50%\)/);
    expect(rule(".k-checkbox:checked")).toMatch(/background:\s*var\(--accent\)/);
    expect(rule(".k-checkbox-tick")).toMatch(/color:\s*var\(--accent-ink\)/);
    for (const r of rules()) {
      expect(r.body, r.selector).not.toMatch(/nowrap/);
      if (/label|k-check$/.test(r.selector))
        expect(r.body, r.selector).not.toMatch(/(^|;)\s*height:/);
    }
  });
  it("in forced colors the switch and its state stay visible", () => {
    const forced = (selector: string) =>
      rules()
        .filter((r) => r.selector === selector && r.at.includes("@media (forced-colors: active)"))
        .map((r) => r.body)
        .join(" ");
    expect(forced(".k-switch")).toMatch(/border:\s*1px solid ButtonText/);
    expect(forced(".k-switch-knob")).toMatch(/background:\s*ButtonText/);
    const on = forced(".k-switch:checked");
    expect(on).toMatch(/background:\s*Highlight/);
    expect(on).toMatch(/forced-color-adjust:\s*none/);
    expect(forced(".k-switch:checked + .k-switch-knob")).toMatch(/background:\s*HighlightText/);
  });
  it("in forced colors a checked box keeps its tick", () => {
    const forced = (selector: string) =>
      rules()
        .filter((r) => r.selector === selector && r.at.includes("@media (forced-colors: active)"))
        .map((r) => r.body)
        .join(" ");
    const box = forced(".k-checkbox:checked");
    expect(box).toMatch(/forced-color-adjust:\s*none/);
    expect(box).toMatch(/background:\s*Highlight/);
    const tick = forced(".k-checkbox:checked + .k-checkbox-tick");
    expect(tick).toMatch(/forced-color-adjust:\s*none/);
    expect(tick).toMatch(/(^|;)\s*color:\s*HighlightText/);
  });
  it("disabled dims the control and its row's label, never the line with the reason", () => {
    const dimmed = rules().filter((r) => /opacity:\s*0\.45/.test(r.body));
    expect(dimmed.map((r) => r.selector)).toEqual([
      '.k-switch-box:has(> [aria-disabled="true"]), .k-check-box:has(> [aria-disabled="true"])',
      'label:has(.k-switch[aria-disabled="true"]) .k-control-label, label:has(.k-checkbox[aria-disabled="true"]) .k-control-label',
    ]);
    expect(rules().filter((r) => /opacity/.test(r.body))).toEqual(dimmed);
  });
});

/** isComputer.ts in the app has the same words. */
const COMPUTER = "@media (min-width: 700px) and ((min-height: 560px) or (pointer: fine))";

describe("the page head (R8)", () => {
  const rules = () => cssRules(read("src/pageHead.css"));
  const rule = (selector: string, wide = false) =>
    rules()
      // A computer's sizes hang on the app's frame, which holds when a tablet's keyboard opens.
      .filter(
        (r) =>
          r.selector === (wide ? `:where(.shell[data-frame="computer"]) ${selector}` : selector),
      )
      .map((r) => r.body)
      .join(" ");
  it("the back link lies over the title, whose letters reach up out of its short line", () => {
    const back = rule(".k-pagehead-back");
    expect(back).toMatch(/position:\s*relative/);
    expect(back).toMatch(/z-index:\s*1/);
  });
  it("the head's sizes, rule and wrapping", () => {
    expect(css).toMatch(/@import "\.\/pageHead\.css";/);
    const head = rule(".k-pagehead");
    expect(head).toMatch(/padding-bottom:\s*14px/);
    expect(head).toMatch(/margin-bottom:\s*20px/);
    expect(head).toMatch(/border-bottom:\s*2px solid var\(--tower\)/);
    expect(rule(".k-pagehead", true)).toMatch(/margin-bottom:\s*28px/);
    const title = rule(".k-pagehead .k-pagehead-title");
    expect(title).toMatch(/font:\s*800 34px\/0\.95 var\(--font-title\)/);
    expect(title).toMatch(/text-wrap:\s*balance/);
    // It asks only for its longest word, so the action stays beside it and drops under it just
    // when that word does not fit.
    expect(title).toMatch(/(^|;)\s*width:\s*min-content/);
    expect(title).toMatch(/flex:\s*1 1 auto/);
    expect(title).toMatch(/overflow-wrap:\s*break-word/);
    expect(rule(".k-pagehead .k-pagehead-title", true)).toMatch(
      /font-size:\s*calc\(44px \* var\(--title-fit, 1\)\)/,
    );
    const row = rule(".k-pagehead-row");
    expect(row).toMatch(/flex-wrap:\s*wrap/);
    // No height of its own: with no action the title starts at the page's top padding.
    expect(row).not.toMatch(/height/);
    expect(row).toMatch(/align-items:\s*flex-end/);
    const back = rule(".k-pagehead-back");
    expect(back).toMatch(/min-height:\s*44px/);
    expect(back).toMatch(/margin:\s*-14px 0 2px/);
    // A link, or the button of a page that goes back by hand (Talk).
    const link = rules().find((r) => /^\.k-pagehead-back > a,/.test(r.selector));
    expect(link?.selector).toMatch(/,\s*\.k-pagehead-back > \.k-back$/);
    expect(link?.body).toMatch(/min-height:\s*44px/);
    const line = rule(".k-pagehead .k-pagehead-line");
    expect(line).toMatch(/font-size:\s*13px/);
    expect(line).toMatch(/max-width:\s*62ch/);
    expect(rule(".k-pagehead-title[data-focus-from-open]:focus")).toMatch(/outline:\s*none/);
  });
  it("a … in the head ends at the page's edge with its dots", () =>
    expect(rule(".k-pagehead-action > :is(.k-btn--icon, .lib-menu-btn)")).toMatch(
      /margin:\s*0 -10px -6px 0/,
    ));
  it("no other stylesheet targets the head", () => {
    const web = files("../../apps/web/src", [".css"]);
    expect(web.length).toBeGreaterThan(5);
    for (const f of [...CSS_FILES, ...web].filter((f) => !f.endsWith("pageHead.css")))
      expect(read(f), f).not.toMatch(/\.k-pagehead/);
  });
});

describe("the type scale", () => {
  it("has a token for each size of the scale", () => {
    const root = cssRules(css)
      .filter((r) => r.selector === ":root" && r.at.length === 0)
      .map((r) => r.body)
      .join(" ");
    const tokens = [...root.matchAll(/--fs-(\d+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]);
    const scale = [11, 12, 13, 15, 16, 17, 18, 19, 20, 22, 24, 28, 34, 44];
    expect(tokens).toEqual(scale.map((n) => [String(n), `${n}px`]));
  });
});

describe("reader word focus", () => {
  it("the selected reader word has a 2 px ring 3 px out", () => {
    const rule = cssRules(css).find(
      (r) => r.selector === '.k-tok[data-selected="true"]:focus-visible',
    );
    expect(rule?.body).toContain("outline-width: 2px;");
    expect(rule?.body).toContain("outline-offset: 3px;");
  });
});

describe("the 0.5.0 look", () => {
  // The buttons' rules leave out the reader's text and the book's page, at no specificity.
  const NOT_THE_TEXT = /:not\( ?:where\(:is\(\.book-flow, \.scroll-flow\) \*\) ?\)/g;
  const rules = () =>
    cssRules(read("src/look050.css")).map((r) => ({
      ...r,
      selector: r.selector.replace(NOT_THE_TEXT, ""),
    }));
  const IN = ':root [data-look="0.5"]';
  const HAS = ':root:has([data-look="0.5"])';
  const MOUSE = "@media (min-width: 700px) and (hover: hover) and (pointer: fine)";
  const body = (selector: string, at?: string) =>
    rules()
      .filter((r) => r.selector === selector && (at ? r.at.includes(at) : r.at.length === 0))
      .map((r) => r.body)
      .join(" ");

  it("no button's rule reaches the reader's text or the book's page", () => {
    const button = cssRules(read("src/look050.css")).filter((r) =>
      r.selector.startsWith(`${IN} .k-btn`),
    );
    expect(button.length).toBeGreaterThan(10);
    for (const r of button) expect(r.selector.search(NOT_THE_TEXT), r.selector).not.toBe(-1);
  });
  it("every rule needs the attribute, so a screen without it cannot change", () => {
    expect(css).toMatch(/@import "\.\/look050\.css";/);
    expect(rules().length).toBeGreaterThan(40);
    for (const r of rules()) {
      // Split a selector list at its own commas, not at those inside :is().
      for (const s of r.selector.split(/,(?![^(]*\))/).map((x) => x.trim()))
        expect(s).toMatch(
          /^:root \[data-look="0\.5"\] |^:root:has\(\[data-look="0\.5"\]\) \.k-(toast|select|menu)|^:root \.k-dialog\[data-look="0\.5"\]/,
        );
    }
  });
  it("buttons have the mock's sizes and wrap", () => {
    const btn = body(`${IN} .k-btn`);
    for (const d of ["height: auto", "min-height: 44px", "padding: 8px 18px", "font-size: 16px"])
      expect(btn).toContain(d);
    expect(body(`${IN} .k-btn`, MOUSE)).toContain("min-height: 40px");
    expect(body(`${IN} .k-btn.k-btn--lg`)).toMatch(/min-height: 48px; padding-inline: 22px/);
    expect(body(`${IN} .k-btn:is(:disabled, [aria-disabled="true"])`)).toContain("opacity: 0.45");
  });
  it("fields and selects have the darker edge", () => {
    const field = body(`${IN} :is(.k-input, .k-textarea, .k-select-trigger)`);
    for (const d of [
      "min-height: 44px",
      "border: 1.5px solid var(--ink-muted)",
      "background: var(--sheet)",
      "font-size: 16px",
    ])
      expect(field).toContain(d);
    expect(body(`${IN} .k-field[data-error] :is(.k-input, .k-textarea)`)).toContain(
      "border-color: var(--danger)",
    );
  });
  it("chips, tabs, rows and the toast have the mock's sizes", () => {
    expect(body(`${IN} .k-chip`)).toContain("min-height: 24px");
    expect(body(`${IN} .k-fchip`)).toContain("min-height: 36px");
    expect(body(`${IN} .k-fchip[aria-pressed="true"]`)).toContain("border-color: var(--tower)");
    expect(body(`${IN} .k-tabs-trigger`)).toContain("min-height: 36px");
    expect(body(`${IN} .k-tabs-list--ruled .k-tabs-trigger[data-state="active"]`)).toContain(
      "box-shadow: inset 0 -2px 0 var(--accent)",
    );
    expect(body(`${IN} .k-row`)).toMatch(/min-height: 60px; padding: 10px 0/);
    expect(body(`${HAS} .k-toast-action`)).toContain("min-height: 44px");
  });
  it("the chips' scrolling row leaves room round the first and the last chip", () => {
    // A row that scrolls clips what a chip draws or takes outside its box: its 44 px hit area
    // and its focus ring.
    expect(body(`${IN} .k-fchips`)).toContain("margin: -4px; padding: 4px;");
  });
  it("links have the mock's sizes, and a link inside a sentence keeps the sentence's", () => {
    const link = body(`${IN} .k-link:not(.topic-practice-link)`);
    for (const d of ["min-height: 44px", "gap: 6px", "font-size: 16px", "font-weight: 600"])
      expect(link).toContain(d);
    expect(body(`${IN} .k-link.k-link--sm`)).toMatch(/min-height: 32px; font-size: 13px/);
    expect(body(`${IN} .k-link.k-link--danger`)).toContain("color: var(--danger)");
    expect(body(`${IN} .k-link[aria-disabled="true"]`)).toContain("color: var(--ink-muted)");
  });
  it("a play button keeps the mock's edge", () => {
    expect(body(`${IN} .play-btn.k-btn--icon`)).toContain("border: 1px solid var(--line-strong)");
  });
  it("in forced colors a disabled field is dimmed once, by the system's own gray", () => {
    const forced = body(
      `${IN} :is(.k-input, .k-textarea, .k-select-trigger):is(:disabled, [aria-busy="true"])`,
      "@media (forced-colors: active)",
    );
    expect(forced).toContain("opacity: 1");
  });
  it("in forced colors the chosen ruled tab keeps its rule", () => {
    const forced = body(
      `${IN} .k-tabs-list--ruled .k-tabs-trigger[data-state="active"]`,
      "@media (forced-colors: active)",
    );
    expect(forced).toContain("border-bottom: 2px solid Highlight");
  });
  it("the menu looks like the select's list", () => {
    expect(body(`${HAS} .k-menu`)).toContain("border-color: var(--line-strong)");
    const item = body(`${HAS} .k-menu-item`);
    for (const d of ["padding: 0 10px", "font-size: 15px", "line-height: 1.3"])
      expect(item).toContain(d);
    expect(body(`${HAS} .k-menu-item`, "@media (pointer: fine)")).toContain("min-height: 36px");
    expect(body(`${HAS} .k-menu-item:focus-visible`)).toContain("background: var(--sheet)");
    expect(
      body(`${HAS} .k-menu-item:hover`, "@media (hover: hover) and (pointer: fine)"),
    ).toContain("background: var(--sheet)");
  });
  it("the dialog has the mock's look", () => {
    const DLG = ':root .k-dialog[data-look="0.5"]';
    expect(body(`${DLG} .k-btn--ghost`)).toContain("padding-inline: 12px");
    expect(body(DLG)).toContain("padding: 20px");
    expect(body(DLG)).toContain("border: 2px solid var(--tower)");
    expect(body(DLG)).toContain("background: var(--sheet)");
    expect(body(`${DLG} .k-dialog-title`)).toMatch(/margin-bottom: 10px; font-size: 17px/);
    expect(body(DLG)).toContain("width: min(480px, calc(100vw - 40px))");
    expect(body(`${DLG} .k-dialog-actions`)).toMatch(
      /gap: 12px; bottom: -20px; margin-bottom: -20px; padding-bottom: 20px; background: var\(--sheet\)/,
    );
  });
  it("the error box, the empty state and the notice line have the mock's look", () => {
    const error = body(`${IN} .error-notice`);
    for (const d of [
      "padding: 14px 16px",
      "border: 1px solid var(--line-strong)",
      "box-shadow: inset 0 2px 0 var(--danger)",
      "background: none",
      "gap: 14px",
      "font-size: 16px",
    ])
      expect(error).toContain(d);
    const empty = body(`${IN} .k-empty`);
    for (const d of [
      "align-items: flex-start",
      "text-align: left",
      "max-width: 40ch",
      "gap: 10px",
      "font-size: 16px",
    ])
      expect(empty).toContain(d);
    // The description often says what to do: it is in the ink, and the title is no heavier.
    expect(empty).toContain("color: var(--ink)");
    const title = body(`${IN} .k-empty-title`);
    expect(title).toContain("font-family: var(--font-ui)");
    expect(title).toContain("font-weight: 400");
    const notice = body(`${IN} .k-notice`);
    for (const d of [
      "padding: 10px 0",
      "border-bottom: 1px solid var(--line-strong)",
      "font-size: 13px",
      "color: var(--ink)",
    ])
      expect(notice).toContain(d);
  });
  it("on a computer the error box and the empty state are 15 px, as the text beside them", () => {
    const small = body(
      `${IN} :is(.k-btn, .k-row, .error-notice, .k-empty, .k-empty-title)`,
      COMPUTER,
    );
    expect(small).toContain("font-size: 15px");
  });
  it("what is drawn smaller than 44 px has a 44 px hit area", () => {
    const hit = body(
      `${IN} :is(.k-link--sm, .k-fchip, .k-tabs-trigger, .k-select-trigger--row, .k-btn--icon)::before`,
    );
    expect(hit).toMatch(/min-width: 44px; height: 44px; transform: translate\(-50%, -50%\)/);
  });
});

describe("what wins inside the 0.5.0 look", () => {
  /** Ids, classes and types of a selector as one number; :is, :not and :has count their first best. */
  function weight(selector: string): number {
    let inside = 0;
    const rest = selector.replace(/:(is|not|has)\(([^()]*)\)/g, (_, __, list: string) => {
      inside += Math.max(...list.split(",").map((s) => weight(s.trim())));
      return "";
    });
    const count = (re: RegExp) => rest.match(re)?.length ?? 0;
    return (
      inside +
      count(/#[\w-]+/g) * 10000 +
      count(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) * 100 +
      count(/(?<![\w\-.#:["=])[a-z]+(?![\w\-"=\]])/g)
    );
  }
  /** The value `el` gets: the heaviest matching rule, the later one on a tie. */
  function wins(el: Element, sheets: string, read: (body: string) => string | undefined) {
    let best = -1;
    let value: string | undefined;
    for (const r of cssRules(sheets)) {
      if (r.at.some((a) => a !== "@media (hover: hover) and (pointer: fine)")) continue;
      const v = read(r.body);
      if (v === undefined) continue;
      for (const s of r.selector.split(/,(?![^(]*\))/).map((x) => x.trim())) {
        if (s.includes("::")) continue;
        // The pointer is on the element and pressed.
        const w = weight(s);
        if (w >= best && el.matches(s.replace(/:(hover|active)/g, ""))) [best, value] = [w, v];
      }
    }
    return value;
  }
  const declared = (body: string, prop: string) =>
    new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`).exec(body)?.[1]?.trim();
  const side = (which: "left" | "right") => (body: string) => {
    let value: string | undefined;
    for (const d of body.split(";")) {
      const [prop, v = ""] = d.split(":").map((x) => x.trim());
      const p = v.split(/\s+/);
      if (prop === `padding-${which}` || prop === "padding-inline") value = v;
      else if (prop === "padding")
        value = which === "left" ? (p[3] ?? p[1] ?? p[0]) : (p[1] ?? p[0]);
    }
    return value;
  };
  const inLook = (html: string) => {
    document.body.innerHTML = `<div data-look="0.5">${html}</div>`;
    return document.body.firstElementChild!;
  };

  it("a disabled row does not tint under the pointer or a press", () => {
    const sheets = css + read("src/look050.css");
    const background = (b: string) => declared(b, "background");
    const rows = inLook(
      `<button class="k-row"></button><button class="k-row" disabled></button>
       <button class="k-row" aria-disabled="true"></button><a class="k-row" aria-disabled="true"></a>`,
    ).children;
    expect([...rows].map((r) => wins(r, sheets, background))).toEqual([
      "var(--sheet)",
      "none",
      "none",
      "none",
    ]);
  });
  it("in the look, the play button's edge and the menu's tint beat the older rules", () => {
    const sheets = css + read("src/menu.css") + read("src/look050.css");
    const play = inLook(
      `<button class="k-btn k-btn--ghost k-btn--sm k-btn--icon play-btn"></button>`,
    );
    expect(wins(play.children[0]!, sheets, (b) => declared(b, "border"))).toBe(
      "1px solid var(--line-strong)",
    );
    document.body.innerHTML = `<div class="k-popover k-menu"><button class="k-menu-item"></button></div>
      <div data-look="0.5"></div>`;
    const item = document.querySelector(".k-menu-item")!;
    expect(wins(item, sheets, (b) => declared(b, "background"))).toBe("var(--sheet)");
    expect(wins(item, sheets, (b) => declared(b, "font-size"))).toBe("15px");
  });
  it("a dialog's own form keeps its column, also with the attribute on it", () => {
    // The app's rule for a form that is the dialog's direct child (library.css).
    const sheets = `${css}
      .lib-form { display: flex; flex-direction: column; gap: 16px; }
      ${read("src/look050.css")}`;
    document.body.innerHTML = `<div class="k-dialog" data-look="0.5">
      <form class="lib-form"></form><form class="lib-form" data-look="0.5"></form></div>`;
    for (const form of document.querySelectorAll("form"))
      expect([
        wins(form, sheets, (b) => declared(b, "display")),
        wins(form, sheets, (b) => declared(b, "gap")),
      ]).toEqual(["flex", "16px"]);
  });
  it("a field keeps the room for its icon and its button", () => {
    // The app's own rules (grammar.css, reader.css), which the look has to leave room for.
    const sheets = `${css}
      .grammar-search .k-input { padding-left: 32px; }
      .contents-search .k-input { padding: 0 34px; }
      ${read("src/look050.css")}`;
    const fields = inLook(
      `<input class="k-input">
       <label class="grammar-search"><svg></svg><input class="k-input"></label>
       <label class="contents-search"><svg></svg><input class="k-input"><button></button></label>`,
    ).querySelectorAll("input");
    expect(
      [...fields].map((f) => [wins(f, sheets, side("left")), wins(f, sheets, side("right"))]),
    ).toEqual([
      ["12px", "12px"],
      ["38px", "12px"],
      ["38px", "44px"],
    ]);
  });
});

describe("the select's list in forced colors", () => {
  it("the option the keys are on keeps an outline", () => {
    const forced = cssRules(css)
      .filter(
        (r) =>
          r.selector === ".k-select-item[data-highlighted]" &&
          r.at.includes("@media (forced-colors: active)"),
      )
      .map((r) => r.body)
      .join(" ");
    expect(forced).toMatch(/outline:\s*2px solid Highlight/);
    expect(forced).toMatch(/outline-offset:\s*-2px/);
  });
});

describe("the shared parts are even", () => {
  const all = (f: string) => cssRules(read(`src/${f}`));
  const z = (f: string, selector: string) =>
    /z-index:\s*(\d+)/.exec(all(f).find((r) => r.selector === selector)!.body)?.[1];
  it("dialogs and sheets are on one level, so the last one opened dims what is under it", () => {
    const level = z("sheet.css", ".k-sheet");
    expect(z("sheet.css", ".k-sheet-scrim")).toBe(level);
    expect(z("styles.css", ".k-overlay")).toBe(level);
    expect(z("styles.css", ".k-dialog")).toBe(level);
  });
  it("folds and small quiet buttons are pressed on 44 px", () => {
    const press = all("styles.css").find((r) => /\.k-press.*::before/.test(r.selector))!;
    expect(press.selector).toContain(".k-disclosure > summary");
    expect(press.body).toMatch(/height:\s*44px/);
  });
  it("Literata has its real italic, from the package, and nothing else brings the file", () => {
    const faces = CSS_FILES.flatMap((f) => read(f).match(/@font-face \{[^}]*\}/g) ?? []);
    const italic = faces.filter((f) => f.includes("literata-latin-wght-italic.woff2"));
    expect(italic).toHaveLength(1);
    expect(italic[0]).toContain('font-family: "Literata Variable"');
    expect(italic[0]).toMatch(/font-style: italic/);
    expect(italic[0]).toMatch(/unicode-range/);
    // A package's name in url() is looked up from the app, which hasn't got it: the font is lost.
    const file = /url\("(\.[^"]+)"\)/.exec(italic[0]!)?.[1] ?? "no relative path";
    expect(existsSync(new URL(file, import.meta.url)), file).toBe(true);
  });
  it("small heads have more space between their words, said once", () => {
    const heads = all("look050.css").filter((r) => /word-spacing:\s*0\.1em/.test(r.body));
    expect(heads).toHaveLength(1);
    for (const c of [".k-section-title", ".k-dialog-title"])
      expect(heads[0]!.selector).toContain(c);
    expect(all("sheet.css").find((r) => r.selector === ".k-sheet-title")!.body).toMatch(
      /word-spacing:\s*0\.1em/,
    );
  });
});

describe("the word card's sheet moves on layers of its own", () => {
  const HELD = ".k-sheet:is([data-held], [data-moving])";
  const layer = (file: string, selector: string) =>
    cssRules(read(file)).find((r) => r.selector.replace(/\s+/g, " ").trim() === selector)?.body;
  it("the sheet, and the parts that keep their own place in it", () => {
    expect(layer("src/sheet.css", HELD)).toMatch(/will-change: transform/);
    expect(layer("src/wordCard.css", `${HELD} :is(.k-wc-in, .k-wc-foot)`)).toMatch(
      /will-change: transform/,
    );
    expect(layer("src/wordCard.css", `${HELD} :is(.k-wc-tabs, button.k-card-details)`)).toMatch(
      /will-change: opacity/,
    );
  });
});
