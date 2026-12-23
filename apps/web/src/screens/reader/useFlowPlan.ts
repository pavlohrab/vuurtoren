import { useMemo, useState } from "react";
import type { SegmentPlan } from "@app/core";
import type { ReadingView } from "../../services/types.js";

/** The current segment's plan, frozen while it is read, and the plans of the whole flow. */
export function useFlowPlan({
  plans,
  current,
  segment,
  epoch,
}: {
  plans: ReadingView["plans"] | undefined;
  current: number;
  /** The segment the reader is in, or null until the text has opened. */
  segment: number | null;
  epoch: number;
}) {
  // The plan of the current segment is frozen when the segment starts: answers are keyed by
  // token index, so word actions or a window-focus refetch must not move clozes or amber
  // words under the learner. It is refreshed on segment change or when `epoch` changes.
  const livePlan = plans?.[current];
  const [frozen, setFrozen] = useState<{
    segment: number;
    epoch: number;
    plan: SegmentPlan;
  } | null>(null);
  if (
    livePlan &&
    segment !== null &&
    (frozen === null || frozen.segment !== current || frozen.epoch !== epoch)
  ) {
    setFrozen({ segment: current, epoch, plan: livePlan });
  }
  const plan =
    frozen && frozen.segment === current && frozen.epoch === epoch ? frozen.plan : undefined;
  // The flow: every segment's plan, the current one held as it was frozen.
  const flowPlans = useMemo(
    () => (plan ? (plans ? plans.map((p, i) => (i === current ? plan : p)) : [plan]) : []),
    [plans, plan, current],
  );
  // Side by side in the book: the whole flow as one plan.
  const flowPlan = useMemo(
    () =>
      flowPlans.length > 1
        ? {
            ...flowPlans[0]!,
            segment: { ...flowPlans[0]!.segment, charEnd: flowPlans.at(-1)!.segment.charEnd },
            tokens: flowPlans.flatMap((p) => p.tokens),
          }
        : plan,
    [flowPlans, plan],
  );
  return { plan, flowPlans, flowPlan, setFrozen };
}
