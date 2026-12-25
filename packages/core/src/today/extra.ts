/** The words of the slips Words you met while reading and Your mistakes, in Optional and Practice. */
import { splitMeaningKey } from "../meaning.js";

/** Fewest words a slip is shown for in Optional. */
const SLIP_MIN = 5;

export interface SlipWords {
  keys: string[];
  textId?: string;
}

/** A word tapped while reading a text. */
export interface Tap {
  key: string;
  textId: string;
  at: number;
}

const wordOf = (key: string): string => splitMeaningKey(key).lemma;
const wordsOf = (keys: ReadonlySet<string>): Set<string> => new Set([...keys].map(wordOf));

/**
 * Words of one text that were tapped, never practiced and are not in `out` (the plan, and what else
 * keeps a word away), each once under the key tapped last. `taps` has the older of two taps of one
 * time first. Words are compared by what stands before the `~`. `most` takes the text with the most
 * such words, and of two equal texts the one tapped last. `last` takes the text tapped last.
 */
export function metExtra(
  taps: readonly Tap[],
  practiced: ReadonlySet<string>,
  out: ReadonlySet<string>,
  o: {
    /** Fewest words of a text. */
    least?: number;
    pick?: "most" | "last";
    /** The keys that this device can ask. Only these count. */
    askable?: ReadonlySet<string>;
  } = {},
): SlipWords | null {
  const { least = SLIP_MIN, pick = "most", askable } = o;
  const gone = new Set([...wordsOf(practiced), ...wordsOf(out)]);
  const texts = new Map<string, Map<string, string>>();
  for (const { key, textId } of [...taps].reverse().sort((a, b) => b.at - a.at)) {
    const words = texts.get(textId) ?? new Map<string, string>();
    texts.set(textId, words);
    const word = wordOf(key);
    // By the whole key: of two meanings one can be askable and the other not.
    if (gone.has(word) || (askable && !askable.has(key))) continue;
    if (!words.has(word)) words.set(word, key);
  }
  const left = [...texts].filter(([, words]) => words.size >= Math.max(1, least));
  // Texts were added newest tap first and the sort is stable.
  if (pick === "most") left.sort((a, b) => b[1].size - a[1].size);
  const best = left[0];
  return best ? { keys: [...best[1].values()], textId: best[0] } : null;
}

/**
 * Words missed since `weekStart` that are not in the plan, newest miss first, each once under the key
 * missed last. Words are compared by what stands before the `~`.
 */
export function mistakesExtra(
  misses: readonly { key: string; at: number }[],
  inPlan: ReadonlySet<string>,
  weekStart: number,
  least = SLIP_MIN,
): SlipWords | null {
  const planned = wordsOf(inPlan);
  const words = new Map<string, string>();
  for (const { key, at } of [...misses].sort((a, b) => b.at - a.at)) {
    const word = wordOf(key);
    if (at >= weekStart && !planned.has(word) && !words.has(word)) words.set(word, key);
  }
  return words.size >= Math.max(1, least) ? { keys: [...words.values()] } : null;
}
