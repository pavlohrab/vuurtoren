import { describe, expect, it } from "vitest";
import { type ExampleSentence, rankSentences } from "@app/core";
import { markVariety, rememberSentence } from "./sentenceVariety.js";

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const s = (text: string): ExampleSentence => ({
  text,
  target: [0, 2],
  source: "tatoeba",
});

describe("sentence variety", () => {
  const a = "Ik fiets elke dag naar mijn werk.";
  const b = "De fiets staat al jaren in de schuur.";

  it("after a right answer without help, another sentence comes first", () => {
    const storage = memStorage();
    const words = [{ key: "fiets", sentences: [s(a), s(b)] }];
    expect(rankSentences(words[0]!.sentences)[0]!.text).toBe(a);
    rememberSentence(storage, "nl", "fiets", a, true, "good");
    markVariety(storage, "nl", words);
    expect(rankSentences(words[0]!.sentences)[0]!.text).toBe(b);
  });

  it("after a miss or a hint, the familiar sentence comes back", () => {
    const storage = memStorage();
    const words = [{ key: "fiets", sentences: [s(a), s(b)] }];
    rememberSentence(storage, "nl", "fiets", b, false, "again");
    markVariety(storage, "nl", words);
    expect(rankSentences(words[0]!.sentences)[0]!.text).toBe(b);
    // A hint (grade "hard") is not unaided: still the familiar one.
    rememberSentence(storage, "nl", "fiets", b, true, "hard");
    markVariety(storage, "nl", words);
    expect(rankSentences(words[0]!.sentences)[0]!.text).toBe(b);
  });

  it("a word without memory keeps its usual order", () => {
    const words = [{ key: "tuin", sentences: [s(a), s(b)] }];
    markVariety(memStorage(), "nl", words);
    expect(words[0]!.sentences.every((x) => x.variety === undefined)).toBe(true);
  });
});
