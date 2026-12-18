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
      [1] (para) Het bijenhuisje
      [2] (para) Wietske bestiert sinds de lente twee bijenkasten naast cen schuurtje aan de kade. Iedere schemering wandelt ze langs de wetering naar haar kasten.
      [3] (para) Op donderdagmiddag slingert ze de honing. Daar schept ze potjes, flesjes en
      [4] (para) glazen bakjes. De imker uit Sloterhoek weet haar voornarn al.
      [5] (heading) Benodigdheden
      [6] (list) een imkerskap met kantwerk
      [7] (list) dikkc handschoencn of ecn rookpot
      [8] (para) Na het slingeren drinkt ze thee met haar buurvrouw Ottelien. Ze kletst over haar rnoestuin en over de egel die altijd bij de schutting slaapt.
      [9] (para) Atelier Kwakkel

      Left out:
      D1 (header) Buitenleven 5
      D2 (footer) Blader om voor de bijenquiz."
    `);
  });

  it("leaves the Left out lines away when nothing was left out", () => {
    const m = pageMessage({ ...page, blocks: page.blocks.slice(0, 1), leftOut: [] });
    const text = (m.content as Exclude<typeof m.content, string>)[1];
    expect(text).toEqual({
      type: "text",
      text: "Page 12. The app's text, as numbered blocks:\n[1] (para) Het bijenhuisje",
    });
  });

  it("parses a saved reply", () => {
    expect(parseCorrections(JSON.stringify(replyFixes))).toEqual([
      { op: "kind", b: "1", kind: "title" },
      { op: "fix", b: "2", from: "cen", to: "een" },
      { op: "merge", b: ["3", "4"] },
      { op: "fix", b: "3", from: "voornarn", to: "voornaam" },
      { op: "fix", b: "8", from: "rnoestuin", to: "moestuin" },
    ]);
  });

  it("parses every op of the prompt", () => {
    expect(parseCorrections(JSON.stringify(replyOps))).toEqual(replyOps.corrections);
    expect(parseCorrections(JSON.stringify(replyReread))).toEqual(replyReread.corrections);
    expect(
      parseCorrections(
        '{"corrections": [{"op": "restore", "d": 1, "after": "0", "text": "Buitenleven 5"}]}',
      ),
    ).toEqual([{ op: "restore", d: 1, after: "0", text: "Buitenleven 5" }]);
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
            { op: "insert", after: 5, id: "n1", kind: "list", text: "een spuitje" },
            { op: "order", ids: [1, 2, 3] },
          ],
        }),
      ),
    ).toEqual([
      { op: "fix", b: "2", from: "cen", to: "een" },
      { op: "merge", b: ["3", "4"] },
      { op: "restore", d: 1, after: "0" },
      { op: "insert", after: "5", id: "n1", kind: "list", text: "een spuitje" },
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
    expect(
      parseCorrections('{"corrections": [{"op": "restore", "d": 0, "after": "0"}]}'),
    ).toBeNull();
    expect(
      parseCorrections('{"corrections": [{"op": "restore", "d": -1, "after": "0"}]}'),
    ).toBeNull();
  });

  it("reads a reread answer's Markdown into blocks", () => {
    const md = replyReread.corrections[0]?.markdown ?? "";
    expect(markdownBlocks(md)).toEqual([
      { id: "x0", kind: "title", text: "Het bijenhuisje" },
      {
        id: "x1",
        kind: "para",
        text: "Wietske bestiert sinds de lente twee bijenkasten naast een schuurtje aan de kade. Iedere schemering wandelt ze langs de wetering naar haar kasten.",
      },
      {
        id: "x2",
        kind: "para",
        text: "Op donderdagmiddag slingert ze de honing. Daar schept ze potjes, flesjes en glazen bakjes. De imker uit Sloterhoek weet haar voornaam al.",
      },
      { id: "x3", kind: "heading", text: "Benodigdheden" },
      { id: "x4", kind: "list", text: "een imkerskap met kantwerk" },
      { id: "x5", kind: "list", text: "dikke handschoenen of een rookpot" },
      {
        id: "x6",
        kind: "para",
        text: "Na het slingeren drinkt ze thee met haar buurvrouw Ottelien.",
      },
      {
        id: "x7",
        kind: "para",
        text: "Ze kletst over haar moestuin en over de egel die altijd bij de schutting slaapt.",
      },
    ]);
    expect(markdownBlocks("```markdown\n# Kop\n\nTekst hier.\n```")).toEqual([
      { id: "x0", kind: "title", text: "Kop" },
      { id: "x1", kind: "para", text: "Tekst hier." },
    ]);
    expect(markdownBlocks("```markdown\r\n# Kop\r\n\r\nTekst hier.\r\n```\r\n")).toEqual([
      { id: "x0", kind: "title", text: "Kop" },
      { id: "x1", kind: "para", text: "Tekst hier." },
    ]);
    expect(markdownBlocks("```\nTekst hier.\n```\n")).toEqual([
      { id: "x0", kind: "para", text: "Tekst hier." },
    ]);
    expect(markdownBlocks("### Zwerm\n\n* een\n• twee\n\n   \n")).toEqual([
      { id: "x0", kind: "heading", text: "Zwerm" },
      { id: "x1", kind: "list", text: "een" },
      { id: "x2", kind: "list", text: "twee" },
    ]);
  });
});
