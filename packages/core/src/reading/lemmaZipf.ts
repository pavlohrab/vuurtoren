/**
 * Zipf frequency at a lemma rank: how common the word is that a learner with that many known
 * words reaches next. Vocabulary is counted in lemmas, so the floor reads lemma ranks, not
 * wordfreq's word-form ranks (form rank 1000 is Zipf 4.94, lemma rank 1000 is 4.76).
 */

/** First rank of the table and the step between its rows. */
const TABLE_START = 200;
const TABLE_STEP = 200;
/**
 * Median Zipf of the starter list's words (content/starter/nl-5000.json, wordfreq 3.1.1
 * zipf_frequency of each word, the same source as the app) within ±100 ranks of 200, 400, …,
 * 4800; each row capped at the one before so the table never rises. Measured 11 Dec 2026.
 */
const TABLE = [
  5.51, 5.22, 5.04, 4.88, 4.76, 4.67, 4.6, 4.5, 4.45, 4.36, 4.31, 4.24, 4.22, 4.16, 4.07, 4.07,
  4.07, 4.07, 4.04, 4.0, 3.96, 3.93, 3.89, 3.85,
] as const;
const TABLE_END = TABLE_START + TABLE_STEP * (TABLE.length - 1);

/**
 * Outside the table: least-squares fit of Zipf on log10(rank) over the same list, ranks 200 to
 * 4930 (n = 4731, R² = 0.56). It reads high past rank 10,000: on a 15,000-lemma list the median
 * Zipf within ±100 ranks is 3.08 at 12,500, 3.04 at 13,000 and 2.95 at 14,000, so Zipf 3.0 is
 * near lemma rank 13,500.
 */
function refit(rank: number): number {
  return 8.5 - 1.29 * Math.log10(rank);
}

/** Zipf at lemma rank `rank`: the table, linear in log10(rank) between rows, the refit outside it. */
export function lemmaZipf(rank: number): number {
  const r = Math.max(1, rank);
  if (r < TABLE_START || r > TABLE_END) return refit(r);
  const i = Math.min(TABLE.length - 2, Math.floor((r - TABLE_START) / TABLE_STEP));
  const lo = TABLE_START + i * TABLE_STEP;
  const t = Math.log10(r / lo) / Math.log10((lo + TABLE_STEP) / lo);
  return TABLE[i]! + t * (TABLE[i + 1]! - TABLE[i]!);
}
