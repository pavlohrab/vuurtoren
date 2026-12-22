import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SentencePairs } from "@app/core";
import { SideBySide } from "./SideBySide.js";
import { fixture } from "./test-fixtures.js";

const TEXT = "Morgen bel ik mijn moeder op. Omdat het gisteren zo hard regende, bleven we binnen.";

/** Two sentences; "op" is the particle of "bel". */
function setup() {
  const f = fixture(TEXT, {}, { 5: 1 });
  const dot = f.tokens.find((t) => t.text === ".")!.i;
  for (const t of f.tokens) if (t.i > dot) t.sent = 1;
  const plan = f.plans[0]!;
  // The second sentence is hard: "bleven" and "binnen" are not known.
  for (const p of plan.tokens) {
    const word = f.tokens[p.i]!.text;
    if (word === "bleven" || word === "binnen") Object.assign(p, { label: "new", pKnown: 0 });
  }
  const at = (w: string, from = 0) => f.tokens.find((t) => t.text === w && t.i >= from)!.i;
  const en = (english: string) =>
    [...english.matchAll(/[\p{L}]+|'[\p{L}]+|[^\p{L}\s]/gu)].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
      text: m[0],
    }));
  const omdat = at("Omdat");
  const pairs = new Map<number, SentencePairs>([
    [
      0,
      {
        sent: 0,
        english: "Tomorrow I'll call my mom.",
        englishTokens: en("Tomorrow I'll call my mom."),
        pairs: [
          { nl: [at("Morgen")], en: [0], confidence: 0.6 },
          { nl: [at("bel"), at("op")], en: [2, 3], confidence: 0.7 },
          { nl: [at("ik")], en: [1], confidence: 0.8 },
          { nl: [at("moeder")], en: [5], confidence: 0.9 },
        ],
        source: "offline",
      },
    ],
    [
      1,
      {
        sent: 1,
        english: "Because it rained so hard yesterday, we stayed inside.",
        englishTokens: en("Because it rained so hard yesterday, we stayed inside."),
        pairs: [
          { nl: [omdat], en: [0], confidence: 0.7 },
          { nl: [at("regende")], en: [2], confidence: 0.9 },
          { nl: [at("bleven")], en: [9], confidence: 0.9 },
        ],
        source: "offline",
      },
    ],
  ]);
  return { ...f, plan, pairs };
}

const dutch = (word: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-side="nl"]')).find(
    (el) => el.textContent === word,
  )!;
const english = (word: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-side="en"]')).find(
    (el) => el.textContent === word,
  )!;

describe("SideBySide", () => {
  it("shows each sentence as a row with its English", () => {
    const s = setup();
    const { container } = render(<SideBySide {...s} visibility="always" />);
    const rows = container.querySelectorAll(".k-sbs-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector(".k-sbs-nl")?.textContent).toBe("Morgen bel ik mijn moeder op.");
    expect(rows[0]?.querySelector(".k-sbs-en")?.textContent).toBe("Tomorrow I'll call my mom.");
    // Words are real buttons with a label naming their partner.
    expect(dutch("bel")).toHaveAccessibleName("bel (English: 'll call)");
    expect(english("call")).toHaveAccessibleName("call (Dutch: bel op)");
  });

  it("hovering a Dutch word lights up its English, and both parts of a separable verb", async () => {
    const s = setup();
    render(<SideBySide {...s} visibility="always" />);
    await userEvent.hover(dutch("bel"));
    expect(english("call")).toHaveAttribute("data-active");
    expect(english("'ll")).toHaveAttribute("data-active");
    expect(dutch("op")).toHaveAttribute("data-active");
    expect(english("mom")).not.toHaveAttribute("data-active");
    await userEvent.unhover(dutch("bel"));
    expect(english("call")).not.toHaveAttribute("data-active");
  });

  it("hovering or tapping an English word lights up its Dutch partner", async () => {
    const s = setup();
    render(<SideBySide {...s} visibility="always" />);
    await userEvent.hover(english("rained"));
    expect(dutch("regende")).toHaveAttribute("data-active");
    await userEvent.unhover(english("rained"));
    expect(dutch("regende")).not.toHaveAttribute("data-active");
    // A tap colors the pair until the next tap on it.
    fireEvent.click(english("call"));
    expect(english("call")).toHaveAttribute("aria-pressed", "true");
    expect(dutch("bel")).toHaveAttribute("data-pc", "1");
    expect(dutch("op")).toHaveAttribute("data-pc", "1");
    fireEvent.click(english("call"));
    expect(dutch("bel")).not.toHaveAttribute("data-pc");
  });

  it("a Dutch word is read out with its English as it is written", () => {
    const s = setup();
    const english = "It doesn't rain; we have stayed in.";
    const pairs = new Map(s.pairs);
    pairs.set(1, {
      sent: 1,
      english,
      englishTokens: [...english.matchAll(/[\p{L}]+|'[\p{L}]+|[^\p{L}\s]/gu)].map((m) => ({
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
      })),
      pairs: [
        { nl: [s.pairs.get(1)!.pairs[1]!.nl[0]!], en: [1, 2, 3], confidence: 0.9 },
        { nl: [s.pairs.get(1)!.pairs[2]!.nl[0]!], en: [6, 8], confidence: 0.9 },
      ],
      source: "offline",
    });
    render(<SideBySide {...s} pairs={pairs} visibility="always" />);
    expect(dutch("regende")).toHaveAccessibleName("regende (English: doesn't rain)");
    expect(dutch("bleven")).toHaveAccessibleName("bleven (English: have in)");
  });

  it("clicking a Dutch word opens the inspector and keeps its pair lit", async () => {
    const s = setup();
    const onTokenClick = vi.fn();
    render(<SideBySide {...s} visibility="always" onTokenClick={onTokenClick} />);
    fireEvent.click(dutch("moeder"));
    expect(onTokenClick).toHaveBeenCalledWith(s.tokens.find((t) => t.text === "moeder")!.i);
    expect(english("mom")).toHaveAttribute("data-active");
  });

  it("arrow keys move along a side, up and down jump to the partner", async () => {
    const s = setup();
    render(<SideBySide {...s} visibility="always" />);
    dutch("Morgen").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(dutch("bel")).toHaveFocus();
    expect(english("call")).toHaveAttribute("data-active");
    await userEvent.keyboard("{ArrowDown}");
    expect(english("'ll")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(dutch("bel")).toHaveFocus();
  });

  it("only hard sentences show their English by default; the others have Show English", async () => {
    const s = setup();
    const { container } = render(<SideBySide {...s} />);
    const [easy, hard] = Array.from(container.querySelectorAll<HTMLElement>(".k-sbs-row"));
    expect(within(hard!).getByText("rained")).toBeInTheDocument();
    expect(within(easy!).queryByText("call")).toBeNull();
    await userEvent.click(within(easy!).getByRole("button", { name: "Show English" }));
    expect(within(easy!).getByText("call")).toBeInTheDocument();
  });

  it("Tap to show hides every English until asked; Always shows all", async () => {
    const s = setup();
    const { rerender } = render(<SideBySide {...s} visibility="tap" />);
    expect(screen.getAllByRole("button", { name: "Show English" })).toHaveLength(2);
    expect(screen.queryByText("rained")).toBeNull();
    rerender(<SideBySide {...s} visibility="always" />);
    expect(screen.queryByRole("button", { name: "Show English" })).toBeNull();
  });

  it("the structure view colours each pair and adds the word-order note", async () => {
    const s = setup();
    const notes = new Map([
      [1, { label: "Verb at the end", note: "After «Omdat» the verb «regende» moves to the end." }],
    ]);
    const { container } = render(<SideBySide {...s} visibility="always" notes={notes} />);
    const hard = container.querySelectorAll<HTMLElement>(".k-sbs-row")[1]!;
    const toggle = within(hard).getByRole("button", { name: "Structure" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(hard).toHaveAttribute("data-structure");
    expect(dutch("Omdat")).toHaveAttribute("data-pc", "1");
    expect(english("Because")).toHaveAttribute("data-pc", "1");
    expect(dutch("regende")).toHaveAttribute("data-pc", "2");
    expect(english("rained")).toHaveAttribute("data-pc", "2");
    expect(within(hard).getByText(/moves to the end/)).toBeInTheDocument();
    // The first sentence is untouched; Alt-click on a word turns its structure on.
    expect(dutch("bel")).not.toHaveAttribute("data-pc");
    fireEvent.click(dutch("bel"), { altKey: true });
    expect(dutch("bel")).toHaveAttribute("data-pc", "2");
    expect(dutch("op")).toHaveAttribute("data-pc", "2");
    await userEvent.click(toggle);
    expect(hard).not.toHaveAttribute("data-structure");
  });

  it("says so when a sentence has no translation", () => {
    const s = setup();
    const pairs = new Map(s.pairs);
    pairs.set(1, { sent: 1, english: "", englishTokens: [], pairs: [], source: "offline" });
    render(<SideBySide {...s} pairs={pairs} visibility="always" />);
    expect(screen.getByText("No translation for this sentence.")).toBeInTheDocument();
  });

  it("renders the Dutch side of a heading paragraph as a heading", () => {
    const text = "De trein\n\nIk reis morgen naar huis.";
    const f = fixture(text);
    const ik = f.tokens.find((t) => t.text === "Ik")!.i;
    for (const t of f.tokens) if (t.i >= ik) t.sent = 1;
    const pairs = new Map<number, SentencePairs>([
      [0, { sent: 0, english: "The train", englishTokens: [], pairs: [], source: "offline" }],
    ]);
    render(
      <SideBySide
        text={text}
        tokens={f.tokens}
        plan={f.plans[0]!}
        pairs={pairs}
        visibility="always"
        headings={new Map([[0, 2 as const]])}
      />,
    );
    const h = screen.getByRole("heading", { name: /De trein/, level: 3 });
    expect(h).toHaveClass("k-sbs-nl", "k-head");
    expect(within(h).getByText("trein")).toHaveAttribute("data-i", "1");
    // Only the Dutch: the English and the next paragraph are not part of it.
    expect(h).not.toHaveTextContent("The train");
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("a heading the analysis joined to the next sentence gets a row of its own", async () => {
    // The real analysis: no full stop after the heading, so it is one sentence with the body.
    const text = "De trein\n\nIk reis morgen naar huis.";
    const f = fixture(text);
    expect(new Set(f.tokens.map((t) => t.sent))).toEqual(new Set([0]));
    const english = "The train. I travel home tomorrow.";
    const pairs = new Map<number, SentencePairs>([
      [0, { sent: 0, english, englishTokens: [], pairs: [], source: "offline" }],
    ]);
    const onTokenClick = vi.fn();
    const { container } = render(
      <SideBySide
        text={text}
        tokens={f.tokens}
        plan={f.plans[0]!}
        pairs={pairs}
        visibility="always"
        headings={new Map([[0, 2 as const]])}
        onTokenClick={onTokenClick}
        sentenceAction={(sent) => <button type="button">Play {sent}</button>}
      />,
    );
    const h = screen.getByRole("heading", { name: /^De trein/, level: 3 });
    expect(h).toHaveClass("k-sbs-nl", "k-head");
    expect(h).not.toHaveTextContent("Ik");
    // The heading row is Dutch only; the body row carries the English and the play button.
    const head = h.closest(".k-sbs-row")!;
    expect(head.querySelector(".k-sbs-en")).toBeNull();
    expect(within(head as HTMLElement).queryByRole("button", { name: /Play/ })).toBeNull();
    expect(screen.getAllByText(english)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Play 0" })).toHaveLength(1);
    expect(container.querySelectorAll(".k-sbs-para")).toHaveLength(2);
    expect(container.querySelectorAll(".k-sbs-nl")[1]!.textContent).toMatch(/^Ik reis morgen/);
    // The heading's words stay words.
    const trein = within(h).getByText("trein");
    expect(trein).toHaveAttribute("data-i", "1");
    await userEvent.click(trein);
    expect(onTokenClick).toHaveBeenCalledWith(1);
  });

  it("a heading inside a sentence that started in the paragraph before gets a row of its own", () => {
    // No full stop before or after the heading: the analysis makes one sentence of all three.
    const text = "Een lijst zonder punt\n\nKop\n\nEen lange zin over de trein die laat was.";
    const f = fixture(text);
    expect(new Set(f.tokens.map((t) => t.sent))).toEqual(new Set([0]));
    const english = "A list without a stop. Heading. A long sentence about the late train.";
    const pairs = new Map<number, SentencePairs>([
      [0, { sent: 0, english, englishTokens: [], pairs: [], source: "offline" }],
    ]);
    const { container } = render(
      <SideBySide
        text={text}
        tokens={f.tokens}
        plan={f.plans[0]!}
        pairs={pairs}
        visibility="always"
        headings={new Map([[text.indexOf("Kop"), 2 as const]])}
        sentenceAction={(sent) => <button type="button">Play {sent}</button>}
      />,
    );
    const h = screen.getByRole("heading", { level: 3 });
    expect(h).toHaveTextContent(/^Kop$/);
    expect(h.closest(".k-sbs-row")!.querySelector(".k-sbs-en")).toBeNull();
    expect(container.querySelectorAll(".k-sbs-para")).toHaveLength(3);
    const dutch = [...container.querySelectorAll(".k-sbs-nl")].map((p) => p.textContent);
    expect(dutch[0]).toMatch(/^Een lijst zonder punt\s*$/);
    expect(dutch[2]).toMatch(/^Een lange zin/);
    // One sentence: the English and the play button once, on the last row.
    expect(screen.getAllByText(english)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Play 0" })).toHaveLength(1);
    const rows = container.querySelectorAll(".k-sbs-row");
    expect(rows[2]!.querySelector(".k-sbs-en")).toHaveTextContent(english);
  });

  it("without a heading, a sentence across a blank line stays one row", () => {
    const text = "De trein\n\nIk reis morgen naar huis.";
    const f = fixture(text);
    const { container } = render(
      <SideBySide text={text} tokens={f.tokens} plan={f.plans[0]!} visibility="always" />,
    );
    expect(container.querySelectorAll(".k-sbs-row")).toHaveLength(1);
    expect(screen.queryAllByRole("heading")).toHaveLength(0);
  });

  it("marks the highlighted Dutch words with data-hl; their states stay", () => {
    const f = setup();
    const bleven = f.tokens.find((t) => t.text === "bleven")!.i;
    const { container } = render(
      <SideBySide
        text={TEXT}
        tokens={f.tokens}
        plan={f.plan}
        pairs={f.pairs}
        visibility="always"
        highlighted={new Set([bleven])}
      />,
    );
    const w = container.querySelector<HTMLElement>(`.k-sbs-nl [data-i="${bleven}"]`)!;
    expect(w).toHaveAttribute("data-hl");
    expect(w).toHaveAttribute("data-label", "new");
    expect(container.querySelectorAll("[data-hl]")).toHaveLength(1);
  });
});
