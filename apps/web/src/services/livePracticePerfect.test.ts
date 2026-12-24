/** The perfect tense and hebben or zijn also from the starter verbs, for who reads easy stories. */
import type { StarterWord } from "@app/anki";
import { type Exercise, type StopLevel, type WordForms, checkAnswer, topicScore } from "@app/core";
import type { AppEvent } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LivePracticeDeps } from "./livePractice.js";
import { firstLevelOf } from "./startStop.js";
import { rememberVerbForms } from "./starterVerbs.js";
import { loadStarterWords } from "./starterWords.js";
import {
  AT_9,
  DAY,
  DAY0,
  answer,
  cards,
  closeAll,
  memoryStorage,
  neverAsked,
  plansMade,
  storyText,
  todaySetup,
  topicAnswered,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const TOPICS = ["perfect-tense", "hebben-or-zijn"];

/** Starter verbs of these ranks, with forms the server would give. */
const verb = (rank: number, word = `verb${rank}en`): StarterWord => ({
  rank,
  word,
  pos: "verb",
  gloss: `to ${word}`,
});
const verbs = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => verb(from + i));
const keys = (from: number, to: number) => verbs(from, to).map((v) => v.word);
const formsOf = (lemma: string): WordForms => ({ participle: `ge${lemma}`, aux: "hebben" });
const formsFor = (lemmas: readonly string[]) =>
  Object.fromEntries(lemmas.map((l) => [l, formsOf(l)]));

/** A server that has forms, and what it was asked. */
function server(own: Record<string, WordForms> = {}) {
  const asked: string[][] = [];
  const data = {
    degraded: () => false,
    forms: async (_: string, items: { lemma: string }[]) => {
      asked.push(items.map((i) => i.lemma));
      return Object.fromEntries(items.map((i) => [i.lemma, own[i.lemma] ?? formsOf(i.lemma)]));
    },
    similar: async () => ({}),
    sentences: async () => ({}),
  } as unknown as PracticeData;
  return { data, asked };
}

const started = (words: readonly string[]) =>
  cards(
    words.map((key, i) => ({ key, id: 100 + i, due: DAY0 + 30 * DAY, lastReview: DAY0 - DAY })),
  );

/** A learner's texts with a perfect of each of these verbs. */
const texts =
  (words: readonly string[]): NonNullable<LivePracticeDeps["topicMaterial"]> =>
  async () => ({
    sentences: [],
    words: words.map((key) => ({
      key,
      lemma: key,
      pos: "VERB",
      zipf: 4,
      sentence: { text: `Ik heb ge${key}.`, target: [7, 9 + key.length], source: "text" },
    })),
  });

/** With `today`, the day counts as in the app. */
async function setup(
  o: {
    list?: StarterWord[];
    /** Verbs whose forms are on the device. */
    here?: Record<string, WordForms>;
    started?: readonly string[];
    stop?: StopLevel;
    events?: AppEvent[];
    practice?: Partial<LivePracticeDeps>;
    today?: boolean;
  } = {},
) {
  const storage = memoryStorage();
  if (o.here) rememberVerbForms(storage, Object.keys(o.here), o.here);
  const stop = o.stop ?? "A2";
  const kit: Awaited<ReturnType<typeof todaySetup>> = await todaySetup({
    starter: [],
    storage,
    profile: { starterFrom: firstLevelOf(stop) },
    events: [...usedApp(), ...(o.started?.length ? [started(o.started)] : []), ...(o.events ?? [])],
    practice: {
      data: neverAsked(),
      starter: { words: async () => o.list ?? verbs(1001, 1060), stop: async () => stop },
      ...o.practice,
    },
    ...(o.today
      ? {
          deps: {
            practice: {
              lessonFromRefs: (...a) => kit.practice.lessonFromRefs(...a),
              freshCount: (...a) => kit.practice.freshCount(...a),
              grammarAhead: (...a) => kit.practice.grammarAhead(...a),
              topicCounted: (...a) => kit.practice.topicCounted(...a),
              countTopics: (...a) => kit.practice.countTopics(...a),
            },
          },
        }
      : {}),
  });
  return { ...kit, storage };
}

type Made = Pick<Awaited<ReturnType<typeof setup>>, "services">;
const lesson = (kit: Made, topicId = "perfect-tense", size = 8) =>
  kit.services.startTopicPractice({
    topicId,
    detects: ["perfect-tense"],
    kinds: ["perfect"],
    size,
  });
const asked = (xs: readonly Exercise[]) => xs.map((x) => x.key);
const topicsOfPlan = async (kit: Pick<Awaited<ReturnType<typeof setup>>, "repo">) =>
  (await plansMade(kit.repo)).map((e) =>
    (e.event as Extract<AppEvent, { type: "TodayPlanned" }>).plan.steps.flatMap(
      (s) => s.topic ?? [],
    ),
  );

describe("the perfect from the starter verbs", () => {
  it("12 A1 stories and no texts of their own: both topics come in a plan and give a lesson", async () => {
    const stories = Array.from({ length: 12 }, (_, i) =>
      storyText(`s${i}`, "De kat zit in de tuin. Zij ziet een vogel."),
    ).flat();
    for (const topic of TOPICS) {
      const kit = await setup({
        here: formsFor(keys(1001, 1040)),
        events: stories,
        today: true,
      });
      // A topic in progress comes before those not met.
      await kit.repo.append(topicAnswered(topic, DAY0 - DAY));
      await kit.services.today();
      expect((await topicsOfPlan(kit)).flat()).toContain(topic);
      const { exercises } = (await kit.services.startToday())!;
      const mine = exercises.filter((x) => x.topic === topic);
      expect(mine.length).toBeGreaterThanOrEqual(5);
      expect(mine.every((x) => x.kind === "perfect" && x.fromTopic)).toBe(true);
    }
  });

  it("gives an exercise with the server's participle and auxiliary, and its English", async () => {
    const kit = await setup({ list: [verb(1001, "gaan"), ...verbs(1002, 1010)] });
    rememberVerbForms(kit.storage, ["gaan"], { gaan: { participle: "gegaan", aux: "zijn" } });
    rememberVerbForms(kit.storage, keys(1002, 1010), formsFor(keys(1002, 1010)));
    const gaan = (await lesson(kit)).find((x) => x.key === "gaan")!;
    expect(gaan).toMatchObject({ kind: "perfect", topic: "perfect-tense", fromTopic: true });
    expect(gaan.answer).toMatch(/^(ben|is|zijn) gegaan$/);
    expect(gaan.prompt.hint).toBe("to gaan");
  });

  it("own texts with enough sentences: no starter verb", async () => {
    const own = Array.from({ length: 10 }, (_, i) => `eigen${i}`);
    const kit = await setup({
      here: formsFor(keys(1001, 1040)),
      practice: { topicMaterial: texts(own), data: server().data },
    });
    const xs = asked(await lesson(kit));
    expect(xs).toHaveLength(8);
    expect(xs.filter((k) => !own.includes(k))).toEqual([]);
  });

  it("the learner's own verbs come first, then the known starter verbs, then the open stop's", async () => {
    const kit = await setup({
      list: [...verbs(1, 20), ...verbs(1001, 1060)],
      here: formsFor([...keys(1, 20), ...keys(1001, 1040)]),
      started: keys(4, 5),
      practice: { topicMaterial: texts(["eigen", "verb1001en"]), data: server().data },
    });
    const xs = asked(await lesson(kit));
    expect(xs.slice(0, 2).sort()).toEqual(["eigen", "verb1001en"]);
    expect(xs.slice(2, 4).sort()).toEqual(keys(4, 5));
    expect(xs.slice(4)).toEqual(keys(1002, 1005));
  });

  it("a verb asked in the last days waits, in both topics", async () => {
    const kit = await setup({ here: formsFor(keys(1001, 1040)) });
    expect(asked(await lesson(kit))).toEqual(keys(1001, 1008));
    expect(asked(await lesson(kit, "hebben-or-zijn"))).toEqual(keys(1009, 1016));
    kit.clock.set(AT_9 + DAY);
    expect(asked(await lesson(kit))).toEqual(keys(1017, 1024));
  });

  it("a verb without forms is not asked and not counted", async () => {
    const kit = await setup({
      here: { ...formsFor(keys(1001, 1007)), verb1008en: { participle: "x" }, verb1009en: {} },
    });
    for (const topic of TOPICS) {
      expect(await kit.practice.freshCount(topic)).toBe(7);
      expect(asked(await lesson(kit, topic)).sort()).toEqual(keys(1001, 1007));
    }
  });

  it("no server: only verbs with forms on the device, and without any no lesson", async () => {
    const away: NonNullable<LivePracticeDeps["topicMaterial"]> = async () => ({
      sentences: [],
      words: [],
      unreachable: true,
    });
    const kit = await setup({
      here: formsFor(keys(1001, 1006)),
      practice: { topicMaterial: away },
    });
    expect(asked(await lesson(kit))).toEqual(keys(1001, 1006));
    const bare = await setup({ practice: { topicMaterial: away }, today: true });
    expect(await bare.practice.freshCount("perfect-tense")).toBe(0);
    await expect(lesson(bare)).rejects.toMatchObject({ unreachable: true });
    await bare.services.today();
    expect((await topicsOfPlan(bare)).flat().filter((t) => TOPICS.includes(t))).toEqual([]);
  });

  it("with a server and no forms yet, a lesson asks for them once", async () => {
    const s = server();
    const kit = await setup({ practice: { data: s.data } });
    expect(asked(await lesson(kit))).toEqual(keys(1001, 1008));
    expect(asked(await lesson(kit))).toEqual(keys(1009, 1016));
    expect(s.asked).toEqual([keys(1001, 1040)]);
  });

  it("both hebben and zijn are right where both are used", async () => {
    const both = Object.fromEntries(
      keys(1001, 1008).map((k) => [k, { participle: `ge${k}`, aux: "both" as const }]),
    );
    const kit = await setup({ here: both });
    for (const ex of await lesson(kit)) {
      const [subject] = ex.prompt.text!.split(" ");
      const auxes = { Ik: ["heb", "ben"], Hij: ["heeft", "is"], Wij: ["hebben", "zijn"] };
      for (const aux of auxes[subject as keyof typeof auxes])
        expect(checkAnswer(ex, `${aux} ge${ex.key}`).correct).toBe(true);
    }
  });

  it("a separable verb is left out", async () => {
    const separable = { particle: "op", stem: "staan" };
    const kit = await setup({
      list: [verb(1001, "opstaan"), ...verbs(1002, 1010)],
      practice: {
        data: server({ opstaan: { participle: "opgestaan", aux: "zijn", separable } }).data,
      },
    });
    expect(asked(await lesson(kit))).toEqual(keys(1002, 1009));
  });

  it("making the day asks the server for nothing, and reads no more than one query more", async () => {
    const run = async (starter: boolean) => {
      const s = server();
      const kit = await setup({
        here: formsFor(keys(1001, 1040)),
        started: keys(1001, 1010),
        today: true,
        practice: { data: s.data, ...(starter ? {} : ({ starter: undefined } as object)) },
      });
      const reads = (["nativeCardFacts", "words", "nativeWordsNow", "listTexts"] as const).map(
        (name) => vi.spyOn(kit.repo, name),
      );
      await kit.services.today();
      return { asked: s.asked, reads: reads.map((r) => r.mock.calls.length) };
    };
    const [now, before] = [await run(true), await run(false)];
    expect(now.asked).toEqual([]);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    expect(sum(now.reads) - sum(before.reads)).toBeLessThanOrEqual(1);
  });

  it("the count asks for the forms of the open stop's first 40 verbs, once", async () => {
    const s = server();
    const kit = await setup({ practice: { data: s.data } });
    expect(await kit.practice.freshCount("perfect-tense")).toBe(0);
    expect(await kit.practice.countTopics(["perfect-tense"])).toBe(true);
    expect(await kit.practice.freshCount("perfect-tense")).toBe(40);
    expect(await kit.practice.countTopics(["perfect-tense"])).toBe(false);
    expect(s.asked).toEqual([keys(1001, 1040)]);
  });

  it("the count asks for the known verbs' forms too", async () => {
    const s = server();
    const kit = await setup({
      list: [...verbs(1, 20), ...verbs(1001, 1060)],
      started: keys(3, 4),
      practice: { data: s.data },
    });
    await kit.practice.countTopics(TOPICS);
    expect(s.asked.map((x) => [...x].sort())).toEqual([
      [...keys(3, 4), ...keys(1001, 1040)].sort(),
    ]);
  });

  it("the count asks for no verbs where neither topic comes, and offline nothing fails", async () => {
    const s = server();
    const kit = await setup({ practice: { data: s.data } });
    await kit.practice.countTopics(["de-het"]);
    expect(s.asked).toEqual([]);
    const away = await setup();
    expect(await away.practice.countTopics(TOPICS)).toBe(false);
    expect(await away.practice.freshCount("perfect-tense")).toBe(0);
  });

  it("stores an answer like one on a starter noun: one event for the topic, no card or word", async () => {
    const kit = await setup({ here: formsFor(keys(1001, 1040)) });
    const before = (await kit.repo.events()).length;
    const [ex] = await lesson(kit);
    await answer(kit, ex!);
    const added = (await kit.repo.events()).slice(before).map((e) => e.event);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      type: "ExerciseAnswered",
      key: "verb1001en",
      kind: "perfect",
      topic: "perfect-tense",
      fromTopic: true,
    });
    expect(added[0]).not.toHaveProperty("state");
    expect(await kit.repo.wordsByKeys("nl", ["verb1001en"])).toEqual([]);
    expect(await kit.practice.freshCount("perfect-tense")).toBe(39);
  });

  it("a missed verb gets another one", async () => {
    const kit = await setup({ here: formsFor(keys(1001, 1040)), started: keys(1001, 1020) });
    const xs = await lesson(kit);
    await answer(kit, xs[0]!, false);
    const again = (await kit.services.comeBack!(xs[0]!))!;
    expect(asked(xs)).not.toContain(again.key);
    expect(again.kind).toBe("perfect");
  });
});

/** The separable ones among the first verbs of the real list. */
const SEPARABLE = new Set(
  `aflopen aanbieden opstaan opnemen voorkomen uitmaken uitvoeren voorstellen aankomen terugkomen
  meenemen uitleggen aannemen toevoegen doorbrengen optreden omgaan weggaan plaatsvinden toegeven
  uitkomen opgeven uitgaan afsluiten meemaken inzetten terugkeren uitgeven nadenken aantrekken
  oplossen aanvallen aandoen aangeven ophalen uitbreiden deelnemen doorgaan opleveren oprichten
  opzetten afmaken aanpassen opkomen voorbereiden meedoen toestaan teruggaan binnenkomen aansluiten
  overnemen toenemen aanmelden uitkijken opvallen oppakken innemen uitdoen opstellen uitzetten`.split(
    /\s+/,
  ),
);

describe("repairs of the review", () => {
  const separable = { particle: "op", stem: "staan" };

  it("an A2 learner with mistakes masters both topics", async () => {
    const list = await loadStarterWords();
    const own = Object.fromEntries(
      [...SEPARABLE].map((l) => [l, { participle: `ge${l}`, aux: "hebben" as const, separable }]),
    );
    const s = server(own);
    const stories = Array.from({ length: 12 }, (_, i) =>
      storyText(`s${i}`, "De kat zit in de tuin. Zij ziet een vogel."),
    ).flat();
    const kit = await setup({ list, events: stories, today: true, practice: { data: s.data } });
    const answers = new Map(TOPICS.map((t) => [t, [] as { correct: boolean; at: number }[]]));
    const mastered = new Map<string, number>();
    // One lesson a day, of the grammar topic in the day's plan.
    for (let day = 1; day <= 40 && mastered.size < 2; day++) {
      kit.clock.set(AT_9 + (day - 1) * DAY);
      await kit.practice.countTopics(TOPICS);
      await kit.services.today();
      const topic = (await topicsOfPlan(kit)).at(-1)![0];
      console.info("day", day, topic);
      if (!topic) continue;
      const had = answers.get(topic);
      const xs = await lesson(kit, topic);
      for (const ex of xs) {
        const correct = !had || had.length >= 14 || had.length % 2 === 0;
        await answer(kit, ex, correct);
        had?.push({ correct, at: kit.clock.now() });
      }
      if (had && !mastered.has(topic) && topicScore(had, kit.clock.now()).state === "mastered")
        mastered.set(topic, day);
    }
    console.info("mastered on day", Object.fromEntries(mastered));
    expect([...mastered.keys()].sort()).toEqual([...TOPICS].sort());
  });

  const zijn = (lemmas: readonly string[]) =>
    Object.fromEntries(lemmas.map((l) => [l, { participle: `ge${l}`, aux: "zijn" as const }]));
  const RIGHT = ["maken", "kopen", "zien", "doen", "lezen"];
  const OWN = ["gebeuren", "verbieden", ...RIGHT];

  it.each(TOPICS)("%s asks no perfect of a left-out verb of the texts", async (topic) => {
    const kit = await setup({
      list: [],
      practice: { data: server(zijn(OWN)).data, topicMaterial: texts(OWN) },
    });
    const xs = await kit.services.startTopicPractice({
      topicId: topic,
      detects: ["perfect-tense"],
      kinds: ["perfect", "cloze-typed"],
      size: 8,
    });
    expect(xs.filter((x) => x.kind === "perfect").map((x) => x.key)).toEqual(
      expect.not.arrayContaining(["gebeuren", "verbieden"]),
    );
    expect(xs.map((x) => x.key)).toEqual(expect.arrayContaining(RIGHT));
  });

  const verbEntries: LivePracticeDeps["dictionary"] = async (lemmas) =>
    Object.fromEntries(lemmas.map((l) => [l, [{ pos: "verb", glosses: [l], article: null }]]));

  it("a words lesson asks no perfect of a left-out verb, and keeps the others", async () => {
    const kit = await setup({
      list: [],
      started: OWN,
      practice: {
        data: server(zijn(OWN)).data,
        dictionary: verbEntries,
        dictionaryHere: async (lemmas) => ({ found: await verbEntries(lemmas), pack: true }),
      },
    });
    const xs = await kit.services.startPractice({ kinds: ["perfect"] });
    expect(asked(xs)).toEqual(expect.arrayContaining(RIGHT));
    for (const left of ["gebeuren", "verbieden"]) expect(asked(xs)).not.toContain(left);
  });

  /** Sentences come, and no starter verb of the list has forms here. */
  const sentences: NonNullable<LivePracticeDeps["topicMaterial"]> = async () => ({
    sentences: [],
    words: [],
    server: { count: 20, capped: false },
  });
  const failing = (forms: () => Promise<Record<string, WordForms>>, degraded: boolean) =>
    ({ ...server().data, degraded: () => degraded, forms }) as PracticeData;

  it("says the server cannot be reached when the forms fail", async () => {
    const kit = await setup({
      practice: { data: failing(async () => ({}), true), topicMaterial: sentences },
    });
    await expect(lesson(kit)).rejects.toMatchObject({ unreachable: true });
  });

  it("waits 10 seconds for slow forms, then says so", async () => {
    const forms = vi.fn(() => new Promise<Record<string, WordForms>>(() => {}));
    const kit = await setup({
      practice: { data: failing(forms, false), topicMaterial: sentences },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const got = expect(lesson(kit)).rejects.toMatchObject({ unreachable: true });
      await vi.waitFor(() => expect(forms).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(10_000);
      await got;
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for no forms when the sentences could not be reached", async () => {
    const forms = vi.fn(async () => ({}));
    const kit = await setup({
      practice: {
        data: failing(forms, false),
        topicMaterial: async () => ({ sentences: [], words: [], unreachable: true as const }),
      },
    });
    await expect(lesson(kit)).rejects.toMatchObject({ unreachable: true });
    expect(forms).not.toHaveBeenCalled();
  });

  it("does not wait for the server with five verbs on the device", async () => {
    const forms = vi.fn(() => new Promise<Record<string, WordForms>>(() => {}));
    const kit = await setup({
      here: formsFor(keys(1001, 1006)),
      practice: { data: failing(forms, false) },
    });
    expect(asked(await lesson(kit))).toEqual(keys(1001, 1006));
    expect(forms).not.toHaveBeenCalled();
  }, 5000);
});
