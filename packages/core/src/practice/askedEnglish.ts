import type { WordData } from "./types.js";

type Asked = Pick<WordData, "lemma" | "glosses">;

const LETTER = "[\\p{L}'-]";
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The word itself, with no letters beside it. */
const itself = (lemma: string) => new RegExp(`(?<!${LETTER})${literal(lemma)}(?!${LETTER})`, "giu");

/** Its plural: "boodschappen" for "boodschap". Shorter words are too often a part of others. */
function pluralIn(lemma: string, inside: string): string | undefined {
  if (lemma.length < 3) return undefined;
  const plural = new RegExp(`^${literal(lemma)}(?:\\p{L}?en|'?s)$`, "iu");
  return inside.split(/[^\p{L}'-]+/u).find((w) => plural.test(w));
}

/** The stems a form can have: "huizen" is "huis", and "gewerkt" is "werk" as "werken" is. */
function stems(form: string): string[] {
  const w = form.toLowerCase();
  return [w, w.replace(/^ge(?=\p{L}{3})/u, "")].flatMap((x) =>
    ["", "'?s", "e?n", "e", "(?:tj|j)es?", "[td]en?", "[td]e?"].flatMap((end) => {
      const stem = x.replace(new RegExp(`${end}$`, "u"), "");
      return stem.length < 2
        ? []
        : [
            stem
              .replace(/z$/, "s")
              .replace(/v$/, "f")
              .replace(/(\p{L})\1/gu, "$1"),
          ];
    }),
  );
}

/** Beside the gap stand only an article or forms of the word, which give the answer away. */
function onlyItself(lemma: string, gap: string): boolean {
  const its = new Set(stems(lemma));
  return gap
    .split(/[^\p{L}'-]+/u)
    .filter(Boolean)
    .every((w) => /^(?:de|het)$/i.test(w) || stems(w).some((x) => its.has(x)));
}

/** Brackets inside brackets go, and their words stay: "(gaan (naar))" is "(gaan naar)". */
function flat(gloss: string): string {
  let depth = 0;
  const out = [...gloss].filter((c) => {
    if (c === "(") return depth++ === 0;
    return c !== ")" || --depth === 0;
  });
  return depth === 0 ? out.join("") : gloss;
}

function read({ lemma, glosses }: Asked): { english?: string; plural?: string } {
  if (!glosses[0]) return {};
  const gloss = flat(glosses[0]);
  const outside = gloss.replace(/\([^)]*\)/g, " ");
  // The English is the same word ("drug"): there is nothing to hide.
  if (!outside.trim() || itself(lemma).test(outside)) return { english: gloss };
  let plural: string | undefined;
  const english = gloss
    .replace(/\s*\(([^)]*)\)/g, (part, inside: string) => {
      const gap = inside.replace(itself(lemma), "…");
      if (gap !== inside) return onlyItself(lemma, gap) ? "" : ` (${gap})`;
      const its = pluralIn(lemma, inside);
      plural ??= its;
      return its ? "" : part;
    })
    .trim()
    // The words that go with it stand last: "just, simply (nu …)".
    .replace(/^(\([^)]*…[^)]*\))\s*(.+)$/u, "$2 $1");
  return { english, ...(plural ? { plural } : {}) };
}

/**
 * The English that a question shows for a word. This text also decides which other words are right
 * (`sameAnswers`), so ask for both with it and never with `glosses[0]`. A part in brackets that has
 * the Dutch word keeps the words around it: "to ask (een vraag stellen)" is "to ask (een vraag …)".
 * One with its plural goes: "(boodschappen) groceries" is "groceries". So does one with only its
 * article or its forms: "house (het huis)" is "house".
 */
export const askedEnglish = (word: Asked): string | undefined => read(word).english;

/** The plural that `askedEnglish` left out. The English is right for it: "groceries". */
export const askedPlural = (word: Asked): string | undefined => read(word).plural;
