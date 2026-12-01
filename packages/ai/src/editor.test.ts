import { describe, expect, it } from "vitest";
import { applyEdits, buildEditorPrompt, parseEditorAnswer } from "./editor.js";

describe("Check the Dutch (AI3)", () => {
  const draft = "Ze probeert hem te opbellen. Daarna gaat ze naar huis. Daarna eet ze.";

  it("applies an edit whose original is found exactly once", () => {
    const r = applyEdits(draft, [
      { original: "te opbellen", replacement: "op te bellen", reason: "separable verb" },
    ]);
    expect(r.text).toBe("Ze probeert hem op te bellen. Daarna gaat ze naar huis. Daarna eet ze.");
    expect(r.applied).toHaveLength(1);
  });

  it("skips an original found twice or not at all, and one that overlaps another", () => {
    const r = applyEdits(draft, [
      { original: "Daarna", replacement: "Dan", reason: "ambiguous" },
      { original: "niet in de tekst", replacement: "x", reason: "missing" },
      { original: "gaat ze naar huis", replacement: "loopt ze naar huis", reason: "ok" },
      { original: "ze naar huis. Daarna", replacement: "x", reason: "overlaps" },
    ]);
    expect(r.applied.map((e) => e.reason)).toEqual(["ok"]);
    expect(r.text).toContain("loopt ze naar huis");
  });

  it("reads the editor's JSON, also inside other text, and builds the review input", () => {
    const a = parseEditorAnswer(
      'Here: {"status":"edit","edits":[{"original":"a","replacement":"b","reason":"c"}]}',
    );
    expect(a).toEqual({
      status: "edit",
      edits: [{ original: "a", replacement: "b", reason: "c" }],
      issues: [],
    });
    expect(
      parseEditorAnswer('{"status":"rewrite_needed","edits":[],"remaining_issues":["x", 3, " "]}')
        ?.issues,
    ).toEqual(["x"]);
    expect(parseEditorAnswer("no json")).toBeNull();
    const p = buildEditorPrompt({
      format: "story",
      level: "about 900 words",
      practiceWords: ["opbellen"],
      localChecks: ["missing: kraam"],
      draft,
    });
    expect(p).toContain("<review_input>");
    expect(p).toContain("Practice words: opbellen");
    expect(p).toContain("Local checks: missing: kraam");
  });
});
