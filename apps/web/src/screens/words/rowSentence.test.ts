import { type StarterWord, addStarterWords, highlightSentence } from "@app/anki";
import type { InspectorEntry } from "@app/core";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { createLiveServices } from "../../services/live.js";
import { cards } from "../../services/todayTestKit.js";
import { sentenceOf, starterSentences, useStarterSentences } from "./rowSentence.js";
import { type WordRow, loadRows } from "./wordsList.js";

const BANK: StarterWord = {
  rank: 1,
  word: "bank",
  pos: "noun",
  article: "de",
  gloss: "bank",
  sentence: "De bank is dicht.",
  translation: "The bank is closed.",
  mark: [3, 7],
  second: {
    gloss: "sofa",
    sense: "sofa",
    sentence: "De kat ligt op de bank.",
    translation: "The cat is on the sofa.",
    mark: [18, 22],
  },
};
const OPVALLEN: StarterWord = {
  rank: 2,
  word: "opvallen",
  pos: "verb",
  gloss: "to stand out",
  sentence: "Met die jas val je op.",
  mark: [12, 15],
};
const starter = starterSentences([BANK, OPVALLEN]);
const row = (key: string, more: Partial<WordRow> = {}): WordRow => ({
  key,
  lemma: key.split("~")[0]!,
  state: "learning",
  pKnown: null,
  decks: [],
  ...more,
});
/** The sentence with the word between brackets. */
const lit = (r: WordRow) => {
  const s = sentenceOf(r, starter);
  if (!s?.span) return s && s.text;
  const [a, b] = s.span;
  return `${s.text.slice(0, a)}[${s.text.slice(a, b)}]${s.text.slice(b)}`;
};
const onCard = (key: string, cardSentence: string, more: Partial<WordRow> = {}) =>
  lit(row(key, { cardSentence, ...more }));

describe("the sentence of a row", () => {
  it("is the common word's own where the row has none", () => {
    expect(lit(row("bank"))).toBe("De [bank] is dicht.");
    expect(lit(row("opvallen"))).toBe("Met die jas [val] je op.");
    expect(lit(row("gezellig"))).toBeNull();
  });

  it("of a second meaning is that meaning's, and never the word's", () => {
    expect(lit(row("bank~sofa"))).toBe("De kat ligt op de [bank].");
    expect(lit(row("bank~river-side"))).toBeNull();
  });

  it("on the card comes before the common word's, at the place the list has when it is the same", () => {
    expect(onCard("bank", "Zij werkt bij een bank.")).toBe("Zij werkt bij een [bank].");
    expect(onCard("opvallen", "Met die jas val je op.")).toBe("Met die jas [val] je op.");
  });

  it("met while reading, or of a text, keeps the place it came with", () => {
    const met = {
      sentence: "Bank na bank ging dicht.",
      sentenceHighlight: [8, 12] as [number, number],
    };
    expect(lit(row("bank~sofa", met))).toBe("Bank na [bank] ging dicht.");
    const entry = { sentence: "Hij liep weg.", sentenceHighlight: [4, 8] } as InspectorEntry;
    expect(lit(row("lopen", { entry }))).toBe("Hij [liep] weg.");
    const nowhere = { sentence: "Ze gaan fietsen.", sentenceHighlight: [0, 0] } as InspectorEntry;
    expect(lit(row("fietsen", { entry: nowhere }))).toBe("Ze gaan [fietsen].");
  });

  it("shows the signs that a card keeps as HTML, with the word still in its place", () => {
    const text = 'Hij zei: "Vis & friet, die vis!"'.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const from = text.lastIndexOf("vis");
    expect(onCard("vis", text, { cardHighlight: [from, from + 3] })).toBe(
      'Hij zei: "Vis & friet, die [vis]!"',
    );
  });
});

describe("the place of a word that the card does not mark", () => {
  it.each([
    ["fiets", "Alle fietsen staan buiten.", "Alle [fietsen] staan buiten."],
    ["kat", "Twee katten slapen.", "Twee [katten] slapen."],
    ["boom", "De bomen zijn groen.", "De [bomen] zijn groen."],
    ["huis", "Oude huizen zijn mooi.", "Oude [huizen] zijn mooi."],
    ["groot", "Een grote tuin.", "Een [grote] tuin."],
    ["lopen", "Zij loopt naar huis.", "Zij [loopt] naar huis."],
    ["werken", "Wij werkten hard.", "Wij [werkten] hard."],
    ["maken", "Hij heeft het gemaakt.", "Hij heeft het [gemaakt]."],
    ["opbellen", "Ik bel je morgen op.", "Ik [bel] je morgen op."],
    ["opbellen", "Zij heeft mij opgebeld.", "Zij heeft mij [opgebeld]."],
    ["opbellen", "Vergeet niet om haar op te bellen.", "Vergeet niet om haar op te [bellen]."],
    ["stellen", "Ik stel een vraag.", "Ik [stel] een vraag."],
    ["verdelen", "Het land is verdeeld.", "Het land is [verdeeld]."],
    ["foto", "Mooie foto's van een foto.", "Mooie [foto's] van een foto."],
    ["op tijd", "De trein is op tijd.", "De trein is [op tijd]."],
    ["zee", "Een zee-egel zwemt in zee.", "Een zee-egel zwemt in [zee]."],
  ])("%s", (key, text, want) => {
    expect(onCard(key, text)).toBe(want);
  });

  it("is the word itself before one of its forms, and the first of two", () => {
    expect(onCard("fiets", "Van alle fietsen is mijn fiets de oudste.")).toBe(
      "Van alle fietsen is mijn [fiets] de oudste.",
    );
    expect(onCard("vis", "Vis eet vis.")).toBe("[Vis] eet vis.");
  });

  it("is not a part of another word, and a sentence without the word has none", () => {
    expect(onCard("man", "Op een goede manier.")).toBe("Op een goede manier.");
    expect(onCard("opbellen", "Ik bel je morgen.")).toBe("Ik bel je morgen.");
    expect(onCard("lopen", "Hij liep weg.")).toBe("Hij liep weg.");
  });
});

it("comes with the rows of the list, without a read for it", async () => {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  await addStarterWords((e) => repo.append(e), {
    lang: "nl",
    words: [BANK, OPVALLEN],
    levels: [1, 2],
    held: new Map(),
  });
  const text = "Kleine vissen eten geen grote vissen.";
  const own = cards([{ key: "vis", id: 7000 }]);
  if (own.type !== "NativeNotesAdded") throw new Error("not a note");
  const [note] = own.notes;
  note!.sentence = text;
  note!.fields[2] = highlightSentence(text, 30, 36);
  await repo.append(own);
  const rows = await loadRows(createLiveServices(repo), null, { view: "all", limit: 100 });
  // `sentence` stays for the meanings met while reading: the card of a row opens on it.
  expect(rows.filter((r) => r.sentence)).toEqual([]);
  expect(Object.fromEntries(rows.map((r) => [r.key, lit(r)]))).toEqual({
    bank: "De [bank] is dicht.",
    "bank~sofa": "De kat ligt op de [bank].",
    opvallen: "Met die jas [val] je op.",
    vis: "Kleine vissen eten geen grote [vissen].",
  });
});

it("the starter list gives every word of it a sentence with its place", async () => {
  const client = new QueryClient();
  const { result } = renderHook(() => useStarterSentences(), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client }, children),
  });
  await waitFor(() => expect(result.current).toBeDefined());
  const all = [...result.current!.values()];
  expect(all.length).toBeGreaterThan(4930);
  expect(all.filter((s) => !s.span)).toEqual([]);
});

it("of a course unit is the book's", async () => {
  const words = [
    { key: "vis", lemma: "vis", state: "absent", decks: [], example: "Wij eten vis." },
    { key: "bank", lemma: "bank", state: "known", decks: [] },
  ];
  const services = { unit: async () => ({ words }) } as never;
  const rows = await loadRows(
    services,
    { kind: "unit", courseId: "c", unit: 1 },
    { view: "all", limit: 100 },
  );
  expect(rows.map(lit)).toEqual(["Wij eten [vis].", "De [bank] is dicht."]);
});
