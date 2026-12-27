import type { AnalyzedToken } from "../reading/types.js";
import { describe, expect, it } from "vitest";
import {
  contextGloss,
  meaningInSentence,
  oneMeaning,
  senseInSentence,
  separableInSentence,
  usualMeaning,
  withoutArticle,
} from "./contextGloss.js";

/** Tokens of one sentence: [text, lemma, pos, morph?]. */
function sentence(words: [string, string, string, string?][]): AnalyzedToken[] {
  return words.map(
    ([text, lemma, pos, morph = ""], i) =>
      ({
        i,
        text,
        lemma,
        alt_lemmas: [],
        pos,
        morph,
        dep: "",
        head: i,
        sent: 0,
        start: 0,
        end: 0,
        is_word: true,
        is_propn: pos === "PROPN",
        is_num: false,
        particle_of: null,
        zipf: 5,
      }) as unknown as AnalyzedToken,
  );
}

describe("contextGloss", () => {
  it("a possessive means my/his/our, not its card's verb or pronoun ('zijn hond', 'onze straat')", () => {
    const t = sentence([
      ["met", "met", "ADP"],
      ["zijn", "zijn", "PRON", "Person=3|Poss=Yes|PronType=Prs"],
      ["hond", "hond", "NOUN"],
      ["in", "in", "ADP"],
      ["onze", "ons", "PRON", "Person=1|Poss=Yes|PronType=Prs"],
      ["straat", "straat", "NOUN"],
    ]);
    expect(contextGloss(t[1]!)).toEqual({ fixed: "his", notTheCard: true });
    expect(contextGloss(t[4]!)).toEqual({ fixed: "our", notTheCard: true });
  });

  it("the verb 'zijn' and the pronoun 'ons' keep their cards", () => {
    const t = sentence([
      ["Wij", "wij", "PRON"],
      ["zijn", "zijn", "AUX"],
      ["thuis", "thuis", "ADV"],
      ["bij", "bij", "ADP"],
      ["ons", "ons", "PRON", "Case=Acc|Person=1|PronType=Prs"],
    ]);
    expect(contextGloss(t[1]!)).toEqual({ notTheCard: false });
    expect(contextGloss(t[4]!)).toEqual({ notTheCard: false });
  });

  it("a name is looked up as written, not as a lemma's card ('Kampen' is not 'kamp')", () => {
    const t = sentence([
      ["Kampen", "kamp", "PROPN"],
      ["is", "zijn", "AUX"],
    ]);
    expect(contextGloss(t[0]!)).toEqual({ lemma: "Kampen", notTheCard: true });
  });

  it("a diminutive is its own word ('bankje', 'bankjes' are not 'bank')", () => {
    const t = sentence([
      ["bankje", "bank", "NOUN"],
      ["bankjes", "bank", "NOUN"],
      ["meisje", "meisje", "NOUN"],
    ]);
    expect(contextGloss(t[0]!)).toEqual({ lemma: "bankje", notTheCard: true });
    expect(contextGloss(t[1]!)).toEqual({ lemma: "bankje", notTheCard: true });
    // Already a word of its own in the dictionary: its card stays.
    expect(contextGloss(t[2]!)).toEqual({ notTheCard: false });
  });
});

/** Tokens with their parse, from the language server: [text, lemma, pos, morph, dep, head]. */
function parsed(words: [string, string, string, string, string, number][]): AnalyzedToken[] {
  return sentence(words.map(([text, lemma, pos, morph]) => [text, lemma, pos, morph])).map(
    (t, i) => ({ ...t, dep: words[i]![4], head: words[i]![5] }),
  );
}

describe("contextGloss: ze and zij as the subject", () => {
  it("is 'they' with a plural verb ('Ze denken lang na.')", () => {
    const t = parsed([
      ["Ze", "ze", "PRON", "Person=3|PronType=Prs", "nsubj", 1],
      ["denken", "nadenken", "VERB", "Number=Plur|Tense=Pres|VerbForm=Fin", "ROOT", 1],
      ["lang", "lang", "ADJ", "Degree=Pos", "advmod", 1],
      ["na", "na", "ADP", "", "compound:prt", 1],
    ]);
    expect(contextGloss(t[0]!, t)).toEqual({ fixed: "they", notTheCard: false });
  });

  it("is 'she' with a singular verb ('Ze loopt naar huis.')", () => {
    const t = parsed([
      ["Ze", "ze", "PRON", "Person=3|PronType=Prs", "nsubj", 1],
      ["loopt", "lopen", "VERB", "Number=Sing|Tense=Pres|VerbForm=Fin", "ROOT", 1],
      ["naar", "naar", "ADP", "", "case", 3],
      ["huis", "huis", "NOUN", "Gender=Neut|Number=Sing", "obl", 1],
    ]);
    expect(contextGloss(t[0]!, t)).toEqual({ fixed: "she", notTheCard: false });
  });

  it("takes the number from the finite auxiliary ('Zij zijn thuis.', 'Ze hebben gegeten.')", () => {
    const thuis = parsed([
      ["Zij", "zij", "PRON", "Case=Nom|Person=3|PronType=Prs", "nsubj", 2],
      ["zijn", "zijn", "AUX", "Number=Plur|Tense=Pres|VerbForm=Fin", "cop", 2],
      ["thuis", "thuis", "ADV", "", "ROOT", 2],
    ]);
    expect(contextGloss(thuis[0]!, thuis)).toEqual({ fixed: "they", notTheCard: false });
    const gegeten = parsed([
      ["Ze", "ze", "PRON", "Person=3|PronType=Prs", "nsubj", 2],
      ["hebben", "hebben", "AUX", "Number=Plur|Tense=Pres|VerbForm=Fin", "aux", 2],
      ["gegeten", "eten", "VERB", "VerbForm=Part", "ROOT", 2],
    ]);
    expect(contextGloss(gegeten[0]!, gegeten)).toEqual({ fixed: "they", notTheCard: false });
  });

  it("leaves an object 'ze' to its card ('Ik zie ze niet.')", () => {
    const t = parsed([
      ["Ik", "ik", "PRON", "Case=Nom|Person=1|PronType=Prs", "nsubj", 1],
      ["zie", "zien", "VERB", "Number=Sing|Tense=Pres|VerbForm=Fin", "ROOT", 1],
      ["ze", "ze", "PRON", "Person=3|PronType=Prs", "obj", 1],
    ]);
    expect(contextGloss(t[2]!, t)).toEqual({ notTheCard: false });
  });
});

describe("contextGloss: het as a pronoun", () => {
  it("is 'it', as the subject and as the object ('Het regent.', 'Ik weet het.', '’t Is koud.')", () => {
    const t = sentence([
      ["Het", "het", "PRON", "Person=3|PronType=Prs"],
      ["'t", "het", "PRON", "Person=3|PronType=Prs"],
      ["’t", "het", "PRON", "Person=3|PronType=Prs"],
    ]);
    for (const het of t) expect(contextGloss(het)).toEqual({ fixed: "it", notTheCard: false });
  });

  it("is 'it' in a fixed phrase too ('Hoe gaat het?')", () => {
    const t = parsed([
      ["Hoe", "hoe", "ADV", "", "advmod", 1],
      ["gaat", "gaan", "VERB", "Number=Sing|Tense=Pres|VerbForm=Fin", "ROOT", 1],
      ["het", "het", "PRON", "Person=3|PronType=Prs", "nsubj", 1],
    ]);
    expect(t.map((x) => contextGloss(x, t).fixed)).toEqual([undefined, undefined, "it"]);
  });

  it("leaves the article to its card ('het huis', ''t huis')", () => {
    const t = sentence([
      ["het", "het", "DET", "Definite=Def"],
      ["'t", "het", "DET", "Definite=Def"],
    ]);
    for (const het of t) expect(contextGloss(het)).toEqual({ notTheCard: false });
  });
});

describe("usualMeaning", () => {
  it("a card of another part of speech does not stand for the word ('alle mannen': all, not already)", () => {
    // The card "al" is the adverb ("Ben je al thuis?"); "alle" here is the determiner.
    expect(usualMeaning("already", ["all, all of"], ["already", "yet", "even if"])).toBe(
      "all, all of",
    );
    // The card "weg" is the noun; "Dat moet weg" has the adverb.
    expect(
      usualMeaning("way, road", ["away", "gone, disappeared"], ["way, road", "manner, way"]),
    ).toBe("away");
  });

  it("keeps a card in its own wording, or one the dictionary does not know", () => {
    const roepen = ["to cry, shout", "to call, summon, invite etc."];
    expect(usualMeaning("to call out, shout", roepen, ["plural of roep"])).toBe(
      "to call out, shout",
    );
    expect(usualMeaning("to watch", ["to look, to see"], ["view"])).toBe("to watch");
  });

  it("keeps the card when the dictionary has nothing for this part of speech", () => {
    expect(usualMeaning("she", [], ["she (a female)"])).toBe("she");
    expect(usualMeaning(undefined, ["all, all of"], [])).toBe("all, all of");
  });
});

describe("withoutArticle", () => {
  it("drops a leading a/an/the, keeps the rest", () => {
    expect(withoutArticle("a garden, yard")).toBe("garden, yard");
    expect(withoutArticle("an apple")).toBe("apple");
    expect(withoutArticle("the")).toBe("the");
    expect(withoutArticle("garden")).toBe("garden");
  });

  it.each(["a few (een paar)", "a lot, bunch", "a little", "the same", "the one", "the past"])(
    "keeps it where it is part of the meaning: %s",
    (gloss) => {
      expect(withoutArticle(gloss)).toBe(gloss);
      expect(oneMeaning(gloss)).toBe(gloss.replace(/[ ,]*[(,].*/, ""));
    },
  );
});

/** Real alignments from the language server (nl→en, 24 Nov 2026). */
describe("meaningInSentence", () => {
  const pick = (
    pos: string,
    usual: string | undefined,
    meanings: string[],
    text: string,
    confidence: number,
    translation: string,
  ) => meaningInSentence({ pos, usual, meanings, aligned: { text, confidence }, translation });

  it("shows the usual meaning as the sentence says it (to walk → walks, child, kid → kids)", () => {
    expect(
      pick("VERB", "to walk", ["to walk"], "walks", 0.24, "Every morning he walks his dog."),
    ).toEqual({ text: "walks", inSentence: false });
    expect(
      pick("NOUN", "child, kid", ["child, kid"], "kids", 0.36, "The kids come by a lot."),
    ).toEqual({ text: "kids", inSentence: false });
    expect(
      pick("VERB", "to say, to tell", ["to say, to tell"], "says", 0.4, '"Well," says the mayor.'),
    ).toEqual({ text: "says", inSentence: false });
  });

  it("one meaning for the page, never a list", () => {
    expect(oneMeaning("child, kid")).toBe("child");
    expect(oneMeaning("to say, to tell")).toBe("to say");
    expect(oneMeaning("the house")).toBe("house");
  });

  it("picks the meaning the sentence uses among the word's own ('bank': couch, not bank)", () => {
    expect(
      pick("NOUN", "bank", ["bank", "sofa, couch", "bench"], "couch", 0.26, "That's a good couch."),
    ).toEqual({ text: "couch", inSentence: false });
  });

  it("shows the sentence's English when the usual meaning is not in it ('vroeger': old days)", () => {
    expect(
      pick("ADV", "early", ["early", "earlier"], "old days", 0.24, "a story about the old days."),
    ).toEqual({ text: "old days", inSentence: true });
    expect(
      pick("ADJ", "whole", ["whole", "complete, full"], "lots", 0.31, "He's got lots of flowers."),
    ).toEqual({ text: "lots", inSentence: true });
  });

  it("a weak alignment does not replace a meaning the sentence agrees with", () => {
    // "woont" was aligned to "She" (0.18), but "living" is in the translation.
    expect(
      pick("VERB", "to live", ["to live"], "She", 0.18, "She's been living on our street."),
    ).toBeNull();
  });

  it("a sure alignment wins ('bankje' without a dictionary meaning of its own: bench)", () => {
    expect(
      pick("NOUN", "sofa", ["sofa"], "bench", 0.98, "he sits on a bench outside his house"),
    ).toEqual({ text: "bench", inSentence: true });
  });

  it("leaves grammar words to the grammar ('zijn' as a verb is not decided here)", () => {
    expect(pick("AUX", "to be", ["to be"], "is", 0.9, "That is good.")).toBeNull();
    expect(pick("PRON", "us", ["us"], "our", 0.9, "our street")).toBeNull();
  });

  it("a separable verb keeps its meaning; the sentence's English loses a capital", () => {
    expect(
      meaningInSentence({
        pos: "VERB",
        usual: "to pass by",
        meanings: ["to pass by"],
        aligned: { text: "often come", confidence: 0.57 },
        translation: "The kids often come by.",
        separable: true,
      }),
    ).toBeNull();
    expect(pick("NOUN", "kid", ["kid"], "Children", 0.9, "Children play.")).toEqual({
      text: "children",
      inSentence: true,
    });
  });
});

describe("senseInSentence", () => {
  const houden = [
    "to keep, preserve",
    "to keep, to care for",
    "to hold, to be engaged in",
    "to hold, to have, to organise (an event)",
    "to love; to like",
  ];
  const opgeven = ["to give up, relinquish", "to report, state, indicate (e.g. data in a form)"];

  it("finds the meaning an inflected English word belongs to", () => {
    expect(senseInSentence("loved", houden)).toBe("to love; to like");
    expect(senseInSentence("give up", opgeven)).toBe("to give up, relinquish");
  });

  it("takes the first when two meanings match", () => {
    expect(senseInSentence("hold", houden)).toBe("to hold, to be engaged in");
  });

  it("still matches a one-word meaning, and none when the sentence says something else", () => {
    expect(senseInSentence("garden", ["garden", "yard"])).toBe("garden");
    expect(senseInSentence("barn", ["scourer", "garden"])).toBeNull();
    expect(senseInSentence("to be", ["to be", "to exist"])).toBe("to be");
  });

  it("prefers a meaning that is exactly the English over one that only contains it", () => {
    expect(senseInSentence("like", ["to be like, resemble", "to like"])).toBe("to like");
    expect(senseInSentence("go", ["to ask for a go at it", "to go"])).toBe("to go");
    expect(senseInSentence("get", ["to receive and keep", "to get"])).toBe("to get");
  });

  it("gives none for words that carry no meaning, short stems, and other words", () => {
    const senses = ["to be", "to be like, resemble", "a thing to do in it", "to love"];
    for (const w of ["to", "the", "a", "be", "it", "do", "in"])
      expect(senseInSentence(w, senses)).toBeNull();
    expect(senseInSentence("lovely", senses)).toBeNull();
    expect(senseInSentence("go", ["to ask for something to go with"])).toBeNull();
  });
});

describe("separableInSentence", () => {
  const UP = ["to go up, ascend", "to be a candidate, to make an attempt"];

  it("is the pair's English when it is none of the verb's meanings", () => {
    expect(
      separableInSentence({
        meanings: UP,
        aligned: { text: "go out into", confidence: 0.72 },
        translation: "I go out into the street.",
      }),
    ).toBe("go out into");
  });

  it("is nothing for one word: that is often the half the pairing saw", () => {
    for (const text of ["at", "went", "just come", "is taking"])
      expect(
        separableInSentence({
          meanings: ["to look at, to look in the eye"],
          aligned: { text, confidence: 0.9 },
          translation: "We watch each other.",
        }),
      ).toBeNull();
  });

  it("is nothing when the pair or the sentence says one of the meanings", () => {
    expect(
      separableInSentence({
        meanings: ["to give up, relinquish"],
        aligned: { text: "give up", confidence: 0.9 },
        translation: "He does not give up.",
      }),
    ).toBeNull();
    expect(
      separableInSentence({
        meanings: ["to look at, to look in the eye"],
        aligned: { text: "now looks at", confidence: 0.73 },
        translation: "The woman now looks at him.",
      }),
    ).toBeNull();
  });

  it("is nothing when the pairing is not sure, or there is no pair", () => {
    const translation = "I go out into the street.";
    expect(
      separableInSentence({
        meanings: UP,
        aligned: { text: "go out into", confidence: 0.45 },
        translation,
      }),
    ).toBeNull();
    expect(separableInSentence({ meanings: UP, aligned: undefined, translation })).toBeNull();
  });
});
