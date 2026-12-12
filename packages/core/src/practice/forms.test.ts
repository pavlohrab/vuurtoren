import { describe, expect, it } from "vitest";
import type { AnalyzedToken } from "../reading/types.js";
import { observedForms, tokenSlot, withObserved } from "./forms.js";

type T = [
  text: string,
  lemma: string,
  pos: string,
  morph: string,
  dep: string,
  head: number,
  prt?: number,
];

const PRES = "Number=Sing|Tense=Pres|VerbForm=Fin";

/** Tokens of one sentence; sentences are separated by giving rows to several calls. */
function toks(rows: T[]): AnalyzedToken[] {
  return rows.map(([text, lemma, pos, morph, dep, head, prt], i) => ({
    i,
    text,
    lemma,
    alt_lemmas: [],
    pos,
    morph,
    dep,
    head,
    sent: 0,
    start: 0,
    end: 0,
    is_word: pos !== "PUNCT",
    is_propn: false,
    is_num: false,
    particle_of: prt ?? null,
    zipf: 5,
  }));
}

describe("tokenSlot", () => {
  it("a present singular takes its person from the subject", () => {
    const ik = toks([
      ["Ik", "ik", "PRON", "", "nsubj", 1],
      ["loop", "lopen", "VERB", PRES, "ROOT", 1],
    ]);
    expect(tokenSlot(ik, 1)).toBe("present-ik");
    const jij = toks([
      ["Jij", "jij", "PRON", "", "nsubj", 1],
      ["bakt", "bakken", "VERB", PRES, "ROOT", 1],
    ]);
    expect(tokenSlot(jij, 1)).toBe("present-jij");
    const noun = toks([
      ["De", "de", "DET", "", "det", 1],
      ["man", "man", "NOUN", "Number=Sing", "nsubj", 2],
      ["loopt", "lopen", "VERB", PRES, "ROOT", 2],
    ]);
    expect(tokenSlot(noun, 2)).toBe("present-hij");
  });

  it("an auxiliary finds the subject on its head", () => {
    const t = toks([
      ["Ik", "ik", "PRON", "", "nsubj", 2],
      ["kan", "kunnen", "AUX", PRES, "aux", 2],
      ["zwemmen", "zwemmen", "VERB", "VerbForm=Inf", "ROOT", 2],
    ]);
    expect(tokenSlot(t, 1)).toBe("present-ik");
  });

  it("a hij or jij form without -t is a parse error, except is, kan, wil, zal and mag", () => {
    const gooi = toks([
      ["Hij", "hij", "PRON", "", "nsubj", 1],
      ["gooi", "gooien", "VERB", PRES, "ROOT", 1],
    ]);
    expect(tokenSlot(gooi, 1)).toBeNull();
    const kan = toks([
      ["Hij", "hij", "PRON", "", "nsubj", 1],
      ["kan", "kunnen", "AUX", PRES, "ROOT", 1],
    ]);
    expect(tokenSlot(kan, 1)).toBe("present-hij");
  });

  it("no slot for an inverted jij, a missing subject or the dictionary form", () => {
    const inverted = toks([
      ["Loop", "lopen", "VERB", PRES, "ROOT", 0],
      ["je", "je", "PRON", "", "nsubj", 0],
    ]);
    expect(tokenSlot(inverted, 0)).toBeNull();
    const none = toks([["Loop", "lopen", "VERB", PRES, "ROOT", 0]]);
    expect(tokenSlot(none, 0)).toBeNull();
    const lemma = toks([
      ["Wij", "wij", "PRON", "", "nsubj", 1],
      ["lopen", "lopen", "VERB", "Number=Plur|Tense=Pres|VerbForm=Fin", "ROOT", 1],
    ]);
    expect(tokenSlot(lemma, 1)).toBeNull();
  });

  it("past, participle, plural, diminutive and adjective forms", () => {
    const t = toks([
      ["liep", "lopen", "VERB", "Number=Sing|Tense=Past|VerbForm=Fin", "ROOT", 0],
      ["liepen", "lopen", "VERB", "Number=Plur|Tense=Past|VerbForm=Fin", "ROOT", 1],
      ["gelopen", "lopen", "VERB", "VerbForm=Part", "ROOT", 2],
      ["honden", "hond", "NOUN", "Number=Plur", "obj", 0],
      ["hondje", "hond", "NOUN", "Number=Sing", "obj", 0],
      ["hondjes", "hond", "NOUN", "Number=Plur", "obj", 0],
      ["grote", "groot", "ADJ", "Degree=Pos", "amod", 3],
      ["groter", "groot", "ADJ", "Degree=Cmp", "amod", 3],
      ["grootst", "groot", "ADJ", "Degree=Sup", "amod", 3],
      ["grootste", "groot", "ADJ", "Degree=Sup", "amod", 3],
    ]);
    expect(t.map((_, i) => tokenSlot(t, i))).toEqual([
      "past-sg",
      "past-pl",
      "participle",
      "plural",
      "diminutive",
      null, // a small plural has no slot of its own
      "inflected",
      "comparative",
      "superlative",
      null, // an inflected superlative is not the dictionary's superlative
    ]);
  });
});

describe("observedForms", () => {
  it("collects the forms seen, a split verb with its particle", () => {
    const a = toks([
      ["Hij", "hij", "PRON", "", "nsubj", 1],
      ["belt", "opbellen", "VERB", PRES, "ROOT", 1],
      ["haar", "haar", "PRON", "", "obj", 1],
      ["op", "op", "ADP", "", "compound:prt", 1, 1],
    ]);
    const b = toks([
      ["Ik", "ik", "PRON", "", "nsubj", 1],
      ["liep", "lopen", "VERB", "Number=Sing|Tense=Past|VerbForm=Fin", "ROOT", 1],
      ["honden", "hond", "NOUN", "Number=Plur", "obj", 1],
    ]);
    const forms = observedForms([a, b]);
    expect(forms.get("opbellen")).toEqual({
      present: { hij: "belt op" },
      separable: { particle: "op", stem: "bellen" },
    });
    expect(forms.get("lopen")).toEqual({ past: ["liep", ""] });
    expect(forms.get("hond")).toEqual({ plural: "honden" });
  });

  it("drops a slot seen with two different forms", () => {
    const a = toks([
      ["Ik", "ik", "PRON", "", "nsubj", 1],
      ["kan", "kunnen", "AUX", PRES, "ROOT", 1],
    ]);
    const b = toks([
      ["Ik", "ik", "PRON", "", "nsubj", 1],
      ["kun", "kunnen", "AUX", PRES, "ROOT", 1],
    ]);
    const c = toks([
      ["Hij", "hij", "PRON", "", "nsubj", 1],
      ["kan", "kunnen", "AUX", PRES, "ROOT", 1],
    ]);
    expect(observedForms([a, b, c]).get("kunnen")).toEqual({ present: { hij: "kan" } });
  });

  it("server forms win; seen forms only fill what the server lacks", () => {
    expect(withObserved({ plural: "honden" }, { plural: "hondes", diminutive: "hondje" })).toEqual({
      plural: "honden",
      diminutive: "hondje",
    });
    expect(
      withObserved({ present: { ik: "loop" } }, { present: { ik: "lop", hij: "loopt" } }),
    ).toEqual({ present: { ik: "loop", hij: "loopt" } });
    expect(withObserved(undefined, undefined)).toBeUndefined();
  });
});

describe("observedForms speed", () => {
  it("reads a 40,000-token text in seconds at most (indexed, not a search per token)", () => {
    // 4,000 sentences of five tokens: "Hij x0loopt naar x0huizen ." with a new verb and noun each time.
    // 8,000 sentences: a search per token over the whole text (quadratic) would take several
    // seconds here, so a generous bound still separates it from the indexed pass, and stays
    // clear of the load of parallel test workers.
    const tokens: AnalyzedToken[] = [];
    for (let s = 0; s < 8000; s++) {
      const at = tokens.length;
      const rows: [string, string, string, string, string, number][] = [
        ["Hij", "hij", "PRON", "", "nsubj", at + 1],
        [`x${s}loopt`, `x${s}lopen`, "VERB", PRES, "ROOT", at + 1],
        ["naar", "naar", "ADP", "", "case", at + 3],
        [`x${s}huizen`, `x${s}huis`, "NOUN", "Number=Plur", "obl", at + 1],
        [".", ".", "PUNCT", "", "punct", at + 1],
      ];
      rows.forEach(([text, lemma, pos, morph, dep, head], k) =>
        tokens.push({
          i: at + k,
          text,
          lemma,
          alt_lemmas: [],
          pos,
          morph,
          dep,
          head,
          sent: s,
          start: 0,
          end: 0,
          is_word: pos !== "PUNCT",
          is_propn: false,
          is_num: false,
          particle_of: null,
          zipf: 5,
        }),
      );
    }
    const t0 = Date.now();
    const forms = observedForms([tokens]);
    const ms = Date.now() - t0;
    expect(forms.get("x7999lopen")).toEqual({ present: { hij: "x7999loopt" } });
    expect(forms.get("x0huis")).toEqual({ plural: "x0huizen" });
    expect(ms).toBeLessThan(1500);
  });
});
