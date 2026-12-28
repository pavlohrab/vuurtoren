/** The slips of Today and Practice, on the real services. */
import { ALL_SKILLS, type Exercise, UNGRADED, nextStudyDayStart, splitMeaningKey } from "@app/core";
import { grammarTopic } from "@app/content";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GRAMMAR_LEVELS } from "./grammarLevels.js";
import type { LivePracticeDeps } from "./livePractice.js";
import { MON2, SUN1, startDayOn, tapped, textOf, topicAnswersOn } from "./todayEvents.js";
import {
  AT_9,
  DAY0,
  FOUR,
  HOUR,
  MIN,
  type TodayKit,
  answer,
  answerRef,
  answered,
  bare,
  cards,
  closeAll,
  dueCards,
  dueItems,
  itemsOf,
  joinWords,
  neverAsked,
  refsOf,
  saved,
  scheduleDue,
  starterList,
  stateSet,
  storyText,
  sync,
  tappedFour,
  todaySetup,
  topicAnswered,
  usedApp,
  withoutEnglish,
} from "./todayTestKit.js";
import type { TodayOptions } from "./todayTypes.js";
import { topicOrder } from "./topicOrder.js";
import type { PracticeOptions } from "./types.js";

afterEach(closeAll);

const practice = async (kit: TodayKit, keys: string[], correct = true) => {
  for (const e of await kit.services.startPractice({ keys, size: keys.length }))
    if (!UNGRADED.has(e.kind)) await answer(kit, e, correct);
};
const met = async (kit: TodayKit, place: "today" | "practice" = "practice") =>
  (await kit.services.slips(place)).met;
const mistakes = async (kit: TodayKit, place: "today" | "practice" = "practice") =>
  (await kit.services.slips(place)).mistakes;

describe("Words you met while reading", () => {
  it("tap four, save none, practice them, and the slip is gone, also after a restart and on a second device", async () => {
    const a = await todaySetup({ events: tappedFour(), deviceId: "a" });
    const b = await todaySetup({ deviceId: "b" });
    expect(await met(a)).toEqual({
      textId: "t1",
      title: "t1",
      keys: [...FOUR].reverse(),
      words: ["haven", "fiets", "brug"],
    });
    expect(await met(a, "today")).toBeNull();
    await practice(a, FOUR);
    expect(await met(a)).toBeNull();
    await sync(a, b);
    expect(await met(b)).toBeNull();
    const events = (await a.repo.events()).map((e) => e.event);
    const again = await todaySetup({ events, deviceId: "c" });
    expect(await met(again)).toBeNull();
  });

  it("one wrong answer is enough to leave", async () => {
    const kit = await todaySetup({ events: tappedFour() });
    await practice(kit, FOUR, false);
    expect(await met(kit)).toBeNull();
  });

  it("save two of four: those two are in the day's plan and not in the slip", async () => {
    const kit = await todaySetup({ events: [...tappedFour(), saved(["gracht", "brug"])] });
    expect(refsOf((await kit.services.today())!.plan, "n")).toEqual(
      expect.arrayContaining(["gracht", "brug"]),
    );
    expect((await met(kit))!.keys).toEqual(["haven", "fiets"]);
  });

  it("the four words, tapped again after you practiced them, stay out", async () => {
    const kit = await todaySetup({ events: tappedFour() });
    await practice(kit, FOUR);
    kit.clock.set(AT_9 + HOUR);
    await kit.repo.appendAll(tapped("t1", FOUR, AT_9 + HOUR));
    expect(await met(kit)).toBeNull();
  });

  it("a word saved after the plan was made leaves the slip too", async () => {
    const kit = await todaySetup({ events: tappedFour() });
    await kit.services.today();
    await kit.repo.append(saved(["gracht"]));
    expect((await met(kit))!.keys).toEqual(["haven", "fiets", "brug"]);
  });

  it("a tapped word of the day's list is not in it, also when Practice opens before Today", async () => {
    const kit = await todaySetup({
      events: [...usedApp(), ...textOf("t1", 400), ...tapped("t1", ["w1", "brug"], AT_9 - HOUR)],
    });
    expect((await met(kit))!.keys).toEqual(["brug"]);
    expect(refsOf((await kit.services.today())!.plan, "n")).toContain("w1");
  });

  it("a word answered on Review is out", async () => {
    const events = [
      ...tappedFour(),
      cards([{ key: "brug", id: 7000, due: DAY0 + 90 * 24 * HOUR }]),
    ];
    expect((await met(await todaySetup({ events })))!.keys).toEqual(["haven", "fiets", "gracht"]);
  });

  it("an answer in a grammar lesson is no answer to its word", async () => {
    const events = [...tappedFour(), { ...topicAnswered("negation", AT_9 - MIN), key: "brug" }];
    expect((await met(await todaySetup({ events: events as AppEvent[] })))!.keys).toContain("brug");
  });

  it("tapped words left over do not stand in the way of a finished day", async () => {
    const kit = await todaySetup({ events: [...tappedFour(), dueCards(3)] });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    expect((await kit.services.today())!.progress.finished).toBe(true);
    expect(await met(kit)).not.toBeNull();
  });

  it("known and ignored words are out", async () => {
    const kit = await todaySetup({
      events: [...tappedFour(), stateSet("gracht", "known"), stateSet("brug", "ignored")],
    });
    expect((await met(kit))!.keys).toEqual(["haven", "fiets"]);
  });

  it.each<[string, () => AppEvent[]]>([
    ["saved", () => [saved(["bank~bench"])]],
    ["known", () => [stateSet("bank~bench", "known")]],
    ["ignored", () => [stateSet("bank~bench", "ignored")]],
    ["practiced", () => [answered("bank~bench", AT_9 - 30 * MIN)]],
    ["planned", () => [cards([{ key: "bank~bench", id: 7000, due: DAY0 - HOUR }])]],
  ])("tap bank, then its meaning is %s, and the slip is gone", async (_what, then) => {
    const start = [...usedApp(), ...textOf("t1", 400), ...tapped("t1", ["bank"], AT_9 - HOUR)];
    expect((await met(await todaySetup({ events: start })))!.keys).toEqual(["bank"]);
    expect(await met(await todaySetup({ events: [...start, ...then()] }))).toBeNull();
  });

  it("a tapped name that was merged is the word that stayed", async () => {
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        ...textOf("t1", 400),
        cards([
          { key: "fietsen", id: 7000 },
          { key: "fiets", id: 7001 },
        ]),
        ...tapped("t1", ["fietsen", "fiets"], AT_9 - HOUR),
      ],
      starter: [],
    });
    await joinWords(kit.repo, "fietsen", "fiets");
    kit.dropCaches();
    const [went, stayed] = [...(await kit.repo.nativeWordsNow("nl"))][0]!;
    // No list has it yet: the slip is asked as on a day without one.
    vi.spyOn(kit.repo, "planAt").mockResolvedValue(null);
    vi.spyOn(kit.today, "reviewPlan").mockResolvedValue(null);
    expect([went, stayed].sort()).toEqual(["fiets", "fietsen"]);
    expect((await met(kit))?.keys).toEqual([stayed]);
    await practice(kit, [went]);
    expect(await met(kit)).toBeNull();
  });

  it("a word tapped under both of its names is asked once, and leaves with one lesson", async () => {
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        ...textOf("t1", 400),
        cards([
          { key: "fietsen", id: 7000 },
          { key: "fiets", id: 7001 },
        ]),
        ...tapped("t1", ["fietsen"], AT_9 - 2 * HOUR),
        ...tapped("t1", ["fiets", "brug"], AT_9 - HOUR),
      ],
      starter: [],
    });
    await joinWords(kit.repo, "fietsen", "fiets");
    kit.dropCaches();
    const [, stayed] = [...(await kit.repo.nativeWordsNow("nl"))][0]!;
    vi.spyOn(kit.repo, "planAt").mockResolvedValue(null);
    vi.spyOn(kit.today, "reviewPlan").mockResolvedValue(null);
    expect((await met(kit))!.keys.sort()).toEqual(["brug", stayed].sort());
    await practice(kit, [stayed]);
    expect((await met(kit))!.keys).toEqual(["brug"]);
  });

  it("a word practiced weeks ago stays out when it is tapped again", async () => {
    const before = answered("brug", DAY0 - 40 * 24 * HOUR, { due: DAY0 + 40 * 24 * HOUR });
    const kit = await todaySetup({ events: [...tappedFour(), before] });
    expect((await met(kit))!.keys).toEqual(["haven", "fiets", "gracht"]);
  });

  it("a word that is asked in the text it was tapped in is found there, also in an old one", async () => {
    // Fifteen newer texts, more than are read for a word without a text of its own.
    const newer = Array.from({ length: 15 }, (_, i) => storyText(`z${i}`, "Het is goed.")).flat();
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        ...storyText("t1", "De markt is vandaag open."),
        ...newer,
        ...["de", "zijn", "vandaag", "open"].map((k) => stateSet(k, "known")),
        ...tapped("t1", ["markt"], AT_9 - HOUR),
      ],
      practice: bare(["markt"]),
    });
    expect((await met(kit))?.keys).toEqual(["markt"]);
  });

  it("a word that can only be heard is not named on a page without a Dutch voice", async () => {
    // The service still hears a voice that the page no longer has.
    const kit = await todaySetup({
      events: [...tappedFour(), answered("haven", AT_9 - HOUR, { correct: false })],
      practice: { ...bare(["haven", "fiets"]), canHear: async () => true },
    });
    const heard = await kit.services.slips("practice");
    expect([heard.met!.keys, heard.mistakes!.keys]).toEqual([
      ["fiets", "brug", "gracht"],
      ["haven"],
    ]);
    const silent = await kit.services.slips("practice", { noVoice: true });
    expect([silent.met!.keys, silent.mistakes]).toEqual([["brug", "gracht"], null]);
    const { keys } = silent.met!;
    const asked = await kit.services.startPractice({ keys, size: keys.length, noVoice: true });
    expect(new Set(asked.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key))).toEqual(
      new Set(keys),
    );
  });

  it("with words in Anki a word that only a voice can ask stays: it opens a lesson", async () => {
    const kit = await todaySetup({
      profile: { mode: "connected" },
      events: tappedFour(),
      practice: { ...bare(["haven", "fiets"]), canHear: async () => true },
    });
    const { met } = await kit.services.slips("practice", { asCards: true });
    expect(met!.keys).toEqual(["haven", "fiets", "brug", "gracht"]);
    const silent = await kit.services.slips("practice", { asCards: true, noVoice: true });
    expect(silent.met!.keys).toEqual(["brug", "gracht"]);
  });

  it("a text that was deleted has no slip", async () => {
    const kit = await todaySetup({
      events: [...tappedFour(), ...textOf("t2", 400), ...tapped("t2", ["markt"], AT_9 - MIN)],
    });
    expect((await met(kit))!.textId).toBe("t2");
    await kit.repo.append({ type: "TextDeleted", textId: "t2" });
    expect((await met(kit))!.textId).toBe("t1");
  });

  it("Today takes the text with the most words, Practice the last one", async () => {
    const six = ["een", "twee", "drie", "vier", "vijf", "zes"];
    const kit = await todaySetup({
      events: [
        ...tappedFour(AT_9 - 3 * HOUR),
        ...textOf("t2", 400),
        ...tapped("t2", six, AT_9 - 2 * HOUR),
        ...textOf("t3", 400),
        ...tapped("t3", ["markt"], AT_9 - HOUR),
      ],
    });
    expect((await met(kit, "today"))!.keys).toEqual([...six].reverse());
    expect(await met(kit)).toMatchObject({ textId: "t3", keys: ["markt"] });
  });

  it("Today counts only the words of a text that can be asked", async () => {
    const seven = ["een", "twee", "drie", "vier", "vijf", "zes", "zeven"];
    const six = ["aap", "noot", "mies", "wim", "zus", "jet"];
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        ...textOf("t1", 400),
        ...tapped("t1", six, AT_9 - 2 * HOUR),
        ...textOf("t2", 400),
        ...tapped("t2", seven, AT_9 - HOUR),
      ],
      practice: bare(seven.slice(0, 2)),
    });
    expect(await met(kit, "today")).toMatchObject({ textId: "t1", keys: [...six].reverse() });
  });

  it("the first three words have their article", async () => {
    const dictionaryHere = async (lemmas: string[]) => ({
      found: Object.fromEntries(
        lemmas.map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: "de" as const }]]),
      ),
      pack: true,
    });
    const kit = await todaySetup({ events: tappedFour(), practice: { dictionaryHere } });
    expect((await met(kit))!.words).toEqual(["de haven", "de fiets", "de brug"]);
  });

  it("a word with no English and no sentence that fits is not in the slip", async () => {
    const kit = await todaySetup({ events: tappedFour(), practice: bare(["haven"]) });
    expect((await met(kit))!.keys).toEqual(["fiets", "brug", "gracht"]);
    await practice(kit, ["gracht", "brug", "fiets"]);
    expect(await met(kit)).toBeNull();
  });

  it.each<[string, PracticeOptions, Partial<LivePracticeDeps>]>([
    ["four switches off", { skills: ["listening"] }, {}],
    ["no Dutch voice", { noVoice: true }, { canHear: async () => false }],
    ["both", { skills: ["listening"], noVoice: true }, { canHear: async () => false }],
  ])("every word of a slip has an exercise in its lesson: %s", async (_name, opts, deps) => {
    const kit = await todaySetup({ events: tappedFour(), practice: deps });
    const { keys } = (await met(kit))!;
    expect(keys).toHaveLength(4);
    const asked = await kit.services.startPractice({ keys, size: keys.length, ...opts });
    expect(new Set(asked.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key))).toEqual(
      new Set(keys),
    );
  });

  it("the slips ask no server and no AI, and read no text for words with English", async () => {
    const kit = await todaySetup({
      events: tappedFour(),
      practice: { data: neverAsked(), translate: () => Promise.reject(new Error("asked")) },
    });
    const texts = [vi.spyOn(kit.repo, "getTexts"), vi.spyOn(kit.repo, "getText")];
    expect(await met(kit)).not.toBeNull();
    expect(await met(kit)).not.toBeNull();
    for (const read of texts) expect(read).not.toHaveBeenCalled();
  });

  it("the practiced words come back the next study day or later", async () => {
    const kit = await todaySetup({ events: tappedFour() });
    await practice(kit, FOUR);
    const items = await kit.repo.practiceItems("nl");
    for (const key of FOUR)
      expect(items.find((i) => i.key === key)!.due).toBeGreaterThanOrEqual(
        nextStudyDayStart(kit.clock.now()),
      );
  });

  it("words in Anki: tapped words and mistakes, no new words", async () => {
    const kit = await todaySetup({
      profile: { mode: "connected" },
      events: [...tappedFour(), answered("markt", AT_9 - HOUR, { correct: false })],
    });
    const s = await kit.services.slips("practice");
    expect([s.met!.keys.length, s.mistakes!.keys, s.more]).toEqual([4, ["markt"], null]);
  });

  it("words in Anki: a word added to Anki from here is out", async () => {
    const added: AppEvent = {
      type: "NoteAddedToAnki",
      lang: "nl",
      key: "brug~bridge",
      noteId: 1,
      deck: "Nederlands",
    };
    const kit = await todaySetup({
      profile: { mode: "connected" },
      events: [...tappedFour(), added],
    });
    expect((await met(kit))!.keys).toEqual(["haven", "fiets", "gracht"]);
  });
});

describe("Your mistakes this week", () => {
  const missed = (key: string, at: number) => answered(key, at, { correct: false });
  const at = (n: number) => AT_9 - HOUR + n * MIN;

  it("one of four answered wrong is gone from the slip and comes back through Your mistakes, until it is right", async () => {
    const kit = await todaySetup({ events: tappedFour(), deviceId: "a" });
    await practice(kit, ["gracht"], false);
    expect((await met(kit))!.keys).not.toContain("gracht");
    expect(await mistakes(kit)).toEqual({ keys: ["gracht"], words: ["gracht"] });
    const other = await todaySetup({ deviceId: "b" });
    await sync(kit, other);
    expect((await mistakes(other))!.keys).toEqual(["gracht"]);
    await practice(kit, ["gracht"], true);
    expect(await mistakes(kit)).toBeNull();
    await sync(kit, other);
    expect(await mistakes(other)).toBeNull();
  });

  it("mistakes start on Monday", async () => {
    // Due much later, so that it is not out for being on the day's list.
    const due = SUN1 + 40 * 24 * HOUR;
    const sunday = answered("huis", SUN1 + HOUR, { correct: false, due });
    const events = [...usedApp(SUN1), sunday];
    const kit = await todaySetup({ now: MON2 + 5 * HOUR, events });
    expect(await mistakes(kit)).toBeNull();
    const now = [...events, missed("huis", MON2)];
    // The list of the day has a word that is due, so this one is due later.
    const later = await todaySetup({ now: MON2 + 5 * HOUR, events: now });
    expect((await mistakes(later))!.keys).toEqual(["huis"]);
  });

  it("five on Today, one on Practice, newest first", async () => {
    const keys = ["een", "twee", "drie", "vier", "vijf"];
    const events = [...usedApp(), ...keys.map((k, i) => missed(k, at(i)))];
    const kit = await todaySetup({ events: events.slice(0, -1) });
    expect(await mistakes(kit, "today")).toBeNull();
    expect((await mistakes(kit))!.keys).toEqual(["vier", "drie", "twee", "een"]);
    const all = await todaySetup({ events });
    expect((await mistakes(all, "today"))!.keys).toEqual([...keys].reverse());
  });

  it("a missed word goes with its meaning, and two meanings stay two", async () => {
    const after = async (...events: AppEvent[]) =>
      (await mistakes(await todaySetup({ events: [...usedApp(), ...events] })))?.keys ?? null;
    expect(await after(missed("bank", at(1)), answered("bank~bench", at(2)))).toBeNull();
    expect(await after(missed("bank~bench", at(1)), answered("bank", at(2)))).toBeNull();
    expect(await after(missed("bank~bank", at(1)), answered("bank~bench", at(2)))).toEqual([
      "bank~bank",
    ]);
    // The right answer came first.
    expect(await after(answered("bank~bench", at(1)), missed("bank", at(2)))).toEqual(["bank"]);
  });

  it("a word of the day's list and an ignored word are out, both by the word", async () => {
    const miss = [...usedApp(), missed("bank", at(1))];
    const planned = cards([{ key: "bank~bench", id: 7000, due: DAY0 - HOUR }]);
    expect(await mistakes(await todaySetup({ events: [...miss, planned] }))).toBeNull();
    const ignored = stateSet("bank~bench", "ignored");
    expect(await mistakes(await todaySetup({ events: [...miss, ignored] }))).toBeNull();
  });

  it("I know it after the miss takes the word out, before the miss it does not", async () => {
    const kit = await todaySetup({ events: [...usedApp(), missed("brug", at(1))] });
    expect((await mistakes(kit))!.keys).toEqual(["brug"]);
    await kit.repo.append(stateSet("brug", "known"));
    expect(await mistakes(kit)).toBeNull();
    kit.clock.set(AT_9 + MIN);
    await kit.repo.append(missed("brug", AT_9 + MIN));
    expect((await mistakes(kit))!.keys).toEqual(["brug"]);
  });

  it("I know it is for its own meaning", async () => {
    const kit = await todaySetup({ events: [...usedApp(), missed("bank~bank", at(1))] });
    await kit.repo.append(stateSet("bank~bench", "known"));
    expect((await mistakes(kit))!.keys).toEqual(["bank~bank"]);
    await kit.repo.append(stateSet("bank", "known"));
    expect(await mistakes(kit)).toBeNull();
  });

  it("a right answer or Hard on Review takes the word out, Again does not", async () => {
    const start = [...usedApp(), missed("brug", at(1))];
    for (const [rating, left] of [
      [3, null],
      [2, null],
      [1, ["brug"]],
    ] as const) {
      const kit = await todaySetup({ events: start });
      expect((await mistakes(kit))!.keys).toEqual(["brug"]);
      await kit.repo.append(cards([{ key: "brug", id: 7000 }]));
      await kit.services.answerReview(7000, rating, 2000);
      expect((await mistakes(kit))?.keys ?? null).toEqual(left);
    }
  });

  it("a word missed in a lesson of more due words is a mistake from tomorrow on", async () => {
    const kit = await todaySetup({
      deviceId: "a",
      starter: [],
      settings: { minutesPerDay: 5 },
      events: [...usedApp(), dueCards(38), ...dueItems(4, DAY0 - HOUR)],
    });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    const missed: string[] = [];
    while (await kit.services.moreDue())
      for (const e of await kit.services.startMoreDue())
        if (!UNGRADED.has(e.kind)) {
          await answer(kit, e, false);
          missed.push(e.key);
        }
    expect(missed.length).toBeGreaterThan(5);
    expect(missed.some((k) => k.startsWith("item"))).toBe(true);
    expect(await mistakes(kit, "today")).toBeNull();
    expect(await mistakes(kit)).toBeNull();
    const other = await todaySetup({ deviceId: "b", starter: [] });
    await sync(kit, other);
    expect(await mistakes(other)).toBeNull();
    kit.clock.set(nextStudyDayStart(AT_9) + HOUR);
    vi.spyOn(kit.repo, "planAt").mockResolvedValue(null);
    vi.spyOn(kit.today, "reviewPlan").mockResolvedValue(null);
    expect((await mistakes(kit))!.keys.sort()).toEqual(missed.sort());
  });

  it("I know it under a name that was merged is for the word that stayed", async () => {
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        cards([
          { key: "fietsen", id: 7000 },
          { key: "fiets", id: 7001 },
        ]),
      ],
      starter: [],
    });
    await joinWords(kit.repo, "fietsen", "fiets");
    kit.dropCaches();
    const [went, stayed] = [...(await kit.repo.nativeWordsNow("nl"))][0]!;
    vi.spyOn(kit.repo, "planAt").mockResolvedValue(null);
    vi.spyOn(kit.today, "reviewPlan").mockResolvedValue(null);
    await kit.repo.append(missed(stayed, at(1)));
    expect((await mistakes(kit))!.keys).toEqual([stayed]);
    await kit.repo.append(stateSet(went, "known"));
    expect(await mistakes(kit)).toBeNull();
  });

  it("a miss in a lesson that grades its card Hard is still a mistake", async () => {
    const schedule = scheduleDue(DAY0 + 9 * 24 * HOUR, at(1));
    const review: AppEvent = {
      type: "CardReviewed",
      lang: "nl",
      cardId: 7000,
      rating: 2,
      at: at(1),
      durationMs: 2000,
      schedule,
      via: "practice",
    };
    const kit = await todaySetup({
      events: [...usedApp(), missed("brug", at(1)), cards([{ key: "brug", id: 7000 }]), review],
    });
    expect((await mistakes(kit))!.keys).toEqual(["brug"]);
  });

  it("a mistake that cannot be asked any more is not in the slip", async () => {
    const kit = await todaySetup({
      events: [...usedApp(), missed("markt", AT_9 - HOUR)],
      practice: bare(["markt"]),
    });
    expect(await mistakes(kit)).toBeNull();
  });

  it("a mistake that was asked in its own text only is asked by its lesson", async () => {
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        ...storyText("t1", "De markt is vandaag open."),
        ...["de", "zijn", "vandaag", "open"].map((k) => stateSet(k, "known")),
        missed("markt", AT_9 - HOUR),
      ],
      practice: bare(["markt"]),
    });
    const { keys } = (await mistakes(kit))!;
    const lesson = await kit.services.startPractice({ keys, size: keys.length });
    expect(lesson.map((e) => e.key)).toContain("markt");
  });
});

describe("The two slips of Words", () => {
  it("are those of Practice, and nothing is read for the others", async () => {
    const kit = await todaySetup({ events: tappedFour() });
    const all = await kit.services.slips("practice");
    expect(all.met).not.toBeNull();
    expect(all.more).not.toBeNull();
    const marks = vi.spyOn(kit.repo, "knownMarks");
    const scores = vi.spyOn(kit.repo, "topicScores");
    expect(await kit.services.slips("practice", { only: "words" })).toEqual({
      met: all.met,
      mistakes: null,
      more: all.more,
      known: null,
      topics: [],
    });
    expect(marks).not.toHaveBeenCalled();
    expect(scores).not.toHaveBeenCalled();
  });
});

describe("Words you know", () => {
  const D = 24 * HOUR;
  const known = async (kit: TodayKit) => (await kit.services.slips("practice")).known;
  const keysOf = async (kit: TodayKit) => (await known(kit))?.keys ?? null;
  const graded = (lesson: readonly Exercise[]) => lesson.filter((e) => !UNGRADED.has(e.kind));
  /** Remembered words with a card, the first one answered longest ago. */
  const kept = (n: number, from = 0) =>
    cards(
      Array.from({ length: n }, (_, i) => ({
        key: `ken${from + i}`,
        id: 600 + from + i,
        due: DAY0 + 60 * D,
        lastReview: DAY0 - 40 * D + (from + i) * HOUR,
      })),
    );
  const review = async (kit: TodayKit, cardId: number, rating: 1 | 3, at: number) => {
    kit.clock.set(at);
    await kit.services.answerReview(cardId, rating, 2000);
  };

  /** Remembered words with a card that is due at `due`, answered before all of `kept`. */
  const waiting = (n: number, due = DAY0 - D) =>
    cards(
      Array.from({ length: n }, (_, i) => ({
        key: `due${i}`,
        id: 800 + i,
        due: due + i * MIN,
        lastReview: DAY0 - 90 * D + i * HOUR,
      })),
    );

  it("leave out the words that are due, so that Today offers as many after a lesson", async () => {
    const kit = await todaySetup({ events: [waiting(150), kept(12), ...usedApp()] });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    const before = (await kit.services.moreDue())!.left;
    expect(before).toBeGreaterThan(10);
    const lesson = graded(await kit.services.startKnownWords());
    expect(lesson.map((e) => e.key).filter((key) => key.startsWith("due"))).toEqual([]);
    for (const e of lesson) await answer(kit, e);
    expect((await kit.services.moreDue())!.left).toBe(before);
  });

  it.each<[string, number]>([
    ["overdue", DAY0 - D],
    ["due later today", DAY0 + 12 * HOUR],
  ])("are not there when the only words are %s", async (_name, due) => {
    const kit = await todaySetup({ events: [waiting(150, due), ...usedApp()] });
    expect(await known(kit)).toBeNull();
    expect(await kit.services.startKnownWords()).toEqual([]);
  });

  it("are the ten answered longest ago, and the lesson asks those", async () => {
    const kit = await todaySetup({ events: [kept(12), ...usedApp()] });
    const said = (await known(kit))!;
    expect(said.keys).toEqual(Array.from({ length: 10 }, (_, i) => `ken${i}`));
    expect(said.words).toEqual(["ken0", "ken1", "ken2"]);
    const lesson = graded(await kit.services.startKnownWords());
    expect(lesson.map((e) => e.key).sort()).toEqual([...said.keys].sort());
    for (const e of lesson) await answer(kit, e);
    // They were answered last now. The lesson can be done again at once.
    expect((await keysOf(kit))!.slice(0, 2)).toEqual(["ken10", "ken11"]);
    expect(graded(await kit.services.startKnownWords())).toHaveLength(10);
  });

  it("change no card, no date and nothing of the day, right or wrong, and count as answers", async () => {
    const kit = await todaySetup({ events: [kept(5), dueCards(3), ...usedApp()] });
    const progress = (await kit.services.today())!.progress;
    const before = await kit.repo.nativeCardFacts("nl");
    const lesson = graded(await kit.services.startKnownWords());
    expect(lesson).toHaveLength(5);
    for (const [i, e] of lesson.entries()) {
      expect([e.cardId, e.startsCard, e.planRefs]).toEqual([undefined, undefined, undefined]);
      await answer(kit, e, i > 0);
    }
    expect(await kit.repo.nativeCardFacts("nl")).toEqual(before);
    expect(await kit.repo.cardAnswers("nl", DAY0, DAY0 + D)).toEqual([]);
    expect((await kit.services.today())!.progress).toEqual(progress);
    const given = await kit.repo.practiceAnswers("nl");
    expect(
      given
        .filter((a) => a.key.startsWith("ken"))
        .map((a) => a.result)
        .sort(),
    ).toEqual([0, 1, 1, 1, 1]);
  });

  it("a new card is there once it was remembered on two days, and not while it is forgotten", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [cards([{ key: "brug", id: 700 }]), ...usedApp()],
    });
    await review(kit, 700, 3, AT_9);
    await review(kit, 700, 3, AT_9 + 11 * MIN);
    expect(await keysOf(kit)).toBeNull();
    const due = async () => (await kit.repo.nativeCardFacts("nl", [700]))[0]!.schedule!.due;
    await review(kit, 700, 3, (await due()) + HOUR);
    // On the list of the day it was asked; the day after it is on no list.
    kit.clock.set(kit.clock.now() + D);
    expect(await keysOf(kit)).toEqual(["brug"]);
    await review(kit, 700, 1, (await due()) + HOUR);
    kit.clock.set(kit.clock.now() + MIN);
    expect(await keysOf(kit)).toBeNull();
    expect(await kit.services.startKnownWords()).toEqual([]);
  });

  it("leaves out words that were only marked, ignored ones, stopped cards and those of today's list", async () => {
    const kit = await todaySetup({
      events: [
        kept(3),
        cards([{ key: "stil", id: 900, due: DAY0 + 60 * D, suspended: true }]),
        stateSet("ken0", "ignored"),
        stateSet("ander", "known"),
        dueCards(2),
        ...usedApp(),
      ],
    });
    expect(await keysOf(kit)).toEqual(["ken1", "ken2"]);
    await kit.services.markKnown(await kit.services.inspectWord("w400"));
    expect(await keysOf(kit)).toEqual(["ken1", "ken2"]);
  });

  it("a word marked again waits for its check in the day's list", async () => {
    const kit = await todaySetup({ events: [kept(2), ...usedApp()] });
    await kit.repo.append({ type: "SettingChanged", key: "start:nl", value: DAY0 - 2 * D });
    expect(await keysOf(kit)).toEqual(["ken0", "ken1"]);
    await kit.repo.append(stateSet("ken0", "known"));
    expect(await keysOf(kit)).toEqual(["ken1"]);
  });

  it("a word that this device can't ask is not one of them", async () => {
    const raar = withoutEnglish(["raar"], 800);
    if (raar.type === "NativeNotesAdded") raar.cards[0]!.schedule!.due = DAY0 + 60 * D;
    const kit = async (practice: Partial<LivePracticeDeps>) =>
      todaySetup({ events: [kept(2), raar, ...usedApp()], practice });
    expect(await keysOf(await kit({}))).toContain("raar");
    expect(await keysOf(await kit(bare(["raar"])))).toEqual(["ken0", "ken1"]);
  });

  it("with words in Anki they are the ones Anki says you know", async () => {
    const kit = await todaySetup({
      profile: { mode: "connected" },
      starter: [],
      events: Array.from({ length: 6 }, (_, i) => [
        answered(`ken${i}`, DAY0 - 20 * D + i * HOUR, { due: DAY0 + 30 * D }),
        stateSet(`ken${i}`, i < 5 ? "known" : "learning"),
      ]).flat(),
    });
    expect(await keysOf(kit)).toEqual(["ken0", "ken1", "ken2", "ken3", "ken4"]);
    expect(graded(await kit.services.startKnownWords())).toHaveLength(5);
  });

  it("Today does not ask for them", async () => {
    const kit = await todaySetup({ events: [kept(3), ...usedApp()] });
    expect((await kit.services.slips("today")).known).toBeNull();
  });
});

describe("Ten more new words", () => {
  const more = async (kit: TodayKit) => (await kit.services.slips("today")).more;
  const progress = async (kit: TodayKit) => (await kit.services.today())!.progress;
  const graded = (lesson: readonly Exercise[]) => lesson.filter((e) => !UNGRADED.has(e.kind));
  const lemmas = (keys: readonly string[]) => keys.map((k) => splitMeaningKey(k).lemma);
  /** A list of 10 items a day, 2 or 3 of them new. */
  const short = { settings: { minutesPerDay: 5 as const } };

  it("leave today's count alone, also halfway, after a restart and after a sync", async () => {
    const kit = await todaySetup({ events: [...usedApp(), dueCards(3)], deviceId: "a" });
    const before = await progress(kit);
    const slip = (await more(kit))!;
    expect([slip.keys.length, slip.words.length, slip.usedToday]).toEqual([10, 3, false]);
    const lesson = await kit.services.startMoreWords();
    expect(await progress(kit)).toEqual(before);
    expect(lesson.filter((e) => e.kind === "meet").map((e) => e.key)).toEqual(
      graded(lesson).map((e) => e.key),
    );
    for (const e of graded(lesson).slice(0, 4)) await answer(kit, e);
    expect(await progress(kit)).toEqual(before);

    const restarted = await todaySetup({
      events: (await kit.repo.events()).map((e) => e.event),
      deviceId: "c",
      starter: [],
    });
    expect(await progress(restarted)).toEqual(before);

    for (const e of graded(lesson).slice(4)) await answer(kit, e, false);
    expect(await progress(kit)).toEqual(before);
    const after = (await more(kit))!;
    expect(after.usedToday).toBe(true);
    expect(after.keys.filter((k) => slip.keys.includes(k))).toEqual([]);

    const other = await todaySetup({ deviceId: "b", starter: [] });
    await sync(kit, other);
    expect(await progress(other)).toEqual(before);
    expect(await more(other)).toEqual(after);
  });

  it("after a finished day the day stays finished", async () => {
    const kit = await todaySetup({ ...short, events: [...usedApp(), dueCards(3)] });
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    const before = await progress(kit);
    expect(before.finished).toBe(true);
    // The list's own new words are no use of ten more.
    expect((await more(kit))!.usedToday).toBe(false);
    for (const e of graded(await kit.services.startMoreWords())) await answer(kit, e);
    expect(await progress(kit)).toEqual(before);
    expect((await more(kit))!.usedToday).toBe(true);
  });

  it("the first answer to each word starts its card, which is then in its step", async () => {
    const kit = await todaySetup({ events: usedApp() });
    const { keys } = (await more(kit))!;
    const lesson = graded(await kit.services.startMoreWords());
    for (const [i, e] of lesson.entries()) await answer(kit, e, i % 2 === 0);
    const cardsNow = await kit.repo.nativeKeyCards("nl", keys, DAY0);
    const started = cardsNow.filter((c) => c.card.schedule);
    expect(started.map((c) => c.key).sort()).toEqual([...keys].sort());
    // Good, or Hard after a miss (307).
    const missed = new Set(lesson.filter((_, i) => i % 2 === 1).map((e) => e.key));
    for (const c of started)
      expect(c.card.schedule!.due).toBe(kit.clock.now() + (missed.has(c.key) ? 5.5 : 10) * MIN);
  });

  it("saved words first, then the level's, each word once, and none of the list", async () => {
    const kit = await todaySetup({
      ...short,
      starter: starterList(1, 30),
      events: [
        ...usedApp(),
        dueCards(3),
        saved(["bank~bench", "gracht", "bank~bank", "brug", "fiets", "haven", "kade", "sluis"]),
        stateSet("gracht", "known"),
        answered("brug", AT_9 - MIN),
      ],
    });
    const plan = (await kit.services.today())!.plan;
    const planned = lemmas(refsOf(plan, "n"));
    const words = lemmas((await more(kit))!.keys);
    expect(words).toHaveLength(10);
    expect(new Set(words).size).toBe(10);
    expect(words.filter((w) => planned.includes(w))).toEqual([]);
    const own = ["sluis", "kade", "haven", "fiets", "bank"].filter((w) => !planned.includes(w));
    expect(own.length).toBeGreaterThan(0);
    expect(words.slice(0, own.length)).toEqual(own);
    expect(words.slice(own.length).every((w) => /^w\d+$/.test(w))).toBe(true);
    expect(planned.length).toBeGreaterThan(0);
  });

  it("only words that this device can ask, and the next ones take their places", async () => {
    // Saved words that no one gave English. The voice could say them, but there is nothing to meet.
    const mute = Array.from({ length: 12 }, (_, i) => `stil${i}`);
    const added = withoutEnglish(mute, 7000);
    if (added.type !== "NativeNotesAdded") throw new Error("no notes");
    const waiting = added.cards.map(({ id, noteId, ord, deck }) => ({
      id,
      noteId,
      ord,
      deck,
      position: -id,
    }));
    const kit = await todaySetup({
      ...short,
      events: [...usedApp(), ...storyText("t1", "Een stil0."), { ...added, cards: waiting }],
      practice: { ...bare(mute), canHear: async () => true },
    });
    expect(refsOf((await kit.services.today())!.plan, "n")).toContain("stil11");
    const texts = [vi.spyOn(kit.repo, "getTexts"), vi.spyOn(kit.repo, "getText")];
    const { keys } = (await more(kit))!;
    for (const read of texts) expect(read).not.toHaveBeenCalled();
    expect(keys).toHaveLength(10);
    expect(keys.every((k) => k.startsWith("w"))).toBe(true);
    expect(graded(await kit.services.startMoreWords()).map((e) => e.key)).toHaveLength(10);
  });

  it("the slip asks no server and no AI, and makes no lesson", async () => {
    const kit = await todaySetup({
      events: usedApp(),
      practice: { data: neverAsked(), translate: () => Promise.reject(new Error("asked")) },
    });
    expect((await more(kit))!.keys).toHaveLength(10);
    expect(kit.lessonsBuilt()).toBe(0);
  });

  it.each<[string, TodayOptions, Partial<LivePracticeDeps>]>([
    ["all on", {}, {}],
    ["four switches off", { off: [...ALL_SKILLS].filter((k) => k !== "listening") }, {}],
    ["all off", { off: [...ALL_SKILLS] }, {}],
    ["no Dutch voice", { noVoice: true }, { canHear: async () => false }],
    [
      "both, without the server",
      { noVoice: true, off: [...ALL_SKILLS].filter((k) => k !== "listening") },
      bare([]),
    ],
  ])("the lesson has one exercise for each word it names: %s", async (_name, opts, deps) => {
    for (const starterFrom of [1, 3]) {
      const kit = await todaySetup({
        profile: { starterFrom },
        starter: starterList(1, 3000),
        events: [...usedApp(), saved(["gracht", "brug"])],
        practice: deps,
      });
      expect((await kit.services.today())!.plan.stop).toBe(starterFrom === 1 ? "A1" : "A2");
      const { keys } = (await more(kit))!;
      const lesson = await kit.services.startMoreWords(opts);
      expect(
        graded(lesson)
          .map((e) => e.key)
          .sort(),
      ).toEqual([...keys].sort());
      expect(lesson.filter((e) => e.kind === "meet")).toHaveLength(10);
      expect(lesson.every((e) => e.planRefs === undefined)).toBe(true);
    }
  });

  it("a double tap starts one lesson", async () => {
    const kit = await todaySetup({ events: usedApp() });
    const built = kit.lessonsBuilt();
    const [one, two] = await Promise.all([
      kit.services.startMoreWords(),
      kit.services.startMoreWords(),
    ]);
    expect(two).toBe(one);
    expect(kit.lessonsBuilt()).toBe(built + 1);
    await answer(kit, graded(one)[0]!);
    // A later one is a new lesson.
    expect(await kit.services.startMoreWords()).not.toBe(one);
  });

  it("left halfway, the next ten have the words that were not answered", async () => {
    const kit = await todaySetup({ events: usedApp() });
    const lesson = graded(await kit.services.startMoreWords());
    for (const e of lesson.slice(0, 4)) await answer(kit, e);
    const { keys } = (await more(kit))!;
    expect(keys).toHaveLength(10);
    const left = lesson.slice(4).map((e) => e.key);
    expect([...keys.slice(0, 6)].sort()).toEqual(left.sort());
  });

  it("a new word started on Review counts as used today", async () => {
    const kit = await todaySetup({ events: [...usedApp(), dueCards(3)] });
    const planned = new Set(refsOf((await kit.services.today())!.plan, "n"));
    const queue = await kit.services.reviewQueue({ kind: "new", count: 200 });
    const card = queue.cards.find((c) => c.word?.startsWith("w") && !planned.has(c.word))!;
    expect((await more(kit))!.usedToday).toBe(false);
    const { reviewId } = await kit.services.answerReview(card.cardId, 3, 2000);
    expect((await more(kit))!.usedToday).toBe(true);
    await kit.services.undoReview(card.cardId, reviewId);
    expect((await more(kit))!.usedToday).toBe(false);
  });

  it("a word that had its card before is no new word, also outside the list", async () => {
    const later = DAY0 + 20 * 24 * HOUR;
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        cards([{ key: "brug", id: 7000, due: later, lastReview: DAY0 - 9 * 24 * HOUR }]),
      ],
    });
    await kit.services.answerReview(7000, 3, 2000);
    expect((await more(kit))!.usedToday).toBe(false);
  });

  it("a word of the list counts by the word, so its meaning's card is not one outside", async () => {
    const kit = await todaySetup({ events: [...usedApp(), saved(["bank~bench"])] });
    expect(refsOf((await kit.services.today())!.plan, "n")).toContain("bank~bench");
    for (const r of itemsOf((await kit.services.today())!.plan)) await answerRef(kit, r);
    expect((await more(kit))!.usedToday).toBe(false);
  });

  it("a second card of a word that was begun before is no new word", async () => {
    const later = DAY0 + 20 * 24 * HOUR;
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        cards([
          { key: "brug", id: 7000, due: later, lastReview: DAY0 - 9 * 24 * HOUR },
          { key: "brug", id: 7001, noteId: 7000 * 1000 },
        ]),
      ],
    });
    await kit.services.answerReview(7001, 3, 2000);
    expect((await more(kit))!.usedToday).toBe(false);
  });

  it("a word that was answered before today is no new word at its first card answer", async () => {
    const before = DAY0 - 2 * 24 * HOUR;
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        answered("brug", before, { due: DAY0 + 20 * 24 * HOUR }),
        cards([{ key: "brug", id: 7000 }]),
      ],
    });
    await kit.services.answerReview(7000, 3, 2000);
    expect((await more(kit))!.usedToday).toBe(false);
  });

  it("the switches that are off and a missing voice reach the lesson", async () => {
    // The service still hears a voice, so only what the page says keeps the sound out. A kit for
    // each lesson, as a later one gets other kinds than were handed out.
    const kinds = async (opts: TodayOptions) => {
      const kit = await todaySetup({ events: usedApp(), practice: { canHear: async () => true } });
      return [...new Set(graded(await kit.services.startMoreWords(opts)).map((e) => e.kind))];
    };
    // With "recognition" switched off a new word is asked by ear.
    expect(await kinds({ off: ["recognition"] })).toEqual(["dictation"]);
    expect(await kinds({ off: ["recognition"], noVoice: true })).not.toContain("dictation");
  });

  it("used today is over tomorrow", async () => {
    const kit = await todaySetup({ events: usedApp() });
    for (const e of graded(await kit.services.startMoreWords())) await answer(kit, e);
    expect((await more(kit))!.usedToday).toBe(true);
    kit.clock.set(nextStudyDayStart(AT_9) + HOUR);
    expect((await more(kit))!.usedToday).toBe(false);
  });

  it("fewer than ten are named as they are, and with none left there is no slip", async () => {
    const few = await todaySetup({ ...short, starter: starterList(1, 13), events: usedApp() });
    const planned = refsOf((await few.services.today())!.plan, "n");
    const slip = await more(few);
    expect(slip?.keys.length ?? 0).toBe(13 - planned.length);
    expect(graded(await few.services.startMoreWords())).toHaveLength(13 - planned.length);
    const none = await todaySetup({ starter: [], events: usedApp() });
    expect(await more(none)).toBeNull();
    expect(await none.services.startMoreWords()).toEqual([]);
  });

  it("words in Anki have none", async () => {
    const kit = await todaySetup({ profile: { mode: "connected" }, events: usedApp() });
    expect(await more(kit)).toBeNull();
    expect(await kit.services.startMoreWords()).toEqual([]);
  });

  it("all ten come back the next day, right or wrong", async () => {
    const day2 = async (extra: boolean, correct: boolean) => {
      const kit = await todaySetup({ events: usedApp() });
      await kit.services.today();
      const { keys } = (await more(kit))!;
      if (extra)
        for (const e of graded(await kit.services.startMoreWords())) await answer(kit, e, correct);
      const end = nextStudyDayStart(nextStudyDayStart(AT_9));
      return (await kit.repo.nativeKeyCards("nl", keys, DAY0)).filter(
        (c) => c.card.schedule && c.card.schedule.due < end,
      ).length;
    };
    expect([await day2(false, true), await day2(true, true), await day2(true, false)]).toEqual([
      0, 10, 10,
    ]);
  });
});

describe("The grammar topics", () => {
  const topics = async (kit: TodayKit, place: "today" | "practice") =>
    (await kit.services.slips(place)).topics;
  const wrong = (topic: string, n: number, day: number): AppEvent[] =>
    topicAnswersOn(topic, n, day).map(
      (e) => ({ ...e, correct: false, grade: "again" }) as AppEvent,
    );
  const yesterday = DAY0 - 24 * HOUR;
  /** Sentences to practice for every topic. */
  const counted = Object.fromEntries(Object.keys(GRAMMAR_LEVELS).map((id) => [id, 30]));

  /** No list of the day, which would take one of the topics for its own grammar. */
  const withoutList = (kit: TodayKit) => {
    vi.spyOn(kit.repo, "planAt").mockResolvedValue(null);
    vi.spyOn(kit.today, "reviewPlan").mockResolvedValue(null);
  };

  it("Today has the topic of the stop with the highest percent", async () => {
    const kit = await todaySetup({
      topicCounts: counted,
      events: [
        ...usedApp(),
        ...topicAnswersOn("negation", 2, yesterday),
        ...wrong("negation", 2, yesterday),
        ...topicAnswersOn("questions", 3, yesterday),
        ...wrong("questions", 1, yesterday),
        // Of another stop.
        ...topicAnswersOn("comparison", 4, yesterday),
      ],
    });
    withoutList(kit);
    expect(await topics(kit, "today")).toEqual([
      { id: "questions", title: grammarTopic("questions")!.title, percent: 75, state: "progress" },
    ]);
  });

  it("a mastered topic is in neither", async () => {
    const kit = await todaySetup({
      topicCounts: counted,
      events: [
        ...usedApp(),
        ...startDayOn(yesterday),
        ...topicAnswersOn("questions", 20, yesterday),
      ],
    });
    expect((await kit.repo.topicScores("nl", AT_9))["questions"]!.state).toBe("mastered");
    const ids = [...(await topics(kit, "today")), ...(await topics(kit, "practice"))];
    expect(ids.map((t) => t.id)).not.toContain("questions");
  });

  it("the topic of the day's list is not on Today, and Practice may have it", async () => {
    const kit = await todaySetup({
      events: [...usedApp(), dueCards(30), ...topicAnswersOn("questions", 3, yesterday)],
      // Every topic, so that another one than the list's can be on Today.
      topicCounts: counted,
      topicSentences: { questions: 30 },
    });
    const { plan } = (await kit.services.today())!;
    expect(plan.steps.map((s) => s.topic)).toContain("questions");
    const today = await topics(kit, "today");
    expect(today).toHaveLength(1);
    expect(today[0]!.id).not.toBe("questions");
    expect((await topics(kit, "practice"))[0]!.id).toBe("questions");
  });

  it("Practice has the next three, and a topic without answers has no percent", async () => {
    const kit = await todaySetup({ events: usedApp() });
    const { order } = await topicOrder(kit.repo, "nl", "A1", DAY0);
    const three = await topics(kit, "practice");
    expect(three.map((t) => t.id)).toEqual(order.slice(0, 3));
    expect(three.map((t) => [t.percent, t.state])).toEqual(Array(3).fill([null, "new"]));
  });

  it("Today takes the first topic with five sentences to practice, and none without one", async () => {
    const events = [
      ...usedApp(),
      ...topicAnswersOn("negation", 2, yesterday),
      ...wrong("negation", 2, yesterday),
      ...topicAnswersOn("questions", 3, yesterday),
    ];
    const today = async (topicCounts: Record<string, number>) => {
      const kit = await todaySetup({ events, topicCounts });
      withoutList(kit);
      return (await topics(kit, "today")).map((t) => t.id);
    };
    expect(await today({ questions: 5, negation: 5 })).toEqual(["questions"]);
    expect(await today({ questions: 4, negation: 5 })).toEqual(["negation"]);
    expect(await today({ questions: 4, negation: 4 })).toEqual([]);
    // Practice leads to the topic's page, so the count changes nothing there.
    const none = await todaySetup({ events });
    expect(await topics(none, "practice")).toHaveLength(3);
  });

  it("a topic that was not counted yet is on Today at the next look after its count", async () => {
    const kit = await todaySetup({
      events: usedApp(),
      serverCounts: counted,
    });
    expect(await topics(kit, "today")).toEqual([]);
    // Today asks for the count after its first look.
    await kit.services.today();
    await vi.waitFor(async () => expect(await topics(kit, "today")).toHaveLength(1));
  });

  it("words in Anki have them too", async () => {
    const kit = await todaySetup({
      profile: { mode: "connected" },
      events: usedApp(),
      topicCounts: counted,
    });
    expect(await topics(kit, "practice")).toHaveLength(3);
    expect(await topics(kit, "today")).toHaveLength(1);
  });
});
