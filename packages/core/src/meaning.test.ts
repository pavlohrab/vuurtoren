import { describe, expect, it } from "vitest";
import {
  englishFitsSense,
  isMeaningKey,
  meaningKey,
  senseSlug,
  splitMeaningKey,
} from "./meaning.js";
import {
  type InspectorAnki,
  type InspectorEntry,
  type SenseCard,
  metMeaningEntry,
  senseEntry,
} from "./inspector.js";

describe("meaning keys (MEANING-1)", () => {
  it("names a meaning by its English", () => {
    expect(senseSlug("bench")).toBe("bench");
    expect(senseSlug("bank (money)")).toBe("bank-money");
    expect(senseSlug("to put, to place")).toBe("put");
    expect(senseSlug("café; pub")).toBe("cafe");
    expect(senseSlug("a very long gloss with many words")).toBe("a-very-long-gloss");
    expect(meaningKey("bank", "bench")).toBe("bank~bench");
    expect(meaningKey("bank", "…")).toBe("bank");
  });

  it("splits a key back into its word and meaning", () => {
    expect(splitMeaningKey("bank~bench")).toEqual({ lemma: "bank", sense: "bench" });
    expect(splitMeaningKey("bank")).toEqual({ lemma: "bank", sense: null });
    expect(isMeaningKey("bank~bench")).toBe(true);
    expect(isMeaningKey("bank")).toBe(false);
  });
});

describe("englishFitsSense", () => {
  it("matches a meaning's words at the start of English words", () => {
    expect(englishFitsSense("his", "his")).toBe(true);
    expect(englishFitsSense("bench", "a bench")).toBe(true);
    expect(englishFitsSense("bench", "The benches were wet.")).toBe(true);
    expect(englishFitsSense("bench", "bank")).toBe(false);
    expect(englishFitsSense("be", "are")).toBe(false);
    expect(englishFitsSense("be", "be")).toBe(true);
  });
});

describe("studying one meaning of the word card (MEANING-1)", () => {
  const anki = (status: InspectorAnki["status"], noteIds: number[] = []): InspectorAnki => ({
    status,
    noteIds,
    cardIds: noteIds.map((n) => n + 1),
    prioritized: false,
    markedKnown: false,
    overridden: false,
    native: true,
  });
  const entry = {
    key: "houden~love",
    lemma: "houden",
    state: "unknown",
    glosses: ["to love; to like", "to keep, preserve"],
    meaning: { gloss: "to love; to like", wordKey: "houden" },
    senseHere: "to love; to like",
    anki: anki("absent"),
  } as InspectorEntry;

  it("a meaning row: its key, its card and its English, as a meaning of the word", () => {
    const row: SenseCard = {
      gloss: "to hold, to be engaged in",
      key: "houden~hold",
      state: "unknown",
      anki: anki("absent"),
    };
    const e = senseEntry(entry, row);
    expect(e.key).toBe("houden~hold");
    expect(e.meaning).toEqual({ gloss: "to hold, to be engaged in", wordKey: "houden" });
    expect(e.glosses[0]).toBe("to hold, to be engaged in");
    expect(e.senseHere).toBeUndefined();
    expect(e.anki.status).toBe("absent");
    expect(e.studyGloss).toBe("to hold, to be engaged in");
  });

  it("the word's own row is the word's card, not a meaning", () => {
    const row: SenseCard = {
      gloss: "to keep, preserve",
      key: "houden",
      state: "unknown",
      anki: anki("new", [7]),
    };
    const e = senseEntry(entry, row);
    expect(e.key).toBe("houden");
    expect(e.meaning).toBeUndefined();
    expect(e.anki.noteIds).toEqual([7]);
  });
});

describe("a meaning met while reading (MEANING-1)", () => {
  const word = {
    key: "bank~bench",
    lemma: "bank",
    glosses: ["money bank", "bench, sofa"],
    sentence: "",
    sentenceHighlight: [0, 0],
    sentenceTranslation: "old",
    senseHere: "money bank",
  } as unknown as InspectorEntry;

  it("takes the row's meaning and the sentence it was met in", () => {
    const e = metMeaningEntry(word, "bench, sofa", "Ze zit op de bank in het park.");
    expect(e.key).toBe("bank~bench");
    expect(e.glosses).toEqual(["bench, sofa", "money bank"]);
    expect(e.meaning).toEqual({ gloss: "bench, sofa", wordKey: "bank" });
    expect(e.sentence).toBe("Ze zit op de bank in het park.");
    expect(e.sentenceHighlight).toEqual([13, 17]);
    expect(e.senseHere).toBe("bench, sofa");
    expect(e.sentenceTranslation).toBeUndefined();
    expect(e.studyGloss).toBe("bench, sofa");
  });

  it("marks the word as it was read when the row says where", () => {
    const e = metMeaningEntry(word, "bench, sofa", "Hij hield van bank.", [5, 10]);
    expect(e.sentenceHighlight).toEqual([5, 10]);
  });

  it("highlights nothing when the sentence does not hold the word as written", () => {
    expect(metMeaningEntry(word, "bench, sofa", "Hij hield van haar.").sentenceHighlight).toEqual([
      0, 0,
    ]);
  });
});
