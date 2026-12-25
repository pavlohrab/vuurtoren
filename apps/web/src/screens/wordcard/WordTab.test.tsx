import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InspectorEntry, SenseCard } from "@app/core";
import type { EntryResult } from "@app/nlp-client";
import { describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { WordPeek, WordTab } from "./WordTab.js";

const family = ["een", "twee", "drie", "vier", "vijf", "zes", "zeven", "acht"].map(
  (w) => `bank${w}`,
);
const BANK: EntryResult = {
  word: "bank",
  entries: [
    {
      pos: "noun",
      article: "de",
      ipa: "/bɑŋk/",
      level: "A2",
      glosses: ["bank", "couch"],
      forms: { plural: "banken", diminutive: "bankje" },
      family,
      extras: {
        senses: [{ gloss: "bank" }, { gloss: "couch", synonyms: ["sofa", "divan"] }],
      },
    },
  ],
};

const row = (gloss: string, key: string): SenseCard => ({
  gloss,
  key,
  state: "unknown",
  anki: { status: "absent" } as SenseCard["anki"],
});

const ENTRY = {
  surface: "banken",
  lemma: "bank",
  key: "bank",
  pos: "NOUN",
  glosses: ["bank"],
  senseHere: "couch",
  senseCards: [row("bank", "bank"), row("couch", "bank~couch")],
  sentence: "Ik zit op de banken.",
  sentenceHighlight: [13, 19],
  anki: { status: "absent" },
  zipf: 5,
} as unknown as InspectorEntry;

function show(entry = ENTRY, result: EntryResult | null = BANK) {
  const services = { ...createMockServices({ latencyMs: 0 }), wordEntry: async () => result };
  const onOpenWord = vi.fn();
  const onStudy = vi.fn();
  const onOpenSentence = vi.fn();
  const view = render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <WordPeek entry={entry} onOpenSentence={onOpenSentence} />
        <WordTab entry={entry} zipf={entry.zipf} onOpenWord={onOpenWord} study={{ onStudy }} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return { ...view, onOpenWord, onStudy, onOpenSentence };
}

describe("the Word tab", () => {
  it("the meaning of this sentence is marked", async () => {
    show();
    const mark = await screen.findByText("in this sentence");
    expect(mark.closest("li")).toHaveTextContent("couch");
    // A space, so a screen reader does not run the two together.
    expect(mark.closest(".card-sense-gloss")!.textContent).toBe("couch in this sentence");
  });

  it("the meaning the foot acts on says no state of its own, another meaning keeps it", async () => {
    const learning = (gloss: string, key: string) => ({
      ...row(gloss, key),
      state: "learning" as const,
    });
    const { container } = show({
      ...ENTRY,
      senseCards: [learning("bank", "bank"), learning("couch", "bank~couch")],
    } as InspectorEntry);
    await screen.findByText("in this sentence");
    const rows = [...container.querySelectorAll(".card-senses li")];
    expect(rows[0]).not.toHaveTextContent("Learning");
    expect(rows[1]).toHaveTextContent("Learning");
  });

  it("marks under Forms the form that is the word, not one that contains it", async () => {
    const { container } = show({ ...ENTRY, surface: "bank" } as InspectorEntry);
    await screen.findByRole("button", { name: "bankje" });
    expect(container.querySelector("[data-here]")).toBeNull();
  });

  it("marks a form of several words by a whole word of it", async () => {
    const { container } = show({ ...ENTRY, surface: "Gewoond" } as InspectorEntry, {
      word: "wonen",
      entries: [
        {
          pos: "verb",
          article: null,
          glosses: ["to live"],
          forms: { present: { ik: "woon" }, participle: "gewoond", aux: "hebben" },
        },
      ],
    });
    await screen.findByRole("button", { name: "heeft gewoond" });
    expect(container.querySelector("[data-here]")).toHaveTextContent("heeft gewoond");
  });

  it("All forms stands beside the title Forms, before the table", async () => {
    show(ENTRY, {
      word: "wonen",
      entries: [
        {
          pos: "verb",
          article: null,
          glosses: ["to live"],
          forms: { present: { ik: "woon", hij: "woont", wij: "wonen" }, aux: "hebben" },
        },
      ],
    });
    const all = await screen.findByRole("button", { name: "All forms of bank" });
    expect(all.parentElement).toContainElement(screen.getByRole("heading", { name: "Forms" }));
    // The helper verb is Dutch.
    expect(screen.getByText("hebben")).toHaveAttribute("lang", "nl");
  });

  it("a pressed form is said in one line, with no mark in front of it", async () => {
    show(ENTRY, {
      word: "wonen",
      entries: [
        {
          pos: "verb",
          article: null,
          glosses: ["to live"],
          forms: { present: { ik: "woon" }, past: ["woonde"], aux: "hebben" },
        },
      ],
    });
    await userEvent.click(await screen.findByRole("button", { name: "woonde" }));
    const said = document.querySelector(".card-forms-said")!;
    expect(said.textContent).toBe("woonde, past, ik/hij/zij");
  });

  it("Learn on another meaning studies that meaning", async () => {
    const { onStudy } = show({ ...ENTRY, key: "bank", senseHere: "bank" } as InspectorEntry);
    await userEvent.click(await screen.findByRole("button", { name: "Learn “couch”" }));
    expect(onStudy).toHaveBeenCalledWith(expect.objectContaining({ key: "bank~couch" }));
  });

  it("Learn names the first meaning only, and the whole one to a screen reader", async () => {
    const long = "agreement, arrangement (between two people)";
    show({ ...ENTRY, senseCards: [row(long, "bank~agreement")] } as InspectorEntry, {
      word: "bank",
      entries: [{ ...BANK.entries[0]!, extras: { senses: [{ gloss: long }] } }],
    });
    const learn = await screen.findByRole("button", { name: `Learn “${long}”` });
    expect(learn).toHaveTextContent("Learn “agreement”");
  });

  it("six related words and the rest behind +5", async () => {
    const many = [...family, "bankx", "banky", "bankz"];
    const { onOpenWord } = show(ENTRY, {
      word: "bank",
      entries: [{ ...BANK.entries[0]!, family: many }],
    });
    await screen.findByText("bankzes");
    expect(screen.queryByText("bankzeven")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "5 more in Family" }));
    expect(screen.getByRole("button", { name: "bankzeven" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "bankzeven" }));
    expect(onOpenWord).toHaveBeenCalledWith("bankzeven");
  });

  it("no dot anywhere in the card", async () => {
    const { container } = show({ ...ENTRY, glossNote: "from a + b" } as InspectorEntry);
    await userEvent.click(await screen.findByRole("button", { name: "banken" }));
    expect(screen.getByText("/bɑŋk/, very common, about A2")).toBeVisible();
    expect(container.querySelector(".wc-form")).toHaveTextContent("banken, noun");
    expect(container.textContent).not.toContain("·");
  });

  it.each([
    [{ said: "woont", what: "present, ze", pos: "VERB" }, "X", "woont (present, ze), verb"],
    [{ said: "staat", what: "present, hij/zij/het" }, "VERB", "staat (present, hij/zij/het), verb"],
    [{ said: "banken", what: "plural" }, "NOUN", "banken (plural), noun"],
    [{ said: "mooie" }, "ADJ", "mooie, adjective"],
  ])("the form has one shape: %o", (form, pos, line) => {
    const services = { ...createMockServices({ latencyMs: 0 }), wordEntry: async () => null };
    const { container } = render(
      <ServicesProvider services={services}>
        <QueryClientProvider client={new QueryClient()}>
          <WordPeek
            entry={{ ...ENTRY, pos } as InspectorEntry}
            form={form}
            onOpenSentence={() => undefined}
          />
        </QueryClientProvider>
      </ServicesProvider>,
    );
    const said = container.querySelector(".wc-form")!;
    expect(said.textContent).toBe(line);
    // The Dutch in it is Dutch to a screen reader, the pronoun too.
    const dutch = [...said.querySelectorAll('[lang="nl"]')].map((e) => e.textContent);
    expect(dutch).toEqual([
      form.said,
      ...(/(ze|hij|zij|het)\b/.test(line) ? line.match(/\b(ze|hij|zij|het)\b/g)! : []),
    ]);
  });

  it("the sentence is a button to its tab, and a word without a meaning says so", async () => {
    const none = { ...ENTRY, glosses: [], senseHere: undefined } as unknown as InspectorEntry;
    const { onOpenSentence } = show(none, null);
    expect(screen.getByText("No meaning yet")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Open the Sentence tab/ }));
    expect(onOpenSentence).toHaveBeenCalled();
  });
});
