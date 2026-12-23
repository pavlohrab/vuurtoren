import {
  type AnalyzedToken,
  DEFAULT_FSRS_PARAMS,
  nextStudyDayStart,
  practiceParamsKey,
  review,
  studyDayStart,
  type WordState,
} from "@app/core";
import { type AppEvent, type VuurtorenRepository, contentHash, createRepository } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";
import { KNOWN_KINDS, createLivePractice, locateWord } from "./livePractice.js";
import { toEloAnswers } from "./lessonSignals.js";

const WORDS: [string, string, string, WordState][] = [
  ["huis", "house", "het", "known"],
  ["boom", "tree", "de", "known"],
  ["fiets", "bike", "de", "learning"],
  ["tuin", "garden", "de", "learning"],
  ["brug", "bridge", "de", "learning"],
  ["boek", "book", "het", "known"],
];
const SENTENCES: Record<string, [string, string]> = {
  huis: ["Het huis is erg groot.", "The house is very big."],
  fiets: ["Mijn fiets staat in de schuur.", "My bike is in the shed."],
};

interface Backend {
  fetchFn: ReturnType<typeof vi.fn>;
  paths: string[];
}

/** Fake NLP server; `down` answers the practice endpoints with 503. */
function backend(
  opts: {
    down?: boolean;
    glosses?: Record<string, string>;
    similar?: Record<string, string[]>;
  } = {},
): Backend {
  const paths: string[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url), "http://x").pathname.replace(/^\/nlp/, "");
    paths.push(path);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (path === "/gloss") {
      const w = body["words"] as string[];
      return Response.json(
        Object.fromEntries(
          w.map((x) => [
            x,
            [{ pos: "noun", glosses: [opts.glosses?.[x] ?? `${x} (dict)`], article: "de" }],
          ]),
        ),
      );
    }
    if (opts.down) return new Response("unavailable", { status: 503 });
    if (path === "/forms") return Response.json({ fiets: { plural: "fietsen" } });
    if (path === "/sentences") {
      return Response.json({
        brug: [
          {
            text: "Wij lopen over de brug.",
            translation: "We walk across the bridge.",
            target: [18, 22],
            source: "tatoeba",
          },
        ],
      });
    }
    if (path === "/similar") return Response.json(opts.similar ?? { huis: ["hut", "huur"] });
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchFn);
  return { fetchFn, paths };
}

let repoToClose: VuurtorenRepository | null = null;
afterEach(async () => {
  vi.unstubAllGlobals();
  await repoToClose?.close();
  repoToClose = null;
});

async function setup(entries = WORDS) {
  const repo = await createRepository(await createNodeDriver(":memory:"));
  repoToClose = repo;
  await repo.append({
    type: "AnkiSnapshotImported",
    lang: "nl",
    sources: ["Deck"],
    entries: entries.map(([key, gloss, article, state]) => ({
      key,
      state,
      pKnown: state === "known" ? 0.95 : 0.4,
      noteIds: [1],
      decks: ["Deck"],
      gloss,
      article,
      ...(SENTENCES[key]
        ? { sentence: SENTENCES[key]![0], sentenceTranslation: SENTENCES[key]![1] }
        : {}),
    })),
  });
  return { repo, services: createLiveServices(repo) };
}

describe("locateWord", () => {
  it("finds the exact word and known forms only", () => {
    expect(locateWord("Het huis is groot.", "huis")).toEqual([4, 8]);
    expect(locateWord("Zij fietsen naar huis.", "fiets", { pos: "NOUN" })).toEqual([4, 11]);
    expect(locateWord("Niets te zien.", "boom")).toBeNull();
  });

  it("does not blank a different word that shares a prefix", () => {
    expect(locateWord("Zij is blij dat het kan.", "zijn", { pos: "VERB" })).toBeNull();
    expect(locateWord("Op een manier die kan.", "man", { pos: "NOUN" })).toBeNull();
    expect(locateWord("Dat werk is zwaar.", "werken", { pos: "VERB" })).toBeNull();
  });

  it("matches irregular and regular forms of the word", () => {
    const forms = { past: ["liep", "liepen"] as [string, string], participle: "gelopen" };
    expect(locateWord("Hij liep naar huis.", "lopen", { pos: "VERB", forms })).toEqual([4, 8]);
    expect(locateWord("Zij is gelopen.", "lopen", { pos: "VERB", forms })).toEqual([7, 14]);
    expect(locateWord("Hij werkt hard.", "werken", { pos: "VERB" })).toEqual([4, 9]);
    expect(locateWord("Hij liep naar huis.", "lopen", { pos: "VERB" })).toBeNull();
  });
});

describe("live practice", () => {
  it("offers lessons from the last text, the week's mistakes and a weak grammar point", async () => {
    backend();
    const { repo, services } = await setup();
    const text = { id: "t-brug" };
    await repo.append({
      type: "TextImported",
      textId: text.id,
      title: "De brug",
      lang: "nl",
      source: { kind: "paste" },
      content: "De brug is dicht.",
    });
    await repo.append({ type: "WordLookedUp", lang: "nl", key: "huis", textId: text.id });
    const now = Date.now();
    for (const [key, at] of [
      ["huis", now - 2000],
      ["fiets", now - 1000],
    ] as const)
      await repo.append({
        type: "ExerciseAnswered",
        lang: "nl",
        key,
        skill: "gender",
        kind: "gender",
        grade: "again",
        correct: false,
        ms: 900,
        at,
        state: { key, skill: "gender" } as never,
      });
    const sources = await services.lessonSources!(text.id);
    expect(sources.page).toMatchObject({ textId: text.id, title: "De brug", keys: ["huis"] });
    expect(sources.mistakes.sort()).toEqual(["fiets", "huis"]);
    expect(sources.weak).toEqual({ topic: "de-het", misses: 2 });
    expect((await services.lessonSources!(null)).page).toBeNull();
  });

  it("gives a missed word a second go of another kind (algorithms.md 5.7.8)", async () => {
    backend();
    const { services } = await setup();
    const lesson = await services.startPractice();
    expect(lesson.length).toBeGreaterThan(0);
    const missed = lesson[0]!;
    const again = await services.comeBack!(missed);
    if (again) {
      expect(again.key).toBe(missed.key);
      expect(again.kind).not.toBe(missed.kind);
      expect(again.id.endsWith("-again")).toBe(true);
    }
  });

  it("builds a session from the learner model, Anki sentences and server data", async () => {
    const be = backend();
    const { services } = await setup();
    const o = await services.practiceOverview();
    expect(o).toMatchObject({ due: 0, learned: 0, newAvailable: 3, lastSession: null });

    const session = await services.startPractice({ size: 20 });
    expect(session.length).toBeGreaterThan(3);
    const keys = new Set(WORDS.map((w) => w[0]));
    expect(session.every((e) => keys.has(e.key))).toBe(true);
    // Anki sentences become cloze exercises with their translation
    const cloze = session.find((e) => e.key === "huis" && e.kind.startsWith("cloze"));
    if (cloze) expect(cloze.prompt.translation).toBe("The house is very big.");
    expect(session.some((e) => e.kind === "gender")).toBe(true);
    // forms, sentences and similar words came from the server, batched
    expect(be.paths.filter((p) => p === "/forms")).toHaveLength(1);
    expect(be.paths.filter((p) => p === "/sentences")).toHaveLength(1);
    // a second session reuses the cache instead of asking again
    await services.startPractice({ size: 20 });
    expect(be.paths.filter((p) => p === "/forms")).toHaveLength(1);
    expect(be.paths.filter((p) => p === "/sentences")).toHaveLength(1);
  });

  it("restricts to the chosen skills", async () => {
    backend();
    const { services } = await setup();
    const session = await services.startPractice({ size: 10, skills: ["gender"] });
    expect(session.length).toBeGreaterThan(0);
    expect(session.every((e) => e.skill === "gender")).toBe(true);
  });

  it("works without the server's practice endpoints", async () => {
    backend({ down: true });
    const { services } = await setup();
    const session = await services.startPractice({ size: 10 });
    expect(session.length).toBeGreaterThan(0);
  });

  it("schedules a pair with its skill's own parameters once the skill is tuned", async () => {
    backend();
    const { repo, services } = await setup();
    const tuned = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 2 ? 9 : w));
    await repo.append({
      type: "FsrsParamsSet",
      lang: practiceParamsKey("nl", "gender"),
      params: tuned,
      reviews: 400,
      historySize: 400,
    });
    const [first] = await services.startPractice({ size: 5, skills: ["gender"] });
    const right = await services.answerExercise(first!, {
      exerciseId: first!.id,
      answer: first!.answer,
      hintsUsed: 0,
      ms: 1500,
    });
    const at = right.next!.lastReview!;
    expect(right.next).toEqual(review(undefined, first!.key, "gender", right.grade, at, tuned));
    expect(right.next!.stability).not.toBeCloseTo(
      review(undefined, first!.key, "gender", right.grade, at).stability,
      3,
    );
  });

  it("is empty when no word is being learned or known", async () => {
    backend();
    const { services } = await setup([["huis", "house", "het", "unknown"]]);
    expect(await services.startPractice()).toEqual([]);
  });

  it("grades answers, schedules the pair and records the event", async () => {
    backend();
    const { repo, services } = await setup();
    const [first] = await services.startPractice({ size: 5, skills: ["gender"] });
    expect(first).toBeDefined();
    const right = await services.answerExercise(first!, {
      exerciseId: first!.id,
      answer: first!.answer,
      hintsUsed: 0,
      ms: 1500,
    });
    expect(right.correct).toBe(true);
    expect(right.grade).not.toBe("again");
    expect(right.next).toMatchObject({ key: first!.key, skill: "gender", reps: 1 });

    const wrong = await services.answerExercise(first!, {
      exerciseId: first!.id,
      answer: first!.answer === "de" ? "het" : "de",
      hintsUsed: 0,
      ms: 900,
    });
    expect(wrong).toMatchObject({ correct: false, grade: "again" });

    const items = await repo.practiceItems("nl");
    expect(items).toHaveLength(1);
    expect(items[0]!.reps).toBe(2);
    const log = await repo.practiceLog("nl", 10);
    expect(log.map((l) => l.correct)).toEqual([false, true]);
    const o = await services.practiceOverview();
    expect(o.lastSession).not.toBeNull();
    expect(o.newAvailable).toBeLessThanOrEqual(3);
  });
});

describe("live practice: regressions", () => {
  const small: [string, string, string, WordState][] = [
    ["huis", "house", "het", "learning"],
    ["boom", "tree", "de", "learning"],
    ["tuin", "garden", "de", "learning"],
  ];

  it("never pads word-choice with synonyms or words of unknown meaning", async () => {
    backend({
      glosses: { woning: "dwelling, house", hut: "shack", onbekend: "" },
      similar: { huis: ["woning", "hut", "onbekend", "nergens"] },
    });
    const { services } = await setup(small);
    let seen = 0;
    // A study day keeps its lesson: each try is another day, or 40 tries would be one lesson, and
    // whether it had this exercise depended on the time the test ran.
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    for (let n = 0; n < 40 && seen < 3; n++, now += 86_400_000) {
      const session = await services.startPractice({ size: 20, skills: ["recognition"] });
      for (const e of session.filter((x) => x.kind === "word-choice" && x.key === "huis")) {
        seen++;
        expect(e.choices).not.toContain("woning");
        expect(e.choices).not.toContain("nergens"); // no dictionary entry: unvetted
        expect(e.choices).not.toContain("onbekend");
      }
    }
    clock.mockRestore();
    expect(seen).toBeGreaterThan(0);
  });

  it("counts only practisable words in the overview", async () => {
    backend();
    const { repo, services } = await setup();
    const [first] = await services.startPractice({ size: 5, skills: ["gender"] });
    await services.answerExercise(first!, {
      exerciseId: first!.id,
      answer: "x",
      hintsUsed: 0,
      ms: 100,
    });
    expect((await services.practiceOverview()).bySkill.gender).toBe(1);
    await repo.append({ type: "WordStateSet", lang: "nl", key: first!.key, state: "ignored" });
    const o = await services.practiceOverview();
    expect(o.bySkill.gender).toBe(0);
    expect(o.due).toBe(0);
  });

  it("keeps today's exercises fixed after a miss and after reopening, then rolls over", async () => {
    backend();
    const { repo } = await setup();
    const start = studyDayStart(Date.now());
    let now = start + 8 * 60 * 60_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
    const open = () => createLiveServices(repo, { platform: { fetch, storage } });
    async function seed(key: string) {
      await repo.append({
        type: "ExerciseAnswered",
        lang: "nl",
        skill: "gender",
        key,
        kind: "gender",
        correct: false,
        ms: 900,
        at: start - 60_000,
        grade: "again",
        state: {
          key,
          skill: "gender",
          due: start,
          lastReview: start - 60_000,
          stability: 1,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 1,
          lapses: 0,
          state: 1,
        },
      });
    }
    try {
      await seed("huis");
      const services = open();
      expect(await services.practiceOverview()).toMatchObject({
        due: 1,
        dueBySkill: { gender: 1 },
      });
      await seed("fiets");
      const [ex] = await services.startPractice({ dueOnly: true, skills: ["gender"] });
      expect(ex?.key).toBe("huis");
      const answer = await services.answerExercise(ex!, {
        exerciseId: ex!.id,
        answer: "x",
        hintsUsed: 0,
        ms: 900,
      });
      expect(answer.correct).toBe(false);
      now += 60 * 60_000;
      const reopened = open();
      expect(await reopened.practiceOverview()).toMatchObject({ due: 0, tomorrow: 2 });
      expect(await reopened.startPractice({ dueOnly: true })).toEqual([]);
      expect(await reopened.startPractice({ dueOnly: true, skills: ["gender"] })).toEqual([]);
      now = nextStudyDayStart(now);
      expect(await reopened.practiceOverview()).toMatchObject({ due: 2 });
    } finally {
      clock.mockRestore();
    }
  });

  it("reads practice items once per session, not once per answer", async () => {
    backend();
    const { repo, services } = await setup();
    const spy = vi.spyOn(repo, "practiceItems");
    const session = await services.startPractice({ size: 6, skills: ["gender"] });
    const reads = spy.mock.calls.length;
    for (const e of session.slice(0, 3)) {
      await services.answerExercise(e, { exerciseId: e.id, answer: e.answer, hintsUsed: 0, ms: 1 });
    }
    expect(spy.mock.calls.length).toBe(reads);
    // the cache is updated: answering the same pair again continues its schedule
    const e = session[0]!;
    const again = await services.answerExercise(e, {
      exerciseId: e.id,
      answer: e.answer,
      hintsUsed: 0,
      ms: 1,
    });
    expect(again.next!.reps).toBe(2);
  });

  it("reports a degraded language server in the overview", async () => {
    backend({ down: true });
    const { services } = await setup();
    await services.startPractice({ size: 5 });
    expect((await services.practiceOverview()).degraded).toBe(true);
  });
});

describe("live practice: a tapped word comes back on its schedule", () => {
  /** One right answer to `key` at `at`, due again at `due`. */
  const answered = (
    key: string,
    at: number,
    due: number,
    skill: "recall" | "recognition" = "recall",
  ): AppEvent => ({
    type: "ExerciseAnswered",
    lang: "nl",
    skill,
    key,
    kind: skill === "recall" ? "cloze-typed" : "meaning-choice",
    correct: true,
    ms: 3000,
    at,
    grade: "good",
    state: {
      key,
      skill,
      due,
      lastReview: at,
      stability: 1,
      difficulty: 5,
      elapsedDays: 0,
      scheduledDays: 1,
      reps: 1,
      lapses: 0,
      state: 2,
    },
  });

  /** A text with "kat" tapped in it (not in Anki, so the word is "seen"); the clock at 8:00. */
  async function tappedKat() {
    backend();
    const { repo } = await setup();
    const start = studyDayStart(Date.now());
    const now = start + 8 * 60 * 60_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "De kat",
      lang: "nl",
      source: { kind: "paste" },
      content: "De kat slaapt op de bank.",
    });
    await repo.append({ type: "WordLookedUp", lang: "nl", key: "kat", textId: "t1" });
    return { repo, start, now, clock };
  }

  const lessonKeys = (xs: { key: string }[]) => [...new Set(xs.map((e) => e.key))].sort();

  it("counts a tapped word practiced yesterday and due today, and puts it in Today's exercises", async () => {
    const { repo, start, clock } = await tappedKat();
    try {
      for (const key of ["kat", "fiets"])
        await repo.append(answered(key, start - 3 * 3600_000, start + 3600_000, "recognition"));
      const services = createLiveServices(repo);
      const o = await services.practiceOverview();
      expect(o.due).toBe(2);
      // New words, the text lesson and the mistakes are as before.
      expect(o.newAvailable).toBe(2);
      const sources = await services.lessonSources!("t1");
      expect(sources.page?.keys).toEqual(["kat"]);
      expect(sources.mistakes).toEqual([]);
      expect(lessonKeys(await services.startPractice({ dueOnly: true }))).toEqual(["fiets", "kat"]);
      // The session with fewer skills takes it too.
      const one = await services.startPractice({ dueOnly: true, skills: ["recognition"] });
      expect(lessonKeys(one)).toEqual(["fiets", "kat"]);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps a tapped word practiced today out of today, and counts it tomorrow", async () => {
    const { repo, now, clock } = await tappedKat();
    try {
      await repo.append(answered("kat", now - 3600_000, nextStudyDayStart(now) + 3600_000));
      const services = createLiveServices(repo);
      const o = await services.practiceOverview();
      expect(o.due).toBe(0);
      expect(o.tomorrow).toBe(1);
      expect(await services.startPractice({ dueOnly: true })).toEqual([]);
      expect((await services.lessonSources!("t1")).tomorrow).toEqual(["kat"]);
    } finally {
      clock.mockRestore();
    }
  });

  it("leaves out an ignored tapped word, practiced or not", async () => {
    const { repo, start, clock } = await tappedKat();
    try {
      await repo.append(answered("kat", start - 3 * 3600_000, start + 3600_000));
      await repo.append({ type: "WordStateSet", lang: "nl", key: "kat", state: "ignored" });
      const services = createLiveServices(repo);
      const o = await services.practiceOverview();
      expect(o.due).toBe(0);
      expect(o.tomorrow).toBe(0);
      expect(await services.startPractice({ dueOnly: true })).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  it("puts a learning word practiced yesterday in today's exercises, not under New words", async () => {
    const { repo, start, clock } = await tappedKat();
    try {
      await repo.append(answered("tuin", start - 3 * 3600_000, start + 3600_000));
      const services = createLiveServices(repo);
      const o = await services.practiceOverview();
      expect(o.due).toBe(1);
      expect(o.newAvailable).toBe(2);
      expect(lessonKeys(await services.startPractice({ dueOnly: true }))).toEqual(["tuin"]);
    } finally {
      clock.mockRestore();
    }
  });

  it("brings back a word from your deck whose card is still new, once practiced", async () => {
    const { repo, start, clock } = await tappedKat();
    try {
      // A new card in Anki: the word is "unknown" until the card is studied there.
      await repo.append({
        type: "AnkiSnapshotImported",
        lang: "nl",
        sources: ["Deck"],
        entries: [
          ...WORDS.map(([key, gloss, article, state]) => ({
            key,
            state,
            pKnown: state === "known" ? 0.95 : 0.4,
            noteIds: [1],
            decks: ["Deck"],
            gloss,
            article,
          })),
          {
            key: "kat",
            state: "unknown" as const,
            pKnown: 0,
            noteIds: [2],
            decks: ["Deck"],
            gloss: "cat",
          },
        ],
      });
      await repo.append(answered("kat", start - 3 * 3600_000, start + 3600_000));
      const services = createLiveServices(repo);
      expect((await services.practiceOverview()).due).toBe(1);
      expect(lessonKeys(await services.startPractice({ dueOnly: true }))).toEqual(["kat"]);
    } finally {
      clock.mockRestore();
    }
  });

  it("has nothing due on a new learner's first day, after tapping words", async () => {
    const { repo, clock } = await tappedKat();
    try {
      const services = createLiveServices(repo);
      const o = await services.practiceOverview();
      expect(o.due).toBe(0);
      expect(o.tomorrow).toBe(0);
      expect(await services.startPractice({ dueOnly: true })).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("live practice: a grammar topic answer counts for the topic only", () => {
  const data: PracticeData = {
    forms: async () => ({}),
    sentences: async () => ({}),
    similar: async () => ({}),
    degraded: () => false,
  };
  const TOPIC_TEXT = "Morgen ga ik met de fiets.";
  const OTHER_HITS = [
    "Gisteren kocht hij een lamp.",
    "Vandaag werkt zij thuis.",
    "Straks eten wij soep.",
    "Daarna leest hij een krant.",
  ].map((text) => ({
    text,
    marks: [[0, text.indexOf(" ")]] as [number, number][],
    source: "text" as const,
    key: text.split(" ")[2]!,
  }));
  /** Topic-cloze sentences with their own English, besides "op"; each blanks another word. */
  const OTHER_CLOZES = [
    ["Wij wonen naast de bakker.", "naast", "We live next to the baker."],
    ["Hij loopt door het park.", "door", "He walks through the park."],
    ["De kat zit onder de tafel.", "onder", "The cat sits under the table."],
    ["Zij komt uit Spanje.", "uit", "She comes from Spain."],
  ].map(([text, mark, translation]) => {
    const at = text!.indexOf(` ${mark} `) + 1;
    return {
      text: text!,
      translation: translation!,
      marks: [[at, at + mark!.length]] as [number, number][],
      source: "tatoeba" as const,
      key: mark!,
    };
  });

  /** Live practice over the deck, with one hit sentence for the topic (its key: fiets). */
  async function topicSetup() {
    // The other words of fiets's Anki sentence are known, so a lesson may build on it.
    const known = ["mijn", "staat", "in", "de", "schuur"].map(
      (k): [string, string, string, WordState] => [k, k, "de", "known"],
    );
    const { repo } = await setup([...WORDS, ...known]);
    const exercise = vi.fn(async () => undefined);
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: (info) => ({ glosses: info?.gloss ? [info.gloss] : [], article: undefined }),
      data,
      topicMaterial: async () => ({
        sentences: [
          {
            text: TOPIC_TEXT,
            marks: [
              [0, 6],
              [7, 9],
            ],
            source: "text",
            key: "fiets",
          },
          // More hit sentences, so the session has its five items.
          ...OTHER_HITS,
        ],
        words: [],
      }),
      evidence: () => ({ exercise }),
    });
    const exs = await practice.startTopicPractice({
      detects: ["inversion"],
      kinds: ["scramble"],
      topicId: "inversion",
    });
    const ex = exs.find((e) => e.key === "fiets");
    expect(ex).toMatchObject({
      kind: "scramble",
      key: "fiets",
      topic: "inversion",
      fromTopic: true,
    });
    return { repo, practice, ex: ex!, exercise };
  }

  const attempt = (answer: string) => ({ exerciseId: "x", answer, hintsUsed: 0, ms: 1200 });

  it("a topic answer schedules nothing and moves no stage", async () => {
    const { repo, practice, ex, exercise } = await topicSetup();
    const before = await practice.practiceLadder("fiets");
    const append = vi.spyOn(repo, "append");
    const result = await practice.answerExercise(ex, attempt(ex.answer));
    expect(result.correct).toBe(true);
    expect(result.next).toBeUndefined();
    const event = append.mock.calls.map((c) => c[0]).find((e) => e.type === "ExerciseAnswered");
    expect(event).toMatchObject({ key: "fiets", topic: "inversion", fromTopic: true });
    expect(event).not.toHaveProperty("state");
    expect(await repo.practiceItems("nl")).toEqual([]);
    const after = await practice.practiceLadder("fiets");
    expect(after.at).toEqual(before.at);
    expect(after.stage).toBe(before.stage);
    expect(exercise).not.toHaveBeenCalled();
    // The Elo replay still sees the answer.
    const answers = toEloAnswers(await repo.practiceAnswers("nl"), new Set(["scramble"]));
    expect(answers).toEqual([
      expect.objectContaining({ key: "fiets", result: 1, fromTopic: true }),
    ]);
  });

  it("a topic miss is not in the mistakes pile", async () => {
    const { practice, ex } = await topicSetup();
    const wrong = ex.pieces!.slice().reverse().join(" ");
    expect((await practice.answerExercise(ex, attempt(wrong))).correct).toBe(false);
    expect((await practice.lessonSources(null)).mistakes).toEqual([]);
  });

  it("a missed topic exercise does not come back as a lesson word", async () => {
    const { practice, ex } = await topicSetup();
    const lesson = await practice.startPractice({ size: 20 });
    expect(lesson.some((e) => e.key === "fiets")).toBe(true);
    // A topic exercise on a sentence (as the word kinds have); outside a topic session the same
    // exercise would come back and have another example.
    const shown = { ...ex, prompt: { ...ex.prompt, sentence: TOPIC_TEXT } };
    const plain = { ...shown };
    delete plain.topic;
    delete plain.fromTopic;
    expect(await practice.comeBack(plain)).not.toBeNull();
    expect(await practice.anotherExample(plain)).not.toBeNull();
    expect(await practice.comeBack(shown)).toBeNull();
    expect(await practice.anotherExample(shown)).toBeNull();
  });

  it("a word answered only in a topic session keeps your own reading sentence first", async () => {
    const { repo, practice, ex } = await topicSetup();
    const READ = "De fiets staat in de schuur.";
    await repo.append({
      type: "TextImported",
      textId: "t-fiets",
      title: "De fiets",
      lang: "nl",
      source: { kind: "paste" },
      content: READ,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "t-fiets",
      contentHash: contentHash(READ),
      tokens: tokenize(READ),
    });
    // Answered in the topic session only: the first lesson still starts from the text.
    await practice.answerExercise(ex, attempt(ex.answer));
    const lesson = await practice.startPractice({ size: 20 });
    const fiets = lesson.find((e) => e.key === "fiets" && e.prompt.sentence);
    expect(fiets?.prompt.sentence).toBe(READ);
  });

  it("an old topic scramble answer keeps its item", async () => {
    backend();
    // The other words of fiets's sentence are known, so its exercise can be made (and counts).
    const known = ["mijn", "staat", "in", "de", "schuur"].map(
      (k): [string, string, string, WordState] => [k, k, "de", "known"],
    );
    const { repo } = await setup([...WORDS, ...known]);
    const at = Date.now() - 2 * 86_400_000;
    // Made before this release: a topic scramble answered as a word, with a schedule.
    await repo.append({
      type: "ExerciseAnswered",
      lang: "nl",
      key: "fiets",
      skill: "form",
      kind: "scramble",
      grade: "good",
      correct: true,
      ms: 3000,
      at,
      state: {
        key: "fiets",
        skill: "form",
        due: at + 86_400_000,
        lastReview: at,
        stability: 1,
        difficulty: 5,
        elapsedDays: 0,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 2,
      },
    });
    const services = createLiveServices(repo);
    expect((await repo.practiceItems("nl")).map((i) => i.key)).toEqual(["fiets"]);
    expect((await services.practiceOverview()).due).toBe(1);
  });

  it("a topic-cloze session asks for no word data", async () => {
    const { repo } = await setup();
    const TEXT = "De sleutels liggen op tafel.";
    const dictionary = vi.fn(async () => ({}));
    const forms = vi.fn(async () => ({}));
    const listTexts = vi.spyOn(repo, "listTexts");
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary,
      composeGlosses: (info) => ({ glosses: info?.gloss ? [info.gloss] : [], article: undefined }),
      data: { ...data, forms },
      topicMaterial: async () => ({
        sentences: [
          {
            text: TEXT,
            translation: "The keys are on the table.",
            marks: [[19, 21]],
            source: "tatoeba",
            key: "op",
          },
          ...OTHER_CLOZES,
        ],
        words: [
          {
            key: "tafel",
            lemma: "tafel",
            pos: "NOUN",
            zipf: 5,
            sentence: { text: TEXT, target: [22, 27], source: "text" },
          },
        ],
      }),
    });
    const exs = await practice.startTopicPractice({
      detects: ["prepositions"],
      kinds: ["topic-cloze"],
      topicId: "prepositions",
    });
    expect(exs).toHaveLength(5);
    expect(dictionary).not.toHaveBeenCalled();
    expect(forms).not.toHaveBeenCalled();
    expect(listTexts).not.toHaveBeenCalled();
  });

  /** Live practice whose topic material is these scramble sentences (keyed by text or `mark`). */
  async function scramblePractice(
    texts: string[],
    mark?: string,
    extra: Partial<Parameters<typeof createLivePractice>[0]> = {},
  ) {
    const { repo } = await setup();
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: (info) => ({ glosses: info?.gloss ? [info.gloss] : [], article: undefined }),
      data,
      ...extra,
      topicMaterial: async () => ({
        sentences: texts.map((text) => {
          const at = mark ? text.indexOf(mark) : 0;
          const end = mark ? at + mark.length : text.indexOf(" ");
          return {
            text,
            marks: [[at, end]] as [number, number][],
            source: "text" as const,
            key: mark ?? text,
          };
        }),
        words: [],
      }),
    });
    return { repo, practice };
  }

  async function scrambleTopic(texts: string[], mark?: string) {
    const { practice } = await scramblePractice(texts, mark);
    return (size?: number) =>
      practice.startTopicPractice({
        detects: ["inversion"],
        kinds: ["scramble"],
        topicId: "inversion",
        ...(size ? { size } : {}),
      });
  }

  it("a session of fewer than 5 is empty", async () => {
    const start = await scrambleTopic([
      "Morgen ga ik naar school.",
      "Gisteren kocht hij een fiets.",
      "Vandaag werkt zij thuis.",
      "Straks eten wij samen.",
    ]);
    expect(await start()).toEqual([]);
  });

  const FOUR = [
    "Morgen ga ik naar school.",
    "Gisteren kocht hij een fiets.",
    "Vandaag werkt zij thuis.",
    "Straks eten wij samen.",
  ];
  const READY = { detects: ["inversion"], kinds: ["scramble" as const], topicId: "inversion" };

  it("a topic with 4 items is not ready for practice", async () => {
    const { practice } = await scramblePractice(FOUR);
    expect(await practice.topicPracticeReady(READY)).toBe(false);
  });

  it("a short topic whose server examples can't be reached says so", async () => {
    const { repo } = await setup();
    const make = (texts: string[]) =>
      createLivePractice({
        repo,
        lang: async () => "nl",
        model: async () => repo.learnerModel("nl"),
        dictionary: async () => ({}),
        composeGlosses: () => ({ glosses: [], article: undefined }),
        data,
        topicMaterial: async () => ({
          sentences: texts.map((text) => ({
            text,
            marks: [[0, text.indexOf(" ")]] as [number, number][],
            source: "text" as const,
            key: text,
          })),
          words: [],
          unreachable: true,
        }),
      });
    await expect(make(FOUR).topicPracticeReady(READY)).rejects.toMatchObject({
      unreachable: true,
    });
    await expect(make(FOUR).startTopicPractice(READY)).rejects.toMatchObject({
      unreachable: true,
    });
    // Five without the server: ready all the same.
    expect(await make([...FOUR, "Daarna leest hij een krant."]).topicPracticeReady(READY)).toBe(
      true,
    );
  });

  it("a topic with 5 items is ready for practice", async () => {
    const { practice } = await scramblePractice([...FOUR, "Daarna leest hij een krant."]);
    expect(await practice.topicPracticeReady(READY)).toBe(true);
  });

  it("the ready check asks for 10 examples, the session for its full count", async () => {
    const { repo } = await setup();
    const asked: (number | undefined)[] = [];
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data,
      topicMaterial: async (_detects, examples) => {
        asked.push(examples);
        return { sentences: [], words: [] };
      },
    });
    await practice.topicPracticeReady(READY);
    await practice.startTopicPractice(READY);
    expect(asked).toEqual([10, undefined]);
  });

  it("modal particles is not ready for a learner without texts: Tatoeba gives no words", async () => {
    // cloze-choice is a word kind: it is built from hit words in the learner's texts only.
    const tatoeba = [
      "Kom maar binnen.",
      "Doe toch niet zo raar.",
      "Dat weet je toch wel.",
      "Zeg het eens.",
      "Het is wel mooi.",
      "Wacht even.",
    ].map((text) => ({
      text,
      translation: "(en)",
      marks: [[0, text.indexOf(" ")]] as [number, number][],
      source: "tatoeba" as const,
      key: text.split(" ")[1]!,
    }));
    const { repo } = await setup();
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data,
      topicMaterial: async () => ({ sentences: tatoeba, words: [] }),
    });
    const opts = {
      detects: ["modal-particles"],
      kinds: ["cloze-choice" as const],
      topicId: "modal-particles",
    };
    expect(await practice.topicPracticeReady(opts)).toBe(false);
    expect(await practice.startTopicPractice(opts)).toEqual([]);
  });

  it("the ready check counts stored AI sentences and never asks the AI provider", async () => {
    const fill = vi.fn(async () => ({ sentences: [[]], accepted: 0, rejected: 0, requested: 1 }));
    // No AI provider: not ready, and an AI provider would fill it ("needs-ai").
    const { repo, practice } = await scramblePractice(FOUR, undefined, {
      aiSentences: { ready: () => false, fill },
    });
    expect(await practice.topicPracticeReady(READY)).toBe("needs-ai");
    expect(fill).not.toHaveBeenCalled();
    const text = "Daarna leest hij een krant.";
    await repo.append({
      type: "SentencesGenerated",
      lang: "nl",
      key: "",
      topic: "inversion",
      sentences: [{ text, marks: [[0, 6]], note: "verb second" }],
      provider: "custom",
      model: "fake",
    });
    expect(await practice.topicPracticeReady(READY)).toBe(true);
    expect(fill).not.toHaveBeenCalled();
  });

  it("conditional inversion with no sentences is ready with an AI provider, without one not", async () => {
    // Tatoeba has none: the session would ask the AI to fill it. The check never asks.
    const opts = {
      detects: ["conditional-inversion"],
      kinds: ["scramble" as const],
      topicId: "conditional-inversion",
    };
    const fill = vi.fn(async () => ({ sentences: [[]], accepted: 0, rejected: 0, requested: 1 }));
    const withAI = await scramblePractice([], undefined, {
      aiSentences: { ready: () => true, fill },
    });
    expect(await withAI.practice.topicPracticeReady(opts)).toBe(true);
    expect(fill).not.toHaveBeenCalled();
    const withoutAI = await scramblePractice([], undefined, {
      aiSentences: { ready: () => false, fill },
    });
    expect(await withoutAI.practice.topicPracticeReady(opts)).toBe("needs-ai");
    const noProvider = await scramblePractice([]);
    expect(await noProvider.practice.topicPracticeReady(opts)).toBe(false);
  });

  it("a topic-cloze page never counts on AI sentences", async () => {
    const fill = vi.fn(async () => ({ sentences: [[]], accepted: 0, rejected: 0, requested: 1 }));
    const { practice } = await scramblePractice([], undefined, {
      aiSentences: { ready: () => true, fill },
    });
    const opts = { detects: ["prepositions"], topicId: "prepositions" };
    expect(await practice.topicPracticeReady({ ...opts, kinds: ["topic-cloze"] })).toBe(false);
    expect(await practice.topicPracticeReady({ ...opts, kinds: ["topic-cloze", "scramble"] })).toBe(
      true,
    );
    expect(fill).not.toHaveBeenCalled();
  });

  it("a topic with stored AI sentences is not ready on AI it would not ask for again", async () => {
    // One stored set: the session reuses it and asks for no more, so 4 + 0 new stays under 5.
    const fill = vi.fn(async () => ({ sentences: [[]], accepted: 0, rejected: 0, requested: 1 }));
    const { repo, practice } = await scramblePractice(FOUR.slice(0, 3), undefined, {
      aiSentences: { ready: () => true, fill },
    });
    await repo.append({
      type: "SentencesGenerated",
      lang: "nl",
      key: "",
      topic: "inversion",
      sentences: [{ text: "Daarna leest hij een krant.", marks: [[0, 6]], note: "verb second" }],
      provider: "custom",
      model: "fake",
    });
    expect(await practice.topicPracticeReady(READY)).toBe(false);
    expect(fill).not.toHaveBeenCalled();
  });

  it("an AI provider would not help a topic that holds AI sentences or takes none", async () => {
    const fill = vi.fn(async () => ({ sentences: [[]], accepted: 0, rejected: 0, requested: 1 }));
    // No provider, one stored set: a session would reuse it and ask for no more.
    const { repo, practice } = await scramblePractice(FOUR.slice(0, 3), undefined, {
      aiSentences: { ready: () => false, fill },
    });
    await repo.append({
      type: "SentencesGenerated",
      lang: "nl",
      key: "",
      topic: "inversion",
      sentences: [{ text: "Daarna leest hij een krant.", marks: [[0, 6]], note: "verb second" }],
      provider: "custom",
      model: "fake",
    });
    expect(await practice.topicPracticeReady(READY)).toBe(false);
    // The topic cloze takes no AI sentence.
    const cloze = await scramblePractice([], undefined, {
      aiSentences: { ready: () => false, fill },
    });
    expect(
      await cloze.practice.topicPracticeReady({
        detects: ["prepositions"],
        kinds: ["topic-cloze"],
        topicId: "prepositions",
      }),
    ).toBe(false);
    expect(fill).not.toHaveBeenCalled();
  });

  it("a negation session whose sentences are all marked niet is full", async () => {
    const start = await scrambleTopic(
      [
        "Ik woon niet in Utrecht.",
        "Het boek ligt niet in de kast.",
        "Wij zitten niet in de tuin.",
        "Zij werkt niet in een winkel.",
        "De melk staat niet in de koelkast.",
        "Hij zwemt niet in de zee.",
        "De kat slaapt niet in de mand.",
        "Er staat niet veel water in het glas.",
        "Mijn broer belt niet vaak.",
        "Wij eten vandaag niet thuis.",
      ],
      "niet",
    );
    const out = await start();
    expect(out).toHaveLength(10);
    expect(out.every((e) => e.kind === "scramble" && e.key === "niet")).toBe(true);
  });

  it("a topic session starts with sentences of words the learner knows", async () => {
    // huis, boom and boek are known (recall 0.95); fiets, tuin and brug are not (0.4).
    const easy = [
      "Daar is het huis.",
      "Daar staat de boom.",
      "Hier ligt het boek.",
      "Nu zie ik de boom.",
      "Toen las ik het boek.",
    ];
    const hard = [
      "Morgen fietsen wij door de tuin naar de brug.",
      "Gisteren stond mijn fiets bij de brug in de tuin.",
      "Vandaag bouwen zij een brug over de tuinvijver.",
      "Straks schilderen wij de fiets en de brug.",
      "Daarna planten wij bomen in de tuin bij de brug.",
    ];
    const start = await scrambleTopic([...hard, ...easy]);
    const out = await start(5);
    expect(out.map((e) => e.answer).sort()).toEqual([...easy].sort());
  });

  it("KNOWN_KINDS keeps a topic-cloze answer in the Elo replay", async () => {
    const { repo } = await setup();
    const TEXT = "De sleutels liggen op tafel.";
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: (info) => ({ glosses: info?.gloss ? [info.gloss] : [], article: undefined }),
      data,
      topicMaterial: async () => ({
        sentences: [
          {
            text: TEXT,
            translation: "The keys are on the table.",
            marks: [[19, 21]],
            source: "text",
            key: "op",
          },
          ...OTHER_CLOZES,
        ],
        words: [],
      }),
    });
    const exs = await practice.startTopicPractice({
      detects: ["prepositions"],
      kinds: ["topic-cloze"],
      topicId: "prepositions",
    });
    const ex = exs.find((e) => e.key === "op");
    expect(ex).toMatchObject({ kind: "topic-cloze", key: "op", answer: "op", fromTopic: true });
    await practice.answerExercise(ex!, attempt("op"));
    expect(toEloAnswers(await repo.practiceAnswers("nl"), KNOWN_KINDS)).toEqual([
      expect.objectContaining({ key: "op", kind: "topic-cloze", result: 1, fromTopic: true }),
    ]);
  });
});

/** Words and full stops, one sentence per full stop, as the language server splits them. */
function tokenize(text: string): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sent = 0;
  for (const m of text.matchAll(/\p{L}+|[.]/gu)) {
    const word = m[0] !== ".";
    const i = out.length;
    out.push({
      i,
      text: m[0],
      lemma: m[0].toLowerCase(),
      alt_lemmas: [],
      pos: word ? "NOUN" : "PUNCT",
      morph: "",
      dep: "",
      head: i,
      sent,
      start: m.index,
      end: m.index + m[0].length,
      is_word: word,
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: 4,
    });
    if (!word) sent += 1;
  }
  return out;
}
