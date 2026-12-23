/**
 * The title, the small lines and the note in the panel after an exercise are text: at least 4.5:1
 * on the plain and on the green panel, in the light and the dark theme, and so is Continue on its
 * green. Read from the CSS, so a change to a token or to the panel's tint is checked too.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = ["styles.css", "lessonFrame.css", "exercise/result.css"]
  .map((f) => readFileSync(`src/${f}`, "utf8"))
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)) as Rgb;
const mix = (a: Rgb, b: Rgb, p: number): Rgb => a.map((x, k) => x * p + b[k]! * (1 - p)) as Rgb;
function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

/** The tokens of a block that starts at `from` (the first definition of each after it). */
function tokens(from: number): Record<string, Rgb> {
  const out: Record<string, Rgb> = {};
  for (const name of ["surface-2", "sheet", "ink", "success"]) {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`).exec(css.slice(from));
    out[name] = hex(m![1]!);
  }
  return out;
}

/** A colour value: var(--x) or color-mix(in srgb, var(--x) N%, var(--y)). */
function colour(value: string, t: Record<string, Rgb>): Rgb {
  const m = /color-mix\(in srgb, var\(--([\w-]+)\) (\d+)%, var\(--([\w-]+)\)\)/.exec(value);
  if (m) return mix(t[m[1]!]!, t[m[3]!]!, Number(m[2]) / 100);
  const v = /var\(--([\w-]+)\)/.exec(value);
  return t[v![1]!]!;
}

/** The value of `prop` in the last rule whose selector list holds `selector`. */
function declared(selector: string, prop: string): string {
  let found: string | undefined;
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1]!.split(",").map((s) => s.trim());
    const decl = new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+);`).exec(m[2]!);
    if (selectors.includes(selector) && decl) found = decl[1]!.trim();
  }
  if (!found) throw new Error(`no ${prop} for ${selector}`);
  return found;
}

const THEMES = {
  light: tokens(css.indexOf(":root")),
  dark: tokens(css.indexOf(':root[data-theme="dark"]')),
};

const PANELS = { right: '.k-result[data-tone="right"]', wrong: ".k-result" };

describe("the panel after an answer", () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    for (const [tone, panel] of Object.entries(PANELS))
      it(`${theme}, ${tone}: its small lines are at least 4.5:1`, () => {
        const bg = colour(declared(panel, "background"), t);
        for (const line of [".ex-comes", ".ex-moved", ".ex-translation", ".ex-metin", ".k-link"]) {
          const ink = colour(declared(`.k-result ${line}`, "color"), t);
          expect(contrast(ink, bg)).toBeGreaterThanOrEqual(4.5);
        }
      });
    it(`${theme}: the title and Continue are at least 4.5:1 on their green`, () => {
      const bg = colour(declared(PANELS.right, "background"), t);
      const title = declared(".k-result.ex-strip--right .k-result-title", "color");
      expect(contrast(colour(title, t), bg)).toBeGreaterThanOrEqual(4.5);
      const button = `${PANELS.right} .k-btn--primary`;
      const fill = colour(declared(button, "background"), t);
      expect(contrast(colour(declared(button, "color"), t), fill)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
