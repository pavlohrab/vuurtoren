/**
 * A meaning of a word is a key of its own: `bank~bench`, the lemma, `~`, and a slug of the sense's
 * English. It gets its own card and reviews; the plain lemma key stays
 * the word as a whole (and all history from before meanings). The slug is made here only, from
 * the English both dictionaries return, so every device names a meaning the same way.
 */
const SEP = "~";

/** "bank (money)" → "bank-money"; "to put, to place" → "put". At most four words. */
export function senseSlug(gloss: string): string {
  const first = gloss.split(/[;,]/)[0] ?? "";
  const words = first
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/^\s*to\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 4);
  return words.join("-");
}

/** The key of one meaning of `lemma`; the lemma itself when the English gives no slug. */
export function meaningKey(lemma: string, gloss: string): string {
  const slug = senseSlug(gloss);
  return slug ? `${lemma}${SEP}${slug}` : lemma;
}

/** A key's word and meaning: `bank~bench` → { lemma: "bank", sense: "bench" }. */
export function splitMeaningKey(key: string): { lemma: string; sense: string | null } {
  const at = key.indexOf(SEP);
  return at < 0
    ? { lemma: key, sense: null }
    : { lemma: key.slice(0, at), sense: key.slice(at + 1) };
}

/**
 * Whether a word is ignored, by its key or by the word before the `~`: a word ignored as a whole
 * is ignored in its meanings too. `ignored` answers for one key.
 */
export const isIgnored = (key: string, ignored: (key: string) => boolean): boolean =>
  ignored(key) || ignored(splitMeaningKey(key).lemma);

/** True for a meaning key (not a plain word key). */
export const isMeaningKey = (key: string): boolean => key.includes(SEP);

/**
 * Does `english` (a word's English in a sentence, or a sentence's) use the meaning `sense` (a
 * key's slug)? One of its words of three letters or more starts an English word ("bench" in
 * "benches"); a slug of short words only ("be") must be the whole English.
 */
export function englishFitsSense(sense: string, english: string): boolean {
  const words = sense.split("-").filter((w) => w.length > 2);
  if (!words.length) return senseSlug(english) === sense;
  return words.some((w) => new RegExp(`\\b${w}`, "i").test(english));
}
