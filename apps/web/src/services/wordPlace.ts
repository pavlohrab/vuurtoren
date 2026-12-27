/** A word as the exercises split them (WordText): inner apostrophes and hyphens stay in it. */
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;

const fold = (word: string) => word.normalize("NFC").toLocaleLowerCase("nl").replaceAll("’", "'");

/**
 * Where the card marks `form` in its sentence: the first whole word that is it. A form that is no
 * whole word there keeps the first place with its letters, and one that is not there marks nothing.
 */
export function wordPlace(sentence: string, form: string): [number, number] {
  const wanted = fold(form);
  for (const found of sentence.matchAll(WORD))
    if (fold(found[0]) === wanted) return [found.index, found.index + found[0].length];
  const at = sentence.toLocaleLowerCase().indexOf(form.toLocaleLowerCase());
  return at >= 0 ? [at, at + form.length] : [0, 0];
}
