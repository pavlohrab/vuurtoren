/**
 * A word's meaning in its sentence, not just its card's or its dictionary's first one.
 *
 * A card has one meaning and a dictionary entry several, and the reader used to take the first
 * whatever the sentence said: "zijn hond" got the verb card's "to be", "op de bank" could get
 * "bank", "vroeger" got "early". Three layers decide instead, none of them a rule per word:
 *
 * 1. The sentence (`meaningInSentence`), for content words: every sentence is translated
 *    offline and each word aligned to the English it became (made once per text, kept with it
 *    and synced to the phone). That English picks the matching meaning of the card or the
 *    dictionary; when it matches none and the aligner is sure, or the usual meaning is nowhere
 *    in the sentence's translation, the aligned English is shown, "in this sentence".
 * 2. Grammar (`contextGloss`), for the closed class the aligner cannot do: possessive
 *    determiners, by the analysis's `Poss=Yes`. A complete table, not a growing list. And "ze"
 *    or "zij" as the subject, by its verb's number: "ze denken" is "they", "ze denkt" "she".
 *    And "het" as a pronoun, which is "it"; the article is "the".
 * 3. Structure: a name (PROPN) and a diminutive are words of their own, never their lemma's
 *    card ("Kampen" is not "kamp", "bankje" is not "bank").
 */
import { meaningSenses } from "../reading/gloss.js";
import type { AnalyzedToken } from "../reading/types.js";
import { withoutSmallWords } from "./pairText.js";

/** Possessive determiners, by their form: the meaning is fixed by the grammar. */
const POSSESSIVE: Record<string, string> = {
  mijn: "my",
  "m'n": "my",
  jouw: "your",
  je: "your",
  uw: "your",
  zijn: "his",
  "z'n": "his",
  haar: "her",
  "d'r": "her",
  ons: "our",
  onze: "our",
  jullie: "your",
  hun: "their",
};

/** "ze" and "zij" as the subject, by the number of their finite verb. */
const SUBJECT_BY_NUMBER: Record<string, Record<string, string>> = {
  ze: { Sing: "she", Plur: "they" },
  zij: { Sing: "she", Plur: "they" },
};

/** "het" and its short form, "the" as an article and "it" as a pronoun. */
const HET = /^(het|['’]t)$/;

/** The number (Sing, Plur) of the finite verb of the clause `subject` is the subject of. */
function verbNumber(subject: AnalyzedToken, tokens: readonly AnalyzedToken[]): string | null {
  const at = (i: number) => (tokens[i]?.i === i ? tokens[i] : tokens.find((x) => x.i === i));
  const head = at(subject.head);
  if (!head) return null;
  // The head itself ("Ze denken"), else its finite auxiliary or copula ("Zij zijn thuis").
  const finite = [head, ...tokens.filter((x) => x.head === head.i && /^(aux|cop)/.test(x.dep))];
  const verb = finite.find((x) => /\bVerbForm=Fin\b/.test(x.morph ?? ""));
  return /\bNumber=(\w+)/.exec(verb?.morph ?? "")?.[1] ?? null;
}

/** A diminutive's singular form: "bankje", "bankjes" → "bankje"; null for other words. */
function diminutive(surface: string): string | null {
  const w = surface.toLocaleLowerCase("nl");
  const one = w.endsWith("jes") ? w.slice(0, -1) : w;
  return one.length > 3 && one.endsWith("je") ? one : null;
}

export interface ContextGloss {
  /** The meaning here, fixed by the grammar (possessives, "ze", "het"): use it as it is. */
  fixed?: string;
  /** Look this form up in the dictionary instead of the lemma (a name, a diminutive). */
  lemma?: string;
  /** The card matched by lemma is another word here: its meaning must not stand for this one. */
  notTheCard: boolean;
}

/**
 * Grammar and structure for a token: layers 2 and 3. `tokens`, the text's (or the sentence's),
 * lets a subject pronoun find its verb.
 */
export function contextGloss(t: AnalyzedToken, tokens?: readonly AnalyzedToken[]): ContextGloss {
  const surface = t.text.toLocaleLowerCase("nl");
  if (/\bPoss=Yes\b/.test(t.morph ?? "") && POSSESSIVE[surface])
    return { fixed: POSSESSIVE[surface], notTheCard: true };
  const byNumber = SUBJECT_BY_NUMBER[surface];
  if (byNumber && tokens && t.pos === "PRON" && t.dep.startsWith("nsubj")) {
    const number = verbNumber(t, tokens);
    const fixed = number ? byNumber[number] : undefined;
    // The same word as its card ("ze" is "she" or "they"): only the meaning is fixed here.
    if (fixed) return { fixed, notTheCard: false };
  }
  if (t.pos === "PRON" && HET.test(surface)) return { fixed: "it", notTheCard: false };
  if (t.pos === "PROPN" || t.is_propn)
    return { lemma: t.text, notTheCard: surface !== t.lemma.toLocaleLowerCase("nl") };
  if (t.pos === "NOUN") {
    const small = diminutive(t.text);
    if (small && small !== t.lemma.toLocaleLowerCase("nl"))
      return { lemma: small, notTheCard: true };
  }
  return { notTheCard: false };
}

const ARTICLE = /^(?:an?|the)\s+(?=\p{L})/iu;
/** Here the article is part of the meaning: "few" is "weinig", and "a few" is "een paar". */
const NEEDS_ARTICLE =
  /^(?:a (?:few|little|lot|bit|couple|while|number|great deal|good deal)|the (?:same|one|ones|other|others|past|present|press))(?!\p{L})/iu;

/**
 * A card or dictionary meaning without a leading article: "a garden, yard" → "garden, yard". One
 * that is part of the meaning stays: "a few", "the same".
 */
export function withoutArticle(gloss: string): string {
  return NEEDS_ARTICLE.test(gloss) ? gloss : gloss.replace(ARTICLE, "");
}

/** Parts of speech the sentence's alignment speaks for (layer 1). */
const CONTENT_POS = new Set(["NOUN", "VERB", "ADJ", "ADV"]);
/** The alignment picks among the word's own meanings from this confidence. */
const PICK_MIN = 0.15;
/** It replaces them from this confidence (or when the usual meaning is not in the sentence). */
const REPLACE_MIN = 0.5;

/** An English word reduced to a comparable stem: "benches" → "bench", "living" → "liv". */
function stem(word: string): string {
  return word
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}]/gu, "")
    .replace(/ies$/, "y")
    .replace(/(ing|ed|es|s)$/, "")
    .replace(/e$/, "");
}

/** Words that carry no meaning of their own in a gloss ("to walk", "a house"). */
const FILLER = new Set(["to", "a", "an", "th", "of", "b", "someth", "someon"]);

/** The words of a meaning that carry it: "to walk" → ["walk"], "a house" → ["hous"]. */
function meaningWords(text: string): string[] {
  return text
    .replace(/\([^)]*\)/g, " ")
    .split(/\s+/)
    .map(stem)
    .filter((w) => w && !FILLER.has(w));
}

/** The short alternatives of a meaning: "sofa, couch; bank" → ["sofa", "couch", "bank"]. */
function alternatives(meaning: string): string[] {
  return meaning
    .replace(/\([^)]*\)/g, " ")
    .split(/[,;:]/)
    .map((p) => p.trim().replace(ARTICLE, ""))
    .filter(Boolean);
}

/** Does `english` (aligned) say the same as this alternative? */
function says(english: string, alternative: string): boolean {
  const a = meaningWords(english);
  const b = meaningWords(alternative);
  return a.length > 0 && b.length > 0 && a.every((w) => b.includes(w));
}

/** All the words of a meaning, stemmed, without its leading "to" or article ("to be" → b). */
function wholeWords(text: string): string[] {
  return text
    .trim()
    .replace(/^to\s+(?=\p{L})/iu, "")
    .replace(ARTICLE, "")
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .map(stem);
}

/**
 * The meaning of a word that the aligned English says ("loved" → "to love; to like", "give up"
 * → "to give up, relinquish"), or null. A meaning that is exactly the English comes first, then
 * one that contains all its words, the first of those. Words too short to tell meanings apart
 * ("go", "it", "in") only match exactly. When in doubt, null: a wrong meaning is worse than none.
 */
export function senseInSentence(aligned: string, senses: readonly string[]): string | null {
  const plain = (x: string) => x.trim().toLocaleLowerCase("en");
  const want = meaningWords(aligned);
  if (want.length) {
    const key = wholeWords(aligned).join(" ");
    const exact = senses.find((m) =>
      alternatives(m).some((alt) => wholeWords(alt).join(" ") === key),
    );
    if (exact) return exact;
    if (want.some((w) => w.length > 2)) {
      const part = senses.find((m) => alternatives(m).some((alt) => says(aligned, alt)));
      if (part) return part;
    }
  }
  return senses.find((m) => plain(m) === plain(aligned)) ?? null;
}

/** Is `english` one whole alternative of `meaning`: "shout" of "to call, shout", not "hard" of "hard work"? */
export function isAlternative(english: string, meaning: string): boolean {
  const whole = (x: string) => wholeWords(x).join(" ") || x.trim().toLocaleLowerCase("en");
  return alternatives(meaning).some((alt) => whole(alt) === whole(english));
}

/** Do two meanings say the same in one of their alternatives ("to call out, shout" ~ "to cry, shout")? */
function sameAs(a: string, b: string): boolean {
  return alternatives(a).some((x) => alternatives(b).some((y) => says(x, y) || says(y, x)));
}

/**
 * The meaning a word shows without its sentence: its card's, unless the card is the meaning of
 * another part of speech of the same lemma. "Ben je al thuis?" made the card "al" "already",
 * but "alle mannen" is the determiner, "all"; "weg" is "way, road" as a noun, "away" in
 * "Dat moet weg". `here` holds the dictionary's meanings for the word's part of speech in the
 * sentence, `elsewhere` its other ones. A card in its own wording, which says none of them,
 * stays; so does a card when the dictionary has nothing for this part of speech.
 */
export function usualMeaning(
  card: string | undefined,
  here: readonly string[],
  elsewhere: readonly string[],
): string | undefined {
  const own = meaningSenses(here);
  if (!card) return own[0];
  const another =
    own.length > 0 &&
    !own.some((m) => sameAs(card, m)) &&
    meaningSenses(elsewhere).some((m) => sameAs(card, m));
  return another ? own[0] : card;
}

/** Is any alternative of `meaning` in the sentence's translation? */
function inTranslation(meaning: string, translation: string): boolean {
  const words = new Set(
    translation
      .split(/[\s,.;:!?"'’()-]+/)
      .map(stem)
      .filter(Boolean),
  );
  return alternatives(meaning).some((alt) => {
    const w = meaningWords(alt);
    return w.length > 0 && w.every((x) => words.has(x));
  });
}

export interface SentenceMeaning {
  text: string;
  /** The aligned English itself, not one of the word's listed meanings. */
  inSentence: boolean;
}

/**
 * Layer 1: the meaning of a content word in its sentence. `usual` is what would show without
 * the sentence (the card's meaning, else the dictionary's first); `meanings` all the word's
 * meanings (card first, then the dictionary's, by part of speech). Null: keep `usual`.
 */
export function meaningInSentence(opts: {
  pos: string;
  usual: string | undefined;
  meanings: readonly string[];
  aligned: { text: string; confidence: number } | null | undefined;
  translation: string | undefined;
  /** The verb of a separable verb whose particle stands elsewhere in the sentence. */
  separable?: boolean;
}): SentenceMeaning | null {
  const { pos, usual, meanings, translation, separable = false } = opts;
  // A separable verb ("komen … langs") means more than the part the alignment sees.
  if (!CONTENT_POS.has(pos) || separable || !opts.aligned?.text) return null;
  const aligned = opts.aligned;
  // One of the word's meanings is what the sentence says: show it as the sentence says it
  // ("zegt" → "says", not "to say, to tell"), so the page reads easily.
  const asSaid = { text: lowerFirst(aligned.text), inSentence: false };
  if (usual && alternatives(usual).some((alt) => says(aligned.text, alt))) return asSaid;
  if (aligned.confidence >= PICK_MIN) {
    for (const m of meanings)
      for (const alt of alternatives(m)) if (says(aligned.text, alt)) return asSaid;
  }
  const strayed = !!usual && !!translation && !inTranslation(usual, translation);
  if (aligned.confidence >= REPLACE_MIN || strayed || !usual)
    return { text: lowerFirst(aligned.text), inSentence: true };
  return null;
}

/**
 * What a separable verb says in its sentence when that is none of its meanings: "Ik ga de straat
 * op" is "go out into", and "opgaan" has "to go up, ascend". `aligned` is the English of the verb
 * and its particle together. Null when the pairing is not sure, when the sentence's translation
 * has one of the meanings, and for one word: "kijken … aan" pairs with "at" alone.
 */
export function separableInSentence(opts: {
  meanings: readonly string[];
  aligned: { text: string; confidence: number } | null | undefined;
  translation: string | undefined;
}): string | null {
  const { meanings, aligned, translation } = opts;
  if (!aligned || !translation || aligned.confidence < REPLACE_MIN) return null;
  const text = lowerFirst(withoutSmallWords(aligned.text));
  if (!text.includes(" ") || senseInSentence(text, meanings)) return null;
  return meanings.some((m) => inTranslation(m, translation)) ? null : text;
}

/**
 * One meaning for the page, never a list: the first alternative ("child, kid" → "child",
 * "to say, to tell" → "to say"). The word sheet still shows them all.
 */
export function oneMeaning(meaning: string): string {
  const first = meaning
    .replace(/\([^)]*\)/g, " ")
    .split(/[,;:]/)
    .map((p) => withoutArticle(p.trim()))
    .find(Boolean);
  return first ?? meaning;
}

/** "Children" at the start of the English sentence → "children" (not "TV" or "I"). */
function lowerFirst(text: string): string {
  return /^\p{Lu}\p{Ll}/u.test(text) ? text[0]!.toLocaleLowerCase("en") + text.slice(1) : text;
}

/** Is `t` the verb of a separable verb whose particle stands elsewhere ("komen … langs")? */
export function hasDetachedParticle(tokens: readonly AnalyzedToken[], t: AnalyzedToken): boolean {
  return tokens.some((x) => x.particle_of === t.i);
}
