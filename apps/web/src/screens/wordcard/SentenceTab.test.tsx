import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnalyzedToken, InspectorEntry, SentencePairs } from "@app/core";
import { describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { TranslatePop } from "../reader/annotations/TranslatePop.js";
import { type ReaderSentence, SentenceTab } from "./SentenceTab.js";

const ENTRY = {
  sentence: "Ik woon in Utrecht.",
  sentenceHighlight: [3, 7],
  sentenceTranslation: "I live in Utrecht.",
} as unknown as InspectorEntry;

function show(entry: InspectorEntry, configured: boolean, sentence?: string) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    aiStatus: vi.fn(async () => ({ configured }) as never),
    aiExplainSentence: vi.fn(async () => "x"),
  };
  const view = render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <SentenceTab
          entry={entry}
          sentence={sentence}
          from={{ title: "Een dag in Utrecht", textId: "t" }}
        />
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return { ...view, services };
}

describe("the Sentence tab", () => {
  it("has the sentence with the word marked, its English, the title and Explain", async () => {
    const { container, services } = show(ENTRY, true);
    expect(await screen.findByRole("button", { name: "Explain this sentence" })).toBeVisible();
    expect(container.querySelector('p[lang="nl"]')).toHaveTextContent("Ik woon in Utrecht.");
    expect(container.querySelector("mark")).toHaveTextContent("woon");
    expect(screen.getByText("I live in Utrecht.")).toBeVisible();
    expect(screen.getByText("Een dag in Utrecht")).toBeVisible();
    expect(services.aiExplainSentence).not.toHaveBeenCalled();
  });

  it("without an AI there is no Explain, and without a sentence it says so", () => {
    const { unmount } = show(ENTRY, false);
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    show({ sentence: "", sentenceHighlight: [0, 0] } as unknown as InspectorEntry, true);
    expect(screen.getByText("No sentence for this word.")).toBeVisible();
  });

  it("has the learner's own sentence after ours and its Explain, as text", async () => {
    const further = {
      before: [{ text: "Ik woon <b>bij oma</b>.", translation: "I live with gran." }],
      after: [],
      texts: [],
    };
    const { container } = show({ ...ENTRY, anki: { further } } as unknown as InspectorEntry, true);
    await screen.findByRole("button", { name: "Explain this sentence" });
    expect(
      [...container.querySelectorAll('p[lang="nl"]:not(.wc-meta), button')].map(
        (p) => p.textContent,
      ),
    ).toEqual(["Ik woon in Utrecht.", "Explain this sentence", "Ik woon <b>bij oma</b>."]);
    expect(screen.getByText("I live with gran.")).toBeVisible();
  });

  it("has a sentence once, with every English the cards gave it", () => {
    const further = {
      before: [
        { text: "Ik woon in  utrecht.", translation: "Utrecht is my home." },
        { text: "Ik woon bij oma." },
        { text: "Ik woon bij oma.", translation: "I live with gran." },
        { text: "Ik woon bij oma.", translation: "I live at gran's." },
      ],
      after: [{ text: "Ik woon bij oma.", translation: "I live with gran." }],
      texts: [],
    };
    const { container } = show({ ...ENTRY, anki: { further } } as unknown as InspectorEntry, true);
    expect([...container.querySelectorAll("p[lang]")].map((p) => p.textContent)).toEqual([
      "Ik woon in Utrecht.",
      "I live in Utrecht.",
      "Utrecht is my home.",
      "Een dag in Utrecht",
      "Ik woon bij oma.",
      "I live with gran.",
      "I live at gran's.",
    ]);
  });

  it("a card with only the learner's sentence does not say that it has none", () => {
    const further = { before: [], after: [{ text: "Ik woon bij oma." }], texts: [] };
    show(
      { sentence: "", sentenceHighlight: [0, 0], anki: { further } } as unknown as InspectorEntry,
      true,
    );
    expect(screen.getByText("Ik woon bij oma.")).toBeVisible();
    expect(screen.queryByText("No sentence for this word.")).toBeNull();
  });

  it("another sentence than the entry's has no mark and not its English", () => {
    const { container } = show(ENTRY, false, "Wij wonen hier al lang.");
    expect(screen.getByText("Wij wonen hier al lang.")).toBeVisible();
    expect(container.querySelector("mark")).toBeNull();
    expect(screen.queryByText("I live in Utrecht.")).toBeNull();
  });

  it("outside the reader the tab has no Structure", () => {
    show(ENTRY, false);
    expect(screen.queryByRole("heading", { name: "Structure" })).toBeNull();
    expect(screen.queryByText("Word types")).toBeNull();
  });

  it("the title takes its direction from its own letters", () => {
    show(ENTRY, false);
    expect(screen.getByText("Een dag in Utrecht")).toHaveAttribute("dir", "auto");
  });
});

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

const PAIRS: SentencePairs = {
  sent: 0,
  english: "After a while she opens her mouth.",
  englishTokens: [
    { start: 0, end: 5, text: "After" },
    { start: 6, end: 7, text: "a" },
    { start: 8, end: 13, text: "while" },
    { start: 14, end: 17, text: "she" },
    { start: 18, end: 23, text: "opens" },
    { start: 24, end: 27, text: "her" },
    { start: 28, end: 33, text: "mouth" },
    { start: 33, end: 34, text: "." },
  ],
  pairs: [
    { nl: [3, 7], en: [4], confidence: 0.9 },
    { nl: [4], en: [3], confidence: 0.9 },
    { nl: [6], en: [6], confidence: 0.9 },
  ],
  source: "story",
};

const READER: ReaderSentence = {
  tokens: TOKENS,
  sent: 0,
  text: TEXT,
  pairs: PAIRS,
  grammar: [],
  onShowInText: () => undefined,
};

function showInReader(over: Partial<ReaderSentence> = {}, anki?: object) {
  const services = createMockServices({ latencyMs: 0 });
  const client = new QueryClient();
  const entry = { sentence: TEXT, sentenceTranslation: "After a while.", anki } as InspectorEntry;
  const tab = (more: Partial<ReaderSentence>) => (
    <ServicesProvider services={services}>
      <QueryClientProvider client={client}>
        <SentenceTab entry={entry} reader={{ ...READER, ...more }} />
      </QueryClientProvider>
    </ServicesProvider>
  );
  const view = render(tab(over));
  return { ...view, again: (more: Partial<ReaderSentence>) => view.rerender(tab(more)) };
}

const colours = (name: string) =>
  screen.getAllByRole("button", { name }).map((b) => b.getAttribute("data-c"));

describe("the Sentence tab in the reader", () => {
  it("has no hint about marking more words", () => {
    showInReader();
    expect(screen.queryByText(/add it to this phrase/)).toBeNull();
  });

  it("the text's sentence does not stand under itself when a card keeps it too", () => {
    const further = { before: [{ text: TEXT }], after: [{ text: "Doe open!" }], texts: [] };
    const { container } = showInReader({}, { further });
    expect([...container.querySelectorAll(".wc-further")].map((p) => p.textContent)).toEqual([
      "Doe open!",
    ]);
  });

  it("a tap lights a word and its partners; Ctrl-click adds the next colour", async () => {
    const user = userEvent.setup();
    showInReader();
    // in the parts: "doet" lights up with "open" and the English "opens"
    await user.click(screen.getAllByRole("button", { name: "doet" }).at(-1)!);
    expect(colours("doet")).toEqual(["yellow", "yellow"]);
    expect(colours("open")).toEqual(["yellow", "yellow"]);
    expect(colours("opens")).toEqual(["yellow"]);
    await user.keyboard("{Control>}");
    await user.click(screen.getByRole("button", { name: "mouth" }));
    await user.keyboard("{/Control}");
    expect(colours("mond")).toEqual(["green", "green"]);
    expect(colours("doet")).toEqual(["yellow", "yellow"]);
    // a plain tap starts over
    await user.click(screen.getAllByRole("button", { name: "ze" })[0]!);
    expect(colours("ze")).toEqual(["yellow", "yellow"]);
    expect(colours("she")).toEqual(["yellow"]);
    expect(colours("mond")).toEqual([null, null]);
  });

  it("a colored word says its partner to a screen reader", async () => {
    showInReader();
    const opens = screen.getByRole("button", { name: "opens" });
    expect(opens).not.toHaveAttribute("aria-description");
    await userEvent.click(opens);
    expect(opens).toHaveAttribute("aria-pressed", "true");
    expect(opens).toHaveAttribute("aria-description", "doet open");
    expect(screen.getAllByRole("button", { name: "open" })[0]).toHaveAttribute(
      "aria-description",
      "opens",
    );
    // In Structure too.
    expect(screen.getAllByRole("button", { name: "doet" }).at(-1)).toHaveAttribute(
      "aria-description",
      "opens",
    );
  });

  it("the word of the card is colored with its English, also when the pairs come later", async () => {
    const { again } = showInReader({ word: 7, pairs: null });
    expect(screen.getByText("After a while.")).toBeVisible();
    // In the sentence, and not in Structure before a tap.
    expect(colours("open")).toEqual(["yellow", null]);
    again({ word: 7 });
    expect(colours("opens")).toEqual(["yellow"]);
    expect(colours("doet")).toEqual(["yellow", null]);
    // Another word of the same sentence.
    again({ word: 4 });
    expect(colours("she")).toEqual(["yellow"]);
    expect(colours("opens")).toEqual([null]);
  });

  it("a tap just beside a word goes to the nearest one, and one on a word without English to none", async () => {
    showInReader();
    const box = (el: HTMLElement, x: number) =>
      vi
        .spyOn(el, "getClientRects")
        .mockReturnValue([new DOMRect(x, 0, 30, 18)] as unknown as DOMRectList);
    box(screen.getByRole("button", { name: "she" }), 100);
    box(screen.getByRole("button", { name: "opens" }), 140);
    const english = document.querySelector('.wc-pairs [lang="en"]')!;
    fireEvent.click(screen.getByText("while"), { clientX: 98, clientY: 9 });
    expect(colours("she")).toEqual([null]);
    fireEvent.click(english, { clientX: 133, clientY: 24 });
    expect(colours("she")).toEqual(["yellow"]);
    fireEvent.click(english, { clientX: 137, clientY: 24, ctrlKey: true });
    expect(colours("opens")).toEqual(["green"]);
    // Too far from every word.
    fireEvent.click(english, { clientX: 300, clientY: 9 });
    expect(colours("she")).toEqual(["yellow"]);
  });

  it("after a long press the next tap beside a word works", () => {
    showInReader();
    const she = screen.getByRole("button", { name: "she" });
    vi.spyOn(screen.getByRole("button", { name: "opens" }), "getClientRects").mockReturnValue([
      new DOMRect(140, 0, 30, 18),
    ] as unknown as DOMRectList);
    fireEvent(she, new MouseEvent("pointerdown", { bubbles: true }));
    fireEvent.contextMenu(she);
    const english = document.querySelector('.wc-pairs [lang="en"]')!;
    fireEvent.pointerDown(english, { clientX: 137, clientY: 24 });
    fireEvent.click(english, { clientX: 137, clientY: 24 });
    expect(colours("opens")).toEqual(["yellow"]);
  });

  it("a full stop stays on the line of its word", () => {
    showInReader();
    const [dutch, english] = [...document.querySelectorAll(".wc-pairs .tr-hold")].map(
      (e) => e.textContent,
    );
    expect(dutch).toBe("open.");
    expect(english).toBe("mouth.");
  });

  it("pairs of another sentence never show under this one", () => {
    showInReader({ pairs: { ...PAIRS, sent: 1 } });
    expect(screen.queryByText("mouth")).toBeNull();
    expect(screen.getByText("After a while.")).toBeVisible();
  });

  it("Translate and the tab give the same pair the same color", async () => {
    const user = userEvent.setup();
    const { container } = showInReader();
    const services = {
      ...createMockServices({ latencyMs: 0 }),
      sentencePairs: async () => [PAIRS],
    };
    const translate = render(
      <ServicesProvider services={services}>
        <QueryClientProvider client={new QueryClient()}>
          <TranslatePop
            textId="t"
            sents={[0]}
            sentenceText={() => TEXT}
            onMarks={() => undefined}
          />
        </QueryClientProvider>
      </ServicesProvider>,
    );
    const tab = within(container);
    const pop = within(translate.container);
    await pop.findByRole("button", { name: "mouth" });
    await user.keyboard("{Control>}");
    for (const name of ["mouth", "opens", "she"]) {
      await user.click(tab.getByRole("button", { name }));
      await user.click(pop.getByRole("button", { name }));
      const color = pop.getByRole("button", { name }).dataset["c"];
      expect(color).toBeTruthy();
      expect(tab.getByRole("button", { name }).dataset["c"]).toBe(color);
    }
    await user.keyboard("{/Control}");
  });
});
