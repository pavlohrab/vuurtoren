import { describe, expect, it } from "vitest";
import type { SegmentPlan } from "@app/core";
import { withLaterPlans } from "../ReaderPage.js";
import type { ReadingView } from "../../services/types.js";

const plan = (i: number, budget: number, start = i * 10): SegmentPlan =>
  ({
    segment: { index: i, tokenStart: 0, tokenEnd: 0, charStart: start, charEnd: start + 10 },
    tokens: [],
    coverage: 1,
    newTypes: [],
    introduce: Array.from({ length: budget }, (_, k) => k),
    gloss: [],
    clozes: [],
  }) as unknown as SegmentPlan;
const view = (plans: SegmentPlan[]) => ({ plans }) as unknown as ReadingView;

describe("the next pages get the new amount of help at the turn (AL2)", () => {
  it("keeps this page and the ones before, takes the fresh plans after it", () => {
    const old = view([plan(0, 3), plan(1, 3), plan(2, 3)]);
    const fresh = view([plan(0, 1), plan(1, 1), plan(2, 1)]);
    const next = withLaterPlans(old, fresh, 1);
    expect(next.plans.map((p) => p.introduce.length)).toEqual([3, 3, 1]);
  });

  it("leaves the view alone when the pages aren't the same pages", () => {
    const old = view([plan(0, 3), plan(1, 3)]);
    const moved = view([plan(0, 1), plan(1, 1, 12)]);
    expect(withLaterPlans(old, moved, 0)).toBe(old);
    expect(withLaterPlans(old, view([plan(0, 1)]), 0)).toBe(old);
  });
});
