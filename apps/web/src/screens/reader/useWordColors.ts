import { useRef } from "react";
import { type PlannedToken, relabelKey, type SegmentPlan, type WordChange } from "@app/core";
import type { CardAct } from "@app/ui";
import type { useFlowPlan } from "./useFlowPlan.js";

type SetFrozen = ReturnType<typeof useFlowPlan>["setFrozen"];

/**
 * The color of a word on the page after an action on its card: the new state at once, then what
 * the text says when it is planned again. The page is frozen while it is read, so it is frozen
 * again from that plan, which keeps the blanks and the other words.
 */
export function useWordColors(
  plan: SegmentPlan | undefined,
  setFrozen: SetFrozen,
  replan: (key: string, change?: WordChange) => Promise<"planned" | "later" | "failed">,
  /** The words tapped, for the end of the text, after the same action. */
  followTaps: (key: string, act: CardAct) => void,
) {
  /** The word as it was before its last action, for an Undo after which the text can't be read. */
  const was = useRef(new Map<string, PlannedToken[]>());
  const putBack = (key: string, act: CardAct) => {
    const old = new Map(was.current.get(key)?.map((t) => [t.i, t]));
    setFrozen((f) => {
      if (!f) return f;
      const plan =
        old.size || act === "undo"
          ? { ...f.plan, tokens: f.plan.tokens.map((t) => old.get(t.i) ?? t) }
          : relabelKey(f.plan, key, "learning");
      return { ...f, plan };
    });
  };
  return {
    changed(key: string, change: WordChange, act: CardAct) {
      // Its cards are new again: only the text planned again says which color that is.
      if (act === "relearn") return;
      was.current.set(key, plan?.tokens.filter((t) => t.key === key) ?? []);
      setFrozen((f) => (f ? { ...f, plan: relabelKey(f.plan, key, change) } : f));
    },
    async refresh(key: string, change: WordChange | undefined, act: CardAct) {
      followTaps(key, act);
      const read = await replan(key, act === "relearn" ? undefined : change);
      if (read === "planned") setFrozen(null);
      else if (read === "failed" && (act === "undo" || act === "relearn")) putBack(key, act);
    },
  };
}
