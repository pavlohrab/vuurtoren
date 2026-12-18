import { describe, expect, it } from "vitest";
import { paragraphStarts } from "@app/core";
import type { LeftOutBlock, OcrBlock, OcrFlag } from "@app/nlp-client";
import {
  acceptAllSuggestions,
  applyEditsToBlocks,
  bringBack,
  changedCount,
  fixFlag,
  initReview,
  keepFlag,
  leaveOut,
  nextOpen,
  openCount,
  rebase,
  reopenFlag,
  reviewEdits,
  reviewOutline,
  reviewText,
  stateOffset,
  strikeMarked,
  toggleHeading,
} from "./ocrReview.js";

const flag = (text: string, word: string, suggestions: string[] = [], from = 0): OcrFlag => {
  const start = text.indexOf(word, from);
  return {
    start,
    end: start + word.length,
    word,
    reason: "unknown",
    conf: 0.9,
    suggestions,
    box: { page: 1, x: 0, y: 0, w: 0.1, h: 0.05 },
  };
};

const TEXT = "Wij gingen sarnen naar de rnarkt en kochten vis.";

describe("ocr review state", () => {
  it("applies fixes without shifting the original offsets", () => {
    let s = initReview(TEXT, [flag(TEXT, "rnarkt", ["markt"]), flag(TEXT, "sarnen", ["samen"])]);
    expect(s.flags.map((f) => f.word)).toEqual(["sarnen", "rnarkt"]);
    s = fixFlag(s, 0, "samen");
    s = fixFlag(s, 1, "markt");
    expect(reviewText(s)).toBe("Wij gingen samen naar de markt en kochten vis.");
    expect(reviewEdits(s)).toEqual([
      { start: 11, end: 17, text: "samen" },
      { start: 26, end: 32, text: "markt" },
    ]);
    expect(changedCount(s)).toBe(2);
    s = reopenFlag(s, 0);
    expect(reviewText(s)).toContain("sarnen");
  });

  it("keeps, accepts all and finds the next open word", () => {
    let s = initReview(TEXT, [flag(TEXT, "sarnen", ["samen"]), flag(TEXT, "kochten")]);
    expect(nextOpen(s, 0, 1)).toBe(1);
    expect(nextOpen(s, 0, -1)).toBe(1);
    s = acceptAllSuggestions(s);
    expect(reviewText(s)).toContain("samen");
    expect(openCount(s)).toBe(1); // no suggestion for "kochten"
    s = keepFlag(s, 1);
    expect(openCount(s)).toBe(0);
    expect(nextOpen(s, 0, 1)).toBe(-1);
    // A "fix" equal to the recognised word is a keep.
    expect(fixFlag(initReview(TEXT, [flag(TEXT, "vis")]), 0, "vis").flags[0]?.status).toBe("kept");
  });

  it("drops overlapping and out-of-range flags", () => {
    const f = flag(TEXT, "sarnen");
    const s = initReview(TEXT, [f, { ...f, start: f.start + 2 }, { ...f, start: 90, end: 95 }]);
    expect(s.flags).toHaveLength(1);
  });

  it("rebase keeps open flags that are still there after a hand edit", () => {
    let s = initReview(TEXT, [flag(TEXT, "sarnen", ["samen"]), flag(TEXT, "rnarkt")]);
    s = fixFlag(s, 0, "samen");
    const edited = "Gisteren " + reviewText(s);
    const r = rebase(s, edited);
    expect(r.text).toBe(edited);
    expect(r.flags).toHaveLength(1);
    expect(edited.slice(r.flags[0]!.start, r.flags[0]!.end)).toBe("rnarkt");
    expect(rebase(s, "Iets heel anders.").flags).toHaveLength(0);
  });

  it("applies page edits to course blocks, merging a joined hyphenation", () => {
    const blocks = [{ text: "Verse groen-" }, { text: "ten en vis" }, { text: "Oefening 1" }];
    const page = blocks.map((b) => b.text).join("\n\n");
    const split = flag(page, "groen-\n\nten");
    const ening = flag(page, "Oefening");
    const out = applyEditsToBlocks(blocks, [
      { start: split.start, end: split.end, text: "groenten" },
      { start: ening.start, end: ening.end, text: "Opdracht" },
    ]);
    expect(out.map((b) => b.text)).toEqual(["Verse groenten en vis", "Opdracht 1"]);
    expect(applyEditsToBlocks(blocks, [])).toEqual(blocks);
  });
});

const h2 = (text: string, heading: string) => ({
  level: 2 as const,
  text: heading,
  char: text.indexOf(heading),
});
const out = (text: string, at: number, page = 1): LeftOutBlock => ({
  page,
  reason: "header",
  text,
  at,
});
const caption = (text: string, part: string): OcrBlock => ({
  page: 1,
  kind: "para",
  text: part,
  offset: text.indexOf(part),
  mark: "caption",
});

describe("ocr review state with an outline", () => {
  it("reads the server's flags (code points) as UTF-16 offsets", () => {
    const text = "\u{1F600} Wij gingen sarnen naar huis.";
    const cp = [...text.slice(0, text.indexOf("sarnen"))].length;
    let s = initReview(text, [{ ...flag(text, "sarnen"), start: cp, end: cp + 6 }]);
    expect(text.slice(s.flags[0]!.start, s.flags[0]!.end)).toBe("sarnen");
    s = fixFlag(s, 0, "samen");
    expect(reviewText(s)).toBe("\u{1F600} Wij gingen samen naar huis.");
  });

  it("a fixed word in a heading keeps the heading with the new text", () => {
    const text = "De rnarkt\n\nWij gingen naar de markt.\n\nThuis\n\nWe aten vis.";
    let s = initReview(text, [flag(text, "rnarkt", ["markt"])], {
      outline: [h2(text, "De rnarkt"), h2(text, "Thuis")],
    });
    s = fixFlag(s, 0, "markt");
    const fixed = reviewText(s);
    expect(reviewOutline(s)).toEqual([
      { level: 2, text: "De markt", char: 0 },
      { level: 2, text: "Thuis", char: fixed.indexOf("Thuis") },
    ]);
  });

  it("bringing a block back shifts later headings", () => {
    const text = "Wij gingen naar de markt.\n\nThuis\n\nWe aten vis.";
    let s = initReview(text, [], {
      outline: [h2(text, "Thuis")],
      leftOut: [out("Hoofdstuk 1", 0), out("12", text.indexOf("\n\nThuis"))],
    });
    expect(s.leftOut.map((b) => b.back)).toEqual([false, false]);
    s = bringBack(bringBack(s, 0), 1);
    expect(reviewText(s)).toBe(
      "Hoofdstuk 1\n\nWij gingen naar de markt.\n\n12\n\nThuis\n\nWe aten vis.",
    );
    expect(reviewOutline(s)).toEqual([
      { level: 2, text: "Thuis", char: reviewText(s).indexOf("Thuis") },
    ]);
    s = leaveOut(leaveOut(s, 0), 1);
    expect(reviewText(s)).toBe(text);
    expect(reviewOutline(s)).toEqual([h2(text, "Thuis")]);
  });

  it("striking a caption removes it and keeps the outline right", () => {
    const text = "Thuis\n\nFoto: de markt\n\nWe aten vis.\n\nLater\n\nWe sliepen.\n\nNoot 1";
    let s = initReview(text, [], {
      outline: [h2(text, "Thuis"), h2(text, "Later")],
      blocks: [caption(text, "Foto: de markt"), { ...caption(text, "Noot 1"), mark: "footnote" }],
    });
    expect(s.marked).toEqual([
      { page: 1, offset: 7, mark: "caption", length: 14, struck: false },
      { page: 1, offset: text.indexOf("Noot 1"), mark: "footnote", length: 6, struck: false },
    ]);
    expect(reviewText(s)).toBe(text);
    s = strikeMarked(strikeMarked(s, 0), 1);
    expect(reviewText(s)).toBe("Thuis\n\nWe aten vis.\n\nLater\n\nWe sliepen.");
    expect(reviewOutline(s)).toEqual([
      { level: 2, text: "Thuis", char: 0 },
      { level: 2, text: "Later", char: reviewText(s).indexOf("Later") },
    ]);
  });

  it("a heading whose paragraph is deleted in the whole-text edit goes", () => {
    const text = "Op de markt\n\nWij kochten vis.\n\nThuis\n\nWe aten vis.\n\nLater\n\nWe sliepen.";
    const s = initReview(text, [], {
      outline: [h2(text, "Op de markt"), h2(text, "Thuis"), h2(text, "Later")],
    });
    const edited = "Op de markt\n\nWij kochten vis.\n\nWe aten vis.\n\nLater\n\nWe sliepen.";
    expect(reviewOutline(rebase(s, edited))).toEqual([
      { level: 2, text: "Op de markt", char: 0 },
      { level: 2, text: "Later", char: edited.indexOf("Later") },
    ]);
  });

  it("two headings merged into one paragraph both go", () => {
    const text = "Op de markt\n\nThuis\n\nWe aten vis.";
    const s = initReview(text, [], { outline: [h2(text, "Op de markt"), h2(text, "Thuis")] });
    const r = rebase(s, "Op de markt Thuis\n\nWe aten vis.");
    expect(reviewOutline(r)).toEqual([]);
  });

  it("toggleHeading turns text into a heading and back", () => {
    const text = "Thuis\n\nWe aten vis.\n\nDaarna sliepen we.";
    let s = initReview(text, [], { outline: [h2(text, "Thuis")] });
    const at = text.indexOf("We aten");
    s = toggleHeading(s, at);
    expect(reviewOutline(s)).toEqual([
      h2(text, "Thuis"),
      { level: 2, text: "We aten vis.", char: at },
    ]);
    expect(toggleHeading(s, at + 3)).toBe(s); // not a paragraph start
    s = toggleHeading(toggleHeading(s, 0), at);
    expect(reviewOutline(s)).toEqual([]);
  });

  it("reviewText and reviewOutline agree", () => {
    const text =
      "Hoofdstuk een\n\nDe rnarkt\n\nFoto: de markt\n\nWij kochten vis.\n\nThuis\n\nWe aten vis.";
    let s = initReview(text, [flag(text, "rnarkt", ["markt"])], {
      outline: [h2(text, "Hoofdstuk een"), h2(text, "De rnarkt"), h2(text, "Thuis")],
      blocks: [caption(text, "Foto: de markt")],
      leftOut: [out("Pagina 3", text.indexOf("Thuis")), out("Kop", text.length)],
    });
    s = bringBack(bringBack(strikeMarked(acceptAllSuggestions(s), 0), 0), 1);
    s = toggleHeading(s, text.indexOf("Wij kochten"));
    const final = reviewText(s);
    const starts = new Set(paragraphStarts(final));
    const outline = reviewOutline(s);
    expect(outline.map((o) => o.text)).toEqual([
      "Hoofdstuk een",
      "De markt",
      "Wij kochten vis.",
      "Thuis",
    ]);
    for (const o of outline) {
      expect(starts.has(o.char)).toBe(true);
      expect(final.startsWith(o.text, o.char)).toBe(true);
    }
    expect(final.endsWith("We aten vis.\n\nKop")).toBe(true);
  });

  it("rebase finds the left-out places and the marked blocks again by their text", () => {
    const text =
      "Op de markt\n\nFoto: de markt\n\nWij kochten vis.\n\nNoot 1\n\nThuis\n\nWe aten vis.";
    let s = initReview(text, [], {
      outline: [h2(text, "Thuis")],
      blocks: [caption(text, "Foto: de markt"), caption(text, "Noot 1")],
      leftOut: [
        out("Pagina 2", text.indexOf("Thuis")),
        out("Kop", text.indexOf("Wij kochten")),
        out("Pagina 1", 0),
        out("Slot", text.length),
      ],
    });
    s = strikeMarked(bringBack(s, 2), 1);
    const edited =
      "Pagina 1\n\nAan het begin.\n\nOp de markt\n\nFoto: de markt\n\nWij kochten veel vis.\n\nThuis\n\nWe aten vis.";
    const r = rebase(s, edited);
    expect(r.text).toBe(edited);
    // Brought back: now part of the text; its anchor paragraph edited: dropped.
    expect(r.leftOut).toEqual([
      { ...out("Pagina 2", edited.indexOf("Thuis")), back: false },
      { ...out("Slot", edited.length), back: false },
    ]);
    // Struck: gone with its text.
    expect(r.marked).toEqual([
      { page: 1, offset: edited.indexOf("Foto"), mark: "caption", length: 14, struck: false },
    ]);
    expect(reviewOutline(r)).toEqual([h2(edited, "Thuis")]);
    expect(reviewText(bringBack(r, 0))).toContain("Wij kochten veel vis.\n\nPagina 2\n\nThuis");
  });

  it("striking the last two marked blocks takes both out", () => {
    const text = "We aten vis.\n\nNoot 1\n\nNoot 2";
    let s = initReview(text, [], {
      blocks: [caption(text, "Noot 1"), caption(text, "Noot 2")],
    });
    s = strikeMarked(strikeMarked(s, 0), 1);
    expect(reviewText(s)).toBe("We aten vis.");
  });

  it("a deleted heading does not move onto a paragraph that starts with its words", () => {
    const text = "Het weer\n\nHet weer is mooi vandaag.";
    const s = initReview(text, [], { outline: [h2(text, "Het weer")] });
    expect(reviewOutline(rebase(s, "Het weer is mooi vandaag."))).toEqual([]);
  });

  it("a heading joined with the paragraph after it goes", () => {
    const text = "Het weer\n\nHet weer is mooi vandaag.";
    const s = initReview(text, [], { outline: [h2(text, "Het weer")] });
    expect(reviewOutline(rebase(s, "Het weer Het weer is mooi vandaag."))).toEqual([]);
  });

  it("a heading stays when only the spaces in its line change", () => {
    const text = "Op de markt\n\nWij kochten vis.";
    const s = initReview(text, [], { outline: [h2(text, "Op de markt")] });
    const edited = "Op  de markt \n\nWij kochten vis.";
    expect(reviewOutline(rebase(s, edited))).toEqual([{ level: 2, text: "Op  de markt", char: 0 }]);
  });

  it("rebase finds a heading only as a whole word at a paragraph start", () => {
    const text = "Les 1\n\nWe aten vis.\n\nLes 12 begint hier.";
    const s = initReview(text, [], { outline: [h2(text, "Les 1")] });
    expect(reviewOutline(rebase(s, "We aten vis.\n\nLes 12 begint hier."))).toEqual([]);
  });

  it("rebase finds marked blocks at a paragraph start and left-out places by the next words", () => {
    const text = "Foto 1\n\nWe aten vis en daarna sliepen we lang.\n\nNa Foto 1 kwam niets.";
    const s = initReview(text, [], {
      blocks: [caption(text, "Foto 1")],
      leftOut: [out("Pagina 2", text.indexOf("We aten"))],
    });
    const edited = "Na Foto 1 kwam niets.\n\nWe aten vis en daarna sliepen we kort.";
    const r = rebase(s, edited);
    expect(r.marked).toEqual([]);
    expect(r.leftOut.map((b) => b.at)).toEqual([edited.indexOf("We aten")]);
  });

  it("a fix that joins a heading's paragraph to the one before drops the heading", () => {
    const text = "Wij kochten groen-\n\nten op de markt\n\nWe aten vis.";
    let s = initReview(text, [flag(text, "groen-\n\nten", ["groenten"])], {
      outline: [h2(text, "ten op de markt")],
    });
    expect(reviewOutline(s)).toHaveLength(1);
    s = acceptAllSuggestions(s);
    expect(reviewText(s)).toBe("Wij kochten groenten op de markt\n\nWe aten vis.");
    expect(reviewOutline(s)).toEqual([]);
  });

  it("stateOffset maps a paragraph start of reviewText to the state's text", () => {
    const text = "De rnarkt\n\nFoto\n\nWe aten vis.";
    let s = initReview(text, [flag(text, "rnarkt", ["markt"])], {
      blocks: [caption(text, "Foto")],
      leftOut: [out("Kop", 0)],
    });
    s = bringBack(strikeMarked(acceptAllSuggestions(s), 0), 0);
    const final = reviewText(s);
    expect(final).toBe("Kop\n\nDe markt\n\nWe aten vis.");
    expect(stateOffset(s, final.indexOf("De markt"))).toBe(0);
    expect(stateOffset(s, final.indexOf("We aten"))).toBe(text.indexOf("We aten"));
    expect(stateOffset(s, 0)).toBeNull(); // a brought-back block
    s = toggleHeading(s, stateOffset(s, final.indexOf("We aten"))!);
    expect(reviewOutline(s)).toEqual([h2(final, "We aten vis.")]);
  });

  it("rebase finds a left-out place by words of its own paragraph only", () => {
    const text = "Thuis\n\nWe aten vis.";
    const s = initReview(text, [], { leftOut: [out("Pagina 2", 0)] });
    const edited = "Thuis\n\nWe aten soep.";
    expect(rebase(s, edited).leftOut.map((b) => b.at)).toEqual([0]);
  });
});
