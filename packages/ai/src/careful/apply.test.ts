import { describe, expect, it } from "vitest";
import pageJson from "./fixtures/page.json";
import replyBadFrom from "./fixtures/reply-bad-from.json";
import replyBigDrop from "./fixtures/reply-big-drop.json";
import replyClean from "./fixtures/reply-clean.json";
import replyFixes from "./fixtures/reply-fixes.json";
import replyInvented from "./fixtures/reply-invented.json";
import replyMissingBlock from "./fixtures/reply-missing-block.json";
import replyOps from "./fixtures/reply-ops.json";
import replyReread from "./fixtures/reply-reread.json";
import { applyCorrections, isPoorPage } from "./apply.js";
import { parseCorrections, type CarefulPage, type Correction } from "./page.js";

const page = pageJson as CarefulPage;

/** The corrections of a saved reply, through the same parser the app uses. */
function ops(reply: unknown): Correction[] {
  const list = parseCorrections(JSON.stringify(reply));
  if (!list) throw new Error("fixture does not parse");
  return list;
}

const text = (id: string, r: ReturnType<typeof applyCorrections>): string | undefined =>
  r.blocks.find((b) => b.id === id)?.text;

describe("applyCorrections", () => {
  it("applies the fixes and lists each as a change", () => {
    const r = applyCorrections(page, ops(replyFixes));
    expect(r.refused).toEqual([]);
    expect(r.blocks.map((b) => b.id)).toEqual(["1", "2", "3", "5", "6", "7", "8", "9"]);
    expect(r.blocks[0]).toEqual({ id: "1", kind: "title", text: "Het bijenhuisje" });
    expect(text("2", r)).toContain("naast een schuurtje");
    expect(text("3", r)).toBe(
      "Op donderdagmiddag slingert ze de honing. Daar schept ze potjes, flesjes en glazen bakjes. De imker uit Sloterhoek weet haar voornaam al.",
    );
    expect(text("8", r)).toContain("over haar moestuin en");
    expect(r.changes).toEqual([
      {
        i: 0,
        op: "kind",
        block: "1",
        blocks: ["1"],
        kind: "title",
        before: "Het bijenhuisje",
        after: "Het bijenhuisje",
        broughtIn: [],
      },
      {
        i: 1,
        op: "fix",
        block: "2",
        blocks: ["2"],
        before: "cen",
        after: "een",
        broughtIn: ["een"],
      },
      {
        i: 2,
        op: "merge",
        block: "3",
        blocks: ["3", "4"],
        before: `${page.blocks[2]?.text}\n${page.blocks[3]?.text}`,
        after: text("3", applyCorrections(page, ops(replyFixes).slice(0, 3))),
        broughtIn: [],
      },
      {
        i: 3,
        op: "fix",
        block: "3",
        blocks: ["3", "4"],
        before: "voornarn",
        after: "voornaam",
        broughtIn: ["voornaam"],
      },
      {
        i: 4,
        op: "fix",
        block: "8",
        blocks: ["8"],
        before: "rnoestuin",
        after: "moestuin",
        broughtIn: ["moestuin"],
      },
    ]);
    expect(r.broughtIn).toEqual(["een", "moestuin", "voornaam"]);
    expect(r.leftOut).toEqual(page.leftOut);
    expect(r.reread).toBeUndefined();
  });

  it("a clean reply gives one change", () => {
    const r = applyCorrections(page, ops(replyClean));
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ i: 0, op: "kind", block: "1", kind: "title" });
    expect(r.refused).toEqual([]);
    expect(r.broughtIn).toEqual([]);
  });

  it("every op of reply-ops gives its block result", () => {
    const r = applyCorrections(page, ops(replyOps));
    expect(r.refused).toEqual([]);
    expect(r.blocks.map((b) => b.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "7",
      "n1",
      "6",
      "8",
      "8b",
      "d2",
    ]);
    expect(r.blocks.find((b) => b.id === "7")).toEqual({
      id: "7",
      kind: "list",
      text: "dikke handschoenen of een rookpot",
    });
    expect(r.blocks.find((b) => b.id === "n1")).toEqual({
      id: "n1",
      kind: "list",
      text: "een spuitje met suikerwater",
    });
    expect(text("8", r)).toBe("Na het slingeren drinkt ze thee met haar buurvrouw Ottelien.");
    expect(r.blocks.find((b) => b.id === "8b")).toEqual({
      id: "8b",
      kind: "para",
      text: "Ze kletst over haar rnoestuin en over de egel die altijd bij de schutting slaapt.",
    });
    expect(r.blocks.find((b) => b.id === "d2")).toEqual({
      id: "d2",
      kind: "para",
      text: "Blader om voor de bijenquiz.",
    });
    expect(r.leftOut).toEqual([
      { reason: "header", text: "Buitenleven 5" },
      { reason: "model", text: "Atelier Kwakkel", by: "model" },
    ]);
    expect(r.changes.map((c) => [c.i, c.op, c.block, c.blocks])).toEqual([
      [0, "order", undefined, ["1", "2", "3", "4", "5", "6", "7", "8", "9"]],
      [1, "drop", "9", ["9"]],
      [2, "restore", "d2", ["8"]],
      [3, "split", "8", ["8"]],
      [4, "insert", "n1", ["7"]],
      [5, "rewrite", "7", ["7"]],
    ]);
    expect(r.changes[1]).toMatchObject({ before: "Atelier Kwakkel", after: "" });
    expect(r.changes.map((c) => c.broughtIn)).toEqual([
      [],
      [],
      [],
      [],
      ["een", "met", "spuitje", "suikerwater"],
      ["dikke", "een", "handschoenen"],
    ]);
    expect(r.changes[3]?.after).toBe(`${text("8", r)}\n${text("8b", r)}`);
    expect(r.broughtIn).toEqual([
      "dikke",
      "een",
      "een",
      "handschoenen",
      "met",
      "spuitje",
      "suikerwater",
    ]);
  });

  it("refuses a fix whose from is not in the block, and leaves the page as it was", () => {
    const list = ops(replyBadFrom);
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.changes).toEqual([]);
    expect(r.blocks).toEqual(page.blocks);
    expect(r.leftOut).toEqual(page.leftOut);
  });

  it("refuses an op naming a block that is not there, and leaves the page as it was", () => {
    const list = ops(replyMissingBlock);
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.changes).toEqual([]);
    expect(r.blocks).toEqual(page.blocks);
  });

  it("refuses missing ids in after, d and order", () => {
    const list: Correction[] = [
      { op: "insert", after: "44", id: "n1", kind: "para", text: "x" },
      { op: "restore", d: 3, after: "1" },
      { op: "restore", d: 1, after: "44" },
      { op: "order", ids: ["2", "1", "44"] },
      { op: "merge", b: ["1", "44"] },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.blocks).toEqual(page.blocks);
    expect(r.leftOut).toEqual(page.leftOut);
  });

  it("refuses every drop when the drops add up to more than 30% of the words", () => {
    const list = ops(replyBigDrop);
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.changes).toEqual([]);
    expect(r.blocks).toEqual(page.blocks);
    expect(r.leftOut).toEqual(page.leftOut);
  });

  it("keeps the other ops of a reply whose drops are refused", () => {
    const list: Correction[] = [
      ...ops(replyBigDrop),
      { op: "fix", b: "2", from: "cen", to: "een" },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list.slice(0, 2));
    expect(r.changes.map((c) => c.i)).toEqual([2]);
  });

  it("lists an invented word as brought in", () => {
    const r = applyCorrections(page, ops(replyInvented));
    expect(text("2", r)).toContain("naast een blauw schuurtje");
    expect(r.changes[0]?.broughtIn).toEqual(["blauw", "een"]);
    expect(r.broughtIn).toEqual(["blauw", "een"]);
  });

  it("a word restored from a left-out block is not brought in", () => {
    const r = applyCorrections(page, [{ op: "restore", d: 2, after: "9" }]);
    expect(r.blocks.at(-1)).toEqual({
      id: "d2",
      kind: "para",
      text: "Blader om voor de bijenquiz.",
    });
    expect(r.changes[0]).toMatchObject({ op: "restore", blocks: ["9"], broughtIn: [] });
    expect(r.broughtIn).toEqual([]);
    expect(r.leftOut).toEqual([page.leftOut[0]]);
  });

  it("a restore with its own text brings in what is new, and a left-out block comes back once", () => {
    const list: Correction[] = [
      { op: "restore", d: 1, after: "0", text: "Buitenleven 6" },
      { op: "restore", d: 1, after: "1" },
    ];
    const r = applyCorrections(page, list);
    expect(r.blocks[0]).toEqual({ id: "d1", kind: "para", text: "Buitenleven 6" });
    expect(r.changes[0]).toMatchObject({ blocks: [], broughtIn: ["6"] });
    expect(r.refused).toEqual([list[1]]);
  });

  it("a reread stops and returns its Markdown", () => {
    const list: Correction[] = [
      { op: "fix", b: "2", from: "cen", to: "een" },
      ...ops(replyReread),
      { op: "drop", b: "9" },
    ];
    const r = applyCorrections(page, list);
    expect(r.reread).toBe((replyReread.corrections[0] as { markdown: string }).markdown);
    expect(r.changes.map((c) => c.op)).toEqual(["fix"]);
    expect(r.refused).toEqual([]);
    expect(r.blocks.map((b) => b.id)).toEqual(page.blocks.map((b) => b.id));

    const only = applyCorrections(page, ops(replyReread));
    expect(only.reread).toContain("# Het bijenhuisje");
    expect(only.blocks).toEqual(page.blocks);
  });

  describe("each change lists the page's own block ids", () => {
    it("merge, and a later fix in the merged block", () => {
      const r = applyCorrections(page, [
        { op: "merge", b: ["4", "3"] },
        { op: "fix", b: "4", from: "potjes", to: "potten" },
      ]);
      expect(r.changes.map((c) => c.blocks)).toEqual([
        ["3", "4"],
        ["3", "4"],
      ]);
    });

    it("split, and a later fix in the new half", () => {
      const r = applyCorrections(page, [
        { op: "split", b: "2", before: "Iedere" },
        { op: "split", b: "2", before: "naast" },
        { op: "fix", b: "2b", from: "Iedere", to: "Elke" },
        { op: "fix", b: "2bb", from: "naast", to: "bij" },
      ]);
      expect(r.refused).toEqual([]);
      expect(r.blocks.slice(1, 4).map((b) => b.id)).toEqual(["2", "2bb", "2b"]);
      expect(r.changes.map((c) => c.blocks)).toEqual([["2"], ["2"], ["2"], ["2"]]);
    });

    it("insert after a block, after an inserted block, and at the page start", () => {
      const r = applyCorrections(page, [
        { op: "merge", b: ["3", "4"] },
        { op: "insert", after: "3", id: "n1", kind: "para", text: "Nieuw." },
        { op: "insert", after: "n1", id: "n2", kind: "para", text: "Nog nieuwer." },
        { op: "insert", after: "0", id: "n3", kind: "heading", text: "Bovenaan" },
        { op: "insert", after: "1", id: "n1", kind: "para", text: "Dubbel." },
      ]);
      expect(r.changes.map((c) => [c.block, c.blocks])).toEqual([
        ["3", ["3", "4"]],
        ["n1", ["4"]],
        ["n2", ["4"]],
        ["n3", []],
      ]);
      expect(r.changes[3]?.kind).toBe("heading");
      expect(r.refused).toHaveLength(1);
    });

    it("order, in page order whatever order the model wrote", () => {
      const r = applyCorrections(page, [
        { op: "merge", b: ["5", "6"] },
        { op: "order", ids: ["7", "5", "2", "1", "3", "4", "8", "9"] },
      ]);
      expect(r.changes[1]?.blocks).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
      expect(r.blocks.slice(0, 3).map((b) => b.id)).toEqual(["7", "5", "2"]);
    });
  });

  it("refuses a merge of one block and a split at the block start", () => {
    const list: Correction[] = [
      { op: "merge", b: ["3"] },
      { op: "split", b: "2", before: "Wietske" },
      { op: "fix", b: "2", from: "", to: "x" },
    ];
    expect(applyCorrections(page, list).refused).toEqual(list);
  });

  it("does not change the page it was given", () => {
    const copy = structuredClone(page);
    applyCorrections(page, ops(replyOps));
    applyCorrections(page, ops(replyFixes));
    expect(page).toEqual(copy);
  });
});

describe("applyCorrections, review fixes", () => {
  it("never loses a block to an id clash: insert ids of left-out blocks, 0 or taken are refused", () => {
    const list: Correction[] = [
      { op: "insert", after: "1", id: "d1", kind: "para", text: "Nieuw." },
      { op: "restore", d: 1, after: "2" },
      { op: "order", ids: ["d1", "1", "2", "3", "4", "5", "6", "7", "8", "9"] },
      { op: "insert", after: "1", id: "0", kind: "para", text: "Nieuw." },
      { op: "insert", after: "1", id: "3", kind: "para", text: "Nieuw." },
      { op: "insert", after: "1", id: "n1", kind: "para", text: " " },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual([list[0], list[3], list[4], list[5]]);
    expect(r.blocks.map((b) => b.id).sort()).toEqual(
      [...page.blocks.map((b) => b.id), "d1"].sort(),
    );
    expect(r.blocks.slice(0, 2).map((b) => b.id)).toEqual(["d1", "1"]);
  });

  it("brought-in words of the changes add up to the result's", () => {
    for (const reply of [replyFixes, replyOps, replyInvented]) {
      const r = applyCorrections(page, ops(reply));
      expect(r.changes.flatMap((c) => c.broughtIn).sort()).toEqual(r.broughtIn);
    }
  });

  it("a block emptied by a rewrite or fix counts as a drop for the 30% guard", () => {
    const whole = page.blocks[2]?.text ?? "";
    const list: Correction[] = [
      { op: "rewrite", b: "2", text: "" },
      { op: "rewrite", b: "8", text: " " },
      { op: "fix", b: "3", from: whole, to: "" },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.blocks).toEqual(page.blocks);
    expect(r.leftOut).toEqual(page.leftOut);
  });

  it("a block emptied by a rewrite or fix moves to the left-out blocks", () => {
    const list: Correction[] = [
      { op: "rewrite", b: "9", text: "" },
      { op: "fix", b: "1", from: "Het bijenhuisje", to: " " },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual([]);
    expect(r.blocks.map((b) => b.id)).toEqual(["2", "3", "4", "5", "6", "7", "8"]);
    expect(r.leftOut.slice(2)).toEqual([
      { reason: "model", text: "Atelier Kwakkel", by: "model" },
      { reason: "model", text: "Het bijenhuisje", by: "model" },
    ]);
    expect(r.changes.map((c) => [c.op, c.block, c.before, c.after])).toEqual([
      ["rewrite", "9", "Atelier Kwakkel", ""],
      ["fix", "1", "Het bijenhuisje", ""],
    ]);
  });

  it("a restore with empty text brings back the left-out text", () => {
    const r = applyCorrections(page, [{ op: "restore", d: 1, after: "0", text: "" }]);
    expect(r.blocks[0]).toEqual({ id: "d1", kind: "para", text: "Buitenleven 5" });
    expect(r.changes[0]?.after).toBe("Buitenleven 5");
  });

  it("refuses an empty order", () => {
    const list: Correction[] = [{ op: "order", ids: [] }];
    expect(applyCorrections(page, list).refused).toEqual(list);
  });

  it("a change whose block is gone is followed by the change that moved it to the left-out blocks", () => {
    const r = applyCorrections(page, [
      ...ops(replyOps),
      { op: "rewrite", b: "n1", text: "" },
      { op: "split", b: "2", before: "Iedere" },
      { op: "drop", b: "2b" },
    ]);
    const ids = new Set(r.blocks.map((b) => b.id));
    for (const c of r.changes) {
      if (c.block === undefined || ids.has(c.block)) continue;
      const gone = r.changes.filter((x) => x.block === c.block && x.i >= c.i && x.after === "");
      expect(gone).toHaveLength(1);
      expect(r.leftOut).toContainEqual({ reason: "model", text: gone[0]?.before, by: "model" });
    }
  });

  it("never throws on odd op lists", () => {
    const odd: Correction[][] = [
      [],
      [{ op: "merge", b: [] }],
      [{ op: "order", ids: ["1", "1"] }],
      [{ op: "restore", d: 1e9, after: "0" }],
      [
        { op: "restore", d: 1, after: "0" },
        { op: "restore", d: 1, after: "0" },
      ],
      [{ op: "fix", b: "2", from: "cen", to: "$& $1 $$" }],
      [{ op: "insert", after: "0", id: "", kind: "para", text: "x" }],
      [{ op: "split", b: "2", before: "zzz" }],
      [
        { op: "reread", markdown: "" },
        { op: "drop", b: "1" },
      ],
      [
        { op: "drop", b: "1" },
        { op: "drop", b: "1" },
        { op: "restore", d: 3, after: "1" },
      ],
      page.blocks.map((b): Correction => ({ op: "rewrite", b: b.id, text: "" })),
      [
        { op: "merge", b: ["1", "2"] },
        { op: "merge", b: ["1", "3"] },
        { op: "split", b: "1", before: "Op" },
      ],
    ];
    for (const list of odd) {
      const r = applyCorrections(page, list);
      expect(r.changes.length + r.refused.length).toBeLessThanOrEqual(list.length);
      expect(r.blocks.filter((b) => !b.text.trim())).toEqual([]);
      expect(new Set(r.blocks.map((b) => b.id)).size).toBe(r.blocks.length);
    }
    const dollars = applyCorrections(page, odd[5] ?? []);
    expect(dollars.blocks[1]?.text).toContain("naast $& $1 $$ schuurtje");
  });
});

describe("applyCorrections, PR 7 review", () => {
  const unchanged = (list: Correction[]): void => {
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.changes).toEqual([]);
    expect(r.blocks).toEqual(page.blocks);
    expect(r.leftOut).toEqual(page.leftOut);
    expect(r.broughtIn).toEqual([]);
  };

  it("refuses a reply that rewrites every block to a dot", () => {
    unchanged(page.blocks.map((b): Correction => ({ op: "rewrite", b: b.id, text: "." })));
  });

  it("refuses two blocks shrunk to one word each, as it refuses dropping them", () => {
    unchanged([
      { op: "rewrite", b: "2", text: "Wietske" },
      { op: "fix", b: "8", from: page.blocks[7]?.text ?? "", to: "Ottelien" },
    ]);
  });

  it("keeps the ops that remove no words when the reply loses too many", () => {
    const list: Correction[] = [
      { op: "rewrite", b: "2", text: "Wietske" },
      { op: "kind", b: "1", kind: "title" },
      { op: "rewrite", b: "8", text: "Ottelien" },
      { op: "fix", b: "3", from: "Op", to: "Op een" },
      { op: "merge", b: ["3", "4"] },
      { op: "insert", after: "9", id: "n1", kind: "para", text: "Atelier" },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual([list[0], list[2]]);
    expect(r.changes.map((c) => c.i)).toEqual([1, 3, 4, 5]);
    expect(text("2", r)).toBe(page.blocks[1]?.text);
    expect(text("8", r)).toBe(page.blocks[7]?.text);
  });

  it("refuses the whole reply when it swaps most words for words of its own", () => {
    unchanged(
      page.blocks.map((b): Correction => ({
        op: "rewrite",
        b: b.id,
        text: b.text
          .split(" ")
          .map(() => "zoemer")
          .join(" "),
      })),
    );
  });

  it("counts restored left-out text in the words we read, so a restore cannot cover a drop", () => {
    // Dropping 29 of the 84 page words keeps 55, below 70%; the 5 restored words do not count.
    const list: Correction[] = [
      { op: "restore", d: 2, after: "9" },
      { op: "drop", b: "8" },
      { op: "drop", b: "6" },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual([list[1], list[2]]);
    expect(r.changes.map((c) => c.i)).toEqual([0]);
  });

  it("an insert never takes the id of a block of the page as sent, nor a number", () => {
    const list: Correction[] = [
      { op: "merge", b: ["3", "4"] },
      { op: "insert", after: "3", id: "4", kind: "para", text: "Iets nieuws." },
      { op: "drop", b: "9" },
      { op: "insert", after: "8", id: "9", kind: "para", text: "Bezoek onze site." },
      { op: "insert", after: "8", id: "12", kind: "para", text: "Bezoek onze site." },
      { op: "insert", after: "8", id: " 4", kind: "para", text: "Bezoek onze site." },
    ];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual([list[1], list[3], list[4], list[5]]);
    expect(r.blocks.map((b) => b.id)).toEqual(["1", "2", "3", "5", "6", "7", "8"]);
  });

  it("a fix whose from is twice in the block changes the first", () => {
    const r = applyCorrections(page, [{ op: "fix", b: "8", from: "over", to: "OVER" }]);
    expect(text("8", r)).toContain("kletst OVER haar rnoestuin en over de egel");
  });
});

describe("applyCorrections, PR 7 re-review", () => {
  const AD = Array.from({ length: 78 }, (_, k) => `korting${k}`);
  const withAd: CarefulPage = {
    ...page,
    leftOut: [...page.leftOut, { reason: "other", text: AD.join(" ") }],
  };

  it("restored left-out text does not count toward the 70%, so it cannot cover a big drop", () => {
    const list: Correction[] = [{ op: "restore", d: 3, after: "9" }, ...ops(replyBigDrop)];
    const r = applyCorrections(withAd, list);
    expect(r.refused).toEqual(list.slice(1));
    expect(r.blocks.map((b) => b.id)).toEqual([...page.blocks.map((b) => b.id), "d3"]);
  });

  it("refuses a reply that swaps the page's words for left-out words", () => {
    let k = 0;
    const list = page.blocks.map((b): Correction => {
      const n = b.text.split(" ").length;
      const text = AD.slice(k, k + n).join(" ");
      k += n;
      return { op: "rewrite", b: b.id, text };
    });
    const r = applyCorrections(withAd, list);
    expect(r.refused).toEqual(list);
    expect(r.blocks).toEqual(page.blocks);
  });

  it("a reply with a reread is not guarded, so the second reading still happens", () => {
    const list: Correction[] = [
      ...page.blocks.map((b): Correction => ({
        op: "rewrite",
        b: b.id,
        text: b.text
          .split(" ")
          .map(() => "zoemer")
          .join(" "),
      })),
      { op: "reread", markdown: "# Kop" },
    ];
    expect(applyCorrections(page, list).reread).toBe("# Kop");
  });

  it("refuses an order that does not name every block on the page", () => {
    const list: Correction[] = [{ op: "order", ids: ["9", "1"] }];
    const r = applyCorrections(page, list);
    expect(r.refused).toEqual(list);
    expect(r.blocks).toEqual(page.blocks);
  });
});

describe("isPoorPage", () => {
  const withWords = (n: number): CarefulPage => ({
    ...page,
    blocks: [{ id: "1", kind: "para", text: Array.from({ length: n }, () => "woord").join(" ") }],
  });

  it("is poor below 20 words", () => {
    expect(isPoorPage(withWords(19), 0)).toBe(true);
    expect(isPoorPage(withWords(20), 0)).toBe(false);
    expect(isPoorPage(withWords(0), 0)).toBe(true);
  });

  it("is poor at 0.2 flags per word", () => {
    expect(isPoorPage(withWords(100), 19)).toBe(false);
    expect(isPoorPage(withWords(100), 20)).toBe(true);
  });

  it("the sample page is not poor", () => {
    expect(isPoorPage(page, 3)).toBe(false);
  });
});
