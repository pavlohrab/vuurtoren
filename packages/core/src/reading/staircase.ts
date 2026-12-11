/**
 * Adaptive difficulty, vocabulary estimate and difficulty bands.
 */
import { type LearnerModel, wordKnowledge } from "../learner.js";
import { isCounted } from "./classify.js";
import { DEFAULT_BLANK_CUT, UNKNOWN_THRESHOLD } from "./plan.js";
import type { AnalyzedToken, ReadingOutcome, SegmentPlan, StaircaseState } from "./types.js";

const MIN_TARGET_COVERAGE = 0.92;
const MAX_TARGET_COVERAGE = 0.99;
const MIN_BUDGET = 1;
/**
 * At most 5 new words per page of 150 (about 3% left to learn, untranslated): reading research
 * puts the minimum for understanding at about 95% of words known (Laufer & Ravenhorst-Kalovski
 * 2010) and advises keeping words left to guess well under 2–3% (Nation 2014).
 */
const MAX_BUDGET = 5;
/**
 * T's step: 0.01 until the first reversal, then 0.005. A step too small wastes many pages, so
 * start larger and halve (Levitt 1971, p. 471: halve after the first run, or once). Chosen.
 */
const COVERAGE_STEP = 0.01;
const COVERAGE_STEP_SETTLED = 0.005;

/**
 * Look-ups at or above the expected unknown words (ratio 1): more help needed than the model
 * expects, so fewer new words and a higher T. Chosen, not fitted.
 */
const HARD_RATIO = 1;
/**
 * With the English on screen a pool can only say hard (A6), so a hard call that comes by chance
 * is never undone by an easy one. It needs 1.5 there: in simulation, a learner who looks up 0.7
 * of the expected words reached B = 1 within 20 to 260 Gloss pages at 1, and stayed at 2 or 3
 * over 300 pages at 1.5. Chosen, not fitted.
 */
const HARD_RATIO_SHOWN = 1.5;
/**
 * Look-ups below 0.3 of the expected unknown words: fewer than learners look up even for unknown
 * words they do not need (3.3 of 8, Peters et al. 2009, Table 2, p. 128), so the model likely
 * underrates the learner: more new words, a lower T. Chosen from that, not fitted.
 */
const EASY_RATIO = 0.3;
/**
 * Decide only once the pages since the last decision hold two pages and 10 expected unknown
 * words (per 100 words, summed): about four pages at coverage 0.97, two at 0.95. Look-ups vary 9
 * to 177 per person (Peters et al. 2009, p. 140), so one page or a handful of words says little;
 * in simulation a pool of 5 sent B to a bound about a tenth of the time, 10 almost never.
 * Chosen, not fitted.
 */
const MIN_EXPECTED = 10;
const MIN_PAGES = 2;

/**
 * Blank accuracy the blank cut aims at: 0.80 (Wilson et al. 2019, theory, about 85%; Pelánek et
 * al. 2017, vocabulary 65–94%).
 */
const BLANK_TARGET = 0.8;
/** Steps up after a miss per step down after a right blank: p / (1 - p) = 4. */
const BLANK_RATIO = BLANK_TARGET / (1 - BLANK_TARGET);
/**
 * Kaernbach's weighted up-down (1991, p. 227 rule text and Table 1, not the misprinted Eq. 1):
 * after a right blank the cut goes down (harder) by one step, after a miss up (easier) by
 * p / (1 - p) = 4 steps, so it settles where 80% are right. The step is 0.02 until the third
 * reversal, then 0.01 (Levitt 1971, p. 471: halve once, preferably after the third run; larger is
 * safer than smaller, Kaernbach p. 229). A miss moves 0.08, about a fifth of the cut's range,
 * near his best step of a sixth of the spread (p. 228). Chosen, not fitted.
 */
const BLANK_STEP = 0.02;
const BLANK_STEP_SETTLED = 0.01;
const BLANK_REVERSALS_TO_HALVE = 3;
/**
 * The cut stays in [0.5, 0.9]: below 0.5 a word counts as unknown (UNKNOWN_THRESHOLD); above 0.9
 * too few words are left to blank. When no word is at or above the cut, the planner blanks the
 * best-known word below it, so blanks go on and right answers bring the cut back down.
 */
const MIN_BLANK_CUT = UNKNOWN_THRESHOLD;
const MAX_BLANK_CUT = 0.9;

const round3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * The unknown words a page is expected to have: Σ (1 - pKnown) over its counted words, leaving
 * out blanks and words with their English on screen (`shown`, token indices). pKnown is the
 * planned one, a frequency guess (A1) included. `tokens` are the text's tokens, by index.
 */
export function expectedUnknown(
  plan: SegmentPlan,
  tokens: readonly AnalyzedToken[],
  shown: ReadonlySet<number>,
): number {
  const blanks = new Set(plan.clozes);
  let sum = 0;
  for (const p of plan.tokens) {
    const t = tokens[p.i];
    if (!t || !isCounted(t, p) || blanks.has(p.i) || shown.has(p.i)) continue;
    sum += 1 - p.pKnown;
  }
  return sum;
}

/**
 * The reader's adjustment after a page (A5): two values from two signals.
 *
 * T and B (coverage target and new words per page) follow the look-ups against the expected
 * unknown words, both over the words without English on screen, pooled over the pages since the
 * last decision. Once the pool holds at least two pages and 10 expected unknown words per 100,
 * it decides and starts again: a ratio of 1 or more is hard (T up, B down), below 0.3 is easy
 * (T down, B up), between holds. A pool with no look-up holds (skimmed, or a learner who does
 * not tap). A pool with a page that had the English on screen is never easy (A6), and is hard
 * only from a ratio of 1.5. This pooling replaces the old two-pages-in-a-row lean. Bounds: T in
 * [0.92, 0.99], B in [1, 5].
 *
 * The blank cut (lowest recall of a word that may be blanked) follows the blank answers, one
 * blank at a time, with Kaernbach's weighted up-down rule aimed at 80% right. A higher cut
 * blanks better-known words, so accuracy rises with it. Blank answers no longer move T or B.
 */
export function updateStaircase(state: StaircaseState, outcome: ReadingOutcome): StaircaseState {
  const next: StaircaseState = {
    targetCoverage: state.targetCoverage,
    newWordBudget: state.newWordBudget,
  };
  for (const k of ["lastStep", "coverageStep", "blankCut", "blankDir", "blankReversals"] as const)
    if (state[k] !== undefined) next[k] = state[k];
  Object.assign(next, lookupsStep(state, outcome));
  if (outcome.blankCredits?.length) Object.assign(next, blankSteps(state, outcome.blankCredits));
  return next;
}

/** T and B, and the pool of look-ups, after one page. */
function lookupsStep(state: StaircaseState, outcome: ReadingOutcome): Partial<StaircaseState> {
  const sig = outcome.signal;
  let lookups = state.lookups ?? 0;
  let expected = state.expected ?? 0;
  let pages = state.pages ?? 0;
  let shown = state.shown ?? false;
  // A page with nothing to count (Side by side, an empty page) adds nothing, not even a page.
  if (sig && (sig.expectedPer100 > 0 || sig.lookupsPer100 > 0)) {
    lookups += sig.lookupsPer100;
    expected += sig.expectedPer100;
    pages += 1;
    shown ||= outcome.englishShown ?? false;
  }
  if (pages < MIN_PAGES || expected < MIN_EXPECTED) {
    if (pages === 0) return {};
    return { lookups: round3(lookups), expected: round3(expected), pages, ...(shown && { shown }) };
  }
  const ratio = lookups / expected;
  let dir = 0;
  if (ratio >= (shown ? HARD_RATIO_SHOWN : HARD_RATIO)) dir = 1;
  else if (lookups > 0 && ratio < EASY_RATIO && !shown) dir = -1;
  if (dir === 0) return {};
  const reversed = state.lastStep !== undefined && state.lastStep !== dir;
  const step = reversed ? COVERAGE_STEP_SETTLED : (state.coverageStep ?? COVERAGE_STEP);
  return {
    targetCoverage: round3(
      clamp(state.targetCoverage + dir * step, MIN_TARGET_COVERAGE, MAX_TARGET_COVERAGE),
    ),
    newWordBudget: clamp(state.newWordBudget - dir, MIN_BUDGET, MAX_BUDGET),
    lastStep: dir,
    coverageStep: step,
  };
}

/** The blank cut after the page's blanks, one blank at a time. */
function blankSteps(state: StaircaseState, credits: readonly number[]): Partial<StaircaseState> {
  let cut = state.blankCut ?? DEFAULT_BLANK_CUT;
  let dir = state.blankDir;
  let reversals = state.blankReversals ?? 0;
  for (const c of credits) {
    // Credit c moves the cut up (easier) by 4 steps x (1 - c) and down by 1 step x c.
    const move = BLANK_RATIO * (1 - c) - c;
    if (Math.abs(move) < 1e-9) continue;
    const d = move > 0 ? 1 : -1;
    if (dir !== undefined && d !== dir)
      reversals = Math.min(BLANK_REVERSALS_TO_HALVE, reversals + 1);
    dir = d;
    const step = reversals >= BLANK_REVERSALS_TO_HALVE ? BLANK_STEP_SETTLED : BLANK_STEP;
    cut = round3(clamp(cut + move * step, MIN_BLANK_CUT, MAX_BLANK_CUT));
  }
  return { blankCut: cut, ...(dir !== undefined && { blankDir: dir }), blankReversals: reversals };
}

/** Minimum vocabulary estimate, so brand-new learners still get sensible planning. */
const MIN_VOCAB_ESTIMATE = 200;

/**
 * Vocabulary estimate: Σ pKnown over known and learning words, at least 200. A meaning key
 * (`houden~love`) is not another word.
 */
export function estimateVocabulary(model: LearnerModel): number {
  let sum = 0;
  for (const k of wordKnowledge(model).values()) {
    if (k.state === "known" || k.state === "learning") sum += k.pKnown;
  }
  return Math.max(MIN_VOCAB_ESTIMATE, Math.round(sum));
}

export type DifficultyBand = "comfortable" | "stretch" | "challenging" | "veryChallenging";

/** A SegmentPlan that also records how many words counted towards its coverage. */
export interface WeightedSegmentPlan extends SegmentPlan {
  countedWords: number;
}

function weightOf(plan: SegmentPlan): number {
  if ("countedWords" in plan) return (plan as WeightedSegmentPlan).countedWords;
  return plan.tokens.filter((t) => t.label !== "nonword" && t.label !== "ignored").length;
}

/** Band for a coverage value: >= 0.98 comfortable, >= 0.95 stretch, >= 0.90 challenging, else veryChallenging. */
export function bandOf(coverage: number): DifficultyBand {
  if (coverage >= 0.98) return "comfortable";
  if (coverage >= 0.95) return "stretch";
  if (coverage >= 0.9) return "challenging";
  return "veryChallenging";
}

/**
 * The new words of a text: the distinct unknown keys of all its pages, in page order. This is
 * the one definition behind a text's "N new" and the words listed for it after reading.
 */
export function textNewKeys(plans: readonly SegmentPlan[]): string[] {
  const keys = new Set<string>();
  for (const p of plans) p.newTypes.forEach((k) => keys.add(k));
  return [...keys];
}

/** Whole-text difficulty: word-weighted coverage, distinct unknown keys, and band. */
export function textDifficulty(plans: readonly SegmentPlan[]): {
  coverage: number;
  newTypes: number;
  band: DifficultyBand;
} {
  let sum = 0;
  let n = 0;
  for (const p of plans) {
    const w = weightOf(p);
    sum += p.coverage * w;
    n += w;
  }
  const coverage = n ? sum / n : 1;
  return { coverage, newTypes: textNewKeys(plans).length, band: bandOf(coverage) };
}

/** Default reader mode for a coverage value (docs/06): >= 0.95 graded, >= 0.80 glossed, else weave. */
export function defaultRenderMode(coverage: number): "graded" | "glossed" | "weave" {
  if (coverage >= 0.95) return "graded";
  if (coverage >= 0.8) return "glossed";
  return "weave";
}
