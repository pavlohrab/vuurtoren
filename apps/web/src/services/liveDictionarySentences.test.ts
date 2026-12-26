import type { VuurtorenRepository } from "@app/db";
import type { AlignedText, NlpClient, Translation } from "@app/nlp-client";
import { describe, expect, it, vi } from "vitest";
import { createLiveDictionary } from "./liveDictionary.js";

function setup(server: {
  translate?: (texts: string[]) => Promise<Translation[]>;
  align?: (
    items: { text: string; spans: [number, number][]; translation?: string }[],
  ) => Promise<AlignedText[]>;
}) {
  const translate = vi.fn(server.translate ?? (async () => []));
  const align = vi.fn(server.align ?? (async () => []));
  const dictionary = createLiveDictionary({
    repo: {} as VuurtorenRepository,
    lang: async () => "nl",
    nlp: async () => ({ translate, align }) as unknown as NlpClient,
  });
  return { dictionary, translate, align };
}

describe("sentence translations in the session", () => {
  it("a rejected sentence is not kept and is asked again", async () => {
    const answers = ["", "A house."];
    const { dictionary, translate } = setup({
      translate: async (texts) => texts.map((text) => ({ text, translation: answers.shift()! })),
    });
    expect((await dictionary.translateSentences(["Een huis."])).has("Een huis.")).toBe(false);
    expect((await dictionary.translateSentences(["Een huis."])).get("Een huis.")).toBe("A house.");
    expect(translate).toHaveBeenCalledTimes(2);
  });

  it("align does not cache empty English", async () => {
    const { dictionary, translate } = setup({
      align: async (items) => items.map(({ text }) => ({ text, translation: "", words: [] })),
      translate: async (texts) => texts.map((text) => ({ text, translation: "A house." })),
    });
    await dictionary.alignWords([{ sentence: "Een huis.", start: 4, end: 8 }]);
    expect((await dictionary.translateSentences(["Een huis."])).get("Een huis.")).toBe("A house.");
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("align asks the words of a rejected sentence again", async () => {
    const { dictionary, align } = setup({
      align: async (items) =>
        items.map(({ text }) => ({
          text,
          translation: "",
          words: [{ start: 4, end: 8, text: "", confidence: 0 }],
        })),
    });
    const word = { sentence: "Een huis.", start: 4, end: 8 };
    await dictionary.alignWords([word]);
    await dictionary.alignWords([word]);
    expect(align).toHaveBeenCalledTimes(2);
  });

  it("stored English replaces the session's", async () => {
    const sentence = "De zeerotsen.";
    const { dictionary, translate, align } = setup({
      translate: async (texts) => texts.map((text) => ({ text, translation: "The searocks." })),
    });
    expect((await dictionary.translateSentences([sentence])).get(sentence)).toBe("The searocks.");
    dictionary.seedSentences([
      {
        sentence,
        english: "The sea rocks.",
        words: [{ start: 3, end: 12, text: "sea rocks", confidence: 0.9 }],
      },
    ]);
    expect((await dictionary.translateSentences([sentence])).get(sentence)).toBe("The sea rocks.");
    expect(translate).toHaveBeenCalledTimes(1);
    const word = { sentence, start: 3, end: 12 };
    const aligned = await dictionary.alignWords([word]);
    expect(aligned.get(dictionary.alignKey(word))?.text).toBe("sea rocks");
    expect(align).not.toHaveBeenCalled();
  });

  it("stored word meanings replace the session's", async () => {
    const sentence = "De zeerotsen.";
    const { dictionary } = setup({
      align: async (items) =>
        items.map(({ text }) => ({
          text,
          translation: "The searocks.",
          words: [{ start: 3, end: 12, text: "searocks", confidence: 0.9 }],
        })),
    });
    const word = { sentence, start: 3, end: 12 };
    expect((await dictionary.alignWords([word])).get(dictionary.alignKey(word))?.text).toBe(
      "searocks",
    );
    dictionary.seedSentences([
      {
        sentence,
        english: "The sea rocks.",
        words: [{ start: 3, end: 12, text: "sea rocks", confidence: 0.9 }],
      },
    ]);
    expect((await dictionary.alignWords([word])).get(dictionary.alignKey(word))?.text).toBe(
      "sea rocks",
    );
  });

  it("a sentence rejected twice is not asked a third time", async () => {
    const { dictionary, translate } = setup({
      translate: async (texts) => texts.map((text) => ({ text, translation: "" })),
    });
    for (let i = 0; i < 3; i++) await dictionary.translateSentences(["Een huis."]);
    expect(translate).toHaveBeenCalledTimes(2);
  });

  it("empty answers from align and translate count together", async () => {
    const { dictionary, translate, align } = setup({
      align: async (items) => items.map(({ text }) => ({ text, translation: "", words: [] })),
      translate: async (texts) => texts.map((text) => ({ text, translation: "" })),
    });
    const word = { sentence: "Een huis.", start: 4, end: 8 };
    await dictionary.alignWords([word]);
    await dictionary.translateSentences(["Een huis."]);
    await dictionary.alignWords([word]);
    await dictionary.translateSentences(["Een huis."]);
    expect(align).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("a word missing from the stored alignment is read off the stored English", async () => {
    const sentence = "De zeerotsen waren hoog.";
    const { dictionary, align } = setup({
      align: async (items) =>
        items.map(({ text, translation }) => ({
          text,
          translation: translation ?? "The searocks were high.",
          ...(translation ? { source: "given" as const } : {}),
          words: [{ start: 13, end: 18, text: "were", confidence: 0.9 }],
        })),
    });
    dictionary.seedSentences([
      {
        sentence,
        english: "The sea rocks were high.",
        words: [{ start: 3, end: 12, text: "sea rocks", confidence: 0.9 }],
      },
    ]);
    const word = { sentence, start: 13, end: 18 };
    const aligned = await dictionary.alignWords([word]);
    expect(align.mock.calls[0]![0]).toEqual([
      { text: sentence, spans: [[13, 18]], translation: "The sea rocks were high." },
    ]);
    expect(aligned.get(dictionary.alignKey(word))?.text).toBe("were");
    expect((await dictionary.translateSentences([sentence])).get(sentence)).toBe(
      "The sea rocks were high.",
    );
  });

  it("an older server's own English does not replace the stored English or give words", async () => {
    const sentence = "De zeerotsen waren hoog.";
    const { dictionary } = setup({
      // An older server ignores `translation`: its own English, no `source`.
      align: async (items) =>
        items.map(({ text }) => ({
          text,
          translation: "The searocks were high.",
          words: [{ start: 13, end: 18, text: "were", confidence: 0.9 }],
        })),
    });
    dictionary.seedSentences([{ sentence, english: "The sea rocks were high.", words: [] }]);
    const word = { sentence, start: 13, end: 18 };
    expect((await dictionary.alignWords([word])).has(dictionary.alignKey(word))).toBe(false);
    expect((await dictionary.translateSentences([sentence])).get(sentence)).toBe(
      "The sea rocks were high.",
    );
  });

  it("an older server's words are kept when its English is the stored English", async () => {
    const sentence = "De zeerotsen waren hoog.";
    const { dictionary } = setup({
      align: async (items) =>
        items.map(({ text }) => ({
          text,
          translation: "The sea rocks were high.",
          words: [{ start: 13, end: 18, text: "were", confidence: 0.9 }],
        })),
    });
    dictionary.seedSentences([{ sentence, english: "The sea rocks were high.", words: [] }]);
    const word = { sentence, start: 13, end: 18 };
    expect((await dictionary.alignWords([word])).get(dictionary.alignKey(word))?.text).toBe("were");
  });

  // Recorded from our server: it reads "woont" off its own new English as "She lives", and off the
  // same English given to it as "lives", which is what a text's extras hold.
  describe("a word tapped before the text's extras are there", () => {
    const sentence = "Ze woont in Utrecht.";
    const english = "She lives in Utrecht.";
    const word = { sentence, start: 3, end: 8 };
    const server = async (
      items: { text: string; spans: [number, number][]; translation?: string }[],
    ): Promise<AlignedText[]> =>
      items.map(({ text, translation }) => ({
        text,
        translation: english,
        source: translation ? "given" : "mt",
        words: [
          translation
            ? { start: 3, end: 8, text: "lives", confidence: 0.991 }
            : { start: 3, end: 8, text: "She lives", confidence: 0.766 },
        ],
      }));
    const extras = (text: string) => [
      { sentence, english, words: [{ start: 3, end: 8, text, confidence: 0.991 }] },
    ];
    const said = async (d: ReturnType<typeof setup>["dictionary"]) =>
      (await d.alignWords([word])).get(d.alignKey(word))?.text;

    it("gets the English that the extras give it, whichever comes first", async () => {
      const before = setup({ align: server });
      expect(await said(before.dictionary)).toBe("lives");
      before.dictionary.seedSentences(extras("lives"));
      expect(await said(before.dictionary)).toBe("lives");

      const after = setup({ align: server });
      after.dictionary.seedSentences(extras("lives"));
      expect(await said(after.dictionary)).toBe("lives");
      expect(after.align).not.toHaveBeenCalled();
    });

    it("a second question that fails leaves the first answer for that tap, and it is not kept", async () => {
      let fails = true;
      const { dictionary, align } = setup({
        align: async (items) => {
          if (items[0]!.translation && fails) throw new Error("away");
          return server(items);
        },
      });
      expect(await said(dictionary)).toBe("She lives");
      expect(align).toHaveBeenCalledTimes(2);
      fails = false;
      expect(await said(dictionary)).toBe("lives");
      expect(align).toHaveBeenCalledTimes(3);
    });

    it("keeps the extras' English when they come while the server answers", async () => {
      let answer: (() => void) | undefined;
      const { dictionary } = setup({
        align: async (items) => {
          await new Promise<void>((done) => (answer = done));
          return server(items);
        },
      });
      const asked = said(dictionary);
      await vi.waitFor(() => expect(answer).toBeDefined());
      dictionary.seedSentences(extras("resides"));
      answer!();
      expect(await asked).toBe("resides");
      expect(await said(dictionary)).toBe("resides");
    });
  });
});
