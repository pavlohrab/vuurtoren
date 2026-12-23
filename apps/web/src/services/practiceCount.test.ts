/**
 * The number of exercises the app announces is the number the lesson has. Made-up learners with
 * the real services: what is due, what an exercise can be made of, and the options all differ.
 */
import {
  ALL_SKILLS,
  createRng,
  nextStudyDayStart,
  studyDayStart,
  type Exercise,
  type Skill,
  type WordState,
} from "@app/core";
import { type AppEvent, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";
import type { AppServices } from "./types.js";

/** Word, English, article, a sentence with its English. */
const NOUNS: [string, string, string, string, string][] = [
  ["huis", "house", "het", "Het huis is groot.", "The house is big."],
  ["boom", "tree", "de", "De boom is oud.", "The tree is old."],
  ["fiets", "bike", "de", "Mijn fiets is rood.", "My bike is red."],
  ["tuin", "garden", "de", "De tuin is mooi.", "The garden is beautiful."],
  ["brug", "bridge", "de", "De brug is dicht.", "The bridge is closed."],
  ["boek", "book", "het", "Het boek is dik.", "The book is thick."],
  ["kat", "cat", "de", "De kat slaapt nu.", "The cat is sleeping now."],
  ["stoel", "chair", "de", "De stoel is kapot.", "The chair is broken."],
  ["raam", "window", "het", "Het raam is open.", "The window is open."],
  ["deur", "door", "de", "De deur is open.", "The door is open."],
  ["trein", "train", "de", "De trein is laat.", "The train is late."],
  ["brood", "bread", "het", "Het brood is vers.", "The bread is fresh."],
];
const KIND = {
  recognition: "meaning-choice",
  recall: "cloze-typed",
  form: "scramble",
  gender: "gender",
  listening: "dictation",
} as const;
const HOUR = 3_600_000;

let now = 0;
let repo: VuurtorenRepository | null = null;
beforeEach(() => {
  now = studyDayStart(Date.now()) + 8 * HOUR;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await repo?.close();
  repo = null;
});

interface Word {
  key: string;
  state?: WordState;
  /** Skills due today. */
  due?: Skill[];
  sentence?: boolean;
  gloss?: boolean;
  /** Answered today already, in this skill. */
  today?: Skill;
}

const practised = (key: string, skill: Skill, at: number, due: number): AppEvent => ({
  type: "ExerciseAnswered",
  lang: "nl",
  skill,
  key,
  kind: KIND[skill],
  correct: true,
  ms: 3000,
  at,
  grade: "good",
  state: {
    key,
    skill,
    due,
    lastReview: at,
    stability: 3,
    difficulty: 5,
    elapsedDays: 0,
    scheduledDays: 1,
    reps: 2,
    lapses: 0,
    state: 2,
  },
});

async function learner(words: Word[]): Promise<AppServices> {
  vi.stubGlobal(
    "fetch",
    // A dictionary that knows the words, and nothing else: no forms, no examples, no translations.
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (!new URL(String(url), "http://x").pathname.endsWith("/gloss"))
        return new Response("unavailable", { status: 503 });
      const asked = (JSON.parse(String(init?.body ?? "{}")) as { words: string[] }).words;
      const entry = (w: string) =>
        NOUNS.filter(([k]) => k === w).map(([, en, article]) => ({
          pos: "noun",
          glosses: words.find((x) => x.key === w)?.gloss === false ? [] : [en],
          article,
        }));
      return Response.json(Object.fromEntries(asked.map((w) => [w, entry(w)])));
    }),
  );
  const db = await createRepository(await createNodeDriver(":memory:"));
  repo = db;
  await db.append({
    type: "AnkiSnapshotImported",
    lang: "nl",
    sources: ["Deck"],
    entries: words.map((w) => {
      const [, gloss, article, sentence, sentenceTranslation] = NOUNS.find(([k]) => k === w.key)!;
      return {
        key: w.key,
        state: w.state ?? "known",
        pKnown: w.state === "learning" ? 0.5 : 0.95,
        noteIds: [1],
        decks: ["Deck"],
        ...(w.gloss === false ? {} : { gloss }),
        article,
        ...(w.sentence === false ? {} : { sentence, sentenceTranslation }),
      };
    }),
  });
  const start = studyDayStart(now);
  let n = 0;
  for (const w of words) {
    for (const skill of w.due ?? [])
      await db.append(practised(w.key, skill, start - 30 * HOUR + n, start - HOUR + n++));
    if (w.today)
      await db.append(practised(w.key, w.today, now - HOUR, nextStudyDayStart(now) + HOUR));
    if (w.state === "ignored")
      await db.append({ type: "WordStateSet", lang: "nl", key: w.key, state: "ignored" });
  }
  return createLiveServices(db);
}

interface Options {
  size: number;
  skills: Skill[];
}
const ALL: Options = { size: 15, skills: [...ALL_SKILLS] };

const overview = (s: AppServices, o: Options) => s.practiceOverview(o);
const lesson = (s: AppServices, o: Options) => s.startPractice({ ...o, dueOnly: true });
async function answer(s: AppServices, xs: Exercise[], right: (k: number) => boolean = () => true) {
  for (const [k, e] of xs.entries())
    await s.answerExercise(e, {
      exerciseId: e.id,
      answer: right(k) ? e.answer : "zzz",
      hintsUsed: 0,
      ms: 1500,
    });
}
const keysOf = (xs: Exercise[]) => new Set(xs.map((e) => e.key));

describe("the announced number of exercises", () => {
  it("leaves out due exercises that can't be made", async () => {
    // Eleven due over six words. Without the Dutch in a sentence there is no blank to type and
    // nothing to build or hear, so only de or het and the meaning are left.
    const words = NOUNS.slice(0, 6).map(([key], k): Word => ({
      key,
      sentence: false,
      due: k < 5 ? ["gender", "form"] : ["gender"],
    }));
    const s = await learner(words);
    const o = await overview(s, ALL);
    const xs = await lesson(s, ALL);
    expect(xs).toHaveLength(6);
    expect(o.due).toBe(6);
  });

  it("does not bring a word back the same day for its other exercise", async () => {
    const words = NOUNS.slice(0, 6).map(([key], k): Word => ({
      key,
      due: k < 5 ? ["gender", "recognition"] : ["gender"],
    }));
    const s = await learner(words);
    const short = { ...ALL, size: 5 };
    const first = await lesson(s, short);
    expect(first).toHaveLength(5);
    await answer(s, first);
    const o = await overview(s, short);
    const second = await lesson(s, short);
    expect(second).toHaveLength(o.due);
    expect([...keysOf(second)].filter((k) => keysOf(first).has(k))).toEqual([]);
    await answer(s, second);
    expect((await overview(s, short)).due).toBe(0);
    // Nor in the lesson of new words, which takes the due words first.
    const asked = new Set([...first, ...second].map((e) => `${e.key} ${e.skill}`));
    const waiting = words.flatMap((w) =>
      w.due!.map((skill) => `${w.key} ${skill}`).filter((x) => !asked.has(x)),
    );
    expect(waiting.length).toBeGreaterThan(0);
    const fresh = await s.startPractice({ size: 5 });
    expect(fresh.map((e) => `${e.key} ${e.skill}`).filter((x) => waiting.includes(x))).toEqual([]);
    // The rest waits for tomorrow.
    const { tomorrow } = await overview(s, short);
    now = nextStudyDayStart(now) + 8 * HOUR;
    expect((await overview(s, short)).due).toBe(tomorrow);
    expect(await lesson(s, short)).toHaveLength(tomorrow!);
  });

  it("counts the due exercises of a skill that is off apart", async () => {
    const s = await learner([
      { key: "huis", due: ["gender", "recognition"] },
      { key: "boom", due: ["recognition"] },
      // The wrong answers to choose from.
      ...NOUNS.slice(2, 7).map(([key]) => ({ key })),
    ]);
    const o = await overview(s, { size: 10, skills: ["gender"] });
    expect(o).toMatchObject({ due: 1, dueSkillOff: 2 });
  });

  it("keeps a running lesson's words when the number is counted again", async () => {
    const s = await learner(NOUNS.map(([key]) => ({ key, due: ["gender", "recognition"] })));
    const [first] = await lesson(s, ALL);
    await answer(s, [first!], () => false);
    await overview(s, ALL);
    expect((await s.comeBack!(first!))?.key).toBe(first!.key);
  });

  const pick = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
  it.each(Array.from({ length: 40 }, (_, k) => k + 1))(
    "is the number asked: learner %i, today, after the lesson and tomorrow",
    async (seed) => {
      const rng = createRng(seed);
      const words = NOUNS.map(([key]): Word => ({
        key,
        state: pick(rng, ["learning", "known", "known", "unknown", "ignored"] as const),
        sentence: rng() < 0.6,
        gloss: rng() < 0.8,
        due: ALL_SKILLS.filter(() => rng() < 0.4),
        ...(rng() < 0.15 ? { today: pick(rng, ALL_SKILLS) } : {}),
      }));
      const some = ALL_SKILLS.filter(() => rng() < 0.6);
      const o: Options = {
        size: pick(rng, [5, 10, 15]),
        skills: rng() < 0.5 || !some.length ? [...ALL_SKILLS] : some,
      };
      const s = await learner(words);
      const met = new Set(words.filter((w) => w.today).map((w) => w.key));
      let last = await overview(s, o);
      for (let round = 0; round < 12; round++) {
        const xs = await lesson(s, o);
        expect(xs).toHaveLength(last.due);
        expect([...keysOf(xs)].filter((k) => met.has(k))).toEqual([]);
        if (!xs.length) break;
        await answer(s, xs, (k) => (k + seed) % 4 !== 0);
        for (const k of keysOf(xs)) met.add(k);
        now += HOUR / 4;
        last = await overview(s, o);
      }
      expect(last.due).toBe(0);
      now = nextStudyDayStart(now) + 8 * HOUR;
      const next = await overview(s, o);
      expect(next.due).toBe(last.tomorrow);
      expect(await lesson(s, o)).toHaveLength(next.due);
    },
  );
});
