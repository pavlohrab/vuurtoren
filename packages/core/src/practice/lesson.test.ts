import { describe, expect, it } from "vitest";
import {
  LESSON_SIZES,
  UNGRADED,
  anotherExample,
  askAt,
  buildLesson,
  canAsk,
  comeBack,
  extraTile,
  pairsCard,
  topicOfKind,
  weakPoints,
  type LessonInput,
} from "./lesson.js";
import { generate } from "./generate.js";
import { replay } from "./elo.js";
import { STEP_OF } from "./choose.js";
import { studyDayStart } from "../native/text.js";
import { rankSentences } from "./sentences.js";
import { createRng } from "./rng.js";
import type { WordSignals } from "./select.js";
import { itemState, nounPool, sentence, word } from "./testutil.js";
import {
  ALL_SKILLS,
  SKILL_OF,
  type Exercise,
  type ExerciseKind,
  type Skill,
  type WordData,
} from "./types.js";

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

  it("a new word's card says where the word stands in its sentence", () => {
    const met = (target?: [number, number]) => {
      const s = sentence("Zij heeft twee katten thuis.", "katten", target ? { target } : {});
      const kat = word("kat", { state: "seen", pKnown: 0.2, article: "de", sentences: [s] });
      const signals = [sig("kat", { state: "seen", hasCard: false, pKnown: 0.2, taps: 2 })];
      const input = { words: [kat, ...pool], signals, states: [], answers: [], now: NOW };
      return buildLesson(input, createRng(10)).find((e) => e.kind === "meet")!.prompt;
    };
    const { sentence: text, blank } = met();
    expect(text!.slice(...blank!)).toBe("katten");
    // A sentence without a known place still shows.
    expect(met([0, 0])).toMatchObject({ sentence: text });
    expect(met([0, 0]).blank).toBeUndefined();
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

  it("has no two words on the warm-up that one English is right for", () => {
    const made = (glosses: string[]) =>
      pairsCard(
        glosses.map((g, i) => word(`w${i}`, { glosses: [g] })),
        createRng(1),
      )?.pairs!.map((p) => p.en);
    expect(made(["big", "big, large", "house", "to walk", "walk"])).toEqual([
      "big",
      "house",
      "to walk",
    ]);
    expect(made(["big", "big, large", "house"])).toBeUndefined();
  });

  it("compares the English on the warm-up with every meaning of both words", () => {
    const made = (...glosses: string[][]) =>
      pairsCard(
        glosses.map((g, i) => word(`w${i}`, { glosses: g })),
        createRng(1),
      )?.pairs!.map((p) => p.en);
    const [two, one] = [["bench", "bank"], ["bank"]];
    expect(made(two, one, ["house"], ["tree"])).toEqual(["bench", "house", "tree"]);
    expect(made(one, two, ["house"], ["tree"])).toEqual(["bank", "house", "tree"]);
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
    startDay: null,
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

  it("a word does not get the kind it had last time, however long ago", () => {
    const input = { ...lessonBase, only: new Set(["kat"]) };
    const nineDays = [right("kat", "cloze-choice", TODAY_START - 9 * 24 * HOUR)];
    const got = kinds({ ...input, answers: nineDays });
    expect(got.size).toBeGreaterThan(0);
    expect(got).not.toContain("cloze-choice");
    // Only the last day asked counts: a kind from before it may come again.
    const since = [...nineDays, right("kat", "meaning-choice", TODAY_START - 48 * HOUR)];
    expect([...kinds({ ...input, answers: since })]).toContain("cloze-choice");
    // A caller that passes no start day keeps the old picks.
    expect([...kinds({ ...input, answers: nineDays, startDay: undefined })]).toContain(
      "cloze-choice",
    );
  });

  it("a word never asked has no kind to leave out", () => {
    const input = { ...lessonBase, only: new Set(["kat"]) };
    const others = [right("boek", "cloze-choice", TODAY_START - HOUR)];
    expect([...kinds({ ...input, answers: others })]).toEqual([...kinds(input)]);
    expect(kinds(input).size).toBeGreaterThan(0);
  });

  it("a word gets the last kind again when it is the only one", () => {
    const answers = [right("kat", "meaning-choice", TODAY_START - 9 * 24 * HOUR)];
    const got = kinds({ ...onlyMeaningChoice, answers, only: new Set(["kat"]) });
    expect([...got]).toEqual(["meaning-choice"]);
  });

  it("a card word gets the last kind back before it gets 'pick the meaning'", () => {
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
      answers: [right("kat", "gender", TODAY_START - 9 * 24 * HOUR)],
      only: new Set(["kat"]),
    };
    expect([...kinds(input)]).toEqual(["gender"]);
  });

  it("Build waits for 2 days at Understand, but not without a start day", () => {
    const input = {
      ...lessonBase,
      signals: [sig("kat", { hasCard: false, pKnown: 0.99 })],
      answers: [right("kat", "scramble", TODAY_START - 3 * 24 * HOUR)],
      only: new Set(["kat"]),
    };
    const builds = (startDay: number | null | undefined) =>
      [...kinds({ ...input, startDay })].some((k) => STEP_OF[k] >= 3);
    expect(builds(undefined)).toBe(true);
    // Answered before the start day, or with no start day yet: Build stays open (R14.5).
    expect(builds(null)).toBe(true);
    expect(builds(TODAY_START)).toBe(true);
    expect(builds(TODAY_START - 10 * 24 * HOUR)).toBe(false);
  });

  it("a known word is at Build in a lesson with no rung passed", () => {
    const input = {
      ...lessonBase,
      words: [{ ...kat, state: "known" as const }, ...pool],
      signals: [sig("kat", { state: "known", hasCard: false, pKnown: 0.99 })],
      // Asked again since, on another day, so listen-build is not left out.
      answers: [
        right("kat", "listen-build", TODAY_START - 4 * 24 * HOUR),
        right("kat", "gender", TODAY_START - 3 * 24 * HOUR),
      ],
      only: new Set(["kat"]),
      startDay: TODAY_START - 10 * 24 * HOUR,
    };
    const got = [...kinds(input)];
    expect(got.some((k) => STEP_OF[k] === 4)).toBe(true);
    expect(got.every((k) => STEP_OF[k] <= 4)).toBe(true);
  });

  it("another kind of the rung is taken although the best pick is on another rung", () => {
    const input = {
      ...lessonBase,
      words: [{ ...kat, state: "known" as const }, ...pool],
      signals: [sig("kat", { state: "known", hasCard: false, pKnown: 0.65 })],
      answers: [right("kat", "scramble", TODAY_START - HOUR)],
      only: new Set(["kat"]),
    };
    expect([...kinds(input)]).toEqual(["listen-build"]);
  });

  it("a card word with only step 1 kinds still does not get the last one", () => {
    const input = {
      ...lessonBase,
      words: [word("kat", { state: "learning", pKnown: 0.5, glosses: ["cat"] }), ...pool],
      signals: [sig("kat")],
      only: new Set(["kat"]),
    };
    for (const kind of ["word-choice", "meaning-choice"] as const) {
      const got = kinds({ ...input, answers: [right("kat", kind, TODAY_START - 9 * 24 * HOUR)] });
      expect([...got]).toEqual([kind === "word-choice" ? "meaning-choice" : "word-choice"]);
    }
  });
});

describe("a lesson from a plan (S8, S20, S22, S63)", () => {
  const HOUR = 3_600_000;
  const TODAY_START = studyDayStart(NOW);
  const right = (key: string, kind: ExerciseKind, at: number) => ({ key, kind, result: 1, at });
  const twoDaysRight = (key: string, kind: ExerciseKind) => [
    right(key, kind, TODAY_START - 30 * HOUR),
    right(key, kind, TODAY_START - 2 * HOUR),
  ];
  const sentenced = (lemma: string, over: Partial<WordData> = {}) =>
    word(lemma, {
      state: "learning",
      pKnown: 0.5,
      article: "de",
      sentences: [
        sentence(`De ${lemma} staat bij de deur.`, lemma, {
          translation: "It is by the door.",
        }),
      ],
      ...over,
    });
  const kat = sentenced("kat");
  const lessonBase: LessonInput = {
    words: [kat, ...pool],
    signals: [sig("kat", { hasCard: false })],
    states: [],
    answers: [],
    now: NOW,
    startDay: TODAY_START - 10 * 24 * HOUR,
    only: new Set(["kat"]),
  };
  /** No sentence, so no Build kind: pick it, de or het, or write it. */
  const bareKat = word("kat", { state: "learning", pKnown: 0.5, article: "de" });
  const noBuild = { ...lessonBase, words: [bareKat, ...pool] };
  /** No sentence and no article: only step 1 and Write. */
  const stepOneKat = word("kat", { state: "learning", pKnown: 0.5 });
  const cardOnlyStepOne = {
    ...lessonBase,
    words: [stepOneKat, ...pool],
    signals: [sig("kat")],
  };
  const planned = [{ key: "kat", skill: "recognition" }] as const;
  const graded = (input: LessonInput, seed = 1) =>
    buildLesson(input, createRng(seed)).filter((e) => !UNGRADED.has(e.kind));

  it("lesson sizes are 5, 10, 15, 20", () => expect(LESSON_SIZES).toEqual([5, 10, 15, 20]));

  it("a due recognition item with Build open gets a Build kind and keeps skill recognition", () => {
    const [ex, ...more] = graded({
      ...lessonBase,
      answers: twoDaysRight("kat", "meaning-choice"),
      states: [itemState("kat", "recognition", { due: NOW - HOUR })],
      scheduled: planned,
    });
    expect(more).toEqual([]);
    expect(STEP_OF[ex!.kind]).toBeGreaterThanOrEqual(3);
    expect(ex!.skill).toBe("recognition");
    expect(ex!.askedRung).toBe(2);
  });

  it("with no Build kind it falls back to Understand and never to Write", () => {
    for (let seed = 1; seed < 20; seed++) {
      const [ex] = graded(
        { ...noBuild, answers: twoDaysRight("kat", "meaning-choice"), scheduled: planned },
        seed,
      );
      expect(STEP_OF[ex!.kind]).toBeLessThanOrEqual(2);
      expect(ex!.askedRung).toBe(1);
    }
  });

  it("a card word with only step 1 kinds gets one", () => {
    const [ex] = graded({ ...cardOnlyStepOne, scheduled: planned });
    expect(STEP_OF[ex!.kind]).toBe(1);
    expect(ex!.askedRung).toBe(1);
  });

  it("a scheduled item due later today is built in its own skill", () => {
    const [ex] = graded({
      ...lessonBase,
      states: [itemState("kat", "recall", { due: NOW + 6 * HOUR })],
      scheduled: [{ key: "kat", skill: "recall" }],
    });
    expect(ex!.skill).toBe("recall");
    expect(ex!.askedRung).toBe(1);
  });

  it("an exercise names the card or the new word it stands for, and what follows it does not", () => {
    const [card] = graded({
      ...lessonBase,
      scheduled: [{ key: "kat", skill: "recognition", cardId: 7 }],
    });
    expect(card).toMatchObject({ key: "kat", cardId: 7 });
    expect(card!.startsCard).toBeUndefined();
    const [fresh] = graded({
      ...lessonBase,
      scheduled: [{ key: "kat", skill: "recognition", startsCard: true }],
    });
    expect(fresh).toMatchObject({ key: "kat", startsCard: true });
    expect(fresh!.cardId).toBeUndefined();
    for (const ex of [card!, fresh!]) {
      const back = comeBack(ex, lessonBase, createRng(1))!;
      expect([back.cardId, back.startsCard]).toEqual([undefined, undefined]);
    }
  });

  it("a due item that is not scheduled is not built beside the scheduled one", () => {
    const got = graded({
      ...lessonBase,
      states: [itemState("kat", "gender", { due: NOW - HOUR })],
      scheduled: planned,
    });
    expect(got.map((e) => e.skill)).toEqual(["recognition"]);
  });

  it("a scheduled word with no exercise leaves its place empty, no other word takes it", () => {
    const got = buildLesson(
      { ...lessonBase, scheduled: [{ key: "leeg", skill: "recognition" }], size: 1 },
      createRng(1),
    );
    expect(got).toEqual([]);
  });

  it("without scheduled, an item due later is not built and no rung is asked", () => {
    const got = buildLesson(
      {
        ...lessonBase,
        states: [itemState("kat", "recall", { due: NOW + 6 * HOUR })],
        dueOnly: true,
      },
      createRng(1),
    );
    expect(got).toEqual([]);
    expect(graded(lessonBase)[0]!.askedRung).toBeUndefined();
  });

  it("a word marked known is asked at Build, then at Write after 2 right days there", () => {
    const known = {
      ...lessonBase,
      words: [{ ...kat, state: "known" as const }, ...pool],
      scheduled: planned,
    };
    expect(graded(known)[0]!.askedRung).toBe(2);
    const [ex] = graded({ ...known, answers: twoDaysRight("kat", "scramble") });
    expect(STEP_OF[ex!.kind]).toBe(5);
    expect(ex!.askedRung).toBe(3);
  });

  it("the last kind gives way within the rung, not by dropping a rung", () => {
    const answers = [
      right("kat", "meaning-choice", TODAY_START - 50 * HOUR),
      right("kat", "meaning-choice", TODAY_START - 26 * HOUR),
      right("kat", "scramble", TODAY_START - HOUR),
    ];
    const [other] = graded({ ...lessonBase, answers, scheduled: planned });
    expect(other!.kind).toBe("listen-build");
    expect(other!.askedRung).toBe(2);
    // Both Build kinds used: the one before the last comes back, not a rung lower.
    const both = [...answers, right("kat", "listen-build", TODAY_START - HOUR / 2)];
    const [again] = graded({ ...lessonBase, answers: both, scheduled: planned });
    expect(again!.kind).toBe("scramble");
    expect(again!.askedRung).toBe(2);
    const understand = [right("kat", "cloze-choice", TODAY_START - HOUR)];
    for (let seed = 1; seed < 20; seed++) {
      const [ex] = graded({ ...lessonBase, answers: understand, scheduled: planned }, seed);
      expect(ex!.kind).not.toBe("cloze-choice");
      expect(ex!.askedRung).toBe(1);
    }
  });

  it("a planned word gets the last kind again rather than a rung lower", () => {
    const answers = [
      ...twoDaysRight("kat", "scramble"),
      right("kat", "dictation", TODAY_START - HOUR),
    ];
    // No meaning, so dictation is the only Write kind and de or het the only one below it.
    const words = [word("kat", { state: "learning", glosses: [], article: "de" }), ...pool];
    for (let seed = 1; seed < 20; seed++) {
      const [ex] = graded({ ...lessonBase, words, answers, scheduled: planned }, seed);
      expect(ex!.kind).toBe("dictation");
      expect(ex!.askedRung).toBe(3);
    }
  });

  const DAY = 24 * HOUR;
  const onDay = (days: number, kind: ExerciseKind, later = 0) =>
    right("kat", kind, TODAY_START - days * DAY + HOUR + later);
  /** Right on 2 days at each rung below the open one. */
  const HISTORY = {
    1: [],
    2: [onDay(30, "meaning-choice"), onDay(29, "meaning-choice")],
    3: [
      onDay(30, "meaning-choice"),
      onDay(29, "meaning-choice"),
      onDay(28, "scramble"),
      onDay(27, "scramble"),
    ],
  };

  it.each(
    ([1, 2, 3] as const).flatMap((open) =>
      [1, 9].flatMap((gap) => [false, true].map((hasCard) => ({ open, gap, hasCard }))),
    ),
  )(
    "a missed kind does not come next time (rung $open, $gap days, card $hasCard)",
    ({ open, gap, hasCard }) => {
      for (let seed = 1; seed < 10; seed++) {
        const rng = createRng(seed);
        const answers = [...HISTORY[open]];
        let missed: ExerciseKind | undefined;
        for (let i = 0; i < 6; i++) {
          const now = NOW + i * gap * DAY;
          const input = {
            ...lessonBase,
            signals: [sig("kat", { hasCard })],
            answers,
            now,
            scheduled: planned,
          };
          const [ex] = buildLesson(input, rng).filter((e) => !UNGRADED.has(e.kind));
          expect(ex!.askedRung).toBe(open);
          expect(ex!.kind).not.toBe(missed);
          missed = ex!.kind;
          answers.push({ key: "kat", kind: missed, result: 0, at: now });
          const back = comeBack(ex!, input, rng);
          // Half credit, so the come-back passes no rung.
          if (back) answers.push({ key: "kat", kind: back.kind, result: 0.5, at: now + 60_000 });
        }
      }
    },
  );

  const asked = (input: LessonInput) =>
    new Set(Array.from({ length: 20 }, (_, i) => graded(input, i + 1)[0]!.kind));

  it("every kind of the last day asked and of today is left out", () => {
    const answers = [onDay(9, "cloze-choice"), onDay(9, "gender", 1)];
    const got = asked({ ...lessonBase, answers, scheduled: planned });
    expect(got).not.toContain("cloze-choice");
    expect(got).not.toContain("gender");
    const today = [onDay(9, "cloze-choice"), onDay(0, "gender")];
    const then = asked({ ...lessonBase, answers: today, scheduled: planned });
    expect(then).not.toContain("cloze-choice");
    expect(then).not.toContain("gender");
  });

  it("with every kind of the rung had that day, only the last one is left out", () => {
    const answers = [...HISTORY[2], onDay(9, "listen-build"), onDay(9, "scramble", 1)];
    expect([...asked({ ...lessonBase, answers, scheduled: planned })]).toEqual(["listen-build"]);
    // Also for a word outside the plan's list: not a rung lower.
    const strong = [sig("kat", { hasCard: false, pKnown: 0.99 })];
    expect([...asked({ ...lessonBase, signals: strong, answers })]).toEqual(["listen-build"]);
  });

  it("a card word gets a kind of that day back, not the last, before 'pick the meaning'", () => {
    const answers = [onDay(9, "cloze-choice"), onDay(9, "gender", 1)];
    const input = { ...lessonBase, signals: [sig("kat")], answers, scheduled: planned };
    expect([...asked(input)]).toEqual(["cloze-choice"]);
  });

  it("two kinds of a rung alternate", () => {
    const answers = [...HISTORY[2]];
    let before: ExerciseKind | undefined;
    for (let i = 0; i < 6; i++) {
      const now = NOW + i * 9 * DAY;
      const [ex] = graded({ ...lessonBase, answers, now, scheduled: planned });
      expect(ex!.askedRung).toBe(2);
      expect(ex!.kind).not.toBe(before);
      before = ex!.kind;
      answers.push({ key: "kat", kind: before, result: 0.5, at: now });
    }
  });

  it("a due item outside the plan's list never goes above the open rung", () => {
    const input = {
      ...lessonBase,
      states: [itemState("kat", "recall", { due: NOW - HOUR })],
      dueOnly: true,
    };
    // Recall has Write kinds only, and Understand is the open rung.
    expect(buildLesson(input, createRng(1))).toEqual([]);
    expect(buildLesson({ ...input, startDay: undefined }, createRng(1))).toHaveLength(1);
  });

  it("a known check is one Understand exercise marked knownCheck, with no card before it", () => {
    const gesprek = sentenced("gesprek", { state: "known", pKnown: 0.99 });
    const input = {
      ...lessonBase,
      words: [gesprek, ...pool],
      signals: [sig("gesprek", { state: "known", hasCard: false, pKnown: 0.99 })],
      knownChecks: new Set(["gesprek"]),
      only: new Set(["gesprek"]),
    };
    for (let seed = 1; seed < 20; seed++) {
      const lesson = buildLesson(input, createRng(seed));
      expect(lesson).toHaveLength(1);
      expect(STEP_OF[lesson[0]!.kind]).toBe(1);
      expect(lesson[0]!.knownCheck).toBe(true);
    }
    expect(buildLesson({ ...input, dueOnly: true }, createRng(1))).toHaveLength(1);
  });

  it("a known check of a card word is a step 2 kind, else step 1", () => {
    const check = { knownChecks: new Set(["kat"]) };
    const [two] = graded({ ...lessonBase, signals: [sig("kat")], ...check });
    expect(STEP_OF[two!.kind]).toBe(2);
    const [one] = graded({ ...cardOnlyStepOne, ...check });
    expect(STEP_OF[one!.kind]).toBe(1);
    expect(one!.knownCheck).toBe(true);
  });

  it("the come-back carries no asked rung and no known check", () => {
    const [ex] = graded({
      ...lessonBase,
      answers: twoDaysRight("kat", "meaning-choice"),
      scheduled: planned,
    });
    expect(ex!.askedRung).toBe(2);
    const back = comeBack(ex!, lessonBase, createRng(1))!;
    expect(back.askedRung).toBeUndefined();
    expect(back.knownCheck).toBeUndefined();
  });

  /** A verb with forms but no meaning or sentence: nothing at Understand or Build. */
  const bellen = word("bellen", {
    pos: "VERB",
    state: "learning",
    glosses: [],
    forms: { present: { ik: "bel" } },
  });
  const bellenBase = {
    ...lessonBase,
    words: [bellen, ...pool],
    signals: [sig("bellen", { hasCard: false })],
    only: new Set(["bellen"]),
    scheduled: [{ key: "bellen", skill: "form" }] as const,
  };

  it("a planned word with nothing up to its open rung gets the lowest kind above it", () => {
    for (let seed = 1; seed < 20; seed++) {
      const [ex] = graded(bellenBase, seed);
      expect(ex!.kind).toBe("verb-form");
      expect(ex!.askedRung).toBe(3);
      expect(ex!.skill).toBe("form");
    }
  });

  it("above the open rung, the last kind still gives way and 'use' is never taken", () => {
    const [ex] = graded({
      ...bellenBase,
      scheduled: [{ key: "bellen", skill: "recognition" }],
      answers: [right("bellen", "dictation", TODAY_START - HOUR)],
      writing: true,
    });
    expect(ex!.kind).toBe("verb-form");
  });

  it("the lowest step above the open rung wins over the planned skill's higher one", () => {
    // Only Build and Write kinds: no meaning for "pick it", no article.
    const lopen = word("lopen", {
      state: "learning",
      glosses: [],
      sentences: [sentence("Hij loopt naar huis toe.", "loopt", { translation: "He walks." })],
    });
    const [ex] = graded({
      ...lessonBase,
      words: [lopen, ...pool],
      signals: [sig("lopen", { hasCard: false })],
      only: new Set(["lopen"]),
      scheduled: [{ key: "lopen", skill: "listening" }],
    });
    expect(ex!.kind).toBe("scramble");
    expect(ex!.askedRung).toBe(2);
  });

  const HEARD: ReadonlySet<ExerciseKind> = new Set(["dictation", "listen-build"]);

  it("a kind the device cannot do gives way to another of the rung, then to the next rung down", () => {
    const answers = HISTORY[2];
    for (let seed = 1; seed < 20; seed++) {
      const [ex] = graded(
        {
          ...lessonBase,
          answers: [...answers, onDay(1, "scramble")],
          scheduled: planned,
          cannot: () => HEARD,
        },
        seed,
      );
      expect([ex!.kind, ex!.askedRung]).toEqual(["scramble", 2]);
      const [down] = graded(
        {
          ...lessonBase,
          answers,
          scheduled: planned,
          cannot: (key) => (key === "kat" ? new Set([...HEARD, "scramble"]) : new Set()),
        },
        seed,
      );
      expect(down!.askedRung).toBe(1);
    }
  });

  it("another example leaves out what the device cannot do", () => {
    const two = sentenced("kat", {
      sentences: ["De kat staat bij de deur.", "De kat zit op de bank."].map((text) =>
        sentence(text, "kat", { translation: "The cat." }),
      ),
    });
    const input = { ...lessonBase, words: [two, ...pool], speaking: true };
    const said = generate("say", two, pool, createRng(1))!;
    expect(anotherExample(said, input, createRng(1))!.kind).toBe("say");
    const cannot = () => new Set<ExerciseKind>(["say"]);
    expect(anotherExample(said, { ...input, cannot }, createRng(1))?.kind).not.toBe("say");
  });

  it("a word from below the stop is asked at Build the first time, at Understand when nothing fits", () => {
    const ask = { scheduled: planned, startAtBuild: new Set(["kat"]) };
    expect(graded({ ...lessonBase, ...ask })[0]!.askedRung).toBe(2);
    expect(graded({ ...noBuild, ...ask })[0]!.askedRung).toBe(1);
  });

  describe("a place for a sentence (decision 300)", () => {
    const place = { key: "kat", skill: "form", inSentence: true } as const;
    const ask = { scheduled: [place], startAtBuild: new Set(["kat"]) };

    it("asks Build in the exercise's own skill, for no card and no grade", () => {
      for (let seed = 1; seed < 20; seed++) {
        const [ex, ...more] = graded({ ...lessonBase, ...ask }, seed);
        expect(more).toEqual([]);
        expect(ex!.kind).toMatch(/^(scramble|listen-build)$/);
        expect(ex!.skill).toBe(SKILL_OF[ex!.kind]);
        for (const of of ["cardId", "startsCard", "askedRung"]) expect(ex).not.toHaveProperty(of);
      }
    });

    it("falls back to an easier kind with a sentence when none can be built", () => {
      const long = sentenced("kat", {
        sentences: [
          sentence("De kat staat vandaag weer bij de deur van het huis.", "kat", {
            translation: "The cat is at the door again today.",
          }),
        ],
      });
      for (let seed = 1; seed < 20; seed++) {
        const [ex] = graded({ ...lessonBase, words: [long, ...pool], ...ask }, seed);
        expect(STEP_OF[ex!.kind]).toBe(2);
        expect(ex!.prompt.sentence).toContain("kat");
      }
    });

    it("asks a word at Write in a sentence, not with its English alone", () => {
      for (let seed = 1; seed < 20; seed++) {
        const [ex] = graded({ ...lessonBase, answers: HISTORY[3], ...ask }, seed);
        expect(STEP_OF[ex!.kind]).toBe(5);
        expect(ex!.kind).not.toBe("write");
      }
    });

    it("leaves out a word without a sentence, whatever else it could be asked", () => {
      expect(graded({ ...noBuild, ...ask })).toEqual([]);
      expect(graded({ ...noBuild, scheduled: planned })).toHaveLength(1);
    });

    it("does not count a meaning choice as one, which shows the sentence it was met in", () => {
      const met = { ...stepOneKat, sentences: [sentence("Kat kat.", "Kat")] };
      const input = {
        ...lessonBase,
        words: [met, ...pool],
        cannot: () => HEARD,
        meaningFirst: true,
      };
      const [choice] = graded({ ...input, scheduled: planned, answers: [onDay(1, "word-choice")] });
      expect(choice).toMatchObject({ kind: "meaning-choice", prompt: { sentence: "Kat kat." } });
      expect(graded({ ...input, ...ask })).toEqual([]);
    });
  });

  it("a word planned in two skills is asked in two ways", () => {
    const two = [...planned, { key: "kat", skill: "recall" }] as const;
    for (const open of [1, 2, 3] as const)
      for (let seed = 1; seed < 20; seed++) {
        const got = graded({ ...lessonBase, answers: HISTORY[open], scheduled: two }, seed);
        expect(got.map((e) => e.skill).sort()).toEqual(["recall", "recognition"]);
        expect(new Set(got.map((e) => e.kind)).size).toBe(2);
        expect(got.map((e) => e.askedRung)).toEqual([open, open]);
      }
  });

  it("a word with a kind at its open rung or below never gets one above it", () => {
    for (let seed = 1; seed < 20; seed++) {
      const [ex] = graded(
        { ...noBuild, scheduled: [{ key: "kat", skill: "recall" }], writing: true },
        seed,
      );
      expect(STEP_OF[ex!.kind]).toBeLessThanOrEqual(2);
      expect(ex!.askedRung).toBe(1);
    }
  });

  it("a planned word that fits nothing is left out and the others are built", () => {
    const empty = word("leeg", { lemma: "", glosses: [], state: "learning" });
    const got = graded({
      ...lessonBase,
      words: [kat, empty, ...pool],
      signals: [sig("kat", { hasCard: false }), sig("leeg", { hasCard: false })],
      only: new Set(["kat", "leeg"]),
      scheduled: [{ key: "leeg", skill: "recognition" }, ...planned],
    });
    expect(got.map((e) => e.key)).toEqual(["kat"]);
  });

  it("another example carries no asked rung", () => {
    const two = word("kat", {
      state: "learning",
      pKnown: 0.5,
      sentences: ["De kat staat bij de deur.", "De kat zit op de bank."].map((text) =>
        sentence(text, "kat", { translation: "The cat." }),
      ),
    });
    // Pool words spelled alike, so "pick the meaning" is the only kind at Understand.
    const input = { ...lessonBase, words: [two, ...pool.map((w) => ({ ...w, lemma: "hond" }))] };
    const [ex] = graded({ ...input, scheduled: planned });
    expect(ex!.askedRung).toBe(1);
    const more = anotherExample(ex!, input, createRng(1))!;
    expect(more.prompt.sentence).not.toBe(ex!.prompt.sentence);
    expect(more.askedRung).toBeUndefined();
  });

  it("askAt gives a card word with only step 1 kinds one of them", () => {
    const pick = generate("meaning-choice", stepOneKat, pool, createRng(1))!;
    const ask = {
      key: "kat",
      state: "learning" as const,
      hasCard: true,
      start: { pKnown: 0.5, recentTaps: 0, netClozes: 0 },
      candidates: [pick],
      elo: replay([], new Map()),
      answers: [],
    };
    expect(askAt(ask, 1)?.kind).toBe("meaning-choice");
  });

  it("a meaning choice in a plan lesson keeps its sentence, not a second 'met it'", () => {
    const long = "De kat van de buren staat al de hele lange middag bij onze deur.";
    const met = word("kat", { state: "learning", sentences: [sentence(long, "kat")] });
    const input = { ...lessonBase, words: [met, ...pool.map((w) => ({ ...w, lemma: "hond" }))] };
    const [ex] = graded(input);
    expect(ex!.kind).toBe("meaning-choice");
    expect(ex!.prompt.sentence).toBe(long);
    expect(ex!.metIn).toBeUndefined();
    // Without a plan day the lesson is as it was: the sentence is under "Where you met it".
    const [old] = graded({ ...input, startDay: undefined });
    expect(old!.prompt.sentence).toBeUndefined();
    expect(old!.metIn).toEqual({ text: long });
  });

  it("the sentence where the word was met has the title of its text", () => {
    const met = sentence("De kat van de buren staat bij onze deur.", "kat", { title: "De buren" });
    const kat = word("kat", { state: "learning", sentences: [met] });
    const words = [kat, ...pool.map((w) => ({ ...w, lemma: "hond" }))];
    const [ex] = graded({ ...lessonBase, words, startDay: undefined });
    expect(ex!.metIn).toEqual({ text: met.text, title: "De buren" });
  });

  it("old answers find their topic by kind", () => {
    expect(
      (["separable", "gender", "verb-form", "meaning-choice"] as const).map(topicOfKind),
    ).toEqual(["separable-verbs", "de-het", undefined, undefined]);
  });
});

describe("kinds that are switched off (`avoid`)", () => {
  const input = { words, signals, states: [], answers: [], now: NOW, startDay: 0, size: 1 };
  const huisItem = (skill: Skill) => ({ ...input, scheduled: [{ key: "huis", skill }] });
  const kinds = (made: Exercise[]) => made.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.kind);

  it("a skill that is off gives way to another kind of the rung, then to an easier one", () => {
    const made = buildLesson(
      { ...huisItem("recall"), avoid: new Set<Skill>(["recall"]) },
      createRng(1),
    );
    expect(made).toHaveLength(1);
    expect(SKILL_OF[made[0]!.kind]).not.toBe("recall");
    // The item keeps its skill, and the card is graded by the rung that was asked.
    expect(made[0]).toMatchObject({ skill: "recall", askedRung: 1 });
  });

  it("goes down from the open rung before it goes up", () => {
    // Right at Build on two days, so Write is open.
    const answers = [9, 7].map((d) => ({
      key: "huis",
      kind: "scramble" as const,
      result: 1,
      at: NOW - d * 86_400_000,
    }));
    const open = { ...huisItem("recall"), answers, startDay: NOW - 20 * 86_400_000 };
    const rung = (avoid: Skill[]) => {
      const [made] = buildLesson({ ...open, avoid: new Set(avoid) }, createRng(1));
      return made!.askedRung;
    };
    expect(rung([])).toBe(3);
    expect(rung(["recall", "listening"])).toBe(2);
    expect(rung(["recall", "listening", "form"])).toBe(1);
  });

  it("all off for a word keeps its own exercise", () => {
    const with0 = buildLesson(huisItem("recall"), createRng(1));
    const with5 = buildLesson({ ...huisItem("recall"), avoid: new Set(ALL_SKILLS) }, createRng(1));
    expect(kinds(with5)).toEqual(kinds(with0));
  });

  it("what the device cannot do stays out, also with every switch off", () => {
    const cannot = () => new Set(["dictation", "listen-build"] as const);
    const made = buildLesson(
      { ...huisItem("listening"), avoid: new Set(ALL_SKILLS), cannot },
      createRng(1),
    );
    expect(made).toHaveLength(1);
    expect(made.every((e) => e.kind !== "dictation" && e.kind !== "listen-build")).toBe(true);
    // Every kind that is on is one the device cannot do.
    const rest = ALL_SKILLS.filter((s) => s !== "listening");
    expect(
      buildLesson({ ...huisItem("listening"), avoid: new Set(rest), cannot }, createRng(1)),
    ).toHaveLength(1);
  });

  it("a missed word without another kind comes back as the same exercise, once graded", () => {
    // "elk" and "zijn": no other word of their kind to choose from, so only the meaning is asked.
    const elk = word("elk", { pos: "DET", state: "seen", pKnown: 0.2, sentences: [] });
    const from: LessonInput = {
      words: [elk, ...pool],
      signals: [sig("elk", { state: "seen", hasCard: false })],
      states: [],
      answers: [],
      now: NOW,
      meaningFirst: true,
    };
    const made = buildLesson(from, createRng(1)).find((e) => e.key === "elk" && e.kind !== "meet")!;
    expect(made.kind).toBe("meaning-choice");
    const missed: Exercise = { ...made, planRefs: ["n:elk"], cardId: 7, knownCheck: true };
    const back = comeBack(missed, from, createRng(1))!;
    expect(back).toMatchObject({ key: "elk", kind: missed.kind, prompt: missed.prompt });
    expect(back.repeat).toBe(true);
    for (const once of ["planRefs", "cardId", "knownCheck"]) expect(back).not.toHaveProperty(once);
    // Also a word that the lesson's words don't have any more.
    expect(comeBack(missed, { ...from, words: pool }, createRng(1))).toMatchObject({
      key: "elk",
      repeat: true,
    });
  });

  it("a missed one comes back in a kind that is on, and in any when there is none", () => {
    const missed = generate("cloze-typed", huis, words, createRng(1))!;
    const back = (avoid: readonly Skill[]) =>
      comeBack(missed, { ...input, avoid: new Set(avoid) }, createRng(1));
    expect(SKILL_OF[back(["recognition"])!.kind]).not.toBe("recognition");
    expect(back(ALL_SKILLS)).not.toBeNull();
    // Whatever it would be with every switch on gives way once its skill is off.
    const first = SKILL_OF[back([])!.kind];
    expect(SKILL_OF[back([first])!.kind]).not.toBe(first);
  });

  it("another example is of a kind that is on, and of any when there is none", () => {
    const two = {
      ...huis,
      sentences: [
        ...huis.sentences,
        sentence("Wij zien het huis niet.", "huis", { translation: "We do not see the house." }),
      ],
    };
    const more = (avoid: readonly Skill[]) =>
      anotherExample(
        shown,
        // The kind that was shown cannot be asked again, so another one is looked for.
        {
          ...input,
          words: [two, ...pool],
          speaking: true,
          cannot: () => new Set([shown.kind]),
          avoid: new Set(avoid),
        },
        createRng(1),
      );
    const shown = generate("cloze-typed", two, words, createRng(1))!;
    const first = SKILL_OF[more([])!.kind];
    expect(SKILL_OF[more([first])!.kind]).not.toBe(first);
    expect(more(ALL_SKILLS)).not.toBeNull();
  });
});

describe("which words can be asked", () => {
  const bare = word("markt", { glosses: [], sentences: [] });
  const deaf = { cannot: () => new Set(["dictation", "listen-build"] as const) };
  const easy = sentence("De markt is vandaag open.", "markt", { unknown: 0 });

  it.each<[string, WordData, Parameters<typeof canAsk>[2], boolean]>([
    ["with English: it can be written", { ...bare, glosses: ["market"] }, deaf, true],
    ["a noun with its article", { ...bare, article: "de" }, deaf, true],
    ["with a voice: it can be heard", bare, {}, true],
    ["with nothing", bare, deaf, false],
    ["with nothing, and an AI", bare, { ...deaf, writing: true }, false],
    ["with a sentence that fits", { ...bare, sentences: [easy] }, deaf, true],
    ["with a hard sentence only", { ...bare, sentences: [{ ...easy, unknown: 2 }] }, deaf, false],
    [
      "with a long sentence only",
      {
        ...bare,
        sentences: [
          sentence(
            "Toen wij daar nog woonden zagen wij elke dag de markt bij de oude haven.",
            "markt",
          ),
        ],
      },
      deaf,
      false,
    ],
  ])("%s", (_name, w, input, can) => {
    expect(canAsk(w, [], input)).toBe(can);
  });

  it("a word that has only a sentence of your own to write cannot", () => {
    const but = (...kinds: ExerciseKind[]) => ({
      writing: true,
      cannot: () =>
        new Set((Object.keys(STEP_OF) as ExerciseKind[]).filter((k) => !kinds.includes(k))),
    });
    expect(canAsk(huis, [], but("use"))).toBe(false);
    expect(canAsk(huis, [], but("use", "write"))).toBe(true);
  });

  it("a beginner's verb with past and present forms is asked in the present, on every try", () => {
    const lopen = {
      ...bare,
      pos: "VERB",
      forms: { past: ["liep", "liepen"], present: { ik: "loop" } },
    };
    expect(canAsk(lopen as WordData, [], { ...deaf, beginner: true })).toBe(true);
    for (let seed = 1; seed < 20; seed++) {
      const [made] = buildLesson(
        {
          words: [lopen as WordData],
          signals: [sig("markt")],
          states: [],
          answers: [],
          now: NOW,
          startDay: 0,
          beginner: true,
          only: new Set(["markt"]),
          ...deaf,
        },
        createRng(seed),
      );
      expect(made).toMatchObject({ kind: "verb-form", answer: "loop" });
    }
  });
});

describe("a lesson of named words", () => {
  const input = { words, signals, states: [], answers: [], now: NOW };
  const graded = (made: Exercise[]) => made.filter((e) => !UNGRADED.has(e.kind));

  it("has each word once before one of them a second time", () => {
    const states = (["gender", "recall", "form"] as const).map((skill, i) =>
      itemState("huis", skill, { due: NOW - 10 + i }),
    );
    const only = new Set(["huis", "fiets"]);
    const keys = (size: number) =>
      graded(buildLesson({ ...input, states, only, size }, createRng(1)))
        .map((e) => e.key)
        .sort();
    expect(keys(2)).toEqual(["fiets", "huis"]);
    expect(keys(3)).toEqual(["fiets", "huis", "huis"]);
  });

  it.each(["named", "ordinary"])("looks past the words that cannot be asked: %s", (kind) => {
    const empty = Array.from({ length: 9 }, (_, i) =>
      word(`leeg${i}`, { glosses: [], state: "learning" }),
    );
    const made = buildLesson(
      {
        ...input,
        words: [...words, ...empty],
        signals: [...empty.map((w) => sig(w.key, { taps: 5 })), sig("huis", { pKnown: 0.99 })],
        ...(kind === "named" ? { only: new Set([...empty.map((w) => w.key), "huis"]) } : {}),
        size: 2,
        cannot: () => new Set(["dictation", "listen-build"] as const),
      },
      createRng(1),
    );
    expect(graded(made).map((e) => e.key)).toEqual(["huis"]);
  });

  it("asks a word whose kinds are all switched off", () => {
    const [made] = graded(
      buildLesson({ ...input, only: new Set(["huis"]), avoid: new Set(ALL_SKILLS) }, createRng(1)),
    );
    expect(made!.key).toBe("huis");
  });

  it("a check that has no kind at Understand gets the easiest one above it", () => {
    const en = word("en", { pos: "CCONJ", glosses: ["and"], state: "known" });
    const made = buildLesson(
      {
        ...input,
        words: [en],
        signals: [sig("en", { state: "known" })],
        knownChecks: new Set(["en"]),
        cannot: () => new Set(["dictation", "listen-build"] as const),
        startDay: 0,
      },
      createRng(1),
    );
    expect(made).toMatchObject([{ key: "en", kind: "write", knownCheck: true }]);
  });
});
