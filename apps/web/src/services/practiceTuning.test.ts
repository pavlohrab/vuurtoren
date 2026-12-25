// @vitest-environment node
/** Each practice skill tunes its own FSRS schedule once it has enough answers. */
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FSRS_PARAMS,
  type Grade,
  type Skill,
  type TrainingSequence,
  practiceParamsKey,
  review,
} from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { type FsrsOptimizerModule, optimize } from "../native/optimize.js";
import type { RunOptimizer } from "../native/optimizer.js";
import { createPracticeTuning } from "./practiceTuning.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 5, 12);
const TRAINED = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 2 ? 9 : w));

let repo: VuurtorenRepository | null = null;
afterEach(async () => {
  await repo?.close();
  repo = null;
});

async function freshRepo(): Promise<VuurtorenRepository> {
  repo = await createRepository(await createNodeDriver(":memory:"));
  return repo;
}

/**
 * `words` words answered `per` times each in one skill, one answer a day apart from the next,
 * starting `from`. A learner who forgets faster than the defaults expect.
 */
async function answer(
  r: VuurtorenRepository,
  skill: Skill,
  words: number,
  per: number,
  from = T0,
  prefix = "w",
): Promise<number> {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647);
  let last = from;
  for (let w = 0; w < words; w++) {
    const key = `${prefix}${w}`;
    let at = from + w * 1000;
    let ivl = 1;
    for (let i = 0; i < per; i++) {
      const ok = i === 0 || rnd() < Math.pow(0.8, ivl / 6);
      const grade: Grade = ok ? "good" : "again";
      await r.append({
        type: "ExerciseAnswered",
        lang: "nl",
        key,
        skill,
        kind: skill === "gender" ? "gender" : "cloze-typed",
        grade,
        correct: ok,
        ms: 1000,
        at,
        state: review(undefined, key, skill, grade, at),
      });
      last = Math.max(last, at);
      ivl = ok ? Math.max(1, Math.round(ivl * 2.5)) : 1;
      at += ivl * DAY;
    }
  }
  return last;
}

/** The real comparison (optimize) over a fake fsrs-rs: trained params and log losses as set. */
function fakeOptimizer(loss: { trained: number; current: number }) {
  const calls: { seqs: TrainingSequence[]; current: number[] }[] = [];
  const mod: FsrsOptimizerModule = {
    FSRSBindingReview: class {} as never,
    FSRSBindingItem: class {} as never,
    FSRSBinding: class {
      constructor(private params?: number[]) {}
      evaluate() {
        const trained = this.params?.join() === TRAINED.join();
        return { logLoss: trained ? loss.trained : loss.current, rmseBins: 0.05 };
      }
    } as never,
    computeParameters: async () => [...TRAINED],
  };
  const run: RunOptimizer = (seqs, current) => {
    calls.push({ seqs, current: [...current] });
    return optimize(mod, seqs, current);
  };
  return { run: vi.fn(run), calls };
}

describe("practice skill tuning", () => {
  it("does nothing below 400 answers in a skill", async () => {
    const r = await freshRepo();
    const last = await answer(r, "recall", 79, 5); // 395 answers
    const opt = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: opt.run, now: () => last + DAY });
    expect(await tuning.autoTune("nl")).toEqual([]);
    expect(opt.run).not.toHaveBeenCalled();
    expect(await r.fsrsParams(practiceParamsKey("nl", "recall"))).toBeNull();
    expect((await tuning.params("nl")).get("recall")).toBeUndefined();
  });

  it("at 400 answers trains on that skill alone and keeps the parameters that fit better", async () => {
    const r = await freshRepo();
    const last = await answer(r, "recall", 80, 5); // 400 answers
    await answer(r, "gender", 10, 3, T0, "g");
    const opt = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: opt.run, now: () => last + DAY });
    expect(await tuning.autoTune("nl")).toEqual(["recall"]);
    expect(opt.calls).toHaveLength(1);
    expect(opt.calls[0]!.seqs).toHaveLength(80);
    expect(opt.calls[0]!.current).toEqual([...DEFAULT_FSRS_PARAMS]);
    const rec = await r.fsrsParams(practiceParamsKey("nl", "recall"));
    expect(rec).toMatchObject({
      params: TRAINED,
      historySize: 400,
      logLoss: 0.3,
      previousLogLoss: 0.4,
    });
    expect((await tuning.params("nl")).get("recall")).toEqual(TRAINED);
    // The cards' own parameters are not touched.
    expect(await r.fsrsParams("nl")).toBeNull();
  });

  it("keeps the current parameters when the trained ones fit worse", async () => {
    const r = await freshRepo();
    const last = await answer(r, "recall", 80, 5);
    const opt = fakeOptimizer({ trained: 0.5, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: opt.run, now: () => last + DAY });
    expect(await tuning.autoTune("nl")).toEqual(["recall"]);
    const rec = await r.fsrsParams(practiceParamsKey("nl", "recall"));
    expect(rec?.params).toEqual([...DEFAULT_FSRS_PARAMS]);
    expect(rec?.logLoss).toBe(0.4);
    expect((await tuning.params("nl")).get("recall")).toEqual([...DEFAULT_FSRS_PARAMS]);
  });

  it("runs again after 500 new answers or 30 days, not before", async () => {
    const r = await freshRepo();
    let last = await answer(r, "recall", 80, 5);
    let clock = last + DAY;
    const opt = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: opt.run, now: () => clock });
    await tuning.autoTune("nl");
    expect(opt.run).toHaveBeenCalledTimes(1);
    // The clock of the event log is the real one: tuning was "just now" for the 30-day rule.
    const tunedAt = (await r.fsrsParams(practiceParamsKey("nl", "recall")))!.at;
    clock = tunedAt + 2 * DAY;
    last = await answer(r, "recall", 20, 5, last + DAY, "x"); // 100 more
    expect(await tuning.autoTune("nl")).toEqual([]);
    await answer(r, "recall", 80, 5, last + DAY, "y"); // 500 new in all
    expect(await tuning.autoTune("nl")).toEqual(["recall"]);
    expect(opt.run).toHaveBeenCalledTimes(2);
    expect(opt.calls[1]!.current).toEqual(TRAINED);

    const tunedAgain = (await r.fsrsParams(practiceParamsKey("nl", "recall")))!.at;
    await answer(r, "recall", 1, 1, last + 2 * DAY, "z");
    clock = tunedAgain + 29 * DAY;
    expect(await tuning.autoTune("nl")).toEqual([]);
    clock = tunedAgain + 30 * DAY;
    expect(await tuning.autoTune("nl")).toEqual(["recall"]);
  });

  /** `n` grammar topic answers in `skill`: no schedule, they count for the topic only. */
  async function topicAnswers(r: VuurtorenRepository, skill: Skill, n: number, from = T0) {
    for (let i = 0; i < n; i++)
      await r.append({
        type: "ExerciseAnswered",
        lang: "nl",
        key: `t${i}`,
        skill,
        kind: "cloze-typed",
        grade: "good",
        correct: true,
        ms: 1000,
        at: from + i * DAY,
        topic: "perfect",
        fromTopic: true,
      });
  }

  it("does not count grammar topic answers toward the 400", async () => {
    const r = await freshRepo();
    const last = await answer(r, "recall", 79, 5); // 395 answers
    await topicAnswers(r, "recall", 10);
    const opt = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: opt.run, now: () => last + DAY });
    expect(await tuning.autoTune("nl")).toEqual([]);
    expect(opt.run).not.toHaveBeenCalled();
  });

  it("trains on word answers only, without the grammar topic answers", async () => {
    const r = await freshRepo();
    const last = await answer(r, "recall", 80, 5); // 400 answers
    await topicAnswers(r, "recall", 10);
    const opt = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: opt.run, now: () => last + DAY });
    expect(await tuning.autoTune("nl")).toEqual(["recall"]);
    expect(opt.calls[0]!.seqs).toHaveLength(80);
    expect((await r.fsrsParams(practiceParamsKey("nl", "recall")))?.historySize).toBe(400);
  });

  it("the skills change together, once all are tuned; one that fails holds up none", async () => {
    const r = await freshRepo();
    const last = Math.max(
      await answer(r, "recall", 80, 5),
      await answer(r, "gender", 80, 5, T0, "g"),
      await answer(r, "listening", 80, 5, T0, "l"),
    );
    const { run } = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const during: number[] = [];
    let calls = 0;
    const tuning = createPracticeTuning({
      repo: r,
      now: () => last + DAY,
      optimizer: async (seqs, current) => {
        during.push((await tuning.params("nl")).size);
        if (++calls === 2) throw new Error("stopped");
        return run(seqs, current);
      },
    });
    const tuned = await tuning.autoTune("nl");
    expect(during).toEqual([0, 0, 0]);
    expect(tuned).toHaveLength(2);
    expect([...(await tuning.params("nl")).keys()].sort()).toEqual([...tuned].sort());
  });

  it("reads the answers only when a skill is due", async () => {
    const r = await freshRepo();
    const last = await answer(r, "recall", 80, 5);
    const read = vi.spyOn(r, "practiceLog");
    const { run } = fakeOptimizer({ trained: 0.3, current: 0.4 });
    const tuning = createPracticeTuning({ repo: r, optimizer: run, now: () => last + DAY });
    expect(await tuning.autoTune("nl")).toEqual(["recall"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await tuning.autoTune("nl")).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does nothing without an optimizer", async () => {
    const r = await freshRepo();
    await answer(r, "recall", 80, 5);
    const tuning = createPracticeTuning({ repo: r });
    expect(await tuning.autoTune("nl")).toEqual([]);
  });

  it("trains with the real optimizer (fsrs-rs as WebAssembly)", async () => {
    const require = createRequire(import.meta.url);
    const mod = require("@open-spaced-repetition/binding-wasm32-wasip1") as FsrsOptimizerModule;
    const r = await freshRepo();
    const last = await answer(r, "form", 100, 6);
    const tuning = createPracticeTuning({
      repo: r,
      optimizer: (seqs, current) => optimize(mod, seqs, current),
      now: () => last + DAY,
    });
    expect(await tuning.autoTune("nl")).toEqual(["form"]);
    const rec = (await r.fsrsParams(practiceParamsKey("nl", "form")))!;
    expect(rec.params).toHaveLength(21);
    expect(rec.logLoss).toBeLessThan(rec.previousLogLoss!);
    expect(rec.params).not.toEqual([...DEFAULT_FSRS_PARAMS]);
  });
});
