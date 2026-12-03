/**
 * Labelling tokens against the learner model and computing coverage.
 */
import type { LearnerModel } from "../learner.js";
import { splitVerbs, tokenKey } from "../match.js";
import { englishFitsSense, splitMeaningKey } from "../meaning.js";
import type { AnalyzedToken, PlannedToken } from "./types.js";

/** Does this token take part in coverage / planning (a real word, not ignored, not a particle)? */
export function isCounted(t: AnalyzedToken, p: PlannedToken): boolean {
  return p.label !== "nonword" && p.label !== "ignored" && t.particle_of === null;
}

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
  if (!k) return { i: t.i, label: "new", key, pKnown: 0 };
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
  const planned = tokens.map((t) => {
    const split1 = split.has(t.i);
    if (!index) return classifyOne(t, model, split1);
    const meanings = index.get(tokenKey(t, model, split1));
    return classifyOne(t, model, split1, { english: englishHere!.get(t.i), meanings });
  });
  tokens.forEach((t, k) => {
    if (t.particle_of === null) return;
    const verb = planned[t.particle_of];
    if (verb) planned[k] = { ...verb, i: t.i };
  });
  return planned;
}

/**
 * Σ pKnown / counted word tokens. Nonwords, ignored tokens and detached particles are not
 * counted. Returns 1 when nothing is counted. `planned` must align with `tokens`.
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
