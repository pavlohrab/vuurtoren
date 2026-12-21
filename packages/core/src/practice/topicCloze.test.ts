import { describe, expect, it } from "vitest";
import adverbsPage from "../../../content/grammar/nl/adverbs.md?raw";
import datesPage from "../../../content/grammar/nl/dates-and-time.md?raw";
import indefinitePage from "../../../content/grammar/nl/indefinite-pronouns.md?raw";
import modalParticlesPage from "../../../content/grammar/nl/modal-particles.md?raw";
import numbersPage from "../../../content/grammar/nl/numbers.md?raw";
import prepositionsPage from "../../../content/grammar/nl/prepositions.md?raw";
import { createRng } from "./rng.js";
import type { TopicSentence } from "./topic.js";
import { TOPIC_CLOZE_FAMILIES, topicCloze, type ClozeFamily } from "./topicCloze.js";

const PREPOSITIONS = TOPIC_CLOZE_FAMILIES["prepositions"]!;

/** A topic sentence marking the first `mark` in `text`. */
const hit = (text: string, mark: string, translation?: string): TopicSentence => {
  const at = text.indexOf(mark);
  const s: TopicSentence = {
    text,
    marks: [[at, at + mark.length]],
    source: "text",
    key: mark.toLowerCase(),
    note: `«${mark}» links it to the rest of the sentence.`,
  };
  if (translation) s.translation = translation;
  return s;
};

const wrongOnes = (choices: readonly string[] | undefined, answer: string) =>
  (choices ?? []).filter((c) => c !== answer);

describe("topicCloze", () => {
  it("blanks the marked preposition and shows the English", () => {
    const s = hit("De sleutels liggen op tafel.", "op", "The keys are on the table.");
    const ex = topicCloze(s, PREPOSITIONS, createRng(1));
    expect(ex).toMatchObject({
      kind: "topic-cloze",
      skill: "recognition",
      key: "op",
      instruction: "Choose the missing word",
      prompt: {
        text: "De sleutels liggen ____ tafel.",
        sentence: "De sleutels liggen op tafel.",
        blank: [19, 21],
        translation: "The keys are on the table.",
      },
      answer: "op",
      explanation: "«op» links it to the rest of the sentence.",
    });
    expect(ex!.choices).toHaveLength(4);
    expect(ex!.choices).toContain("op");
  });

  it("keys a dates hit that starts with «om» by its blanked word", () => {
    const text = "Ik kom om drie uur.";
    const s: TopicSentence = {
      text,
      translation: "I come at three o'clock.",
      marks: [
        [7, 9],
        [10, 14],
        [15, 18],
      ],
      source: "tatoeba",
      key: "om",
    };
    const ex = topicCloze(s, TOPIC_CLOZE_FAMILIES["dates-and-time"]!, createRng(1));
    expect(ex).toMatchObject({ key: "drie", answer: "drie" });
    expect(ex!.id).toMatch(/^topic-cloze:drie:/);
  });

  it("keys a blank at the start of the sentence in lower case", () => {
    const s = hit("Zondag kom ik.", "Zondag", "I am coming on Sunday.");
    s.key = "op";
    const ex = topicCloze(s, TOPIC_CLOZE_FAMILIES["dates-and-time"]!, createRng(1));
    expect(ex).toMatchObject({ key: "zondag", answer: "Zondag" });
  });

  it("machine-made English gives no item", () => {
    const s = hit("De sleutels liggen op tafel.", "op", "The keys are on the table.");
    s.machineEnglish = true;
    expect(topicCloze(s, PREPOSITIONS, createRng(1))).toBe(null);
  });

  it("no English, no item", () => {
    expect(topicCloze(hit("De sleutels liggen op tafel.", "op"), PREPOSITIONS, createRng(1))).toBe(
      null,
    );
  });

  it("choices never share a group with the answer", () => {
    for (const [topic, family] of Object.entries(TOPIC_CLOZE_FAMILIES)) {
      for (const cls of family.classes) {
        for (const group of cls) {
          for (const w of group) {
            const text = `Zeg ${w} nu.`;
            for (const seed of [1, 2, 3]) {
              const ex = topicCloze(hit(text, w, "Say it now."), family, createRng(seed));
              expect(ex, `${topic}: ${w}`).not.toBe(null);
              const wrong = wrongOnes(ex!.choices, w);
              expect(wrong.length, `${topic}: ${w}`).toBeGreaterThanOrEqual(2);
              const inClass = cls.flat();
              const sameGroup = cls.filter((g) => g.includes(w)).flat();
              for (const d of wrong) {
                expect(inClass, `${topic}: ${w} -> ${d}`).toContain(d);
                expect(sameGroup, `${topic}: ${w} -> ${d}`).not.toContain(d);
              }
            }
          }
        }
      }
    }
    // Prepositions that share a meaning are never offered against each other.
    const samePrepositions: [string, string][] = [
      ["onder", "tijdens"], // during
      ["boven", "over"], // above, over
    ];
    for (const [a, b] of samePrepositions) {
      for (const [w, other] of [
        [a, b],
        [b, a],
      ] as const) {
        for (let seed = 1; seed <= 40; seed++) {
          const ex = topicCloze(
            hit(`Zeg ${w} nu.`, w, "Say it now."),
            PREPOSITIONS,
            createRng(seed),
          );
          expect(wrongOnes(ex!.choices, w), `${w} seed ${seed}`).not.toContain(other);
        }
      }
    }
  });

  it("blanks the mark after an emoji", () => {
    const text = "😀 Ik woon in Gent.";
    const s: TopicSentence = {
      text,
      translation: "I live in Ghent.",
      marks: [[11, 13]],
      source: "text",
      key: "in",
    };
    const ex = topicCloze(s, PREPOSITIONS, createRng(1));
    expect(ex?.prompt.blank).toEqual([11, 13]);
    expect(ex?.prompt.text).toBe("😀 Ik woon ____ Gent.");
    expect(ex?.answer).toBe("in");
  });

  it("a mark with a digit gives no item", () => {
    const family: ClozeFamily = { classes: [[["3"], ["4"], ["5"]]] };
    const s = hit("Het is 3 uur.", "3", "It is three o'clock.");
    expect(topicCloze(s, family, createRng(1))).toBe(null);
  });

  it("a word that occurs twice gives no item", () => {
    const s = hit("Ik zit in de kamer in Gent.", "in", "I sit in the room in Ghent.");
    expect(topicCloze(s, PREPOSITIONS, createRng(1))).toBe(null);
  });

  it("capitalizes the choices at the start of a sentence", () => {
    const s = hit("Op maandag werk ik niet.", "Op", "On Monday I do not work.");
    const ex = topicCloze(s, PREPOSITIONS, createRng(1));
    expect(ex?.answer).toBe("Op");
    expect(ex?.prompt.text).toBe("____ maandag werk ik niet.");
    for (const c of ex!.choices!) expect(c[0]).toBe(c[0]!.toUpperCase());
  });

  it("a word listed in two groups never gets a distractor from either", () => {
    // "zo" is degree (zo groot) and time (zo terug), so heel and meteen can each be right for it.
    const family: ClozeFamily = {
      classes: [[["heel", "zo"], ["meteen", "zo"], ["hier"], ["daar"], ["ook"]]],
    };
    for (let seed = 1; seed <= 40; seed++) {
      const zo = topicCloze(
        hit("Ik ben zo terug.", "zo", "I will be back soon."),
        family,
        createRng(seed),
      );
      for (const d of wrongOnes(zo!.choices, "zo")) expect(["hier", "daar", "ook"]).toContain(d);
      for (const [w, text] of [
        ["heel", "Het is heel groot."],
        ["meteen", "Ik kom meteen."],
      ] as const) {
        const ex = topicCloze(hit(text, w, "English."), family, createRng(seed));
        expect(wrongOnes(ex!.choices, w), `${w} seed ${seed}`).not.toContain("zo");
      }
      const hier = topicCloze(
        hit("Ik woon hier.", "hier", "I live here."),
        family,
        createRng(seed),
      );
      expect(new Set(hier!.choices).size, `hier seed ${seed}`).toBe(hier!.choices!.length);
    }
  });

  it("fewer than two distractors gives no item", () => {
    const family: ClozeFamily = { classes: [[["allemaal"], ["alles"], ["iets"]]] };
    const s = hit(
      "Ze hebben iets en komen allemaal.",
      "allemaal",
      "They have something and all come.",
    );
    expect(topicCloze(s, family, createRng(1))).toBe(null);
  });
});

/** The page text after the front matter, as the app shows it. */
const body = (page: string) => page.replace(/^---\n[\s\S]*?\n---\n/, "");

const PAGES: Record<string, string> = {
  numbers: numbersPage,
  "dates-and-time": datesPage,
  prepositions: prepositionsPage,
  "indefinite-pronouns": indefinitePage,
  adverbs: adverbsPage,
  "modal-particles": modalParticlesPage,
};

describe("TOPIC_CLOZE_FAMILIES", () => {
  it("every family word appears on its topic page", () => {
    expect(Object.keys(TOPIC_CLOZE_FAMILIES).sort()).toEqual(Object.keys(PAGES).sort());
    for (const [topic, family] of Object.entries(TOPIC_CLOZE_FAMILIES)) {
      const page = body(PAGES[topic]!);
      expect(page.length, topic).toBeGreaterThan(200);
      const missing = family.classes
        .flat(2)
        .filter((w) => !new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, "iu").test(page));
      expect(missing, topic).toEqual([]);
    }
  });
});
