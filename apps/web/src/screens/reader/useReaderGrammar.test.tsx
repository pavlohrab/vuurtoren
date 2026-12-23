import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { grammarTopic } from "@app/content";
import { useReaderGrammar } from "./useReaderGrammar.js";

describe("Show grammar's places", () => {
  it("‹ › go through the whole text, not only the pages near the reader", () => {
    const hit = (i: number) => ({
      topic: "separable-verbs",
      tokens: [i],
      sent: i,
      start: i,
      end: i + 1,
      note: "",
    });
    const part = (i: number) => ({ tokens: [{ i, sent: i }] });
    const nothing = () => {};
    const { result } = renderHook(() =>
      useReaderGrammar({
        data: { tokens: [] } as never,
        plan: undefined,
        hits: [hit(1), hit(2), hit(3)],
        marksOn: false,
        english: { side: false, helpSegs: [0] },
        flowPlans: [part(1), part(2), part(3)] as never,
        screenWords: null,
        selected: null,
        setSelected: nothing,
        closeCard: nothing,
        markContext: { level: "A1", recentTopics: new Set<string>() },
        setRecent: nothing,
        focusTopic: grammarTopic("separable-verbs")!,
        setFocusTopic: nothing,
        openMark: null,
        setOpenMark: nothing,
        hitIndex: null,
        setHitIndex: nothing,
      }),
    );
    expect(result.current.focusHits).toHaveLength(3);
  });
});
