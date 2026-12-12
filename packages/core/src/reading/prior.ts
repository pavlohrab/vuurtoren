/**
 * A guess for a word the learner has no evidence on (A1): how likely they know it, from how
 * common it is. A Rasch model with word difficulty from frequency (Ehara et al. 2018, Eq. 1,
 * p. 269: P = σ(a_u − d_v)); out of sample it predicted 77.7% of answers against 66.3% for
 * per-word difficulties (p. 272; 15 Japanese learners of English, self-report). Once a word has
 * evidence, frequency adds little (Settles et al. 2018, Table 4, p. 62: +.008 AUC), so the guess
 * only fills the gaps. It counts for coverage and keeps very likely known words out of the new
 * words; it never makes a word known and never makes a blank.
 */
import { type LearnerModel, wordKnowledge } from "../learner.js";
import { lemmaZipf } from "./lemmaZipf.js";

/**
 * Logits per Zipf unit (a word 10 times as common). Boone & De Wilde 2026 (Tables 3-5,
 * pp. 249-250) fitted 0.52-1.07 for meaning recognition, for Dutch-L1 learners of English,
 * French, German and Spanish, with SUBTLEX Zipf; we take 1, the top of that range. A word one
 * Zipf unit above the learner's 50% point is known at 0.73.
 */
export const PRIOR_SLOPE = 1;
/** Reference Zipf of the difficulty scale (Zipf 4, about lemma rank 3000): chosen, not fitted. */
export const PRIOR_Z0 = 4;
/**
 * The vocabulary assumed for a learner with less evidence than this (a new learner): the 100
 * most common lemmas, so "niet" (Zipf 7.0) is guessed at 0.74, "goed" (6.2) at 0.57 and a word
 * of Zipf 5 at 0.28. Chosen, not fitted. Small words and names count as known on their own (A2).
 */
export const DEFAULT_PRIOR_VOCAB = 100;

const abilities = new WeakMap<LearnerModel, number>();

/**
 * The learner's ability a, once per learner model. It is set from the vocabulary size, not
 * fitted: the words with evidence give V = Σ pKnown (a word only looked up, or a card not
 * learned yet, adds about 0, so it counts as not known; ignored words are left out), and a puts
 * the 50% point at the Zipf of lemma rank V: a = b·(Z0 − lemmaZipf(V)). A fit over the carded
 * words would follow what the learner chose to study, not how common the words are.
 */
export function priorAbility(model: LearnerModel): number {
  const had = abilities.get(model);
  if (had !== undefined) return had;
  let v = 0;
  for (const k of wordKnowledge(model).values()) if (k.state !== "ignored") v += k.pKnown;
  const a = PRIOR_SLOPE * (PRIOR_Z0 - lemmaZipf(Math.max(DEFAULT_PRIOR_VOCAB, v)));
  abilities.set(model, a);
  return a;
}

/** The guess for a word of Zipf `zipf`: σ(a − b·(Z0 − zipf)). */
export function frequencyPrior(zipf: number, ability: number): number {
  return 1 / (1 + Math.exp(-(ability - PRIOR_SLOPE * (PRIOR_Z0 - zipf))));
}
