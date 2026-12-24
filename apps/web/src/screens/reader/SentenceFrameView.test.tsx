import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnalyzedToken } from "@app/core";
import { describe, expect, it, vi } from "vitest";
import { SentenceFrameView } from "./SentenceFrameView.js";

const TEXT = "Na een tijdje doet ze haar mond open.";
const ROWS: [string, string, string, number, string, number?][] = [
  ["Na", "ADP", "case", 2, ""],
  ["een", "DET", "det", 2, ""],
  ["tijdje", "NOUN", "obl", 3, ""],
  ["doet", "VERB", "ROOT", 3, "Fin"],
  ["ze", "PRON", "nsubj", 3, ""],
  ["haar", "PRON", "nmod:poss", 6, ""],
  ["mond", "NOUN", "obj", 3, ""],
  ["open", "ADJ", "compound:prt", 3, "", 3],
  [".", "PUNCT", "punct", 3, ""],
];
const TOKENS: AnalyzedToken[] = (() => {
  let from = 0;
  return ROWS.map(([text, pos, dep, head, form, prt], i) => {
    const start = TEXT.indexOf(text, from);
    from = start + text.length;
    return {
      i,
      text,
      lemma: text.toLowerCase(),
      alt_lemmas: [],
      pos,
      morph: form ? `VerbForm=${form}` : "",
      dep,
      head,
      sent: 0,
      start,
      end: start + text.length,
      is_word: pos !== "PUNCT",
      is_propn: false,
      is_num: false,
      particle_of: prt ?? null,
      zipf: 5,
    } as AnalyzedToken;
  });
})();

describe("SentenceFrameView", () => {
  it("shows the four parts; a part and a word explain themselves in one line", async () => {
    render(<SentenceFrameView tokens={TOKENS} sent={0} text={TEXT} />);
    for (const l of ["first", "verb", "middle", "verb end"])
      expect(screen.getByRole("button", { name: l })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "verb end" }));
    expect(screen.getByText(/doet … open is one verb/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "ze" }));
    expect(screen.getByText("ze, pronoun, who does it")).toBeVisible();
  });

  it("is headed Structure, with a hint until a part or a word is tapped", async () => {
    render(<SentenceFrameView tokens={TOKENS} sent={0} text={TEXT} />);
    expect(screen.getByRole("region", { name: "Structure" })).toBeVisible();
    expect(screen.getByText("Tap a word to see more.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "ze" }));
    expect(screen.queryByText("Tap a word to see more.")).toBeNull();
  });

  it("keeps a comma inside a part, and none at its end", () => {
    const text = "Ze woont in Utrecht, een stad.";
    let from = 0;
    const rows: [string, string, string, number][] = [
      ["Ze", "PRON", "nsubj", 1],
      ["woont", "VERB", "ROOT", 1],
      ["in", "ADP", "case", 3],
      ["Utrecht", "PROPN", "obl", 1],
      [",", "PUNCT", "punct", 6],
      ["een", "DET", "det", 6],
      ["stad", "NOUN", "appos", 3],
      [".", "PUNCT", "punct", 1],
    ];
    const tokens = rows.map(([word, pos, dep, head], i) => {
      const start = text.indexOf(word, from);
      from = start + word.length;
      const morph = pos === "VERB" ? "VerbForm=Fin" : "";
      return { ...TOKENS[0]!, i, text: word, pos, dep, head, morph, start, end: from };
    });
    const { container } = render(<SentenceFrameView tokens={tokens} sent={0} text={text} />);
    const middle = container.querySelector('[data-field="middle"] .sframe-words')!;
    expect(middle.textContent).toBe("inUtrecht,eenstad");
  });

  it("does not credit the parser under the sentence", () => {
    render(<SentenceFrameView tokens={TOKENS} sent={0} text={TEXT} />);
    expect(screen.queryByText(/Structure by/)).toBeNull();
  });

  it("Word types puts the kind under every word", async () => {
    render(<SentenceFrameView tokens={TOKENS} sent={0} text={TEXT} />);
    expect(screen.queryByText("noun")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Word types" }));
    expect(screen.getAllByText("noun")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Word types" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("a clause about a word starts under that word, however far to the right", () => {
    const text = "Dit is de man die daar woont.";
    const rows: [string, string, string, number][] = [
      ["Dit", "PRON", "nsubj", 3],
      ["is", "AUX", "cop", 3],
      ["de", "DET", "det", 3],
      ["man", "NOUN", "ROOT", 3],
      ["die", "PRON", "nsubj", 6],
      ["daar", "ADV", "advmod", 6],
      ["woont", "VERB", "acl:relcl", 3],
      [".", "PUNCT", "punct", 3],
    ];
    let from = 0;
    const tokens = rows.map(([word, pos, dep, head], i) => {
      const start = text.indexOf(word, from);
      from = start + word.length;
      const morph = word === "is" || word === "woont" ? "VerbForm=Fin" : "";
      return { ...TOKENS[0]!, i, text: word, pos, dep, head, morph, start, end: from };
    });
    const box = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return new DOMRect(this.dataset["i"] === "3" ? 640 : 0, 0, 40, 20);
      });
    render(<SentenceFrameView tokens={tokens} sent={0} text={text} />);
    const row = screen.getByRole("button", { name: /About “man”/ }).closest(".sframe-row");
    expect(row).toHaveStyle({ marginInlineStart: "640px" });
    box.mockRestore();
  });

  it("says on which side of the row there is more", () => {
    const wide = vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(500);
    const seen = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    const { container } = render(<SentenceFrameView tokens={TOKENS} sent={0} text={TEXT} />);
    const box = container.querySelector(".sframe-scroll")!;
    const sides = () => ["data-before", "data-after"].filter((a) => box.hasAttribute(a));
    expect(sides()).toEqual(["data-after"]);
    box.scrollLeft = 100;
    fireEvent.scroll(box);
    expect(sides()).toEqual(["data-before", "data-after"]);
    box.scrollLeft = 200;
    fireEvent.scroll(box);
    expect(sides()).toEqual(["data-before"]);
    wide.mockReturnValue(300);
    fireEvent.scroll(box);
    expect(sides()).toEqual([]);
    expect(box).not.toHaveAttribute("data-scrolls");
    wide.mockRestore();
    seen.mockRestore();
  });
});
