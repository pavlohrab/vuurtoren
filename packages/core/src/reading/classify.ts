/**
 * Labelling tokens against the learner model and computing coverage.
 */
import type { LearnerModel } from "../learner.js";
import { splitVerbs, tokenKey } from "../match.js";
import { englishFitsSense, splitMeaningKey } from "../meaning.js";
import { frequencyPrior, priorAbility } from "./prior.js";
import type { AnalyzedToken, PlannedToken } from "./types.js";

/**
 * Does this token take part in coverage / planning (a real word, not ignored, not a particle)?
 * A proper noun counts, as known (pKnown 1): the coverage studies count names and treat them as
 * known (Hu & Nation 2000; Laufer & Ravenhorst-Kalovski 2010, p. 25, about 2.1% of tokens).
 * Numbers, unlisted words and words the learner ignored stay out.
 */
export function isCounted(t: AnalyzedToken, p: PlannedToken): boolean {
  if (t.particle_of !== null || p.label === "nonword") return false;
  return p.label !== "ignored" || t.is_propn;
}

/**
 * Closed-class parts of speech (articles, pronouns, prepositions, auxiliaries, conjunctions).
 * With no evidence the learner is taken to know them (pKnown 1), as the coverage studies do
 * (Hu & Nation 2000; Laufer & Ravenhorst-Kalovski 2010, p. 25). So they are never unknown words
 * to introduce or gloss; their state stays new, and they are never blanked (CLOZE_EXCLUDED_POS).
 */
const CLOSED_CLASS_POS: ReadonlySet<string> = new Set([
  "DET",
  "PRON",
  "ADP",
  "AUX",
  "CCONJ",
  "SCONJ",
]);

const indexes = new WeakMap<LearnerModel, Map<string, string[]>>();

/** The meaning keys of each word in the model (`zijn` → `zijn~his`), made once per model. */
function meaningIndex(model: LearnerModel): Map<string, string[]> {
  const had = indexes.get(model);
  if (had) return had;
  const out = new Map<string, string[]>();
  indexes.set(model, out);
  for (const k of model.keys()) {
    const { lemma, sense } = splitMeaningKey(k);
    if (sense) out.set(lemma, [...(out.get(lemma) ?? []), k]);
  }
  return out;
}

function classifyOne(
  t: AnalyzedToken,
  model: LearnerModel,
  split: boolean,
  ability: number,
  here?: { english: string | undefined; meanings: string[] | undefined },
): PlannedToken {
  if (!t.is_word) return { i: t.i, label: "nonword", key: null, pKnown: 0 };
  const key = tokenKey(t, model, split);
  if (t.is_propn || t.is_num || t.unlisted) return { i: t.i, label: "ignored", key, pKnown: 1 };
  let k = model.get(key);
  // MEANING-1: the word's English here says which meaning this is. A meaning with a card of its
  // own answers for it; another meaning answers with the word's own card, or as new when the
  // word has none (it only stood for its studied meaning).
  if (here?.english && here.meanings?.length) {
    const fit = here.meanings.find((m) =>
      englishFitsSense(splitMeaningKey(m).sense!, here.english!),
    );
    if (fit) k = model.get(fit);
    else if (k?.fromMeaning) k = undefined;
  }
  if (!k) {
    if (CLOSED_CLASS_POS.has(t.pos)) return { i: t.i, label: "new", key, pKnown: 1 };
    // A1: no evidence, so a guess from the word's frequency (prior.ts); it stays new.
    return { i: t.i, label: "new", key, pKnown: frequencyPrior(t.zipf, ability), guess: true };
  }
  switch (k.state) {
    case "ignored":
      return { i: t.i, label: "ignored", key, pKnown: 1 };
    case "known":
      return { i: t.i, label: "known", key, pKnown: k.pKnown };
    case "learning":
      return { i: t.i, label: "learning", key, pKnown: k.pKnown };
    default: // "unknown" | "seen": not yet reliably known
      return { i: t.i, label: "new", key, pKnown: k.pKnown };
  }
}

/**
 * One token's label on its own, as `classifyTokens` gives it (`split`: the token is a split
 * verb). For word lists without the text around them, like the story shelf's summary.
 */
export function classifyToken(t: AnalyzedToken, model: LearnerModel, split: boolean): PlannedToken {
  return classifyOne(t, model, split, priorAbility(model));
}

/**
 * Label every token (same order and length as `tokens`).
 * Detached separable particles inherit the label, key and pKnown of their verb.
 */
export function classifyTokens(
  tokens: readonly AnalyzedToken[],
  model: LearnerModel,
  /** A word's English in its sentence, by token index (a text's extras), when known. */
  englishHere?: ReadonlyMap<number, string>,
): PlannedToken[] {
  const split = splitVerbs(tokens);
  const index = englishHere?.size ? meaningIndex(model) : null;
  const ability = priorAbility(model);
  const planned = tokens.map((t) => {
    const split1 = split.has(t.i);
    if (!index) return classifyOne(t, model, split1, ability);
    const meanings = index.get(tokenKey(t, model, split1));
    return classifyOne(t, model, split1, ability, { english: englishHere!.get(t.i), meanings });
  });
  tokens.forEach((t, k) => {
    if (t.particle_of === null) return;
    const verb = planned[t.particle_of];
    if (verb) planned[k] = { ...verb, i: t.i };
  });
  return planned;
}

/**
 * Σ pKnown / counted word tokens. Proper nouns count as known; nonwords, numbers, unlisted and
 * user-ignored words and detached particles are not counted (`isCounted`). Returns 1 when
 * nothing is counted. `planned` must align with `tokens`.
 */
export function coverageOf(
  planned: readonly PlannedToken[],
  tokens: readonly AnalyzedToken[],
): number {
  let sum = 0;
  let n = 0;
  planned.forEach((p, k) => {
    const t = tokens[k];
    if (!t || !isCounted(t, p)) return;
    sum += p.pKnown;
    n++;
  });
  return n ? sum / n : 1;
}
