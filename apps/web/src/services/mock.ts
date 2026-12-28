/**
 * In-memory mock of AppServices with a few short Dutch texts, so every screen works without a
 * backend. Tokens are produced by a tiny regex tokenizer; labels come from a hand-made lexicon so
 * the sample texts exercise every TokenLabel, a separable verb and clozes.
 */
import type {
  AnalyzedToken,
  LearnerModel,
  OutlineEntry,
  PlannedToken,
  SegmentPlan,
  StaircaseState,
  TokenLabel,
  WordState,
} from "@app/core";
import {
  mondayFirst,
  studyDayStart,
  textDifficulty,
  updateStaircase,
  withReadPrefix,
  wordsHere,
} from "@app/core";
import type {
  ActivityEntry,
  Annotation,
  SeenRange,
  StoredText,
  SuggestedWord,
  WordInfo,
} from "@app/db";
import { groupActivity, groupStudyDays, knownByWeek, localDate } from "./activity.js";
import { CHART_WEEKS, addedAndKnown, weeksFromMonday } from "./progressData.js";
import { suggestionEntry } from "./suggestions.js";
import { particlePlace, pickTextWords } from "./textWordSet.js";
import { createMockCourses } from "./mockCourses.js";
import { applySampleMorph } from "./mockMorph.js";
import { createMockAI } from "./mockAI.js";
import { createMockExam, demoAttempts } from "./mockExam.js";
import { createMockLibrary } from "./mockLibrary.js";
import { createMockProfile } from "./mockProfile.js";
import { type DemoCards, createMockNative } from "./mockNative.js";
import {
  type MockDay,
  type Word,
  cardsOfDay,
  createMockToday,
  slipExercises,
  DEMO_TOPICS,
  dayFromAddress,
} from "./mockToday.js";
import { type MockRouteState, createMockRoute } from "./mockRoute.js";
import { practicableTopics } from "./grammarLevels.js";
import type { ShelfEntry } from "./todayTypes.js";
import { createMockGrammar } from "./mockGrammar.js";
import { mockSentencePairs } from "./mockPairs.js";
import { englishTokens } from "./livePairs.js";
import { loadStarterWords } from "./starterWords.js";
import { type StarterWord, starterKey } from "@app/anki";
import {
  type BundledStory,
  loadStories,
  setProfileStart,
  startLevelHere,
  storyCovers,
  storyEnglish,
  storyRef,
  storySlugOf,
} from "./stories.js";
import { DEMO_FORMS, DEMO_NAMES, DEMO_STARTER, demoFill, demoMeaning } from "./demoWords.js";
import { createMockPractice } from "./mockPractice.js";
import { ImportCancelledError, type OcrReviewDoc } from "./ocrReview.js";
import { NlpClient, type OcrFlag } from "@app/nlp-client";
import { createMockSync } from "./mockSync.js";
import { type DailyCard, newsRef, newsRefOf, newsTextId, readNewsCredit } from "./news.js";
import { readPrefs } from "../screens/reader/readerPrefs.js";
import { mockAudioClip } from "./mockAudio.js";
import { coverArtworkFor } from "./coverArtwork.js";
import type {
  AnkiStatus,
  AppServices,
  ImportInput,
  InspectorEntry,
  LearnerSummary,
  NlpHealth,
  ReadingView,
  Settings,
  TextListItem,
  TextWordItem,
} from "./types.js";
import { wordPlace } from "./wordPlace.js";

interface LexEntry {
  key: string;
  pos: string;
  gloss: string;
  article?: string;
  state: WordState;
  pKnown: number;
  /** How the planner would present the word while it is not known/ignored. */
  planLabel?: TokenLabel;
  decks: string[];
  inAnki: boolean;
  lookups: number;
  /** Simulated live Anki state (what `cardStatus` would report). */
  anki: SimAnki;
  /** State Anki itself reports (what applies again after a reset). */
  ankiState: { state: WordState; pKnown: number };
  /** A manual state (Ignore, Mark known) overrides it. */
  overridden: boolean;
}

interface SimAnki {
  status: InspectorEntry["anki"]["status"];
  detail?: string;
  deck?: string;
  prioritized: boolean;
  markedKnown: boolean;
  knownByYou?: boolean;
}

/** The new words of the demo's first day. */
const DEMO_FIRST_WORDS = [
  "stad",
  "fiets",
  "dochter",
  "helpen",
  "park",
  "oud",
  "vallen",
  "kijken",
  "week",
  "school",
];
const FREQ_DECK = "A Frequency Dictionary of Dutch";
/** Demo words that show each inspector state: key -> simulated Anki state. */
const DEMO_ANKI: Record<string, Partial<SimAnki>> = {
  neemt: { status: "new", deck: FREQ_DECK, detail: `New card · in ${FREQ_DECK}` },
  meenemen: { status: "new", deck: FREQ_DECK, detail: `New card · in ${FREQ_DECK}` },
  reis: { status: "suspended", deck: FREQ_DECK, detail: "Suspended" },
  boek: {
    status: "unavailable",
    detail: "cannot reach http://127.0.0.1:8765 (is Anki running with AnkiConnect?)",
  },
  bel: { status: "learning", detail: "Learning" },
  opbellen: { status: "learning", detail: "Learning" },
};

/** [surface, key, pos, gloss, state, pKnown, planLabel?, article?] */
type Spec = [string, string, string, string, WordState, number, (TokenLabel | undefined)?, string?];

const DECK = "Dutch::Core 2k";
const SPECS: Spec[] = [
  ["bel", "opbellen", "VERB", "to phone someone", "learning", 0.55, "learning"],
  ["zus", "zus", "NOUN", "sister", "known", 0.9, undefined, "de"],
  ["woont", "wonen", "VERB", "to live", "known", 0.92],
  ["mooie", "mooi", "ADJ", "beautiful", "known", 0.9, "cloze"],
  ["stad", "stad", "NOUN", "city", "known", 0.92, undefined, "de"],
  ["grachten", "gracht", "NOUN", "canal", "unknown", 0, "gloss", "de"],
  ["staat", "opstaan", "VERB", "to get up", "known", 0.9],
  ["vroeg", "vroeg", "ADJ", "early", "known", 0.9, "cloze"],
  ["trein", "trein", "NOUN", "train", "learning", 0.6, "learning", "de"],
  ["vertrekt", "vertrekken", "VERB", "to depart", "unknown", 0, "introduce"],
  ["uur", "uur", "NOUN", "hour", "known", 0.95, undefined, "het"],
  ["neemt", "meenemen", "VERB", "to take along", "unknown", 0, "new"],
  ["boek", "boek", "NOUN", "book", "known", 0.95, undefined, "het"],
  ["reis", "reis", "NOUN", "journey", "unknown", 0, "new", "de"],
  ["duurt", "duren", "VERB", "to last", "learning", 0.4, "learning"],
  ["lang", "lang", "ADJ", "long", "known", 0.95],
  ["markt", "markt", "NOUN", "market", "known", 0.9, undefined, "de"],
  ["zaterdag", "zaterdag", "NOUN", "Saturday", "known", 0.85, undefined, "de"],
  ["buurvrouw", "buurvrouw", "NOUN", "neighbour (f.)", "unknown", 0, "new", "de"],
  ["koopt", "kopen", "VERB", "to buy", "known", 0.9],
  ["verse", "vers", "ADJ", "fresh", "learning", 0.5, "learning"],
  ["kaas", "kaas", "NOUN", "cheese", "known", 0.92, undefined, "de"],
  ["brood", "brood", "NOUN", "bread", "known", 0.92, undefined, "het"],
  ["kinderen", "kind", "NOUN", "children", "known", 0.95, undefined, "het"],
  ["hond", "hond", "NOUN", "dog", "known", 0.93, "cloze", "de"],
  ["blaft", "blaffen", "VERB", "to bark", "unknown", 0, "introduce"],
  ["hard", "hard", "ADV", "loudly", "known", 0.85],
  ["langskomt", "langskomen", "VERB", "to come by", "unknown", 0, "gloss"],
  ["regent", "regenen", "VERB", "to rain", "learning", 0.5, "learning"],
  ["wind", "wind", "NOUN", "wind", "unknown", 0, "new", "de"],
  ["koud", "koud", "ADJ", "cold", "known", 0.9],
  ["lucht", "lucht", "NOUN", "sky, air", "learning", 0.3, "learning", "de"],
  ["grijs", "grijs", "ADJ", "grey", "unknown", 0, "introduce"],
  ["misschien", "misschien", "ADV", "maybe", "known", 0.9, "cloze"],
  ["weerman", "weerman", "NOUN", "weatherman", "unknown", 0, "gloss", "de"],
  ["utrecht", "utrecht", "PROPN", "", "ignored", 1],
  ["moeder", "moeder", "NOUN", "mother", "known", 0.95, undefined, "de"],
  ["gisteren", "gisteren", "ADV", "yesterday", "known", 0.9],
  ["bleven", "blijven", "VERB", "to stay", "unknown", 0, "introduce"],
  ["binnen", "binnen", "ADV", "inside", "unknown", 0, "new"],
  ["gekeken", "kijken", "VERB", "to watch, to look", "learning", 0.5, "learning"],
  ["grappig", "grappig", "ADJ", "funny", "unknown", 0, "gloss"],
];

const SAMPLE_TEXTS: {
  id: string;
  title: string;
  sourceKind: StoredText["sourceKind"];
  content: string;
  /** [particleWordIndex, verbWordIndex], counting word tokens from 0. */
  particles: [number, number][];
}[] = [
  {
    id: "t-utrecht",
    title: "Een dag in Utrecht",
    sourceKind: "paste",
    content:
      "Ik bel mijn zus op. Ze woont in Utrecht, een mooie stad met veel grachten.\n\nVandaag staat zij vroeg op omdat de trein om acht uur vertrekt. Ze neemt een boek mee, want de reis duurt lang.",
    particles: [
      [4, 1],
      [19, 16],
      [31, 28],
    ],
  },
  {
    id: "t-markt",
    title: "Op de markt",
    sourceKind: "url",
    content:
      "De markt is elke zaterdag open. Mijn buurvrouw koopt daar verse kaas en brood.\n\nHaar man heeft twee kinderen en een grote hond. De hond blaft hard als iemand langskomt.",
    particles: [],
  },
  {
    id: "t-weer",
    title: "Het weer",
    sourceKind: "pdf",
    content:
      "Het regent al drie dagen. De wind is koud en de lucht is grijs.\n\nMorgen wordt het misschien beter, zegt de weerman.",
    particles: [],
  },
  {
    id: "t-regen",
    title: "Een regenachtige dag",
    sourceKind: "paste",
    content:
      "Morgen bel ik mijn moeder op. Omdat het gisteren zo hard regende, bleven we binnen.\n\nWe hebben samen een film gekeken. De film die we kozen was erg grappig.",
    particles: [[5, 1]],
  },
];

/**
 * Headings in the demo: a pasted text with its stored outline, and an old pasted text without
 * one, whose heading the reader guesses on open.
 */
const HEADING_TEXTS: { id: string; title: string; content: string; outline?: OutlineEntry[] }[] = [
  {
    id: "t-trein",
    title: "Met de trein",
    content:
      "De reis\n\nVandaag reis ik met de trein naar Amsterdam. De reis duurt een uur, dus ik lees een boek.\n\nHet station\n\nHet station in Amsterdam is groot en druk. Veel mensen lopen snel naar hun trein.",
    outline: [
      { level: 2, text: "De reis", char: 0 },
      { level: 2, text: "Het station", char: 100 },
    ],
  },
  {
    id: "t-strand",
    title: "Naar het strand",
    content:
      "Op het strand\n\nWe gaan vandaag met de hele familie naar het strand bij Zandvoort. Het water is nog koud, maar de zon schijnt.\n\nIn de middag eten we patat en kijken we naar de golven.",
  },
];

/**
 * The mock's eleven full weeks before this one, oldest first, and what a day of this week adds.
 */
const DEMO_WEEKS = {
  reviews: { each: [126, 138, 152, 160, 147, 171, 176, 158, 181, 188, 184], today: 30 },
  exercises: { each: [72, 84, 90, 96, 88, 102, 108, 96, 108, 108, 102], today: 18 },
  // With words in Anki the exercises are the ones the learner starts.
  ankiExercises: { each: [24, 30, 28, 36, 30, 40, 36, 32, 44, 40, 38], today: 6 },
  pages: { each: [9, 9, 6, 12, 7, 9, 13, 20, 17, 17, 18], today: 3 },
};
/** The mock's line of cards added that are known today, from the 0 it starts at. */
const DEMO_KNOWN = [0, 62, 124, 185, 245, 303, 358, 410, 452, 487, 514, 533, 533];

/** Two invented news items for the demo, on today's date. */
const MOCK_NEWS = [
  {
    slug: "nieuwe-brug-in-utrecht",
    title: "Nieuwe brug in Utrecht",
    summary: "In Utrecht is een nieuwe brug voor fietsers open.",
    content:
      "In Utrecht is vandaag een nieuwe brug open. De brug is alleen voor fietsers en mensen die lopen. " +
      "Hij ligt over het kanaal bij het station.\n\n" +
      "De stad heeft twee jaar aan de brug gewerkt. Veel mensen fietsen elke dag naar hun werk. " +
      "Met de brug zijn ze vijf minuten sneller.",
    sources: [
      {
        name: "Polderkrant",
        title: "Nieuwe fietsbrug in Utrecht open",
        url: "https://example.nl/nieuws/brug-utrecht",
      },
    ],
  },
  {
    slug: "koud-weer-dit-weekend",
    title: "Koud weer dit weekend",
    summary: "Het wordt dit weekend koud in heel Nederland.",
    content:
      "Het wordt dit weekend koud in Nederland. In de nacht vriest het op veel plaatsen. " +
      "Overdag is het niet warmer dan drie graden.\n\n" +
      "Op zondag kan er ook sneeuw vallen, vooral in het oosten van het land. " +
      "Mensen moeten op de weg goed opletten.",
    sources: [
      {
        name: "Polderkrant",
        title: "Weekend wordt koud, kans op sneeuw",
        url: "https://example.nl/nieuws/koud-weekend",
      },
      {
        name: "Radio Duinwijk",
        title: "Vorst en sneeuw in het oosten",
        url: "https://example.nl/radio/koud-weekend",
      },
    ],
  },
];

/** Two invented stories of the day for the demo, one per level; slug `verhaal-<date>-<level>`. */
const MOCK_STORIES = [
  {
    level: "A2" as const,
    title: "De kat van Sem",
    summary: "Sem zoekt zijn kat in de regen.",
    content:
      "Sem heeft een kat. De kat heet Bob. Op een avond is Bob niet thuis.\n\n" +
      "Sem pakt een jas en gaat naar buiten. Het regent. Hij roept: Bob! " +
      "Dan hoort hij iets onder de auto van de buren. Daar zit Bob, nat en koud.",
  },
  {
    level: "B1" as const,
    title: "Een kat onder de auto",
    summary: "Op een regenachtige avond is de kat van Sem verdwenen.",
    content:
      "Sem woont met zijn kat Bob in een klein huis aan de rand van de stad. " +
      "Op een donkere avond in december komt Bob niet naar binnen, " +
      "terwijl hij anders altijd om zes uur voor de deur zit.\n\n" +
      "Sem trekt zijn jas aan en loopt door de regen langs de huizen. " +
      "Hij roept de naam van zijn kat, maar hij hoort alleen de wind. " +
      "Pas bij de auto van de buren hoort hij een zacht geluid. " +
      "Onder de auto zit Bob, nat en koud, maar blij dat hij gevonden is.",
  },
];

/** Yesterday in the demo: one news item and the story at both levels. */
const MOCK_NEWS_EARLIER = [
  {
    slug: "meer-mensen-met-de-trein",
    title: "Meer mensen met de trein",
    summary: "Dit jaar reizen meer mensen met de trein dan vorig jaar.",
    content:
      "Dit jaar reizen meer mensen met de trein dan vorig jaar. " +
      "Vooral in het weekend zijn de treinen vol.\n\n" +
      "Veel mensen gaan met de trein naar een andere stad om te winkelen of familie te bezoeken.",
    sources: [
      {
        name: "Radio Duinwijk",
        title: "Drukte in de trein neemt toe",
        url: "https://example.nl/radio/trein-drukte",
      },
    ],
  },
];

const MOCK_STORIES_EARLIER = [
  {
    level: "A2" as const,
    title: "Soep voor de buren",
    summary: "Lotte maakt te veel soep.",
    content:
      "Lotte maakt soep. Ze maakt veel te veel. De pan is helemaal vol.\n\n" +
      "Ze belt bij de buren aan. Wil je soep? De buren zeggen ja. " +
      "Die avond eten ze samen aan een grote tafel.",
  },
  {
    level: "B1" as const,
    title: "Een pan vol soep",
    summary: "Lotte kookt op zondag veel te veel soep en belt bij de buren aan.",
    content:
      "Op zondagmiddag staat Lotte in de keuken. Ze wil soep maken voor de hele week, " +
      "maar als ze klaar is, ziet ze dat de pan veel te vol is.\n\n" +
      "Ze pakt een paar kommen en belt bij de buren aan. Eerst kijken ze verbaasd, " +
      "maar dan lachen ze. Die avond zitten zes mensen aan haar tafel, " +
      "en niemand gaat met honger naar huis.",
  },
];

/** The demo's days, newest first: today and yesterday. */
const MOCK_DAYS = [
  { ago: 0, news: MOCK_NEWS, stories: MOCK_STORIES },
  { ago: 1, news: MOCK_NEWS_EARLIER, stories: MOCK_STORIES_EARLIER },
];
const mockDate = (ago: number) => localDate(Date.now() - ago * 24 * 3600 * 1000);
/**
 * A demo item by its date and slug. A news slug is found on any day, and a date the demo
 * does not have gets today's stories, so older links still open.
 */
const mockItem = (date: string, slug: string) => {
  const day = MOCK_DAYS.find((d) => mockDate(d.ago) === date) ?? MOCK_DAYS[0]!;
  return {
    story: day.stories.find((s) => storySlug(date, s.level) === slug),
    news: MOCK_DAYS.flatMap((d) => d.news).find((n) => n.slug === slug),
  };
};

const storySlug = (date: string, level: string) => `verhaal-${date}-${level.toLowerCase()}`;

const IMPORT_SAMPLE =
  "De fiets staat voor het huis. Mijn vader werkt vandaag thuis en maakt een grote pot soep.\n\nTegen de avond komen onze vrienden langs voor het eten.";

/** IMPORT_SAMPLE as OCR might read it, with the words a review would flag (no page picture). */
function demoOcrReview(): OcrReviewDoc {
  const misread: [string, string, OcrFlag["reason"], string[]][] = [
    ["huis", "hu1s", "unknown", ["huis"]],
    ["maakt", "rnaakt", "unknown", ["maakt"]],
    ["soep", "soep", "low", []],
    ["vrienden", "vrienclen", "unknown", ["vrienden"]],
  ];
  let text = IMPORT_SAMPLE;
  for (const [word, read] of misread) text = text.replace(word, read);
  const flags: OcrFlag[] = misread.map(([, read, reason, suggestions], i) => {
    const start = text.indexOf(read);
    return {
      start,
      end: start + read.length,
      word: read,
      reason,
      conf: reason === "low" ? 0.41 : 0.88,
      suggestions,
      box: { page: 1, x: 0.1, y: 0.1 + i * 0.1, w: 0.12, h: 0.04 },
    };
  });
  return { text, flags, pages: [] };
}

const TOKEN_RE = /\p{L}+(?:-\p{L}+)*|\d+|[^\s\p{L}\d]/gu;
const SENTENCE_END = new Set([".", "!", "?"]);

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Tokenize `text` into AnalyzedTokens; `lookup` supplies lemma/pos for each word surface. */
function tokenize(
  text: string,
  lookup: (surface: string) => { key: string; pos: string },
  particles: [number, number][],
): AnalyzedToken[] {
  const tokens: AnalyzedToken[] = [];
  const wordIdx: number[] = [];
  let sent = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const surface = m[0];
    const i = tokens.length;
    const isNum = /^\d+$/.test(surface) || ["twee", "drie", "acht"].includes(surface.toLowerCase());
    const isWord = /[\p{L}\d]/u.test(surface);
    const info = isWord && !isNum ? lookup(surface) : { key: surface.toLowerCase(), pos: "NUM" };
    if (isWord) wordIdx.push(i);
    // A paragraph break ends a sentence too: a heading is no part of the sentence under it.
    const before = tokens[i - 1];
    if (before && before.sent === sent && /\n\s*\n/.test(text.slice(before.end, m.index)))
      sent += 1;
    tokens.push({
      i,
      text: surface,
      lemma: isWord ? info.key : surface,
      alt_lemmas: [],
      pos: isWord ? info.pos : "PUNCT",
      morph: "",
      dep: "",
      head: i,
      sent,
      start: m.index,
      end: m.index + surface.length,
      is_word: isWord,
      is_propn: info.pos === "PROPN",
      is_num: isNum,
      particle_of: null,
      zipf: 4.5,
    });
    if (SENTENCE_END.has(surface)) sent += 1;
  }
  for (const [p, v] of particles) {
    const pt = tokens[wordIdx[p] as number];
    const vt = wordIdx[v];
    if (pt && vt !== undefined) {
      pt.particle_of = vt;
      pt.lemma = pt.text.toLowerCase();
    }
  }
  return tokens;
}

const STATE_COUNT_BASE = { known: 1840, learning: 412, unknown: 5120 };

/** Create a mock services implementation with fresh in-memory state. */
export function createMockServices(
  options: {
    latencyMs?: number;
    /** Start as if Anki was synced an hour ago (the ?demo app). */
    synced?: boolean;
    /**
     * Seed more texts, shelves and image covers for the bookshelf, and two texts with headings
     * (the ?demo app).
     */
    demoLibrary?: boolean;
    /** Start in native mode (Vuurtoren holds the cards); connected to Anki by default. */
    native?: boolean;
    /** Which day Today shows; a build with the element gallery reads `?day=` when none is given. */
    day?: MockDay;
    /** This many learning words more, for the length of a long list. */
    moreWords?: number;
    /** Words that an AI suggested over MCP. The demo has none. */
    suggestions?: SuggestedWord[];
  } = {},
): AppServices {
  const latency = options.latencyMs ?? 40;
  const wait = () => (latency > 0 ? delay(latency) : Promise.resolve());

  const lexicon = new Map<string, LexEntry>();
  /** The ?demo app: every word has a meaning, and the pages count the same words. */
  const full = options.demoLibrary === true;
  const day =
    options.day ??
    (import.meta.env.DEV || import.meta.env.VITE_ELEMENTS === "1" ? dayFromAddress() : "normal");
  const firstDay = day === "first" || day === "firstdone";
  /** What a word was before "I know it", for its Undo. */
  const undos = new Map<number, { key: string; before: LexEntry }>();
  const rememberUndo = (key: string, before: LexEntry) => {
    const noteId = undos.size + 1;
    undos.set(noteId, { key, before });
    return { noteId };
  };
  const putBack = (id: number): boolean => {
    const back = undos.get(id);
    const e = back && lexicon.get(back.key);
    if (!e) return false;
    delete e.planLabel;
    Object.assign(e, back.before);
    return true;
  };
  const suggestions = new Map((options.suggestions ?? []).map((s) => [s.key, s]));
  const bySurface = new Map<string, string>();
  for (const [surface, key, pos, gloss, state, pKnown, planLabel, article] of SPECS) {
    const demo = DEMO_ANKI[key];
    const inDeck = state === "known" || state === "learning" || demo?.status === "new";
    const entry: LexEntry = {
      key,
      pos,
      gloss,
      state,
      pKnown,
      decks: demo?.deck ? [demo.deck] : inDeck || demo ? [DECK] : [],
      inAnki: inDeck || demo !== undefined,
      lookups: 0,
      anki: {
        status: inDeck ? "review" : "absent",
        ...(inDeck
          ? {
              detail:
                state === "known" ? "In review · due in 41 days" : "In review · due in 6 days",
            }
          : {}),
        prioritized: false,
        markedKnown: false,
        ...demo,
      },
      ankiState: { state, pKnown },
      overridden: false,
    };
    if (planLabel) entry.planLabel = planLabel;
    if (article) entry.article = article;
    const name = full ? DEMO_NAMES[key] : undefined;
    if (name) [entry.key, entry.gloss] = name;
    lexicon.set(entry.key, entry);
    bySurface.set(surface, entry.key);
  }
  for (let i = 1; i <= (options.moreWords ?? 0); i++) {
    const key = `woord${String(i).padStart(5, "0")}`;
    // One in seven has a meaning of several lines on a phone.
    const gloss = `word ${i}${i % 7 ? "" : ", with a meaning that is a good deal longer than one line of a phone"}`;
    lexicon.set(key, {
      key,
      pos: "NOUN",
      gloss,
      state: "learning",
      pKnown: 0.4,
      decks: [DECK],
      inAnki: true,
      lookups: 0,
      anki: { status: "review", prioritized: false, markedKnown: false },
      ankiState: { state: "learning", pKnown: 0.4 },
      overridden: false,
    });
  }

  /** Find or lazily create the entry for a surface (function words are known). */
  const ensure = (surface: string, imported = false): { key: string; pos: string } => {
    const s = surface.toLowerCase();
    const existing = bySurface.get(s);
    if (existing) return { key: existing, pos: lexicon.get(existing)?.pos ?? "X" };
    const name = full ? DEMO_NAMES[s] : undefined;
    const key = name?.[0] ?? (full ? (DEMO_FORMS[s] ?? s) : s);
    const had = lexicon.get(key);
    if (had) {
      bySurface.set(s, key);
      return { key, pos: had.pos };
    }
    const meant = !full ? undefined : name ? { gloss: name[1], pos: "PROPN" } : demoMeaning(key);
    const pos = meant?.pos ?? "X";
    const unknownWord = (full && firstDay) || (imported && s.length > 5);
    lexicon.set(key, {
      key,
      pos,
      gloss: meant?.gloss ?? "",
      ...(meant && "article" in meant && meant.article ? { article: meant.article } : {}),
      state: unknownWord ? "unknown" : "known",
      pKnown: unknownWord ? 0 : 0.96,
      ...(unknownWord ? { planLabel: "new" as const } : {}),
      decks: unknownWord ? [] : [DECK],
      inAnki: !unknownWord,
      lookups: 0,
      anki: unknownWord
        ? { status: "absent", prioritized: false, markedKnown: false }
        : {
            status: "review",
            detail: "In review · due in 41 days",
            prioritized: false,
            markedKnown: false,
          },
      ankiState: { state: unknownWord ? "unknown" : "known", pKnown: unknownWord ? 0 : 0.96 },
      overridden: false,
    });
    if (name) Object.assign(lexicon.get(key)!, { state: "ignored", pKnown: 1 });
    bySurface.set(s, key);
    return { key, pos };
  };

  /** The words of the news and stories too, and then the rest of the person's words. */
  function fillDemoWords() {
    const later = [
      ...MOCK_DAYS.flatMap((d) => [...d.news, ...d.stories]),
      { content: IMPORT_SAMPLE },
    ];
    // The news is nearly all known: only its longest words are new, as Today says.
    const news = new Set<string>(MOCK_DAYS.flatMap((d) => d.news.map((n) => n.content)));
    for (const { content } of later)
      tokenize(content, (s) => ensure(s, !news.has(content) || s.length > 9), []);
    const card = (key: string, pos: string, state: "known" | "learning"): LexEntry => {
      const pKnown = state === "known" ? 0.95 : 0.5;
      const due = state === "known" ? 41 : 6;
      return {
        key,
        pos,
        gloss: "",
        state,
        pKnown,
        decks: [DECK],
        inAnki: true,
        lookups: 0,
        anki: {
          status: "review",
          detail: `In review · due in ${due} days`,
          prioritized: false,
          markedKnown: false,
        },
        ankiState: { state, pKnown },
        overridden: false,
      };
    };
    if (firstDay) {
      for (const e of lexicon.values()) {
        if (e.state === "ignored") continue;
        Object.assign(e, { state: "unknown", pKnown: 0, decks: [], inAnki: false });
        e.anki = { status: "absent", prioritized: false, markedKnown: false };
        e.ankiState = { state: "unknown", pKnown: 0 };
      }
      return;
    }
    // `?many=` is a long list of its own, for the browser tests of the list.
    if (options.moreWords) return;
    // The words of the four cards are being learned.
    for (const key of ["fiets", "gezellig", "lopen", "afspraak"]) {
      const meant = demoMeaning(key)!;
      lexicon.set(key, {
        ...card(key, meant.pos, "learning"),
        gloss: meant.gloss,
        ...(meant.article ? { article: meant.article } : {}),
      });
      if (!bySurface.has(key)) bySurface.set(key, key);
    }
    for (const { key, state } of demoFill(lexicon)) {
      const meant = demoMeaning(key)!;
      lexicon.set(key, {
        ...card(key, meant.pos, state),
        gloss: meant.gloss,
        ...(meant.article ? { article: meant.article } : {}),
      });
      if (!bySurface.has(key)) bySurface.set(key, key);
    }
  }

  const texts = new Map<string, StoredText>();
  const lastSegments = new Map<string, number>();
  /** Pages read before seen ranges (the demo's), which finish a text as they used to. */
  const legacySegments = new Map<string, number>();
  /** The ranges of each text seen for 2 s (recordSeen). */
  const seen = new Map<string, SeenRange[]>();
  /** Texts with pages recorded by this app, which records seen ranges. */
  const ranged = new Set<string>();
  /** The pages this app recorded as read (not passed unseen), by text. */
  const readSegs = new Map<string, Set<number>>();
  /** The pages counted as read: the demo's pages read before seen ranges, and the app's. */
  const readPages = (id: string) => {
    const pages = new Set(readSegs.get(id));
    for (let k = 0; k < (legacySegments.get(id) ?? 0); k++) pages.add(k);
    return [...pages].sort((a, b) => a - b);
  };
  /** What the database says about reading a text: its pages, and when it was finished. */
  const readFields = (t: StoredText) => {
    const ranges = seen.get(t.id) ?? [];
    const legacy = legacySegments.get(t.id);
    // Pages read before seen ranges count as a seen start, as in the live services.
    const prefix = legacy && ranges.length ? buildPlans(t)[legacy - 1]?.segment.charEnd : 0;
    const { share, finishedAt: done } = withReadPrefix(ranges, prefix ?? 0, t.content.length);
    return {
      lastSegment: lastSegments.get(t.id) ?? 0,
      ...(done !== null ? { finishedAt: done } : {}),
      ...(legacy ? { legacySegment: legacy } : {}),
      ...(ranges.length ? { seenShare: share } : {}),
      ...(ranged.has(t.id) ? { rangesRecorded: true as const } : {}),
    };
  };
  /** The reader's place inside a page (savePlace), until that page or a later one is finished. */
  const places = new Map<string, { segment: number; char: number }>();
  /** Highlights and bookmarks, by id, in memory only. */
  const marks = new Map<string, Annotation>();
  let markCount = 0;
  let created = Date.now() - 86_400_000 * SAMPLE_TEXTS.length;
  // The demo's first day is a new learner's: no text yet, so Today offers the first story.
  const noTexts = full && firstDay;
  for (const t of noTexts ? [] : SAMPLE_TEXTS) {
    const tokens = tokenize(t.content, (s) => ensure(s), t.particles);
    applySampleMorph(t.id, tokens);
    texts.set(t.id, {
      id: t.id,
      title: t.title,
      lang: "nl",
      sourceKind: t.sourceKind,
      createdAt: (created += 86_400_000),
      wordCount: tokens.filter((x) => x.is_word && !x.is_num).length,
      analyzed: true,
      lastSegment: 0,
      content: t.content,
      tokens,
    });
  }

  // Words looked up per text, seeded for ?demo.
  const lookedUp = new Map<string, Set<string>>([["t-utrecht", new Set(["meenemen", "reis"])]]);

  const settings: Settings = {
    ankiUrl: "http://127.0.0.1:8765",
    nlpUrl: "http://127.0.0.1:8000",
    lang: "nl",
    targetDeck: "Vuurtoren::Reading",
    theme: "system",
    help: 0.25,
    newWords: "auto",
    glossClozes: false,
    grammarMarks: true,
    reviewWeek: [1, 1, 1, 1, 1, 1, 1],
    newWordsPerDay: 10,
    minutesPerDay: 20,
    lessonSize: 10,
    mixRounds: false,
    daysInARow: true,
    voice: "female",
    autoplayWord: true,
    autoplaySentence: true,
    audioRate: 1,
    translationSource: "offline",
  };
  let staircase: StaircaseState = { targetCoverage: 0.98, newWordBudget: 3 };
  let lastSync: number | null = options.synced ? Date.now() - 60 * 60 * 1000 : null;
  let nextNoteId = 1_700_000_000_000;

  const entryFor = (tok: AnalyzedToken, tokens: AnalyzedToken[]): LexEntry | undefined => {
    const base = tok.particle_of != null ? (tokens[tok.particle_of] ?? tok) : tok;
    return lexicon.get(base.lemma);
  };

  const labelOf = (e: LexEntry): TokenLabel => {
    if (e.state === "ignored") return "ignored";
    if (e.planLabel === "cloze") return "cloze";
    if (e.state === "known") return "known";
    return e.planLabel ?? (e.state === "learning" ? "learning" : "new");
  };

  const buildPlans = (text: StoredText): SegmentPlan[] => {
    const tokens = text.tokens ?? [];
    const ranges: [number, number][] = [];
    let from = 0;
    for (const m of text.content.matchAll(/\n[ \t]*\n/g)) {
      ranges.push([from, m.index]);
      from = m.index + m[0].length;
    }
    ranges.push([from, text.content.length]);
    return ranges.map(([charStart, charEnd], index) => {
      const inRange = tokens.filter((t) => t.start >= charStart && t.end <= charEnd);
      // The new-word budget: only the first N distinct words to introduce keep their amber
      // treatment on this page; the rest fall back to a plain translated word.
      const budget = settings.newWords === "auto" ? staircase.newWordBudget : settings.newWords;
      const introduced = new Set<string>();
      const planned: PlannedToken[] = inRange.map((t) => {
        const e = t.is_word ? entryFor(t, tokens) : undefined;
        if (!e || t.is_num) {
          return {
            i: t.i,
            label: t.is_word ? "ignored" : "nonword",
            key: null,
            pKnown: t.is_word ? 1 : 0,
          };
        }
        let label = labelOf(e);
        if (label === "introduce") {
          if (introduced.has(e.key) || introduced.size < budget) introduced.add(e.key);
          else label = "gloss";
        }
        return {
          i: t.i,
          label,
          key: e.key,
          pKnown: e.state === "ignored" ? 1 : e.pKnown,
        };
      });
      const counted = planned.filter((p) => p.label !== "ignored" && p.label !== "nonword");
      const coverage = counted.length
        ? counted.reduce((sum, p) => sum + p.pKnown, 0) / counted.length
        : 1;
      const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
      return {
        segment: {
          index,
          tokenStart: inRange[0]?.i ?? 0,
          tokenEnd: (inRange[inRange.length - 1]?.i ?? -1) + 1,
          charStart,
          charEnd,
        },
        tokens: planned,
        coverage,
        // Like the planner: words not studied yet (learning words are not new).
        newTypes: uniq(
          counted
            .filter((p) => ["new", "introduce", "gloss"].includes(p.label) && p.pKnown < 0.5)
            .map((p) => p.key),
        ),
        introduce: uniq(planned.filter((p) => p.label === "introduce").map((p) => p.key)),
        gloss: uniq(planned.filter((p) => p.label === "gloss").map((p) => p.key)),
        clozes: planned.filter((p) => p.label === "cloze").map((p) => p.i),
      };
    });
  };

  const summaryOf = (): LearnerSummary => {
    const count = (s: WordState) => [...lexicon.values()].filter((e) => e.state === s).length;
    return {
      // The ?demo app has each of its words; the others add the words they do not hold.
      known: (full ? 0 : STATE_COUNT_BASE.known) + count("known"),
      learning: (full ? 0 : STATE_COUNT_BASE.learning) + count("learning"),
      unknown: STATE_COUNT_BASE.unknown + count("unknown"),
      vocabEstimate: 2650,
      lastSync,
      sources: lastSync ? [DECK, "Dutch::Sentences"] : [],
    };
  };

  /** The starter words by key, each at its best rank. */
  const starterRanks = async () => {
    const ranks = new Map<string, StarterWord>();
    for (const w of await loadStarterWords()) {
      const key = starterKey(w);
      if ((ranks.get(key)?.rank ?? Infinity) > w.rank) ranks.set(key, w);
    }
    return ranks;
  };
  /** Starter words looked at that the demo does not have: they come in with an answer. */
  const looked = new Map<string, LexEntry>();
  const starterWord = async (key: string): Promise<LexEntry | undefined> => {
    const w = (await starterRanks()).get(key);
    if (!w) return undefined;
    const entry: LexEntry = {
      key,
      pos: w.pos,
      gloss: w.gloss,
      state: "unknown",
      pKnown: 0,
      decks: [],
      inAnki: false,
      lookups: 0,
      anki: { status: "absent", prioritized: false, markedKnown: false },
      ankiState: { state: "unknown", pKnown: 0 },
      overridden: false,
      ...(w.article ? { article: w.article } : {}),
    };
    looked.set(key, entry);
    return entry;
  };
  const held = (key: string): LexEntry | undefined => {
    const e = lexicon.get(key) ?? looked.get(key);
    if (e) lexicon.set(key, e);
    return e;
  };

  const infoOf = (e: LexEntry): WordInfo => ({
    key: e.key,
    state: e.state,
    pKnown: e.pKnown,
    source: e.decks.includes(DECK) ? "anki" : "app",
    ...(e.gloss ? { gloss: e.gloss } : {}),
    ...(e.article ? { article: e.article } : {}),
    decks: e.decks,
    lookups: e.lookups,
    noteIds: e.anki.status === "absent" ? [] : [1],
  });

  const listItem = (t: StoredText): TextListItem => {
    const plans = buildPlans(t);
    const { coverage, newTypes } = textDifficulty(plans);
    const { content, tokens: _t, ...summary } = t;
    void _t;
    return {
      ...summary,
      ...coverArtworkFor(summary, content),
      ...readFields(t),
      coverage,
      newTypes,
      pages: plans.length,
    };
  };

  /** The inspector entry of one occurrence of a word (shared by inspect and textWords). */
  const entryOf = (
    t: StoredText,
    tokens: AnalyzedToken[],
    tok: Pick<AnalyzedToken, "i" | "start" | "end" | "sent">,
    e: LexEntry,
  ): InspectorEntry => {
    const sentToks = tokens.filter((x) => x.sent === tok.sent);
    const first = sentToks[0]?.start ?? 0;
    const last = sentToks[sentToks.length - 1]?.end ?? t.content.length;
    return {
      textId: t.id,
      tokenIndex: tok.i,
      surface: t.content.slice(tok.start, tok.end),
      lemma: e.key,
      key: e.key,
      label: labelOf(e),
      state: e.state,
      pKnown: e.pKnown,
      pos: e.pos,
      ...(e.article ? { article: e.article } : {}),
      glosses: e.gloss ? [e.gloss] : [],
      decks: e.decks,
      inAnki: e.inAnki,
      anki: {
        status: e.anki.status,
        ...(e.anki.detail ? { detail: e.anki.detail } : {}),
        ...(e.anki.deck ? { deck: e.anki.deck } : {}),
        noteIds: e.anki.status === "absent" ? [] : [1],
        cardIds: e.anki.status === "absent" ? [] : [10],
        prioritized: e.anki.prioritized,
        markedKnown: e.anki.markedKnown,
        overridden: e.overridden,
        ...(options.native ? { native: true } : {}),
        ...(e.anki.knownByYou ? { knownByYou: true } : {}),
        // Demo: a short history for words being studied.
        ...(options.native && (e.anki.status === "learning" || e.anki.status === "review")
          ? {
              reviews: [
                { at: Date.now() - 2 * 86_400_000, rating: 3 as const, interval: "9d" },
                { at: Date.now() - 6 * 86_400_000, rating: 1 as const, interval: "10m" },
                { at: Date.now() - 9 * 86_400_000, rating: 3 as const, interval: "3d" },
              ],
            }
          : {}),
      },
      sentence: t.content.slice(first, last),
      sentenceHighlight: [tok.start - first, tok.end - first],
    };
  };

  const addText = (
    title: string,
    content: string,
    kind: StoredText["sourceKind"],
    ref?: string,
    fixedId?: string,
  ): string => {
    const id = fixedId ?? `t-${Date.now().toString(36)}-${texts.size}`;
    const tokens = tokenize(content, (s) => ensure(s, true), []);
    texts.set(id, {
      id,
      title,
      lang: "nl",
      sourceKind: kind,
      ...(ref ? { sourceRef: ref } : {}),
      createdAt: Date.now(),
      wordCount: tokens.filter((x) => x.is_word && !x.is_num).length,
      analyzed: true,
      lastSegment: 0,
      content,
      tokens,
    });
    return id;
  };

  const practice = createMockPractice(wait);
  const library = createMockLibrary(wait, {
    texts,
    addText,
    lastSegments,
    legacySegments,
    demo: full && !noTexts,
  });
  if (full && !noTexts) {
    for (const h of HEADING_TEXTS) {
      addText(h.title, h.content, "paste", undefined, h.id);
      if (h.outline) texts.set(h.id, { ...texts.get(h.id)!, outline: h.outline });
    }
  }
  if (full) fillDemoWords();
  /** What was done in this demo session, for the Home week strip. */
  const sessionActivity: ActivityEntry[] = [];
  const ai = createMockAI(wait, { saveText: (title, content) => addText(title, content, "ai") });
  const profile = createMockProfile(wait, options.native ? "native" : "connected");
  const demoCards = full || options.day || day !== "normal" ? demoDayCards() : undefined;
  const { todayWords, dayCards, knowCard, ...native } = createMockNative(
    wait,
    {
      current: profile.current,
      save: (p) => profile.services.saveLanguageProfile(p),
    },
    undefined,
    demoCards,
    demoCards && (() => openCards()),
    demoCards && (() => doneCards()),
  );
  /** The flashcards of the demo's day: words that are being learned, and new ones. */
  function demoDayCards(): DemoCards {
    const { due, fresh, done, laterDue, laterFresh } = cardsOfDay(day);
    const starter = ([key, , gloss]: Word): StarterWord => ({
      rank: 0,
      word: key,
      pos: "",
      ...DEMO_STARTER.get(key),
      gloss,
    });
    const later = new Set([...laterDue, ...laterFresh].map(([key]) => key));
    const isDue = (key: string) => !full || lexicon.get(key)?.state === "learning";
    const isNew = (key: string) =>
      !["known", "learning"].includes(lexicon.get(key)?.state ?? "unknown");
    const words = [...DEMO_STARTER.values()].filter((w) => w.sentence && !later.has(starterKey(w)));
    const dueWords = words.filter((w) => isDue(starterKey(w))).slice(0, due);
    const taken = new Set(dueWords.map(starterKey));
    const firstDays = DEMO_FIRST_WORDS.map((key) => DEMO_STARTER.get(key)!);
    return {
      due: dueWords,
      fresh: (firstDay
        ? firstDays
        : words.filter(
            (w) =>
              ["noun", "verb", "adj"].includes(w.pos.toLowerCase()) &&
              isNew(starterKey(w)) &&
              !taken.has(starterKey(w)),
          )
      ).slice(0, fresh),
      done,
      laterDue: laterDue.map(starter),
      laterFresh: laterFresh.map(starter),
    };
  }
  const grammar = createMockGrammar(
    wait,
    () => [...texts.values()],
    (lemma) => lexicon.get(lemma)?.article,
  );

  const isNewWord = (surface: string) =>
    full
      ? lexicon.get(bySurface.get(surface) ?? surface)?.state !== "learning" &&
        lexicon.get(bySurface.get(surface) ?? surface)?.state !== "known"
      : !bySurface.has(surface);

  /** The share of a demo item's words that are known, as its page counts them once opened. */
  const knownOf = (content: string): number => {
    const tokens = tokenize(content, (s) => ensure(s, true), []);
    const item: StoredText = {
      ...{ id: "shelf", title: "", lang: "nl", sourceKind: "paste", createdAt: 0 },
      ...{ wordCount: 0, analyzed: true, lastSegment: 0, content, tokens },
    };
    return textDifficulty(buildPlans(item)).coverage;
  };

  /** Today's shelf: the demo's story and news of today. */
  const demoShelf = (): ShelfEntry[] => {
    const date = mockDate(0);
    const { stories, news } = MOCK_DAYS[0]!;
    const story = stories[0]!;
    const entry = (
      kind: ShelfEntry["kind"],
      slug: string,
      title: string,
      rest: Pick<ShelfEntry, "words" | "known" | "sources">,
    ): ShelfEntry => ({
      kind,
      date,
      slug,
      title,
      level: "A2",
      minutes: 1,
      ...coverArtworkFor(
        {
          id: newsTextId("nl", date, slug),
          title,
          sourceKind: "paste",
          sourceRef: newsRef(date, slug),
        },
        [...stories, ...news].find((n) => n.title === title)!.content,
      ),
      opened: [...texts.values()].some((t) => t.sourceRef === newsRef(date, slug)),
      ...rest,
    });
    return [
      entry("story", storySlug(date, story.level), story.title, {
        words: 90,
        known: full ? knownOf(story.content) : 0.96,
        sources: [],
      }),
      ...news.map((n) =>
        entry("news", n.slug, n.title, {
          words: n.content.match(/\p{L}+/gu)!.length,
          known: full ? knownOf(n.content) : 0.93,
          sources: n.sources.map((s) => s.name),
        }),
      ),
    ];
  };

  /** A calm, plausible week (nothing yesterday), plus what was done in this session. */
  const demoActivity = (now: number, days: number): ActivityEntry[] => {
    const day = 86_400_000;
    const plan = [
      [2, 12, 3, 18],
      [1, 0, 0, 0],
      [0, 0, 0, 9],
      [3, 20, 5, 24],
      [1, 8, 2, 15],
      [0, 0, 0, 0],
    ];
    const entries: ActivityEntry[] = [];
    plan.forEach(([pages, exercises, added, reviews], k) => {
      const at = now - (plan.length - k) * day;
      for (let i = 0; i < pages!; i++) entries.push({ kind: "page", at });
      for (let i = 0; i < exercises!; i++) entries.push({ kind: "exercise", at });
      for (let i = 0; i < added!; i++) entries.push({ kind: "added", at });
      // Native reviews only where Vuurtoren holds the cards.
      if (options.native) for (let i = 0; i < reviews!; i++) entries.push({ kind: "review", at });
    });
    // Earlier weeks (Progress): a few pages on most days.
    for (let k = plan.length + 1; k < days; k++) {
      const pages = (k * 7) % 5 === 0 ? 0 : (k % 3) + (k < 40 ? 1 : 0);
      for (let i = 0; i < pages; i++) entries.push({ kind: "page", at: now - k * day });
    }
    return [...entries, ...sessionActivity];
  };
  /** The first cards of the known words: a steady climb to today's count. */
  const demoFirstCards = (now: number, weeks: number): (number | null)[] => {
    const known = summaryOf().known;
    const day = 86_400_000;
    return Array.from({ length: known }, (_, i) =>
      i < known * 0.7 ? null : now - Math.round(((known - i) / (known * 0.3)) * weeks * 7) * day,
    );
  };

  if (options.demoLibrary && !firstDay) {
    // Progress's shelf: one demo text read to its end and one opened, which is the mock's text in
    // Continue reading. That one has three pages, and the first is read.
    const fiets = [...texts.values()].find((t) => t.title === "De verloren fiets")!;
    for (const [id, share] of [
      ["t-strand", 1],
      [fiets.id, 1 / 3],
    ] as const) {
      const end = Math.round(texts.get(id)!.content.length * share);
      seen.set(id, [{ textId: id, start: 0, end, at: Date.now() - 86_400_000 }]);
      ranged.add(id);
      lastSegments.set(id, 1);
    }
  }
  const { openCards, doneCards, ...demoToday } = createMockToday(wait, {
    profile: profile.current,
    // From a practice store of its own: what was answered today leaves the next lesson whole.
    lesson: () => createMockPractice(wait).startPractice({}),
    answer: practice.answerExercise,
    shelf: demoShelf,
    daysInARow: () => settings.daysInARow,
    mixRounds: () => settings.mixRounds,
    cards: dayCards,
    freshKeys: demoCards?.fresh.map(starterKey),
    day,
  });
  const services: AppServices = {
    ...profile.services,
    ...native,
    ...practice,
    async startPractice(opts = {}) {
      const asked = await practice.startPractice(opts);
      if (!full || !opts.keys || opts.atRung) return asked;
      return slipExercises(opts.keys, asked) ?? asked;
    },
    ...demoToday,
    // The texts read to their end here, as the live services tell them.
    async finishedTexts() {
      await wait();
      return [...texts.values()]
        .flatMap((t) => {
          const at = readFields(t).finishedAt;
          return at === undefined
            ? []
            : [{ textId: t.id, level: null, words: listItem(t).wordCount, at }];
        })
        .sort((a, b) => a.at - b.at);
    },
    ...createMockRoute(wait, {
      wordsGoal: () => services.wordsGoal(),
      first: day === "first" || day === "firstdone",
      shown:
        import.meta.env.DEV || import.meta.env.VITE_ELEMENTS === "1"
          ? (new URLSearchParams(globalThis.location?.search).get("route") as MockRouteState | null)
          : null,
    }),
    ...createMockCourses({ latencyMs: latency }),
    ...ai,
    ...createMockExam(wait, options.synced ? demoAttempts() : []),
    ...createMockSync(wait),
    ...grammar,
    ...library,
    async grammarScores() {
      const scores = await grammar.grammarScores();
      if (!options.demoLibrary) return scores;
      if (firstDay) return {};
      // As the demo's route says: 9 of A2's topics mastered, 6 in progress and 2 not practiced.
      const good = scores["separable-verbs"]!;
      const half = scores["inversion"]!;
      // Practice's three topics are among the six, with Practice's numbers.
      const practice = new Map(
        DEMO_TOPICS.map(([id, right, of]) => [id as string, grammar.scored(right, of, 1)]),
      );
      const all = practicableTopics("A2");
      const topics = [
        ...all.filter((t) => !practice.has(t)).slice(0, 9),
        ...practice.keys(),
        ...all.filter((t) => !practice.has(t)).slice(9),
      ];
      const kept = Object.entries(scores).filter(([t]) => !topics.includes(t));
      return Object.fromEntries([
        ...kept,
        ...topics
          .slice(0, 15)
          .map((t, i) => [t, practice.get(t) ?? (i < 9 ? good : half)] as const),
      ]);
    },
    async listTexts() {
      await wait();
      return [...texts.values()].sort((a, b) => b.createdAt - a.createdAt).map(listItem);
    },

    async storyShelf() {
      await wait();
      // The demo learner: the lexicon's words, and every very common word counts as known.
      const model: LearnerModel = new Map(
        [...lexicon.values()].map((e) => [e.key, { state: e.state, pKnown: e.pKnown }]),
      );
      // The demo's learner is at A2, as Today says, unless a level was said on this device.
      if (options.demoLibrary && !firstDay) setProfileStart(startLevelHere() ? null : "A2");
      const list = await loadStories();
      for (const s of list) {
        for (const t of s.tokens) {
          if (t.is_word && t.zipf >= 5.5 && !model.has(t.lemma)) {
            model.set(t.lemma, { state: "known", pKnown: 1 });
          }
        }
      }
      return storyCovers(list, model, [...texts.values()]);
    },

    async openStory(slug) {
      await wait();
      const had = [...texts.values()].find((t) => storySlugOf(t.sourceRef) === slug);
      if (had) return had.id;
      const story = (await loadStories()).find((s) => s.slug === slug);
      if (!story) throw new Error(`There is no story "${slug}".`);
      // The story's own lemmas say which word each form is.
      if (full)
        for (const t of story.tokens) {
          const s = story.content.slice(t.start, t.end).toLowerCase();
          const lemma = t.lemma.toLowerCase();
          if (!bySurface.has(s) && lexicon.has(lemma)) bySurface.set(s, lemma);
        }
      const id = addText(story.title, story.content, "paste", storyRef(slug));
      const t = texts.get(id);
      if (t) t.level = story.level;
      return id;
    },

    async newsShelf() {
      await wait();
      if (!readPrefs().daily || profile.current().lang !== "nl") return [];
      const card = (
        date: string,
        n: { slug: string; title: string; summary: string; content: string },
        level: DailyCard["level"],
        sources: string[],
      ): DailyCard => {
        const words = n.content.match(/\p{L}+/gu) ?? [];
        const fresh = new Set(words.map((w) => w.toLowerCase()).filter(isNewWord));
        return {
          date,
          slug: n.slug,
          title: n.title,
          summary: n.summary,
          words: words.length,
          level,
          sources,
          opened: [...texts.values()].some((t) => t.sourceRef === newsRef(date, n.slug)),
          newWords: fresh.size,
          // The cover its text gets once opened (openNews keeps the live text id).
          ...coverArtworkFor(
            {
              id: newsTextId("nl", date, n.slug),
              title: n.title,
              sourceKind: "paste",
              sourceRef: newsRef(date, n.slug),
            },
            n.content,
          ),
        };
      };
      return MOCK_DAYS.map((d) => {
        const date = mockDate(d.ago);
        return {
          date,
          news: d.news.map((n) =>
            card(
              date,
              n,
              "A2",
              n.sources.map((src) => src.name),
            ),
          ),
          stories: d.stories.map((s) =>
            card(date, { ...s, slug: storySlug(date, s.level) }, s.level, []),
          ),
        };
      });
    },

    async openNews(date, slug) {
      await wait();
      const ref = newsRef(date, slug);
      const had = [...texts.values()].find((t) => t.sourceRef === ref);
      if (had) return had.id;
      const { story, news } = mockItem(date, slug);
      const item = story ?? news;
      if (!item) throw new Error(`There is no news item "${slug}" on ${date}.`);
      const id = addText(item.title, item.content, "paste", ref, newsTextId("nl", date, slug));
      const t = texts.get(id);
      if (t) {
        t.level = story?.level ?? "A2";
        const kind = story ? "story" : "news";
        t.credit = JSON.stringify({ kind, date, sources: news?.sources ?? [] });
      }
      return id;
    },

    async newsItem(ref) {
      await wait();
      const news = newsRefOf(ref);
      if (!news) return null;
      const opened = [...texts.values()].find((t) => t.sourceRef === ref);
      const stored = readNewsCredit(opened?.credit);
      if (stored) return stored;
      // Not opened yet: the demo's items are always "cached".
      const found = mockItem(news.date, news.slug);
      if (found.story) return { kind: "story", date: news.date, sources: [] };
      const item = found.news;
      return item ? { kind: "news", date: news.date, sources: item.sources } : null;
    },

    async getReading(textId): Promise<ReadingView | null> {
      await wait();
      const t = texts.get(textId);
      if (!t) return null;
      return {
        text: {
          ...t,
          ...readFields(t),
          ...(places.has(t.id) ? { place: places.get(t.id)! } : {}),
        },
        tokens: t.tokens ?? [],
        plans: buildPlans(t),
        staircase,
        readPages: readPages(t.id),
      };
    },

    async importText(input: ImportInput, onProgress, opts = {}) {
      onProgress?.("Fetching content");
      await delay(latency * 3);
      let title: string;
      let content: string;
      let kind: StoredText["sourceKind"] = input.kind === "scan" ? "image" : input.kind;
      if (input.kind === "paste" || input.kind === "talk") {
        content = input.content.trim();
        title = input.title?.trim() || content.split(/\s+/).slice(0, 5).join(" ");
      } else if (input.kind === "url") {
        content = IMPORT_SAMPLE;
        try {
          title = new URL(input.url).hostname;
        } catch {
          title = input.url;
        }
      } else {
        onProgress?.(input.kind === "pdf" ? "Extracting text from PDF" : "Reading text from photo");
        await delay(latency * 3);
        content = IMPORT_SAMPLE;
        title = input.title?.trim() || (input.kind === "scan" ? "Scanned pages" : input.file.name);
        if (input.checked) content = input.checked.text;
        else if (opts.review) {
          // The demo has no OCR: show the review with a few typical misreadings.
          const checked = await opts.review(demoOcrReview());
          if (checked === null) throw new ImportCancelledError();
          content = checked.text;
          opts.onChecked?.({ ...checked, title });
        }
        kind = input.kind === "scan" ? "image" : input.kind;
      }
      if (!content) throw new Error("There is no text to import.");
      onProgress?.("Analyzing words");
      await delay(latency * 3);
      if (opts.signal?.aborted) throw new ImportCancelledError();
      const id = addText(
        title,
        content,
        kind,
        input.kind === "paste" || input.kind === "talk" ? input.ref : undefined,
      );
      opts.onSaved?.(id);
      onProgress?.("Planning the reading");
      await delay(latency);
      return id;
    },

    async deleteText(textId) {
      await wait();
      texts.delete(textId);
    },

    async sentencePairs(textId, sentences) {
      await wait();
      const t = texts.get(textId);
      const tokens = t?.tokens ?? [];
      const slug = storySlugOf(t?.sourceRef);
      const story: BundledStory | undefined = slug
        ? (await loadStories()).find((s) => s.slug === slug)
        : undefined;
      const lines = story && t ? storyEnglish(story, t.content, tokens) : new Map<number, string>();
      return sentences.map((sent) => {
        const en = lines.get(sent);
        if (en)
          return {
            sent,
            english: en,
            englishTokens: englishTokens(en),
            pairs: [],
            source: "story" as const,
          };
        return mockSentencePairs(
          t?.content ?? "",
          sent,
          tokens.filter((x) => x.sent === sent),
        );
      });
    },

    async glosses(textId, tokenIndices) {
      await wait();
      const t = texts.get(textId);
      const tokens = t?.tokens ?? [];
      const out: Record<number, { text: string }> = {};
      for (const i of tokenIndices) {
        const tok = tokens[i];
        if (!tok) continue;
        const e = entryFor(tok, tokens) ?? lexicon.get(ensure(tok.text).key);
        if (e?.gloss) out[i] = { text: e.gloss };
      }
      return out;
    },

    async inspect(textId, tokenIndex): Promise<InspectorEntry> {
      await wait();
      const t = texts.get(textId);
      const tokens = t?.tokens ?? [];
      const clicked = tokens[tokenIndex];
      if (!t || !clicked) throw new Error("Unknown token");
      // A detached particle stands for its verb, like in the live services.
      const tok = clicked.particle_of != null ? (tokens[clicked.particle_of] ?? clicked) : clicked;
      const e = entryFor(tok, tokens) ?? lexicon.get(ensure(tok.text).key);
      if (!e) throw new Error("Unknown word");
      return entryOf(t, tokens, tok, e);
    },

    async textWords(textId): Promise<TextWordItem[]> {
      await wait();
      const t = texts.get(textId);
      if (!t) throw new Error("Text not found");
      const tokens = t.tokens ?? [];
      const picked = pickTextWords(
        { tokens, plans: buildPlans(t) },
        lookedUp.get(textId) ?? new Set(),
      );
      return picked.flatMap(({ key, tokenIndex, source }) => {
        const e = lexicon.get(key);
        if (!e) return [];
        const entry = entryOf(t, tokens, tokens[tokenIndex]!, e);
        return [
          {
            key,
            lemma: entry.lemma,
            ...(entry.article ? { article: entry.article } : {}),
            pos: entry.pos,
            glosses: entry.glosses,
            sentence: entry.sentence,
            sentenceHighlight: entry.sentenceHighlight,
            ...particlePlace(tokens, tokenIndex, entry.sentenceHighlight),
            tokenIndex: entry.tokenIndex,
            source,
            entry,
          },
        ];
      });
    },

    async wordsToDecide({ limit } = {}) {
      await wait();
      const keys = new Set<string>();
      for (const t of [...texts.values()].sort((a, b) => b.createdAt - a.createdAt)) {
        const view = { tokens: t.tokens ?? [], plans: buildPlans(t) };
        for (const w of pickTextWords(view, new Set())) keys.add(w.key);
      }
      return [...keys]
        .flatMap((k) => {
          const e = lexicon.get(k);
          return e && e.anki.status === "absent" && e.state !== "ignored" ? [infoOf(e)] : [];
        })
        .slice(0, limit);
    },

    async suggestedWords() {
      return [...suggestions.values()];
    },
    async addSuggestedToAnki(key, opts) {
      const s = suggestions.get(key);
      if (!s) throw new Error("That suggestion is gone.");
      suggestions.delete(key);
      return services.addToAnki(suggestionEntry(await services.inspectWord(key), s), opts);
    },
    async dismissSuggestion(key) {
      suggestions.delete(key);
    },
    async addToAnki(entry, opts) {
      await wait();
      sessionActivity.push({ kind: "added", at: Date.now() });
      const e = held(entry.key);
      const noteId = nextNoteId++;
      if (e) undos.set(noteId, { key: entry.key, before: { ...e, decks: [...e.decks] } });
      const deck = profile.deckFor("reading", opts?.deck);
      if (e) {
        e.inAnki = true;
        e.decks = [...new Set([...e.decks, deck])];
        e.anki = {
          ...e.anki,
          status: "new",
          deck,
          detail: `New card · in ${deck}`,
        };
        e.state = "learning";
        e.pKnown = 0.2;
        e.ankiState = { state: "learning", pKnown: 0.2 };
      }
      return { noteId, deck };
    },

    async removeWord(noteId) {
      await wait();
      return putBack(noteId);
    },

    async learnNext(entry) {
      await wait();
      const e = lexicon.get(entry.key);
      if (!e) throw new Error("Unknown word");
      const { noteId: cardId } = rememberUndo(entry.key, { ...e, decks: [...e.decks] });
      e.anki = {
        ...e.anki,
        status: "new",
        prioritized: true,
        detail: `New card · next in ${e.anki.deck ?? ""}`,
      };
      e.state = "learning";
      e.pKnown = 0.2;
      e.ankiState = { state: "learning", pKnown: 0.2 };
      return {
        deck: e.anki.deck ?? "",
        ...(options.native
          ? { undo: { cards: [{ cardId, position: 0, suspended: false }], after: [] } }
          : {}),
      };
    },

    async undoLearnNext(undo) {
      await wait();
      return undo.cards.every((c) => putBack(c.cardId));
    },

    async markKnown(entry, opts) {
      await wait();
      const deck = profile.deckFor("reading", opts?.deck);
      const e = held(entry.key);
      if (!e) throw new Error("Unknown word");
      const added = e.anki.status === "absent";
      const before = { ...e, decks: [...e.decks] };
      e.state = "known";
      e.pKnown = 0.95;
      // Your own cards get a schedule and no state by hand, as in the live service.
      e.overridden = !options.native;
      e.ankiState = { state: "known", pKnown: 0.95 };
      e.anki = {
        ...e.anki,
        status: "review",
        ...(options.native ? { knownByYou: true } : { markedKnown: true }),
        detail: "In review · due in 28 days",
      };
      if (added) {
        e.inAnki = true;
        e.decks = [...new Set([...e.decks, deck])];
      }
      delete e.planLabel;
      return {
        ...(added ? { addedToDeck: deck } : {}),
        // Vuurtoren's own cards can take "I know it" back.
        ...(options.native ? { undo: rememberUndo(entry.key, before) } : {}),
      };
    },

    async undoKnown(undo) {
      await wait();
      return "noteId" in undo && putBack(undo.noteId);
    },

    // The demo has no answers: a known word counts as Understand.
    async wordRungs() {
      await wait();
      const ranks = await starterRanks();
      return [...lexicon.values()]
        .filter((e) => e.state === "known")
        .map((e) => ({
          key: e.key,
          rank: ranks.get(e.key)?.rank ?? null,
          credit: 1 as const,
          use: false,
          // Progress builds its words to practice from here.
          pKnown: e.pKnown,
        }));
    },

    async creditRung(key) {
      await wait();
      return lexicon.get(key)?.state === "known" ? 1 : 0;
    },

    async resetWordState(key) {
      await wait();
      const e = lexicon.get(key);
      if (!e) return;
      e.state = e.ankiState.state;
      e.pKnown = e.ankiState.pKnown;
      e.overridden = false;
      e.anki = { ...e.anki, markedKnown: false, knownByYou: false };
    },

    async relearnWord(entry) {
      await wait();
      const e = lexicon.get(entry.key);
      if (!e) return;
      e.state = "learning";
      e.pKnown = 0.2;
      e.overridden = false;
      e.anki = { ...e.anki, markedKnown: false, knownByYou: false };
    },

    async setWordState(key, state) {
      await wait();
      const e = held(key);
      if (!e) return;
      e.state = state;
      e.overridden = true;
      e.pKnown = state === "known" ? 0.95 : state === "ignored" ? 1 : e.pKnown;
      delete e.planLabel;
    },

    async recordLookup(textId, key) {
      lookedUp.set(textId, (lookedUp.get(textId) ?? new Set()).add(key));
      const e = lexicon.get(key);
      if (e) e.lookups += 1;
    },

    async recordClozeAnswer() {
      // The demo keeps no per-word evidence.
    },

    async savePlace(textId, segment, char) {
      places.set(textId, { segment, char });
    },

    async annotations(textId) {
      return [...marks.values()]
        .filter((m) => m.textId === textId)
        .sort((x, y) => x.start - y.start || x.createdAt - y.createdAt);
    },

    async addAnnotation(a) {
      const annId = `mark-${++markCount}`;
      marks.set(annId, { ...a, annId, createdAt: Date.now() });
      return annId;
    },

    async restoreAnnotation(a) {
      marks.set(a.annId, { ...a });
    },

    async setAnnotationNote(annId, note) {
      const m = marks.get(annId);
      if (!m) return;
      const next: Annotation = { ...m };
      if (note) next.note = note;
      else delete next.note;
      marks.set(annId, next);
    },

    async setAnnotationColor(annId, color) {
      const m = marks.get(annId);
      if (m) marks.set(annId, { ...m, color });
    },

    async removeAnnotation(annId) {
      marks.delete(annId);
    },

    async markNotRead(textId) {
      places.delete(textId);
      lastSegments.delete(textId);
      legacySegments.delete(textId);
      seen.delete(textId);
      ranged.delete(textId);
      readSegs.delete(textId);
    },

    async recordSeen(textId, start, end, at) {
      await wait();
      seen.set(textId, [...(seen.get(textId) ?? []), { textId, start, end, at }]);
    },

    async seenRanges(textId) {
      await wait();
      return [...(seen.get(textId) ?? [])].sort((a, b) => a.at - b.at);
    },

    async finishSegment(textId, segment, outcome) {
      await wait();
      // As in the database: a page before the place leaves the place.
      if ((places.get(textId)?.segment ?? 0) <= segment) places.delete(textId);
      // Same semantic as the database projection: the NEXT segment to read.
      lastSegments.set(textId, Math.max(lastSegments.get(textId) ?? 0, segment + 1));
      ranged.add(textId);
      // Passed without being seen: the place moves on, nothing was read.
      if (outcome.seen === false) return staircase;
      readSegs.set(textId, (readSegs.get(textId) ?? new Set()).add(segment));
      sessionActivity.push({ kind: "page", at: Date.now() });
      // The app's own rule; the mock's planner still ignores the blank cut.
      staircase = updateStaircase(staircase, outcome);
      return staircase;
    },

    async getSettings() {
      await wait();
      return { ...settings };
    },

    async saveSettings(patch) {
      await wait();
      Object.assign(settings, patch);
    },

    async ankiStatus(): Promise<AnkiStatus> {
      await delay(latency * 4);
      return { connected: true, state: "connected", version: 6 };
    },

    audioClip: mockAudioClip,

    async ocrAvailable() {
      return true;
    },

    async readsPhotoPages() {
      return true;
    },

    async scanNote() {
      return null;
    },

    async computerState() {
      return null;
    },

    async languageHealth() {
      try {
        const health = await new NlpClient({ url: "/nlp", timeoutMs: 8000 }).health();
        return { where: "here" as const, url: "/nlp", health: health as NlpHealth };
      } catch (e) {
        return {
          where: "here" as const,
          url: "/nlp",
          error: e instanceof Error ? e.message : String(e),
        };
      }
    },

    async connectAnki() {
      await delay(latency * 4);
      return { denied: false, status: { connected: true, state: "connected", version: 6 } };
    },

    async syncAnki(onProgress) {
      onProgress?.("Reading decks");
      await delay(latency * 4);
      onProgress?.("Matching words to your texts");
      await delay(latency * 4);
      lastSync = Date.now();
      return summaryOf();
    },

    async learnerSummary() {
      await wait();
      // On the demo's first day no card is known yet.
      if (options.demoLibrary && firstDay) return { ...summaryOf(), known: 0, learning: 0 };
      return summaryOf();
    },

    async activity(days = 7) {
      await wait();
      const now = Date.now();
      return groupActivity(demoActivity(now, days), now, days);
    },

    async activityWeeks(weeks = CHART_WEEKS) {
      await wait();
      const now = Date.now();
      // The mock's weeks. This week so far goes by the days that counted on Today: every day
      // since Monday, without the free day five days ago, and what this session added.
      const since = mondayFirst(new Date(studyDayStart(now)).getDay());
      const days = firstDay ? 0 : since - (since >= 5 ? 1 : 0);
      const session = weeksFromMonday(groupStudyDays(sessionActivity, now, weeks * 7), now, weeks);
      return session.map((w, i) => {
        const past = i < session.length - 1;
        const of = (kind: "reviews" | "exercises" | "pages") => {
          const { each, today } =
            DEMO_WEEKS[kind === "exercises" && !options.native ? "ankiExercises" : kind];
          if (firstDay) return w[kind];
          return w[kind] + (past ? each.at(i - session.length + 1)! : days * today);
        };
        return { ...w, reviews: of("reviews"), exercises: of("exercises"), pages: of("pages") };
      });
    },

    async knownOverTime(weeks = 12) {
      await wait();
      const now = Date.now();
      return knownByWeek(demoFirstCards(now, weeks), now, weeks);
    },

    async addedOverTime(weeks = CHART_WEEKS) {
      await wait();
      const now = Date.now();
      const points = addedAndKnown(demoFirstCards(now, weeks), now, weeks);
      return points.map((p, i) => ({ ...p, known: DEMO_KNOWN.at(i - points.length) ?? 0 }));
    },

    async wordSkills() {
      if (!wordsHere(await profile.current())) return null;
      // The mock's numbers, as the plate has them: the small demo lexicon can't count them.
      const first = day === "first" || day === "firstdone";
      const use = (await services.aiStatus()).configured ? 0 : null;
      if (first)
        return {
          understand: 0,
          build: 0,
          write: 0,
          use,
          total: 0,
          week: { understand: 0, build: 0, write: 0 },
        };
      return {
        understand: 2104,
        build: 904,
        write: 236,
        use,
        total: 2435,
        week: { understand: 14, build: 9, write: 3 },
      };
    },

    async inspectWord(key: string): Promise<InspectorEntry> {
      await wait();
      const e = lexicon.get(key) ?? (await starterWord(key));
      if (!e) throw new Error("Unknown word");
      for (const t of texts.values()) {
        const tokens = t.tokens ?? [];
        // Only looks: a token that is no word yet (a number) must not become one here.
        const tok = tokens.find((x) => x.is_word && bySurface.get(x.text.toLowerCase()) === e.key);
        if (tok) return entryOf(t, tokens, tok, e);
      }
      const empty = {
        id: "",
        title: "",
        lang: "nl",
        sourceKind: "paste",
        createdAt: 0,
        wordCount: 0,
        analyzed: true,
        lastSegment: 0,
        content: "",
        tokens: [],
      } satisfies StoredText;
      const fake = { i: -1, start: 0, end: 0, sent: -1 };
      return { ...entryOf(empty, [], fake, e), surface: key, tokenIndex: -1 };
    },

    async inspectForm(form: string, sentence?: string): Promise<InspectorEntry> {
      const { key } = ensure(form, true);
      const entry = await this.inspectWord(key);
      if (!sentence) return { ...entry, surface: form };
      return {
        ...entry,
        surface: form,
        sentence,
        sentenceHighlight: wordPlace(sentence, form),
      };
    },

    async words(opts = {}) {
      await wait();
      const q = opts.query?.trim().toLowerCase();
      const only = opts.keys ? new Set(opts.keys) : null;
      const rows: WordInfo[] = [...lexicon.values()]
        .filter((e) => (only ? only.has(e.key) : true))
        .filter((e) => (opts.state ? e.state === opts.state : true))
        .filter((e) => (q ? e.key.includes(q) || e.gloss.toLowerCase().includes(q) : true))
        .sort((a, b) => a.key.localeCompare(b.key))
        .map(infoOf);
      const offset = opts.offset ?? 0;
      return rows.slice(offset, offset + (opts.limit ?? 100));
    },

    async dueWords(opts = {}) {
      await wait();
      // The words of the cards Due today counts, so the folder and the box agree.
      return todayWords()
        .slice(0, opts.limit ?? 200)
        .map(({ key, due }) => {
          const e = lexicon.get(key);
          const info: WordInfo = e
            ? infoOf(e)
            : {
                key,
                state: "learning",
                pKnown: 0,
                source: "app",
                decks: [],
                lookups: 0,
                noteIds: [],
              };
          return { ...info, due };
        });
    },

    async nextReviews() {
      await wait();
      if (!options.native) return {};
      // Demo: learning words come back over the next days, known ones in weeks.
      const now = Date.now();
      const out: Record<string, number> = {};
      [...lexicon.values()].forEach((e, i) => {
        // In the ?demo app the words due today are the cards', not these.
        if (e.state === "learning") out[e.key] = now + ((i % 5) + (full ? 1 : 0)) * 86_400_000;
        else if (e.state === "known") out[e.key] = now + (20 + (i % 30)) * 86_400_000;
      });
      if (full) for (const { key } of todayWords()) delete out[key];
      return out;
    },
  };
  // "I know it" on the demo day's new flashcards, as `keepKnown` in the app. A word card that is
  // given as it is marked the usual way.
  if (demoCards) {
    const { markKnown, undoKnown } = services;
    /** The way back for each demo card that was marked. Below zero, apart from the other words. */
    const cardUndos = new Map<number, () => Promise<unknown>>();
    services.keepKnown = (word, opts) => async () => {
      if (typeof word !== "string") return services.markKnown(word, opts);
      const card = knowCard(word);
      if (!card) return services.markKnown(await services.inspectWord(word), opts);
      // A word the demo has a word card for counts as known there too.
      const marked = held(word) ? await markKnown({ key: word } as InspectorEntry, opts) : null;
      const noteId = -(cardUndos.size + 1);
      cardUndos.set(noteId, async () => {
        card();
        if (marked?.undo) await undoKnown!(marked.undo);
      });
      return { undo: { noteId } };
    };
    services.undoKnown = async (undo) => {
      const back = "noteId" in undo ? cardUndos.get(undo.noteId) : undefined;
      if (!back) return undoKnown!(undo);
      await back();
      return true;
    };
  }
  return services;
}
