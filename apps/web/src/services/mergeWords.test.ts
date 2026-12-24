import {
  type CardReview,
  type CardSchedule,
  STARTER_TAG,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeCard,
  answerCard,
  joinReviews,
  knownSchedule,
  replayReviews,
} from "@app/core";
import { starterNote } from "@app/anki";
import { afterEach, describe, expect, it } from "vitest";
import type { NativeWordNote, WordMerge } from "@app/db";
import { loadStarterWords } from "./starterWords.js";
import {
  fillFrom,
  mergeGroup,
  mergeWords,
  mergedEvents,
  englishWords,
  nearPairs,
} from "./mergeWords.js";

const word = (
  id: number,
  key: string,
  origin: string,
  reviews: number,
  extra: Partial<NativeWordNote["note"]> = {},
): NativeWordNote => ({
  note: { id, notetypeId: "t", fields: [key], tags: [], key, ...extra },
  origin,
  reviews,
});

describe("one card per word", () => {
  it("keeps the note with the answers and gives it what Vuurtoren's copy had", () => {
    const notes = [
      word(5, "fiets", "vuurtoren", 0, { article: "de", sentence: "Ik fiets.", audio: "word-1" }),
      word(20, "fiets", "apkg", 23, { gloss: "bike" }),
    ];
    const plans = mergeWords(notes, [], new Map(), {
      options: () => DEFAULT_DECK_OPTIONS,
      params: [...DEFAULT_FSRS_PARAMS],
    });
    const merge = {
      keep: 20,
      from: [5],
      fill: { article: "de", sentence: "Ik fiets.", audio: "word-1" },
      more: {},
      cards: [],
      moves: [],
    };
    expect(plans).toEqual([merge]);
    expect(mergedEvents("nl", plans)).toEqual([
      { type: "NativeCardsMerged", lang: "nl", merges: [merge] },
    ]);
  });

  it("finds near matches: a plural, a word one letter off; not two different words", () => {
    const pairs = nearPairs([
      word(1, "huis", "vuurtoren", 12),
      word(2, "huizen", "apkg", 4),
      word(3, "fiets", "apkg", 23),
      word(4, "fietsen", "vuurtoren", 0),
      word(5, "boek", "apkg", 3),
      word(6, "boot", "apkg", 3),
      word(7, "straat", "apkg", 1),
      word(8, "straag", "vuurtoren", 0),
    ]);
    expect(pairs.map((p) => [p.keep.note.key, p.drop.note.key, p.why])).toEqual([
      ["fiets", "fietsen", "form"],
      ["straat", "straag", "spelling"],
    ]);
    // A pair kept apart is not asked again.
    expect(
      nearPairs(
        [word(3, "fiets", "apkg", 23), word(4, "fietsen", "vuurtoren", 0)],
        new Set(["3-4"]),
      ),
    ).toEqual([]);
  });

  it("two of our own words are two words, however alike", async () => {
    const own = await Promise.all(
      (await loadStarterWords()).map(async (w) => ({
        note: await starterNote(w, [STARTER_TAG]),
        origin: "vuurtoren",
        reviews: 0,
      })),
    );
    expect(own.length).toBeGreaterThan(4000);
    expect(nearPairs(own)).toEqual([]);
  });

  it("two words with another English are not one word", () => {
    const blanket = word(1, "deken", "vuurtoren", 0, { gloss: "blanket", article: "de" });
    const pairs = (gloss: string | undefined, key: string) =>
      nearPairs([blanket, word(2, key, "apkg", 3, gloss ? { gloss } : {})]).length;
    expect(pairs("to think", "denken")).toBe(0);
    expect(pairs("blankets", "dekens")).toBe(1);
    expect(pairs("duvet, blanket", "deeken")).toBe(1);
    // Without its English nobody knows: the person says.
    expect(pairs(undefined, "dekens")).toBe(1);
  });

  it("a meaning in another language says nothing about a double", () => {
    const pairs = (own: string, key: string, gloss: string) =>
      nearPairs(
        [word(1, own, "vuurtoren", 0, { gloss: "blanket" }), word(2, key, "apkg", 3, { gloss })],
        new Set(),
        new Set(["blanket", "think"]),
      ).length;
    expect(pairs("deken", "dekens", "Decken")).toBe(1);
    expect(pairs("deken", "dekens", "ковдри")).toBe(1);
    expect(pairs("deken", "denken", "to think")).toBe(0);
  });

  it("small words that English has too don't make a meaning English", async () => {
    const english = englishWords((await loadStarterWords()).map((w) => w.gloss));
    const pairs = (gloss: string) =>
      nearPairs(
        [
          word(1, "deken", "vuurtoren", 0, { gloss: "blanket" }),
          word(2, "dekens", "apkg", 3, { gloss }),
        ],
        new Set(),
        english,
      ).length;
    expect(pairs("die Decken")).toBe(1);
    expect(pairs("was man in das Bett legt")).toBe(1);
    expect(pairs("the deans of a church")).toBe(0);
  });

  it("an alias links a word to its form", () => {
    const pairs = nearPairs([
      word(1, "huis", "vuurtoren", 12, { aliases: ["huizen"] }),
      word(2, "huizen", "apkg", 4),
    ]);
    expect(pairs.map((p) => [p.keep.note.id, p.drop.note.id, p.why])).toEqual([[1, 2, "form"]]);
  });
});

const DAY = 86_400_000;
const DAY0 = Date.UTC(2026, 0, 10, 12);
const T = DAY0;
const CTX = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS };

const rev = (
  at: number,
  rating: CardReview["rating"],
  o: Partial<CardReview> = {},
): CardReview => ({
  cardId: 1,
  at,
  rating,
  kind: "review",
  durationMs: 0,
  ...o,
});

/** A note with its cards and their answers, as the database gives them. */
interface Held {
  word: NativeWordNote;
  cards: NativeCard[];
  reviews: Map<number, CardReview[]>;
}

interface NoteOptions {
  gloss?: string;
  sentence?: string;
  translation?: string;
  picture?: string;
  sound?: string;
  extraField?: string;
  ords?: number[];
  /** The last answer; the ones before it are a day apart. */
  last?: number;
  due?: number;
  suspended?: boolean;
  /** More of the note itself. */
  extra?: Partial<NativeWordNote["note"]>;
}

/** Cards have the ids `id * 10 + ord`, each with `reviews` answers a day apart. */
function note(id: number, key: string, origin: string, reviews: number, o: NoteOptions = {}): Held {
  const ords = o.ords ?? [0];
  // Without a time of its own a note's answers are at its own minute, so no two notes share one.
  const last = o.last ?? DAY0 + id * 60_000;
  const byCard = new Map<number, CardReview[]>();
  const cards = ords.map((ord): NativeCard => {
    const cardId = id * 10 + ord;
    const list = Array.from({ length: reviews }, (_, i) =>
      rev(last - (reviews - 1 - i) * DAY, 3, { cardId, kind: i ? "review" : "learn" }),
    );
    byCard.set(cardId, list);
    const s = replayReviews(list, CTX);
    if (s && o.due !== undefined) {
      Object.assign(s, { state: 2, due: o.due, scheduledDays: Math.round((o.due - last) / DAY) });
    }
    return {
      id: cardId,
      noteId: id,
      ord,
      deck: "Dutch",
      position: id,
      ...(s ? { schedule: s } : {}),
      ...(o.suspended ? { suspended: true } : {}),
    };
  });
  const sentence = o.sentence ?? "";
  const word: NativeWordNote = {
    note: {
      id,
      notetypeId: origin === "vuurtoren" ? "vuurtoren-word" : "anki:7",
      fields: [
        key,
        o.gloss ?? "",
        sentence,
        o.translation ?? "",
        ...(o.extraField ? [o.extraField] : []),
        ...(o.sound ? [o.sound] : []),
        ...(o.picture ? [o.picture] : []),
      ],
      tags: [],
      key,
      ...(o.gloss ? { gloss: o.gloss } : {}),
      ...(sentence ? { sentence } : {}),
      ...(o.translation ? { sentenceTranslation: o.translation } : {}),
      ...o.extra,
    },
    origin,
    reviews: reviews * ords.length,
  };
  return { word, cards, reviews: byCard };
}

const merge = (held: readonly Held[]): WordMerge[] =>
  mergeWords(
    held.map((h) => h.word),
    held.flatMap((h) => h.cards),
    new Map(held.flatMap((h) => [...h.reviews])),
    { options: () => DEFAULT_DECK_OPTIONS, params: [...DEFAULT_FSRS_PARAMS] },
  );

const repsOf = (s: CardSchedule | null) => s?.reps;

describe("two cards of a word become one", () => {
  it("three cards of one word become one, with every answer", () => {
    const m = merge([
      note(5, "kat", "vuurtoren", 9),
      note(20, "kat", "apkg", 2),
      note(30, "kat", "anki", 1),
      note(40, "hond", "anki", 1),
    ]);
    expect(m).toMatchObject([{ keep: 5, from: [20, 30], cards: [{ card: 50, from: [200, 300] }] }]);
    expect(repsOf(m[0]!.cards[0]!.schedule)).toBe(12);
  });

  it("the date comes from the card answered last", () => {
    const m = merge([
      note(5, "kat", "vuurtoren", 9, { last: DAY0, due: DAY0 + 40 * DAY }),
      note(20, "kat", "apkg", 2, { last: DAY0 + 5 * DAY, due: DAY0 + 6 * DAY }),
    ]);
    expect(m[0]!.cards[0]!.schedule).toMatchObject({
      due: DAY0 + 6 * DAY,
      scheduledDays: 1,
      state: 2,
      lastReview: DAY0 + 5 * DAY,
      reps: 11,
    });
  });

  it("the same answer counts once", () => {
    const a = [rev(T, 3), rev(T + DAY, 3)];
    expect(joinReviews([a, [rev(T + 400, 3), rev(T + 2 * DAY, 1)]])).toHaveLength(3);
    // Another rating in the same second is another answer.
    expect(joinReviews([[rev(T, 3)], [rev(T, 1)]])).toHaveLength(2);
  });

  it("a near pair the learner picks becomes one, whatever its keys are", () => {
    const pair = [
      note(5, "fietsen", "vuurtoren", 9, { gloss: "to cycle" }),
      note(20, "fiets", "apkg", 2, { gloss: "bike" }),
    ];
    expect(merge(pair)).toEqual([]);
    const m = mergeGroup(
      pair.map((h) => h.word),
      {
        cards: pair.flatMap((h) => h.cards),
        reviews: new Map(pair.flatMap((h) => [...h.reviews])),
        options: () => DEFAULT_DECK_OPTIONS,
        params: [...DEFAULT_FSRS_PARAMS],
      },
    );
    expect([m.keep, ...m.from].sort((a, b) => a - b)).toEqual([5, 20]);
    expect(m.more.glosses).toHaveLength(1);
    expect(m.cards[0]!.schedule!.reps).toBe(11);
  });

  it("goes out in events of at most 200 words", () => {
    const one = merge([note(5, "kat", "vuurtoren", 1), note(20, "kat", "apkg", 1)])[0]!;
    const events = mergedEvents("nl", Array<WordMerge>(401).fill(one));
    expect(events.map((e) => (e.type === "NativeCardsMerged" ? e.merges.length : 0))).toEqual([
      200, 200, 1,
    ]);
    expect(mergedEvents("nl", [])).toEqual([]);
  });

  it("the same collection moved in twice changes no memory", () => {
    const one = note(20, "kat", "apkg", 6, { last: DAY0 });
    const m = merge([one, note(30, "kat", "anki", 6, { last: DAY0 })]);
    expect(m[0]!.cards[0]!.schedule).toEqual(one.cards[0]!.schedule);
  });

  it("nothing the learner wrote is lost", () => {
    const m = merge([
      note(5, "kat", "vuurtoren", 9, { gloss: "cat", sentence: "De kat slaapt." }),
      note(20, "kat", "apkg", 2, {
        gloss: "pussy cat",
        sentence: "Mijn kat Bram.",
        picture: '<img src="bram.jpg">',
        extraField: "van oma",
      }),
    ]);
    expect(m[0]!.more).toEqual({
      glosses: ["pussy cat"],
      sentences: [{ text: "Mijn kat Bram." }],
      pictures: ['<img src="bram.jpg">'],
      fields: ["van oma"],
    });
  });

  it("the other direction moves when only one note has it", () => {
    expect(
      merge([note(5, "kat", "vuurtoren", 9), note(20, "kat", "apkg", 2, { ords: [0, 1] })])[0]!
        .moves,
    ).toEqual([{ card: 201, note: 5 }]);
  });

  it("a direction two other notes have becomes one card, and that card moves", () => {
    const [m] = merge([
      note(5, "kat", "vuurtoren", 9),
      note(20, "kat", "apkg", 2, { ords: [0, 1] }),
      note(30, "kat", "anki", 1, { ords: [0, 1] }),
    ]);
    expect(m!.moves).toEqual([{ card: 201, note: 5 }]);
    expect(m!.cards.map((c) => [c.card, c.from, repsOf(c.schedule)])).toEqual([
      [50, [200, 300], 12],
      [201, [301], 3],
    ]);
  });

  it("words with one card, and words never answered, get no schedule", () => {
    expect(merge([note(5, "kat", "vuurtoren", 9), note(20, "hond", "apkg", 2)])).toEqual([]);
    const m = merge([note(5, "kat", "vuurtoren", 0), note(20, "kat", "apkg", 0)]);
    expect(m).toMatchObject([{ keep: 20, cards: [{ card: 200, from: [50], schedule: null }] }]);
  });

  it("a card is on hold only when all of them were", () => {
    const held = (a: boolean, b: boolean) =>
      merge([
        note(5, "kat", "vuurtoren", 9, { suspended: a }),
        note(20, "kat", "apkg", 2, { suspended: b }),
      ])[0]!.cards[0]!.suspended;
    expect([held(true, true), held(true, false), held(false, true)]).toEqual([true, false, false]);
  });

  it("a card never studied has no say on the hold, unless none was studied", () => {
    const held = (studied: number, a: boolean, b: boolean) =>
      merge([
        note(5, "kat", "vuurtoren", 0, { suspended: a }),
        note(20, "kat", "apkg", studied, { suspended: b }),
      ])[0]!.cards[0]!.suspended;
    expect([held(6, false, true), held(6, true, false)]).toEqual([true, false]);
    expect([held(0, false, true), held(0, true, true)]).toEqual([false, true]);
  });

  it("a word marked known after its last answer stays known", () => {
    const starter = note(5, "kat", "vuurtoren", 0);
    const known = knownSchedule(undefined, DAY0 + 9 * DAY, () => 0.5);
    starter.cards[0]!.schedule = known;
    const m = merge([starter, note(20, "kat", "apkg", 2, { last: DAY0 })]);
    expect(m[0]!.cards[0]!.schedule).toEqual(known);
  });

  it("a word marked known after its Anki answers keeps the stronger memory and the later date", () => {
    // Good each time on the day it was due, the last one 30 days before the mark.
    const answered = (n: number) => {
      const list: CardReview[] = [];
      let s: CardSchedule | undefined;
      for (let i = 0; i < n; i++) {
        const r = rev(s?.due ?? DAY0, 3, {
          cardId: 200,
          kind: s?.state === 2 ? "review" : "learn",
        });
        list.push(r);
        s = answerCard(s, 3, r.at, { ...CTX, fuzz: false });
      }
      const anki = note(20, "kat", "apkg", 0);
      anki.word.reviews = n;
      anki.reviews.set(200, list);
      anki.cards[0]!.schedule = s!;
      return { anki, schedule: s!, today: list.at(-1)!.at + 30 * DAY };
    };
    const seen = [4, 6, 7].map((n) => {
      const { anki, schedule, today } = answered(n);
      const starter = note(5, "kat", "vuurtoren", 0);
      const known = knownSchedule(undefined, today, () => 0.5);
      starter.cards[0]!.schedule = known;
      const got = merge([anki, starter])[0]!.cards[0]!.schedule!;
      expect(got.lastReview).toBe(today);
      const later = schedule.due > known.due ? schedule : known;
      expect([got.due, got.scheduledDays]).toEqual([later.due, later.scheduledDays]);
      return [Math.round(got.stability), Math.round((got.due - today) / DAY)];
    });
    expect(seen).toEqual([
      [46, 28],
      [498, 468],
      [1348, 1318],
    ]);
  });

  it("a word marked known and then answered keeps what the mark said, and the date of the answer", () => {
    const starter = note(5, "kat", "vuurtoren", 0);
    const known = knownSchedule(undefined, DAY0 + 5 * DAY, () => 0.5);
    const at = DAY0 + 33 * DAY;
    const answered = answerCard(known, 3, at, { ...CTX, fuzz: false });
    starter.cards[0]!.schedule = answered;
    starter.reviews.set(50, [rev(at, 3, { cardId: 50 })]);
    const got = merge([starter, note(20, "kat", "apkg", 2, { last: DAY0 })])[0]!.cards[0]!
      .schedule!;
    expect(got.stability).toBe(answered.stability);
    expect([got.due, got.scheduledDays]).toEqual([answered.due, answered.scheduledDays]);
  });

  it("a card without a history in Anki keeps its schedule beside a new card", () => {
    const anki = note(20, "kat", "anki", 0);
    const s = knownSchedule(undefined, DAY0, () => 0.5);
    anki.cards[0]!.schedule = s;
    const m = merge([anki, note(5, "kat", "vuurtoren", 0)]);
    expect(m[0]!.cards[0]!.schedule).toEqual(s);
  });

  it("a date set by hand on one card does not forget its answers when the other card is new later", () => {
    const anki = note(20, "kat", "anki", 5, { last: DAY0 });
    anki.reviews.get(200)!.push(rev(DAY0 + DAY, 0, { cardId: 200, kind: "manual" }));
    const m = merge([anki, note(5, "kat", "vuurtoren", 1, { last: DAY0 + 3 * DAY })]);
    expect(repsOf(m[0]!.cards[0]!.schedule)).toBe(6);
  });

  it("answers from before a card was made new again do not count for the memory", () => {
    const anki = note(20, "kat", "anki", 5, { last: DAY0 });
    delete anki.cards[0]!.schedule;
    const other = note(5, "kat", "vuurtoren", 1, { last: DAY0 + 3 * DAY });
    expect(merge([anki, other])[0]!.cards[0]!.schedule).toEqual(other.cards[0]!.schedule);
  });
});

describe("cards with an unusual history", () => {
  it("a card learned again after a reset counts from there", () => {
    const anki = note(20, "kat", "anki", 5, { last: DAY0 });
    const again = rev(DAY0 + 2 * DAY, 3, { cardId: 200, kind: "learn" });
    anki.reviews.get(200)!.push(rev(DAY0 + DAY, 0, { cardId: 200, kind: "manual" }), again);
    anki.cards[0]!.schedule = replayReviews(anki.reviews.get(200)!, CTX)!;
    const m = merge([anki, note(5, "kat", "vuurtoren", 1, { last: DAY0 + 3 * DAY })]);
    expect(repsOf(m[0]!.cards[0]!.schedule)).toBe(2);
  });

  it("two cards of one direction on one note become one, in any order", () => {
    const two = note(20, "kat", "anki", 3);
    two.cards.push({ ...two.cards[0]!, id: 209 });
    const other = note(5, "kat", "vuurtoren", 1);
    const m = merge([two, other]);
    expect(m).toMatchObject([{ cards: [{ card: 200, from: [50, 209] }], moves: [] }]);
    expect(merge([other, { ...two, cards: [...two.cards].reverse() }])).toEqual(m);
  });
});

describe("what the card that stays gets", () => {
  it("what it lacks is filled in, and is not kept a second time", () => {
    const [m] = merge([
      note(5, "kat", "vuurtoren", 9),
      note(20, "kat", "apkg", 2, {
        gloss: "cat",
        sentence: "De kat slaapt.",
        translation: "The cat sleeps.",
        extra: { article: "de", audio: "word-1", sentenceAudio: "sentence-1", aliases: ["poes"] },
      }),
    ]);
    expect(m!.fill).toEqual({
      article: "de",
      gloss: "cat",
      sentence: "De kat slaapt.",
      sentenceTranslation: "The cat sleeps.",
      audio: "word-1",
      sentenceAudio: "sentence-1",
      aliases: ["poes"],
    });
    expect(m!.more).toEqual({});
  });

  it("a translation and a recording go only with their own sentence", () => {
    const keep = note(5, "kat", "vuurtoren", 9, { sentence: "De kat slaapt." });
    const other = note(20, "kat", "apkg", 2, {
      sentence: "Mijn kat Bram.",
      translation: "My cat Bram.",
      extra: { sentenceAudio: "sentence-2" },
    });
    expect(fillFrom(keep.word, [other.word])).toEqual({});
    expect(merge([keep, other])[0]!.more).toEqual({
      sentences: [{ text: "Mijn kat Bram.", translation: "My cat Bram." }],
      audio: ["sentence-2"],
    });
  });

  it("sounds, further meanings of a full Anki field, and another article are kept", () => {
    const [m] = merge([
      note(5, "bank", "vuurtoren", 9, { gloss: "bench", extra: { article: "de" } }),
      note(20, "bank", "apkg", 2, {
        gloss: "bank",
        sound: "[sound:oma.mp3]",
        extra: {
          article: "het",
          fields: ["het bank", "1. bank 2. sofa", "[sound:oma.mp3]"],
          audio: "word-9",
        },
      }),
      note(30, "bank", "apkg", 1, { gloss: "Bank ", sound: "[sound:oma.mp3]" }),
    ]);
    expect(m!.fill).toEqual({ audio: "word-9" });
    expect(m!.more).toEqual({
      glosses: ["bank"],
      audio: ["[sound:oma.mp3]"],
      fields: ["het bank", "1. bank 2. sofa"],
    });
  });

  it("the word of a numbered meaning is not kept as a text", () => {
    const [m] = merge([
      note(5, "bank~bench", "vuurtoren", 9, { gloss: "bench", extra: { article: "de" } }),
      note(20, "bank~bench", "apkg", 2, {
        gloss: "bench",
        extra: { article: "de", fields: ["de bank", "bench"] },
      }),
    ]);
    expect(m!.more).toEqual({});
  });

  it("what either card kept from an earlier merge stays, once", () => {
    const [m] = merge([
      note(5, "kat", "vuurtoren", 9, {
        gloss: "cat",
        extra: { more: { glosses: ["pussy cat"], fields: ["van oma"] } },
      }),
      note(20, "kat", "apkg", 2, {
        gloss: "Pussy cat",
        extra: {
          more: {
            glosses: ["tomcat"],
            sentences: [{ text: "Een kat.", translation: "A cat." }],
            pictures: ['<img src="bram.jpg">'],
            audio: ["word-3"],
            fields: ["van oma", "Limburg"],
          },
        },
      }),
    ]);
    expect(m!.more).toEqual({
      glosses: ["tomcat"],
      sentences: [{ text: "Een kat.", translation: "A cat." }],
      pictures: ['<img src="bram.jpg">'],
      audio: ["word-3"],
      fields: ["Limburg"],
    });
  });

  it("the tags are joined, but a word does not become a starter word", () => {
    const [m] = merge([
      note(5, "kat", "vuurtoren", 9, { extra: { tags: ["dieren"] } }),
      note(20, "kat", "apkg", 2, { extra: { tags: ["dieren", "week-3", "vuurtoren::starter"] } }),
    ]);
    expect(m!.tags).toEqual(["week-3"]);
  });
});

describe("random groups of 2 to 4 notes", () => {
  const TZ = process.env["TZ"];
  afterEach(() => {
    if (TZ === undefined) delete process.env["TZ"];
    else process.env["TZ"] = TZ;
  });

  /** The same numbers in every run (mulberry32). */
  function random(seed: number) {
    let a = seed;
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const below = (n: number) => Math.floor(next() * n);
    return {
      below,
      pick: <X>(list: readonly X[]): X => list[below(list.length)]!,
      chance: (p: number) => next() < p,
      shuffle: <X>(list: readonly X[]): X[] =>
        list
          .map((x) => [next(), x] as const)
          .sort((x, y) => x[0] - y[0])
          .map(([, x]) => x),
    };
  }
  type Rand = ReturnType<typeof random>;

  function randomGroup(r: Rand): Held[] {
    const ids = r.shuffle([5, 20, 30, 40, 50]).slice(0, 2 + r.below(3));
    return ids.map((id) => {
      const sentence = r.pick(["", "De kat slaapt.", "Mijn kat Bram.", "Een kat."]);
      const h = note(id, "kat", r.pick(["vuurtoren", "apkg", "anki"]), 0, {
        gloss: r.pick(["", "cat", "pussy cat", "tomcat"]),
        sentence,
        translation: sentence && r.pick(["", "One.", "Two."]),
        picture: r.pick(["", '<img src="a.jpg">', '<img src="b.jpg"> <img src="a.jpg">']),
        sound: r.pick(["", "[sound:a.mp3]", "[sound:b.mp3]"]),
        ords: r.pick([[0], [1], [0, 1]]),
        suspended: r.chance(0.3),
        extra: {
          ...(r.chance(0.5) ? { audio: r.pick(["word-1", "word-2"]) } : {}),
          ...(sentence && r.chance(0.5) ? { sentenceAudio: `sentence-${sentence}` } : {}),
          ...(r.chance(0.3)
            ? { more: { glosses: [r.pick(["cat", "puss"])], fields: [r.pick(["x", "y"])] } }
            : {}),
        },
      });
      for (const c of h.cards) {
        // From a small pool of times, so that notes share answers.
        const at = r
          .shuffle([1, 2, 3, 4, 5, 6, 7, 8])
          .slice(0, r.below(6))
          .sort((a, b) => a - b);
        const list = at.map((d, i) =>
          // Further and further apart, so that some memories are stronger than a mark.
          rev(DAY0 + d * d * DAY + r.below(900), r.pick([1, 3, 4]), {
            cardId: c.id,
            kind: i ? "review" : "learn",
          }),
        );
        h.reviews.set(c.id, list);
        let s = replayReviews(list, CTX);
        if (r.chance(0.3)) {
          // Marked known in the evening, after the card's own answers.
          const at = (list.at(-1)?.at ?? DAY0) + (r.below(70) + 0.5) * DAY;
          s = knownSchedule(undefined, at, () => 0.5);
          if (!list.length && r.chance(0.4)) {
            const next = rev(at + 28 * DAY, r.pick([1, 3]), { cardId: c.id });
            s = answerCard(s, next.rating as 1 | 3, next.at, { ...CTX, fuzz: false });
            list.push(next);
          }
        }
        if (s) c.schedule = s;
        h.word.reviews += list.length;
      }
      return h;
    });
  }

  const second = (r: CardReview) => `${Math.floor(r.at / 1000)}:${r.rating}`;
  const has = <X>(x: X | undefined | ""): x is X => !!x;
  /** Everything of a note's content, by kind. */
  const contentOf = (n: Partial<NativeWordNote["note"]>) => {
    const html = (n.fields ?? []).join(" ");
    const s = n.sentence;
    return {
      meanings: [n.gloss, ...(n.more?.glosses ?? [])].filter(has),
      sentences: [s, ...(n.more?.sentences ?? []).map((x) => x.text)].filter(has),
      translations: [
        s && n.sentenceTranslation && `${s} = ${n.sentenceTranslation}`,
        ...(n.more?.sentences ?? []).map((x) => x.translation && `${x.text} = ${x.translation}`),
      ].filter(has),
      pictures: [html, ...(n.more?.pictures ?? [])].join(" ").match(/<img[^>]*>/g) ?? [],
      sounds: [
        ...[n.audio, n.sentenceAudio].filter(has),
        ...(n.more?.audio ?? []),
        ...(html.match(/\[sound:[^\]]*\]/g) ?? []),
      ],
      texts: n.more?.fields ?? [],
    };
  };

  it("lose nothing, hold everything once, and give one result everywhere", () => {
    const zones = new Set<number>();
    const met = { strongerThanMark: 0, answeredAfterMark: 0, holdKept: 0, forgottenSince: 0 };
    for (let seed = 1; seed <= 400; seed++) {
      const r = random(seed);
      const group = randomGroup(r);
      process.env["TZ"] = "Europe/Amsterdam";
      zones.add(new Date(DAY0).getTimezoneOffset());
      const [m, ...rest] = merge([...group, note(90, "hond", "anki", 1)]);
      expect(rest).toEqual([]);
      const ids = group.map((h) => h.word.note.id).sort((a, b) => a - b);
      expect([m!.keep, ...m!.from].sort((a, b) => a - b)).toEqual(ids);

      // Every card ends once: on the note that stays, or in a card there.
      const cards = group.flatMap((h) => h.cards);
      const into = new Map(m!.cards.flatMap((c) => c.from.map((f) => [f, c.card] as const)));
      const moved = new Set(m!.moves.map((x) => x.card));
      const stays = cards.filter(
        (c) => !into.has(c.id) && (c.noteId === m!.keep || moved.has(c.id)),
      );
      expect(stays.length + into.size).toBe(cards.length);
      expect(new Set(stays.map((c) => c.ord)).size).toBe(stays.length);
      expect(m!.moves.every((x) => x.note === m!.keep && !into.has(x.card))).toBe(true);
      for (const [from, to] of into) {
        const ordOf = (id: number) => cards.find((c) => c.id === id)!.ord;
        expect(stays.map((c) => c.id)).toContain(to);
        expect(ordOf(from)).toBe(ordOf(to));
      }

      // Every answer is on the card that stays, once, in time order.
      const reviews = new Map(group.flatMap((h) => [...h.reviews]));
      for (const c of stays) {
        const lists = cards.filter((x) => x.ord === c.ord).map((x) => reviews.get(x.id)!);
        const joined = joinReviews(lists);
        expect(joined.map(second).sort()).toEqual([...new Set(lists.flat().map(second))].sort());
        expect(joined.map((x) => x.at)).toEqual(joined.map((x) => x.at).sort((a, b) => a - b));
      }

      for (const merged of m!.cards) {
        const alike = [merged.card, ...merged.from].map((id) => cards.find((c) => c.id === id)!);
        expect(merged.before).toEqual(
          alike.map(({ schedule: s }) =>
            s ? { lastReview: s.lastReview, due: s.due, stability: s.stability } : null,
          ),
        );
        const studied = alike.filter((c) => c.schedule);
        // Only studied cards have a say on the hold; when there are none, all do.
        const voters = studied.length ? studied : alike;
        expect(merged.suspended, `hold, seed ${seed}`).toBe(voters.every((c) => c.suspended));
        if (merged.suspended && !alike.every((c) => c.suspended)) met.holdKept++;
        if (!studied.length) {
          expect(merged.schedule).toBeNull();
          continue;
        }
        const got = merged.schedule!;
        const newest = Math.max(...studied.map((c) => c.schedule!.lastReview));
        const last = studied.filter((c) => c.schedule!.lastReview === newest);
        const lists = studied.map((c) => reviews.get(c.id)!);
        if (lists.flat().every((x) => x.at < newest)) {
          // Marked known last: no weaker and no sooner than any of the cards not forgotten since.
          const again = Math.max(0, ...joinReviews(lists).map((x) => (x.rating === 1 ? x.at : 0)));
          const hold = studied.filter((c) => c.schedule!.lastReview >= again);
          if (hold.length < studied.length) met.forgottenSince++;
          const strongest = Math.max(...hold.map((c) => c.schedule!.stability));
          expect(got.stability, `mark, seed ${seed}`).toBeGreaterThanOrEqual(strongest);
          expect(got.due).toBe(Math.max(...hold.map((c) => c.schedule!.due)));
          if (strongest > last[0]!.schedule!.stability) met.strongerThanMark++;
        } else {
          expect(last.map((c) => c.schedule!.due)).toContain(got.due);
          if (last.length === 1 && reviews.get(last[0]!.id)![0]?.kind === "review") {
            const own = last[0]!.schedule!.stability;
            expect(got.stability, `answered, seed ${seed}`).toBeGreaterThanOrEqual(own);
            if (studied.length > 1) met.answeredAfterMark++;
          }
        }
      }

      // Every meaning, sentence, picture, sound and text is on the note that stays, once.
      const keep = group.find((h) => h.word.note.id === m!.keep)!.word.note;
      const before = contentOf(keep);
      const after = contentOf({
        ...keep,
        ...m!.fill,
        more: {
          glosses: [...(keep.more?.glosses ?? []), ...(m!.more.glosses ?? [])],
          sentences: [...(keep.more?.sentences ?? []), ...(m!.more.sentences ?? [])],
          pictures: [...(keep.more?.pictures ?? []), ...(m!.more.pictures ?? [])],
          audio: [...(keep.more?.audio ?? []), ...(m!.more.audio ?? [])],
          fields: [...(keep.more?.fields ?? []), ...(m!.more.fields ?? [])],
        },
      });
      const all = group.map((h) => contentOf(h.word.note));
      for (const kind of Object.keys(after) as (keyof typeof after)[]) {
        const wanted = new Set(all.flatMap((c) => c[kind]));
        expect(new Set(after[kind]), `${kind}, seed ${seed}`).toEqual(wanted);
        // What was on the note twice already is not ours to change.
        const added = after[kind].slice(before[kind].length);
        if (kind !== "sentences") expect(new Set(added).size).toBe(added.length);
      }

      // Another order of the notes and cards, on a device in another time zone.
      process.env["TZ"] = "Pacific/Auckland";
      zones.add(new Date(DAY0).getTimezoneOffset());
      const other = r.shuffle(group).map((h) => ({ ...h, cards: r.shuffle(h.cards) }));
      expect(merge(other), `seed ${seed}`).toEqual([m]);
    }
    // The cases above really came up.
    expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5);
    // The time zone really changed.
    expect(zones.size).toBe(2);
  });
});
