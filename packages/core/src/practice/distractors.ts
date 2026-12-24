import { shuffle, type Rng } from "./rng.js";
import type { SameWord, WordData } from "./types.js";

/** Widest Zipf difference tried when the ±1 band holds too few candidates. */
const MAX_BAND = 8;

const firstGloss = (w: WordData): string | undefined => w.glosses[0];
const lc = (s: string) => s.toLowerCase();
/** Normalise one gloss into comparable meaning variants: lowercase, no parentheses, articles or "to ". */
function glossVariants(gloss: string): string[] {
  return gloss
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .split(/[,;/]/)
    .map((p) =>
      p
        .trim()
        .replace(/^(to|a|an|the)\s+/, "")
        .replace(/\s+/g, " "),
    )
    .filter(Boolean);
}

/** True when `hay` contains `needle` as whole words. */
const containsWords = (hay: string, needle: string) => ` ${hay} `.includes(` ${needle} `);

/**
 * Two glosses lists share a meaning when any normalised gloss of one equals, contains or is
 * contained by any normalised gloss of the other (whole words), e.g. "house" / "house, home".
 */
export function sharesMeaning(a: readonly string[], b: readonly string[]): boolean {
  const va = a.flatMap(glossVariants);
  const vb = b.flatMap(glossVariants);
  return va.some((x) => vb.some((y) => x === y || containsWords(x, y) || containsWords(y, x)));
}

/** The parts of a shown meaning, without those in brackets split: "so, therefore" is two. */
const shownParts = (gloss: string): string[] =>
  gloss
    .toLowerCase()
    .split(/[,;/](?![^(]*\))/)
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter(Boolean);

const withoutBrackets = (s: string) =>
  s
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .replace(/\s+/g, " ");

const nameOf = (word: string) => lc(word).replace(/^(de|het)\s+/, "");

/**
 * For a word and its shown English, the other words whose own English says all of it: "the" is
 * right for "de" and "het". What tells two words apart counts: "to work" is not "work", and
 * "you (plural)" is not every "you".
 */
export function sameAnswers(
  words: Iterable<SameWord & { glosses: readonly string[] }>,
): (asked: { word: string; pos?: string | undefined }, shown: string) => SameWord[] {
  const byPart = new Map<string, Map<string, SameWord>>();
  for (const { word, pos, glosses } of words)
    for (const part of glosses.flatMap(shownParts))
      for (const p of new Set([part, withoutBrackets(part)])) {
        let of = byPart.get(p);
        if (!of) byPart.set(p, (of = new Map()));
        if (!of.has(nameOf(word))) of.set(nameOf(word), { word, ...(pos ? { pos } : {}) });
      }
  return ({ word }, shown) => {
    const [first, ...rest] = shownParts(shown).map((p) => byPart.get(p));
    if (!first) return [];
    return [...first]
      .filter(([name]) => name !== nameOf(word) && rest.every((of) => of?.has(name)))
      .map(([, other]) => other);
  };
}

const isFamiliar = (w: WordData) => w.state === "known" || w.state === "learning";

/**
 * Pick `n` wrong options for `word` from `pool`.
 * Candidates share the POS, are never the word itself or a synonym (any gloss shared, see sharesMeaning),
 * lie within Zipf ±1 (widened stepwise until there are enough), and prefer words the
 * learner knows so that options are recognisable. Duplicates (case-insensitive) are removed.
 * `by: "lemma"` returns lemmas, `by: "gloss"` returns each candidate's first gloss, and a
 * function returns its result (a candidate it gives undefined for is skipped).
 * Returns fewer than `n` if the pool is too small.
 */
export function distractors(
  word: WordData,
  pool: readonly WordData[],
  n: number,
  rng: Rng,
  by: "lemma" | "gloss" | ((w: WordData) => string | undefined) = "lemma",
): string[] {
  return wrongChoices(word, pool, n, rng, by).map((c) => c.out);
}

/**
 * The wrong options of `distractors`, each with the word it is from. `anySort`: words of another
 * part of speech too.
 */
export function wrongChoices(
  word: WordData,
  pool: readonly WordData[],
  n: number,
  rng: Rng,
  by: "lemma" | "gloss" | ((w: WordData) => string | undefined),
  anySort = false,
): { w: WordData; out: string }[] {
  const output = (w: WordData): string | undefined =>
    typeof by === "function" ? by(w) : by === "gloss" ? firstGloss(w) : w.lemma;

  // Eligible candidates with their output string, deduplicated by that string.
  const seen = new Set<string>([lc(output(word) ?? word.lemma), lc(word.lemma)]);
  const eligible: { w: WordData; out: string }[] = [];
  for (const w of shuffle(pool, rng)) {
    const out = output(w);
    if (out === undefined || out === "" || w.key === word.key) continue;
    if (!anySort && w.pos !== word.pos) continue;
    if (lc(w.lemma) === lc(word.lemma)) continue;
    if (sharesMeaning(word.glosses, w.glosses)) continue; // synonym: two correct answers
    if (seen.has(lc(out))) continue;
    seen.add(lc(out));
    eligible.push({ w, out });
  }

  let band = 1;
  while (band < MAX_BAND && eligible.filter((c) => inBand(c.w, word, band)).length < n) band++;
  const inRange = eligible.filter((c) => inBand(c.w, word, band));
  const familiar = inRange.filter((c) => isFamiliar(c.w));
  const others = inRange.filter((c) => !isFamiliar(c.w));
  return [...familiar, ...others].slice(0, n);
}

function inBand(candidate: WordData, word: WordData, band: number): boolean {
  return Math.abs(candidate.zipf - word.zipf) <= band;
}
