import type { AnalyzedToken, SegmentPlan, TokenLabel } from "@app/core";
import { vi } from "vitest";

/**
 * Build tokens + one segment plan from a text. Words are \p{L}+ runs; `labels` maps a
 * word index (among words only) to its label (default "known"). `particles` maps the word
 * index of a detached particle to the word index of its verb.
 */
export function fixture(
  text: string,
  labels: Record<number, TokenLabel> = {},
  particles: Record<number, number> = {},
): { text: string; tokens: AnalyzedToken[]; plans: SegmentPlan[] } {
  const tokens: AnalyzedToken[] = [];
  const re = /\p{L}+|[^\p{L}\s]/gu;
  const wordIdx: number[] = [];
  for (const m of text.matchAll(re)) {
    const i = tokens.length;
    const isWord = /\p{L}/u.test(m[0]);
    if (isWord) wordIdx.push(i);
    tokens.push({
      i,
      text: m[0],
      lemma: m[0].toLowerCase(),
      alt_lemmas: [],
      pos: isWord ? "NOUN" : "PUNCT",
      morph: "",
      dep: "",
      head: i,
      sent: 0,
      start: m.index,
      end: m.index + m[0].length,
      is_word: isWord,
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: 4,
    });
  }
  for (const [p, v] of Object.entries(particles)) {
    const t = tokens[wordIdx[Number(p)] as number];
    if (t) t.particle_of = wordIdx[v] as number;
  }
  const plan: SegmentPlan = {
    segment: {
      index: 0,
      tokenStart: 0,
      tokenEnd: tokens.length,
      charStart: 0,
      charEnd: text.length,
    },
    tokens: tokens.map((t) => {
      const wi = wordIdx.indexOf(t.i);
      const label: TokenLabel = wi < 0 ? "nonword" : (labels[wi] ?? "known");
      return {
        i: t.i,
        label,
        key: wi < 0 ? null : t.lemma,
        pKnown: label === "learning" ? 0.6 : 0.9,
      };
    }),
    coverage: 0.96,
    newTypes: [],
    introduce: [],
    gloss: [],
    clozes: [],
  };
  return { text, tokens, plans: [plan] };
}

/** One CSS rule: its selector, its body and the at-rule preludes around it, outermost first. */
export interface CssRule {
  selector: string;
  body: string;
  at: string[];
  /** The rule stands inside another one. */
  nested?: true;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Every rule of a stylesheet, for tests that read CSS as text. Comments are dropped and
 * whitespace collapsed; keyframe stops come back as rules inside their `@keyframes`.
 */
export function cssRules(css: string): CssRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  const at: string[] = [];
  // What each open brace is: an at-rule (pushed on `at`) or a rule (its selector).
  const open: ({ kind: "at" } | { kind: "rule"; selector: string; start: number })[] = [];
  let mark = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      const prelude = squash(text.slice(mark, i));
      if (prelude.startsWith("@")) {
        at.push(prelude);
        open.push({ kind: "at" });
      } else {
        open.push({ kind: "rule", selector: prelude, start: i + 1 });
      }
      mark = i + 1;
    } else if (c === "}") {
      const top = open.pop();
      if (top?.kind === "rule") {
        const nested = open.some((o) => o.kind === "rule") || undefined;
        rules.push({
          selector: top.selector,
          body: squash(text.slice(top.start, i)),
          at: [...at],
          ...(nested && { nested }),
        });
      } else if (top?.kind === "at") {
        at.pop();
      }
      mark = i + 1;
    } else if (c === ";" && open.at(-1)?.kind !== "rule") {
      mark = i + 1; // a statement such as @import between rules
    }
  }
  return rules;
}

/**
 * Stubs `matchMedia`: a query in `matches` answers with its value, any other does not match.
 * Callers add `afterEach(() => vi.unstubAllGlobals())`.
 */
export function mockMatchMedia(matches: Record<string, boolean>): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches[query] ?? false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}
