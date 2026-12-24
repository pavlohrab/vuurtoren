import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EntryResult } from "@app/nlp-client";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { InspectorEntry } from "@app/core";
import {
  CardExtra,
  levelLine,
  CardForms,
  CardMeaning,
  CardRelated,
  CardSenses,
  useWordEntry,
} from "./WordEntry.js";

const OPENDOEN: EntryResult = {
  word: "opendoen",
  entries: [
    {
      pos: "verb",
      article: null,
      glosses: ["to open"],
      forms: {
        participle: "opengedaan",
        past: ["deed open", "deden open"],
        present: { ik: "doe open", jij: "doet open", hij: "doet open", wij: "doen open" },
        separable: { particle: "open", stem: "doen" },
      },
      extras: { senses: [{ gloss: "to open", synonyms: ["openen"] }] },
      base: "doen",
      level: "A2",
    },
  ],
};

/** The card's dictionary parts, put together as the reader does. */
function Parts({ lemma, pos, surface }: { lemma: string; pos: string; surface: string }) {
  const entry = useWordEntry(lemma, pos);
  if (!entry) return null;
  return (
    <>
      <CardForms entry={entry} surface={surface} />
      <CardRelated entry={entry} />
      <CardExtra entry={entry} />
    </>
  );
}

function show(result: EntryResult | null, lemma: string, pos: string, surface: string) {
  const services = { ...createMockServices({ latencyMs: 0 }), wordEntry: async () => result };
  render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <Parts lemma={lemma} pos={pos} surface={surface} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
}

const word = (over: Partial<InspectorEntry>): InspectorEntry =>
  ({ surface: "even", lemma: "even", glosses: [], ...over }) as InspectorEntry;

describe("WordEntry", () => {
  it("a separable verb: the short forms table, its base verb and a word with the same meaning", async () => {
    show(OPENDOEN, "opendoen", "VERB", "doet");
    expect(await screen.findByText("doe open")).toBeVisible();
    expect(screen.getByText("opengedaan")).toBeVisible();
    expect(screen.getByText("doen")).toBeVisible();
    expect(screen.getByText("openen")).toBeVisible();
    expect(screen.getByText("about A2")).toBeVisible();
    // The page's own form is marked; a tapped form says what it is.
    expect(screen.getByText("doet open").closest("tr")).toHaveAttribute("data-here");
    await userEvent.click(screen.getByRole("button", { name: "deed open" }));
    expect(screen.getByRole("status")).toHaveTextContent("deed open · past, ik/hij/zij");
    // No opposite in the data: no Opposite row.
    expect(screen.queryByText("Opposite")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "All forms" }));
    expect(screen.getByText("doen open")).toBeVisible();
    // The order of all forms; a separable verb joins up in a subordinate clause.
    expect(screen.getByText("… opendoet")).toBeVisible();
  });

  it("the short table's third person is labelled as in the mock", async () => {
    show(OPENDOEN, "opendoen", "VERB", "doet");
    expect(await screen.findByRole("rowheader", { name: "hij, zij, het" })).toBeVisible();
  });

  it("a noun shows its plural and small form; nothing else is there", async () => {
    show(
      {
        word: "burgemeester",
        entries: [
          {
            pos: "noun",
            article: "de",
            glosses: ["mayor"],
            forms: { plural: "burgemeesters", diminutive: "burgemeestertje" },
          },
        ],
      },
      "burgemeester",
      "NOUN",
      "burgemeester",
    );
    expect(await screen.findByText("burgemeesters")).toBeVisible();
    expect(screen.queryByText("Same meaning")).toBeNull();
    expect(screen.queryByRole("button", { name: "All forms" })).toBeNull();
  });

  it("shows nothing when the dictionary has nothing", async () => {
    show(null, "wegmoeten", "VERB", "moet");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("the perfect with its helper when it is known (is gegaan)", async () => {
    show(
      {
        word: "gaan",
        entries: [
          {
            pos: "verb",
            article: null,
            glosses: ["to go"],
            forms: { participle: "gegaan", aux: "zijn", present: { ik: "ga", hij: "gaat" } },
          },
        ],
      },
      "gaan",
      "VERB",
      "gaat",
    );
    expect(await screen.findByText("is gegaan")).toBeVisible();
    expect(screen.getByText("perfect")).toBeVisible();
  });

  it("one entry: every meaning on the card, old ones last and labelled", () => {
    const entry = {
      ...OPENDOEN.entries[0]!,
      extras: {
        senses: [
          { gloss: "to answer the door" },
          { gloss: "to open", examples: [{ nl: "Doe het raam open.", en: "Open the window." }] },
          { gloss: "an old meaning", mark: "old" as const },
        ],
      },
    };
    // One entry: the card's meanings show them all, old ones last and labeled.
    render(<CardSenses entry={entry} word={word({ surface: "doet", glosses: ["to open"] })} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveTextContent("to open");
    expect(items[1]).toHaveTextContent("Open the window.");
    expect(items[2]).toHaveTextContent("old");
  });

  it("marks the meaning the card saves, with or without an 'in this sentence' note", () => {
    const entry = {
      word: "houden",
      pos: "verb",
      glosses: [],
      extras: {
        senses: [
          { gloss: "to keep, preserve" },
          { gloss: "to hold" },
          { gloss: "to love; to like" },
        ],
      },
    } as unknown as Parameters<typeof CardSenses>[0]["entry"];
    // A glossed word: "loved" is no row's text and the card has no note.
    render(
      <CardSenses
        word={word({
          glosses: ["to keep, preserve"],
          senseHere: "to love; to like",
          meaning: { gloss: "to love; to like", wordKey: "houden" },
        })}
        entry={entry}
      />,
    );
    const marked = screen
      .getAllByRole("listitem")
      .filter((li) => li.textContent?.includes("in this sentence"));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent("to love; to like");
    expect(screen.getAllByRole("listitem").filter((li) => li.hasAttribute("data-peek"))).toEqual(
      marked,
    );
  });

  it("each other meaning has its own Study; studied ones show their state", async () => {
    const entry = {
      word: "houden",
      pos: "verb",
      glosses: [],
      extras: {
        senses: [
          { gloss: "to keep, preserve" },
          { gloss: "to hold" },
          { gloss: "to love; to like" },
          { gloss: "to last" },
          { gloss: "to stop", mark: "dated" },
        ],
      },
    } as unknown as Parameters<typeof CardSenses>[0]["entry"];
    const anki = (status: string, noteIds: number[] = []) =>
      ({ status, noteIds, cardIds: [], native: true }) as unknown as InspectorEntry["anki"];
    const senseCards: NonNullable<InspectorEntry["senseCards"]> = [
      { gloss: "to keep, preserve", key: "houden", state: "unknown", anki: anki("new", [1]) },
      { gloss: "to hold", key: "houden~hold", state: "learning", anki: anki("learning", [3]) },
      { gloss: "to love; to like", key: "houden~love", state: "unknown", anki: anki("absent") },
      { gloss: "to last", key: "houden~last", state: "unknown", anki: anki("absent") },
      { gloss: "to stop", key: "houden~stop", state: "unknown", anki: anki("absent") },
    ];
    const studied: string[] = [];
    render(
      <CardSenses
        word={word({
          key: "houden~love",
          glosses: ["to love; to like"],
          senseHere: "to love; to like",
          meaning: { gloss: "to love; to like", wordKey: "houden" },
          senseCards,
        })}
        entry={entry}
        onStudy={(row) => studied.push(row.key)}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    // The word's own card: Learn next on it, not a new key.
    await userEvent.click(
      within(rows[0]!).getByRole("button", { name: "Learn next “to keep, preserve”" }),
    );
    expect(within(rows[0]!).getByRole("button")).toHaveTextContent(/^Learn$/);
    // Studied: its state, no button.
    expect(within(rows[1]!).queryByRole("button")).toBeNull();
    expect(rows[1]).toHaveTextContent("Learning");
    // The sentence's meaning: the card's main button, none on the row.
    expect(within(rows[2]!).queryByRole("button")).toBeNull();
    await userEvent.click(within(rows[3]!).getByRole("button", { name: "Learn “to last”" }));
    expect(within(rows[3]!).getByRole("button")).toHaveTextContent(/^Learn$/);
    // An old or specialist meaning has no Study.
    expect(within(rows[4]!).queryByRole("button")).toBeNull();
    expect(studied).toEqual(["houden", "houden~last"]);
  });

  it("two meanings with the same key are one card: Study on the first only", () => {
    const entry = {
      word: "houden",
      pos: "verb",
      glosses: [],
      extras: {
        senses: [
          { gloss: "to keep, preserve" },
          { gloss: "to hold, to be engaged in" },
          { gloss: "to hold, to have, to organise (an event)" },
        ],
      },
    } as unknown as Parameters<typeof CardSenses>[0]["entry"];
    const absent = {
      status: "absent",
      noteIds: [],
      cardIds: [],
      native: true,
    } as unknown as InspectorEntry["anki"];
    const senseCards: NonNullable<InspectorEntry["senseCards"]> = [
      { gloss: "to keep, preserve", key: "houden", state: "unknown", anki: absent },
      { gloss: "to hold, to be engaged in", key: "houden~hold", state: "unknown", anki: absent },
      {
        gloss: "to hold, to have, to organise (an event)",
        key: "houden~hold",
        state: "unknown",
        anki: absent,
      },
    ];
    render(
      <CardSenses word={word({ key: "houden", senseCards })} entry={entry} onStudy={() => {}} />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[1]!).getByRole("button")).toHaveTextContent(/^Learn$/);
    expect(within(rows[2]!).queryByRole("button")).toBeNull();
  });

  it("no Study per meaning without your own cards", () => {
    const entry = {
      word: "houden",
      pos: "verb",
      glosses: [],
      extras: { senses: [{ gloss: "to keep, preserve" }, { gloss: "to love; to like" }] },
    } as unknown as Parameters<typeof CardSenses>[0]["entry"];
    render(
      <CardSenses word={word({ key: "houden", glosses: [] })} entry={entry} onStudy={() => {}} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a word with one meaning marks its row as before", () => {
    const entry = {
      word: "tuin",
      pos: "noun",
      glosses: [],
      extras: { senses: [{ gloss: "garden" }] },
    } as unknown as Parameters<typeof CardSenses>[0]["entry"];
    const { rerender } = render(<CardSenses word={word({ glosses: ["garden"] })} entry={entry} />);
    const rows = () => screen.getAllByRole("listitem");
    expect(rows()[0]).not.toHaveTextContent("in this sentence");
    expect(rows()[0]).toHaveAttribute("data-peek");
    rerender(
      <CardSenses
        word={word({ glosses: ["garden"], glossNote: "in this sentence" })}
        entry={entry}
      />,
    );
    expect(rows()[0]).toHaveTextContent("in this sentence");
  });

  it("the meaning: one line, or Here and Dictionary when they differ", () => {
    const { rerender } = render(<CardMeaning word={word({ glosses: ["to open"] })} />);
    expect(screen.queryByText("Here")).toBeNull();
    expect(screen.getByText("to open")).toBeVisible();
    rerender(
      <CardMeaning
        word={word({ glosses: ["equal, even; just"], sentenceGloss: "for a moment" })}
      />,
    );
    expect(screen.getByText("Here")).toBeVisible();
    expect(screen.getByText("for a moment")).toBeVisible();
    expect(screen.getByText("equal, even; just")).toBeVisible();
  });

  it("the meanings as a dictionary has them: numbered, this sentence's marked, all of them", () => {
    const entry = {
      word: "doen",
      pos: "verb",
      glosses: [],
      extras: {
        senses: [
          { gloss: "to do" },
          {
            gloss: "to put",
            examples: [{ nl: "Doe dat daar maar in.", en: "Just put it in there." }],
          },
          { gloss: "to make" },
          { gloss: "to give, serve" },
          { gloss: "to behave", synonyms: ["handelen"] },
        ],
      },
    } as unknown as Parameters<typeof CardSenses>[0]["entry"];
    render(
      <CardSenses
        word={word({ glosses: ["to put"], glossNote: "in this sentence" })}
        entry={entry}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("in this sentence")).toBeVisible();
    expect(screen.getByText("Doe dat daar maar in.")).toBeVisible();
    expect(screen.getByText("handelen")).toBeVisible();
  });
});

describe("how common a word is, beside its level", () => {
  it("says both, either, or nothing", () => {
    expect(levelLine(6.1, "A1")).toBe("very common · about A1");
    expect(levelLine(3.4, undefined)).toBe("less common");
    expect(levelLine(undefined, "B2")).toBe("about B2");
    expect(levelLine(0, null)).toBe("");
  });
});
