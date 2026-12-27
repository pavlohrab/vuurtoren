/** The sentence of a row of Words, and where the word stands in it. */
import { useQuery } from "@tanstack/react-query";
import { type StarterWord, starterKey } from "@app/anki";
import { meaningKey, normalizeKey, splitMeaningKey } from "@app/core";
import { loadStarterWords } from "../../services/starterWords.js";
import type { WordRow } from "./wordsList.js";

type Span = [start: number, end: number];

export interface RowSentence {
  text: string;
  /** Where the word stands in `text`; null when that is not known. */
  span: Span | null;
}

/** The sentences of the starter list, by the key of a word or of its second meaning. */
export type StarterSentences = ReadonlyMap<string, RowSentence>;

export function starterSentences(words: readonly StarterWord[]): StarterSentences {
  const out = new Map<string, RowSentence>();
  for (const w of words) {
    const key = starterKey(w);
    if (w.sentence && !out.has(key)) out.set(key, { text: w.sentence, span: w.mark ?? null });
    if (w.second)
      out.set(meaningKey(key, w.second.sense), { text: w.second.sentence, span: w.second.mark });
  }
  return out;
}

const read = async () => starterSentences(await loadStarterWords());
/** The sentences of the starter list: undefined until they are read. */
export const useStarterSentences = (): StarterSentences | undefined =>
  useQuery({
    queryKey: ["starter-sentences"],
    queryFn: read,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;

/**
 * The sentence that a row shows: the one the word was met in, else the one on its card or in the
 * book, else the starter list's. It reads nothing, so a list calls it for the rows that it draws.
 */
export function sentenceOf(row: WordRow, starter: StarterSentences): RowSentence | null {
  const here = row.entry?.sentence
    ? { text: row.entry.sentence, at: row.entry.sentenceHighlight }
    : row.sentence
      ? { text: row.sentence, at: row.sentenceHighlight }
      : null;
  if (here) {
    const { text, at } = here;
    return { text, span: at && at[1] > at[0] ? at : placeOf(row, text) };
  }
  // A meaning has a sentence of its own or none: the word's can be about another meaning.
  const listed = starter.get(row.key);
  if (!row.cardSentence) return listed ?? null;
  const { text, span } = fromCard(row.cardSentence, row.cardHighlight);
  if (span) return { text, span };
  const same = [listed, starter.get(splitMeaningKey(row.key).lemma)].find((s) => s?.text === text);
  return { text, span: same?.span ?? placeOf(row, text) };
}

const SIGNS: Record<string, string> = {
  "&quot;": '"',
  "&#39;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&nbsp;": " ",
  "&amp;": "&",
};
const plain = (s: string) => s.replace(/&(?:quot|#39|lt|gt|nbsp|amp);/g, (sign) => SIGNS[sign]!);

/** A card made in Vuurtoren keeps quotation marks and the like as HTML. */
export function fromCard(html: string, at: Span | undefined): RowSentence {
  if (!at) return { text: plain(html), span: null };
  const before = plain(html.slice(0, at[0]));
  const word = plain(html.slice(...at));
  return {
    text: before + word + plain(html.slice(at[1])),
    span: [before.length, before.length + word.length],
  };
}

const LETTER = "[\\p{L}\\p{M}\\p{N}]";
/** The first place of one of `forms` as whole words: "foto's" and "zee-egel" are one word each. */
function find(text: string, forms: readonly string[]): Span | null {
  const any = forms.map((f) => f.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|");
  const m = new RegExp(`(?<!${LETTER})(?:${any})(?!${LETTER}|-|['’]s)`, "iu").exec(text);
  return m ? [m.index, m.index + m[0].length] : null;
}

/** Longest first: "over" is also the start of "overeen". */
const PARTICLES =
  "overeen achter binnen buiten samen terug tegen voorbij door heen langs neer onder open over rond toe uit vast voor weer aan bij dicht los mee weg af in na om op"
    .split(" ")
    .sort((a, b) => b.length - a.length);

/**
 * Where a word stands in a sentence that does not mark it: the word itself, else a regular form of
 * it, else the verb of a separable one whose other part is there too. An irregular form is not
 * found, and then nothing is marked.
 */
function placeOf({ lemma }: WordRow, text: string): Span | null {
  const word = normalizeKey(lemma);
  if (!word) return null;
  const itself = find(text, [word, `${word}'s`, `${word}’s`]);
  if (itself || word.includes(" ")) return itself;
  const formed = find(text, regularForms(word));
  if (formed) return formed;
  for (const part of PARTICLES) {
    const verb = word.slice(part.length);
    if (!word.startsWith(part) || !/..en$/.test(verb)) continue;
    const joined = find(text, [
      ...participles(verb).map((p) => part + p),
      ...regularForms(verb).map((f) => part + f),
      `${part}te${verb}`,
    ]);
    if (joined) return joined;
    if (find(text, [part])) return find(text, [verb, ...regularForms(verb)]);
  }
  return null;
}

/** The stem of a verb as it is written: lopen, loop; bellen, bel; leven, leef; luisteren, luister. */
function stems(verb: string): string[] {
  const open = verb.replace(/en$/, "");
  const single = open.replace(/([bdfgklmnprst])\1$/, "$1");
  const long = open.replace(/(^|[^aeiou])([aeou])([bdfgklmnprstvz])$/, "$1$2$2$3");
  return [...new Set(single === open ? [open, long] : [single])].map((s) =>
    s.replace(/v$/, "f").replace(/z$/, "s"),
  );
}
const participles = (verb: string) =>
  stems(verb).flatMap((s) => [`ge${s}t`, `ge${s}d`, `ge${verb}`]);

function regularForms(word: string): string[] {
  const out = ["s", "en", "e", "je", "tje", "pje", "er"].map((end) => word + end);
  // kat, katten; boom, bomen; huis, huizen; brief, brieven.
  const long = word.replace(/([aeou])\1([^aeiou])$/, "$1$2");
  const soft = long.replace(/f$/, "v").replace(/s$/, "z");
  for (const s of [long, soft, word + word.at(-1)!]) if (s !== word) out.push(`${s}en`, `${s}e`);
  if (/..en$/.test(word))
    for (const s of stems(word))
      out.push(
        ...["", "t", "d", "te", "ten", "de", "den"].map((end) => s + end),
        ...participles(word),
      );
  return out;
}
