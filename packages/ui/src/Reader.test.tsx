import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Reader, learningOpacity, matchAnswer } from "./Reader.js";
import { fixture } from "./test-fixtures.js";

const TEXT = "Ik bel je morgen op.\n\nHet huis is groot.";

describe("Reader", () => {
  it("the highlighted paragraph is the one in the middle of the inner scroller, not the window", () => {
    const f = fixture(TEXT);
    const { container } = render(
      <div className="scroller" style={{ overflowY: "auto" }}>
        <Reader {...f} focusParagraphs />
      </div>,
    );
    const scroller = container.querySelector<HTMLElement>(".scroller")!;
    const paras = container.querySelectorAll<HTMLElement>(".k-reader > p");
    const box = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top }) as DOMRect;
    // The scroller sits low on a tall window: its middle is 1000px, the window's is 400px.
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    scroller.getBoundingClientRect = () => box(900, 1100);
    paras[0]!.getBoundingClientRect = () => box(380, 420); // at the window's middle
    paras[1]!.getBoundingClientRect = () => box(980, 1020); // at the scroller's middle
    act(() => {
      scroller.dispatchEvent(new Event("scroll"));
    });
    return waitFor(() => {
      expect(paras[1]).toHaveAttribute("data-current");
      expect(paras[0]).not.toHaveAttribute("data-current");
    });
  });

  it("renders source text faithfully and splits paragraphs on blank lines", () => {
    const f = fixture(TEXT);
    const { container } = render(<Reader {...f} />);
    const paras = container.querySelectorAll("p");
    expect(paras).toHaveLength(2);
    expect(paras[0]?.textContent).toBe("Ik bel je morgen op.");
    expect(paras[1]?.textContent).toBe("Het huis is groot.");
  });

  it("a blank line the analysis gives as a token of its own still starts a new paragraph", () => {
    const f = fixture(TEXT);
    // spaCy returns "\n\n" as a SPACE token: it must not stay as an empty line in one paragraph.
    const at = TEXT.indexOf("\n\n");
    const space = { ...f.tokens[0]!, i: 99, text: "\n\n", pos: "SPACE", is_word: false };
    Object.assign(space, { start: at, end: at + 2 });
    const before = f.tokens.findIndex((t) => t.start > at);
    f.tokens.splice(before, 0, space);
    f.plans[0]!.tokens.push({ i: 99, label: "nonword", key: null, pKnown: 0.9 });
    const { container } = render(<Reader {...f} />);
    const paras = container.querySelectorAll("p");
    expect(paras).toHaveLength(2);
    expect(paras[1]?.textContent).toBe("Het huis is groot.");
  });

  it("a grammar mark that arrives keeps the first word of its sentence, and its focus", () => {
    const f = fixture(TEXT);
    const { container, rerender } = render(<Reader {...f} />);
    const word = container.querySelector<HTMLElement>(".k-tok")!;
    act(() => word.focus());
    rerender(<Reader {...f} marks={new Map([[0, "Grammar: Separable verbs"]])} />);
    expect(container.querySelector(".k-gmark")).not.toBeNull();
    expect(word).toBeInTheDocument();
    expect(word).toHaveFocus();
  });

  it("the mark of a sentence that opens with a dash sits with its first word", () => {
    const f = fixture("Het huis is groot. – Kom je mee?");
    const dash = f.tokens.findIndex((t) => t.text === "–");
    for (const t of f.tokens.slice(dash)) t.sent = 1;
    // A line can break after the dash, so a mark before it would stay a line above the word.
    const marks = new Map([[1, "Grammar: Questions"]]);
    const { container } = render(<Reader {...f} marks={marks} />);
    const start = container.querySelector(".k-gmark")!.parentElement!;
    expect(start).toHaveClass("k-sent");
    expect(start.textContent).toBe("Kom");
    expect(container.querySelector("p")!.textContent).toBe("Het huis is groot. – Kom je mee?");
  });

  it("marks word-state labels", () => {
    const f = fixture(TEXT, { 1: "introduce", 3: "new", 6: "learning", 7: "gloss" });
    render(<Reader {...f} />);
    expect(screen.getByText("bel")).toHaveAttribute("data-label", "introduce");
    expect(screen.getByText("morgen")).toHaveAttribute("data-label", "new");
    expect(screen.getByText("huis")).toHaveAttribute("data-label", "learning");
    expect(screen.getByText("is")).toHaveAttribute("data-label", "gloss");
    expect(screen.getByText("Ik")).toHaveAttribute("data-label", "known");
  });

  it("a not-yet-studied word that is probably known reads plain; an unknown one is marked", () => {
    const f = fixture(TEXT, { 3: "new", 6: "new" });
    // "morgen" probably known (0.9), "huis" not (0.2).
    const huis = f.tokens.find((t) => t.text === "huis")!.i;
    f.plans[0]!.tokens.find((p) => p.i === huis)!.pKnown = 0.2;
    render(<Reader {...f} />);
    expect(screen.getByText("morgen")).toHaveAttribute("data-probable");
    expect(screen.getByText("huis")).not.toHaveAttribute("data-probable");
  });

  it("marks a word to learn strongly once a page, then lightly; Gloss gives its English once", () => {
    const f = fixture("De hond blaft. Mijn hond slaapt.", { 1: "introduce", 4: "introduce" });
    const [first, again] = f.tokens.filter((t) => t.text === "hond");
    const { container } = render(
      <Reader {...f} mode="gloss" glosses={{ [first!.i]: "dog", [again!.i]: "dog" }} />,
    );
    const hond = container.querySelectorAll('[data-label="introduce"]');
    expect(hond[0]).not.toHaveAttribute("data-repeat");
    expect(hond[1]).toHaveAttribute("data-repeat");
    expect(container.querySelectorAll(".k-gloss-mark")).toHaveLength(1);
    // The second one still says its meaning on hover.
    expect(hond[1]).toHaveAttribute("title", "dog");
  });

  it("styles a detached particle like its verb", () => {
    const f = fixture(TEXT, { 1: "introduce" }, { 4: 1 });
    render(<Reader {...f} />);
    const particle = screen.getByText("op");
    expect(particle).toHaveAttribute("data-label", "introduce");
    expect(particle).toHaveClass("k-tok--particle");
  });

  it("underlines grammar spotlights and keeps them clickable", async () => {
    const f = fixture(TEXT, { 1: "introduce" }, { 4: 1 });
    const bel = f.tokens.find((t) => t.text === "bel")!.i;
    const op = f.tokens.find((t) => t.text === "op")!.i;
    const spotlights = new Map([
      [bel, "Separable verbs"],
      [op, "Separable verbs"],
    ]);
    const onTokenClick = vi.fn();
    render(<Reader {...f} spotlights={spotlights} onTokenClick={onTokenClick} />);
    const verb = screen.getByText("bel");
    expect(verb).toHaveClass("k-tok--spot");
    // The word state is kept; the spotlight is an extra treatment.
    expect(verb).toHaveAttribute("data-label", "introduce");
    expect(verb).toHaveAttribute("title", "Separable verbs");
    expect(verb).toHaveAttribute("aria-description", "Grammar: Separable verbs");
    expect(screen.getByText("op")).toHaveClass("k-tok--spot");
    expect(screen.getByText("morgen")).not.toHaveClass("k-tok--spot");
    await userEvent.click(verb);
    expect(onTokenClick).toHaveBeenCalledWith(bel);
  });

  it("renders no spotlights without the prop", () => {
    const { container } = render(<Reader {...fixture(TEXT)} />);
    expect(container.querySelector(".k-tok--spot")).toBeNull();
  });

  it("clamps learning opacity to 0.25..1", () => {
    expect(learningOpacity(0.99)).toBe(0.25);
    expect(learningOpacity(0)).toBe(1);
    expect(learningOpacity(0.5)).toBe(0.5);
  });

  it("calls onTokenClick with the token index", async () => {
    const f = fixture(TEXT);
    const onTokenClick = vi.fn();
    render(<Reader {...f} onTokenClick={onTokenClick} />);
    await userEvent.click(screen.getByText("huis"));
    expect(onTokenClick).toHaveBeenCalledWith(f.tokens.find((t) => t.text === "huis")?.i);
  });

  it("marks the selected token", () => {
    const f = fixture(TEXT);
    const sel = f.tokens.find((t) => t.text === "huis")?.i ?? -1;
    render(<Reader {...f} selectedToken={sel} />);
    expect(screen.getByText("huis")).toHaveAttribute("data-selected", "true");
    expect(screen.getByText("Het")).toHaveAttribute("data-selected", "false");
  });

  it("submits a cloze answer on Enter and reveals the word", async () => {
    const f = fixture(TEXT, { 1: "cloze" });
    const onClozeAnswer = vi.fn();
    render(<Reader {...f} onClozeAnswer={onClozeAnswer} />);
    const input = screen.getByLabelText(/Fill in the missing word/);
    await userEvent.type(input, "bel{Enter}");
    expect(onClozeAnswer).toHaveBeenCalledWith(1, "bel", 0);
    const shown = screen.getByText("bel");
    expect(shown).toHaveAttribute("data-result", "correct");
  });

  it("flags a wrong cloze answer", async () => {
    const f = fixture(TEXT, { 1: "cloze" });
    const { container } = render(<Reader {...f} onClozeAnswer={() => {}} />);
    await userEvent.type(screen.getByLabelText(/Fill in the missing word/), "bal{Enter}");
    const shown = container.querySelector('[data-result="incorrect"]');
    expect(shown?.textContent).toBe("balbel");
    expect(shown?.querySelector("s")?.textContent).toBe("bal");
  });

  it("shows the meaning as a hint, then the first letter, then the word", async () => {
    const f = fixture(TEXT, { 1: "cloze" });
    const onClozeAnswer = vi.fn();
    const { container } = render(
      <Reader {...f} glosses={{ 1: "to call" }} onClozeAnswer={onClozeAnswer} />,
    );
    expect(screen.getByRole("tooltip")).toHaveTextContent("to call");
    const input = screen.getByLabelText(/Fill in the missing word/);
    expect(input).toHaveAccessibleDescription("to call");
    await userEvent.type(input, "?");
    expect(input).toHaveAttribute("placeholder", "b _ _");
    await userEvent.type(input, "bel{Enter}");
    expect(onClozeAnswer).toHaveBeenLastCalledWith(1, "bel", 1);

    const f2 = fixture(TEXT, { 1: "cloze" });
    const { container: c2 } = render(<Reader {...f2} onClozeAnswer={onClozeAnswer} />);
    const hintBtn = c2.querySelector<HTMLButtonElement>(".k-cloze-hintbtn")!;
    await userEvent.click(hintBtn);
    await userEvent.click(c2.querySelector<HTMLButtonElement>(".k-cloze-hintbtn")!);
    // second step: half of the word ("bel" -> 2 letters)
    expect(c2.querySelector("input.k-cloze")).toHaveAttribute("placeholder", "b e _");
    await userEvent.click(c2.querySelector<HTMLButtonElement>(".k-cloze-hintbtn")!);
    expect(onClozeAnswer).toHaveBeenLastCalledWith(1, "", 3);
    expect(c2.querySelector('[data-result="revealed"]')?.textContent).toBe("bel");
    expect(container).toBeTruthy();
  });

  it("shows guessed glosses lighter, with their source in the tooltip", () => {
    const f = fixture(TEXT, { 3: "gloss", 6: "gloss" });
    const { container } = render(
      <Reader
        {...f}
        mode="gloss"
        glosses={{ 3: "tomorrow", 6: "house" }}
        glossNotes={{ 3: "in this sentence" }}
      />,
    );
    const marks = [...container.querySelectorAll("sup.k-gloss-mark")];
    expect(marks.map((m) => m.textContent)).toEqual(["tomorrow", "house"]);
    expect(marks[0]).toHaveClass("k-gloss-mark--guess");
    expect(marks[1]).not.toHaveClass("k-gloss-mark--guess");
    expect(screen.getByText("morgen")).toHaveAttribute("title", "tomorrow · in this sentence");
  });

  it("shows blanks only where asked: cloze mode by default, gloss mode only with blanks on", () => {
    const f = fixture(TEXT, { 1: "cloze" });
    const { rerender } = render(<Reader {...f} mode="gloss" />);
    expect(screen.queryByLabelText(/Fill in the missing word/)).toBeNull();
    rerender(<Reader {...f} mode="gloss" blanks />);
    expect(screen.getByLabelText(/Fill in the missing word/)).toBeInTheDocument();
    rerender(<Reader {...f} mode="cloze" />);
    expect(screen.getByLabelText(/Fill in the missing word/)).toBeInTheDocument();
  });

  it("shows the word for revealed clozes", () => {
    const f = fixture(TEXT, { 1: "cloze" });
    render(<Reader {...f} revealed={new Set([1])} />);
    expect(screen.queryByLabelText(/Fill in the missing word/)).toBeNull();
    expect(screen.getByText("bel")).toBeInTheDocument();
  });

  it("keeps the particle of a cloze verb visible as a normal word", () => {
    const f = fixture(TEXT, { 1: "cloze" }, { 4: 1 });
    render(<Reader {...f} />);
    // One blank for the verb only; the particle is plain text with its own (known) label.
    expect(screen.getAllByLabelText(/Fill in the missing word/)).toHaveLength(1);
    const particle = screen.getByText("op");
    expect(particle).toHaveAttribute("data-label", "known");
    expect(particle).toHaveClass("k-tok--particle");
  });

  it("moves focus to the next blank after Enter, then to the answered word", async () => {
    const f = fixture(TEXT, { 1: "cloze", 3: "cloze" });
    render(<Reader {...f} />);
    const [first, second] = screen.getAllByLabelText(/Fill in the missing word/);
    await userEvent.type(first!, "bel{Enter}");
    expect(second).toHaveFocus();
    await userEvent.type(second!, "morgen{Enter}");
    expect(screen.getByText("morgen")).toHaveFocus();
  });

  it("accepts missing diacritics and Unicode normalisation", () => {
    expect(matchAnswer("Bel", "bel")).toBe("exact");
    expect(matchAnswer("een", "\u00e9\u00e9n")).toBe("accents");
    expect(matchAnswer("e\u0301e\u0301n", "\u00e9\u00e9n")).toBe("exact");
    expect(matchAnswer("bal", "bel")).toBe("incorrect");
  });

  describe("highlighted", () => {
    it("marks the highlighted words and blanks with data-hl; their states stay", () => {
      // "bel" is new, "morgen" a blank, "huis" plain.
      const f = fixture(TEXT, { 1: "new", 3: "cloze" });
      const { container } = render(<Reader {...f} mode="cloze" highlighted={new Set([1, 3])} />);
      const bel = screen.getByText("bel");
      expect(bel).toHaveAttribute("data-hl");
      expect(bel).toHaveAttribute("data-label", "new");
      const blank = container.querySelector<HTMLInputElement>('.k-cloze[data-blank="3"]')!;
      expect(blank).toHaveAttribute("data-hl");
      expect(screen.getByText("Ik")).not.toHaveAttribute("data-hl");
      expect(container.querySelectorAll("[data-hl]")).toHaveLength(2);
    });
  });

  describe("headings", () => {
    const HEAD = "De trein\n\nIk reis morgen naar huis.\n\nHet huis is groot.";
    const level2 = new Map([[0, 2 as const]]);

    it("renders the paragraph at an outline char as a heading in read, cloze and gloss", async () => {
      // Read: the heading's words stay words (data-i), so they stay tappable.
      const read = fixture(HEAD);
      const { unmount } = render(<Reader {...read} mode="read" headings={level2} />);
      const h = screen.getByRole("heading", { name: /De trein/, level: 3 });
      expect(h).toHaveClass("k-head");
      expect(h).toHaveAttribute("data-level", "2");
      expect(h.tagName).toBe("P");
      expect(screen.getByText("trein")).toHaveAttribute("data-i", "1");
      expect(screen.getAllByRole("heading")).toHaveLength(1);
      unmount();

      // Gloss: the English sits inside the heading, the word keeps data-i.
      const gloss = fixture(HEAD, { 1: "gloss" });
      const g = render(
        <Reader {...gloss} mode="gloss" glosses={{ 1: "train" }} headings={level2} />,
      );
      const gh = screen.getByRole("heading", { name: /De trein/, level: 3 });
      expect(gh.querySelector('[data-i="1"]')).not.toBeNull();
      g.unmount();

      // Cloze: a blank inside the heading still answers.
      const cloze = fixture(HEAD, { 1: "cloze" });
      const onClozeAnswer = vi.fn();
      const { container } = render(
        <Reader {...cloze} onClozeAnswer={onClozeAnswer} headings={level2} />,
      );
      const ch = container.querySelector<HTMLElement>(".k-head")!;
      expect(ch).toHaveAttribute("role", "heading");
      expect(ch).toHaveAttribute("aria-level", "3");
      const input = ch.querySelector("input")!;
      await userEvent.type(input, "trein{Enter}");
      expect(onClozeAnswer).toHaveBeenCalledWith(1, "trein", 0);
    });

    it("renders headings in the plain text shown before the analysis", () => {
      // No plans: the second split keeps leading spaces and newlines in its paragraphs.
      const text = " De trein\n\n\nIk reis.\n\nHet huis is groot.";
      const headings = new Map<number, 1 | 2 | 3>([
        [1, 2],
        [text.indexOf("Ik"), 1],
      ]);
      render(<Reader text={text} tokens={[]} plans={[]} headings={headings} />);
      expect(screen.getByRole("heading", { name: /De trein/, level: 3 })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: /Ik reis/, level: 2 })).toBeInTheDocument();
      expect(screen.getAllByRole("heading")).toHaveLength(2);
    });

    it("ignores a heading key that starts no paragraph", () => {
      const f = fixture(HEAD);
      render(
        <Reader
          {...f}
          headings={
            new Map([
              [3, 2 as const],
              [9999, 1 as const],
            ])
          }
        />,
      );
      expect(screen.queryAllByRole("heading")).toHaveLength(0);
    });
  });
});
