/** The slips of Today and Practice, on the real services. */
import { UNGRADED, nextStudyDayStart } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LivePracticeDeps } from "./livePractice.js";
import { MON2, SUN1, tapped, textOf } from "./todayEvents.js";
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
  itemsOf,
  joinWords,
  neverAsked,
  refsOf,
  saved,
  scheduleDue,
  stateSet,
  storyText,
  sync,
  tappedFour,
  todaySetup,
  topicAnswered,
  usedApp,
} from "./todayTestKit.js";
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
    const events = [...usedApp(SUN1), missed("huis", SUN1 + HOUR)];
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

  it("a right answer on Review takes the word out, Again does not", async () => {
    const start = [...usedApp(), missed("brug", at(1))];
    for (const [rating, left] of [
      [3, null],
      [1, ["brug"]],
    ] as const) {
      const kit = await todaySetup({ events: start });
      expect((await mistakes(kit))!.keys).toEqual(["brug"]);
      await kit.repo.append(cards([{ key: "brug", id: 7000 }]));
      await kit.services.answerReview(7000, rating, 2000);
      expect((await mistakes(kit))?.keys ?? null).toEqual(left);
    }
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
