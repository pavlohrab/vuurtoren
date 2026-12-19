import { describe, expect, it } from "vitest";
import { paragraphStarts } from "@app/core";
import {
  applyCorrections,
  type CarefulChange,
  type CarefulOutcome,
  type CarefulPage,
} from "@app/ai";
import type { CarefulCorrection as Correction } from "@app/ai";
import type { LeftOutBlock, OcrBlock, OcrFlag } from "@app/nlp-client";
import {
  acceptAll,
  acceptAllSuggestions,
  acceptChange,
  flagHidden,
  pendingCount,
  pickReading,
  undoChange,
  applyEditsToBlocks,
  bringBack,
  changedCount,
  fixFlag,
  initReview,
  keepFlag,
  listedChanges,
  readingsToPick,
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
import { carefulEdits } from "./carefulEdits.js";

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

/** A scan's text from its pages' blocks, joined by blank lines, with the blocks and their offsets. */
function scan(pages: string[][]): { text: string; blocks: OcrBlock[] } {
  const blocks: OcrBlock[] = [];
  let text = "";
  pages.forEach((parts, k) => {
    for (const part of parts) {
      if (text) text += "\n\n";
      blocks.push({ page: k + 1, kind: "para", text: part, offset: text.length });
      text += part;
    }
  });
  return { text, blocks };
}

type Change = CarefulChange;
const fixC = (i: number, block: string, before: string, after: string, broughtIn: string[] = []) =>
  ({ i, op: "fix", block, blocks: [block], before, after, broughtIn }) as Change;
const corrected = (changes: Change[]): CarefulOutcome => ({
  status: "corrected",
  result: { blocks: [], leftOut: [], changes, refused: [], broughtIn: [] },
  ms: 1,
});
const PAGE = ["Mijn dag", "De kat zat op de rnat.", "Het was een rnooie dag."];

describe("careful changes in the review", () => {
  it("a fix change becomes an edit inside its block", () => {
    const doc = scan([PAGE]);
    const [c, ...rest] = carefulEdits(doc, 1, corrected([fixC(0, "2", "rnat", "mat")]));
    expect(rest).toEqual([]);
    const at = doc.text.indexOf("rnat");
    expect(c).toMatchObject({
      page: 1,
      state: "pending",
      edits: [{ start: at, end: at + 4, text: "mat" }],
    });
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected([fixC(0, "2", "rnat", "mat")]) }],
    });
    expect(reviewText(s)).toBe(doc.text.replace("rnat", "mat"));
  });

  it("undo puts the words back", () => {
    const doc = scan([PAGE]);
    let s = initReview(doc.text, [], {
      ...doc,
      careful: [
        {
          n: 1,
          outcome: corrected([fixC(0, "2", "rnat", "mat"), fixC(1, "3", "rnooie", "mooie")]),
        },
      ],
    });
    expect(s.changes).toHaveLength(2);
    s = undoChange(s, s.changes[0]!.id);
    expect(s.changes[0]!.state).toBe("undone");
    expect(reviewText(s)).toBe(doc.text.replace("rnooie", "mooie"));
    s = acceptChange(s, s.changes[0]!.id);
    expect(reviewText(s)).toBe(doc.text.replace("rnat", "mat").replace("rnooie", "mooie"));
  });

  it("a model drop shows as a struck-out block and can be brought back", () => {
    const doc = scan([PAGE]);
    const drop: Change = {
      i: 0,
      op: "drop",
      block: "1",
      blocks: ["1"],
      before: "Mijn dag",
      after: "",
      broughtIn: [],
    };
    let s = initReview(doc.text, [], { ...doc, careful: [{ n: 1, outcome: corrected([drop]) }] });
    expect(s.changes[0]).toMatchObject({ drop: true, label: "The AI left this out." });
    expect(reviewText(s)).toBe(`${PAGE[1]}\n\n${PAGE[2]}`);
    s = undoChange(s, s.changes[0]!.id);
    expect(reviewText(s)).toBe(doc.text);
  });

  it("a kind change moves the outline", () => {
    const doc = scan([PAGE]);
    const kind = (i: number, block: string, k: "heading" | "para"): Change => ({
      i,
      op: "kind",
      block,
      blocks: [block],
      kind: k,
      before: "",
      after: "",
      broughtIn: [],
    });
    let s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected([kind(0, "1", "heading")]) }],
    });
    expect(reviewOutline(s)).toEqual([{ level: 2, text: "Mijn dag", char: 0 }]);
    s = undoChange(s, s.changes[0]!.id);
    expect(reviewOutline(s)).toEqual([]);
    // A heading the server found becomes text.
    const second = doc.text.indexOf(PAGE[1]!);
    s = initReview(doc.text, [], {
      ...doc,
      outline: [{ level: 2, text: PAGE[1]!, char: second }],
      careful: [{ n: 1, outcome: corrected([kind(0, "2", "para")]) }],
    });
    expect(reviewOutline(s)).toEqual([]);
  });

  it("flags inside an applied change are hidden", () => {
    const doc = scan([PAGE]);
    let s = initReview(
      doc.text,
      [flag(doc.text, "rnat", ["mat"]), flag(doc.text, "rnooie", ["mooie"])],
      {
        ...doc,
        careful: [{ n: 1, outcome: corrected([fixC(0, "2", "de rnat", "de mat")]) }],
      },
    );
    expect(openCount(s)).toBe(1);
    expect(nextOpen(s, -1, 1)).toBe(1);
    expect(flagHidden(s, 0)).toBe(true);
    // A fix of a hidden flag does not reach the text.
    s = fixFlag(s, 0, "kat");
    expect(reviewText(s)).toBe(doc.text.replace("rnat", "mat"));
    s = undoChange(s, s.changes[0]!.id);
    expect(flagHidden(s, 0)).toBe(false);
    expect(reviewText(s)).toBe(doc.text.replace("rnat", "kat"));
  });

  it("Add text waits until no change is pending", () => {
    const doc = scan([PAGE]);
    let s = initReview(doc.text, [], {
      ...doc,
      careful: [
        {
          n: 1,
          outcome: corrected([fixC(0, "2", "rnat", "mat"), fixC(1, "3", "rnooie", "mooie")]),
        },
      ],
    });
    expect(pendingCount(s)).toBe(2);
    s = acceptChange(s, s.changes[1]!.id);
    expect(pendingCount(s)).toBe(1);
    s = acceptAll(s);
    expect(pendingCount(s)).toBe(0);
    expect(s.changes.map((c) => c.state)).toEqual(["accepted", "accepted"]);
  });

  it("picking the model's reading replaces the page", () => {
    const doc = scan([["Een", "Twee"], PAGE]);
    const reread: CarefulOutcome = {
      status: "reread",
      ours: [],
      changes: [fixC(0, "2", "rnat", "mat")],
      broughtIn: [],
      leftOut: [],
      theirs: [
        { id: "x0", kind: "title", text: "Mijn dag" },
        { id: "x1", kind: "para", text: "De kat zat op de mat. Het was een mooie dag." },
      ],
      theirsBroughtIn: ["mat", "mooie"],
      ms: 1,
    };
    let s = initReview(doc.text, [], { ...doc, careful: [{ n: 2, outcome: reread }] });
    // The reading waits for the learner's pick: only it counts.
    expect(pendingCount(s)).toBe(1);
    s = pickReading(s, 2, "theirs");
    expect(pendingCount(s)).toBe(0);
    const theirs = "Mijn dag\n\nDe kat zat op de mat. Het was een mooie dag.";
    expect(reviewText(s)).toBe(`Een\n\nTwee\n\n${theirs}`);
    expect(reviewOutline(s)).toEqual([{ level: 1, text: "Mijn dag", char: 11 }]);
    s = pickReading(s, 2, "ours");
    // Our reading with its own changes, each to check.
    expect(pendingCount(s)).toBe(1);
    expect(reviewText(s)).toBe(doc.text.replace("rnat", "mat"));
  });

  it("places a page's inserts by the order of the changes, and their splits after them", () => {
    const doc = scan([PAGE]);
    const ins = (i: number, id: string, text: string, blocks: string[]): Change => ({
      i,
      op: "insert",
      block: id,
      blocks,
      kind: "para",
      before: "",
      after: text,
      broughtIn: [],
    });
    const changes: Change[] = [
      ins(0, "2b", "Eerste nieuwe.", ["2"]),
      {
        i: 1,
        op: "split",
        block: "2b",
        blocks: ["2"],
        before: "Eerste nieuwe.",
        after: "Eerste\nnieuwe.",
        broughtIn: [],
      },
      ins(2, "n1", "Aan het begin.", []),
    ];
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected(changes) }],
    });
    expect(reviewText(s)).toBe(
      ["Aan het begin.", PAGE[0], PAGE[1], "Eerste", "nieuwe.", PAGE[2]].join("\n\n"),
    );
    // The split leans on the insert: they are one change, the insert at the start its own.
    expect(s.changes).toHaveLength(2);
  });

  it("joins and splits blocks in the server's text", () => {
    const doc = scan([["Het was een mooi-", "e dag. Wij gingen", "naar huis."]]);
    const changes: Change[] = [
      {
        i: 0,
        op: "merge",
        block: "1",
        blocks: ["1", "2"],
        before: "Het was een mooi-\ne dag. Wij gingen",
        after: "Het was een mooi- e dag. Wij gingen",
        broughtIn: [],
      },
      fixC(1, "1", "mooi- e", "mooie"),
      {
        i: 2,
        op: "split",
        block: "1",
        blocks: ["1", "2"],
        before: "Het was een mooie dag. Wij gingen",
        after: "Het was een mooie dag.\nWij gingen",
        broughtIn: [],
      },
      {
        i: 3,
        op: "merge",
        block: "1b",
        blocks: ["1", "2", "3"],
        before: "Wij gingen\nnaar huis.",
        after: "Wij gingen naar huis.",
        broughtIn: [],
      },
    ];
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected(changes) }],
    });
    expect(reviewText(s)).toBe("Het was een mooie dag.\n\nWij gingen naar huis.");
    s.changes.forEach((c) => expect(c.state).toBe("pending"));
    // The join and the fix in it are one change; the split and the second join are their own.
    expect(s.changes).toHaveLength(3);
    expect(reviewText(undoChange(s, s.changes[0]!.id))).toBe(
      "Het was een mooi-\n\ne dag.\n\nWij gingen naar huis.",
    );
  });

  it("a restored block leaves its page's left-out list while the change stands", () => {
    const doc = scan([PAGE]);
    const leftOut: LeftOutBlock[] = [{ page: 1, reason: "header", text: "Hoofdstuk 1", at: 0 }];
    const restore: Change = {
      i: 0,
      op: "restore",
      block: "d1",
      blocks: [],
      kind: "para",
      before: "",
      after: "Hoofdstuk 1",
      broughtIn: [],
    };
    let s = initReview(doc.text, [], {
      ...doc,
      leftOut,
      careful: [{ n: 1, outcome: corrected([restore]) }],
    });
    expect(s.changes[0]!.leftOut).toBe(0);
    expect(reviewText(s)).toBe(`Hoofdstuk 1\n\n${doc.text}`);
    // Bringing it back by hand as well does not put it in twice.
    s = bringBack(s, 0);
    expect(reviewText(s)).toBe(`Hoofdstuk 1\n\n${doc.text}`);
    s = undoChange(leaveOut(s, 0), s.changes[0]!.id);
    expect(reviewText(s)).toBe(doc.text);
  });

  it("lists a change's brought-in words, but not a fix's", () => {
    const doc = scan([PAGE]);
    const rewrite: Change = {
      i: 1,
      op: "rewrite",
      block: "3",
      blocks: ["3"],
      before: PAGE[2]!,
      after: "Het was een heel mooie dag.",
      broughtIn: ["heel", "mooie"],
    };
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected([fixC(0, "2", "rnat", "mat", ["mat"]), rewrite]) }],
    });
    expect(s.changes.map((c) => c.broughtIn)).toEqual([[], ["heel", "mooie"]]);
    // Only the words that changed are the edit.
    const at = doc.text.indexOf("rnooie");
    expect(s.changes[1]!.edits).toEqual([{ start: at, end: at + 6, text: "heel mooie" }]);
  });

  it("a block left out next to a rewritten one stays a change of its own", () => {
    const doc = scan([PAGE]);
    const drop: Change = {
      i: 0,
      op: "drop",
      block: "2",
      blocks: ["2"],
      before: PAGE[1]!,
      after: "",
      broughtIn: [],
    };
    const rewrite: Change = {
      i: 1,
      op: "rewrite",
      block: "3",
      blocks: ["3"],
      before: PAGE[2]!,
      after: "Het was een mooie dag.",
      broughtIn: [],
    };
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected([drop, rewrite]) }],
    });
    expect(s.changes.map((c) => c.label)).toEqual([
      "The AI left this out.",
      "The AI rewrote this part.",
    ]);
    expect(reviewText(undoChange(s, s.changes[0]!.id))).toBe(doc.text.replace("rnooie", "mooie"));
  });

  it("drops a change it cannot place, and every change when the blocks do not fit the text", () => {
    const doc = scan([PAGE]);
    expect(carefulEdits(doc, 1, corrected([fixC(0, "2", "hond", "kat")]))).toEqual([]);
    const moved = { ...doc, blocks: doc.blocks.map((b) => ({ ...b, offset: b.offset + 1 })) };
    expect(carefulEdits(moved, 1, corrected([fixC(0, "2", "rnat", "mat")]))).toEqual([]);
  });

  it("rebase keeps the accepted changes in the text and drops the rest", () => {
    const doc = scan([PAGE]);
    let s = initReview(doc.text, [], {
      ...doc,
      careful: [
        {
          n: 1,
          outcome: corrected([fixC(0, "2", "rnat", "mat"), fixC(1, "3", "rnooie", "mooie")]),
        },
      ],
    });
    s = undoChange(acceptChange(s, s.changes[0]!.id), s.changes[1]!.id);
    const edited = reviewText(s) + " Einde.";
    const next = rebase(s, edited);
    expect(next.changes).toEqual([]);
    expect(reviewText(next)).toBe(edited);
  });
});

describe("careful changes after review", () => {
  it("labels every kind of change, and only a block taken out is a drop", () => {
    const doc = scan([["Mijn dag", "De kat zat. Op de mat.", "Het was", "een dag."]]);
    const one = (c: Change) => carefulEdits(doc, 1, corrected([c]));
    const base = { i: 0, broughtIn: [] as string[] };
    const cases: [Change, string, boolean][] = [
      [fixC(0, "2", "mat", "bank"), "The AI fixed this word.", false],
      [
        {
          ...base,
          op: "rewrite",
          block: "2",
          blocks: ["2"],
          before: "De kat zat. Op de mat.",
          after: "De kat lag. Op de mat.",
        },
        "The AI rewrote this part.",
        false,
      ],
      [
        {
          ...base,
          op: "merge",
          block: "3",
          blocks: ["3", "4"],
          before: "Het was\neen dag.",
          after: "Het was een dag.",
        },
        "The AI joined two paragraphs.",
        false,
      ],
      [
        {
          ...base,
          op: "split",
          block: "2",
          blocks: ["2"],
          before: "De kat zat. Op de mat.",
          after: "De kat zat.\nOp de mat.",
        },
        "The AI split a paragraph in two.",
        false,
      ],
      [
        {
          ...base,
          op: "insert",
          block: "n1",
          blocks: ["1"],
          kind: "para",
          before: "",
          after: "Nieuw.",
        },
        "The AI added this paragraph.",
        false,
      ],
      [
        {
          ...base,
          op: "order",
          blocks: ["1", "2", "3", "4"],
          before: "",
          after: "De kat zat. Op de mat.\nMijn dag\nHet was\neen dag.",
        },
        "The AI changed the order of the paragraphs.",
        false,
      ],
      [
        { ...base, op: "kind", block: "1", blocks: ["1"], kind: "heading", before: "", after: "" },
        "The AI made this a heading.",
        false,
      ],
      [
        { ...base, op: "drop", block: "4", blocks: ["4"], before: "een dag.", after: "" },
        "The AI left this out.",
        true,
      ],
    ];
    for (const [c, label, drop] of cases) {
      const [r, ...rest] = one(c);
      expect(rest).toEqual([]);
      expect({ op: c.op, label: r?.label, drop: Boolean(r?.drop) }).toEqual({
        op: c.op,
        label,
        drop,
      });
    }
    const leftOut: LeftOutBlock[] = [{ page: 1, reason: "header", text: "Kop", at: 0 }];
    const [r] = carefulEdits(
      { ...doc, leftOut },
      1,
      corrected([
        { ...base, op: "restore", block: "d1", blocks: [], kind: "para", before: "", after: "Kop" },
      ]),
    );
    expect(r?.label).toBe("The AI put back a block that was left out.");
  });

  const rereadOf = (changes: Change[]): CarefulOutcome => ({
    status: "reread",
    ours: [],
    changes,
    broughtIn: [],
    leftOut: [],
    theirs: [
      { id: "x0", kind: "title", text: "Mijn dag" },
      { id: "x1", kind: "para", text: "De kat zat op de mat." },
    ],
    theirsBroughtIn: ["mat"],
    ms: 1,
  });

  it("a reading waits for the pick: not in the text, and Accept all leaves it", () => {
    const doc = scan([["Een", "Twee"], PAGE]);
    let s = initReview(doc.text, [], {
      ...doc,
      careful: [
        { n: 1, outcome: corrected([fixC(0, "2", "Twee", "Drie")]) },
        { n: 2, outcome: rereadOf([fixC(0, "2", "rnat", "mat")]) },
      ],
    });
    expect(pendingCount(s)).toBe(2);
    // Until the pick the page stays as the server read it, headings and all.
    expect(reviewText(s)).toBe(doc.text.replace("Twee", "Drie"));
    expect(reviewOutline(s)).toEqual([]);
    s = acceptAll(s);
    expect(pendingCount(s)).toBe(1);
    expect(readingsToPick(s)).toEqual([2]);
    s = pickReading(s, 2, "theirs");
    expect(pendingCount(s)).toBe(0);
  });

  it("a page whose changes could not be placed stays as read", () => {
    const doc = scan([PAGE]);
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected([fixC(0, "2", "hond", "kat")]) }],
    });
    expect(s.changes).toEqual([]);
    expect(s.asRead).toEqual([{ page: 1, at: 0 }]);
  });

  it("a page the AI could not check is told apart from one it left as read", () => {
    const doc = scan([PAGE, PAGE]);
    const s = initReview(doc.text, [], {
      ...doc,
      careful: [
        { n: 1, outcome: { status: "unchanged", reason: "provider" } },
        { n: 2, outcome: corrected([]) },
      ],
    });
    expect(s.asRead).toEqual([
      { page: 1, at: 0, failed: true },
      { page: 2, at: doc.blocks.find((b) => b.page === 2)?.offset },
    ]);
  });

  it("rebase keeps the brought-in words of accepted changes marked", () => {
    const doc = scan([PAGE]);
    const rewrite: Change = {
      i: 0,
      op: "rewrite",
      block: "3",
      blocks: ["3"],
      before: PAGE[2]!,
      after: "Het was een heel mooie dag.",
      broughtIn: ["heel", "mooie"],
    };
    let s = initReview(doc.text, [], {
      ...doc,
      careful: [{ n: 1, outcome: corrected([rewrite]) }],
    });
    s = acceptAll(s);
    const edited = "Voorwoord.\n\n" + reviewText(s);
    const next = rebase(s, edited);
    expect(reviewText(next)).toBe(edited);
    expect(pendingCount(next)).toBe(0);
    expect(listedChanges(next)).toEqual([]);
    const at = edited.indexOf("heel mooie");
    expect(next.changes).toMatchObject([
      {
        state: "accepted",
        kept: true,
        broughtIn: ["heel", "mooie"],
        // Side by side, the two words are one mark.
        edits: [{ start: at, end: at + 10, text: "heel mooie" }],
      },
    ]);
    // A word the learner changed loses its mark; the others keep theirs.
    const again = rebase(s, reviewText(s).replace("heel mooie", "heel zonnige"));
    const heel = reviewText(s).indexOf("heel");
    expect(again.changes.flatMap((c) => c.edits)).toEqual([
      { start: heel, end: heel + 4, text: "heel" },
    ]);
  });
});

describe("brought-in marks through Edit the whole text", () => {
  // The page holds "een" once; the AI puts a second "een" in, later in the same paragraph.
  const doc = scan([["Hier is een boek. Ik zag kat."]]);
  const rewrite: Change = {
    i: 0,
    op: "rewrite",
    block: "1",
    blocks: ["1"],
    before: "Hier is een boek. Ik zag kat.",
    after: "Hier is een boek. Ik zag een kat.",
    broughtIn: ["een"],
  };
  const accepted = () =>
    acceptAll(
      initReview(doc.text, [], { ...doc, careful: [{ n: 1, outcome: corrected([rewrite]) }] }),
    );
  const marks = (s: ReturnType<typeof rebase>) => s.changes.flatMap((c) => c.edits);
  const was = "Hier is een boek. Ik zag een kat.";
  const ai = was.lastIndexOf("een");

  it("a mark stays on the AI's copy of a word when text is added before it", () => {
    const s = accepted();
    expect(reviewText(s)).toBe(was);
    const next = rebase(s, `Voorwoord.\n\n${was}`);
    expect(marks(next)).toEqual([{ start: 12 + ai, end: 12 + ai + 3, text: "een" }]);
  });

  it("a mark stays put when the page's own copy of the word goes", () => {
    const next = rebase(accepted(), "Hier is boek. Ik zag een kat.");
    const at = "Hier is boek. Ik zag een kat.".lastIndexOf("een");
    expect(marks(next)).toEqual([{ start: at, end: at + 3, text: "een" }]);
  });

  it("a word the learner edited away loses its mark, never moving to another copy", () => {
    expect(marks(rebase(accepted(), "Hier is een boek. Ik zag de kat."))).toEqual([]);
  });
});

describe("brought-in marks by place", () => {
  // The page holds "de" once; the AI's rewrite has two, and the one after "man" is new.
  const doc = scan([["de man zag hond."]]);
  const rewrite: Change = {
    i: 0,
    op: "rewrite",
    block: "1",
    blocks: ["1"],
    before: "de man zag hond.",
    after: "nu ziet de man de hond.",
    broughtIn: ["de", "nu", "ziet"],
  };
  const now = "nu ziet de man de hond.";
  const added = now.lastIndexOf("de");

  it("Edit the whole text keeps the mark on the AI's copy of a repeated word", () => {
    const s = acceptAll(
      initReview(doc.text, [], { ...doc, careful: [{ n: 1, outcome: corrected([rewrite]) }] }),
    );
    expect(reviewText(s)).toBe(now);
    const next = rebase(s, now);
    expect(next.changes.flatMap((c) => c.edits)).toEqual([
      { start: 0, end: 7, text: "nu ziet" },
      { start: added, end: added + 2, text: "de" },
    ]);
    expect(next.changes[0]?.broughtIn).toEqual(["de", "nu", "ziet"]);
  });
});

describe("careful changes match the AI's result", () => {
  const BLOCKS = [
    "Het bijenhuisje",
    "Oma woont in een huis naast een schuurtje met bijen.",
    "Op donderdag slingert ze de honing en vult ze de pot-",
    "jes. De imker weet haar naam al.",
    "Ze praat graag over haar moestuin.",
  ];
  const LEFT = [{ reason: "number", text: "12" }];
  const page: CarefulPage = {
    n: 1,
    blocks: BLOCKS.map((text, k) => ({
      id: String(k + 1),
      kind: k === 0 ? "title" : "para",
      text,
    })),
    leftOut: LEFT,
    image: { mediaType: "image/jpeg", data: "" },
  };
  const scripts: [string, Correction[]][] = [
    [
      "fixes",
      [
        { op: "fix", b: "2", from: "huis", to: "huisje" },
        { op: "fix", b: "2", from: "bijen", to: "bijtjes" },
      ],
    ],
    [
      "a fix that empties a block, and a drop",
      [
        { op: "fix", b: "5", from: "Ze praat graag over haar moestuin.", to: "" },
        { op: "drop", b: "1" },
      ],
    ],
    [
      "a join with a fix over it, then a split",
      [
        { op: "merge", b: ["3", "4"] },
        { op: "fix", b: "3", from: "pot- jes", to: "potjes" },
        { op: "split", b: "3", before: "De imker" },
        { op: "fix", b: "3b", from: "naam", to: "voornaam" },
      ],
    ],
    [
      "inserts after inserts, a split of one, a restore",
      [
        { op: "insert", after: "2", id: "2b", kind: "para", text: "Een nieuwe zin. En nog een." },
        { op: "insert", after: "2b", id: "n1", kind: "heading", text: "Kop" },
        { op: "split", b: "2b", before: "En nog" },
        { op: "restore", d: 1, after: "0" },
      ],
    ],
    [
      "rewrites and kinds",
      [
        { op: "rewrite", b: "4", text: "jes. De imker uit het dorp weet haar naam al." },
        { op: "kind", b: "1", kind: "para" },
        { op: "kind", b: "5", kind: "heading" },
        { op: "fix", b: "4", from: "dorp", to: "stadje" },
      ],
    ],
    [
      "a new order",
      [
        { op: "order", ids: ["2", "1", "3", "4", "5"] },
        { op: "fix", b: "5", from: "graag", to: "vaak" },
      ],
    ],
  ];
  const before = "Voorwoord.";
  const after = "Achterwoord.";
  const doc = (() => {
    let text = before;
    const blocks: OcrBlock[] = [{ page: 1, kind: "para", text: before, offset: 0 }];
    for (const [k, b] of page.blocks.entries()) {
      text += "\n\n";
      blocks.push({ page: 2, kind: b.kind, text: b.text, offset: text.length });
      text += b.text;
      void k;
    }
    blocks.push({ page: 3, kind: "para", text: after, offset: text.length + 2 });
    text += `\n\n${after}`;
    const leftOut: LeftOutBlock[] = [
      { page: 2, reason: "number", text: "12", at: before.length + 2 },
    ];
    const outline = [{ level: 1 as const, text: BLOCKS[0]!, char: before.length + 2 }];
    return { text, blocks, leftOut, outline };
  })();

  for (const [name, ops] of scripts) {
    it(name, () => {
      const result = applyCorrections(page, ops);
      expect(result.refused).toEqual([]);
      let s = initReview(doc.text, [], {
        ...doc,
        careful: [{ n: 2, outcome: corrected(result.changes) }],
      });
      const want = [before, ...result.blocks.map((b) => b.text), after].join("\n\n");
      expect(reviewText(s)).toBe(want);
      // The headings follow the result's kinds.
      const heads = result.blocks
        .filter((b) => b.kind === "title" || b.kind === "heading")
        .map((b) => b.text);
      expect(reviewOutline(s).map((o) => o.text)).toEqual(heads);
      // Undoing every change gives back the server's text.
      for (const c of s.changes) s = undoChange(s, c.id);
      expect(reviewText(s)).toBe(doc.text);
    });
  }
});
