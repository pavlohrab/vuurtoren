import { afterEach, describe, expect, it, vi } from "vitest";
import type { OutlineEntry } from "@app/core";
import { fold, folder, matchSpans, searchText } from "./search.js";

const allHits = (groups: ReturnType<typeof searchText>) => groups.flatMap((g) => g.hits);

describe("fold", () => {
  it("strips accents, lower cases and folds ĳ", () => {
    expect(fold("Één Ĳsje").text).toBe("een ijsje");
  });

  it("maps each folded char to its offset in the original", () => {
    // Decomposed accents: e + U+0301.
    const s = "één";
    const { text, map } = fold(s);
    expect(text).toBe("een");
    expect(map.slice(0, 3)).toEqual([0, 2, 4]);
  });

  it("keeps UTF-16 offsets after an emoji", () => {
    const { text, map } = fold("🙂a");
    expect(text).toBe("🙂a");
    expect(map.slice(0, 3)).toEqual([0, 1, 2]);
  });
});

describe("searchText", () => {
  it('finds "één" and "Een" for "een"', () => {
    const content = "Er was één kat. Een hond ook.";
    const hits = allHits(searchText(content, [], "een"));
    expect(hits.map((h) => content.slice(h.start, h.end))).toEqual(["één", "Een"]);
    expect(hits.map((h) => h.match)).toEqual(["één", "Een"]);
  });

  it("gives offsets into the original content after an emoji", () => {
    const content = "Kijk 🙂🙂 één ĳsje";
    const hits = allHits(searchText(content, [], "ijsje"));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.start).toBe(content.indexOf("ĳsje"));
    expect(hits[0]!.end).toBe(content.length);
    const een = allHits(searchText(content, [], "een"))[0]!;
    expect(content.slice(een.start, een.end)).toBe("één");
  });

  it("covers a whole ĳ when the query ends inside it", () => {
    const content = "de ĳs";
    const hit = allHits(searchText(content, [], "de i"))[0]!;
    expect(content.slice(hit.start, hit.end)).toBe("de ĳ");
  });

  it("matches . and ( as plain characters", () => {
    const content = "abc axc f(x) fx";
    expect(allHits(searchText(content, [], "a.c"))).toEqual([]);
    const paren = allHits(searchText(content, [], "f(x"));
    expect(paren.map((h) => h.match)).toEqual(["f(x"]);
    expect(allHits(searchText("a.c abc", [], "a.c")).map((h) => h.start)).toEqual([0]);
  });

  it("returns nothing for queries under 2 chars", () => {
    expect(searchText("a a a", [], "a")).toEqual([]);
    expect(searchText("a a a", [], "")).toEqual([]);
    expect(searchText("a a a", [], " a ")).toEqual([]);
  });

  it("gives about 40 chars of context each side, cut at word edges", () => {
    const words = "alpha bravo charlie delta echo foxtrot golf hotel india juliet";
    const content = `${words} TARGET ${words}`;
    const hit = allHits(searchText(content, [], "target"))[0]!;
    expect(hit.match).toBe("TARGET");
    expect(hit.before.endsWith(" ")).toBe(true);
    expect(hit.after.startsWith(" ")).toBe(true);
    expect(hit.before.length).toBeLessThanOrEqual(41);
    expect(hit.before.length).toBeGreaterThan(30);
    expect(hit.after.length).toBeLessThanOrEqual(41);
    expect(hit.after.length).toBeGreaterThan(30);
    // Whole words only: each context piece is a run of full words from the text.
    const list = words.split(" ");
    for (const w of hit.before.trim().split(" ")) expect(list).toContain(w);
    for (const w of hit.after.trim().split(" ")) expect(list).toContain(w);
  });

  it("keeps the full context when the text is short", () => {
    const hit = allHits(searchText("Dag kat, dag.", [], "kat"))[0]!;
    expect([hit.before, hit.match, hit.after]).toEqual(["Dag ", "kat", ", dag."]);
  });

  it("groups hits by the heading they fall under", () => {
    const content = "Kat voor.\n\nEen\n\nKat een.\n\nTwee\n\nKat twee, kat.";
    const one = content.indexOf("Een\n");
    const two = content.indexOf("Twee");
    const outline: OutlineEntry[] = [
      { level: 1, text: "Een", char: one },
      { level: 1, text: "Twee", char: two },
    ];
    const groups = searchText(content, outline, "kat");
    expect(groups.map((g) => g.heading?.text ?? null)).toEqual([null, "Een", "Twee"]);
    expect(groups.map((g) => g.hits.length)).toEqual([1, 1, 2]);
  });

  it("leaves out headings without hits", () => {
    const content = "Een\n\nniets\n\nTwee\n\nkat";
    const outline: OutlineEntry[] = [
      { level: 1, text: "Een", char: 0 },
      { level: 2, text: "Twee", char: content.indexOf("Twee") },
    ];
    const groups = searchText(content, outline, "kat");
    expect(groups).toHaveLength(1);
    expect(groups[0]!.heading).toEqual(outline[1]);
  });

  it("honors the limit across groups", () => {
    const content = "kat ".repeat(500);
    expect(allHits(searchText(content, [], "kat"))).toHaveLength(200);
    const outline: OutlineEntry[] = [
      { level: 1, text: "A", char: 0 },
      { level: 1, text: "B", char: 8 },
    ];
    const groups = searchText(content, outline, "kat", 3);
    expect(allHits(groups)).toHaveLength(3);
    expect(groups.map((g) => g.hits.length)).toEqual([2, 1]);
  });

  it("returns nothing for a query with a lone surrogate", () => {
    expect(searchText("🙂x 🙂x", [], "\uDE42x")).toEqual([]);
  });

  describe("folding the content", () => {
    afterEach(() => vi.restoreAllMocks());

    it("a folder folds the same content once for two searches", () => {
      const content = "één kat, één hond. ".repeat(50);
      const normalize = vi.spyOn(String.prototype, "normalize");
      const f = folder();
      expect(allHits(searchText(content, [], "een", 200, f))).toHaveLength(100);
      const first = normalize.mock.calls.length;
      // Each of the 200 é is folded; ASCII may take a fast path.
      expect(first).toBeGreaterThanOrEqual(200);
      expect(allHits(searchText(content, [], "hond", 200, f))).toHaveLength(50);
      // Only the query is folded again.
      expect(normalize.mock.calls.length - first).toBeLessThanOrEqual(4);
    });

    it("keeps no text of its own: without a folder each search folds again", () => {
      const content = "één kat, één hond. ".repeat(50);
      const normalize = vi.spyOn(String.prototype, "normalize");
      searchText(content, [], "een");
      const first = normalize.mock.calls.length;
      searchText(content, [], "een");
      expect(normalize.mock.calls.length - first).toBeGreaterThanOrEqual(200);
    });
  });
});

describe("matchSpans", () => {
  it("gives every match, with no limit, in the same offsets as searchText", () => {
    const content = "Kat ".repeat(500);
    const spans = matchSpans(content, "kat");
    expect(spans).toHaveLength(500);
    expect(spans.slice(0, 200)).toEqual(
      allHits(searchText(content, [], "kat")).map(({ start, end }) => ({ start, end })),
    );
    expect(matchSpans(content, "k")).toEqual([]);
  });
});
