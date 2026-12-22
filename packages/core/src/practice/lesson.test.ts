import { describe, expect, it } from "vitest";
import {
  UNGRADED,
  anotherExample,
  buildLesson,
  comeBack,
  extraTile,
  weakPoints,
} from "./lesson.js";
import { generate } from "./generate.js";
import { STEP_OF } from "./choose.js";
import { studyDayStart } from "../native/text.js";
import { rankSentences } from "./sentences.js";
import { createRng } from "./rng.js";
import type { WordSignals } from "./select.js";
import { itemState, nounPool, sentence, word } from "./testutil.js";
import type { ExerciseKind, WordData } from "./types.js";

const NOW = 1_800_000_000_000;

const sig = (key: string, over: Partial<WordSignals> = {}): WordSignals => ({
  key,
  state: "learning",
  pKnown: 0.5,
  hasCard: true,
  taps: 0,
  recentTaps: 0,
  netClozes: 0,
  reviewedToday: false,
  practiceSafe: false,
  onPage: false,
  onNextPages: false,
  zipf: 5,
  dismissed: false,
  ...over,
});

const pool = nounPool();
const huis = word("huis", {
  article: "het",
  state: "learning",
  pKnown: 0.5,
  sentences: [sentence("Het huis is groot en mooi.", "huis", { translation: "The house is big." })],
});
const fiets = word("fiets", {
  article: "de",
  state: "seen",
  pKnown: 0.2,
  sentences: [
    sentence("De fiets staat bij de deur.", "fiets", { translation: "The bike is by the door." }),
  ],
});
const words: WordData[] = [huis, fiets, ...pool];
const signals = [
  sig("huis"),
  sig("fiets", { state: "seen", hasCard: false, pKnown: 0.2, taps: 3 }),
];

describe("a lesson (5.7)", () => {
  it("reviews the exact due skills and leaves tomorrow’s items alone", () => {
    const states = [
      itemState("huis", "gender", { due: NOW - 2 }),
      itemState("huis", "listening", { due: NOW - 1 }),
      itemState("fiets", "recognition", { due: NOW + 1000 }),
    ];
    const review = buildLesson(
      { words, signals, states, answers: [], now: NOW, dueOnly: true },
      createRng(1),
    );
    expect(review.map(({ key, skill }) => [key, skill])).toEqual([
      ["huis", "gender"],
      ["huis", "listening"],
    ]);
  });
  it("gives each picked word one exercise, card words never 'pick the meaning'", () => {
    const lesson = buildLesson(
      { words, signals, states: [], answers: [], now: NOW },
      createRng(1),
    ).filter((e) => !UNGRADED.has(e.kind));
    const keys = lesson.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining(["huis", "fiets"]));
    const forHuis = lesson.find((e) => e.key === "huis")!;
    expect(STEP_OF[forHuis.kind]).toBeGreaterThanOrEqual(2);
    const forFiets = lesson.find((e) => e.key === "fiets")!;
    expect(STEP_OF[forFiets.kind]).toBe(1); // no card, never answered: pick it
  });

  it("stays within the size and the lesson's source", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      word(`w${i}`, { state: "learning", pKnown: 0.5 }),
    );
    const s = many.map((w) => sig(w.key, { hasCard: false }));
    const lesson = buildLesson(
      { words: [...many, ...pool], signals: s, states: [], answers: [], now: NOW, size: 5 },
      createRng(2),
    );
    expect(lesson.filter((e) => !UNGRADED.has(e.kind))).toHaveLength(5);
    const only = buildLesson(
      { words, signals, states: [], answers: [], now: NOW, only: new Set(["huis"]) },
      createRng(3),
    );
    expect(only.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key)).toEqual(["huis"]);
  });

  it("puts due words in, and is the same for the same input", () => {
    const states = [itemState("huis", "gender", { due: NOW - 1 })];
    const a = buildLesson({ words, signals, states, answers: [], now: NOW }, createRng(4));
    const b = buildLesson({ words, signals, states, answers: [], now: NOW }, createRng(4));
    expect(a.map((e) => e.kind + e.key)).toEqual(b.map((e) => e.kind + e.key));
    expect(a[0]!.key === "huis" || a.some((e) => e.key === "huis")).toBe(true);
  });

  it("a beginner gets no perfect or past-tense exercises", () => {
    const lezen = word("lezen", {
      pos: "VERB",
      state: "learning",
      pKnown: 0.9,
      forms: {
        participle: "gelezen",
        aux: "hebben",
        past: ["las", "lazen"],
        present: { ik: "lees" },
      },
      sentences: [
        sentence("Ik lees elke dag een boek.", "lees", { translation: "I read a book every day." }),
      ],
    });
    const all = [lezen, ...words];
    const states = [itemState("lezen", "form", { due: NOW - 1 })];
    for (let seed = 1; seed < 30; seed++) {
      const lesson = buildLesson(
        {
          words: all,
          signals: [...signals, sig("lezen", { pKnown: 0.9 })],
          states,
          answers: [],
          now: NOW,
          beginner: true,
        },
        createRng(seed),
      );
      for (const e of lesson.filter((x) => x.key === "lezen")) {
        expect(e.kind).not.toBe("perfect");
        expect(e.instruction).not.toMatch(/past tense/);
      }
    }
  });

  it("brings a missed word back one step easier, with another kind", () => {
    const lesson = buildLesson({ words, signals, states: [], answers: [], now: NOW }, createRng(5));
    const missed = lesson.find((e) => e.key === "huis")!;
    const back = comeBack(
      missed,
      {
        words,
        signals,
        states: [],
        answers: [{ key: "huis", kind: missed.kind, result: 0, at: NOW }],
        now: NOW,
      },
      createRng(6),
    );
    expect(back).not.toBeNull();
    expect(back!.kind).not.toBe(missed.kind);
    expect(STEP_OF[back!.kind]).toBeLessThanOrEqual(Math.max(2, STEP_OF[missed.kind] - 1));
    // Never speaking or listening: those can be skipped, and the word must come back.
    for (let seed = 1; seed < 40; seed++) {
      const again = comeBack(
        missed,
        {
          words,
          signals,
          states: [],
          answers: [{ key: "huis", kind: missed.kind, result: 0, at: NOW }],
          now: NOW,
          speaking: true,
        },
        createRng(seed),
      );
      expect(["say", "dictation", "listen-build"]).not.toContain(again?.kind);
    }
  });

  it("Another example: the same word in another sentence, none when there is no other", () => {
    const base = { words, signals, states: [], answers: [], now: NOW };
    const shown = generate("cloze-choice", fiets, words, createRng(5))!;
    expect(shown).toBeDefined();
    // Give the word a second sentence: the same one after "Ja, " (the word moves 4 on).
    const two = words.map((w) => {
      if (w.key !== shown.key) return w;
      const s0 = w.sentences.find((x) => x.text === shown.prompt.sentence) ?? w.sentences[0]!;
      const t = s0.target;
      const other = {
        ...s0,
        text: `Ja, ${s0.text}`,
        target: [t[0] + 4, t[1] + 4] as [number, number],
      };
      return { ...w, sentences: [...w.sentences, other] };
    });
    const input = { ...base, words: two };
    const more = anotherExample(shown, input, createRng(7));
    expect(more?.key).toBe(shown.key);
    expect(more?.prompt.sentence).toBeTruthy();
    expect(more?.prompt.sentence).not.toBe(shown.prompt.sentence);
    expect(STEP_OF[more!.kind]).toBeLessThanOrEqual(STEP_OF[shown.kind]);
    // Only the sentence already shown: nothing to offer.
    const one = two.map((w) =>
      w.key === shown.key
        ? { ...w, sentences: w.sentences.filter((x) => x.text === shown.prompt.sentence) }
        : w,
    );
    expect(anotherExample(shown, { ...input, words: one }, createRng(7))).toBeNull();
  });

  it("marks a grammar point weak after two misses in a week", () => {
    const at = NOW - 86_400_000;
    const answers = [
      { key: "a", kind: "gender" as const, result: 0, at },
      { key: "b", kind: "gender" as const, result: 0, at },
    ];
    expect([...weakPoints(answers, NOW)]).toEqual(["gender"]);
    expect(weakPoints(answers.slice(0, 1), NOW).size).toBe(0);
  });

  it("never builds a sentence that has no English", () => {
    const bare = word("brug", {
      state: "known",
      pKnown: 0.97,
      sentences: [sentence("De brug over de gracht is dicht.", "brug")],
    });
    const lesson = buildLesson(
      {
        words: [bare, ...pool],
        signals: [sig("brug", { state: "known", pKnown: 0.97 })],
        states: [],
        answers: [],
        now: NOW,
      },
      createRng(7),
    );
    expect(lesson.some((e) => e.kind === "scramble")).toBe(false);
  });

  it("builds only from short sentences of known words, and says where you met the word", () => {
    const hard = word("gracht", {
      state: "known",
      pKnown: 0.97,
      sentences: [
        sentence("Langs de oude gracht in het centrum stonden vroeger veel pakhuizen.", "gracht", {
          translation: "Along the old canal…",
          source: "text",
          unknown: 3,
        }),
        sentence("Ze fietst langs de gracht.", "gracht", {
          translation: "She cycles along the canal.",
          source: "tatoeba",
          unknown: 0,
        }),
      ],
    });
    const lesson = buildLesson(
      {
        words: [hard, ...pool],
        signals: [sig("gracht", { state: "known", pKnown: 0.97 })],
        states: [],
        answers: [],
        now: NOW,
      },
      createRng(8),
    );
    const ex = lesson.find((e) => e.key === "gracht")!;
    expect(ex.kind).toBe("scramble");
    expect(ex.answer).toBe("Ze fietst langs de gracht.");
    expect(ex.metIn?.text).toMatch(/^Langs de oude gracht/);
  });

  it("adds one tile that doesn't belong when building", () => {
    expect(extraTile(["ze", "fietst", "langs", "de", "gracht"])).toBe("het");
    expect(extraTile(["hij", "loopt", "snel"])).toBe("loop");
    const ex = buildLesson(
      {
        words: [
          word("gracht", {
            state: "known",
            pKnown: 0.97,
            sentences: [
              sentence("Ze fietst langs de gracht.", "gracht", {
                translation: "She cycles along the canal.",
                unknown: 0,
              }),
            ],
          }),
          ...pool,
        ],
        signals: [sig("gracht", { state: "known", pKnown: 0.97 })],
        states: [],
        answers: [],
        now: NOW,
      },
      createRng(9),
    ).find((e) => e.kind === "scramble")!;
    expect(ex.pieces).toContain("het");
    expect(ex.pieces).toHaveLength(6);
    expect(ex.topic).toBe("word-order-v2");
    expect(ex.explanation).toMatch(/verb comes second/);
  });

  it("a lesson never makes a topic-cloze", () => {
    // Topic words whose sentences have English and a topic answer on file: still no topic cloze,
    // and each word gets an exercise of another kind.
    const topicWords = [
      word("op", {
        pos: "ADP",
        state: "learning",
        pKnown: 0.5,
        glosses: ["on"],
        sentences: [
          sentence("De sleutels liggen op tafel.", "op", {
            translation: "The keys are on the table.",
          }),
        ],
      }),
      word("naast", {
        pos: "ADP",
        state: "learning",
        pKnown: 0.5,
        glosses: ["next to"],
        sentences: [
          sentence("Wij wonen naast de bakker.", "naast", {
            translation: "We live next to the baker.",
          }),
        ],
      }),
    ];
    const adpPool = ["in", "aan", "bij", "met", "uit", "voor"].map((l) =>
      word(l, { pos: "ADP", glosses: [`prep ${l}`] }),
    );
    const signals = topicWords.map((w) => sig(w.key));
    const answers = topicWords.map((w) => ({
      key: w.key,
      kind: "topic-cloze" as const,
      result: 1,
      at: NOW - 1000,
      fromTopic: true as const,
    }));
    for (let seed = 1; seed <= 20; seed++) {
      const lesson = buildLesson(
        { words: [...topicWords, ...adpPool], signals, states: [], answers, now: NOW },
        createRng(seed),
      );
      expect(lesson.map((e) => e.kind)).not.toContain("topic-cloze");
      for (const w of topicWords) expect(lesson.some((e) => e.key === w.key)).toBe(true);
    }
  });

  it("meets a word answered only in a topic session, as a new word", () => {
    const kat = word("kat", { state: "seen", pKnown: 0.2, glosses: ["cat"], article: "de" });
    const lesson = buildLesson(
      {
        words: [kat, ...pool],
        signals: [sig("kat", { state: "seen", hasCard: false, pKnown: 0.2, taps: 2 })],
        states: [],
        answers: [{ key: "kat", kind: "gender", result: 1, at: NOW - 1000, fromTopic: true }],
        now: NOW,
      },
      createRng(10),
    );
    expect(lesson[0]).toMatchObject({ kind: "meet", key: "kat" });
  });

  it("shows new words first and warms up with pairs when three or more words start at step 1", () => {
    const fresh = ["kat", "hond", "vis"].map((w, i) =>
      word(w, { state: "seen", pKnown: 0.2, glosses: [`animal ${i}`], article: "de" }),
    );
    const lesson = buildLesson(
      {
        words: [...fresh, ...pool],
        signals: fresh.map((w) =>
          sig(w.key, { state: "seen", hasCard: false, pKnown: 0.2, taps: 2 }),
        ),
        states: [],
        answers: [],
        now: NOW,
      },
      createRng(10),
    );
    expect(lesson.slice(0, 3).map((e) => e.kind)).toEqual(["meet", "meet", "meet"]);
    expect(lesson[0]!.prompt.hint).toMatch(/^animal/);
    const pairs = lesson.find((e) => e.kind === "pairs")!;
    expect(pairs.pairs).toHaveLength(3);
    expect(pairs.pairs![0]).toMatchObject({ nl: expect.stringMatching(/^de /) });
  });

  it("uses your own sentence first, and keeps gap sentences within your reading level", () => {
    const deur = word("deur", {
      state: "learning",
      pKnown: 0.5,
      article: "de",
      sentences: [
        sentence("De deur is open.", "deur", {
          source: "anki",
          translation: "The door is open.",
          unknown: 0,
        }),
        sentence("Hij doet de deur dicht.", "deur", {
          source: "text",
          translation: "He closes the door.",
          unknown: 0,
          first: true,
        }),
      ],
    });
    expect(rankSentences(deur.sentences)[0]!.text).toBe("Hij doet de deur dicht.");

    // One unknown word in a four-word gap sentence is 25%: above a 95% reading target.
    const hard = word("trap", {
      state: "known",
      pKnown: 0.97,
      sentences: [
        sentence("Hij beklimt de trap.", "trap", {
          translation: "He climbs the stairs.",
          unknown: 1,
        }),
      ],
    });
    const kinds = buildLesson(
      {
        words: [hard, ...pool],
        signals: [sig("trap", { state: "known", pKnown: 0.97 })],
        states: [],
        answers: [],
        now: NOW,
        coverage: 0.95,
      },
      createRng(12),
    ).map((e) => e.prompt.sentence);
    expect(kinds).not.toContain("Hij beklimt de trap.");
  });

  it("picks another exercise for a word forgotten since its last answer", () => {
    const answers = [
      { key: "huis", kind: "scramble" as const, result: 1, at: NOW - 40 * 86_400_000 },
      { key: "huis", kind: "cloze-typed" as const, result: 1, at: NOW - 39 * 86_400_000 },
    ];
    const pick = (forgetting?: number) =>
      buildLesson(
        {
          words,
          // No card, so the easiest step is open to it.
          signals: [
            sig("huis", { hasCard: false, ...(forgetting === undefined ? {} : { forgetting }) }),
          ],
          states: [],
          answers,
          now: NOW,
          only: new Set(["huis"]),
        },
        createRng(1),
      ).find((e) => e.key === "huis" && !UNGRADED.has(e.kind))!;
    // No forgetting: the same exercise as without the forgetting shift.
    expect(pick(0).kind).toBe(pick().kind);
    // Forgotten: the lower grip changes the pick (cloze-choice to gender, where a guess helps).
    expect(pick(-4).kind).not.toBe(pick().kind);
  });
});

describe("the rung gate and rotation in a lesson (S22, S23)", () => {
  const HOUR = 3_600_000;
  const TODAY_START = studyDayStart(NOW);
  const right = (key: string, kind: ExerciseKind, at: number) => ({ key, kind, result: 1, at });
  const kat = word("kat", {
    state: "learning",
    pKnown: 0.5,
    article: "de",
    glosses: ["cat"],
    sentences: [
      sentence("De kat slaapt op de bank.", "kat", {
        translation: "The cat sleeps on the sofa.",
      }),
    ],
  });
  const lessonBase = {
    words: [kat, ...pool],
    signals: [sig("kat", { hasCard: false })],
    states: [],
    answers: [],
    now: NOW,
    firstPlanDay: null,
  };
  // Pool words all spelled alike leave too few lemmas to pick from, so no "which word".
  const onlyMeaningChoice = {
    ...lessonBase,
    words: [
      word("kat", { state: "learning", pKnown: 0.5, glosses: ["cat"] }),
      ...pool.map((w) => ({ ...w, lemma: "hond" })),
    ],
  };
  const kinds = (input: Parameters<typeof buildLesson>[0]) =>
    new Set(
      Array.from({ length: 10 }, (_, seed) => buildLesson(input, createRng(seed + 1)))
        .flat()
        .filter((e) => e.key === "kat" && !UNGRADED.has(e.kind))
        .map((e) => e.kind),
    );

  it("a word does not get yesterday's kind when another fits", () => {
    const input = { ...lessonBase, only: new Set(["kat"]) };
    const older = [right("kat", "cloze-choice", TODAY_START - 48 * HOUR)];
    expect([...kinds({ ...input, answers: older })]).toContain("cloze-choice");
    const yesterday = [right("kat", "cloze-choice", TODAY_START - HOUR)];
    const day2 = kinds({ ...input, answers: yesterday });
    expect(day2.size).toBeGreaterThan(0);
    expect(day2).not.toContain("cloze-choice");
    // A caller that passes no first plan day keeps the old picks.
    expect([...kinds({ ...input, answers: yesterday, firstPlanDay: undefined })]).toContain(
      "cloze-choice",
    );
  });

  it("a word gets yesterday's kind when it is the only one", () => {
    const answers = [right("kat", "meaning-choice", TODAY_START - HOUR)];
    const got = kinds({ ...onlyMeaningChoice, answers, only: new Set(["kat"]) });
    expect([...got]).toEqual(["meaning-choice"]);
  });

  it("a card word gets yesterday's kind back before it gets 'pick the meaning'", () => {
    const bare = word("kat", {
      state: "learning",
      pKnown: 0.5,
      glosses: ["cat"],
      article: "de",
    });
    const input = {
      ...lessonBase,
      words: [bare, ...pool],
      signals: [sig("kat")],
      answers: [right("kat", "gender", TODAY_START - HOUR)],
      only: new Set(["kat"]),
    };
    expect([...kinds(input)]).toEqual(["gender"]);
  });

  it("Build waits for 2 days at Understand, but not without a first plan day", () => {
    const input = {
      ...lessonBase,
      signals: [sig("kat", { hasCard: false, pKnown: 0.99 })],
      answers: [right("kat", "scramble", TODAY_START - 3 * 24 * HOUR)],
      only: new Set(["kat"]),
    };
    const builds = (firstPlanDay: number | null | undefined) =>
      [...kinds({ ...input, firstPlanDay })].some((k) => STEP_OF[k] >= 3);
    expect(builds(undefined)).toBe(true);
    // Answered before the plan, or with no plan yet: Build stays open (R14.5).
    expect(builds(null)).toBe(true);
    expect(builds(TODAY_START)).toBe(true);
    expect(builds(TODAY_START - 10 * 24 * HOUR)).toBe(false);
  });

  it("a known word is at Build in a lesson with no rung passed", () => {
    const input = {
      ...lessonBase,
      words: [{ ...kat, state: "known" as const }, ...pool],
      signals: [sig("kat", { state: "known", hasCard: false, pKnown: 0.99 })],
      answers: [right("kat", "listen-build", TODAY_START - 3 * 24 * HOUR)],
      only: new Set(["kat"]),
      firstPlanDay: TODAY_START - 10 * 24 * HOUR,
    };
    const got = [...kinds(input)];
    expect(got.some((k) => STEP_OF[k] === 4)).toBe(true);
    expect(got.every((k) => STEP_OF[k] <= 4)).toBe(true);
  });

  it("a card word with only step 1 kinds still does not get yesterday's", () => {
    const input = {
      ...lessonBase,
      words: [word("kat", { state: "learning", pKnown: 0.5, glosses: ["cat"] }), ...pool],
      signals: [sig("kat")],
      only: new Set(["kat"]),
    };
    for (const kind of ["word-choice", "meaning-choice"] as const) {
      const got = kinds({ ...input, answers: [right("kat", kind, TODAY_START - HOUR)] });
      expect([...got]).toEqual([kind === "word-choice" ? "meaning-choice" : "word-choice"]);
    }
  });
});
