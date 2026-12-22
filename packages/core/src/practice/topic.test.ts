import { describe, expect, it } from "vitest";
import { countHits, hitsAtToken, hitsInSentence, spotlightTokens } from "../reading/grammar.js";
import type { GrammarHit } from "../reading/grammar.js";
import { createRng } from "./rng.js";
import { sentence, word } from "./testutil.js";
import {
  MAX_PER_KEY,
  MIN_TOPIC_ITEMS,
  aiCanFillTopic,
  buildTopicSession,
  orderTopicSentences,
  sentencesWithHits,
  topicComeBack,
  type TopicSentence,
} from "./topic.js";

const topicSentence = (text: string, mark: string, key = mark): TopicSentence => {
  const at = text.indexOf(mark);
  return { text, marks: [[at, at + mark.length]], source: "text", key, note: `note: ${text}` };
};

describe("sentencesWithHits", () => {
  it("keeps only hit sentences (ignoring case and spacing)", () => {
    const s = [
      sentence("Ik bel mijn moeder op.", "bel"),
      sentence("Ik wil haar opbellen.", "opbellen"),
    ];
    expect(sentencesWithHits(s, ["ik bel  mijn moeder op."]).map((x) => x.text)).toEqual([
      "Ik bel mijn moeder op.",
    ]);
    expect(sentencesWithHits(s, [])).toEqual([]);
  });
});

describe("buildTopicSession", () => {
  it("every topic exercise carries the topic and fromTopic", () => {
    const nouns = ["huisje", "kopje"].map((l) => word(l, { article: "het", sentences: [] }));
    const sentences = [
      topicSentence("Het meisje heeft een hondje.", "hondje"),
      topicSentence("Ik wil een koekje en een kopje thee.", "kopje"),
    ];
    const out = buildTopicSession(
      { topicId: "diminutives", kinds: ["gender", "scramble"], sentences, words: nouns },
      createRng(3),
    );
    expect(out.length).toBeGreaterThan(2);
    for (const e of out) expect(e).toMatchObject({ topic: "diminutives", fromTopic: true });
  });

  it("scrambles hit sentences and explains them with the detector's note", () => {
    const sentences = [
      topicSentence("Morgen ga ik naar school.", "ga"),
      topicSentence("Gisteren kocht hij een nieuwe fiets.", "kocht"),
    ];
    const out = buildTopicSession(
      { topicId: "inversion", kinds: ["scramble"], sentences, words: [] },
      createRng(1),
    );
    expect(out.map((e) => e.kind)).toEqual(["scramble", "scramble"]);
    expect(out.map((e) => e.answer).sort()).toEqual(sentences.map((s) => s.text).sort());
    for (const e of out) expect(e.explanation).toBe(`note: ${e.answer}`);
  });

  it("buildTopicSession makes topic-cloze items from hit sentences with fromTopic", () => {
    const withEnglish = (text: string, mark: string, translation: string) => ({
      ...topicSentence(text, mark),
      translation,
    });
    const sentences = [
      withEnglish("De sleutels liggen op tafel.", "op", "The keys are on the table."),
      withEnglish("Wij wonen naast de bakker.", "naast", "We live next to the baker."),
      // No English: no topic cloze.
      topicSentence("Hij loopt door het park.", "door"),
    ];
    const out = buildTopicSession(
      { topicId: "prepositions", kinds: ["topic-cloze"], sentences, words: [] },
      createRng(4),
    );
    expect(out.map((e) => e.kind)).toEqual(["topic-cloze", "topic-cloze"]);
    expect(out.map((e) => e.answer).sort()).toEqual(["naast", "op"]);
    for (const e of out) {
      expect(e).toMatchObject({ topic: "prepositions", fromTopic: true });
      expect(e.explanation).toBe(`note: ${e.prompt.sentence}`);
    }
    // A topic without a word family has no topic cloze.
    const none = buildTopicSession(
      { topicId: "inversion", kinds: ["topic-cloze"], sentences, words: [] },
      createRng(4),
    );
    expect(none).toEqual([]);
  });

  it("makes one topic cloze per sentence, even when two sentences blank the same word", () => {
    const sentences = [
      {
        ...topicSentence("De sleutels liggen op tafel.", "op"),
        translation: "The keys are on the table.",
      },
      {
        ...topicSentence("Het boek ligt op de stoel.", "op"),
        translation: "The book is on the chair.",
      },
      {
        ...topicSentence("Het boek ligt op de stoel.", "op"),
        translation: "The book is on the chair.",
      },
    ];
    const out = buildTopicSession(
      { topicId: "prepositions", kinds: ["topic-cloze"], sentences, words: [] },
      createRng(5),
    );
    expect(out.map((e) => e.prompt.sentence).sort()).toEqual([
      "De sleutels liggen op tafel.",
      "Het boek ligt op de stoel.",
    ]);
  });

  it("builds word exercises only on sentences where the topic was detected", () => {
    const opbellen = word("opbellen", {
      pos: "VERB",
      forms: { separable: { particle: "op", stem: "bellen" } },
      sentences: [
        // Not a hit sentence for the topic (say the detector did not fire here): must not be used.
        sentence("Ik bel mijn zus vanavond op.", "bel"),
        sentence("Wij bellen de dokter morgen op.", "bellen"),
      ],
    });
    const hit = topicSentence("Wij bellen de dokter morgen op.", "bellen", "opbellen");
    const out = buildTopicSession(
      { topicId: "separable-verbs", kinds: ["separable"], sentences: [hit], words: [opbellen] },
      createRng(7),
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe("separable");
    expect(out[0]?.answer).toBe("Wij bellen de dokter morgen op.");

    // Without a hit sentence the separable generator has nothing to work with.
    const none = buildTopicSession(
      { topicId: "separable-verbs", kinds: ["separable"], sentences: [], words: [opbellen] },
      createRng(7),
    );
    expect(none).toEqual([]);
  });

  it("mixes word and sentence exercises, caps the size and skips repeats", () => {
    const nouns = ["huisje", "boekje", "kopje"].map((l) =>
      word(l, { article: "het", sentences: [] }),
    );
    const sentences = [
      topicSentence("Het meisje heeft een hondje.", "hondje"),
      topicSentence("Het meisje heeft een hondje.", "meisje"),
      topicSentence("Ik wil een koekje en een kopje thee.", "kopje"),
    ];
    const out = buildTopicSession(
      { topicId: "diminutives", kinds: ["gender", "scramble"], sentences, words: nouns, size: 4 },
      createRng(3),
    );
    expect(out).toHaveLength(4);
    expect(out.filter((e) => e.kind === "gender").length).toBeGreaterThanOrEqual(2);
    const scrambles = out.filter((e) => e.kind === "scramble").map((e) => e.answer);
    expect(new Set(scrambles).size).toBe(scrambles.length);
    expect(out.map((e) => e.kind)[0]).toBe("gender");
    expect(out.map((e) => e.kind)[1]).toBe("scramble");
  });
});

describe("orderTopicSentences", () => {
  // Only "zie" is known; every other word but the small ones is new.
  const known = (form: string) => form === "zie";
  const NOUNS = ["hond", "kat", "vis", "boom", "fiets", "raam"];
  const EXTRA = ["groot", "rood", "snel", "mooi", "oud", "nieuw", "zwaar"];

  it("prefers sentences with at most one unknown word", () => {
    // One new word each: "Ik zie de hond." and so on.
    const easy = NOUNS.map((n) => topicSentence(`Ik zie de ${n}.`, "zie"));
    // Two to seven new words each.
    const hard = NOUNS.map((n, i) =>
      topicSentence(`Ik zie de ${n} ${EXTRA.slice(0, i + 1).join(" ")}.`, "zie"),
    );
    const order = orderTopicSentences([...hard].reverse().concat(easy), known, createRng(2));
    expect(
      order
        .slice(0, 6)
        .map((s) => s.text)
        .sort(),
    ).toEqual(easy.map((s) => s.text).sort());
    // The rest by fewest unknown words.
    expect(order.slice(6).map((s) => s.text)).toEqual(hard.map((s) => s.text));
  });

  it("samples, not the same first sentences", () => {
    const words = [...NOUNS, ...EXTRA, "tafel", "stoel", "deur", "muur", "lamp", "bed", "kast"];
    const many = [...words, ...words.map((w) => `${w}en`)]
      .slice(0, 30)
      .map((w) => topicSentence(`Ik zie ${w}.`, "zie"));
    expect(many).toHaveLength(30);
    const first5 = (seed: number) =>
      orderTopicSentences(many, known, createRng(seed))
        .slice(0, 5)
        .map((s) => s.text);
    expect(first5(1)).not.toEqual(first5(2));
  });
});

describe("orderTopicSentences: the learner's own texts beside a large server list", () => {
  const known = (form: string) => form === "zie";
  const list = (n: number, source: TopicSentence["source"], more = "") =>
    Array.from({ length: n }, (_, i): TopicSentence => {
      return { ...topicSentence(`Ik zie ${source}${i}${more}.`, "zie"), source };
    });
  const own = (xs: TopicSentence[]) => xs.filter((s) => s.source === "text").length;

  it("takes turns, and goes on with the server's when the learner's run out", () => {
    const order = orderTopicSentences(
      [...list(3, "text"), ...list(60, "tatoeba")],
      known,
      createRng(4),
    );
    expect(order).toHaveLength(63);
    expect(own(order.slice(0, 6))).toBe(3);
  });

  it("an easy sentence still goes before the learner's hard one", () => {
    const order = orderTopicSentences(
      [...list(5, "text", " groot rood"), ...list(20, "tatoeba")],
      known,
      createRng(4),
    );
    expect(own(order.slice(0, 20))).toBe(0);
  });
});

describe("buildTopicSession: limits", () => {
  it("exports the session limits", () => {
    expect(MIN_TOPIC_ITEMS).toBe(5);
    expect(MAX_PER_KEY).toBe(2);
  });

  it("at most two topic clozes per blanked word", () => {
    const sentences = [
      ["Ik woon in Utrecht.", "I live in Utrecht."],
      ["Het boek ligt in de kast.", "The book is in the cupboard."],
      ["Wij zitten in de tuin.", "We sit in the garden."],
      ["Zij werkt in een winkel.", "She works in a shop."],
      ["De melk staat in de koelkast.", "The milk is in the fridge."],
      ["Hij zwemt in de zee.", "He swims in the sea."],
      ["De kat slaapt in de mand.", "The cat sleeps in the basket."],
      ["Er staat water in het glas.", "There is water in the glass."],
    ]
      .map(([t, translation]) => ({
        ...topicSentence(t!, " in ", "in"),
        translation: translation!,
      }))
      .map((s) => ({
        ...s,
        marks: [[s.marks[0]![0] + 1, s.marks[0]![1] - 1]] as [number, number][],
      }));
    const out = buildTopicSession(
      { topicId: "prepositions", kinds: ["topic-cloze"], sentences, words: [] },
      createRng(6),
    );
    expect(out).toHaveLength(2);
    expect(out.every((e) => e.kind === "topic-cloze" && e.key === "in")).toBe(true);
  });

  it("scramble has no cap per key: a negation page keyed niet builds one per sentence", () => {
    const sentences = [
      "Ik woon niet in Utrecht.",
      "Het boek ligt niet in de kast.",
      "Wij zitten niet in de tuin.",
      "Zij werkt niet in een winkel.",
      "De melk staat niet in de koelkast.",
      "Hij zwemt niet in de zee.",
      "De kat slaapt niet in de mand.",
      "Er staat niet veel water in het glas.",
    ].map((t) => topicSentence(t, "niet"));
    const out = buildTopicSession(
      { topicId: "negation", kinds: ["scramble"], sentences, words: [] },
      createRng(6),
    );
    expect(out).toHaveLength(8);
    expect(new Set(out.map((e) => e.answer)).size).toBe(8);
  });

  // Scramble pages whose hits all share one marked word build a full session.
  const ONE_MARKER: [string, string, string[]][] = [
    [
      "negation",
      "geen",
      [
        "Ik heb geen tijd.",
        "Wij hebben geen auto.",
        "Zij drinkt geen koffie.",
        "Hij eet geen vlees.",
        "Er is geen melk meer.",
        "Jullie hebben geen huiswerk.",
      ],
    ],
    [
      "te-infinitive",
      "te",
      [
        "Hij probeert te slapen.",
        "Zij begint te lachen.",
        "Wij hopen je te zien.",
        "Ik vergeet de deur te sluiten.",
        "Het lijkt te regenen.",
        "Jij hoeft niet te komen.",
      ],
    ],
    [
      "er",
      "er",
      [
        "Er staat een man buiten.",
        "Er ligt een boek op tafel.",
        "Er zijn veel mensen.",
        "Er komt een bus aan.",
        "Er woont een kat hier.",
        "Er was eens een koning.",
      ],
    ],
    [
      "er-combined",
      "er",
      [
        "Ik denk er vaak aan.",
        "Wij praten er morgen over.",
        "Zij wacht er al lang op.",
        "Hij houdt er niet van.",
        "Jullie kijken er naar.",
        "Ik ben er blij mee.",
      ],
    ],
    [
      "niet-position",
      "niet",
      [
        "Ik zie hem niet.",
        "Wij komen morgen niet.",
        "Zij is niet ziek.",
        "Hij werkt niet hard.",
        "Het boek is niet van mij.",
        "Jullie gaan niet naar huis.",
      ],
    ],
    [
      "om-te-infinitive",
      "om",
      [
        "Ik kom om je te helpen.",
        "Zij spaart om een fiets te kopen.",
        "Hij belt om iets te vragen.",
        "Wij lopen om fit te blijven.",
        "Ik ga naar Delft om te studeren.",
        "Zij leest om te leren.",
      ],
    ],
  ];
  it.each(ONE_MARKER)(
    "the %s page builds at least 5 from hits all marked «%s»",
    (topicId, mark, texts) => {
      // The marked word as written (Er at the start of a sentence).
      const sentences = texts.map((t) => {
        const m = new RegExp(`\\b${mark}\\b`, "i").exec(t)!;
        return topicSentence(t, m[0], mark);
      });
      const out = buildTopicSession(
        { topicId, kinds: ["scramble"], sentences, words: [] },
        createRng(9),
      );
      expect(out.length).toBeGreaterThanOrEqual(MIN_TOPIC_ITEMS);
    },
  );
});

describe("grammar hit helpers", () => {
  const hits: GrammarHit[] = [
    { topic: "inversion", tokens: [1, 2], sent: 0, start: 0, end: 25, note: "a" },
    { topic: "separable-verbs", tokens: [1, 6], sent: 0, start: 0, end: 25, note: "b" },
    { topic: "negation", tokens: [12], sent: 1, start: 26, end: 40, note: "c" },
  ];
  it("maps tokens to topics", () => {
    const m = spotlightTokens(hits);
    expect(m.get(1)).toEqual(["inversion", "separable-verbs"]);
    expect(m.get(12)).toEqual(["negation"]);
    expect(spotlightTokens(hits, new Set(["negation"])).has(1)).toBe(false);
  });
  it("finds hits by token and sentence, and counts them", () => {
    expect(hitsAtToken(hits, 6).map((h) => h.topic)).toEqual(["separable-verbs"]);
    expect(hitsInSentence(hits, 0)).toHaveLength(2);
    expect(countHits(hits)).toEqual({ inversion: 1, "separable-verbs": 1, negation: 1 });
  });
});

describe("aiCanFillTopic", () => {
  it("is true only for a sentence kind other than the topic cloze", () => {
    expect(aiCanFillTopic(["scramble"])).toBe(true);
    expect(aiCanFillTopic(["gender", "scramble"])).toBe(true);
    expect(aiCanFillTopic(["topic-cloze"])).toBe(false);
    expect(aiCanFillTopic(["gender"])).toBe(false);
    expect(aiCanFillTopic([])).toBe(false);
  });
});

describe("topicComeBack", () => {
  const sentences = [
    "Het meisje heeft een hondje.",
    "Ik wil een koekje.",
    "Dat is een huisje.",
  ].map((text) => topicSentence(text, text.split(" ").at(-1)!.replace(".", "")));
  const nouns = ["huisje", "kopje"].map((l) => word(l, { article: "het", sentences: [] }));
  const input = { topicId: "diminutives", kinds: ["scramble"] as const, sentences, words: [] };
  const lesson = buildTopicSession({ ...input, size: 2 }, createRng(1));

  it("gives another sentence of the topic, without the lesson's own", () => {
    const back = topicComeBack(lesson[0]!, lesson, input, createRng(2))!;
    expect(back.kind).toBe("scramble");
    expect(lesson.map((e) => e.answer)).not.toContain(back.answer);
    expect(topicComeBack(lesson[0]!, [...lesson, back], input, createRng(2))).toBeNull();
  });

  it("finds the only other sentence of a word that the lesson had twice", () => {
    const op = ["tafel", "straat", "zolder"].map((w) => ({
      ...topicSentence(`De kat zit op de ${w}.`, "op"),
      translation: `The cat ${w}.`,
    }));
    const cloze = { topicId: "prepositions", kinds: ["topic-cloze"] as const, words: [] };
    for (let seed = 1; seed < 10; seed++) {
      const had = buildTopicSession({ ...cloze, sentences: op }, createRng(seed));
      expect(had).toHaveLength(2);
      const back = topicComeBack(had[0]!, had, { ...cloze, sentences: op }, createRng(seed + 1));
      expect(had.map((e) => e.prompt.sentence)).not.toContain(back?.prompt.sentence);
      expect(back).not.toBeNull();
    }
  });

  it("is one step easier when the topic has that, and never harder", () => {
    const both = { ...input, kinds: ["gender", "scramble"] as const, words: nouns };
    for (let seed = 1; seed < 10; seed++) {
      const back = topicComeBack(lesson[0]!, lesson, both, createRng(seed))!;
      expect(back.kind).toBe("gender");
      const next = topicComeBack(back, [...lesson, back], both, createRng(seed))!;
      expect([next.kind, next.key === back.key]).toEqual(["gender", false]);
      expect(topicComeBack(next, [...lesson, back, next], both, createRng(seed))).toBeNull();
    }
  });
});
