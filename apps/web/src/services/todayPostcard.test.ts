import { type AnalyzedToken } from "@app/core";
import { type AppEvent, contentHash } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import { loadStories, storyRef } from "./stories.js";
import {
  FRI1,
  MON1,
  MON2,
  SAT1,
  SUN1,
  THU1,
  THU2,
  TUE1,
  WED1,
  readWords,
  seen,
  startDayOn,
  topicAnswersOn,
} from "./todayEvents.js";
import {
  DAY,
  HOUR,
  MIN,
  type Kit,
  answered,
  cards,
  closeAll,
  joinWords,
  scheduleDue,
  todaySetup,
} from "./todayTestKit.js";

afterEach(closeAll);

const stories = await loadStories();
const setup = (o: Kit = {}) => todaySetup({ now: MON2 + 9 * HOUR, ...o });

/** 500 words read of a long text on each day, early: no answer, no word and no finished text. */
const countedDays = (days: readonly number[]): AppEvent[] =>
  days.flatMap((day) => readWords(`long-${day}`, 500, 5000, day + HOUR));
const answeredKeys = (keys: readonly string[], day: number): AppEvent[] =>
  keys.map((key, i) => answered(key, day + 5 * HOUR + i * MIN));
/** Reviews of cards 1, 2 and so on, whose words are "card1", "card2". */
const reviewedCards = (ids: readonly number[], day: number): AppEvent[] => [
  cards(ids.map((id) => ({ key: `card${id}`, id, due: day - DAY }))),
  ...ids.map((cardId, i): AppEvent => ({
    type: "CardReviewed",
    lang: "nl",
    cardId,
    rating: 3,
    at: day + 6 * HOUR + i * MIN,
    durationMs: 2000,
    schedule: scheduleDue(day + 9 * DAY, day),
  })),
];

const STEP = 400;
const storyOf = (slug: string) => stories.find((s) => s.slug === slug)!;
/** A built-in story read to its end, in ranges of 400 characters, the last one at 9:00 of `day`. */
function storyRead(slug: string, day: number): AppEvent[] {
  const { content, title } = storyOf(slug);
  const starts = Array.from({ length: Math.ceil(content.length / STEP) }, (_, i) => i * STEP);
  return [
    {
      ...{ type: "TextImported", textId: slug, title, lang: "nl", content },
      source: { kind: "paste", ref: storyRef(slug) },
    },
    ...starts.flatMap((start, i) =>
      seen(
        slug,
        [[start, Math.min(content.length, start + STEP)]],
        day + 5 * HOUR - (starts.length - 1 - i) * MIN,
      ),
    ),
  ];
}
function firstSentenceOfLastRange(slug: string): string {
  const { content, sentences } = storyOf(slug);
  const from = Math.floor((content.length - 1) / STEP) * STEP;
  const [start, end] = sentences.find(([at]) => at >= from)!;
  return content.slice(start, end);
}

/** A text of the learner, in the words given. */
const ownText = (textId: string, content: string): AppEvent => ({
  ...{ type: "TextImported", textId, title: `De titel van ${textId}`, lang: "nl", content },
  source: { kind: "paste" },
});

type TestKit = Awaited<ReturnType<typeof setup>>;

/** A text's sentences and their words, as the language server gives them: one ends at a blank line too. */
const split = (content: string): string[][] =>
  content
    .split(/\n\s*\n|(?<=[.!?…]["”]?)\s+/u)
    .map((s) => s.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []);

/** Stores the analysis of a text: the words of each of its sentences. */
async function analyze(
  kit: TestKit,
  textId: string,
  content: string,
  sentences: string[][] = split(content),
) {
  let at = 0;
  const tokens = sentences.flatMap((words, sent) =>
    words.map((text) => {
      const start = content.indexOf(text, at);
      at = start + text.length;
      return { text, lemma: text, alt_lemmas: [], sent, start, end: at };
    }),
  ) as unknown as AnalyzedToken[];
  const saved = await kit.repo.saveTextAnalysis({
    ...{ textId, contentHash: contentHash(content), tokens },
  });
  expect(saved).toBe(true);
}

const SLUG = "de-kat-van-iedereen";

describe("the numbers of the postcard", () => {
  it("last week's numbers and the first sentence of the last page read", async () => {
    const { services } = await setup({
      events: [
        ...countedDays([MON1, TUE1, THU1]),
        ...answeredKeys(["huis", "kat", "huis"], TUE1),
        ...reviewedCards([7], THU1),
        ...storyRead(SLUG, FRI1),
      ],
    });
    // Friday counts too: the story was finished that day (S30).
    expect(await services.weekPostcard(MON1)).toEqual({
      from: MON1,
      to: SUN1,
      days: 4,
      words: 3,
      finished: 1,
      sentence: { text: firstSentenceOfLastRange(SLUG), title: "De kat van iedereen" },
    });
  });

  it("the week runs from Monday 4:00 to the next Monday 4:00", async () => {
    const { services } = await setup({
      events: [
        ...startDayOn(MON1),
        ...countedDays([MON1]),
        answered("vroeg", MON1 - MIN),
        answered("eerste", MON1),
        answered("laatste", MON2 - MIN),
        answered("laat", MON2),
        ...storyRead(SLUG, MON2),
      ],
    });
    expect(await services.weekPostcard(MON1)).toMatchObject({ days: 1, words: 2, finished: 0 });
  });

  it("a grammar topic answer is not a word practiced", async () => {
    const { services } = await setup({
      events: [...countedDays([MON1]), ...topicAnswersOn("prepositions", 6, MON1)],
    });
    expect((await services.weekPostcard(MON1))!.words).toBe(0);
  });

  it("a word and its meaning are one word practiced", async () => {
    const { services } = await setup({
      events: [...countedDays([MON1]), ...answeredKeys(["bank", "bank~bench"], MON1)],
    });
    expect((await services.weekPostcard(MON1))!.words).toBe(1);
  });

  it("two names of one word are one word practiced", async () => {
    const kit = await setup({
      events: [
        cards([
          { key: "fiets", id: 7000 },
          { key: "fietsen", id: 7001 },
        ]),
        ...countedDays([MON1]),
        ...answeredKeys(["fiets", "fietsen", "fietsen~cycle"], MON1),
      ],
    });
    expect((await kit.services.weekPostcard(MON1))!.words).toBe(2);
    await joinWords(kit.repo, "fiets", "fietsen");
    expect((await kit.services.weekPostcard(MON1))!.words).toBe(1);
  });

  it("no postcard for a week with no counted day", async () => {
    expect(await (await setup()).services.weekPostcard(MON1)).toBeNull();
    const { services } = await setup({
      events: [...startDayOn(MON1), ...answeredKeys(["huis"], TUE1)],
    });
    expect(await services.weekPostcard(MON1)).toBeNull();
    expect(await services.weekPostcard(MON2 + 7 * DAY)).toBeNull();
  });

  it("the first week starts on the learner's first day, with no sentence when nothing was read", async () => {
    const { services } = await setup({
      events: [
        ...startDayOn(THU1),
        ...topicAnswersOn("prepositions", 10, THU1),
        ...topicAnswersOn("prepositions", 10, FRI1),
      ],
    });
    expect(await services.weekPostcard(MON1)).toMatchObject({
      from: THU1,
      to: SUN1,
      days: 2,
      sentence: null,
    });
  });

  it("what came before the first day is not on the card that starts on it", async () => {
    const { services } = await setup({
      events: [
        ...startDayOn(THU1),
        ...storyRead(SLUG, TUE1),
        ...answeredKeys(["huis"], WED1),
        ...topicAnswersOn("prepositions", 10, FRI1),
      ],
    });
    expect(await services.weekPostcard(MON1)).toEqual({
      ...{ from: THU1, to: SUN1, days: 1, words: 0, finished: 0, sentence: null },
    });
  });

  it("an older week is the same some days later", async () => {
    const events = [...startDayOn(MON1), ...topicAnswersOn("prepositions", 10, TUE1)];
    const kit = await setup({ events });
    const then = await kit.services.weekPostcard(MON1);
    expect(then).toMatchObject({ from: MON1, days: 1 });
    kit.clock.set(THU2 + 9 * HOUR);
    expect(await kit.services.weekPostcard(MON1)).toEqual(then);
  });
});

describe("the sentence of the postcard", () => {
  const TWO = "Een heel lange eerste zin staat hier. De tweede zin begint later. En de derde ook.";
  /** Monday counts, and nothing is read. */
  const topicDay = topicAnswersOn("prepositions", 10, MON1);
  const sentence = async (events: AppEvent[]) => {
    const kit = await setup({ events: [...topicDay, ...events] });
    // Every text that is still there was opened on this device.
    for (const id of new Set(
      events.flatMap((e) => (e.type === "TextImported" ? [e.textId] : [])),
    )) {
      const text = await kit.repo.getText(id);
      if (text) await analyze(kit, id, text.content);
    }
    return (await kit.services.weekPostcard(MON1))!.sentence;
  };

  it("is never a piece of one: a text with no analysis here gives the range before", async () => {
    const content = "Dhr. Jansen komt om half vier.";
    const events = [
      ...topicDay,
      ownText("b", "Dit las je vrijdag."),
      ownText("a", content),
      ...seen("b", [[0, 19]], FRI1),
      ...seen("a", [[0, content.length]], SAT1),
    ];
    const kit = await setup({ events });
    expect((await kit.services.weekPostcard(MON1))!.sentence).toBeNull();
    await analyze(kit, "b", "Dit las je vrijdag.");
    expect((await kit.services.weekPostcard(MON1))!.sentence!.text).toBe("Dit las je vrijdag.");
  });

  it("never starts with a small letter, as a story cut after a quote would", async () => {
    // Opened on another device only, so there is no analysis of it here.
    const content = `"Kom je?" vraagt Anna.\n's Avonds komt ze.`;
    const story: AppEvent = {
      ...{ type: "TextImported", textId: "a", title: "Anna", lang: "nl", content },
      source: { kind: "paste", ref: `story:${SLUG}` },
    };
    const kit = await setup({ events: [...topicDay, story, ...seen("a", [[9, 40]], SAT1)] });
    expect((await kit.services.weekPostcard(MON1))!.sentence!.text).toBe("'s Avonds komt ze.");
  });

  it("starts inside the range, not before it", async () => {
    const events = [ownText("a", TWO), ...seen("a", [[10, 60]], SAT1)];
    expect(await sentence(events)).toEqual({
      text: "De tweede zin begint later.",
      title: "De titel van a",
    });
  });

  it("is of the last range of the week, not of a later one", async () => {
    const events = [
      ownText("a", "Dit las je zaterdag."),
      ownText("b", "Dit las je vrijdag."),
      ownText("c", "Dit las je de week erna."),
      ...seen("a", [[0, 20]], SAT1),
      ...seen("b", [[0, 19]], FRI1),
      ...seen("c", [[0, 24]], MON2),
    ];
    expect(await sentence(events)).toMatchObject({ text: "Dit las je zaterdag." });
  });

  it("comes from the range before when no sentence starts in the last one", async () => {
    const events = [
      ownText("a", TWO),
      ...seen("a", [[0, 30]], SAT1),
      ...seen("a", [[5, 30]], SAT1 + MIN),
    ];
    expect(await sentence(events)).toMatchObject({ text: "Een heel lange eerste zin staat hier." });
  });

  it("is never of the week before, also in a text read again this week", async () => {
    const events = [
      ownText("a", TWO),
      ...seen("a", [[0, 30]], SAT1 - 7 * DAY),
      // No sentence starts in what was read this week.
      ...seen("a", [[5, 30]], SAT1),
    ];
    expect(await sentence(events)).toBeNull();
  });

  it("never comes from a deleted text", async () => {
    const events = [
      ownText("a", "Deze tekst is weg."),
      ownText("b", "Deze tekst is er nog."),
      ...seen("b", [[0, 21]], FRI1),
      ...seen("a", [[0, 18]], SAT1),
      { type: "TextDeleted", textId: "a" },
    ] as (AppEvent & { textId: string })[];
    expect(await sentence(events)).toMatchObject({ text: "Deze tekst is er nog." });
    const only = events.filter((e) => e.textId === "a");
    expect(await sentence(only)).toBeNull();
  });

  it("never comes from another language", async () => {
    const events: AppEvent[] = [
      { ...ownText("de", "Das ist Deutsch."), lang: "de" } as AppEvent,
      ...seen("de", [[0, 16]], SAT1),
    ];
    expect(await sentence(events)).toBeNull();
  });

  it("is on one line, and skips what has no letters", async () => {
    const content = "* * *\n\nDe zin\nloopt door.";
    const tokens = ["De", "zin", "loopt", "door", "."];
    const kit = await setup({
      events: [...topicDay, ownText("a", content), ...seen("a", [[0, 25]], SAT1)],
    });
    await analyze(kit, "a", content, [["*", "*", "*"], tokens]);
    expect((await kit.services.weekPostcard(MON1))!.sentence!.text).toBe("De zin loopt door.");
  });

  /** The sentence for one text read whole, after an analysis on this device. */
  async function sentenceOf(content: string, outline?: number[]) {
    const text = ownText("a", content) as Extract<AppEvent, { type: "TextImported" }>;
    const headings = outline?.map((char) => ({ level: 1 as const, text: "", char }));
    const kit = await setup({
      events: [
        ...topicDay,
        headings ? { ...text, outline: headings } : text,
        ...seen("a", [[0, content.length]], SAT1),
      ],
    });
    await analyze(kit, "a", content);
    return (await kit.services.weekPostcard(MON1))!.sentence?.text ?? null;
  }

  it("is never a heading", async () => {
    expect(await sentenceOf("Hoofdstuk 3\n\nHet was laat.")).toBe("Het was laat.");
    // One with a question mark is known by the outline of the text.
    const asked = "Waar is de kat?\n\nHet was laat.";
    expect(await sentenceOf(asked, [0])).toBe("Het was laat.");
    expect(await sentenceOf(asked)).toBe("Waar is de kat?");
  });

  it("ends like a sentence, also with a closing quote or bracket after it", async () => {
    for (const end of ["Het was laat!", "Was het laat?", "Het was laat…", "Hij zei: “Laat.”"])
      expect(await sentenceOf(`Een kop\n\n${end}`)).toBe(end);
    expect(await sentenceOf("Een kop\n\n(Het was laat.)")).toBe("(Het was laat.)");
    expect(await sentenceOf("Alleen een kop")).toBeNull();
  });

  it("comes from the range before when the last one has only a heading", async () => {
    const content = "Het was laat.\n\nHoofdstuk 3";
    const kit = await setup({
      events: [
        ...topicDay,
        ownText("a", content),
        ...seen("a", [[0, 13]], FRI1),
        ...seen("a", [[15, content.length]], SAT1),
      ],
    });
    await analyze(kit, "a", content);
    expect((await kit.services.weekPostcard(MON1))!.sentence!.text).toBe("Het was laat.");
  });

  it("goes by the sentences of the text's analysis", async () => {
    const content = "Dhr. Jansen komt om half vier.";
    const kit = await setup({
      events: [...topicDay, ownText("a", content), ...seen("a", [[0, 30]], SAT1)],
    });
    await analyze(kit, "a", content, [["Dhr.", "Jansen", "komt", "om", "half", "vier", "."]]);
    expect((await kit.services.weekPostcard(MON1))!.sentence!.text).toBe(content);
  });

  it("is left out when the text was deleted and added again with other words", async () => {
    const events: AppEvent[] = [
      ownText("a", TWO),
      ...seen("a", [[0, 30]], SAT1),
      { type: "TextDeleted", textId: "a" },
      ownText("a", "Een andere tekst."),
    ];
    expect(await sentence(events)).toBeNull();
  });
});
