/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { READING_THEME_TOKENS, type ReadingThemeName, readingThemeStyle } from "./readingThemes.js";
import { cssRules } from "./test-fixtures.js";

function luminance(hex: string): number {
  const c = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

/** `color-mix(in srgb, a p%, b)` of two hex colors, as the browser mixes them. */
function mix(a: string, b: string, p: number): string {
  const ch = (h: string, k: number) => parseInt(h.slice(k, k + 2), 16);
  return `#${[1, 3, 5]
    .map((k) =>
      Math.round(ch(a, k) * p + ch(b, k) * (1 - p))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const HL = ["yellow", "green", "blue", "pink", "purple"] as const;

/** The checks every set of highlight colors passes: ink on each highlight is AA text, and the
 * marks that sit on a highlight (to-learn line, learning dots, grammar line) are at least 3:1. */
function expectReadableHighlights(
  set: string,
  t: { ink: string; learn: string; known: string; muted: string; grammar: string },
  hl: Record<(typeof HL)[number], string>,
) {
  const learning = mix(t.known, t.muted, 0.8);
  for (const c of HL) {
    const bg = hl[c];
    expect(bg, `${set} --hl-${c}`).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(t.ink, bg), `${set} ink on ${c}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.learn, bg), `${set} to-learn line on ${c}`).toBeGreaterThanOrEqual(3);
    expect(contrast(learning, bg), `${set} learning on ${c}`).toBeGreaterThanOrEqual(3);
    expect(contrast(t.grammar, bg), `${set} grammar on ${c}`).toBeGreaterThanOrEqual(3);
  }
}

/** Tokens the reader and its marks read (styles.css, Reader). */
const READER_TOKENS = [
  "--bg",
  "--surface",
  "--ink",
  "--ink-muted",
  "--hairline",
  "--accent",
  "--known",
  "--learn",
  "--learn-soft",
  "--state-new-bg",
  "--state-new-line",
  "--state-learning-line",
  "--state-gloss-line",
  "--state-grammar-line",
  "--state-grammar-bg",
  "--hl-yellow",
  "--hl-green",
  "--hl-blue",
  "--hl-pink",
  "--hl-purple",
  "--sheet",
  "--tower",
];

/** The tint of a grammar mark: `color-mix(in srgb, <color> <share>%, transparent)`. */
function expectReadableTint(
  set: string,
  value: string | undefined,
  t: { bg: string; ink: string; grammar: string },
) {
  const m = value?.match(/^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, transparent\)$/);
  expect(m, `${set} --state-grammar-bg`).toBeTruthy();
  const over = (ground: string) => mix(m![1]!, ground, Number(m![2]) / 100);
  const tint = over(t.bg);
  expect(contrast(t.ink, tint), `${set} ink on the tint`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.grammar, tint), `${set} line on the tint`).toBeGreaterThanOrEqual(3);
  // The one ‹ › went to has the tint twice, and a line nearer to the ink (styles.css).
  const twice = over(tint);
  expect(contrast(t.ink, twice), `${set} ink on the current one`).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(mix(t.grammar, t.ink, 0.5), twice),
    `${set} line of the current one`,
  ).toBeGreaterThanOrEqual(3);
}

describe("reading themes", () => {
  for (const name of Object.keys(READING_THEME_TOKENS) as ReadingThemeName[]) {
    const t = READING_THEME_TOKENS[name];

    it(`${name}: sets every token the reader uses`, () => {
      const style = readingThemeStyle(name);
      for (const k of READER_TOKENS) expect(style[k], `${name} ${k}`).toBeTruthy();
    });

    it(`${name}: text is AA and word-state and grammar marks are at least 3:1`, () => {
      expect(contrast(t.ink, t.bg)).toBeGreaterThanOrEqual(7);
      expect(contrast(t.muted, t.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.muted, t.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.learnInk, t.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.ink, t.learnSoft)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.accentInk, t.accent)).toBeGreaterThanOrEqual(4.5);
      // The edge of a chosen color, on the bar over a selection.
      expect(contrast(t.tower, t.surface)).toBeGreaterThanOrEqual(3);
      for (const line of [t.learn, t.known, t.grammar, t.accent])
        expect(contrast(line, t.bg), `${name} ${line}`).toBeGreaterThanOrEqual(3);
      // The grammar line stays apart from the word-state colours.
      expect(t.grammar).not.toBe(t.learn);
      expect(t.grammar).not.toBe(t.known);
    });

    it(`${name}: a grammar mark's word and line stay readable on its tint`, () => {
      expectReadableTint(name, readingThemeStyle(name)["--state-grammar-bg"], t);
    });

    it(`${name}: ink and the marks stay readable on every highlight`, () => {
      const style = readingThemeStyle(name);
      const hl = Object.fromEntries(HL.map((c) => [c, style[`--hl-${c}`]!])) as Record<
        (typeof HL)[number],
        string
      >;
      expectReadableHighlights(name, t, hl);
    });
  }
});

describe("app theme highlights (styles.css)", () => {
  const rules = cssRules(readFileSync("src/styles.css", "utf8"));
  const prop = (body: string, k: string) => body.match(new RegExp(`${k}:\\s*(#[0-9a-f]{6})`))?.[1];
  const blocks = {
    light: rules.find(
      (r) => r.selector === ":root" && r.at.length === 0 && r.body.includes("--ink:"),
    ),
    "dark (system)": rules.find((r) => r.selector === ':root:not([data-theme="light"])'),
    "dark (chosen)": rules.find((r) => r.selector === ':root[data-theme="dark"]'),
  };

  for (const [set, rule] of Object.entries(blocks)) {
    it(`${set}: ink and the marks stay readable on every highlight`, () => {
      expect(rule, set).toBeDefined();
      const b = rule!.body;
      const t = {
        ink: prop(b, "--ink")!,
        learn: prop(b, "--learn")!,
        known: prop(b, "--known")!,
        muted: prop(b, "--ink-muted")!,
        grammar: prop(b, "--state-grammar-line")!,
      };
      const hl = Object.fromEntries(HL.map((c) => [c, prop(b, `--hl-${c}`)!])) as Record<
        (typeof HL)[number],
        string
      >;
      expectReadableHighlights(set, t, hl);
    });
  }

  for (const [set, rule] of Object.entries(blocks))
    it(`${set}: a grammar mark's word and line stay readable on its tint`, () => {
      const b = rule!.body;
      expectReadableTint(set, b.match(/--state-grammar-bg:\s*([^;]+)/)?.[1]?.trim(), {
        bg: prop(b, "--bg")!,
        ink: prop(b, "--ink")!,
        grammar: prop(b, "--state-grammar-line")!,
      });
    });

  it("the hold line has its own duration", () => {
    expect(rules.some((r) => r.body.includes("--dur-hold: 500ms"))).toBe(true);
  });
});
