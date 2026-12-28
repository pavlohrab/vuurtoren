/** "de or het?" also from the starter nouns, for a learner without texts of their own (S14). */
import { type StarterWord, starterLevelOfRank } from "@app/anki";
import { type Exercise, type StopLevel, ref } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";

// The lessons below were written down in Dutch time, and the helpers make their dates when they load.
vi.hoisted(() => {
  process.env.TZ = "Europe/Amsterdam";
});

import type { LivePracticeDeps } from "./livePractice.js";
import { starterNouns } from "./starterNouns.js";
import { loadStarterWords } from "./starterWords.js";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  answer,
  cards,
  closeAll,
  joinWords,
  plansMade,
  todaySetup,
  topicAnswered,
  usedApp,
  startAny,
} from "./todayTestKit.js";

afterEach(closeAll);

const noun = (rank: number, word = `n${rank}`, o: Partial<StarterWord> = {}): StarterWord => ({
  rank,
  word,
  pos: "noun",
  article: rank % 2 ? "de" : "het",
  gloss: `english ${rank}`,
  ...o,
});
const nouns = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => noun(from + i));
const keys = (from: number, to: number) => nouns(from, to).map((w) => w.word);

/** Cards of these words that were answered. */
const started = (words: readonly string[]) =>
  cards(
    words.map((key, i) => ({ key, id: 100 + i, due: DAY0 + 30 * DAY, lastReview: DAY0 - DAY })),
  );

/** A learner's texts with a hit on each of these nouns. */
const texts =
  (words: readonly string[]): NonNullable<LivePracticeDeps["topicMaterial"]> =>
  async () => ({
    sentences: [],
    words: words.map((key) => ({
      key,
      lemma: key,
      pos: "NOUN",
      zipf: 4,
      sentence: { text: `Ik zie de ${key}.`, target: [10, 10 + key.length], source: "text" },
    })),
  });

async function setup(
  o: {
    list?: StarterWord[];
    started?: readonly string[];
    stop?: StopLevel;
    events?: AppEvent[];
    practice?: Partial<LivePracticeDeps>;
    kit?: Kit;
  } = {},
) {
  const list = o.list ?? nouns(1, 60);
  return todaySetup({
    starter: [],
    events: [...usedApp(), ...(o.started?.length ? [started(o.started)] : []), ...(o.events ?? [])],
    practice: {
      starter: { words: async () => list, stop: async () => o.stop ?? "A1" },
      ...o.practice,
    },
    ...o.kit,
  });
}

const lesson = (kit: Awaited<ReturnType<typeof setup>>, size = 8, topicId = "de-het") =>
  kit.services.startTopicPractice({ topicId, detects: ["diminutives"], kinds: ["gender"], size });
const asked = (xs: readonly Exercise[]) => xs.map((x) => x.key);
/** The topic's count, with what a day's plan has read by then. */
const count = async (kit: Awaited<ReturnType<typeof setup>>, topicId = "de-het", stop = "A1") =>
  kit.practice.freshCount(topicId, {
    cards: await kit.repo.nativeCardFacts("nl"),
    words: await kit.repo.words("nl", { statesOnly: true }),
    stop: stop as StopLevel,
  });
const withArticles: Partial<LivePracticeDeps> = {
  dictionary: async (lemmas) =>
    Object.fromEntries(lemmas.map((l) => [l, [{ pos: "noun", glosses: ["x"], article: "de" }]])),
};

describe("de-het from the starter nouns", () => {
  it("no texts and 30 started nouns give a lesson of 8 of them", async () => {
    const kit = await setup({ started: keys(21, 50) });
    const xs = await lesson(kit);
    expect(xs).toHaveLength(8);
    expect(asked(xs).filter((k) => !keys(21, 50).includes(k))).toEqual([]);
    expect(new Set(asked(xs)).size).toBe(8);
    for (const x of xs) {
      const n = Number(x.key.slice(1));
      expect(x).toMatchObject({
        kind: "gender",
        skill: "gender",
        topic: "de-het",
        fromTopic: true,
        answer: n % 2 ? "de" : "het",
        choices: ["de", "het"],
        prompt: { text: x.key, hint: `english ${n}` },
      });
      expect(x.explanation).toContain(`${x.answer} ${x.key}`);
    }
  });

  it("gives the same lessons as before the starter verbs", async () => {
    // Made with the code of ab7cacb2, on these days, in Dutch time.
    const before = {
      0: "n39 n24 n36 n23 n38 n35 n37 n29",
      1: "n22 n32 n34 n26 n21 n40 n27 n28",
      2: "n25 n33 n30 n31 n1 n2 n3 n4",
      5: "n35 n24 n38 n23 n36 n37 n29 n39",
    };
    const kit = await setup({ started: keys(21, 40) });
    for (const [n, lesson] of Object.entries(before))
      expect((await onDay(kit, Number(n))).join(" ")).toBe(lesson);
  });

  it("a noun that went into another word is as known as that word", async () => {
    // n1001 is of a later stop: it is asked for its card only.
    const list = [...nouns(1, 6), ...nouns(1001, 1002)];
    const kit = await setup({ list, started: ["n1001", "n1002"] });
    const before = await count(kit);
    await joinWords(kit.repo, "n1002", "n1001");
    expect(await count(kit)).toBe(before);
    expect(asked(await lesson(kit)).sort()).toEqual([...keys(1, 6), "n1001", "n1002"].sort());
  });

  it("fills with the open stop's nouns, most common first, after the started ones", async () => {
    const kit = await setup({ started: keys(41, 43) });
    const xs = await lesson(kit);
    expect(asked(xs).slice(0, 3).sort()).toEqual(keys(41, 43));
    expect(asked(xs).slice(3)).toEqual(keys(1, 5));
  });

  it("takes the unmet nouns of the open stop only", async () => {
    const list = [...nouns(1, 10), ...nouns(1001, 1010), ...nouns(2001, 2010)];
    expect(starterLevelOfRank(1001)).toBe(3);
    const kit = await setup({ list, stop: "A2" });
    expect(asked(await lesson(kit))).toEqual(keys(1001, 1008));
  });

  /** Asks a lesson on the n-th study day from the first. */
  const onDay = async (kit: Awaited<ReturnType<typeof setup>>, n: number) => {
    kit.clock.set(AT_9 + n * DAY);
    return asked(await lesson(kit));
  };
  const among = (xs: readonly string[], list: readonly string[]) =>
    xs.filter((k) => list.includes(k));

  it("asks the known nouns that waited longest first", async () => {
    const kit = await setup({ started: keys(21, 40) });
    const first = await onDay(kit, 0);
    const second = await onDay(kit, 1);
    expect(among(second, first)).toEqual([]);
    const later = await onDay(kit, 10);
    const never = keys(21, 40).filter((k) => !first.includes(k) && !second.includes(k));
    expect(later.slice(0, 4).sort()).toEqual(never);
    expect(among(later.slice(4), first)).toHaveLength(4);
  });

  it("asks no unmet noun while enough known ones have waited 3 days", async () => {
    const kit = await setup({ started: keys(21, 30) });
    const first = await onDay(kit, 0);
    const later = await onDay(kit, 3);
    const left = keys(21, 30).filter((k) => !first.includes(k));
    expect(later.slice(0, 2).sort()).toEqual(left);
    expect(among(later, keys(21, 30))).toHaveLength(8);
  });

  it("lets a noun asked in the last 3 days wait behind 4 unmet ones at most", async () => {
    const kit = await setup({ started: keys(21, 30) });
    const first = await onDay(kit, 0);
    const second = await onDay(kit, 2);
    const left = keys(21, 30).filter((k) => !first.includes(k));
    expect(second.slice(0, 2).sort()).toEqual(left);
    expect(second.slice(2, 6)).toEqual(keys(1, 4));
    expect(among(second.slice(6), first)).toHaveLength(2);
  });

  it("holds no unmet noun back while the learner knows fewer than 8", async () => {
    const kit = await setup({ started: keys(21, 27) });
    await onDay(kit, 0);
    // The first lesson had the 7 and n1, so the next most common ones come.
    expect(await onDay(kit, 1)).toEqual(keys(2, 9));
  });

  it("counts a noun marked known as one the learner knows", async () => {
    const kit = await setup({
      events: [{ type: "WordStateSet", lang: "nl", key: "n50", state: "known" }],
    });
    expect(asked(await lesson(kit))[0]).toBe("n50");
  });

  it("takes the learner's own words first, and no starter noun when they are enough", async () => {
    const own = ["kat", "hond", "boek", "raam", "deur", "stoel", "tafel", "bed", "pen", "tas"];
    const kit = await setup({
      started: keys(1, 30),
      practice: { topicMaterial: texts(own), ...withArticles },
    });
    const xs = await lesson(kit);
    expect(xs).toHaveLength(8);
    expect(asked(xs).filter((k) => !own.includes(k))).toEqual([]);
  });

  it("puts the learner's own words before the starter nouns, none twice", async () => {
    const kit = await setup({
      started: keys(1, 30),
      practice: { topicMaterial: texts(["kat", "n1", "n2"]), ...withArticles },
    });
    const xs = asked(await lesson(kit));
    expect(xs.slice(0, 3).sort()).toEqual(["kat", "n1", "n2"]);
    expect(new Set(xs).size).toBe(8);
  });

  it("asks the learner's own nouns that waited longest first, more than 40 too", async () => {
    const own = Array.from({ length: 48 }, (_, i) => `eigen${i}`);
    const kit = await setup({
      list: [],
      practice: { topicMaterial: texts(own), ...withArticles },
    });
    const all: string[] = [];
    for (let day = 0; day < 6; day++) {
      kit.clock.set(AT_9 + day * DAY);
      all.push(...asked(await lesson(kit)));
    }
    expect(new Set(all).size).toBe(48);
  });

  const OWN = ["kat", "hond", "boek", "raam", "deur", "stoel", "tafel", "bed"];
  const withOwn = (o: Parameters<typeof setup>[0] = {}, own: readonly string[] = OWN) =>
    setup({ ...o, practice: { topicMaterial: texts(own), ...withArticles } });

  it("lets the learner's own nouns wait 3 days behind the starter nouns", async () => {
    const kit = await withOwn();
    expect((await onDay(kit, 0)).sort()).toEqual([...OWN].sort());
    expect(await onDay(kit, 1)).toEqual(keys(1, 8));
    expect(await onDay(kit, 2)).toEqual(keys(9, 16));
    // Rested again, so before any starter noun.
    expect((await onDay(kit, 3)).sort()).toEqual([...OWN].sort());
  });

  it("asks own nouns that rest when there is nothing else, so no lesson gets shorter", async () => {
    const kit = await withOwn({ list: nouns(1, 3) });
    await onDay(kit, 0);
    const second = await onDay(kit, 1);
    expect(second.slice(0, 3)).toEqual(keys(1, 3));
    expect(among(second, OWN)).toHaveLength(5);
    // Among the resting own nouns the ones that waited longest come first.
    const third = await onDay(kit, 2);
    expect(third).toHaveLength(8);
    expect(third.slice(3, 6).sort()).toEqual(OWN.filter((k) => !second.includes(k)).sort());
  });

  it("puts resting own nouns behind the rested ones and 4 unmet starter nouns", async () => {
    const kit = await withOwn({ started: keys(21, 30) });
    await onDay(kit, 0);
    const second = await onDay(kit, 1);
    expect(among(second, keys(21, 30))).toHaveLength(8);
    const third = await onDay(kit, 2);
    const left = keys(21, 30).filter((k) => !second.includes(k));
    expect(third.slice(0, 2).sort()).toEqual(left);
    expect(third.slice(2, 6)).toEqual(keys(1, 4));
    // Asked two days ago, so before the known starter nouns of yesterday.
    expect(among(third.slice(6), OWN)).toHaveLength(2);
  });

  it("asks no noun with two right articles or plural from the learner's texts either", async () => {
    const own = ["kat", "blog", "figuur", "data", "kleren"];
    const kit = await setup({
      list: [],
      practice: { topicMaterial: texts([...own, "hond", "raam", "deur", "bed"]), ...withArticles },
    });
    expect(asked(await lesson(kit)).sort()).toEqual(["bed", "deur", "hond", "kat", "raam"]);
  });

  it("leaves out both articles, a plural without a singular, a name and an ignored word", async () => {
    const list = [
      noun(1, "soort", { article: "de/het" }),
      noun(2, "kleren", { article: "de" }),
      noun(3, "Jan", { pos: "proper noun", article: "de" }),
      noun(4, "iets", { pos: "pronoun" }),
      noun(5, "weg"),
      ...nouns(6, 20),
    ];
    const kit = await setup({
      list,
      started: ["soort", "kleren", "Jan", "iets", "weg"],
      events: [{ type: "WordStateSet", lang: "nl", key: "weg", state: "ignored" }],
    });
    expect(asked(await lesson(kit))).toEqual(keys(6, 13));
  });

  it("adds none to another topic of the gender kind", async () => {
    const kit = await setup();
    expect(await lesson(kit, 8, "diminutives")).toEqual([]);
    expect(await count(kit, "diminutives")).toBe(0);
  });

  it("makes the topic page ready, and a missed noun gets another one", async () => {
    const kit = await setup({ started: keys(1, 30) });
    expect(
      await kit.practice.topicPracticeReady({
        topicId: "de-het",
        detects: ["diminutives"],
        kinds: ["gender"],
      }),
    ).toBe(true);
    const xs = await lesson(kit);
    await answer(kit, xs[0]!, false);
    const again = (await kit.services.comeBack!(xs[0]!))!;
    expect(asked(xs)).not.toContain(again.key);
    expect(keys(1, 30)).toContain(again.key);
  });

  it("counts them as fresh, less the topic's answers, and builds what it counts", async () => {
    const list = nouns(1, 12);
    const kit = await setup({
      list,
      events: Array.from({ length: 7 }, (_, i) => topicAnswered("de-het", DAY0 - DAY + i)),
    });
    expect(await count(kit)).toBe(5);
    expect(await lesson(kit)).toHaveLength(8);
  });

  it("counts from what the plan has read, with no read of cards or words of its own", async () => {
    const kit = await setup({ started: keys(1, 30) });
    const read = {
      cards: await kit.repo.nativeCardFacts("nl"),
      words: await kit.repo.words("nl", { statesOnly: true }),
      stop: "A1" as const,
    };
    const cardReads = vi.spyOn(kit.repo, "nativeCardFacts");
    const wordReads = vi.spyOn(kit.repo, "words");
    expect(await kit.practice.freshCount("de-het", read)).toBe(60);
    expect(cardReads).not.toHaveBeenCalled();
    expect(wordReads).not.toHaveBeenCalled();
  });

  it("adds no read of all cards or words to the day's plan", async () => {
    const reads = async (starter: boolean) => {
      const kit: Awaited<ReturnType<typeof setup>> = await setup({
        started: keys(1, 30),
        // A practice without a starter list, to compare with.
        ...(starter ? {} : { practice: { starter: undefined } as object }),
        kit: {
          now: AT_9,
          deps: {
            practice: {
              lessonFromRefs: (...a) => kit.practice.lessonFromRefs(...a),
              freshCount: (...a) => kit.practice.freshCount(...a),
            },
          },
        },
      });
      const cardReads = vi.spyOn(kit.repo, "nativeCardFacts");
      const wordReads = vi.spyOn(kit.repo, "words");
      await kit.services.today();
      const [made] = await plansMade(kit.repo);
      const plan = (made!.event as Extract<AppEvent, { type: "TodayPlanned" }>).plan;
      const topics = plan.steps.map((s) => s.topic).filter(Boolean);
      return { topics, cards: cardReads.mock.calls.length, words: wordReads.mock.calls.length };
    };
    const withNouns = await reads(true);
    const without = await reads(false);
    expect(withNouns.topics).toContain("de-het");
    expect([withNouns.cards, withNouns.words]).toEqual([without.cards, without.words]);
  });

  it("counts 0 and makes no lesson where the starter list has no noun to ask", async () => {
    const kit = await setup({ list: [] });
    expect(await count(kit)).toBe(0);
    expect(await lesson(kit)).toEqual([]);
  });

  it("gives the day's lesson without the server, also after a topic that needed it", async () => {
    const kit = await setup({
      kit: {
        now: AT_9,
        starter: [],
        events: [
          ...usedApp(),
          {
            type: "TodayPlanned",
            lang: "nl",
            day: DAY0,
            dayEnd: DAY0 + DAY,
            plan: {
              day: DAY0,
              dayEnd: DAY0 + DAY,
              stop: "A1",
              minutes: 20,
              pace: 30,
              cardPace: 9,
              lessonSize: 10,
              steps: [
                {
                  kind: "grammar",
                  topic: "negation",
                  items: Array.from({ length: 8 }, (_, i) => ref.grammar("negation", i)),
                },
              ],
              spread: 0,
              grammarSaved: 0,
            },
          },
        ],
      },
      practice: {
        topicMaterial: async () => ({ sentences: [], words: [], unreachable: true }),
      },
    });
    const { exercises } = (await startAny(kit))!;
    expect(exercises.map((e) => e.topic)).toEqual(Array(8).fill("de-het"));
  });
});

describe("the starter list's nouns", () => {
  it("has 393 nouns at A1, each with one article but 'soort', which is not asked", async () => {
    const words = await loadStarterWords();
    const a1 = words.filter((w) => w.pos === "noun" && starterLevelOfRank(w.rank) <= 2);
    expect(a1).toHaveLength(393);
    expect(a1.filter((w) => w.article !== "de" && w.article !== "het").map((w) => w.word)).toEqual([
      "soort",
    ]);
    // Nor "blog", which is de and het.
    expect(starterNouns(a1)).toHaveLength(391);
  });

  it("leaves out the nouns with two right articles that the list gives one", async () => {
    const asked = new Set(starterNouns(await loadStarterWords()).map((n) => n.key));
    for (const word of ["blog", "figuur", "tablet", "omslag", "icoon", "weblog", "data"])
      expect(asked.has(word), word).toBe(false);
  });

  it("leaves out the plurals without a singular of the higher levels", async () => {
    const asked = new Set(starterNouns(await loadStarterWords()).map((n) => n.key));
    for (const plural of [
      "kleren",
      "hersenen",
      "financiën",
      "inkomsten",
      "middeleeuwen",
      "strijdkrachten",
      "manschappen",
    ])
      expect(asked.has(plural)).toBe(false);
  });
});
