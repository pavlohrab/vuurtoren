/**
 * Each practice skill tunes its own FSRS schedule (algorithms.md 7.4): spacing works differently
 * for vocabulary, grammar and pronunciation (Kim & Webb 2022), so a skill with enough answers
 * gets parameters trained on its own answers, with the same optimizer and rules as the cards.
 * The parameters are kept as the cards' are (FsrsParamsSet), under `practiceParamsKey`.
 */
import {
  ALL_SKILLS,
  DEFAULT_FSRS_PARAMS,
  type Skill,
  practiceParamsKey,
  practiceTrainingSequences,
  trainingReviewCount,
  tuningDue,
} from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { MIN_TRAINING_REVIEWS } from "../native/optimize.js";
import type { RunOptimizer } from "../native/optimizer.js";

export interface PracticeTuningDeps {
  repo: VuurtorenRepository;
  /** Absent: practice keeps the default schedule. */
  optimizer?: RunOptimizer;
  now?: () => number;
}

export function createPracticeTuning(deps: PracticeTuningDeps) {
  const { repo } = deps;
  const now = deps.now ?? Date.now;
  /** Per language: the skills' parameters in use (tuned skills only). */
  const cache = new Map<string, Promise<Map<Skill, number[]>>>();

  async function load(lang: string): Promise<Map<Skill, number[]>> {
    const recs = await Promise.all(
      ALL_SKILLS.map((skill) => repo.fsrsParams(practiceParamsKey(lang, skill))),
    );
    const out = new Map<Skill, number[]>();
    ALL_SKILLS.forEach((skill, k) => {
      const rec = recs[k];
      if (rec) out.set(skill, rec.params);
    });
    return out;
  }

  /** The parameters of each tuned skill; a skill not in the map uses the defaults. */
  function params(lang: string): Promise<ReadonlyMap<Skill, readonly number[]>> {
    let p = cache.get(lang);
    if (!p) {
      p = load(lang);
      cache.set(lang, p);
      p.catch(() => cache.delete(lang));
    }
    return p;
  }

  /**
   * Tune every skill that is due (tuningDue: 400 answers the first time, then 30 days or 500
   * new answers), one after the other. Returns the skills tuned.
   */
  async function autoTune(lang: string): Promise<Skill[]> {
    if (!deps.optimizer) return [];
    // Grammar topic answers have no schedule: they neither train nor count toward tuning.
    const log = (await repo.practiceLog(lang, Number.MAX_SAFE_INTEGER)).filter((a) => !a.fromTopic);
    const count = new Map<Skill, number>();
    for (const a of log) count.set(a.skill, (count.get(a.skill) ?? 0) + 1);
    const offset = -new Date().getTimezoneOffset();
    const tuned: Skill[] = [];
    for (const [skill, history] of count) {
      const key = practiceParamsKey(lang, skill);
      const rec = await repo.fsrsParams(key);
      if (!tuningDue(rec, history, now())) continue;
      const seqs = practiceTrainingSequences(log, skill, offset);
      if (trainingReviewCount(seqs) < MIN_TRAINING_REVIEWS) continue;
      const r = await deps.optimizer(seqs, rec?.params ?? [...DEFAULT_FSRS_PARAMS]);
      // Recorded even when the trained ones fit worse (r.params are then the current ones), so
      // the next try waits for 30 days or 500 answers, as for cards.
      await repo.append({
        type: "FsrsParamsSet",
        lang: key,
        params: r.params,
        reviews: r.reviews,
        historySize: history,
        logLoss: r.logLoss,
        rmse: r.rmse,
        previousLogLoss: r.previousLogLoss,
        previousRmse: r.previousRmse,
      });
      cache.delete(lang);
      tuned.push(skill);
    }
    return tuned;
  }

  return {
    params,
    autoTune,
    /** Another device changed the data (it may have tuned a skill). */
    invalidate: () => cache.clear(),
  };
}
