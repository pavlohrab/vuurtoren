import {
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNotetype,
  answerCard,
} from "@app/core";
import { readFileSync } from "node:fs";
import { expect, it, onTestFinished, vi } from "vitest";
import { createNodeDriver } from "./node.js";
import { createRepository } from "./repository.js";
import type { AppEvent, SqlDriver } from "./types.js";

/**
 * The card projections give the same tables whatever way they write them. The expected tables
 * in cards-replay.expected.json were made by the per-note handlers (one SELECT and one UPDATE per
 * note) before they were batched; the log covers adds, repeated revisions, fills, conversions,
 * card changes, answers, an undo and a removal. `known_marks` and `last_active` came later.
 */

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 2, 1, 12);
const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const mature = answerCard(answerCard(undefined, 4, T0 - 90 * DAY, ctx), 4, T0 - 40 * DAY, ctx);
const young = answerCard(undefined, 3, T0 - 2 * DAY, ctx);

const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss", "Sentence", "Translation"],
  templates: [{ name: "Recognition", front: "{{Word}}", back: "{{FrontSide}}<hr>{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss", sentence: "Sentence" },
};
const OTHER: NativeNotetype = {
  id: "basic",
  name: "Basic",
  kind: "standard",
  fields: WORD.fields,
  templates: WORD.templates,
  css: "",
};

const note = (id: number, word: string, gloss: string, sentence?: string) => ({
  id,
  notetypeId: WORD.id,
  fields: [word, gloss, sentence ?? "", ""],
  tags: [],
  key: word,
  gloss,
  ...(sentence !== undefined ? { sentence } : {}),
});

const added: AppEvent = {
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notetypes: [WORD],
  decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
  notes: [
    note(1, "huis", "house", "Het <b>huis</b> is groot."),
    note(2, "fiets", "bike"),
    note(3, "boom", "tree", "Een <b>boom</b>."),
    { ...note(4, "kat", "cat", ""), aliases: ["poes"], article: "de" },
    note(5, "hond", "dog", "De <b>hond</b> blaft."),
    note(6, "bank", "bank", "Op de <b>bank</b>."),
    { ...note(7, "zee", "sea"), zipf: 4.5 },
    note(8, "weg", "road"),
    note(9, "stoel", "chair", "De <b>stoel</b>."),
  ],
  cards: [
    { id: 101, noteId: 1, ord: 0, deck: "Dutch", schedule: mature, position: 0 },
    { id: 102, noteId: 2, ord: 0, deck: "Dutch", position: 1 },
    { id: 103, noteId: 3, ord: 0, deck: "Dutch", schedule: young, position: 2 },
    { id: 113, noteId: 3, ord: 1, deck: "Dutch", schedule: mature, position: 2.5 },
    { id: 104, noteId: 4, ord: 0, deck: "Dutch", position: 3 },
    { id: 105, noteId: 5, ord: 0, deck: "Dutch", schedule: mature, position: 4 },
    { id: 106, noteId: 6, ord: 0, deck: "Dutch", schedule: young, position: 5 },
    { id: 107, noteId: 7, ord: 0, deck: "Dutch", schedule: mature, position: 6 },
    { id: 108, noteId: 8, ord: 0, deck: "Dutch", position: 7 },
    { id: 109, noteId: 9, ord: 0, deck: "Dutch", schedule: mature, position: 8 },
  ],
  reviews: [
    { cardId: 101, at: T0 - 90 * DAY, rating: 4, kind: "learn", durationMs: 3000 },
    { cardId: 101, at: T0 - 40 * DAY, rating: 4, kind: "review", durationMs: 2000 },
  ],
};

const revised: AppEvent = {
  type: "NativeNotesRevised",
  lang: "nl",
  notes: [
    // Matches: takes the new text and keeps its card.
    {
      id: 1,
      expect: { gloss: "house", sentence: "Het <b>huis</b> is groot." },
      set: {
        fields: ["huis", "home", "Het <b>huis</b> is oud.", "The house is old."],
        gloss: "home",
        sentence: "Het <b>huis</b> is oud.",
        sentenceTranslation: "The house is old.",
      },
    },
    // Matches with no sentence on either side; reset makes its card new.
    {
      id: 2,
      expect: { gloss: "bike" },
      set: { fields: ["fiets", "bicycle", "", ""], gloss: "bicycle", audio: "word-fiets" },
      reset: true,
    },
    // Old text differs: stays.
    {
      id: 3,
      expect: { gloss: "trees" },
      set: { fields: ["boom", "x", "", ""], gloss: "x" },
      reset: true,
    },
    // An empty sentence matches an absent one; both cards reset.
    {
      id: 3,
      expect: { gloss: "tree", sentence: "Een <b>boom</b>." },
      set: { fields: ["boom", "tree (plant)", "", ""], gloss: "tree (plant)", sentence: "" },
      reset: true,
    },
    // No such note.
    { id: 99, expect: { gloss: "x" }, set: { fields: [], gloss: "y" }, reset: true },
    // The same note twice: the second entry sees the first one's text.
    {
      id: 5,
      expect: { gloss: "dog", sentence: "De <b>hond</b> blaft." },
      set: { fields: ["hond", "hound", "", ""], gloss: "hound" },
    },
    {
      id: 5,
      expect: { gloss: "hound", sentence: "De <b>hond</b> blaft." },
      set: { fields: ["hond", "dog!", "", ""], gloss: "dog!", article: "de" },
      reset: true,
    },
    // The empty sentence on note 4 matches an absent expected one.
    {
      id: 4,
      expect: { gloss: "cat" },
      set: { fields: ["kat", "cat", "", ""], gloss: "cat", sentenceAudio: "sentence-kat" },
    },
  ],
};

const filled: AppEvent = {
  type: "NativeNotesFilled",
  lang: "nl",
  notes: [
    {
      id: 2,
      fill: {
        article: "de",
        gloss: "never",
        sentence: "Mijn <b>fiets</b>.",
        aliases: ["rijwiel", "fiets"],
      },
    },
    { id: 4, fill: { article: "het", aliases: ["poes", "mies"], sentenceTranslation: "" } },
    { id: 7, fill: {} },
    { id: 7, fill: { audio: "word-zee", aliases: ["zee"] } },
    { id: 98, fill: { gloss: "none" } },
  ],
};

/** Applied once: a note listed twice in one event sees what its first entry made of it. */
const twice: AppEvent[] = [
  {
    type: "NativeNotesRevised",
    lang: "nl",
    notes: [
      {
        id: 9,
        expect: { gloss: "chair", sentence: "De <b>stoel</b>." },
        set: { fields: ["stoel", "seat", "", ""], gloss: "seat" },
      },
      {
        id: 9,
        expect: { gloss: "seat", sentence: "De <b>stoel</b>." },
        set: { fields: ["stoel", "chair (seat)", "", ""], gloss: "chair (seat)" },
        reset: true,
      },
    ],
  },
  {
    type: "NativeNotesFilled",
    lang: "nl",
    notes: [
      { id: 9, fill: { article: "de" } },
      { id: 9, fill: { article: "het", audio: "word-stoel", aliases: ["zetel"] } },
    ],
  },
];

const converted: AppEvent = {
  type: "NativeNotesConverted",
  lang: "nl",
  notetypes: [OTHER],
  decks: [{ name: "Other", options: { ...DEFAULT_DECK_OPTIONS, newPerDay: 3 } }],
  notes: [
    { ...note(6, "bank", "bench"), notetypeId: OTHER.id, key: "bank~bench" },
    { id: 7, notetypeId: OTHER.id, fields: ["zee"], tags: ["t"] },
    { ...note(97, "nergens", "nowhere") },
    { ...note(7, "zee", "sea"), notetypeId: OTHER.id, tags: ["last"] },
  ],
  cards: [
    { id: 106, deck: "Other", position: 9 },
    { id: 107, deck: "Other", position: 10 },
    { id: 107, deck: "Other", position: 11 },
    { id: 999, deck: "Other", position: 12 },
  ],
};

/** The same conversion for another language: nothing changes. */
const convertedElsewhere: AppEvent = {
  ...converted,
  lang: "de",
  notes: [{ ...note(1, "x", "y") }],
  cards: [{ id: 101, deck: "X", position: 0 }],
};

const params = [...DEFAULT_FSRS_PARAMS];
const changes = (s: CardSchedule) => ({ lastReview: s.lastReview ?? 0 });

const changed: AppEvent[] = [
  {
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "known",
    changes: [
      { cardId: 102, schedule: mature },
      // A new schedule, then a reading move on the card as it now is.
      { cardId: 104, schedule: { ...mature, due: T0 - DAY } },
      { cardId: 104, due: { to: "later", at: T0, days: 3, dayEnd: T0 + DAY, ...changes(mature) } },
      { cardId: 999, schedule: mature, suspended: true, position: 3 },
      { cardId: 103, suspended: true },
      { cardId: 103, suspended: false, position: 7.5 },
      { cardId: 113, schedule: null },
    ],
  },
  {
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "reading",
    changes: [
      {
        cardId: 101,
        due: { to: "now", at: T0 + 5, days: 0, dayEnd: T0 - 100 * DAY, ...changes(mature) },
      },
      // Suspended: the move stands back.
      { cardId: 105, suspended: true },
      {
        cardId: 105,
        due: { to: "now", at: T0, days: 0, dayEnd: T0 - 100 * DAY, ...changes(mature) },
      },
      // lastReview differs: stands back.
      { cardId: 107, due: { to: "now", at: T0, days: 0, dayEnd: T0 - 100 * DAY, lastReview: 1 } },
      { cardId: 998, due: { to: "now", at: T0, days: 0, dayEnd: 0, lastReview: 0 } },
    ],
  },
  { type: "FsrsParamsSet", lang: "nl", params, reviews: 3 },
  {
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "memory",
    params,
    changes: [
      { cardId: 107, memory: { stability: 50.5, difficulty: 4.25, ...changes(mature) } },
      { cardId: 101, memory: { stability: 1, difficulty: 2, lastReview: 1 } },
      { cardId: 102, memory: { stability: 33, difficulty: 6, ...changes(mature) }, position: 0 },
    ],
  },
  {
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "memory",
    params: [...params.slice(1), 0.5],
    changes: [{ cardId: 107, memory: { stability: 1, difficulty: 1, ...changes(mature) } }],
  },
];

async function dump(driver: SqlDriver) {
  const names = (
    await driver.exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('events', 'meta') ORDER BY name",
    )
  ).map((r) => String(r["name"]));
  // Review ids are event ids, which are random: name them by their place in the log.
  const ids = (await driver.exec("SELECT id FROM events ORDER BY rowid")).map((r) =>
    String(r["id"]),
  );
  const named = (v: unknown) =>
    typeof v === "string" ? ids.reduce((s, id, i) => s.split(id).join(`event${i}`), v) : v;
  const out: Record<string, unknown[]> = {};
  for (const name of names) {
    // card_changes has no rowid: its order is its key.
    const order = name === "card_changes" ? "card, event, ord" : "rowid";
    const rows = await driver.exec(`SELECT * FROM "${name}" ORDER BY ${order}`);
    if (rows.length)
      out[name] = rows.map((r) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k, named(v)])),
      );
  }
  return out;
}

it("card projections replay to the same tables as the per-note handlers made", async () => {
  // The expected tables were written down in Dutch time.
  vi.stubEnv("TZ", "Europe/Amsterdam");
  onTestFinished(() => void vi.unstubAllEnvs());
  let t = T0;
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: "dev1", now: () => t++ });
  const log: AppEvent[] = [
    added,
    revised,
    revised,
    ...twice,
    filled,
    converted,
    convertedElsewhere,
    ...changed,
    revised,
    filled,
  ];
  for (const e of log) await repo.append(e);
  // Answers and an undo, then a removal.
  const answered = await repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId: 106,
    rating: 3,
    at: T0 + 10,
    durationMs: 1500,
    schedule: answerCard(young, 3, T0 + 10, ctx),
    previous: young,
  });
  await repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId: 101,
    rating: 1,
    at: T0 + 11,
    durationMs: 900,
    schedule: answerCard(mature, 1, T0 + 11, ctx),
    previous: mature,
  });
  await repo.append({ type: "CardReviewUndone", lang: "nl", cardId: 106, reviewId: answered.id });
  await repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [8] });

  const live = await dump(driver);
  const expected: unknown = JSON.parse(
    readFileSync(new URL("./cards-replay.expected.json", import.meta.url), "utf8"),
  );
  // card_changes came after these tables were written down; the rebuild below compares it too.
  const { card_changes: changes, ...before } = live;
  expect(changes?.length).toBeGreaterThan(0);
  expect(before).toEqual(expected);
  await repo.rebuild();
  expect(await dump(driver)).toEqual(live);
});
