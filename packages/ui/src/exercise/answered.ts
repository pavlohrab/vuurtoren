/** The Dutch on the screen after an answer: which words open, and the sentence they stand in. */
import type { Exercise } from "@app/core";
import { fold } from "./shared.js";

const BLANK = "____";

/** Without case, accents and the punctuation around it: what a right answer may differ in. */
const loose = (w: string) =>
  fold(w)
    .normalize("NFD")
    .replace(/\p{M}|[’']/gu, "");

/** How the answer spells a word that was typed: "één" for "een". Another right word is itself. */
export const spelledAs =
  (answer: string) =>
  (written: string): string => {
    const words = answer.match(/[\p{L}\p{M}'’-]+/gu) ?? [];
    if (words.some((w) => w === written)) return written;
    return words.find((w) => loose(w) === loose(written)) ?? written;
  };

/** Both say the same words. */
const sameWords = (a: string, b: string) =>
  a.split(/\s+/).map(loose).join(" ") === b.split(/\s+/).map(loose).join(" ");

/**
 * What a question with a blank says besides its sentence: the verb to use, which is Dutch, and an
 * English line ("(lezen), perfect tense").
 */
const TAIL = /^([^]*?)(\s*\(\p{L}[^)]*\)\.?)(,[^]*)?$/u;

export function besides(text: string): { sentence: string; verb: string; english: string } {
  const [, sentence = text, verb = "", english = ""] =
    (text.includes(BLANK) && TAIL.exec(text)) || [];
  return { sentence, verb, english };
}

/**
 * The sentence that an answered question makes. `right` is a typed answer that counted: it can be
 * another word than `e.answer`.
 */
export function sentenceOf(e: Exercise, right: string | undefined): string {
  const word = right && !sameWords(right, e.answer) ? right : e.answer;
  if (e.prompt.sentence && word === e.answer) return e.prompt.sentence;
  const { sentence } = besides(e.prompt.text);
  if (!sentence.includes(BLANK)) return word;
  const gaps = sentence.split(BLANK).length - 1;
  const words = gaps > 1 ? word.split(/\s+/) : [word];
  // The words left over stand in the last gap.
  const last = words.splice(gaps - 1).join(" ");
  let n = 0;
  return sentence.replaceAll(BLANK, () => words[n++] ?? last);
}

/** The question itself is Dutch: a word or a sentence, and no English about a form. */
export const dutchQuestion = (e: Exercise): boolean =>
  e.kind === "separable"
    ? !/\s/.test(e.prompt.text)
    : e.kind !== "verb-form" || e.prompt.text.includes(BLANK);
