/** How the exercises are counted: in the background, in parts, and never at the cost of the lesson. */
import { ALL_SKILLS, nextStudyDayStart, studyDayStart, type Exercise, type Skill } from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type LivePracticeDeps, createLivePractice } from "./livePractice.js";
import type { CountedOverview, LessonAsk } from "./types.js";

const HOUR = 3_600_000;
const WORDS = Array.from(
  { length: 80 },
  (_, i) =>
    `woord${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`,
);
interface Word {
  key: string;
  due?: Skill[];
  dueTomorrow?: Skill[];
  /** Nothing to make an exercise of. */
  bare?: boolean;
}
const ALL: Required<Pick<LessonAsk, "size" | "skills">> = { size: 10, skills: [...ALL_SKILLS] };

let repo: VuurtorenRepository | null = null;
let now = 0;
afterEach(async () => {
  vi.useRealTimers();
  await repo?.close();
  repo = null;
});

async function make(words: Word[], extra: Partial<LivePracticeDeps> = {}) {
  now = studyDayStart(Date.now()) + 8 * HOUR;
  const db = await createRepository(await createNodeDriver(":memory:"));
  repo = db;
  await db.append({
    type: "AnkiSnapshotImported",
    lang: "nl",
    sources: ["D"],
    entries: words.map(({ key, bare }) => ({
      key,
      state: "known" as const,
      pKnown: 0.95,
      noteIds: [1],
      decks: ["D"],
      ...(bare
        ? {}
        : {
            gloss: `${key} en`,
            article: "de",
            sentence: `De ${key} is ${WORDS[0]}.`,
            sentenceTranslation: `The ${key} is it.`,
          }),
    })),
  });
  const start = studyDayStart(now);
  let n = 0;
  for (const w of words) {
    const items = [
      ...(w.due ?? []).map((skill) => ({ skill, due: start - HOUR })),
      ...(w.dueTomorrow ?? []).map((skill) => ({ skill, due: nextStudyDayStart(now) + HOUR })),
    ];
    for (const { skill, due } of items) {
      const at = start - 30 * HOUR + n++;
      await db.append({
        type: "ExerciseAnswered",
        lang: "nl",
        key: w.key,
        skill,
        kind: skill === "gender" ? "gender" : "meaning-choice",
        correct: true,
        ms: 1,
        at,
        grade: "good",
        state: {
          key: w.key,
          skill,
          due: due + n,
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
    }
  }
  const forms = vi.fn<LivePracticeDeps["data"]["forms"]>(async () => ({}));
  const practice = createLivePractice({
    repo: db,
    lang: async () => "nl",
    now: () => now,
    model: () => db.learnerModel("nl"),
    dictionary: async (lemmas) => nouns(lemmas),
    composeGlosses: (info) => ({
      glosses: info?.gloss ? [info.gloss] : [],
      article: info?.gloss ? "de" : undefined,
    }),
    data: { forms, sentences: async () => ({}), similar: async () => ({}), degraded: () => false },
    ...extra,
  });
  const start_ = (more: object = {}) => practice.startPractice({ ...ALL, dueOnly: true, ...more });
  return { db, practice, forms, start: start_ };
}
async function answer(practice: ReturnType<typeof createLivePractice>, xs: Exercise[]) {
  for (const e of xs) {
    now += 5000;
    await practice.answerExercise(e, {
      exerciseId: e.id,
      answer: e.answer,
      hintsUsed: 0,
      ms: 1500,
    });
  }
}
const due = (keys: string[], ...skills: Skill[]): Word[] =>
  keys.map((key) => ({ key, due: skills }));
const nouns = (lemmas: string[]) =>
  Object.fromEntries(lemmas.map((l) => [l, [{ pos: "noun", glosses: [] }]])) as never;
const never = <T>() => new Promise<T>(() => undefined);
/** The first part of a count that `good` accepts, while `held` keeps the server from answering. */
async function partOf(
  practice: ReturnType<typeof createLivePractice>,
  release: () => void,
  good: (p: CountedOverview) => boolean = () => true,
): Promise<CountedOverview> {
  let counted: Promise<unknown> = Promise.resolve();
  const part = await new Promise<CountedOverview>((resolve) => {
    counted = practice.practiceOverview(ALL, { onPart: (p) => good(p) && resolve(p) });
  });
  release();
  await counted;
  return part;
}
function gate() {
  let open = () => {};
  const held = new Promise<void>((resolve) => (open = resolve));
  return { held, open };
}

describe("counting in the background", () => {
  it("says everything but the numbers before the lesson is made", async () => {
    const { held, open } = gate();
    const { practice } = await make(due(WORDS.slice(0, 12), "gender", "recognition"), {
      dictionary: (lemmas) => held.then(() => nouns(lemmas)),
    });
    const part = await partOf(practice, open);
    expect(part).toMatchObject({ learned: 24, newAvailable: 0, counting: true });
    expect(part.waitingBySkill).toEqual({ gender: 12, recognition: 12 });
    expect(part.due).toBeUndefined();
    expect(part.tomorrow).toBeUndefined();
  });

  it("knows at once that nothing is due", async () => {
    const { held, open } = gate();
    const { practice } = await make([{ key: WORDS[0]!, dueTomorrow: ["gender"] }], {
      dictionary: (lemmas) => held.then(() => nouns(lemmas)),
    });
    const part = await partOf(practice, open);
    expect(part.due).toBe(0);
    expect(part.tomorrow).toBeUndefined();
  });

  it("gives today's number without waiting for tomorrow's lesson", async () => {
    const { held, open } = gate();
    let asked = 0;
    const { practice } = await make(
      [
        ...due(WORDS.slice(0, 5), "gender"),
        ...WORDS.slice(5, 9).map((key): Word => ({ key, dueTomorrow: ["gender"] })),
      ],
      {
        dictionary: async (lemmas) => {
          if (++asked > 1) await held;
          return nouns(lemmas);
        },
      },
    );
    const part = await partOf(practice, open, (p) => p.due !== undefined);
    expect(part.due).toBe(5);
    expect(part.tomorrow).toBeUndefined();
  });

  it("starts when the screen is drawn, but Start does not wait for that", async () => {
    let drawn = () => {};
    const when = vi.fn(() => new Promise<void>((resolve) => (drawn = resolve)));
    const { practice, forms, start } = await make(due(WORDS.slice(0, 5), "gender"));
    const counted = practice.practiceOverview(ALL, { when });
    await vi.waitFor(() => expect(when).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(forms).not.toHaveBeenCalled();
    expect(await start()).toHaveLength(5);
    expect(forms).toHaveBeenCalledTimes(1);
    drawn();
    expect((await counted).due).toBe(5);
    expect(forms).toHaveBeenCalledTimes(1);
  });

  it("waits for the screen with tomorrow's lesson too, when nothing is due today", async () => {
    let drawn = () => {};
    const when = vi.fn(() => new Promise<void>((resolve) => (drawn = resolve)));
    const { practice, forms } = await make([{ key: WORDS[0]!, dueTomorrow: ["gender"] }]);
    const counted = practice.practiceOverview(ALL, { when });
    await vi.waitFor(() => expect(when).toHaveBeenCalled());
    expect(forms).not.toHaveBeenCalled();
    drawn();
    expect((await counted).tomorrow).toBe(1);
  });

  it("makes one lesson at a time", async () => {
    let running = 0;
    let most = 0;
    const { practice } = await make(
      [
        ...due(WORDS.slice(0, 12), "gender"),
        ...WORDS.slice(12, 20).map((key): Word => ({ key, dueTomorrow: ["gender"] })),
      ],
      {
        dictionary: async (lemmas) => {
          most = Math.max(most, ++running);
          await new Promise((r) => setTimeout(r, 20));
          running--;
          return nouns(lemmas);
        },
      },
    );
    const [ten, five] = await Promise.all([
      practice.practiceOverview(ALL),
      practice.practiceOverview({ ...ALL, size: 5 }),
    ]);
    expect([ten.due, five.due]).toEqual([10, 5]);
    expect(most).toBe(1);
  });

  it("stops before the next lesson once nobody looks at the number", async () => {
    const left = new AbortController();
    const { practice, forms } = await make([
      ...due(WORDS.slice(0, 5), "gender"),
      ...WORDS.slice(5, 9).map((key): Word => ({ key, dueTomorrow: ["gender"] })),
    ]);
    const counted = practice.practiceOverview(ALL, {
      signal: left.signal,
      onPart: (p) => p.due !== undefined && left.abort(),
    });
    await expect(counted).rejects.toThrow();
    expect(forms).toHaveBeenCalledTimes(1);
    // The next look goes on from there.
    expect((await practice.practiceOverview(ALL)).tomorrow).toBe(4);
    expect(forms).toHaveBeenCalledTimes(2);
  });

  it("does not make the lessons again while nothing changed", async () => {
    const when = vi.fn(async () => {});
    const onPart = vi.fn();
    const { practice, forms } = await make([
      ...due(WORDS.slice(0, 5), "gender"),
      ...WORDS.slice(5, 9).map((key): Word => ({ key, dueTomorrow: ["gender"] })),
    ]);
    const first = await practice.practiceOverview(ALL);
    const again = await practice.practiceOverview(ALL, { when, onPart });
    expect(again).toEqual(first);
    expect(forms).toHaveBeenCalledTimes(2);
    expect(when).not.toHaveBeenCalled();
    expect(onPart).not.toHaveBeenCalled();
  });

  it("a server that does not answer keeps nobody waiting for minutes", async () => {
    const { practice, start } = await make(due(WORDS.slice(0, 12), "gender"), {
      dictionary: never,
      dictionaryHere: async (lemmas) => ({ found: nouns(lemmas), pack: true }),
      translate: never,
      data: { forms: never, sentences: never, similar: never, degraded: () => false },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const counted = practice.practiceOverview(ALL);
    let done = false;
    void counted.finally(() => (done = true));
    for (let i = 0; i < 400 && !done; i++) {
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(done).toBe(true);
    const o = await counted;
    expect(o.due).toBe(10);
    expect(o.degraded).toBe(true);
    vi.useRealTimers();
    expect(await start()).toHaveLength(10);
  });
});

describe("the day's list is counted too", () => {
  it("the lesson is made after it, and Start does not wait for it", async () => {
    let over = () => {};
    const day = new Promise<void>((done) => (over = done));
    const { practice, forms, start } = await make(due(WORDS.slice(0, 8), "gender"), {
      dayCounted: () => day,
    });
    const counted = practice.practiceOverview(ALL);
    await new Promise((done) => setTimeout(done, 100));
    expect(forms).not.toHaveBeenCalled();
    const lesson = await start();
    expect(lesson).toHaveLength(8);
    over();
    expect((await counted).due).toBe(8);
  });
});

describe("more due than a lesson", () => {
  it("asks a word's other due exercise the same day, and says when more is due", async () => {
    const { practice } = await make(due(WORDS.slice(0, 6), "gender", "recognition"));
    const ask = { ...ALL, size: 5 };
    const seen: [number, boolean | undefined][] = [];
    for (let k = 0; k < 6; k++) {
      const o = await practice.practiceOverview(ask);
      seen.push([o.due, o.more]);
      if (!o.due) break;
      await answer(practice, await practice.startPractice({ ...ask, dueOnly: true }));
    }
    expect(seen).toEqual([
      [5, true],
      [5, true],
      [2, false],
      [0, false],
    ]);
  });

  it.each<[Skill[]]>([[ALL.skills], [["gender", "form"]]])(
    "goes on to the next due words when the oldest have no exercise (%j)",
    async (skills) => {
      const { practice, forms } = await make([
        ...due(WORDS.slice(0, 65), "gender").map((w) => ({ ...w, bare: true })),
        ...due(WORDS.slice(65, 80), "gender"),
      ]);
      const ask = { size: 10, skills };
      expect((await practice.practiceOverview(ask)).due).toBe(10);
      expect(await practice.startPractice({ ...ask, dueOnly: true })).toHaveLength(10);
      expect(forms.mock.calls.length).toBeLessThanOrEqual(2);
    },
  );

  it("nothing to ask in a long list ends after a few questions to the server", async () => {
    const { practice, forms } = await make(due(WORDS, "gender").map((w) => ({ ...w, bare: true })));
    expect((await practice.practiceOverview({ ...ALL, size: 5 })).due).toBe(0);
    // 30 words, then the other 50. Tomorrow's lesson asks the same.
    expect(forms.mock.calls.length).toBeLessThanOrEqual(4);
  });
});

/** How long `work` waits on fake time. */
const elapsed = async <T>(work: () => Promise<T>) => {
  const from = performance.now();
  let ms: number | null = null;
  const running = work().finally(() => (ms = performance.now() - from));
  while (ms === null) {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    if (ms === null) await vi.advanceTimersByTimeAsync(100);
  }
  return { ms: ms as number, result: await running };
};

describe("when the first words have nothing to ask and a next try finds others", () => {
  // Due in the order that the database gives them too.
  const sorted = [...WORDS].sort();
  /** The words that the AI is asked about are those of the lesson, so of the last try. */
  const learner = (bare: number, extra: Partial<LivePracticeDeps>) => {
    const english = async (lemmas: string[]) =>
      nouns(lemmas.filter((l) => !sorted.slice(0, bare).includes(l)));
    return make(
      [
        ...due(sorted.slice(0, bare), "gender").map((w) => ({ ...w, bare: true })),
        ...due(sorted.slice(bare, bare + 15), "gender"),
      ],
      {
        // A voice could ask any word.
        canHear: async () => false,
        dictionary: english,
        dictionaryHere: async (lemmas) => ({ found: await english(lemmas), pack: true }),
        ...extra,
      },
    );
  };
  const tries = async (
    bare: number,
    extra: (db: VuurtorenRepository) => Promise<void>,
    ask: object,
  ) => {
    const fill = vi.fn<(lang: string, needs: { key: string }[]) => Promise<object>>(async () => ({
      sentences: [],
      accepted: 0,
      rejected: 0,
      requested: 0,
    }));
    const { db, practice, start } = await learner(bare, {
      aiSentences: { ready: () => true, fill: fill as never },
    });
    await extra(db);
    const o = await practice.practiceOverview({ ...ALL, ...ask });
    const lesson = await start({ ...ask, aiSentences: true });
    return { o, lesson, asked: (fill.mock.calls[0]?.[1] ?? []).map((n) => n.key) };
  };
  const plan = async (db: VuurtorenRepository) => {
    const day = studyDayStart(now);
    const dayEnd = nextStudyDayStart(now);
    await db.append({
      type: "TodayPlanned",
      lang: "nl",
      day,
      dayEnd,
      plan: { day, dayEnd, stop: "A2", pace: 1, minutes: 10, steps: [] } as never,
    });
  };
  const none = async () => undefined;

  // As many words without anything to ask as the first try takes.
  const kinds: [string, number, typeof plan, object][] = [
    ["by the day's list", 40, plan, {}],
    ["without a list", 40, none, {}],
    ["with chosen skills", 60, none, { skills: ["gender", "form"] }],
  ];
  it.each(kinds)("the lesson %s keeps the words of that try", async (_name, bare, extra, ask) => {
    const { o, lesson, asked } = await tries(bare, extra, ask);
    expect([o.due, lesson.length]).toEqual([10, 10]);
    expect(lesson.map((e) => e.key)).toEqual(expect.arrayContaining(asked));
    expect(asked.length).toBeGreaterThan(0);
  });

  it.each(kinds)(
    "the lesson %s waits for a server that falls silent then, and the next lesson does not",
    async (_name, bare, extra, ask) => {
      let calls = 0;
      const { db, start } = await learner(bare, {
        data: {
          forms: async () => (calls++ === 0 ? {} : never()),
          sentences: async () => ({}),
          similar: async () => ({}),
          degraded: () => false,
        },
      });
      await extra(db);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      const first = await elapsed(() => start(ask));
      expect(first.result).toHaveLength(10);
      expect(first.ms).toBeGreaterThan(4000);
      expect(first.ms).toBeLessThanOrEqual(6000);
      const next = await elapsed(() => start({ ...ask, size: 5 }));
      expect(next.result).toHaveLength(5);
      expect(next.ms).toBeLessThanOrEqual(1000);
    },
  );
});

describe("a lesson with chosen skills and a silent server", () => {
  const ask = { size: 10, skills: ["gender", "form"] as Skill[] };
  const silent = { forms: never, sentences: never, similar: never, degraded: () => false };
  const learner = () =>
    make(due(WORDS.slice(0, 12), "gender"), {
      dictionary: never,
      dictionaryHere: async (lemmas) => ({ found: nouns(lemmas), pack: true }),
      translate: never,
      data: silent,
    });

  it("the count ends within its limit and says that the server is away", async () => {
    const { practice } = await learner();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { ms, result } = await elapsed(() => practice.practiceOverview(ask));
    expect(ms).toBeLessThanOrEqual(16_000);
    expect(result).toMatchObject({ due: 10, degraded: true });
  });

  it("the server is waited for once, and not again at the next lesson", async () => {
    const { practice } = await learner();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const start = (size: number) =>
      elapsed(() => practice.startPractice({ ...ask, size, dueOnly: true }));
    const first = await start(10);
    expect(first.ms).toBeGreaterThan(10_000);
    expect(first.result).toHaveLength(10);
    const next = await start(5);
    expect(next.ms).toBeLessThanOrEqual(1000);
    expect(next.result).toHaveLength(5);
  });
});

describe("the kept lesson", () => {
  const ids = (xs: Exercise[]) => xs.map((e) => e.id);

  it("is the one Start gives; after a sync there is a new one", async () => {
    const { practice, forms, start } = await make(due(WORDS.slice(0, 12), "gender"));
    await practice.practiceOverview(ALL);
    const first = await start();
    now += HOUR;
    expect(ids(await start())).toEqual(ids(first));
    expect(forms).toHaveBeenCalledTimes(1);
    practice.invalidate();
    expect(await start()).toHaveLength(10);
    expect(forms).toHaveBeenCalledTimes(2);
  });

  it("asks the AI at Start only, and once for the same words", async () => {
    const fill = vi.fn(async (lang: string, needs: { key: string }[]) => {
      for (const { key } of needs)
        await repo!.append({
          type: "SentencesGenerated",
          lang,
          key,
          sentences: [],
          rejected: 0,
          provider: "custom",
          model: "f",
        });
      return { sentences: [], accepted: 0, rejected: 0, requested: needs.length };
    });
    const { practice, start } = await make(due(WORDS.slice(0, 8), "gender"), {
      aiSentences: { ready: () => true, fill: fill as never },
    });
    await practice.practiceOverview(ALL);
    await practice.practiceOverview({ ...ALL, size: 5 });
    expect(fill).not.toHaveBeenCalled();
    // The second Start comes before the AI's answer is stored, the third after.
    await start({ aiSentences: true });
    await start({ aiSentences: true });
    await new Promise((r) => setTimeout(r, 50));
    await start({ aiSentences: true });
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it("is made again when speech or the AI is no longer there", async () => {
    let on = true;
    const { practice, start } = await make(due(WORDS.slice(0, 12), "recall"), {
      aiUse: { ready: () => on, check: never },
      canListen: async () => on,
    });
    await practice.practiceOverview(ALL);
    const kinds = (xs: Exercise[]) => new Set(xs.map((e) => e.kind));
    const before = kinds(await start());
    expect(before.has("say") || before.has("use")).toBe(true);
    on = false;
    const after = await start();
    expect(after.length).toBeGreaterThan(0);
    expect(kinds(after).has("say")).toBe(false);
    expect(kinds(after).has("use")).toBe(false);
  });
});
