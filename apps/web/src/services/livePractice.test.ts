import {
  type AnalyzedToken,
  DEFAULT_FSRS_PARAMS,
  nextStudyDayStart,
  notBefore,
  practiceParamsKey,
  review,
  studyDayStart,
  type Exercise,
  type WordState,
  levelKnown,
  rungCounts,
} from "@app/core";
import { type AppEvent, type VuurtorenRepository, contentHash, createRepository } from "@app/db";
import { NlpError, type NlpClient, type PracticeData } from "@app/nlp-client";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createLiveGrammar } from "./liveGrammar.js";
import { chunkText } from "./liveTexts.js";
import { createLiveServices } from "./live.js";
import { KNOWN_KINDS, createLivePractice, locateWord } from "./livePractice.js";
import { toEloAnswers } from "./lessonSignals.js";
import { GRAMMAR_LEVELS } from "./grammarLevels.js";
import type { RunOptimizer } from "../native/optimizer.js";
import * as todayKit from "./todayTestKit.js";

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
    expect((await services.lessonSources!()).weak).toEqual({ topic: "de-het", misses: 2 });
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

  it("asks the server for sentences while the dictionary has not answered yet", async () => {
    const be = backend();
    const { services } = await setup();
    const answer = be.fetchFn.getMockImplementation() as typeof fetch;
    let askedByThen: string[] = [];
    be.fetchFn.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      const answered = await answer(url, init);
      if (String(url).endsWith("/gloss")) {
        await new Promise((done) => setTimeout(done, 200));
        askedByThen = [...be.paths];
      }
      return answered;
    });
    expect((await services.startPractice({ size: 20 })).length).toBeGreaterThan(3);
    expect(askedByThen).toEqual(["/gloss", "/sentences"]);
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

  it("does not count a sentence as shown when its answer could not be saved", async () => {
    backend();
    const { repo } = await setup();
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
    const services = createLiveServices(repo, { platform: { fetch, storage } });
    const lesson = await services.startPractice({ size: 8, skills: ["recall"] });
    const ex = lesson.find((x) => x.prompt.sentence)!;
    const kept = () => JSON.stringify([...data].filter(([, v]) => v.includes(ex.prompt.sentence!)));
    const before = kept();
    vi.spyOn(repo, "append").mockRejectedValueOnce(new Error("disk full"));
    const attempt = { exerciseId: ex.id, answer: ex.answer, hintsUsed: 0, ms: 1500 };
    await expect(services.answerExercise(ex, attempt)).rejects.toThrow("disk full");
    expect(kept()).toBe(before);
    await services.answerExercise(ex, attempt);
    expect(kept()).not.toBe(before);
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
    // The tuned schedule, and never before tomorrow (S3).
    const own = review(undefined, first!.key, "gender", right.grade, at, tuned);
    expect(right.next).toEqual(notBefore(own, nextStudyDayStart(at)));
    expect(right.next!.stability).not.toBeCloseTo(
      review(undefined, first!.key, "gender", right.grade, at).stability,
      3,
    );
  });

  it("reads the tuned values again after a read that failed at the start of the lesson", async () => {
    backend();
    const { repo, services } = await setup();
    const tuned = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 2 ? 9 : w));
    const tune = (params: number[]) =>
      repo.append({
        type: "FsrsParamsSet",
        lang: practiceParamsKey("nl", "gender"),
        params,
        reviews: 400,
        historySize: 400,
      });
    await tune(tuned);
    const read = vi.spyOn(repo, "fsrsParams").mockRejectedValue(new Error("busy"));
    const lesson = await services.startPractice({ size: 5, skills: ["gender"] });
    const answered = (ex: Exercise) =>
      services.answerExercise(ex, {
        exerciseId: ex.id,
        answer: ex.answer,
        hintsUsed: 0,
        ms: 1500,
      });
    await expect(answered(lesson[0]!)).rejects.toThrow("busy");
    read.mockRestore();
    // The next answers have them, and keep them when a tuning ends during the lesson.
    for (const ex of lesson.slice(0, 2)) {
      const { next, grade } = await answered(ex);
      const own = review(undefined, ex.key, "gender", grade, next!.lastReview!, tuned);
      expect(next!.stability).toBe(own.stability);
      await tune(DEFAULT_FSRS_PARAMS.map((w, i) => (i === 2 ? 5 : w)));
    }
  });

  describe("tuning the skills by itself", () => {
    const TUNED = DEFAULT_FSRS_PARAMS.map((w, i) => (i === 8 ? w + 0.5 : w));
    /** 400 answers in one skill, so it is due, and an optimizer that waits for `finish`. */
    async function withDueSkill() {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      onTestFinished(() => void vi.useRealTimers());
      const { repo } = await setup();
      const start = Date.now() - 200 * 86_400_000;
      await repo.appendAll(
        Array.from({ length: 400 }, (_, i): AppEvent => {
          const [key, at] = [`w${i % 80}`, start + i * 86_400_000 * 0.4];
          return {
            type: "ExerciseAnswered",
            lang: "nl",
            key,
            skill: "gender",
            kind: "gender",
            grade: "good",
            correct: true,
            ms: 1000,
            at,
            state: review(undefined, key, "gender", "good", at),
          };
        }),
      );
      let finish = () => {};
      const optimizer = vi.fn(
        () =>
          new Promise<Awaited<ReturnType<RunOptimizer>>>((done) => {
            finish = () =>
              done({
                params: TUNED,
                reviews: 400,
                logLoss: 0.3,
                rmse: 0.05,
                previousLogLoss: 0.4,
                previousRmse: 0.05,
                improved: true,
              });
          }),
      );
      const before = new Map((await repo.practiceItems("nl")).map((i) => [i.key, i]));
      const log = vi.spyOn(repo, "practiceLog");
      const practice = createLivePractice({
        repo,
        lang: async () => "nl",
        model: async () => repo.learnerModel("nl"),
        dictionary: async (lemmas) =>
          Object.fromEntries(
            lemmas.map((w) => [w, [{ pos: "noun", glosses: [w], article: "de" }]]),
          ),
        composeGlosses: (info) => ({ glosses: info?.gloss ? [info.gloss] : [], article: "de" }),
        data: {
          forms: async () => ({}),
          sentences: async () => ({}),
          similar: async () => ({}),
          degraded: () => false,
        } as unknown as PracticeData,
        optimizer,
      });
      /** Reads of the whole answer log. */
      const reads = () => log.mock.calls.filter(([, n]) => n !== 1).length;
      /** Answers right; true when the word is scheduled with the tuned parameters. */
      const tunedFor = async (ex: Exercise) => {
        const attempt = { exerciseId: ex.id, answer: ex.answer, hintsUsed: 0, ms: 1500 };
        const { next, grade } = await practice.answerExercise(ex, attempt);
        const was = before.get(ex.key);
        const by = (params?: readonly number[]) =>
          review(was, ex.key, "gender", grade, next!.lastReview!, params).stability;
        expect(by(TUNED)).not.toBeCloseTo(by(), 1);
        expect([by(TUNED), by()]).toContain(next!.stability);
        return next!.stability === by(TUNED);
      };
      return { practice, optimizer, reads, tunedFor, finish: () => finish() };
    }

    it("waits 20 s after the start, however often the overview is read", async () => {
      const t = await withDueSkill();
      await t.practice.practiceOverview();
      await vi.advanceTimersByTimeAsync(15_000);
      await t.practice.practiceOverview();
      await vi.advanceTimersByTimeAsync(4_900);
      expect(t.reads()).toBe(0);
      await vi.advanceTimersByTimeAsync(200);
      await vi.waitFor(() => expect(t.optimizer).toHaveBeenCalledTimes(1));
      await t.practice.practiceOverview();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.reads()).toBe(1);
    });

    it("starts when a lesson opens, and that lesson keeps the values it began with", async () => {
      const t = await withDueSkill();
      await t.practice.practiceOverview();
      const lesson = await t.practice.startPractice({ size: 5, skills: ["gender"] });
      expect(lesson.length).toBeGreaterThan(1);
      await vi.waitFor(() => expect(t.optimizer).toHaveBeenCalledTimes(1));
      expect(await t.tunedFor(lesson[0]!)).toBe(false);
      t.finish();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.optimizer).toHaveBeenCalledTimes(1);
      expect(await t.tunedFor(lesson[1]!)).toBe(false);
      const next = await t.practice.startPractice({ size: 5, skills: ["gender"] });
      const other = next.find((e) => e.key !== lesson[0]!.key && e.key !== lesson[1]!.key)!;
      expect(await t.tunedFor(other)).toBe(true);
    });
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
      // New words are as before.
      expect(o.newAvailable).toBe(2);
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
      expect((await services.lessonSources!()).tomorrow).toEqual(["kat"]);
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
      evidence: () => ({ exercise, introduce: exercise, correct: exercise }),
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
    expect(after).toEqual(before);
    expect(exercise).not.toHaveBeenCalled();
    // The Elo replay still sees the answer.
    const answers = toEloAnswers(await repo.practiceAnswers("nl"), new Set(["scramble"]));
    expect(answers).toEqual([
      expect.objectContaining({ key: "fiets", result: 1, fromTopic: true }),
    ]);
  });

  it("a topic answer that was misheard counts once in the score, as right", async () => {
    const { repo, practice, ex, exercise } = await topicSetup();
    expect((await practice.answerExercise(ex, attempt("fout"))).correct).toBe(false);
    const fixed = await practice.answerExercise(ex, { ...attempt(ex.answer), saidRight: true });
    expect(fixed.correct).toBe(true);
    expect((await repo.topicScores("nl", Date.now()))["inversion"]).toMatchObject({
      answers: 1,
      right: 1,
    });
    expect(exercise).not.toHaveBeenCalled();
  });

  it("a second go of a topic that was misheard still counts for no score", async () => {
    const { repo, practice, ex } = await topicSetup();
    const again = { ...ex, id: `${ex.id}-again`, repeat: true as const };
    await practice.answerExercise(again, attempt("fout"));
    await practice.answerExercise(again, { ...attempt(ex.answer), saidRight: true });
    expect((await repo.practiceAnswers("nl")).map((a) => [a.result, a.topic])).toEqual([
      [1, undefined],
    ]);
    expect((await repo.topicScores("nl", Date.now()))["inversion"]).toBeUndefined();
  });

  it("a topic miss is not in the mistakes pile", async () => {
    const { practice, ex } = await topicSetup();
    const wrong = ex.pieces!.slice().reverse().join(" ");
    expect((await practice.answerExercise(ex, attempt(wrong))).correct).toBe(false);
    expect((await practice.lessonSources()).weak).toBeNull();
  });

  it("a missed topic exercise comes back in its topic, never as a lesson word", async () => {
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
    const back = (await practice.comeBack(shown))!;
    expect(back).toMatchObject({ topic: "inversion", fromTopic: true, repeat: true });
    expect(back.id.endsWith("-again")).toBe(true);
    expect(await practice.anotherExample(shown)).toBeNull();
    // After the app starts again the session is not known any more: the same sentence.
    const later = await topicSetup();
    const other = { ...later.ex, topic: "negation" };
    expect(await later.practice.comeBack(other)).toMatchObject({ answer: other.answer });
    // A word of a lesson that is not known any more: the same exercise too.
    expect(await later.practice.comeBack(plain)).toMatchObject({
      key: plain.key,
      id: `${plain.id}-again`,
      repeat: true,
    });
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

describe("topic sentences (400 a topic, none twice within 60 days)", () => {
  const DAY = 86_400_000;
  const NOW = Date.UTC(2026, 11, 22, 12);
  const READY_KEY = "vuurtoren.topicReady";
  const USED_KEY = "vuurtoren.topicUsed";

  function memory(seed: Record<string, string> = {}) {
    const m = new Map(Object.entries(seed));
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  }

  const topicAnswersAt = (topic: string, n: number, at: number): AppEvent[] =>
    Array.from({ length: n }, (_, i) => ({
      type: "ExerciseAnswered",
      lang: "nl",
      key: `k${i}`,
      skill: "recognition",
      kind: "scramble",
      grade: "good",
      correct: true,
      ms: 1000,
      at: at + i,
      topic,
      fromTopic: true,
    })) as AppEvent[];

  /** A sentence of its own for every `i`, short enough for a scramble. */
  const line = (topic: string, i: number) => `Wij zien ${topic} nummer ${i} niet.`;

  async function practiceSetup(
    o: {
      libraryHits?: Record<string, number>;
      serverExamples?: Record<string, number>;
      storage?: Record<string, string> | ReturnType<typeof memory>;
      events?: AppEvent[];
    } = {},
  ) {
    const repo = await createRepository(await createNodeDriver(":memory:"));
    repoToClose = repo;
    for (const [topic, n] of Object.entries(o.libraryHits ?? {})) {
      const lines = Array.from({ length: n }, (_, i) => line(`tekst${topic}`, i));
      const content = lines.join(" ");
      const textId = `t-${topic}`;
      await repo.append({
        type: "TextImported",
        textId,
        title: textId,
        lang: "nl",
        source: { kind: "paste" },
        content,
      });
      await repo.append({
        type: "TextAnalyzed",
        textId,
        contentHash: contentHash(content),
        tokens: tokenize(content),
      });
      await repo.saveTextGrammar({
        textId,
        contentHash: contentHash(content),
        version: 2,
        hits: lines.map((l, i) => {
          const start = content.indexOf(l);
          return { topic, tokens: [i * 6], sent: i, start, end: start + l.length, note: "" };
        }),
      });
    }
    // Together: one by one each answer counts its topic and its day again.
    await repo.appendAll(o.events ?? []);
    const server = { examples: o.serverExamples ?? {}, down: false, asked: 0 };
    const client = {
      url: "http://nlp",
      grammarExamples: async (topic: string, limit: number) => {
        server.asked++;
        if (server.down) throw new NlpError("unreachable", null);
        return Array.from({ length: Math.min(limit, server.examples[topic] ?? 0) }, (_, i) => ({
          text: line(topic, i),
          translation: `no ${i}`,
          marks: [[0, 3]] as [number, number][],
          note: "",
          source: "tatoeba" as const,
        }));
      },
      grammar: async () => {
        throw new Error("no grammar requests here");
      },
    } as unknown as NlpClient;
    const storage =
      o.storage && "getItem" in o.storage
        ? (o.storage as ReturnType<typeof memory>)
        : memory(o.storage as Record<string, string> | undefined);
    const clock = { now: NOW };
    const grammar = createLiveGrammar({
      repo,
      nlp: async () => client,
      view: async () => null,
      model: async () => new Map(),
      chunkText,
      translate: async () => new Map(),
    });
    const practice = createLivePractice({
      repo,
      storage,
      now: () => clock.now,
      lang: async () => "nl",
      model: async () => new Map(),
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data: { forms: async () => ({}) } as unknown as PracticeData,
      topicMaterial: grammar.topicMaterial,
    });
    return { repo, practice, storage, server, clock };
  }

  const topicOpts = (topicId: string, size = 8) => ({
    detects: [topicId],
    kinds: ["scramble" as const],
    topicId,
    size,
  });
  const sentencesOf = (xs: { answer: string }[]) => xs.map((x) => x.answer);
  const stored = (storage: ReturnType<typeof memory>, key: string) =>
    JSON.parse(storage.getItem(key)!) as Record<string, Record<string, number>>;

  it("fresh is what is there minus 60 days of answers", async () => {
    const { practice, server } = await practiceSetup({
      libraryHits: { negation: 3 },
      storage: { [READY_KEY]: JSON.stringify({ negation: { examples: 30, at: NOW } }) },
      events: [
        ...topicAnswersAt("negation", 8, NOW - 5 * DAY),
        ...topicAnswersAt("negation", 8, NOW - 70 * DAY),
      ],
    });
    expect(await practice.freshCount("negation")).toBe(25);
    expect(server.asked).toBe(0);
  });

  it("fresh is never under 0, and a topic nothing is known about has 0", async () => {
    const { practice } = await practiceSetup({
      events: topicAnswersAt("negation", 8, NOW - DAY),
    });
    expect(await practice.freshCount("negation")).toBe(0);
    expect(await practice.freshCount("modal-verbs")).toBe(0);
    expect(await practice.freshCount("no-such-topic")).toBe(0);
  });

  it("many topics at once read the answers once", async () => {
    const { repo, practice } = await practiceSetup({
      libraryHits: { negation: 3 },
      events: topicAnswersAt("negation", 1, NOW - DAY),
    });
    const answers = vi.spyOn(repo, "topicAnswers");
    const counts = await Promise.all(
      ["negation", "modal-verbs", "negation"].map((t) => practice.freshCount(t)),
    );
    expect(counts).toEqual([2, 0, 2]);
    expect(answers).toHaveBeenCalledTimes(1);
  });

  it("counts 54 topics over a log of 20,000 answers with one read", async () => {
    const topics = Object.keys(GRAMMAR_LEVELS).slice(0, 54);
    const { repo, practice } = await practiceSetup({
      libraryHits: Object.fromEntries(topics.map((t) => [t, 100])),
      events: Array.from({ length: 20_000 }, (_, i) =>
        topicAnswersAt(topics[i % 54]!, 1, NOW - (i % 120) * DAY - i),
      ).flat(),
    });
    const answers = vi.spyOn(repo, "topicAnswers");
    const counts = await Promise.all(topics.map((t) => practice.freshCount(t)));
    expect(counts).toHaveLength(54);
    expect(answers).toHaveBeenCalledTimes(1);
  }, 120_000);

  it("two lessons on one topic share no sentence", async () => {
    const { practice } = await practiceSetup({ serverExamples: { negation: 40 } });
    const a = sentencesOf(await practice.startTopicPractice(topicOpts("negation")));
    const b = sentencesOf(await practice.startTopicPractice(topicOpts("negation")));
    expect([a.length, b.length]).toEqual([8, 8]);
    expect(a.filter((x) => b.includes(x))).toEqual([]);
  });

  it("uses old sentences again when fewer than 5 unused are left", async () => {
    const { practice } = await practiceSetup({ serverExamples: { negation: 12 } });
    await practice.startTopicPractice(topicOpts("negation"));
    expect(await practice.startTopicPractice(topicOpts("negation"))).toHaveLength(8);
  });

  it("a sentence is free again after 60 days, and older days are dropped", async () => {
    const { practice, storage, clock } = await practiceSetup({
      serverExamples: { negation: 8, "modal-verbs": 8 },
    });
    await practice.startTopicPractice(topicOpts("negation"));
    clock.now = NOW + 61 * DAY;
    await practice.startTopicPractice(topicOpts("modal-verbs"));
    expect(Object.keys(stored(storage, USED_KEY))).toEqual(["modal-verbs"]);
  });

  it("the ready check records no sentence as used", async () => {
    const { practice, storage } = await practiceSetup({ serverExamples: { negation: 6 } });
    await practice.topicPracticeReady(topicOpts("negation"));
    expect(storage.getItem(USED_KEY)).toBeNull();
  });

  it("a topic with word exercises only counts no server examples: it cannot use them", async () => {
    const { practice, storage } = await practiceSetup({
      libraryHits: { "perfect-tense": 2 },
      serverExamples: { "perfect-tense": 40 },
    });
    const opts = { ...topicOpts("perfect-tense"), kinds: ["perfect" as const] };
    expect(await practice.topicPracticeReady(opts)).toBe(false);
    expect(await practice.startTopicPractice(opts)).toEqual([]);
    expect(stored(storage, READY_KEY)["perfect-tense"]).toEqual({ examples: 0, at: NOW });
    expect(await practice.freshCount("perfect-tense")).toBe(2);
  });

  it("about half of a lesson comes from the learner's own texts, also beside 400 server examples", async () => {
    const { practice } = await practiceSetup({
      libraryHits: { negation: 40 },
      serverExamples: { negation: 400 },
    });
    for (let i = 0; i < 3; i++) {
      const had = sentencesOf(await practice.startTopicPractice(topicOpts("negation", 10)));
      expect(had).toHaveLength(10);
      expect(had.filter((x) => x.includes("tekst"))).toHaveLength(5);
    }
  });

  it("a readiness check stores its server examples for the topic", async () => {
    const { practice, storage } = await practiceSetup({ serverExamples: { negation: 6 } });
    await practice.topicPracticeReady(topicOpts("negation"));
    expect(stored(storage, READY_KEY)["negation"]).toEqual({ examples: 6, at: NOW });
  });

  it("a lesson stores all the server has, and a later check of 10 does not lower it", async () => {
    const { practice, storage, server } = await practiceSetup({
      serverExamples: { negation: 120 },
    });
    await practice.startTopicPractice(topicOpts("negation"));
    await practice.topicPracticeReady(topicOpts("negation"));
    expect(stored(storage, READY_KEY)["negation"]!["examples"]).toBe(120);
    // A server with fewer than asked for says how many it has.
    server.examples = { negation: 7 };
    await practice.topicPracticeReady(topicOpts("negation"));
    expect(stored(storage, READY_KEY)["negation"]!["examples"]).toBe(7);
  });

  it("an offline check keeps the stored count", async () => {
    const { practice, storage, server } = await practiceSetup({
      storage: { [READY_KEY]: JSON.stringify({ negation: { examples: 30, at: NOW } }) },
    });
    server.down = true;
    await expect(practice.topicPracticeReady(topicOpts("negation"))).rejects.toMatchObject({
      unreachable: true,
    });
    expect(stored(storage, READY_KEY)["negation"]!["examples"]).toBe(30);
  });

  it("starts the lesson with broken storage", async () => {
    const { practice } = await practiceSetup({
      serverExamples: { negation: 8 },
      storage: { [READY_KEY]: "{nope", [USED_KEY]: JSON.stringify({ negation: 5 }) },
    });
    expect(await practice.startTopicPractice(topicOpts("negation"))).toHaveLength(8);
    expect(await practice.freshCount("negation")).toBe(8);
  });

  it("starts the lesson with blocked or full storage", async () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    const { practice } = await practiceSetup({
      serverExamples: { negation: 8 },
      storage: { getItem: refuse, setItem: refuse, removeItem: refuse },
    });
    expect(await practice.startTopicPractice(topicOpts("negation"))).toHaveLength(8);
    expect(await practice.freshCount("negation")).toBe(0);
  });

  it("counts the first 4 topics without a lately stored count, past the ones that cannot use them", async () => {
    const { practice, storage, server } = await practiceSetup({
      serverExamples: { negation: 12, "modal-verbs": 9 },
      storage: {
        [READY_KEY]: JSON.stringify({
          questions: { examples: 0, at: NOW - 5 * DAY },
          negation: { examples: 1, at: NOW - 31 * DAY },
        }),
      },
    });
    const order = ["de-het", "questions", "negation", "modal-verbs", "numbers", "imperative"];
    expect(await practice.countTopics([...order, "present-tense"])).toBe(true);
    const counts = stored(storage, READY_KEY);
    expect(counts["negation"]).toEqual({ examples: 10, at: NOW });
    expect(counts["modal-verbs"]).toEqual({ examples: 9, at: NOW });
    expect(Object.keys(counts).sort()).toEqual(
      ["imperative", "modal-verbs", "negation", "numbers", "questions"].sort(),
    );
    // The next day only the one that is left is asked.
    server.asked = 0;
    await practice.countTopics([...order, "present-tense"]);
    expect(server.asked).toBe(1);
  });

  it("stops counting at the first topic without an answer", async () => {
    const { practice, storage, server } = await practiceSetup();
    server.down = true;
    const count = practice.countTopics(["negation", "modal-verbs", "questions"]);
    expect(await count.catch(() => false)).toBe(false);
    expect(server.asked).toBe(1);
    expect(storage.getItem(READY_KEY)).toBeNull();
  });
});

describe("one credit rung for every word count", () => {
  afterEach(todayKit.closeAll);

  const { DAY0, DAY, MIN } = todayKit;
  /** A learner who started today, with "huis" and "brug" among the starter words. */
  const started: AppEvent = { type: "SettingChanged", key: "start:nl", value: DAY0 };
  const starter = todayKit.starterList(1, 20, { 3: "huis", 4: "brug" });
  const setup = (events: AppEvent[]) =>
    todayKit.todaySetup({
      events: [started, ...events],
      starter,
      practice: { starter: { words: async () => starter, stop: async () => "A1" } },
    });
  const mark = (key: string): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state: "known",
  });
  /** A card that Anki-like review holds as known, as one moved in from a deck does. */
  const knownCard = (key: string, id: number) =>
    todayKit.cards([{ key, id, due: DAY0 + 40 * DAY, lastReview: DAY0 - DAY, stability: 60 }]);
  const right = (key: string, at: number, kind = "meaning-choice") =>
    todayKit.answered(key, at, { kind });
  const rowOf = async (kit: todayKit.TodayKit, key: string) =>
    (await kit.services.wordRungs()).find((r) => r.key === key);

  it("counts a word taught here after 2 days right at Understand", async () => {
    const kit = await setup([]);
    await kit.repo.append(right("huis", kit.clock.now()));
    expect(levelKnown(await kit.services.wordRungs(), "A1")).toBe(0);
    kit.clock.set(kit.clock.now() + DAY);
    await kit.repo.append(right("huis", kit.clock.now()));
    expect(levelKnown(await kit.services.wordRungs(), "A1")).toBe(1);
  });

  it("counts a word whose card is known for Understand, and not for Build", async () => {
    const kit = await setup([knownCard("huis", 7000)]);
    const { pKnown } = (await kit.repo.word("nl", "huis"))!;
    expect(pKnown).toBeGreaterThan(0.5);
    expect(await rowOf(kit, "huis")).toEqual({
      key: "huis",
      rank: 3,
      credit: 1,
      use: false,
      pKnown,
    });
    expect(rungCounts(await kit.services.wordRungs())).toEqual([1, 0, 0, 0]);
  });

  it("gives the word card what Progress counts", async () => {
    const kit = await setup([
      // Reached before the start day.
      right("w1", DAY0 - DAY, "cloze-typed"),
      mark("w2"),
      knownCard("brug", 7000),
      right("huis", DAY0 + MIN),
      right("huis", DAY0 + DAY + MIN),
      right("w5", DAY0 + MIN, "use"),
      right("w6", DAY0 + MIN),
    ]);
    kit.clock.set(DAY0 + 2 * DAY);
    const rows = await kit.services.wordRungs();
    expect(Object.fromEntries(rows.map((r) => [r.key, [r.credit, r.use]]))).toEqual({
      w1: [3, false],
      w2: [1, false],
      brug: [1, false],
      huis: [1, false],
      w5: [0, true],
      w6: [0, false],
    });
    for (const r of rows) expect(await kit.services.creditRung(r.key)).toBe(r.credit);
    expect(await kit.services.creditRung("w9")).toBe(0);
  });

  it("gives a word the best credit of its meanings", async () => {
    const kit = await setup([
      todayKit.cards([{ key: "bank", id: 7000 }]),
      knownCard("bank~bench", 7001),
    ]);
    expect(await kit.services.creditRung("bank")).toBe(1);
    expect(await kit.services.creditRung("bank~bench")).toBe(1);
    expect(rungCounts(await kit.services.wordRungs())).toEqual([1, 0, 0, 0]);
  });

  it("counts an answer to a word that was merged away for the word that stayed", async () => {
    const kit = await setup([
      todayKit.cards([
        { key: "fiets", id: 7000 },
        { key: "fietsen", id: 7001 },
      ]),
      right("fietsen", DAY0 + MIN),
      right("fietsen", DAY0 + DAY + MIN),
    ]);
    kit.clock.set(DAY0 + 2 * DAY);
    await todayKit.joinWords(kit.repo, "fiets", "fietsen");
    const [stayed, went] = (await kit.repo.nativeWordsNow("nl")).has("fietsen")
      ? ["fiets", "fietsen"]
      : ["fietsen", "fiets"];
    expect((await kit.services.wordRungs()).map((r) => r.key)).not.toContain(went);
    expect(await rowOf(kit, stayed)).toMatchObject({ credit: 1 });
    expect(await kit.services.creditRung(went)).toBe(1);
  });

  it("counts a merged word once, also when its note answers to both names", async () => {
    const kit = await setup([
      todayKit.cards([
        { key: "fiets", id: 7000, due: DAY0 + 40 * DAY, lastReview: DAY0 - DAY, stability: 60 },
        { key: "fietsen", id: 7001 },
      ]),
    ]);
    await todayKit.joinWords(kit.repo, "fiets", "fietsen");
    const rows = await kit.services.wordRungs();
    expect(rows.map((r) => [r.key, r.credit])).toEqual([["fiets", 1]]);
  });

  it("leaves an ignored word out of every count", async () => {
    const kit = await setup([
      right("huis", DAY0 + MIN),
      right("huis", DAY0 + DAY + MIN),
      knownCard("brug", 7000),
      { type: "WordStateSet", lang: "nl", key: "huis", state: "ignored" },
      { type: "WordStateSet", lang: "nl", key: "brug", state: "ignored" },
    ]);
    kit.clock.set(DAY0 + 2 * DAY);
    expect(await kit.services.wordRungs()).toEqual([]);
    expect(await kit.services.creditRung("huis")).toBe(0);
  });

  const review = todayKit.reviewed;
  const newCards = (...keys: string[]) =>
    todayKit.cards(keys.map((key, i) => ({ key, id: 7000 + i })));

  it("two days remembered on a flashcard are Understand, one day nothing", async () => {
    const kit = await setup([
      newCards("huis", "brug", "fiets"),
      review(7000, DAY0 + MIN),
      review(7001, DAY0 + MIN),
      review(7002, DAY0 + MIN, 1),
    ]);
    kit.clock.set(DAY0 + DAY + 2 * MIN);
    // A word that was only answered on its card has a row too: it is on its way.
    expect((await kit.services.wordRungs()).map((r) => [r.key, r.credit])).toEqual(
      expect.arrayContaining([
        ["huis", 0],
        ["brug", 0],
        ["fiets", 0],
      ]),
    );
    await kit.repo.append(review(7000, DAY0 + DAY + MIN, 2));
    expect(await rowOf(kit, "huis")).toMatchObject({ credit: 1, rank: 3 });
    expect(await rowOf(kit, "brug")).toMatchObject({ credit: 0 });
    // What the list of the day and Progress read says the same.
    expect(await kit.repo.passedRungs("nl")).toEqual(new Map([["huis", 1]]));
    for (const r of await kit.services.wordRungs())
      expect(await kit.services.creditRung(r.key)).toBe(r.credit);
    expect(levelKnown(await kit.services.wordRungs(), "A1")).toBe(1);
  });

  it("a remembered meaning counts for itself and its word, not for the other meaning", async () => {
    const kit = await setup([
      newCards("bank", "bank~bench"),
      review(7001, DAY0 + MIN),
      review(7001, DAY0 + DAY + MIN),
    ]);
    kit.clock.set(DAY0 + 2 * DAY);
    expect(await kit.services.creditRung("bank")).toBe(1);
    expect(await kit.services.creditRung("bank~bench")).toBe(1);
    expect((await kit.services.wordRungs()).map((r) => [r.key, r.credit])).toEqual([
      ["bank~bench", 1],
    ]);
  });

  it("with words in Anki answers on cards count for no rung", async () => {
    const kit = await setup([
      newCards("huis"),
      review(7000, DAY0 + MIN),
      review(7000, DAY0 + DAY + MIN),
    ]);
    await kit.saveProfile({ ...kit.profile(), mode: "connected" });
    kit.clock.set(DAY0 + 2 * DAY);
    expect(await kit.services.wordRungs()).toEqual([]);
  });

  it("asks the answers on the cards once for all words", async () => {
    const kit = await setup([newCards("huis"), review(7000, DAY0 + MIN)]);
    const remembered = vi.spyOn(kit.repo, "remembered");
    await kit.services.wordRungs();
    expect(remembered).toHaveBeenCalledTimes(1);
  });

  it("the word card's ladder has the step of the counts, and Use once it was used", async () => {
    const kit = await setup([
      newCards("huis"),
      right("brug", DAY0 + MIN),
      review(7000, DAY0 + MIN),
      review(7000, DAY0 + DAY + MIN),
      right("w5~a", DAY0 + MIN, "use"),
    ]);
    kit.clock.set(DAY0 + 2 * DAY);
    // Right once is no step yet, as on Progress.
    expect(await kit.services.practiceLadder("brug")).toEqual({ stages: 4, stage: 0 });
    expect(await kit.services.practiceLadder("huis")).toEqual({ stages: 4, stage: 1 });
    expect(await kit.services.practiceLadder("w5~a")).toEqual({ stages: 4, stage: 4 });
    expect((await setup([]).then((k) => k.services.practiceLadder())).stages).toBe(3);
  });

  it("the word card's two questions at the same moment are one read", async () => {
    const kit = await setup([newCards("huis"), review(7000, DAY0 + MIN)]);
    const remembered = vi.spyOn(kit.repo, "remembered");
    const { creditRung, practiceLadder } = kit.services;
    await Promise.all([creditRung("huis"), practiceLadder("huis")]);
    expect(remembered).toHaveBeenCalledTimes(1);
    await creditRung("huis");
    expect(remembered).toHaveBeenCalledTimes(2);
  });

  it("a lesson asks a word remembered on two days at Build, and one day at Understand", async () => {
    const kit = await setup([
      ...["wij", "zien", "niet"].map(mark),
      newCards("huis", "brug"),
      review(7000, DAY0 + MIN),
      review(7000, DAY0 + DAY + MIN),
      review(7001, DAY0 + DAY + MIN),
    ]);
    kit.clock.set(DAY0 + 6 * DAY);
    const plan = { lang: "nl", day: DAY0 + 6 * DAY, dayEnd: DAY0 + 7 * DAY, stop: "A1", steps: [] };
    const lesson = await kit.practice.lessonFromRefs(["c:7000", "c:7001"], plan as never);
    expect(Object.fromEntries(lesson.map((e) => [e.key, e.askedRung]))).toMatchObject({
      huis: 2,
      brug: 1,
    });
  });

  it.each([
    [2, 1],
    [1, 2],
  ])("a miss at Understand after %i remembered days gives the card %i", async (days, rating) => {
    const kit = await setup([
      newCards("huis"),
      ...Array.from({ length: days }, (_, i) => review(7000, DAY0 + i * DAY + MIN)),
    ]);
    const at = DAY0 + 8 * DAY + MIN;
    kit.clock.set(at);
    const card = { key: "huis", cardId: 7000, askedRung: 1 } as const;
    await kit.practice.again.lessonCard("nl", card, null, false, { ms: 900, at });
    const last = (await kit.repo.events())
      .map((e) => e.event)
      .filter((e) => e.type === "CardReviewed");
    expect(last.at(-1)).toMatchObject({ rating, at });
  });

  const ignore = (key: string): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state: "ignored",
  });

  it("leaves out the known meanings of an ignored word", async () => {
    const kit = await setup([knownCard("huis~home", 7000), ignore("huis")]);
    const rows = await kit.services.wordRungs();
    expect(levelKnown(rows, "A1")).toBe(0);
    expect(rows).toEqual([]);
    expect(await kit.services.creditRung("huis")).toBe(0);
    expect(await kit.services.creditRung("huis~home")).toBe(0);
  });

  it("counts a word that was ignored and taken back at the rung it had", async () => {
    const kit = await setup([
      right("w1", DAY0 - DAY, "cloze-typed"),
      knownCard("brug", 7000),
      ignore("w1"),
      ignore("brug"),
    ]);
    expect(await kit.services.wordRungs()).toEqual([]);
    for (const key of ["w1", "brug"])
      await kit.repo.append({ type: "WordStateCleared", lang: "nl", key });
    expect(await rowOf(kit, "w1")).toMatchObject({ credit: 3 });
    expect(await rowOf(kit, "brug")).toMatchObject({ credit: 1 });
    expect(await kit.services.creditRung("w1")).toBe(3);
  });

  /** "fiets" and "fietsen" with a known meaning each, made one word: "fietsen" goes. */
  async function joined() {
    const kit = await setup([
      knownCard("fiets", 7000),
      todayKit.cards([{ key: "fietsen", id: 7001 }]),
      knownCard("fiets~bike", 7002),
      knownCard("fietsen~cycle", 7003),
    ]);
    await todayKit.joinWords(kit.repo, "fiets", "fietsen");
    expect((await kit.repo.nativeWordsNow("nl")).get("fietsen")).toBe("fiets");
    return kit;
  }

  it("leaves out a merged word that is ignored, under all its names", async () => {
    const kit = await joined();
    await kit.repo.append(ignore("fiets"));
    expect(await kit.services.wordRungs()).toEqual([]);
    for (const key of ["fiets", "fietsen", "fiets~bike", "fietsen~cycle"])
      expect(await kit.services.creditRung(key)).toBe(0);
  });

  it("counts a merged word whose other name was ignored", async () => {
    const kit = await joined();
    await kit.repo.append(ignore("fietsen"));
    expect((await kit.services.wordRungs()).map((r) => r.key).sort()).toEqual([
      "fiets",
      "fietsen~cycle",
      "fiets~bike",
    ]);
    for (const key of ["fiets", "fietsen", "fiets~bike", "fietsen~cycle"])
      expect(await kit.services.creditRung(key)).toBe(1);
  });

  it("gives a merged word the best rank of its names, and so each of its meanings", async () => {
    const card = (key: string, id: number) => knownCard(key, id);
    const kit = await setup([
      card("zijn huis", 7000),
      card("huis", 7001),
      card("zijn huis~x", 7002),
    ]);
    await todayKit.joinWords(kit.repo, "zijn huis", "huis");
    const rows = await kit.services.wordRungs();
    expect(rows.map((r) => [r.key, r.rank])).toEqual([
      ["zijn huis", 3],
      ["zijn huis~x", 3],
    ]);
    expect(levelKnown(rows, "A1")).toBe(1);
  });
});
