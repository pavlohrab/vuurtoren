import { describe, expect, it } from "vitest";
import { pairText, withoutSmallWords } from "./pairText.js";

/** The English words of the token pattern the server and the app share. */
function tokens(english: string) {
  return [...english.matchAll(/[\p{L}\p{N}]+|['’][\p{L}\p{N}]+|[^\p{L}\p{N}\s]/gu)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    text: m[0],
  }));
}

/** What a pair with these pieces of `english` (each the first one after the one before) says. */
function said(english: string, pieces: string[], pos = "VERB", lemma = "") {
  const all = tokens(english);
  let from = 0;
  const en = pieces.map((p) => {
    const n = all.findIndex((t, k) => k >= from && t.text === p);
    expect(n, `${p} in ${english}`).toBeGreaterThanOrEqual(0);
    from = n + 1;
    return n;
  });
  return pairText(english, all, en, { pos, lemma });
}

describe("pairText: words written as one", () => {
  it("shows a contraction as it is written", () => {
    expect(said("He doesn't come.", ["doesn", "'t"], "ADV")).toBe("doesn't");
    expect(said("He doesn’t come.", ["doesn", "’t"], "ADV")).toBe("doesn’t");
    expect(said("At four o'clock.", ["o", "'clock"], "NOUN")).toBe("o'clock");
    expect(said("the teacher's voice", ["teacher", "'s", "voice"], "NOUN")).toBe("teacher's voice");
  });

  it("a piece of a contraction is no meaning", () => {
    expect(said("He doesn't come.", ["'t"], "ADV")).toBeUndefined();
    expect(said("He doesn't come.", ["doesn"], "ADV")).toBeUndefined();
    expect(said("It won't hold.", ["won"])).toBeUndefined();
    expect(said("That's from the cold.", ["'s"])).toBeUndefined();
    expect(said("At four o'clock.", ["o"], "NOUN")).toBeUndefined();
    expect(said("At four o'clock.", ["'clock"], "NOUN")).toBeUndefined();
  });

  it("leaves the piece out and keeps the whole words", () => {
    expect(said("I'm looking for my cat.", ["'m", "looking", "for"])).toBe("looking for");
    expect(said("I don't feel well.", ["don", "feel"])).toBe("feel");
    expect(said("the man's house", ["'s", "house"], "NOUN")).toBe("house");
    expect(said("He takes his father's hand.", ["takes", "'s"])).toBe("takes");
  });

  it("the word a contraction is made with is a word of its own", () => {
    expect(said("I can't do that.", ["can"])).toBe("can");
    expect(said("That's Bram.", ["That"], "PRON")).toBe("That");
  });

  it("a word after an opening quote is a whole word, without the quote", () => {
    expect(said("'Come here,' he says.", ["'Come"])).toBe("Come");
  });

  it("keeps the hyphen of a word written with one", () => {
    expect(said("her brother-in-law Henk", ["brother", "in", "law"], "NOUN")).toBe(
      "brother-in-law",
    );
  });
});

describe("pairText: words that are not next to each other", () => {
  it("is no meaning when they do not belong together", () => {
    expect(said("Peter lives at number three.", ["Peter", "number"], "NOUN")).toBeUndefined();
    expect(said("He gets his food at my place.", ["his", "food", "place"], "VERB")).toBeUndefined();
    expect(said("He saw nothing either.", ["saw", "either"], "ADV")).toBeUndefined();
  });

  it("keeps a verb and its particle", () => {
    expect(said("She gives it up.", ["gives", "up"])).toBe("gives up");
    expect(said("The wind pushed them back.", ["pushed", "back"])).toBe("pushed back");
    expect(said("He sees the man again.", ["sees", "again"])).toBe("sees again");
    expect(said("He wants to pick the seal up.", ["pick", "the", "up"])).toBe("pick up");
    expect(said("The light goes up.", ["light", "up"], "NOUN")).toBeUndefined();
  });

  it("leaves out a small word that stands apart", () => {
    expect(said("He does not know her.", ["does", "know"])).toBe("know");
    expect(said("He does not want to sleep.", ["does", "want", "to"])).toBe("want to");
    expect(said('"Look!" the mayor calls.', ["the", "calls"])).toBe("calls");
    expect(said("He was a man now.", ["a", "now"], "ADV")).toBe("now");
    expect(said("It chased the tiger away.", ["the", "away"], "ADV")).toBe("away");
  });

  it("does not leave out an auxiliary that is the English of the Dutch verb", () => {
    expect(said("She does not have a car.", ["does", "have"], "VERB", "hebben")).toBe("have");
    expect(said("The king has nothing on.", ["has", "on"], "VERB", "aanhebben")).toBe("has on");
    expect(said("The man next door is here.", ["The", "is"], "AUX", "zijn")).toBe("is");
    expect(said("She does not switch it off.", ["does", "switch", "off"], "VERB", "uitdoen")).toBe(
      "switch off",
    );
    expect(said("He was slowly becoming rich.", ["was", "becoming"], "VERB", "worden")).toBe(
      "becoming",
    );
    const line = "Would you take these letters?";
    expect(said(line, ["Would", "take"], "VERB", "willen")).toBeUndefined();
    expect(said(line, ["Would", "take"], "VERB", "nemen")).toBe("take");
    expect(said("He does not want to.", ["does", "want", "to"], "VERB", "willen")).toBe("want to");
  });

  it("keeps a verb and its object when one word stands between them", () => {
    expect(said("I ring the doorbells.", ["ring", "doorbells"])).toBe("ring the doorbells");
    expect(said("Sit on the back of the bike.", ["back", "bike"], "NOUN")).toBeUndefined();
    expect(said("Do not make such a fuss.", ["make", "a", "fuss"])).toBe("make a fuss");
    expect(said("She gives him a hand.", ["gives", "a", "hand"])).toBe("gives a hand");
    expect(said("He saw two men and a dog.", ["saw", "a", "dog"])).toBeUndefined();
    expect(said("a very old, a big one", ["old", "a", "big"], "ADJ")).toBeUndefined();
  });

  it("says a word once when it was paired with it twice", () => {
    expect(said("They tell it, and they tell it again.", ["tell", "tell"])).toBe("tell");
    expect(said("the cat of the street", ["the", "the"], "DET", "de")).toBe("the");
  });

  it("keeps the negation of a word that is not a verb", () => {
    expect(said("He was not afraid of anything.", ["not", "anything"], "ADV")).toBeUndefined();
    expect(said("I don't want a dream.", ["'t", "a"], "DET", "geen")).toBeUndefined();
    expect(said("She doesn't do anything.", ["'t", "anything"], "PRON")).toBeUndefined();
  });

  it("leaves out nothing for a pronoun or an article: its English is a small word itself", () => {
    expect(said("The sun could do nothing to him.", ["nothing", "him"], "PRON")).toBeUndefined();
    expect(said("She cycles into the big town.", ["the", "town"], "DET", "de")).toBeUndefined();
  });

  it("small words alone are no meaning when they stand apart", () => {
    expect(said("There is still a lot on it.", ["is", "it"])).toBeUndefined();
    expect(said("Three women in white were there.", ["in", "were"])).toBeUndefined();
  });
});

describe("pairText: words next to each other", () => {
  it("are shown as they are", () => {
    expect(said("I go out into the street.", ["go", "out", "into"])).toBe("go out into");
    expect(said("He is here.", ["is"])).toBe("is");
    expect(
      pairText("He is here.", tokens("He is here."), [], { pos: "VERB", lemma: "" }),
    ).toBeUndefined();
    expect(
      pairText("He is here.", tokens("He is here."), [9], { pos: "VERB", lemma: "" }),
    ).toBeUndefined();
  });
});

describe("pairText: an auxiliary alone", () => {
  it("is no meaning of another verb", () => {
    expect(said("I am worried.", ["am"], "VERB", "maken")).toBeUndefined();
    expect(said("The rope was too tight.", ["was"], "VERB", "zitten")).toBeUndefined();
    expect(said("He has only lived here for a year.", ["has"], "VERB", "wonen")).toBeUndefined();
    expect(said("It will be there.", ["will", "be"], "VERB", "liggen")).toBeUndefined();
    expect(said("He isn't there.", ["isn", "'t"], "VERB", "liggen")).toBeUndefined();
    expect(said("He was right.", ["was"], "VERB", "hebben")).toBeUndefined();
  });

  it("is the meaning of the verb it is the English of", () => {
    expect(said("There was a king.", ["was"], "VERB", "zijn")).toBe("was");
    expect(said("He has no money.", ["has"], "VERB", "hebben")).toBe("has");
    expect(said("Everyone did it.", ["did"], "VERB", "doen")).toBe("did");
    expect(said("She could swim.", ["could"], "VERB", "kunnen")).toBe("could");
    expect(said("I will never be poor.", ["be"], "VERB", "worden")).toBe("be");
    expect(said("It will be cold.", ["will", "be"], "VERB", "worden")).toBe("will be");
  });

  it("is 'have' for a verb whose English is made with it ('have to', 'had it built')", () => {
    expect(said("You don't have to come.", ["don", "have"], "VERB", "hoeven")).toBe("have");
    expect(said("You have to come.", ["have"], "VERB", "moeten")).toBe("have");
    expect(said("He had a fence built.", ["had"], "VERB", "laten")).toBe("had");
    expect(said("He did it.", ["did"], "VERB", "laten")).toBeUndefined();
  });

  it("is the modal that 'gaan', 'horen' and 'dienen' are said with", () => {
    expect(said("I will cook.", ["will"], "VERB", "gaan")).toBe("will");
    expect(said("You should be quiet.", ["should"], "VERB", "horen")).toBe("should");
    expect(said("You must report it.", ["must"], "VERB", "dienen")).toBe("must");
    expect(said("He is outside.", ["is"], "VERB", "gaan")).toBeUndefined();
  });

  it("is also 'can't', 'won't', 'shan't' and 'cannot'", () => {
    expect(said("He can't sleep.", ["can", "'t"], "VERB", "slapen")).toBeUndefined();
    expect(said("He won't sleep.", ["won", "'t"], "VERB", "slapen")).toBeUndefined();
    expect(said("I shan't sleep.", ["shan", "'t"], "VERB", "slapen")).toBeUndefined();
    expect(said("He cannot sleep.", ["cannot"], "VERB", "slapen")).toBeUndefined();
    expect(said("He can't sleep.", ["can", "'t"], "VERB", "kunnen")).toBe("can't");
    expect(said("He won't sleep.", ["won", "'t"], "VERB", "willen")).toBe("won't");
    expect(said("He cannot sleep.", ["cannot"], "VERB", "kunnen")).toBe("cannot");
  });

  it("stays for a Dutch auxiliary, and with a word that says more", () => {
    expect(said("He has gone home.", ["has"], "AUX", "zijn")).toBe("has");
    expect(said("Sam is lying in bed.", ["is", "lying"], "VERB", "liggen")).toBe("is lying");
  });
});

describe("withoutSmallWords", () => {
  it("cuts the small words at both ends", () => {
    expect(withoutSmallWords("just come")).toBe("come");
    expect(withoutSmallWords("is taking")).toBe("taking");
    expect(withoutSmallWords("went with her")).toBe("went with");
    expect(withoutSmallWords("put the kettle on")).toBe("put the kettle on");
    expect(withoutSmallWords("to be")).toBe("");
  });
});
