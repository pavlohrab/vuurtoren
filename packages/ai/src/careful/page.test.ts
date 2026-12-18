import { describe, expect, it } from "vitest";
import pageJson from "./fixtures/page.json";
import replyFixes from "./fixtures/reply-fixes.json";
import replyOps from "./fixtures/reply-ops.json";
import replyReread from "./fixtures/reply-reread.json";
import notJson from "./fixtures/reply-not-json.txt?raw";
import { markdownBlocks, pageMessage, parseCorrections, type CarefulPage } from "./page.js";

const page = pageJson as CarefulPage;

describe("careful page", () => {
  it("the page message carries the image and the numbered blocks", () => {
    const m = pageMessage(page);
    expect(m.role).toBe("user");
    expect(Array.isArray(m.content)).toBe(true);
    const parts = m.content as Exclude<typeof m.content, string>;
    expect(parts).toHaveLength(2);
    expect(parts[0]).toEqual({ type: "image", mediaType: "image/png", data: page.image.data });
    expect(parts[1]?.type).toBe("text");
    expect(parts[1]?.type === "text" && parts[1].text).toMatchInlineSnapshot(`
      "Page 12. The app's text, as numbered blocks:
      [1] (para) De nieuwe buurt
      [2] (para) Sanne woont sinds de zomer in cen klein huis aan de rand van de stad. Elke ochtend fietst ze langs het kanaal naar haar werk.
      [3] (para) Op zaterdag gaat ze naar de markt. Daar koopt ze brood, kaas en
      [4] (para) verse groente. De koopman kent haar al bij narn.
      [5] (heading) Wat neem je mee?
      [6] (list) een tas voor de boodschappen
      [7] (list) gcnoeg gelcl of jc pas
      [8] (para) Na de rnarkt drinkt ze koffie met haar buurman Joris. Hij vertelt over zijn tuin en over de kat die altijd bij hem binnenloopt.
      [9] (para) Foto: Studio Noord

      Left out:
      D1 (header) Hoofdstuk 3 Wonen
      D2 (footer) Lees verder op de volgende bladzijde."
    `);
  });

  it("leaves the Left out lines away when nothing was left out", () => {
    const m = pageMessage({ ...page, blocks: page.blocks.slice(0, 1), leftOut: [] });
    const text = (m.content as Exclude<typeof m.content, string>)[1];
    expect(text).toEqual({
      type: "text",
      text: "Page 12. The app's text, as numbered blocks:\n[1] (para) De nieuwe buurt",
    });
  });

  it("parses a saved reply", () => {
    expect(parseCorrections(JSON.stringify(replyFixes))).toEqual([
      { op: "kind", b: "1", kind: "title" },
      { op: "fix", b: "2", from: "cen", to: "een" },
      { op: "merge", b: ["3", "4"] },
      { op: "fix", b: "3", from: "narn", to: "naam" },
      { op: "fix", b: "8", from: "rnarkt", to: "markt" },
    ]);
  });

  it("parses every op of the prompt", () => {
    expect(parseCorrections(JSON.stringify(replyOps))).toEqual(replyOps.corrections);
    expect(parseCorrections(JSON.stringify(replyReread))).toEqual(replyReread.corrections);
    expect(
      parseCorrections(
        '{"corrections": [{"op": "restore", "d": 1, "after": "0", "text": "Hoofdstuk 3"}]}',
      ),
    ).toEqual([{ op: "restore", d: 1, after: "0", text: "Hoofdstuk 3" }]);
  });

  it("block ids are the OcrBlock index plus one, so 0 is only the start of the page", () => {
    expect(page.blocks.map((b) => b.id)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  });

  it("takes a block id written as a number as its string", () => {
    expect(
      parseCorrections(
        JSON.stringify({
          corrections: [
            { op: "fix", b: 2, from: "cen", to: "een" },
            { op: "merge", b: [3, "4"] },
            { op: "restore", d: 1, after: 0 },
            { op: "insert", after: 5, id: "n1", kind: "list", text: "een lijstje" },
            { op: "order", ids: [1, 2, 3] },
          ],
        }),
      ),
    ).toEqual([
      { op: "fix", b: "2", from: "cen", to: "een" },
      { op: "merge", b: ["3", "4"] },
      { op: "restore", d: 1, after: "0" },
      { op: "insert", after: "5", id: "n1", kind: "list", text: "een lijstje" },
      { op: "order", ids: ["1", "2", "3"] },
    ]);
    expect(
      parseCorrections('{"corrections": [{"op": "fix", "b": 2, "from": 3, "to": "een"}]}'),
    ).toBeNull();
    expect(parseCorrections('{"corrections": [{"op": "drop", "b": true}]}')).toBeNull();
  });

  it("an empty list means the text is right", () => {
    expect(parseCorrections('{"corrections": []}')).toEqual([]);
  });

  it("parses a reply inside a code fence", () => {
    const fenced = "```json\n" + JSON.stringify(replyFixes, null, 2) + "\n```";
    expect(parseCorrections(fenced)).toEqual(replyFixes.corrections);
  });

  it("refuses a reply that is not JSON or names an unknown op", () => {
    expect(parseCorrections(notJson)).toBeNull();
    expect(parseCorrections('{"corrections": [{"op": "swap", "b": "1"}]}')).toBeNull();
    expect(parseCorrections('{"fixes": []}')).toBeNull();
    expect(
      parseCorrections('{"corrections": [{"op": "fix", "b": "1", "from": "cen"}]}'),
    ).toBeNull();
    expect(
      parseCorrections('{"corrections": [{"op": "kind", "b": "1", "kind": "quote"}]}'),
    ).toBeNull();
    expect(parseCorrections('{"corrections": [{"op": "merge", "b": "2"}]}')).toBeNull();
    expect(
      parseCorrections('{"corrections": [{"op": "restore", "d": "1", "after": "0"}]}'),
    ).toBeNull();
  });

  it("reads a reread answer's Markdown into blocks", () => {
    const md = replyReread.corrections[0]?.markdown ?? "";
    expect(markdownBlocks(md)).toEqual([
      { id: "x0", kind: "title", text: "De nieuwe buurt" },
      {
        id: "x1",
        kind: "para",
        text: "Sanne woont sinds de zomer in een klein huis aan de rand van de stad. Elke ochtend fietst ze langs het kanaal naar haar werk.",
      },
      {
        id: "x2",
        kind: "para",
        text: "Op zaterdag gaat ze naar de markt. Daar koopt ze brood, kaas en verse groente. De koopman kent haar al bij naam.",
      },
      { id: "x3", kind: "heading", text: "Wat neem je mee?" },
      { id: "x4", kind: "list", text: "een tas voor de boodschappen" },
      { id: "x5", kind: "list", text: "genoeg geld of je pas" },
      { id: "x6", kind: "para", text: "Na de markt drinkt ze koffie met haar buurman Joris." },
      {
        id: "x7",
        kind: "para",
        text: "Hij vertelt over zijn tuin en over de kat die altijd bij hem binnenloopt.",
      },
    ]);
    expect(markdownBlocks("### Deel\n\n* een\n• twee\n\n   \n")).toEqual([
      { id: "x0", kind: "heading", text: "Deel" },
      { id: "x1", kind: "list", text: "een" },
      { id: "x2", kind: "list", text: "twee" },
    ]);
  });
});
