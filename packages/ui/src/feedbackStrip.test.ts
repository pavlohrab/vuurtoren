/**
 * The hit note and the translation in the feedback strip after an exercise ("Not quite", "Yes")
 * are text: at least 4.5:1 on the strip in the light and the dark theme. Read from styles.css,
 * so a change to a token or to the strip's tint is checked too.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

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
  for (const name of ["surface", "ink", "ink-muted", "success", "danger"]) {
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

describe("feedback strip", () => {
  for (const [theme, t] of Object.entries(THEMES))
    for (const strip of ["right", "wrong"])
      for (const text of ["explanation", "translation"])
        it(`${theme}, ${strip}: .ex-${text} is at least 4.5:1`, () => {
          const bg = colour(declared(`.ex-strip--${strip}`, "background"), t);
          const ink = colour(declared(`.ex-strip .ex-${text}`, "color"), t);
          expect(contrast(ink, bg)).toBeGreaterThanOrEqual(4.5);
        });
});
