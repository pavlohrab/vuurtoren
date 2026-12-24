import { VUURTOREN_NOTETYPE, addStarterWords } from "@app/anki";
import {
  type AnalyzedToken,
  DEFAULT_DECK_OPTIONS,
  defaultProfile,
  guessOutline,
  meaningKey,
  metMeaningEntry,
  senseEntry,
  textDifficulty,
  studyDayStart,
} from "@app/core";
import { type SqlDriver, type VuurtorenRepository, contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { failOnce } from "@app/db/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NlpClient } from "@app/nlp-client";
import { createLiveServices } from "./live.js";
import type { PageScanner } from "../platform/pageScan.js";
import {
  COMPUTER_AWAY,
  COMPUTER_MOVED,
  COMPUTER_NO_TOKEN,
  COMPUTER_UNPAIRED,
  OurError,
} from "./errors.js";
import { createLearnerCache } from "./liveLearner.js";
import { DEFAULT_SETTINGS } from "./liveSettings.js";
import { createLiveTexts } from "./liveTexts.js";
import {
  ImportCancelledError,
  type OcrReviewDoc,
  ScanKeptError,
  bringBack,
  fixFlag,
  initReview,
  rebase,
  reviewOutline,
  reviewText,
  toggleHeading,
} from "./ocrReview.js";
import { type ImportRun, createTextImports } from "./textImports.js";
import { titleFrom } from "./textTitle.js";
import { asOldest } from "./liveStories.js";
import { loadStories } from "./stories.js";
import { loadStarterWords } from "./starterWords.js";
import { isFinished, minutesLeft } from "../textPages.js";
import type { AppServices } from "./types.js";
import {
  OLD_COMPUTER,
  OLD_COMPUTER_SCAN,
  OLD_SERVER_SCAN,
  SCAN_WORDS_NO_PHOTOS,
  SCAN_WORDS_NO_SCANS,
  scanFallbackNote,
} from "./errors.js";

/** Common words the learner already knows; the rest of the text is new to them. */
const KNOWN = ["de", "een", "in", "en", "ik", "zie", "het", "is", "mooi", "huis"];
const TEXT =
  "Ik zie een gracht in het huis. De schuur is mooi.\n\nDe brug en de tuin zijn mooi. Ik zie de gracht.";

/** Naive tokenizer: one token per word, lemma = lowercased surface, sentences end at a full stop. */
function tokenize(text: string): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sent = 0;
  for (const m of text.matchAll(/\p{L}+|[.]/gu)) {
    const word = m[0] !== ".";
    const i = out.length;
    out.push({
      i,
      text: m[0],
      lemma: m[0].toLowerCase(),
      alt_lemmas: [],
      pos: word ? "NOUN" : "PUNCT",
      morph: "",
      dep: "",
      head: i,
      sent,
      start: m.index,
      end: m.index + m[0].length,
      is_word: word,
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: KNOWN.includes(m[0].toLowerCase()) ? 6 : 3.2,
    });
    if (!word) sent += 1;
  }
  return out;
}

type Handler = (action: string, params: Record<string, unknown>) => unknown;

/**
 * Fake NLP + AnkiConnect behind one fetch. Nothing reaches a real Anki: every request is
 * answered here, and writes are recorded.
 */
function fakeBackend(opts: {
  ankiDown?: boolean;
  notes?: Record<number, { deck: string; type: number; queue: number }>;
  /** Dictionary entries by word, instead of the default "<word> (dictionary)". */
  dict?: Record<string, unknown[]>;
  /** English per Dutch word for /translate/align (confidence 0.9). */
  aligned?: Record<string, string>;
  /** The language server's `/health` OCR flag; a PDF upload then reads as a scan. */
  ocr?: boolean;
  /** The language server's analyzer version, as `/health` gives it. */
  analyzer?: string;
  /** `/analyze/text` answers (no tokens) instead of failing. */
  analyze?: boolean;
  /** `/ocr/text`: its status (default 200) and the review flags it gives. */
  ocrText?: { status?: number; flags?: unknown[] };
  /** What `/ocr` answers besides its text, confidence and pages (default: nothing more). */
  ocrResult?: Record<string, unknown>;
  /** The language server's `/health` scanEngine flag (absent: a server older than `/ocr/page`). */
  scanEngine?: boolean;
  /** The `/health` layoutDetector flag (absent: a server older than the detector). */
  layoutDetector?: boolean;
  /** `/health` answers 500, fails to connect, (`"hangs"`) answers only the first time and
   * then not until its request is stopped, (`"silent"`) never answers until it is stopped, or
   * (`"slow"`) answers after 8 s unless it is stopped first. */
  healthDown?: boolean | "unreachable" | "hangs" | "silent" | "slow";
  /** No language server answers: every `/nlp/` call fails to connect, or times out. */
  nlpDown?: "unreachable" | "timeout";
  /** `/analyze/text` fails to connect. */
  analyzeDown?: boolean;
  /** `/analyze/text` answers this status, or an analysis with no tokens (`"incomplete"`). */
  analyzeFails?: number | "incomplete";
  /** `/ocr/page` and `/ocr/pages`: their status (default 200), the title and the review flags. */
  ocrPage?: {
    status?: number;
    pagesStatus?: number;
    title?: string;
    flags?: unknown[];
    /** The outline `/ocr/pages` sends (absent: none, as a server before outlines). */
    outline?: unknown[];
    /** The page furniture `/ocr/pages` left out of the text. */
    leftOut?: unknown[];
    /** The blocks `/ocr/pages` sends. */
    blocks?: unknown[];
    /** The page whose upload fails: the connection is reset, or the server answers this status. */
    failOn?: { n: number; status?: number };
    /** A page on which the engine reads no words. */
    blank?: number;
    /** The picture of the page as read that `/ocr/page` answers (a photo sent without a hint). */
    image?: string;
  };
}) {
  const calls: string[] = [];
  const glossRequests: string[][] = [];
  const nlpCalls: string[] = [];
  /** The bodies sent to `/ocr/text`. */
  const ocrTextBodies: { pages: unknown[]; review: boolean }[] = [];
  /** The forms sent to `/ocr/page`, and the bodies sent to `/ocr/pages`. */
  const ocrPageForms: FormData[] = [];
  const ocrPagesBodies: { pages: unknown[]; review: boolean }[] = [];
  /** The Cancel signal each `/ocr/pages` request carried. */
  const ocrPagesSignals: (AbortSignal | null)[] = [];
  /** `/health` requests made after the first `/ocr/page` upload. */
  let healthAfterUpload = 0;
  let healthCalls = 0;
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/nlp/health")) {
      healthCalls++;
      if (ocrPageForms.length > 0) healthAfterUpload++;
      if (opts.healthDown === "unreachable")
        throw new TypeError("fetch failed: connection refused");
      if ((opts.healthDown === "hangs" && healthCalls > 1) || opts.healthDown === "silent")
        return new Promise<Response>((_, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason));
        });
      if (opts.healthDown === "slow")
        await new Promise<void>((resolve, reject) => {
          const signal = init?.signal;
          const timer = setTimeout(resolve, 8_000);
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        });
    }
    const body = (typeof init?.body === "string" ? JSON.parse(init.body) : {}) as Record<
      string,
      unknown
    >;
    if (u.includes("/nlp/") && opts.nlpDown === "unreachable")
      throw new TypeError("fetch failed: connection refused");
    // What the client's own time limit (`AbortSignal.timeout`) rejects with.
    if (u.includes("/nlp/") && opts.nlpDown === "timeout")
      throw new DOMException("The operation timed out.", "TimeoutError");
    if (u.includes("/nlp/analyze/text") && opts.analyzeDown)
      throw new TypeError("fetch failed: connection refused");
    if (u.includes("/nlp/analyze/text") && opts.analyzeFails === "incomplete")
      return Response.json([]);
    if (u.includes("/nlp/analyze/text") && typeof opts.analyzeFails === "number")
      return Response.json({ detail: "Bad text" }, { status: opts.analyzeFails });
    // The reader asks the server's analyzer version once per session.
    if (u.includes("/nlp/health") && opts.healthDown === true)
      return Response.json({ detail: "down" }, { status: 500 });
    if (u.includes("/nlp/health"))
      return Response.json({
        status: "ok",
        version: "test",
        ocr: opts.ocr ?? true,
        ...(opts.scanEngine === undefined ? {} : { scanEngine: opts.scanEngine }),
        ...(opts.layoutDetector === undefined ? {} : { layoutDetector: opts.layoutDetector }),
        ...(opts.analyzer ? { analyzerVersion: opts.analyzer } : {}),
      });
    if (u.includes("/nlp/extract/pdf"))
      return Response.json({ text: "", title: "", pages: 1, needs_ocr: true });
    if (u.includes("/nlp/")) nlpCalls.push(u.slice(u.indexOf("/nlp/") + 4));
    if (u.includes("/nlp/ocr/pages")) {
      ocrPagesBodies.push(body as { pages: unknown[]; review: boolean });
      ocrPagesSignals.push(init?.signal ?? null);
      const status = opts.ocrPage?.pagesStatus ?? 200;
      if (status !== 200) return Response.json({ detail: "Not Found" }, { status });
      const pages = body["pages"] as { n: number; width: number; height: number }[];
      return Response.json({
        text: "De vuurtoren\n\nHet huis is groot.",
        confidence: 0.9,
        pages: pages.length,
        ...(opts.ocrPage?.title ? { title: opts.ocrPage.title } : {}),
        ...(opts.ocrPage?.outline ? { outline: opts.ocrPage.outline } : {}),
        ...(opts.ocrPage?.leftOut ? { left_out: opts.ocrPage.leftOut } : {}),
        ...(opts.ocrPage?.blocks ? { blocks: opts.ocrPage.blocks } : {}),
        ...(body["review"]
          ? {
              review: {
                pages: pages.map((p) => ({ ...p, confidence: 0.9, image: "" })),
                flags: opts.ocrPage?.flags ?? [],
              },
            }
          : {}),
      });
    }
    if (u.includes("/nlp/ocr/page")) {
      const form = init?.body as FormData;
      ocrPageForms.push(form);
      const fail = opts.ocrPage?.failOn;
      if (fail && Number(form.get("n")) === fail.n) {
        if (fail.status === undefined) throw new TypeError("fetch failed: connection reset");
        return Response.json({ detail: "Bad photo" }, { status: fail.status });
      }
      const status = opts.ocrPage?.status ?? 200;
      if (status !== 200) return Response.json({ detail: "Not Found" }, { status });
      const n = Number(form.get("n"));
      return Response.json({
        n,
        width: 1000,
        height: 1400,
        words:
          n === opts.ocrPage?.blank
            ? []
            : [{ text: "Het", conf: 0.9, x: 0.1, y: 0.1, w: 0.1, h: 0.02, block: 0, line: 0 }],
        engine: "pp-ocrv5-mobile-latin",
        ...(opts.ocrPage?.image ? { image: opts.ocrPage.image } : {}),
      });
    }
    if (u.includes("/nlp/ocr?"))
      return Response.json({
        text: "Het huis is groot.",
        confidence: 0.9,
        pages: 1,
        ...opts.ocrResult,
      });
    if (u.includes("/nlp/ocr/text")) {
      ocrTextBodies.push(body as { pages: unknown[]; review: boolean });
      const status = opts.ocrText?.status ?? 200;
      if (status !== 200) return Response.json({ detail: "Not Found" }, { status });
      const pages = body["pages"] as { n: number; width: number; height: number }[];
      return Response.json({
        text: "Het huis is groot.",
        confidence: 0.9,
        pages: pages.length,
        ...(body["review"]
          ? {
              review: {
                pages: pages.map((p) => ({ ...p, confidence: 0.9, image: "" })),
                flags: opts.ocrText?.flags ?? [],
              },
            }
          : {}),
      });
    }
    if (opts.analyze && u.includes("/nlp/analyze/text"))
      return Response.json((body["texts"] as string[]).map(() => ({ tokens: [] })));
    if (u.includes("/nlp/translate/align")) {
      const items = body["items"] as { text: string; spans: [number, number][] }[];
      return Response.json(
        items.map(({ text, spans }) => ({
          text,
          translation: `EN: ${text}`,
          words: spans.map(([start, end]) => {
            const english = opts.aligned?.[text.slice(start, end).toLowerCase()] ?? null;
            return { start, end, text: english, confidence: english ? 0.9 : 0 };
          }),
        })),
      );
    }
    if (u.includes("/nlp/translate")) {
      const { texts } = JSON.parse(String(init?.body)) as { texts: string[] };
      return Promise.resolve(
        new Response(JSON.stringify(texts.map((text) => ({ text, translation: `EN: ${text}` })))),
      );
    }
    if (u.includes("/nlp/gloss")) {
      const words = body["words"] as string[];
      glossRequests.push(words);
      const result = Object.fromEntries(
        words.map((w) => [
          w,
          opts.dict?.[w] ?? [{ pos: "noun", glosses: [`${w} (dictionary)`], article: "de" }],
        ]),
      );
      return Response.json(result);
    }
    if (opts.ankiDown) throw new TypeError("connection refused");
    const action = String(body["action"]);
    calls.push(action);
    const params = (body["params"] ?? {}) as Record<string, unknown>;
    const answer: Handler = (a, p) => {
      if (a === "version") return 6;
      if (a === "notesInfo") {
        return (p["notes"] as number[]).map((id) => ({
          noteId: id,
          modelName: "x",
          tags: [],
          fields: {},
          cards: [id * 10],
        }));
      }
      if (a === "cardsInfo") {
        return (p["cards"] as number[]).map((cardId) => {
          const n = opts.notes?.[cardId / 10];
          return {
            cardId,
            note: cardId / 10,
            deckName: n?.deck ?? "Deck",
            modelName: "x",
            interval: 0,
            type: n?.type ?? 0,
            queue: n?.queue ?? 0,
            reps: 0,
            lapses: 0,
          };
        });
      }
      throw new Error(`unexpected AnkiConnect action ${a}`);
    };
    return Response.json({ result: answer(action, params), error: null });
  });
  return {
    fetchFn,
    calls,
    glossRequests,
    nlpCalls,
    ocrTextBodies,
    ocrPageForms,
    ocrPagesBodies,
    ocrPagesSignals,
    healthAfterUpload: () => healthAfterUpload,
    healthCalls: () => healthCalls,
  };
}

async function setup(
  backend: ReturnType<typeof fakeBackend>,
  known: string[] = KNOWN,
  ankiNotes: { key: string; noteIds: number[]; state?: "learning" | "unknown" }[] = [],
  driver: (d: SqlDriver) => SqlDriver = (d) => d,
): Promise<{ repo: VuurtorenRepository; services: AppServices; textId: string }> {
  vi.stubGlobal("fetch", backend.fetchFn);
  const repo = await createRepository(driver(await createNodeDriver()));
  const tokens = tokenize(TEXT);
  await repo.append({
    type: "TextImported",
    textId: "t1",
    title: "Gracht",
    lang: "nl",
    source: { kind: "paste" },
    content: TEXT,
  });
  await repo.append({
    type: "TextAnalyzed",
    textId: "t1",
    contentHash: contentHash(TEXT),
    tokens,
  });
  await repo.append({
    type: "AnkiSnapshotImported",
    lang: "nl",
    sources: ["Deck"],
    entries: [
      ...known.map((key) => ({
        key,
        state: "known" as const,
        pKnown: 0.95,
        noteIds: [],
        decks: ["Deck"],
      })),
      ...ankiNotes.map((n) => ({
        key: n.key,
        state: n.state ?? ("unknown" as const),
        pKnown: 0,
        noteIds: n.noteIds,
        decks: ["Deck"],
      })),
    ],
  });
  return { repo, services: createLiveServices(repo), textId: "t1" };
}

let repoToClose: VuurtorenRepository | null = null;
beforeEach(() => {
  repoToClose = null;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await repoToClose?.close();
});

/** Anki notes: gracht = new card, schuur = suspended, tuin = studied (review). */
const NOTES = {
  7: { deck: "Deck", type: 0, queue: 0 },
  8: { deck: "Deck", type: 0, queue: -1 },
  9: { deck: "Deck", type: 2, queue: 2 },
};
const ANKI_WORDS = [
  { key: "gracht", noteIds: [7] },
  { key: "schuur", noteIds: [8] },
  { key: "tuin", noteIds: [9], state: "learning" as const },
];

describe("live textWords", () => {
  it("lists introduce words in text order, with sentence, meaning and article", async () => {
    const backend = fakeBackend({});
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    await services.getReading(textId); // planning asks the dictionary about blanks
    backend.glossRequests.length = 0;

    const words = await services.textWords(textId);
    // gracht occurs twice but is listed once, at its first occurrence
    expect(words.map((w) => w.key)).toEqual(["gracht", "schuur", "brug", "tuin", "zijn"]);
    const first = words[0]!;
    expect(first.source).toBe("introduce");
    expect(first.glosses[0]).toBe("gracht (dictionary)");
    expect(first.article).toBe("de");
    expect(first.entry.sentenceTranslation).toBe(`EN: ${first.sentence}`);
    expect(first.sentence).toBe("Ik zie een gracht in het huis.");
    const [from, to] = first.sentenceHighlight;
    expect(first.sentence.slice(from, to)).toBe("gracht");
    expect(first.entry.key).toBe("gracht");
    expect(first.tokenIndex).toBe(3);
    // nothing in Anki: every word is "absent"; Anki is only probed once
    expect(words.every((w) => w.entry.anki.status === "absent")).toBe(true);
    expect(backend.calls).toEqual(["version"]);
    // one batched dictionary request for all words
    expect(backend.glossRequests).toHaveLength(1);
    expect(backend.glossRequests[0]).toEqual(["gracht", "schuur", "brug", "tuin", "zijn"]);
  });

  it("gives the place of a separable verb's other part", async () => {
    const { repo, services } = await setup(fakeBackend({}));
    repoToClose = repo;
    const content = "Ik zie het huis. Ik geef het op.";
    await repo.append({
      type: "TextImported",
      textId: "g",
      title: "Opgeven",
      lang: "nl",
      source: { kind: "paste" },
      content,
    });
    const tokens = tokenize(content);
    const verb = tokens.find((t) => t.text === "geef")!;
    Object.assign(verb, { lemma: "opgeven", pos: "VERB" });
    Object.assign(
      tokens.find((t) => t.text === "op")!,
      { pos: "ADP", particle_of: verb.i },
    );
    await repo.append({
      type: "TextAnalyzed",
      textId: "g",
      contentHash: contentHash(content),
      tokens,
    });
    const rows = await services.textWords("g");
    const row = rows.find((r) => r.key === "opgeven")!;
    expect(row.sentence.slice(...row.sentenceHighlight)).toBe("geef");
    expect(row.sentence.slice(...row.sentenceParticle!)).toBe("op");
    for (const r of rows) if (r !== row) expect(r.sentenceParticle).toBeUndefined();
  });

  it("words below the chosen level are marked, and are not the next ones to learn", async () => {
    const { repo, services } = await setup(fakeBackend({}));
    repoToClose = repo;
    const content = "De vrouw ziet een molen. De stad heeft een toren.";
    const add = async (textId: string) => {
      await repo.append({
        type: "TextImported",
        textId,
        title: textId,
        lang: "nl",
        source: { kind: "paste" },
        content,
      });
      await repo.append({
        type: "TextAnalyzed",
        textId,
        contentHash: contentHash(content),
        tokens: tokenize(content).map((t) => {
          const lemma = { heeft: "hebben", ziet: "zien" }[t.text];
          return lemma ? { ...t, lemma, pos: "VERB" } : t;
        }),
      });
    };
    const next = async (textId: string) =>
      (await services.textWords(textId)).filter((w) => w.source === "introduce").map((w) => w.key);
    await add("before");
    expect((await services.textWords("before")).some((w) => w.belowLevel)).toBe(false);
    const first = await next("before");

    const profile = (await services.languageProfile())!;
    await services.saveLanguageProfile({ ...profile, starterFrom: 3 });
    await add("after");
    const rows = await services.textWords("after");
    const below = rows.filter((w) => w.belowLevel).map((w) => w.key);
    expect(below).toEqual(expect.arrayContaining(["vrouw", "stad"]));
    expect(below).not.toContain("molen");
    expect(below).not.toContain("toren");
    // Before, it was one of the common words.
    expect(first.length).toBeGreaterThan(0);
    for (const key of first) expect(below).toContain(key);
    const chosen = await next("after");
    expect(chosen.length).toBeGreaterThan(0);
    for (const key of chosen) expect(below).not.toContain(key);
  });

  it("lists the text's new words once; looked-up ones are marked, studied ones left out", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services, textId } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    await services.recordLookup(textId, "zijn"); // new, not highlighted: "lookup"
    await services.recordLookup(textId, "tuin"); // being learned: not a new word of the text
    await services.recordLookup(textId, "huis"); // known: never listed
    await services.recordLookup(textId, "brug"); // new, not highlighted on this short page

    // A short page highlights fewer words (the budget scales with the page): gracht is highlighted,
    // schuur only glossed, and the looked-up ones are marked.
    const words = await services.textWords(textId);
    expect(words.map((w) => [w.key, w.source])).toEqual([
      ["gracht", "introduce"],
      ["schuur", "gloss"],
      ["brug", "lookup"],
      ["zijn", "lookup"],
    ]);
  });

  it("gives every screen the same numbers: coverage, pages and new words", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services, textId } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    const [item] = await services.listTexts();
    const view = (await services.getReading(textId))!;
    const words = await services.textWords(textId);
    // Read and Your texts read listTexts; the reader bar and footer read the reading view.
    expect(item!.coverage).toBe(textDifficulty(view.plans).coverage);
    expect(item!.pages).toBe(view.plans.length);
    // "N new" is the number of words listed after reading.
    expect(item!.newTypes).toBe(words.length);
  });

  it("quick: the page counts of the reading plan, without planning (Continue reading)", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    // A fresh start: nothing planned yet in this session (no cached views).
    const fresh = await services.listTexts({ quick: true });
    expect(fresh).toHaveLength(1);
    // No plan was made: the plan's own numbers are not there.
    expect(fresh[0]!.coverage).toBeNull();
    const [planned] = await services.listTexts();
    expect(planned!.coverage).not.toBeNull();
    expect(fresh[0]!.pages).toBe(planned!.pages);
  });

  it("lists titles at once, plans the first texts, and the rest in the background", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    for (let i = 2; i <= 12; i++) {
      await repo.append({
        type: "TextImported",
        textId: `t${i}`,
        title: `Tekst ${i}`,
        lang: "nl",
        source: { kind: "paste" },
        content: TEXT,
      });
      await repo.append({
        type: "TextAnalyzed",
        textId: `t${i}`,
        contentHash: contentHash(TEXT),
        tokens: tokenize(TEXT),
      });
    }
    const first = await services.listTexts();
    expect(first).toHaveLength(12);
    const planned = first.filter((t) => t.pages !== null);
    expect(planned).toHaveLength(8);
    expect(first.filter((t) => t.planning)).toHaveLength(4);
    // Every title is there either way; the others follow without asking for them.
    await vi.waitFor(async () =>
      expect((await services.listTexts()).every((t) => t.pages !== null && !t.planning)).toBe(true),
    );
  });

  it("words by key can add the meaning rows of those words", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    const key = (await services.words())[0]!.key;
    await services.setWordState(`${key}~love`, "known");
    expect((await services.words({ keys: [key] })).map((w) => w.key)).toEqual([key]);
    const rows = await services.words({ keys: [key], withMeanings: true });
    expect(rows.map((w) => w.key).sort()).toEqual([key, `${key}~love`].sort());
  });

  it("words by key: only those words, with the other filters, read by key", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    const all = await services.words();
    const keys = all.slice(0, 3).map((w) => w.key);
    const byKey = await services.words({ keys: [...keys, "nietsbestaand"] });
    expect(byKey.map((w) => w.key).sort()).toEqual([...keys].sort());
    const state = all[0]!.state;
    const sameState = await services.words({ keys, state });
    expect(sameState.every((w) => w.state === state && keys.includes(w.key))).toBe(true);
    expect(await services.words({ keys, limit: 1 })).toHaveLength(1);
    // Read by key, not the whole table.
    const whole = vi.spyOn(repo, "words");
    await services.words({ keys });
    expect(whole).not.toHaveBeenCalled();
  });

  it("lets reader cloze answers teach the learner model", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services, textId } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    const before = (await services.textWords(textId)).find((x) => x.key === "gracht")!;
    for (let i = 0; i < 3; i++) await services.recordClozeAnswer("gracht", true, false);
    const [w] = await services.words({ query: "gracht" });
    expect(w).toMatchObject({ key: "gracht", state: "learning", appLearning: true });
    const entry = await services.inspect(textId, before.entry.tokenIndex);
    expect(entry).toMatchObject({ key: "gracht", appLearning: true });
  });

  it("reads the Anki state of all rows with one request", async () => {
    const backend = fakeBackend({ notes: NOTES });
    const { repo, services, textId } = await setup(backend, KNOWN, ANKI_WORDS);
    repoToClose = repo;
    await services.recordLookup(textId, "tuin");
    const words = await services.textWords(textId);
    const status = Object.fromEntries(words.map((w) => [w.key, w.entry.anki.status]));
    expect(status).toEqual({
      gracht: "new",
      schuur: "suspended",
      brug: "absent",
      zijn: "absent",
    });
    expect(words[0]?.entry.anki.cardIds).toEqual([70]);
    expect(backend.calls.filter((c) => c === "notesInfo")).toHaveLength(1);
    expect(backend.calls.filter((c) => c === "cardsInfo")).toHaveLength(1);
  });

  it("marks every row unavailable, with the reason, when Anki cannot be reached", async () => {
    const backend = fakeBackend({ ankiDown: true });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const words = await services.textWords(textId);
    expect(words).toHaveLength(5);
    for (const w of words) {
      expect(w.entry.anki.status).toBe("unavailable");
      expect(w.entry.anki.detail).toMatch(/cannot reach/);
    }
  });

  it("is empty when everything is known", async () => {
    const backend = fakeBackend({});
    const all = [...new Set(tokenize(TEXT).map((t) => t.lemma))];
    const { repo, services, textId } = await setup(backend, all);
    repoToClose = repo;
    expect(await services.textWords(textId)).toEqual([]);
  });

  it("rejects an unknown text", async () => {
    const backend = fakeBackend({});
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    await expect(services.textWords("nope")).rejects.toThrow(/not found/);
  });
});

describe("live cloze for beginners", () => {
  // Sentence 1 has one word of the 1000 most common ("water", rank 254); the others are rarer.
  const CLOZE_TEXT =
    "Ik zie een gracht. Gracht schuur brug tuin kat water fiets. Brug tuin kat schuur fiets gracht.";

  async function clozeSetup(starterFrom?: number) {
    const backend = fakeBackend({});
    const { repo, services } = await setup(backend, []);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), ...(starterFrom ? { starterFrom } : {}) },
    });
    await repo.append({
      type: "TextImported",
      textId: "t2",
      title: "Woorden",
      lang: "nl",
      source: { kind: "paste" },
      content: CLOZE_TEXT,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "t2",
      contentHash: contentHash(CLOZE_TEXT),
      tokens: tokenize(CLOZE_TEXT),
    });
    // No new words highlighted: the only change left to see is the blanks.
    await services.saveSettings({ newWords: 0 });
    const clozeKeys = async () => {
      const view = (await services.getReading("t2"))!;
      return view.plans.flatMap((p) => p.clozes).map((i) => view.tokens[i]!.lemma);
    };
    return { services, clozeKeys };
  }

  it("blanks starter words below the start level without evidence", async () => {
    const { services, clozeKeys } = await clozeSetup(3);
    expect(await clozeKeys()).toEqual(["water"]);
    // only the blanks: the word is still new, nothing is recorded
    expect(await services.words({ query: "water" })).toEqual([]);
  });

  it("a missed blank raises the blank cut, and the blanks do not run out", async () => {
    const { services, clozeKeys } = await clozeSetup(3);
    expect(await clozeKeys()).toEqual(["water"]);
    // "water" is assumed familiar at recall 0.6; a miss moves the cut to 0.68.
    const next = await services.finishSegment("t2", 0, {
      clozeAccuracy: 0,
      lookupsPer100: 0,
      blankCredits: [0],
    });
    expect(next.blankCut).toBe(0.68);
    // Nothing is at or above the cut: the best-known word below it is still blanked, so a
    // right answer can bring the cut back down.
    expect(await clozeKeys()).toEqual(["water"]);
    const after = await services.finishSegment("t2", 1, {
      clozeAccuracy: 1,
      lookupsPer100: 0,
      blankCredits: [1],
    });
    expect(after.blankCut).toBe(0.66);
  });

  it("leaves learners who start at level 1 as they were", async () => {
    expect(await (await clozeSetup()).clozeKeys()).toEqual([]);
    expect(await (await clozeSetup(1)).clozeKeys()).toEqual([]);
  });

  it("does not blank a word the learner set back to new or ignored", async () => {
    const reset = await clozeSetup(3);
    await reset.services.setWordState("water", "unknown");
    expect(await reset.clozeKeys()).toEqual([]);
    const ignored = await clozeSetup(3);
    await ignored.services.setWordState("water", "ignored");
    expect(await ignored.clozeKeys()).toEqual([]);
  });
});

describe("live finishing a page", () => {
  it("a page whose save failed halfway is recorded once when it is tried again", async () => {
    // The disk fails once, on the second of the page's two events.
    let failOnce = true;
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, [], (d) => ({
      ...d,
      exec: (sql, params) => {
        if (
          failOnce &&
          sql.startsWith("INSERT INTO events") &&
          params?.[3] === "StaircaseUpdated"
        ) {
          failOnce = false;
          return Promise.reject(new Error("Disk is full"));
        }
        return d.exec(sql, params);
      },
    }));
    repoToClose = repo;
    const outcome = { clozeAccuracy: null, lookupsPer100: 0 };
    await expect(services.finishSegment(textId, 0, outcome)).rejects.toThrow("Disk is full");
    await services.finishSegment(textId, 0, outcome);
    const types = (await repo.events()).map((e) => e.event.type);
    expect(types.filter((t) => t === "ReadingProgress")).toHaveLength(1);
    expect(types.filter((t) => t === "StaircaseUpdated")).toHaveLength(1);
  });
});

describe("the hook of the speed test", () => {
  it("is there with its flag only", async () => {
    const page = globalThis as { __vuurtorenTiming?: boolean; __vuurtoren?: unknown };
    const repo = await createRepository(await createNodeDriver());
    repoToClose = repo;
    createLiveServices(repo);
    expect(page.__vuurtoren).toBeUndefined();
    try {
      page.__vuurtorenTiming = true;
      const services = createLiveServices(repo);
      expect(page.__vuurtoren).toEqual({ services });
    } finally {
      delete page.__vuurtorenTiming;
      delete page.__vuurtoren;
    }
  });
});

describe("live reading stats", () => {
  it("a learner who reads page by page gets one page a page, and the resume point after it", async () => {
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, []);
    repoToClose = repo;
    const outcome = { clozeAccuracy: null, lookupsPer100: 0 };
    const pages = (await services.getReading(textId))!.plans.length;
    for (let seg = 0; seg < pages; seg++) await services.finishSegment(textId, seg, outcome);
    const today = (await services.activity(1)).at(-1)!;
    expect(today).toMatchObject({ pages, exercises: 0, added: 0 });
    const item = (await services.listTexts()).find((t) => t.id === textId)!;
    expect(item.lastSegment).toBe(pages);
    expect(item.wordCount).toBeGreaterThan(0);
  });

  it("pages passed without being seen add no page and leave the staircase", async () => {
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, []);
    repoToClose = repo;
    const outcome = { clozeAccuracy: 1, lookupsPer100: 0, seen: false };
    const before = (await repo.staircase("nl")) ?? null;
    const pages = (await services.getReading(textId))!.plans.length;
    for (let seg = 0; seg < pages; seg++) await services.finishSegment(textId, seg, outcome);
    expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 0 });
    expect(await repo.staircase("nl")).toEqual(before);
    // The place moves on as before.
    const item = (await services.listTexts()).find((t) => t.id === textId)!;
    expect(item.lastSegment).toBe(pages);
  });

  it("the reading view names the pages read; a page passed unseen is one once it is read", async () => {
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, []);
    repoToClose = repo;
    const outcome = { clozeAccuracy: null, lookupsPer100: 0 };
    await services.finishSegment(textId, 0, { ...outcome, seen: false });
    await services.finishSegment(textId, 1, { ...outcome, seen: false });
    expect((await services.getReading(textId))!.readPages).toEqual([]);
    await services.finishSegment(textId, 0, { ...outcome, seen: true });
    expect((await services.getReading(textId))!.readPages).toEqual([0]);
    expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 1 });
  });

  it("a book read halfway on 0.4.6 and on to the end on 0.4.7 is finished, with no minutes left", async () => {
    const { repo, services } = await setup(fakeBackend({}), KNOWN, []);
    repoToClose = repo;
    const long = Array.from({ length: 30 }, () => TEXT).join("\n\n");
    await repo.append({
      type: "TextImported",
      textId: "long",
      title: "Lang",
      lang: "nl",
      source: { kind: "paste" },
      content: long,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "long",
      contentHash: contentHash(long),
      tokens: tokenize(long),
    });
    const plans = (await services.getReading("long"))!.plans;
    expect(plans.length).toBeGreaterThanOrEqual(4);
    const half = Math.floor(plans.length / 2);
    // 0.4.6 recorded the first half's pages, with no ranges.
    for (let seg = 0; seg < half; seg++)
      await repo.append({
        type: "ReadingProgress",
        textId: "long",
        segment: seg,
        clozeAccuracy: null,
        lookupsPer100: 0,
      });
    const item = async () => (await services.listTexts()).find((t) => t.id === "long")!;
    const from = plans[half - 1]!.segment.charEnd;
    // On 0.4.7, a quarter of the rest seen: the minutes of the other three quarters are left.
    const quarter = from + Math.round((long.length - from) / 4);
    await services.recordSeen!("long", from, quarter, 1000);
    await services.finishSegment("long", half, { clozeAccuracy: null, lookupsPer100: 0 });
    const partly = await item();
    expect(isFinished(partly)).toBe(false);
    expect(partly.seenShare).toBeCloseTo(quarter / long.length, 5);
    expect(minutesLeft(partly, 100)).toBe(
      minutesLeft({ ...partly, seenShare: quarter / long.length }, 100),
    );
    expect(minutesLeft(partly, 100)).toBeGreaterThan(0);
    // The rest read: finished, nothing left.
    await services.recordSeen!("long", quarter, long.length, 2000);
    const done = await item();
    expect(isFinished(done)).toBe(true);
    expect(done.finishedAt).toBe(2000);
    expect(minutesLeft(done, 100)).toBe(0);
  });

  it("pages recorded alone do not finish a text; its seen ranges do, at 90%", async () => {
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, []);
    repoToClose = repo;
    const outcome = { clozeAccuracy: null, lookupsPer100: 0 };
    const pages = (await services.getReading(textId))!.plans.length;
    for (let seg = 0; seg < pages; seg++) await services.finishSegment(textId, seg, outcome);
    const item = async () => (await services.listTexts()).find((t) => t.id === textId)!;
    expect((await item()).finishedAt).toBeUndefined();
    expect(isFinished(await item())).toBe(false);
    const cut = Math.ceil(TEXT.length * 0.9);
    await services.recordSeen!(textId, 0, cut - 1, 1000);
    expect(isFinished(await item())).toBe(false);
    await services.recordSeen!(textId, cut - 1, cut, 2000);
    expect((await item()).finishedAt).toBe(2000);
    expect(await services.seenRanges!(textId)).toEqual([
      { textId, start: 0, end: cut - 1, at: 1000 },
      { textId, start: cut - 1, end: cut, at: 2000 },
    ]);
  });
});

describe("live annotations", () => {
  it("annotations round-trip through the live services and write only annotation events", async () => {
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, []);
    repoToClose = repo;
    const before = (await repo.events()).length;
    const quote = TEXT.slice(3, 6);
    const annId = await services.addAnnotation!({
      textId,
      kind: "highlight",
      start: 3,
      end: 6,
      segment: 0,
      quote,
      color: "yellow",
    });
    expect(annId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const markId = await services.addAnnotation!({
      textId,
      kind: "bookmark",
      start: 51,
      end: 51,
      segment: 1,
      quote: "De brug",
    });
    expect(markId).not.toBe(annId);
    await services.setAnnotationNote!(annId, "a verb");
    await services.setAnnotationColor!(annId, "green");
    const [highlight] = await services.annotations!(textId);
    expect(highlight).toMatchObject({
      annId,
      textId,
      kind: "highlight",
      start: 3,
      end: 6,
      segment: 0,
      quote,
      color: "green",
      note: "a verb",
    });
    expect((await services.annotations!(textId)).map((a) => a.annId)).toEqual([annId, markId]);

    await services.removeAnnotation!(annId);
    expect((await services.annotations!(textId)).map((a) => a.annId)).toEqual([markId]);
    // Undo: the same annotation comes back, with its color and note.
    await services.restoreAnnotation!(highlight!);
    const [back] = await services.annotations!(textId);
    expect(back).toMatchObject({ annId, color: "green", note: "a verb", start: 3, end: 6 });

    const types = (await repo.events()).slice(before).map((e) => e.event.type);
    expect(new Set(types)).toEqual(
      new Set(["AnnotationAdded", "AnnotationNoteSet", "AnnotationColorSet", "AnnotationRemoved"]),
    );
  });
});

describe("live shelves", () => {
  it("a shelf whose save failed halfway is made once when it is tried again", async () => {
    // The disk fails once, on the shelf's texts, after the shelf itself was written.
    const { repo, services, textId } = await setup(fakeBackend({}), KNOWN, [], (d) =>
      failOnce(d, (type) => type === "ShelfTextAdded"),
    );
    repoToClose = repo;
    await expect(services.createShelf("Thuis", [textId])).rejects.toThrow("Disk is full");
    const shelfId = await services.createShelf("Thuis", [textId]);
    expect((await repo.shelves()).map((s) => [s.id, s.textIds])).toEqual([[shelfId, [textId]]]);
  });
});

describe("live suggested words", () => {
  it("a suggested word whose dismissal failed to save is added once when it is added again", async () => {
    // The disk fails once, on the dismissal, after the word's note was written.
    const { repo, services } = await setup(fakeBackend({}), KNOWN, [], (d) =>
      failOnce(d, (type) => type === "WordSuggestionDismissed"),
    );
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    await repo.append({
      type: "WordSuggested",
      lang: "nl",
      key: "gracht",
      word: "gracht",
      by: "Claude",
    });
    await expect(services.addSuggestedToAnki("gracht")).rejects.toThrow("Disk is full");
    await services.addSuggestedToAnki("gracht");
    const notes = (await repo.nativeWordNotes("nl")).filter((n) => n.note.key === "gracht");
    expect(notes).toHaveLength(1);
    expect(await repo.suggestedWords("nl")).toEqual([]);
  });
});

describe("live text import", () => {
  it("explains that a scanned PDF needs text recognition the server does not have", async () => {
    const { repo, services } = await setup(fakeBackend({ ocr: false }));
    repoToClose = repo;
    const file = new File(["%PDF"], "scan.pdf", { type: "application/pdf" });
    await expect(services.importText({ kind: "pdf", file })).rejects.toThrow(
      /needs text recognition/,
    );
    expect(await services.ocrAvailable()).toBe(false);
  });
  it("a chosen photo is read as a page only by a server with the layout detector", async () => {
    for (const [server, pages] of [
      [{ layoutDetector: true }, true],
      [{ layoutDetector: false }, false],
      [{}, false],
      [{ healthDown: "unreachable" as const }, false],
    ] as const) {
      const { repo, services } = await setup(fakeBackend(server));
      expect(await services.readsPhotoPages()).toBe(pages);
      await repo.close();
    }
  });
});

describe("live scan import", () => {
  const pageWith = (n: number, words: string[]) => ({
    n,
    width: 1000,
    height: 1400,
    words: words.map((text, i) => ({
      text,
      conf: 0.9,
      x: 0.1 * i,
      y: 0.1,
      w: 0.1,
      h: 0.02,
      block: 0,
      line: 0,
    })),
  });
  function fakeScanner() {
    return {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => pageWith(n, ["Het", "huis"])),
      photo: vi.fn(async (_id: string, _n: number, longSide?: number) => ({
        // The photo the server reads, and the smaller one the check screen shows.
        src: longSide ? "data:image/jpeg;base64,ABCD" : "data:image/jpeg;base64,AAAA",
        width: 10,
        height: 14,
      })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
  }
  const FLAG = {
    start: 4,
    end: 8,
    word: "huis",
    reason: "low",
    conf: 0.3,
    suggestions: [],
    box: { page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
  };
  const SCAN = { kind: "scan" as const, scan: { id: "s1", pages: 2 } };

  async function scanSetup(backendOpts: Parameters<typeof fakeBackend>[0] = {}) {
    const backend = fakeBackend({ analyze: true, ...backendOpts });
    const { repo } = await setup(backend);
    repoToClose = repo;
    const scanner = fakeScanner();
    const services = createLiveServices(repo, { pageScanner: scanner });
    return { backend, repo, scanner, services };
  }

  it("reads each page on the server from its photo and ML Kit's layout", async () => {
    const { backend, repo, scanner, services } = await scanSetup({ scanEngine: true });
    const progress: string[] = [];
    const id = await services.importText(SCAN, (m) => progress.push(m));
    expect(progress).toEqual(
      expect.arrayContaining([
        "Reading page 1 of 2…",
        "Reading page 2 of 2…",
        "Cleaning up and checking the text…",
      ]),
    );
    expect(backend.ocrPageForms.map((f) => f.get("n"))).toEqual(["1", "2"]);
    for (const [i, form] of backend.ocrPageForms.entries()) {
      expect(JSON.parse(String(form.get("hint")))).toEqual(await scanner.read("s1", i + 1));
      const photo = form.get("photo") as File;
      expect(photo.type).toBe("image/jpeg");
      expect(new Uint8Array(await photo.arrayBuffer())).toEqual(new Uint8Array([0, 0x10, 0x83]));
    }
    expect(scanner.photo).toHaveBeenCalledWith("s1", 1, 2000);
    expect(scanner.photo).toHaveBeenCalledWith("s1", 2, 2000);
    expect(backend.ocrPagesBodies).toHaveLength(1);
    const sent = backend.ocrPagesBodies[0]?.pages as { n: number; engine: string }[];
    expect(sent.map((p) => [p.n, p.engine])).toEqual([
      [1, "pp-ocrv5-mobile-latin"],
      [2, "pp-ocrv5-mobile-latin"],
    ]);
    expect(backend.ocrTextBodies).toEqual([]);
    expect(backend.nlpCalls.filter((c) => c === "/ocr" || c.startsWith("/ocr?"))).toEqual([]);
    expect(backend.nlpCalls.filter((c) => c.startsWith("/thumbnail"))).toEqual([]);
    expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
    expect(scanner.discard).toHaveBeenCalledTimes(1);
  });

  it("says when the pages are made ready on the phone, then when each is read", async () => {
    const { services } = await scanSetup({ scanEngine: true });
    const progress: string[] = [];
    await services.importText(SCAN, (m) => progress.push(m));
    expect(progress.slice(0, 4)).toEqual([
      "Getting page 1 of 2 ready…",
      "Getting page 2 of 2 ready…",
      "Reading page 1 of 2…",
      "Reading page 2 of 2…",
    ]);
  });

  it("a server that reads the phone's words does not say it reads each page", async () => {
    const { services } = await scanSetup({ scanEngine: false });
    const progress: string[] = [];
    await services.importText(SCAN, (m) => progress.push(m));
    expect(progress.filter((m) => m.startsWith("Reading page"))).toEqual([]);
    expect(progress).toContain("Getting page 2 of 2 ready…");
  });

  it("the scan is called by its title", async () => {
    const { repo, services } = await scanSetup({
      scanEngine: true,
      ocrPage: { title: "De vuurtoren" },
    });
    expect((await repo.getText(await services.importText(SCAN)))?.title).toBe("De vuurtoren");
    const named = await services.importText({ ...SCAN, title: "Mijn boek" });
    expect((await repo.getText(named))?.title).toBe("Mijn boek");
  });

  it("a scan whose text was changed on the check screen is called by the checked text", async () => {
    const { repo, services } = await scanSetup({
      scanEngine: true,
      ocrPage: { title: "De vuurtoren", flags: [FLAG] },
    });
    const kept = await services.importText(SCAN, undefined, {
      review: async ({ text }) => ({ text, outline: [] }),
    });
    expect((await repo.getText(kept))?.title).toBe("De vuurtoren");
    const changed = await services.importText(SCAN, undefined, {
      review: async () => ({ text: "De zee\n\nHet huis is groot.", outline: [] }),
    });
    expect((await repo.getText(changed))?.title).toBe(titleFrom("De zee\n\nHet huis is groot."));
  });

  const PHOTO = {
    kind: "image" as const,
    file: new File([new Uint8Array([1, 2, 3])], "page.png", { type: "image/png" }),
  };
  const OUTLINE = [{ level: 1, text: "De vuurtoren", char: 0 }];

  it("a photo chosen on the computer goes through ocrPage with no hint", async () => {
    const { backend, repo, services } = await scanSetup({ scanEngine: true, layoutDetector: true });
    const id = await services.importText(PHOTO);
    expect(backend.ocrPageForms).toHaveLength(1);
    const form = backend.ocrPageForms[0]!;
    expect(form.get("n")).toBe("1");
    expect(form.get("hint")).toBeNull();
    expect(new Uint8Array(await (form.get("photo") as File).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(backend.ocrPagesBodies).toHaveLength(1);
    expect(backend.nlpCalls.filter((c) => c.startsWith("/ocr?"))).toEqual([]);
    expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
  });

  it("an older server without ocrPage falls back to ocr", async () => {
    for (const status of [404, 405, 503]) {
      const { backend, repo, services } = await scanSetup({
        layoutDetector: true,
        ocrPage: { status },
      });
      const id = await services.importText(PHOTO);
      expect(backend.ocrPagesBodies).toEqual([]);
      expect(backend.nlpCalls.filter((c) => c.startsWith("/ocr?"))).toHaveLength(1);
      expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
    }
  });

  it("a photo with several frames or of an unknown kind falls back to ocr", async () => {
    for (const status of [415, 422]) {
      const { backend, repo, services } = await scanSetup({
        layoutDetector: true,
        ocrPage: { status },
      });
      const id = await services.importText(PHOTO);
      expect(backend.ocrPageForms).toHaveLength(1);
      expect(backend.nlpCalls.filter((c) => c.startsWith("/ocr?"))).toHaveLength(1);
      expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
    }
  });

  it("without the layout detector a photo is read by ocr as before", async () => {
    // The rules setting or a broken model (false), a server older than the detector (absent),
    // no health answer.
    const servers: Parameters<typeof fakeBackend>[0][] = [
      { scanEngine: true, layoutDetector: false },
      { scanEngine: true },
      { healthDown: true },
    ];
    for (const server of servers) {
      const { backend, repo, services } = await scanSetup(server);
      const id = await services.importText(PHOTO);
      expect(backend.ocrPageForms).toEqual([]);
      expect(backend.nlpCalls.filter((c) => c.startsWith("/ocr?"))).toHaveLength(1);
      expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
    }
  });

  it("Cancel during a hanging health check ends a photo's or a scanned pdf's import", async () => {
    const pdf = { kind: "pdf" as const, file: new File(["%PDF"], "scan.pdf") };
    for (const input of [PHOTO, pdf]) {
      const { backend, services } = await scanSetup({ healthDown: "silent" });
      const cancel = new AbortController();
      const done = services.importText(input, undefined, { signal: cancel.signal });
      await vi.waitFor(() => expect(backend.healthCalls()).toBe(1));
      cancel.abort();
      await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
      expect(backend.nlpCalls.filter((c) => c.startsWith("/ocr"))).toEqual([]);
    }
  });

  it("on a server that sends no picture, a photo's check screen shows the photo on the computer", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:page");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const { services } = await scanSetup({ layoutDetector: true, ocrPage: { flags: [FLAG] } });
    const review = vi.fn(async (doc: OcrReviewDoc) => {
      expect(doc.pages).toEqual([{ n: 1 }]);
      expect(await doc.photo?.(1)).toEqual({ src: "blob:page" });
      expect(revoke).not.toHaveBeenCalled();
      return { text: doc.text, outline: doc.outline ?? [] };
    });
    await services.importText(PHOTO, undefined, { review });
    expect(review).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalledWith(PHOTO.file);
    expect(revoke).toHaveBeenCalledWith("blob:page");
  });

  it("a photo's check screen shows the page the server read, and ocrPages gets no picture", async () => {
    const image = "data:image/webp;base64,UklG";
    const { backend, services } = await scanSetup({
      layoutDetector: true,
      ocrPage: { flags: [FLAG], image },
    });
    const cancel = new AbortController();
    const review = vi.fn(async (doc: OcrReviewDoc) => {
      expect(await doc.photo?.(1)).toEqual({ src: image, width: 1000, height: 1400 });
      return { text: doc.text, outline: doc.outline ?? [] };
    });
    await services.importText(PHOTO, undefined, { review, signal: cancel.signal });
    expect(review).toHaveBeenCalledTimes(1);
    const sent = backend.ocrPagesBodies[0]?.pages as Record<string, unknown>[];
    expect(sent[0]).not.toHaveProperty("image");
    expect(backend.ocrPagesSignals[0]).not.toBeNull();
    cancel.abort();
    expect(backend.ocrPagesSignals[0]?.aborted).toBe(true);
  });

  it("an unchanged scan stores the server's outline", async () => {
    for (const input of [SCAN, PHOTO]) {
      const { repo, services } = await scanSetup({
        scanEngine: true,
        layoutDetector: true,
        ocrPage: { flags: [FLAG], outline: OUTLINE },
      });
      const id = await services.importText(input, undefined, {
        review: async (d) => ({ text: d.text, outline: d.outline ?? [] }),
      });
      expect((await repo.getText(id))?.outline).toEqual(OUTLINE);
      // Without a check screen the server's text is the text.
      const quiet = await services.importText(input);
      expect((await repo.getText(quiet))?.outline).toEqual(OUTLINE);
    }
  });

  /** What the check screen answers: the server's text with `decide` applied. */
  const check =
    (decide: (s: ReturnType<typeof initReview>) => ReturnType<typeof initReview>) =>
    async (d: OcrReviewDoc) => {
      const s = decide(initReview(d.text, d.flags, d));
      return { text: reviewText(s), outline: reviewOutline(s) };
    };

  it("an edited scan keeps its headings", async () => {
    for (const input of [SCAN, PHOTO]) {
      const { repo, services } = await scanSetup({
        scanEngine: true,
        layoutDetector: true,
        ocrPage: { flags: [FLAG], outline: OUTLINE },
      });
      const id = await services.importText(input, undefined, {
        review: check((s) => rebase(s, "De vuurtoren\n\nHet huis is klein.")),
      });
      const text = await repo.getText(id);
      expect(text?.content).toBe("De vuurtoren\n\nHet huis is klein.");
      expect(text?.outline).toEqual(OUTLINE);
    }
  });

  it("a heading the learner turned into text is not stored", async () => {
    for (const input of [SCAN, PHOTO]) {
      const { repo, services } = await scanSetup({
        scanEngine: true,
        layoutDetector: true,
        ocrPage: { flags: [FLAG], outline: OUTLINE },
      });
      const id = await services.importText(input, undefined, {
        review: check((s) => toggleHeading(s, 0)),
      });
      expect((await repo.getText(id))?.outline).toEqual([]);
    }
  });

  it("a brought-back running head is in the stored text", async () => {
    for (const input of [SCAN, PHOTO]) {
      const { repo, services } = await scanSetup({
        scanEngine: true,
        layoutDetector: true,
        ocrPage: {
          flags: [FLAG],
          outline: OUTLINE,
          leftOut: [{ page: 1, reason: "header", text: "Hoofdstuk 1", at: 0 }],
        },
      });
      const id = await services.importText(input, undefined, {
        review: check((s) => bringBack(s, 0)),
      });
      const text = await repo.getText(id);
      expect(text?.content).toBe("Hoofdstuk 1\n\nDe vuurtoren\n\nHet huis is groot.");
      expect(text?.outline).toEqual([{ level: 1, text: "De vuurtoren", char: 13 }]);
    }
  });

  it("an outline the server did not send stays unknown, unless the learner marks a heading", async () => {
    for (const input of [SCAN, PHOTO]) {
      const { repo, services } = await scanSetup({
        scanEngine: true,
        layoutDetector: true,
        ocrPage: { flags: [FLAG] },
      });
      const plain = await services.importText(input, undefined, { review: check((s) => s) });
      expect((await repo.getText(plain))?.outline).toBeUndefined();
      const marked = await services.importText(input, undefined, {
        review: check((s) => toggleHeading(s, 14)),
      });
      expect((await repo.getText(marked))?.outline).toEqual([
        { level: 2, text: "Het huis is groot.", char: 14 },
      ]);
    }
  });

  it("a saved scan's checked text stores no outline", async () => {
    const { repo, services } = await scanSetup({ scanEngine: true, ocrPage: { outline: OUTLINE } });
    const id = await services.importText({
      kind: "scan",
      scan: { id: "s1", pages: 2 },
      text: "De vuurtoren\n\nHet huis is klein.",
      textTitle: "De vuurtoren",
    });
    expect((await repo.getText(id))?.outline).toBeUndefined();
  });

  it("a scanned pdf stores the outline of its check", async () => {
    const outline = [{ level: 2, text: "Het huis is groot.", char: 0 }];
    const flags = [{ ...FLAG, start: 4, end: 8 }];
    const { repo, services } = await scanSetup({
      ocrResult: { outline, review: { pages: [], flags } },
    });
    const file = new File(["%PDF"], "scan.pdf", { type: "application/pdf" });
    const kept = await services.importText({ kind: "pdf", file }, undefined, {
      review: check((s) => s),
    });
    expect((await repo.getText(kept))?.outline).toEqual(outline);
    const changed = await services.importText({ kind: "pdf", file }, undefined, {
      review: check((s) => fixFlag(s, 0, "boot")),
    });
    expect((await repo.getText(changed))?.outline).toEqual([
      { level: 2, text: "Het boot is groot.", char: 0 },
    ]);
  });

  it("the check screen loads the phone's photos of a scan the server read one by one", async () => {
    const { scanner, services } = await scanSetup({ scanEngine: true, ocrPage: { flags: [FLAG] } });
    let shown: OcrReviewDoc | undefined;
    const review = vi.fn(async (doc: OcrReviewDoc) => {
      shown = doc;
      // No photo is loaded for the check screen before it asks for one.
      expect(scanner.photo).not.toHaveBeenCalledWith("s1", 1);
      expect(await doc.photo?.(2)).toEqual({
        src: "data:image/jpeg;base64,AAAA",
        width: 10,
        height: 14,
      });
      return { text: doc.text, outline: doc.outline ?? [] };
    });
    await services.importText(SCAN, undefined, { review });
    expect(shown?.pages).toEqual([{ n: 1 }, { n: 2 }]);
    expect(scanner.photo).toHaveBeenCalledWith("s1", 2);
    expect(scanner.photo).not.toHaveBeenCalledWith("s1", 1);
  });

  it("a page photo that cannot be loaded for the check screen keeps the import", async () => {
    const { scanner, services } = await scanSetup({ scanEngine: true, ocrPage: { flags: [FLAG] } });
    scanner.photo.mockImplementation(async (_id: string, _n: number, longSide?: number) => {
      if (!longSide) throw new Error("gone");
      return { src: "data:image/jpeg;base64,ABCD", width: 10, height: 14 };
    });
    const review = vi.fn(async (doc: OcrReviewDoc) => {
      await expect(doc.photo?.(1)).rejects.toThrow("gone");
      return { text: doc.text, outline: doc.outline ?? [] };
    });
    await expect(services.importText(SCAN, undefined, { review })).resolves.toBeTruthy();
  });

  it("the check screen opens after a scan with no flags, naming blank pages", async () => {
    const { services } = await scanSetup({ scanEngine: true, ocrPage: { blank: 2 } });
    const review = vi.fn(async ({ text }: { text: string }) => ({ text, outline: [] }));
    await services.importText(SCAN, undefined, { review });
    expect(review).toHaveBeenCalledTimes(1);
    const shown = review.mock.calls[0]?.[0] as unknown as {
      flags: unknown[];
      emptyPages: number[];
      pages: { n: number }[];
    };
    expect(shown.flags).toEqual([]);
    expect(shown.emptyPages).toEqual([2]);
    expect(shown.pages.map((p) => p.n)).toEqual([1, 2]);
  });

  it("a scan read from the phone's words names the pages where the phone read none", async () => {
    const { scanner, services } = await scanSetup({ scanEngine: false });
    scanner.read.mockImplementation(async (_id: string, n: number) =>
      pageWith(n, n === 1 ? [] : ["Het", "huis"]),
    );
    const review = vi.fn(async ({ text }: { text: string }) => ({ text, outline: [] }));
    await services.importText(SCAN, undefined, { review });
    const shown = review.mock.calls[0]?.[0] as unknown as { emptyPages: number[] };
    expect(shown.emptyPages).toEqual([1]);
  });

  it("Cancel stops the page uploads", async () => {
    const { backend, scanner, services } = await scanSetup({ scanEngine: true });
    const cancel = new AbortController();
    scanner.photo.mockImplementation(async (_id: string, n: number) => {
      if (n === 3) cancel.abort();
      return { src: "data:image/jpeg;base64,ABCD", width: 10, height: 14 };
    });
    await expect(
      services.importText({ kind: "scan", scan: { id: "s1", pages: 5 } }, undefined, {
        signal: cancel.signal,
      }),
    ).rejects.toBeInstanceOf(ImportCancelledError);
    expect(backend.ocrPageForms.map((f) => f.get("n"))).toEqual(["1", "2"]);
    expect(backend.ocrPagesBodies).toEqual([]);
    expect(backend.ocrTextBodies).toEqual([]);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("a server whose health check fails still gets the photos", async () => {
    const { backend, repo, services } = await scanSetup({ healthDown: true });
    const id = await services.importText(SCAN);
    expect(backend.ocrPageForms).toHaveLength(2);
    expect(backend.ocrPagesBodies).toHaveLength(1);
    expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
  });

  it("a server that reads no photos reads the scan from the phone's words", async () => {
    const { backend, repo, services } = await scanSetup({ scanEngine: false });
    const id = await services.importText(SCAN);
    expect(backend.ocrPageForms).toEqual([]);
    expect(backend.ocrTextBodies).toHaveLength(1);
    expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
  });

  it("a server without /ocr/page reads the scan from the phone's words", async () => {
    const { backend, repo, scanner, services } = await scanSetup({
      scanEngine: true,
      ocrPage: { status: 404 },
    });
    const id = await services.importText(SCAN);
    expect(backend.ocrPageForms).toHaveLength(1);
    expect(backend.ocrTextBodies).toHaveLength(1);
    expect(backend.ocrTextBodies[0]?.pages).toHaveLength(2);
    expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
    expect(scanner.discard).toHaveBeenCalledTimes(1);
  });

  it("a page that fails to upload reads the whole scan from the phone's words", async () => {
    for (const status of [undefined, 413]) {
      const { backend, repo, scanner, services } = await scanSetup({
        scanEngine: true,
        ocrPage: { failOn: status === undefined ? { n: 7 } : { n: 7, status } },
      });
      const progress: string[] = [];
      const id = await services.importText({ kind: "scan", scan: { id: "s1", pages: 8 } }, (m) =>
        progress.push(m),
      );
      expect(backend.ocrPageForms.map((f) => f.get("n"))).toEqual([
        "1",
        "2",
        "3",
        "4",
        "5",
        "6",
        "7",
      ]);
      expect(backend.ocrPagesBodies).toEqual([]);
      expect(backend.ocrTextBodies[0]?.pages).toHaveLength(8);
      expect(progress).toContain(scanFallbackNote(7));
      expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
      expect(scanner.discard).toHaveBeenCalledTimes(1);
    }
  });

  it("a page photo that is not a JPEG keeps the scan", async () => {
    const { backend, scanner, services } = await scanSetup({ scanEngine: true });
    scanner.photo.mockImplementation(async () => ({
      src: "https://example.org/page.jpg",
      width: 10,
      height: 14,
    }));
    await expect(services.importText(SCAN)).rejects.toThrow();
    expect(backend.ocrPageForms).toEqual([]);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("the Photo tab's note says when scanned pages are read from the phone's words", async () => {
    for (const [scanEngine, ocr, note] of [
      [true, true, null],
      [false, true, SCAN_WORDS_NO_SCANS],
      [false, false, SCAN_WORDS_NO_PHOTOS],
      // No scanEngine (built on 17 Dec): its /ocr/text reads the scan, so no "update" note.
      [undefined, true, null],
    ] as const) {
      const { services } = await scanSetup(scanEngine === undefined ? {} : { scanEngine, ocr });
      expect(await services.scanNote()).toBe(note);
    }
  });

  it("reads every page on the phone, sends only words, and adds the text", async () => {
    const { backend, repo, scanner, services } = await scanSetup({ scanEngine: false });
    const progress: string[] = [];
    const id = await services.importText(SCAN, (m) => progress.push(m));
    expect(progress).toEqual(
      expect.arrayContaining([
        "Getting page 1 of 2 ready…",
        "Getting page 2 of 2 ready…",
        "Cleaning up and checking the text…",
      ]),
    );
    expect(backend.ocrTextBodies).toHaveLength(1);
    expect(backend.ocrTextBodies[0]?.pages).toHaveLength(2);
    expect(backend.nlpCalls.filter((c) => c === "/ocr" || c.startsWith("/ocr?"))).toEqual([]);
    expect(backend.nlpCalls.filter((c) => c.startsWith("/thumbnail"))).toEqual([]);
    const text = await repo.getText(id);
    expect(text?.content).toBe("Het huis is groot.");
    expect(text?.sourceKind).toBe("image");
    expect(scanner.discard).toHaveBeenCalledTimes(1);
    expect(scanner.discard).toHaveBeenCalledWith("s1");
  });

  it("a scan's photos leave the phone as soon as its text is saved, before its analysis is stored", async () => {
    const { repo, scanner, services } = await scanSetup({ scanEngine: false });
    let seen: { id: string; analyzed: boolean }[] = [];
    scanner.discard.mockImplementation(async () => {
      seen = (await repo.listTexts()).map((t) => ({ id: t.id, analyzed: t.analyzed }));
    });
    const id = await services.importText(SCAN);
    // The text is in the library, its analysis not stored yet.
    expect(seen.find((t) => t.id === id)).toEqual({ id, analyzed: false });
  });

  it("shows the check screen with the phone's own photos", async () => {
    const { scanner, services } = await scanSetup({
      scanEngine: false,
      ocrText: { flags: [FLAG] },
    });
    const review = vi.fn(async (doc: OcrReviewDoc) => {
      expect((await doc.photo?.(1))?.src).toBe("data:image/jpeg;base64,AAAA");
      return { text: doc.text, outline: doc.outline ?? [] };
    });
    await services.importText(SCAN, undefined, { review });
    expect(scanner.photo).toHaveBeenCalledWith("s1", 1);
  });

  it("a server with /ocr/text but no scanEngine in its health reads the scan from the phone's words", async () => {
    const { backend, repo, services } = await scanSetup();
    const id = await services.importText(SCAN);
    expect(backend.ocrPageForms).toEqual([]);
    expect(backend.ocrTextBodies).toHaveLength(1);
    expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
  });

  it("an old server gets a clear message and the scan stays", async () => {
    const { scanner, services } = await scanSetup({ ocrText: { status: 404 } });
    await expect(services.importText(SCAN)).rejects.toThrow(OLD_SERVER_SCAN);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  const SAVED_SERVER = "Saved on your phone. Finish it here when your server can be reached.";

  it("no server: the scan is kept and said so", async () => {
    const { repo, scanner, services } = await scanSetup({ nlpDown: "unreachable" });
    const failed = services.importText(SCAN);
    await expect(failed).rejects.toBeInstanceOf(ScanKeptError);
    await expect(failed).rejects.toThrow(SAVED_SERVER);
    expect(scanner.read).toHaveBeenCalledWith("s1", 1);
    expect(scanner.read).toHaveBeenCalledWith("s1", 2);
    expect(scanner.keepText).not.toHaveBeenCalled();
    expect(scanner.discard).not.toHaveBeenCalled();
    expect((await repo.listTexts()).map((t) => t.id)).toEqual(["t1"]);
  });

  it("a timeout keeps the scan", async () => {
    const { backend, scanner, services } = await scanSetup({ nlpDown: "timeout" });
    await expect(services.importText(SCAN)).rejects.toThrow(SAVED_SERVER);
    expect(backend.ocrTextBodies).toEqual([]);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("a lost upload after a health check that got no answer keeps the scan without asking again", async () => {
    const { backend, scanner, services } = await scanSetup({
      healthDown: "unreachable",
      ocrPage: { failOn: { n: 1 } },
    });
    await expect(services.importText(SCAN)).rejects.toThrow(SAVED_SERVER);
    expect(backend.healthAfterUpload()).toBe(0);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("the health check after a lost upload stops on Cancel", async () => {
    const { services } = await scanSetup({
      scanEngine: true,
      healthDown: "hangs",
      ocrPage: { failOn: { n: 1 } },
    });
    const cancel = new AbortController();
    const done = services.importText(SCAN, undefined, { signal: cancel.signal });
    setTimeout(() => cancel.abort(), 20);
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
  });

  it("the health check after a lost upload gives up after a few seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { backend, services } = await scanSetup({
      scanEngine: true,
      healthDown: "hangs",
      ocrPage: { failOn: { n: 1 } },
    });
    const done = services.importText(SCAN);
    done.catch(() => {});
    await vi.waitFor(() => expect(backend.healthAfterUpload()).toBe(1));
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(done).rejects.toThrow(SAVED_SERVER);
  });

  it("a scan made away from home is kept, without sending the photos", async () => {
    const { backend, scanner, services } = await scanSetup({
      scanEngine: true,
      healthDown: "unreachable",
    });
    await expect(services.importText(SCAN)).rejects.toThrow(SAVED_SERVER);
    expect(backend.ocrPageForms).toEqual([]);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("a server slow to answer its first health check still reads the scan from the photos", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { backend, repo, services } = await scanSetup({
        scanEngine: true,
        healthDown: "slow",
      });
      const done = services.importText(SCAN);
      done.catch(() => {});
      await vi.advanceTimersByTimeAsync(8_000);
      const id = await done;
      expect(backend.ocrPageForms).toHaveLength(2);
      expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a first health check that gets no answer in 20 s sends the photos, and the first decides", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { backend, services } = await scanSetup({ scanEngine: true, healthDown: "silent" });
      const done = services.importText(SCAN);
      done.catch(() => {});
      await vi.advanceTimersByTimeAsync(19_000);
      expect(backend.ocrPageForms).toEqual([]);
      await vi.advanceTimersByTimeAsync(1_000);
      await done;
      expect(backend.ocrPageForms).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the first health check stops on Cancel", async () => {
    const { backend, services } = await scanSetup({ scanEngine: true, healthDown: "silent" });
    const cancel = new AbortController();
    const done = services.importText(SCAN, undefined, { signal: cancel.signal });
    setTimeout(() => cancel.abort(), 20);
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
    expect(backend.ocrPageForms).toEqual([]);
  });

  it("an engine error on /ocr/page reads the scan from the phone's words", async () => {
    const { backend, repo, scanner, services } = await scanSetup({
      scanEngine: true,
      ocrPage: { status: 500 },
    });
    const progress: string[] = [];
    const id = await services.importText(SCAN, (m) => progress.push(m));
    expect(backend.ocrPageForms).toHaveLength(1);
    expect(backend.ocrTextBodies[0]?.pages).toHaveLength(2);
    expect(progress).toContain(scanFallbackNote(1));
    expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
    expect(scanner.discard).toHaveBeenCalledTimes(1);
  });

  it("a gateway error on /ocr/page keeps the scan", async () => {
    for (const status of [502, 504]) {
      const { backend, scanner, services } = await scanSetup({
        scanEngine: true,
        ocrPage: { status },
      });
      await expect(services.importText(SCAN)).rejects.toThrow(SAVED_SERVER);
      expect(backend.ocrTextBodies).toEqual([]);
      expect(scanner.discard).not.toHaveBeenCalled();
    }
  });

  it("a page upload that is lost while the server answers still reads the scan", async () => {
    const { backend, repo, services } = await scanSetup({
      scanEngine: true,
      ocrPage: { failOn: { n: 2 } },
    });
    const id = await services.importText(SCAN);
    expect(backend.ocrTextBodies).toHaveLength(1);
    expect((await repo.getText(id))?.content).toBe("Het huis is groot.");
  });

  it("a checked text is kept when the server is away for the analysis", async () => {
    const { scanner, services } = await scanSetup({
      scanEngine: false,
      analyzeDown: true,
      ocrText: { flags: [FLAG] },
    });
    await expect(
      services.importText(SCAN, undefined, {
        review: async () => ({ text: "Het huis is klein.", outline: [] }),
      }),
    ).rejects.toThrow(SAVED_SERVER);
    expect(scanner.keepText).toHaveBeenCalledTimes(1);
    expect(scanner.keepText.mock.calls[0]?.slice(0, 2)).toEqual(["s1", "Het huis is klein."]);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it.each(["scan", "pdf", "image"] as const)(
    "Try again after a failed save uses the checked text of a %s and reads nothing again",
    async (kind) => {
      const flags = [{ ...FLAG, start: 4, end: 8 }];
      const { repo, scanner, services } = await scanSetup({
        scanEngine: true,
        analyzeFails: 500,
        ocrPage: { flags: [FLAG] },
        ocrResult: { review: { pages: [], flags } },
      });
      const file = new File(["x"], "blad.pdf");
      const jobs = createTextImports({ owners: null });
      const review = vi.fn<(doc: OcrReviewDoc) => void>();
      const run: ImportRun = (input, { onProgress, ...hooks }) => {
        const wait = (doc: OcrReviewDoc) => {
          review(doc);
          const checked = hooks.review(doc);
          jobs.answer(id, {
            text: "De zee\n\nHet huis is klein.",
            outline: [{ level: 1, text: "De zee", char: 0 }],
          });
          return checked;
        };
        return services.importText(input, onProgress, { ...hooks, review: wait });
      };
      let id = "";
      const first = jobs.start(kind === "scan" ? SCAN : { kind, file }, run);
      id = first.id;
      await expect(first.done).rejects.toThrow();
      expect(review).toHaveBeenCalledTimes(1);
      const photos = scanner.photo.mock.calls.length;
      const again = fakeBackend({ analyze: true, scanEngine: true });
      vi.stubGlobal("fetch", again.fetchFn);
      const text = await repo.getText(await jobs.retry(id, run));
      expect(text?.content).toBe("De zee\n\nHet huis is klein.");
      expect(text?.outline).toEqual([{ level: 1, text: "De zee", char: 0 }]);
      expect(review).toHaveBeenCalledTimes(1);
      expect(scanner.photo.mock.calls.length).toBe(photos);
      expect(again.nlpCalls.filter((c) => /ocr|extract/.test(c))).toEqual([]);
      expect(jobs.list()).toEqual([]);
    },
  );

  it("the server's title is kept with the checked text", async () => {
    const { scanner, services } = await scanSetup({
      scanEngine: true,
      analyzeDown: true,
      ocrPage: { title: "De vuurtoren", flags: [FLAG] },
    });
    await expect(
      services.importText(SCAN, undefined, { review: async ({ text }) => ({ text, outline: [] }) }),
    ).rejects.toThrow(SAVED_SERVER);
    expect(scanner.keepText).toHaveBeenCalledWith(
      "s1",
      "De vuurtoren\n\nHet huis is groot.",
      "De vuurtoren",
    );
  });

  it("a saved scan's checked text is called by the server's title it kept", async () => {
    const { repo, services } = await scanSetup();
    const draft = {
      kind: "scan" as const,
      scan: { id: "s1", pages: 2 },
      text: "Het huis is klein.",
      textTitle: "De vuurtoren",
    };
    expect((await repo.getText(await services.importText(draft)))?.title).toBe("De vuurtoren");
    const named = await services.importText({ ...draft, title: "Mijn boek" });
    expect((await repo.getText(named))?.title).toBe("Mijn boek");
  });

  it("a text the check screen did not show is not kept", async () => {
    const { scanner, services } = await scanSetup({ scanEngine: false, analyzeDown: true });
    await expect(services.importText(SCAN)).rejects.toThrow(SAVED_SERVER);
    expect(scanner.keepText).not.toHaveBeenCalled();
  });

  it("Finish of a scan kept before the check screen opens the check screen like a fresh scan", async () => {
    const { repo, scanner, services } = await scanSetup({ nlpDown: "unreachable" });
    const review = vi.fn(async (doc: OcrReviewDoc) => ({
      text: doc.text,
      outline: doc.outline ?? [],
    }));
    await expect(services.importText(SCAN, undefined, { review })).rejects.toThrow(SAVED_SERVER);
    expect(review).not.toHaveBeenCalled();
    expect(scanner.keepText).not.toHaveBeenCalled();
    // The server is back: Finish sends the saved scan as it is, with no checked text.
    vi.stubGlobal("fetch", fakeBackend({ analyze: true, scanEngine: true }).fetchFn);
    const id = await services.importText(SCAN, undefined, { review });
    expect(review).toHaveBeenCalledTimes(1);
    expect(review.mock.calls[0]?.[0].pages.map((p) => p.n)).toEqual([1, 2]);
    expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
    expect(scanner.discard).toHaveBeenCalledWith("s1");
  });

  it.each([
    ["an analysis the server refused", { analyzeFails: 422 }],
    ["a failed analysis", { analyzeFails: 500 }],
    ["an incomplete analysis", { analyzeFails: "incomplete" as const }],
  ])("%s does not keep the checked text", async (_name, fails) => {
    const { scanner, services } = await scanSetup({ ...fails, ocrText: { flags: [FLAG] } });
    const failed = services.importText(SCAN, undefined, {
      review: async () => ({ text: "Het huis is klein.", outline: [] }),
    });
    await expect(failed).rejects.toThrow();
    await expect(failed).rejects.not.toBeInstanceOf(ScanKeptError);
    expect(scanner.keepText).not.toHaveBeenCalled();
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it.each([
    ["Cancel", undefined],
    ["the one-hour stop", "time"],
  ])("%s after the check screen does not keep the checked text", async (_name, reason) => {
    const { scanner, services } = await scanSetup({
      analyzeDown: true,
      ocrText: { flags: [FLAG] },
    });
    const stop = new AbortController();
    await expect(
      services.importText(SCAN, undefined, {
        signal: stop.signal,
        review: async () => {
          stop.abort(reason);
          return { text: "Het huis is klein.", outline: [] };
        },
      }),
    ).rejects.toThrow();
    expect(scanner.keepText).not.toHaveBeenCalled();
  });

  it("a draft with checked text goes straight to the analysis", async () => {
    const { backend, repo, scanner, services } = await scanSetup({ scanEngine: true });
    const review = vi.fn(async ({ text }: { text: string }) => ({ text, outline: [] }));
    const id = await services.importText(
      { kind: "scan", scan: { id: "s1", pages: 2 }, text: "Het huis is klein." },
      undefined,
      { review },
    );
    expect(backend.ocrPageForms).toEqual([]);
    expect(backend.ocrPagesBodies).toEqual([]);
    expect(backend.ocrTextBodies).toEqual([]);
    expect(scanner.read).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    const text = await repo.getText(id);
    expect(text?.content).toBe("Het huis is klein.");
    expect(text?.sourceKind).toBe("image");
    expect(scanner.discard).toHaveBeenCalledWith("s1");
  });

  it("a failed analysis keeps the scan", async () => {
    const { scanner, services } = await scanSetup({ analyze: false });
    await expect(services.importText(SCAN)).rejects.toThrow();
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  describe("careful mode", () => {
    const corrected = { status: "corrected", result: { blocks: [] }, ms: 1 } as never;
    // The server's text "De vuurtoren\n\nHet huis is groot." over the pages of the scan.
    const BLOCKS = [
      { page: 1, kind: "title", text: "De vuurtoren", offset: 0 },
      { page: 2, kind: "para", text: "Het huis", offset: 14 },
      { page: 2, kind: "para", text: "is groot.", offset: 23 },
      { page: 3, kind: "para", text: "Het einde", offset: 33 },
    ];
    const LEFT_OUT = [{ page: 2, reason: "number", text: "12", at: 32 }];

    /** Texts whose careful calls go to `careful`, and whose photos become `image`. */
    async function carefulSetup(
      backendOpts: Parameters<typeof fakeBackend>[0],
      careful: (...a: unknown[]) => Promise<unknown>,
      image = vi.fn(async () => ({ mediaType: "image/jpeg" as const, data: "JPEG" })),
    ) {
      const backend = fakeBackend({ analyze: true, scanEngine: true, ...backendOpts });
      const repo = await createRepository(await createNodeDriver());
      repoToClose = repo;
      const scanner = fakeScanner();
      const client = new NlpClient({
        url: "https://pc/nlp",
        fetch: backend.fetchFn as unknown as typeof globalThis.fetch,
      });
      const texts = createLiveTexts({
        repo,
        settings: async () => DEFAULT_SETTINGS,
        nlp: async () => client,
        learner: createLearnerCache(repo, async () => "nl" as const),
        dictionary: {} as never,
        autoCover: async () => undefined,
        pageScanner: () => scanner as unknown as PageScanner,
        careful: careful as never,
        carefulImage: image,
      });
      return { backend, repo, scanner, image, services: texts.services };
    }
    const keep = async (d: OcrReviewDoc) => ({ text: d.text, outline: d.outline ?? [] });

    it("careful: without the tick no page goes to the provider", async () => {
      const careful = vi.fn(async () => corrected);
      const { services } = await carefulSetup({ ocrPage: { blocks: BLOCKS } }, careful);
      const review = vi.fn(keep);
      await services.importText(SCAN, undefined, { review });
      await services.importText(SCAN, undefined, { review, careful: false });
      expect(careful).not.toHaveBeenCalled();
      expect(review.mock.calls[0]?.[0].careful).toBeUndefined();
    });

    it("careful: with the tick each page is sent with its blocks and photo", async () => {
      const careful = vi.fn(async () => corrected);
      const { scanner, services } = await carefulSetup(
        { ocrPage: { blocks: BLOCKS, leftOut: LEFT_OUT, flags: [FLAG, FLAG] } },
        careful,
      );
      const review = vi.fn(keep);
      const cancel = new AbortController();
      const progress: string[] = [];
      await services.importText(SCAN, (m) => progress.push(m), {
        review,
        careful: true,
        signal: cancel.signal,
      });
      expect(careful.mock.calls).toEqual([
        [
          {
            n: 1,
            blocks: [{ id: "1", kind: "title", text: "De vuurtoren" }],
            leftOut: [],
            image: { mediaType: "image/jpeg", data: "ABCD" },
          },
          { flags: 2, signal: cancel.signal },
        ],
        [
          {
            n: 2,
            blocks: [
              { id: "1", kind: "para", text: "Het huis" },
              { id: "2", kind: "para", text: "is groot." },
            ],
            leftOut: [{ reason: "number", text: "12" }],
            image: { mediaType: "image/jpeg", data: "ABCD" },
          },
          { flags: 0, signal: cancel.signal },
        ],
      ]);
      expect(scanner.photo).toHaveBeenCalledWith("s1", 2, 2000);
      expect(progress).toEqual(
        expect.arrayContaining([
          "Correcting page 1 of 2 with AI…",
          "Correcting page 2 of 2 with AI…",
        ]),
      );
      expect(review.mock.calls[0]?.[0].careful).toEqual([
        { n: 1, outcome: corrected },
        { n: 2, outcome: corrected },
      ]);
    });

    it("careful: a provider error on page 2 of 3 leaves pages 1 and 3 corrected and page 2 unchanged", async () => {
      const careful = vi.fn(async (page: unknown) => {
        if ((page as { n: number }).n === 2) throw new Error("The provider is busy.");
        return corrected;
      });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { repo, services } = await carefulSetup({ ocrPage: { blocks: BLOCKS } }, careful);
      const review = vi.fn(keep);
      const id = await services.importText(
        { kind: "scan", scan: { id: "s1", pages: 3 } },
        undefined,
        {
          review,
          careful: true,
        },
      );
      expect(careful).toHaveBeenCalledTimes(3);
      expect(review.mock.calls[0]?.[0].careful).toEqual([
        { n: 1, outcome: corrected },
        { n: 2, outcome: { status: "unchanged", reason: "provider" } },
        { n: 3, outcome: corrected },
      ]);
      expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
    });

    it("careful: Cancel stops the careful calls", async () => {
      const cancel = new AbortController();
      const careful = vi.fn(
        (_page: unknown, opts: unknown) =>
          new Promise((_, reject) => {
            const signal = (opts as { signal: AbortSignal }).signal;
            signal.addEventListener("abort", () => reject(signal.reason));
          }),
      );
      const { services } = await carefulSetup({ ocrPage: { blocks: BLOCKS } }, careful);
      const review = vi.fn(keep);
      const done = services.importText(SCAN, undefined, {
        review,
        careful: true,
        signal: cancel.signal,
      });
      await vi.waitFor(() => expect(careful).toHaveBeenCalledTimes(1));
      cancel.abort();
      await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
      expect(careful).toHaveBeenCalledTimes(1);
      expect(review).not.toHaveBeenCalled();
    });

    it("careful: a computer photo sends the page the server read, and opens the check screen", async () => {
      const preview = "data:image/webp;base64,UklG";
      const careful = vi.fn<(page: unknown) => Promise<unknown>>(async () => corrected);
      const { image, services } = await carefulSetup(
        { layoutDetector: true, ocrPage: { blocks: BLOCKS.slice(0, 1), image: preview } },
        careful,
      );
      const review = vi.fn(keep);
      await services.importText(PHOTO, undefined, { review, careful: true });
      expect(image).toHaveBeenCalledWith(preview);
      expect(careful.mock.calls[0]?.[0]).toMatchObject({
        n: 1,
        image: { mediaType: "image/jpeg", data: "JPEG" },
      });
      // No word looks misread: the check screen still opens, for the changes.
      expect(review).toHaveBeenCalledTimes(1);
      expect(review.mock.calls[0]?.[0].careful).toEqual([{ n: 1, outcome: corrected }]);
    });

    it("careful: a computer photo from a server that sends no picture sends the photo itself", async () => {
      const careful = vi.fn(async () => corrected);
      const { image, services } = await carefulSetup(
        { layoutDetector: true, ocrPage: { blocks: BLOCKS.slice(0, 1) } },
        careful,
      );
      await services.importText(PHOTO, undefined, { review: keep, careful: true });
      expect(image).toHaveBeenCalledWith(PHOTO.file);
      expect(careful).toHaveBeenCalledTimes(1);
    });

    it("careful: a page with no blocks is not sent and stays as read", async () => {
      const careful = vi.fn(async () => corrected);
      const { services } = await carefulSetup(
        { ocrPage: { blocks: BLOCKS.filter((b) => b.page !== 2) } },
        careful,
      );
      const review = vi.fn(keep);
      await services.importText({ kind: "scan", scan: { id: "s1", pages: 3 } }, undefined, {
        review,
        careful: true,
      });
      expect(careful).toHaveBeenCalledTimes(2);
      expect(review.mock.calls[0]?.[0].careful).toEqual([
        { n: 1, outcome: corrected },
        { n: 2, outcome: { status: "unchanged", reason: "empty" } },
        { n: 3, outcome: corrected },
      ]);
    });

    it("careful: a photo the AI could not check opens the check screen, also without flags", async () => {
      const careful = vi.fn(async () => ({ status: "unchanged", reason: "not-json" }) as never);
      const { repo, services } = await carefulSetup(
        { layoutDetector: true, ocrPage: { blocks: BLOCKS.slice(0, 1) } },
        careful,
      );
      const review = vi.fn(keep);
      const id = await services.importText(PHOTO, undefined, { review, careful: true });
      expect(careful).toHaveBeenCalledTimes(1);
      // The check screen says the page was not checked.
      expect(review).toHaveBeenCalledTimes(1);
      expect(review.mock.calls[0]?.[0].careful).toEqual([
        { n: 1, outcome: { status: "unchanged", reason: "not-json" } },
      ]);
      expect((await repo.getText(id))?.content).toBe("De vuurtoren\n\nHet huis is groot.");
    });

    it("careful: a photo the server reads the old way is not sent, and the check screen says so", async () => {
      const careful = vi.fn(async () => corrected);
      const { services } = await carefulSetup(
        {
          layoutDetector: true,
          ocrPage: { status: 503 },
          ocrResult: { review: { pages: [], flags: [FLAG] } },
        },
        careful,
      );
      const review = vi.fn(keep);
      await services.importText(PHOTO, undefined, { review, careful: true });
      expect(careful).not.toHaveBeenCalled();
      expect(review.mock.calls[0]?.[0].carefulSkipped).toBe(true);
      // Not ticked: nothing to say.
      await services.importText(PHOTO, undefined, { review });
      expect(review.mock.calls[1]?.[0].carefulSkipped).toBeUndefined();
    });
  });
});

describe("live text import, tried again", () => {
  it("a text whose analysis failed is not left behind, even when its clean-up fails to save", async () => {
    // The fake server cannot analyse, and the disk fails once, on the clean-up's TextDeleted.
    const { repo, services } = await setup(fakeBackend({}), KNOWN, [], (d) =>
      failOnce(d, (type) => type === "TextDeleted"),
    );
    repoToClose = repo;
    const input = { kind: "paste" as const, content: "Een kat zit op de mat." };
    await expect(services.importText(input)).rejects.toThrow();
    await expect(services.importText(input)).rejects.toThrow();
    expect((await repo.listTexts()).map((t) => t.id)).toEqual(["t1"]);
  });
});

describe("live bundled analysis", () => {
  it("a story synced from another device opens from Your texts with its bundled analysis, no server", async () => {
    const backend = fakeBackend({});
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const [s] = await loadStories();
    // The desktop's TextImported, synced: the phone has the text, not its analysis.
    await repo.append({
      type: "TextImported",
      textId: `story:nl:${s!.slug}`,
      title: s!.title,
      lang: "nl",
      source: { kind: "paste", ref: `story:${s!.slug}` },
      content: s!.content,
    });
    const view = await services.getReading(`story:nl:${s!.slug}`);
    expect(view?.tokens).toHaveLength(s!.tokens.length);
    expect(backend.nlpCalls.filter((c) => c.startsWith("/analyze"))).toEqual([]);
    expect((await repo.getText(`story:nl:${s!.slug}`))?.tokens).toHaveLength(s!.tokens.length);
  });

  it("a synced story whose text differs from the bundle goes to the language server", async () => {
    const backend = fakeBackend({});
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const [s] = await loadStories();
    await repo.append({
      type: "TextImported",
      textId: `story:nl:${s!.slug}`,
      title: s!.title,
      lang: "nl",
      source: { kind: "paste", ref: `story:${s!.slug}` },
      content: `${s!.content} Een zin meer.`,
    });
    // The fake server cannot analyse: the request is what counts here.
    await services.getReading(`story:nl:${s!.slug}`).catch(() => undefined);
    expect(backend.nlpCalls.filter((c) => c.startsWith("/analyze"))).toEqual(["/analyze/text"]);
  });

  it("the bundled analysis stored on opening never replaces another device's analysis", async () => {
    const backend = fakeBackend({});
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const [s] = await loadStories();
    const id = `story:nl:${s!.slug}`;
    const imported = {
      type: "TextImported" as const,
      textId: id,
      title: s!.title,
      lang: "nl",
      source: { kind: "paste" as const, ref: `story:${s!.slug}` },
      content: s!.content,
    };
    const desktop = await createRepository(await createNodeDriver());
    await desktop.append(imported);
    await desktop.saveTextAnalysis({
      textId: id,
      contentHash: contentHash(s!.content),
      tokens: s!.tokens,
      analyzerVersion: "a2-newer",
    });
    await repo.append(imported);
    await services.getReading(id);
    await desktop.saveTextBundle((await repo.textBundle(id))!);
    expect((await desktop.getText(id))?.analyzerVersion).toBe("a2-newer");
    await desktop.close();
  });

  it("a topic cloze on a story sentence shows the story's English, not the translator's", async () => {
    const backend = fakeBackend({});
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const s = (await loadStories()).find((x) =>
      x.grammar?.some((h) => h.topic === "prepositions"),
    )!;
    const id = `story:nl:${s.slug}`;
    await repo.append({
      type: "TextImported",
      textId: id,
      title: s.title,
      lang: "nl",
      source: { kind: "paste", ref: `story:${s.slug}` },
      content: s.content,
    });
    // The bundle's analysis, stored as opening the story stores it (no background re-analysis).
    await repo.saveTextAnalysis({
      textId: id,
      contentHash: contentHash(s.content),
      tokens: s.tokens,
      analyzerVersion: s.analyzerVersion,
    });
    const exs = await services.startTopicPractice({
      detects: ["prepositions"],
      kinds: ["topic-cloze"],
      topicId: "prepositions",
    });
    expect(exs.length).toBeGreaterThan(0);
    const english = new Set(s.sentences.map(([, , en]) => en));
    for (const e of exs) expect(english).toContain(e.prompt.translation);
  });

  it("bundled stories are re-analysed one at a time, as the reader opens them, never all at once", async () => {
    const backend = fakeBackend({ analyzer: "a9-server" });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const some = (await loadStories()).slice(0, 4);
    for (const s of some) {
      const text = { id: `story:nl:${s.slug}`, content: s.content };
      await repo.append({
        type: "TextImported",
        textId: text.id,
        title: s.title,
        lang: "nl",
        source: { kind: "paste", ref: `story:${s.slug}` },
        content: s.content,
      });
      await repo.saveTextBundle(asOldest(text, s));
    }
    const analyses = () => backend.nlpCalls.filter((c) => c.startsWith("/analyze"));
    // Words plans every text: none of them goes to the server.
    await services.wordsToDecide({});
    // The reader opens one: that one is re-analysed in the background.
    await services.getReading(`story:nl:${some[0]!.slug}`);
    await vi.waitFor(() => expect(analyses()).toHaveLength(1));
  });
});

describe("live word meanings", () => {
  // schuur: a derivation guess; brug: unknown to the dictionary; tuin: a dictionary word.
  const dict = {
    schuur: [
      {
        pos: "noun",
        article: "de",
        glosses: ["scourer"],
        origin: "derivation",
        formed: "schuren + -er",
      },
    ],
    brug: [],
  };
  const aligned = { schuur: "barn", brug: "bridge", tuin: "garden" };
  const tokenOf = (text: string) => tokenize(TEXT).find((t) => t.text === text)!.i;

  it("puts the sentence's meaning above a guess from the word's parts that it contradicts", async () => {
    const backend = fakeBackend({ dict, aligned });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const entry = await services.inspect(textId, tokenOf("schuur"));
    // "schuren + -er" guessed "scourer"; the sentence says "barn" (and schuur is a barn).
    expect(entry.glosses).toEqual(["barn", "scourer"]);
    expect(entry.glossNote).toBe("in this sentence");
    // the alignment request also brought the sentence translation: no second request
    expect(entry.sentenceTranslation).toBe("EN: De schuur is mooi.");
    expect(backend.nlpCalls.filter((c) => c === "/translate")).toHaveLength(0);
  });

  it("puts a confident meaning in the sentence above a compound guess", async () => {
    const compound = {
      gracht: [
        {
          pos: "noun",
          article: "de",
          glosses: ["grace slot"],
          compound: true,
          origin: "compound",
          formed: "gra + cht",
        },
      ],
    };
    const backend = fakeBackend({ dict: { ...dict, ...compound }, aligned: { gracht: "canal" } });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const entry = await services.inspect(textId, tokenOf("gracht"));
    expect(entry.glosses).toEqual(["canal", "grace slot"]);
    expect(entry.glossNote).toBe("in this sentence");
    const inline = await services.glosses(textId, [tokenOf("gracht")]);
    expect(inline[tokenOf("gracht")]).toEqual({ text: "canal", note: "in this sentence" });
  });

  it("uses the meaning in the sentence when the dictionary has nothing", async () => {
    const backend = fakeBackend({ dict, aligned });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const entry = await services.inspect(textId, tokenOf("brug"));
    expect(entry.glosses).toEqual(["bridge"]);
    expect(entry.glossNote).toBe("in this sentence");
    expect(entry.sentenceGloss).toBeUndefined();
  });

  it("lets the sentence pick the meaning of a word the dictionary knows too", async () => {
    const backend = fakeBackend({ dict, aligned });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const entry = await services.inspect(textId, tokenOf("tuin"));
    // The dictionary's meaning is nowhere in the sentence's English; the aligned word is.
    expect(entry.glosses).toEqual(["garden", "tuin (dictionary)"]);
    expect(entry.glossNote).toBe("in this sentence");
  });

  it("opens a meaning's own card, not the word's card, when the meaning has one", async () => {
    const backend = fakeBackend({
      dict: { tuin: [{ pos: "noun", article: "de", glosses: ["garden", "yard"] }] },
      aligned: { tuin: "garden" },
    });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const deck = { name: "Vuurtoren · Woorden 1–500", options: DEFAULT_DECK_OPTIONS };
    const garden = meaningKey("tuin", "garden");
    const note = (id: number, key: string, gloss: string) => ({
      id,
      notetypeId: VUURTOREN_NOTETYPE.id,
      fields: ["de tuin", gloss, "", "", ""],
      tags: [],
      key,
      gloss,
    });
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [VUURTOREN_NOTETYPE],
      decks: [deck],
      notes: [note(10, "tuin", "yard"), note(12, garden, "garden")],
      cards: [
        { id: 11, noteId: 10, ord: 0, deck: deck.name, position: 1 },
        { id: 13, noteId: 12, ord: 0, deck: deck.name, position: 2 },
      ],
    });
    const entry = await services.inspect(textId, tokenOf("tuin"));
    expect(entry.key).toBe(garden);
    expect(entry.anki.noteIds).toEqual([12]);
    expect(entry.inAnki).toBe(true);
  });

  it("offers the meaning a sentence uses when the dictionary's gloss is longer than the English", async () => {
    const backend = fakeBackend({
      dict: { tuin: [{ pos: "noun", article: "de", glosses: ["fence, hedge", "a garden, yard"] }] },
      aligned: { tuin: "gardens" },
    });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const entry = await services.inspect(textId, tokenOf("tuin"));
    expect(entry.meaning?.gloss).toBe("a garden, yard");
    expect(entry.senseHere).toBe("a garden, yard");
    expect(entry.key).toBe(meaningKey("tuin", "a garden, yard"));
    // The new card teaches the meaning the button names, not the sentence's wording.
    expect(entry.studyGloss).toBe("a garden, yard");
    await services.addToAnki(entry);
    const card = (await repo.nativeWordNotes("nl")).find((n) => n.note.key === entry.key);
    expect(card?.note.gloss).toBe("a garden, yard");
  });

  it("leaves the card as it was in Anki mode: no meaning decided, none marked", async () => {
    const backend = fakeBackend({
      dict: { tuin: [{ pos: "noun", article: "de", glosses: ["fence, hedge", "a garden, yard"] }] },
      aligned: { tuin: "gardens" },
    });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const entry = await services.inspect(textId, tokenOf("tuin"));
    expect(entry.meaning).toBeUndefined();
    expect(entry.senseHere).toBeUndefined();
    expect(entry.key).toBe("tuin");
    // No Study per meaning either: meanings are for your own cards only.
    expect(entry.senseCards).toBeUndefined();
  });

  it("gives inline glosses with a note for guesses", async () => {
    const backend = fakeBackend({ dict, aligned });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    const idx = ["schuur", "brug", "tuin"].map(tokenOf);
    const glosses = await services.glosses(textId, idx);
    expect(glosses[idx[0]!]).toEqual({ text: "barn", note: "in this sentence" });
    expect(glosses[idx[1]!]).toEqual({ text: "bridge", note: "in this sentence" });
    expect(glosses[idx[2]!]).toEqual({ text: "garden", note: "in this sentence" });
  });
});

describe("a gloss is the word's meaning in its sentence (Gloss mode)", () => {
  const SENTENCES = "Hij roept alle mannen. Ze denken lang na.";
  // The dictionary's entries as the language server gives them (pack 2026.12.1).
  const dict = {
    al: [
      { pos: "det", glosses: ["all, all of"] },
      { pos: "adv", glosses: ["already", "yet"] },
      { pos: "conj", glosses: ["even if"] },
    ],
    ze: [
      {
        pos: "pron",
        glosses: [
          "unstressed form of zij (\u201cshe\u201d) (feminine singular subject)",
          "unstressed form of zij (\u201cthey\u201d) (plural subject)",
        ],
      },
    ],
  };

  it("the determiner 'alle' is 'all' and 'Ze' with a plural verb 'they', whatever the starter cards say", async () => {
    const backend = fakeBackend({ dict });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const profile = { ...defaultProfile("nl"), mode: "native" as const };
    await repo.append({ type: "LanguageProfileSet", profile });
    const plain = tokenize(SENTENCES);
    const at = (surface: string) => plain.find((t) => t.text === surface)!.i;
    const tokens = plain.map((t) =>
      t.text === "alle"
        ? { ...t, lemma: "al", pos: "DET" }
        : t.text === "Ze"
          ? { ...t, pos: "PRON", morph: "Person=3|PronType=Prs", dep: "nsubj", head: at("denken") }
          : t.text === "denken"
            ? { ...t, pos: "VERB", morph: "Number=Plur|Tense=Pres|VerbForm=Fin", dep: "ROOT" }
            : t,
    );
    await repo.append({
      type: "TextImported",
      textId: "koe",
      title: "De koe",
      lang: "nl",
      source: { kind: "paste" },
      content: SENTENCES,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "koe",
      contentHash: contentHash(SENTENCES),
      tokens,
    });
    // The starter cards: "al" is the adverb ("already"), "ze" is "she".
    const starter = (await loadStarterWords()).filter((w) => w.word === "al" || w.word === "ze");
    expect(starter.map((w) => w.gloss).sort()).toEqual(["already", "she"]);
    await addStarterWords((e) => repo.append(e), {
      lang: "nl",
      words: starter,
      levels: [1],
      held: new Map(),
      tags: profile.tags,
    });
    const glosses = await services.glosses("koe", [at("alle"), at("Ze")]);
    expect(glosses[at("alle")]).toEqual({ text: "all" });
    expect(glosses[at("Ze")]).toEqual({ text: "they" });
    // The word sheet lists the determiner's meaning first, not the adverb card's.
    expect((await services.inspect("koe", at("alle"))).glosses[0]).toBe("all, all of");
  });

  it("the pronoun 'het' is 'it' and a card of its own, the article keeps the card 'the'", async () => {
    const IT = "it; third-person singular neuter subjective personal pronoun";
    const backend = fakeBackend({
      dict: {
        het: [
          { pos: "article", glosses: ["the"] },
          {
            pos: "pron",
            glosses: [IT, "it; third-person singular neuter objective personal pronoun"],
          },
        ],
      },
    });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const profile = { ...defaultProfile("nl"), mode: "native" as const };
    await repo.append({ type: "LanguageProfileSet", profile });
    const content = "Het regent. Ik zie het huis.";
    const tokens = tokenize(content).map((t) =>
      t.text === "Het" ? { ...t, pos: "PRON" } : t.text === "het" ? { ...t, pos: "DET" } : t,
    );
    await repo.append({
      type: "TextImported",
      textId: "regen",
      title: "Regen",
      lang: "nl",
      source: { kind: "paste" },
      content,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "regen",
      contentHash: contentHash(content),
      tokens,
    });
    const at = (surface: string) => tokens.find((t) => t.text === surface)!.i;
    await repo.saveTextExtras({
      textId: "regen",
      contentHash: contentHash(content),
      analyzerVersion: null,
      madeAt: 1,
      mtModel: "opus-mt-nl-en",
      sentences: [{ sent: 0, english: "It rains.", pairs: [], align: [[at("Het"), "It", 0.9]] }],
    });
    const starter = (await loadStarterWords()).filter((w) => w.word === "het");
    expect(starter.map((w) => w.gloss)).toEqual(["the"]);
    await addStarterWords((e) => repo.append(e), {
      lang: "nl",
      words: starter,
      levels: [1],
      held: new Map(),
      tags: profile.tags,
    });
    expect((await services.glosses("regen", [at("Het")]))[at("Het")]).toEqual({ text: "it" });
    const it = await services.inspect("regen", at("Het"));
    expect(it.glosses[0]).toBe("it");
    expect(it.key).toBe(meaningKey("het", IT));
    expect(it.studyGloss).toBe(IT);
    const the = await services.inspect("regen", at("het"));
    expect(the.glosses[0]).toBe("the");
    expect(the.key).toBe("het");
    // Words to decide lists the meaning that was read, beside the card the learner has.
    const rows = await services.wordsToDecide({});
    expect(rows.map((r) => r.key).filter((k) => k.startsWith("het"))).toEqual([
      meaningKey("het", IT),
    ]);
  });
});

describe("a starter card keeps its meaning", () => {
  const HOUDEN = "Hij hield van mooie kleren. Ik houd het geld.";
  const senses = [
    "to keep, preserve",
    "to keep, to care for",
    "to hold, to be engaged in",
    "to hold, to have, to organise (an event)",
    "to love; to like",
  ];
  /** Starter note ids (starter.ts): rank × 2 above the base, second meanings a billion higher. */
  const HOUDEN_NOTE = 1_000_000_000_000 + 93 * 2;
  const LOVE_NOTE = 1_001_000_000_000 + 93 * 2;
  const LOVE = meaningKey("houden", "to love; to like");

  /** A native learner with houden's starter cards of these levels, reading a text with houden. */
  async function withHouden(
    levels: number[],
    aligned: Record<string, string> = { hield: "loved", houd: "keep" },
  ) {
    const backend = fakeBackend({ dict: { houden: [{ pos: "verb", glosses: senses }] }, aligned });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const profile = { ...defaultProfile("nl"), mode: "native" as const };
    await repo.append({ type: "LanguageProfileSet", profile });
    const tokens = tokenize(HOUDEN).map((t) =>
      t.text === "hield" || t.text === "houd" ? { ...t, lemma: "houden", pos: "VERB" } : t,
    );
    await repo.append({
      type: "TextImported",
      textId: "h",
      title: "Houden",
      lang: "nl",
      source: { kind: "paste" },
      content: HOUDEN,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "h",
      contentHash: contentHash(HOUDEN),
      tokens,
    });
    const houden = (await loadStarterWords()).find((w) => w.word === "houden")!;
    if (levels.length)
      await addStarterWords((e) => repo.append(e), {
        lang: "nl",
        words: [houden],
        levels,
        held: new Map(),
        tags: profile.tags,
      });
    const at = (surface: string) => tokens.find((t) => t.text === surface)!.i;
    const notes = async () => (await repo.nativeWordNotes("nl")).map((n) => n.note);
    return { repo, services, houden, at, notes };
  }

  it("adds the starter's own second card early, and the level later adds no second one", async () => {
    const { services, houden, at, notes } = await withHouden([1]);
    const entry = await services.inspect("h", at("hield"));
    expect(entry.key).toBe(LOVE);
    expect(entry.meaning).toEqual({ gloss: "to love; to like", wordKey: "houden" });
    expect(entry.senseHere).toBe("to love; to like");
    expect(entry.anki.status).toBe("absent");
    await services.addToAnki(entry);
    const after = await notes();
    // houden's own card is as it was.
    const own = after.filter((n) => n.key === "houden");
    expect(own.map((n) => [n.id, n.gloss])).toEqual([[HOUDEN_NOTE, houden.gloss]]);
    // The second meaning is the starter's own note: its id, English and sentence.
    const love = after.filter((n) => n.key === LOVE);
    expect(love.map((n) => [n.id, n.gloss, n.sentence])).toEqual([
      [LOVE_NOTE, houden.second!.gloss, houden.second!.sentence],
    ]);
    expect((await services.inspect("h", at("hield"))).anki.noteIds).toEqual([LOVE_NOTE]);
    // Level 2 holds that meaning: it is skipped, not added twice.
    await services.addStarterLevels({ levels: [2] });
    expect((await notes()).filter((n) => n.key === LOVE)).toHaveLength(1);
    expect((await services.inspect("h", at("hield"))).anki.cardIds).toEqual([LOVE_NOTE + 1]);
  });

  it("studies the second card the learner holds, and leaves the word's card alone", async () => {
    const { services, houden, at, notes } = await withHouden([1, 2]);
    const entry = await services.inspect("h", at("hield"));
    expect(entry.key).toBe(LOVE);
    expect(entry.anki.status).toBe("new");
    expect(entry.anki.noteIds).toEqual([LOVE_NOTE]);
    await services.learnNext(entry);
    const after = await notes();
    expect(after).toHaveLength(2);
    expect(after.find((n) => n.id === HOUDEN_NOTE)).toMatchObject({
      key: "houden",
      gloss: houden.gloss,
    });
  });

  it("studies the word's own card when the sentence uses its meaning", async () => {
    const { services, at } = await withHouden([1]);
    const entry = await services.inspect("h", at("houd"));
    expect(entry.key).toBe("houden");
    expect(entry.meaning).toBeUndefined();
    expect(entry.senseHere).toBeUndefined();
    expect(entry.anki.status).toBe("new");
    expect(entry.anki.noteIds).toEqual([HOUDEN_NOTE]);
  });

  it("names the card the main button studies: the word card's own English, or the meaning's", async () => {
    const { services, houden, at } = await withHouden([1]);
    expect((await services.inspect("h", at("houd"))).studyGloss).toBe(houden.gloss);
    expect((await services.inspect("h", at("hield"))).studyGloss).toBe("to love; to like");
    expect((await services.inspectWord("houden")).studyGloss).toBe(houden.gloss);
  });

  it("offers another meaning of a word already studied as a card of its own", async () => {
    const { services, at, notes } = await withHouden([1]);
    await services.markKnown(await services.inspect("h", at("houd")));
    const entry = await services.inspect("h", at("hield"));
    expect(entry.key).toBe(LOVE);
    expect(entry.senseHere).toBe("to love; to like");
    expect(entry.anki.status).toBe("absent");
    await services.addToAnki(entry);
    expect((await notes()).map((n) => [n.id, n.key]).sort()).toEqual([
      [HOUDEN_NOTE, "houden"],
      [LOVE_NOTE, LOVE],
    ]);
  });

  it("knows a second meaning with no starter level as the starter's note, and the word stays meanings only", async () => {
    const { services, at, notes } = await withHouden([]);
    const entry = await services.inspect("h", at("hield"));
    expect(entry.key).toBe(LOVE);
    await services.markKnown(entry);
    expect((await notes()).map((n) => [n.id, n.key])).toEqual([[LOVE_NOTE, LOVE]]);
    // The word as a whole offers no card of its own (it is studied as meanings).
    const word = await services.inspectWord("houden");
    expect(word.anki.status).toBe("absent");
    expect(word.studiedMeanings?.map((m) => m.key)).toEqual([LOVE]);
  });

  it("offers no card for the word as a whole in the reader once it is studied as meanings", async () => {
    // "houd" has no English here: no meaning of the sentence applies.
    const { services, at } = await withHouden([], { hield: "loved" });
    await services.addToAnki(await services.inspect("h", at("hield")));
    const entry = await services.inspect("h", at("houd"));
    expect(entry.key).toBe("houden");
    expect(entry.senseHere).toBeUndefined();
    expect(entry.anki.status).toBe("absent");
    expect(entry.studiedMeanings?.map((m) => m.key)).toEqual([LOVE]);
  });

  /** Each meaning row of the card: its English, key, state and card status. */
  const rowsOf = (e: {
    senseCards?: { gloss: string; key: string; state: string; anki: { status: string } }[];
  }) => e.senseCards?.map((r) => [r.gloss, r.key, r.state, r.anki.status]);

  it("lists every meaning with its own key; the word's card stands for its own meaning", async () => {
    const { services, at } = await withHouden([1]);
    const entry = await services.inspect("h", at("hield"));
    expect(rowsOf(entry)).toEqual([
      ["to keep, preserve", "houden", "unknown", "new"],
      ["to keep, to care for", meaningKey("houden", "to keep, to care for"), "unknown", "absent"],
      [
        "to hold, to be engaged in",
        meaningKey("houden", "to hold, to be engaged in"),
        "unknown",
        "absent",
      ],
      [
        "to hold, to have, to organise (an event)",
        meaningKey("houden", "to hold, to have, to organise (an event)"),
        "unknown",
        "absent",
      ],
      ["to love; to like", LOVE, "unknown", "absent"],
    ]);
    // The same rows on the word's own card and in Words.
    expect(rowsOf(await services.inspect("h", at("houd")))).toEqual(rowsOf(entry));
    expect(rowsOf(await services.inspectWord("houden"))).toEqual(rowsOf(entry));
  });

  it("Study on a meaning row saves that meaning's key, and the word's card stays as it was", async () => {
    const { services, houden, at, notes } = await withHouden([1]);
    const entry = await services.inspect("h", at("hield"));
    const row = entry.senseCards!.find((r) => r.gloss === "to hold, to be engaged in")!;
    await services.addToAnki(senseEntry(entry, row));
    const hold = meaningKey("houden", "to hold, to be engaged in");
    const after = await notes();
    expect(after.filter((n) => n.key === hold).map((n) => n.gloss)).toEqual([
      "to hold, to be engaged in",
    ]);
    expect(after.filter((n) => n.key === "houden").map((n) => [n.id, n.gloss])).toEqual([
      [HOUDEN_NOTE, houden.gloss],
    ]);
    // The sentence read uses another meaning: the card does not take it.
    const held = after.find((n) => n.key === hold)!;
    expect(held.sentence ?? "").not.toContain("hield");
    // The row now shows its card; the sentence's meaning is still the one to study.
    const again = await services.inspect("h", at("hield"));
    expect(again.key).toBe(LOVE);
    const heldRow = again.senseCards!.find((r) => r.key === hold)!;
    expect(heldRow.anki.status).not.toBe("absent");
    expect(heldRow.state).toBe("learning");
  });

  it("Study on the starter's second meaning from another sentence adds the starter's own note", async () => {
    const { services, at, notes } = await withHouden([1]);
    const entry = await services.inspect("h", at("houd"));
    expect(entry.key).toBe("houden");
    const row = entry.senseCards!.find((r) => r.key === LOVE)!;
    await services.addToAnki(senseEntry(entry, row));
    expect((await notes()).map((n) => [n.id, n.key]).sort()).toEqual([
      [HOUDEN_NOTE, "houden"],
      [LOVE_NOTE, LOVE],
    ]);
  });

  it("Learn next on the word's own row moves the word's card, no new key", async () => {
    const { services, at, notes } = await withHouden([1]);
    const entry = await services.inspect("h", at("hield"));
    const own = entry.senseCards!.find((r) => r.key === "houden")!;
    const e = senseEntry(entry, own);
    expect(e.anki.noteIds).toEqual([HOUDEN_NOTE]);
    await services.learnNext(e);
    expect((await notes()).map((n) => n.key)).toEqual(["houden"]);
  });

  it("gives a meaning of a word outside the starter list a new card, the word's card unchanged", async () => {
    const backend = fakeBackend({
      dict: { tuin: [{ pos: "noun", article: "de", glosses: ["garden", "yard"] }] },
      aligned: { tuin: "garden" },
    });
    const { repo, services, textId } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const deck = { name: "Mijn woorden", options: DEFAULT_DECK_OPTIONS };
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [VUURTOREN_NOTETYPE],
      decks: [deck],
      notes: [
        {
          id: 10,
          notetypeId: VUURTOREN_NOTETYPE.id,
          fields: ["de tuin", "yard", "", "", ""],
          tags: [],
          key: "tuin",
          gloss: "yard",
        },
      ],
      cards: [{ id: 11, noteId: 10, ord: 0, deck: deck.name, position: 1 }],
    });
    const at = tokenize(TEXT).find((t) => t.text === "tuin")!.i;
    const entry = await services.inspect(textId, at);
    const garden = meaningKey("tuin", "garden");
    expect(entry.key).toBe(garden);
    expect(entry.anki.status).toBe("absent");
    const { noteId } = await services.addToAnki(entry);
    const notes = (await repo.nativeWordNotes("nl")).map((n) => n.note);
    expect(notes.find((n) => n.id === 10)).toMatchObject({ key: "tuin", gloss: "yard" });
    expect(notes.find((n) => n.id === noteId)).toMatchObject({ key: garden, gloss: "garden" });
  });
});

describe("a separable verb's meaning from its joined pair", () => {
  const OPGEVEN = "Hans geeft niet op.";
  const senses = ["to give up, relinquish", "to report, state, indicate (e.g. data in a form)"];

  /** A native learner reading a pasted text with "geeft … op", with or without its extras. */
  async function withOpgeven(extras: boolean) {
    // The server aligns each word alone: "geeft" is "gives" there.
    const backend = fakeBackend({
      dict: { opgeven: [{ pos: "verb", glosses: senses }] },
      aligned: { geeft: "gives", op: "up" },
    });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const tokens = tokenize(OPGEVEN).map((t) =>
      t.text === "geeft"
        ? { ...t, lemma: "opgeven", pos: "VERB" }
        : t.text === "op"
          ? { ...t, pos: "ADP", particle_of: 1 }
          : t,
    );
    await repo.append({
      type: "TextImported",
      textId: "g",
      title: "Opgeven",
      lang: "nl",
      source: { kind: "paste" },
      content: OPGEVEN,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "g",
      contentHash: contentHash(OPGEVEN),
      tokens,
    });
    if (extras)
      await repo.saveTextExtras({
        textId: "g",
        contentHash: contentHash(OPGEVEN),
        analyzerVersion: null,
        madeAt: 1,
        mtModel: "opus-mt-nl-en",
        sentences: [
          {
            sent: 0,
            english: "Hans does not give up.",
            // The joined verb and particle, "geeft … op" → "give up".
            pairs: [
              { nl: [0], en: [0], confidence: 0.9 },
              { nl: [1, 3], en: [3, 4], confidence: 0.9 },
            ],
            align: [
              [0, "Hans", 0.9],
              [1, "gives", 0.9],
              [3, "up", 0.9],
            ],
          },
        ],
      });
    const at = (surface: string) => tokens.find((t) => t.text === surface)!.i;
    return { services, at };
  }

  it("offers opgeven's meaning from the pair stored with a pasted text", async () => {
    const { services, at } = await withOpgeven(true);
    const entry = await services.inspect("g", at("geeft"));
    expect(entry.key).toBe(meaningKey("opgeven", "to give up, relinquish"));
    expect(entry.meaning).toEqual({ gloss: "to give up, relinquish", wordKey: "opgeven" });
    expect(entry.senseHere).toBe("to give up, relinquish");
  });

  it("offers the same meaning from the particle", async () => {
    const { services, at } = await withOpgeven(true);
    const entry = await services.inspect("g", at("op"));
    expect(entry.key).toBe(meaningKey("opgeven", "to give up, relinquish"));
    expect(entry.senseHere).toBe("to give up, relinquish");
  });

  it("offers no meaning without the text's extras, as before", async () => {
    const { services, at } = await withOpgeven(false);
    for (const w of ["geeft", "op"]) {
      const entry = await services.inspect("g", at(w));
      expect(entry.key).toBe("opgeven");
      expect(entry.meaning).toBeUndefined();
      expect(entry.senseHere).toBeUndefined();
    }
  });
});

describe("a separable verb whose pair is none of its meanings", () => {
  const STREET = "Ik ga de straat op.";
  const senses = ["to go up, ascend", "to be a candidate, to make an attempt"];

  async function inspectStreet(surface: string, pair: { en: number[]; confidence: number }) {
    const backend = fakeBackend({ dict: { opgaan: [{ pos: "verb", glosses: senses }] } });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const tokens = tokenize(STREET).map((t) =>
      t.text === "ga"
        ? { ...t, lemma: "opgaan", pos: "VERB" }
        : t.text === "op"
          ? { ...t, pos: "ADP", particle_of: 1 }
          : t,
    );
    await repo.append({
      type: "TextImported",
      textId: "s",
      title: "Straat",
      lang: "nl",
      source: { kind: "paste" },
      content: STREET,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "s",
      contentHash: contentHash(STREET),
      tokens,
    });
    await repo.saveTextExtras({
      textId: "s",
      contentHash: contentHash(STREET),
      analyzerVersion: null,
      madeAt: 1,
      mtModel: "opus-mt-nl-en",
      sentences: [
        {
          sent: 0,
          english: "I go out into the street.",
          pairs: [{ nl: [1, 4], ...pair }],
          align: [[1, "go", 0.9]],
        },
      ],
    });
    return services.inspect("s", tokens.find((t) => t.text === surface)!.i);
  }

  it("shows the pair's English for this sentence, on the verb and on its particle", async () => {
    for (const w of ["ga", "op"]) {
      const entry = await inspectStreet(w, { en: [1, 2, 3], confidence: 0.72 });
      expect(entry.sentenceGloss).toBe("go out into");
      // The card is still the verb's own meaning.
      expect(entry.glosses).toEqual(senses);
      expect(entry.studyGloss).toBe("to go up, ascend");
    }
  });

  it("shows only the dictionary's when the pairing is not sure, or saw one word", async () => {
    for (const pair of [
      { en: [1, 2, 3], confidence: 0.45 },
      { en: [1], confidence: 0.9 },
    ])
      expect((await inspectStreet("ga", pair)).sentenceGloss).toBeUndefined();
  });
});

describe("a story's pair that is no meaning", () => {
  it("leaves the dictionary's, and not a word of the server's other translation", async () => {
    // "Op nummer drie woont Peter": the pair is "Peter" and "number", from two ends of the line.
    const backend = fakeBackend({
      dict: { nummer: [{ pos: "noun", glosses: ["number"] }] },
      aligned: { nummer: "at" },
    });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    const textId = await services.openStory("de-kat-van-iedereen");
    const { tokens } = (await services.getReading(textId))!;
    const nummer = tokens.find((t) => t.text === "nummer")!;
    expect((await services.inspect(textId, nummer.i)).glosses).toEqual(["number"]);
  });
});

describe("live words to decide: other meanings met while reading", () => {
  const BANK_SENSES = ["bank, financial institution", "bench, sofa"];
  const BENCH = meaningKey("kruk", "bench, sofa");
  const A = "Hij zit op de kruk.";
  const B = "Ik ga naar de kruk.";

  /** A native learner (or not) with pasted texts, each with its stored English per word. */
  async function reading(
    texts: {
      id: string;
      content: string;
      english: Record<string, [string, number]>;
      lemmas?: Record<string, string>;
    }[],
    opts: { native?: boolean; dict?: Record<string, unknown[]> } = {},
  ) {
    const backend = fakeBackend({
      dict: opts.dict ?? { kruk: [{ pos: "noun", article: "de", glosses: BANK_SENSES }] },
    });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    if (opts.native !== false)
      await repo.append({
        type: "LanguageProfileSet",
        profile: { ...defaultProfile("nl"), mode: "native" },
      });
    // Words to decide lists the newest text first, so each text here is imported a second after
    // the one before. On a fast machine the clock may not move between two imports, and texts
    // imported in the same millisecond are listed by id.
    let importedAt = Date.now();
    for (const t of texts) {
      vi.setSystemTime((importedAt += 1000));
      const tokens = tokenize(t.content).map((k) => {
        const lemma = t.lemmas?.[k.text.toLowerCase()];
        return lemma ? { ...k, lemma, pos: "VERB" } : k;
      });
      await repo.append({
        type: "TextImported",
        textId: t.id,
        title: t.id,
        lang: "nl",
        source: { kind: "paste" },
        content: t.content,
      });
      await repo.append({
        type: "TextAnalyzed",
        textId: t.id,
        contentHash: contentHash(t.content),
        tokens,
      });
      await repo.saveTextExtras({
        textId: t.id,
        contentHash: contentHash(t.content),
        analyzerVersion: null,
        madeAt: 1,
        mtModel: "opus-mt-nl-en",
        sentences: [
          {
            sent: 0,
            english: "",
            pairs: [],
            align: tokens.flatMap((k): [number, string, number][] => {
              const en = t.english[k.text.toLowerCase()];
              return en ? [[k.i, en[0], en[1]]] : [];
            }),
          },
        ],
      });
    }
    return { backend, repo, services };
  }
  const keysOf = (rows: { key: string }[]) =>
    rows.map((r) => r.key).filter((k) => k.includes("kruk"));

  it("lists bank and bank~bench when it was met as a bench and as money", async () => {
    const { services } = await reading([
      { id: "a", content: A, english: { kruk: ["bench", 0.9] } },
      { id: "b", content: B, english: { kruk: ["bank", 0.9] } },
    ]);
    const rows = await services.wordsToDecide({});
    expect(keysOf(rows).sort()).toEqual(["kruk", BENCH].sort());
    const bench = rows.find((r) => r.key === BENCH)!;
    expect(bench.gloss).toBe("bench, sofa");
    expect(bench.sentence).toBe(A);
    expect(bench.state).toBe("unknown");
    expect(bench.noteIds).toEqual([]);
    expect((await services.wordsToDecide({ countOnly: true })).length).toBe(rows.length);
  });

  it("asks the dictionary for the meanings once per session, not on every count", async () => {
    const { services, backend } = await reading([
      { id: "a", content: A, english: { kruk: ["bench", 0.9] } },
    ]);
    await services.wordsToDecide({ countOnly: true });
    backend.glossRequests.length = 0;
    await services.wordsToDecide({ countOnly: true });
    await services.wordsToDecide({});
    expect(backend.glossRequests.flat().filter((w) => w === "kruk")).toHaveLength(1);
  });

  describe("a word the learner already holds", () => {
    const HOUDEN = [
      "to keep, preserve",
      "to keep, to care for",
      "to hold, to be engaged in",
      "to love; to like",
    ];
    const LOVE = meaningKey("houden", "to love; to like");
    const dict = { houden: [{ pos: "verb", glosses: HOUDEN }] };
    const read = (english: string, surface = "hield") => ({
      id: `h-${english}`,
      content: `Hij ${surface} van kleren.`,
      english: { [surface]: [english, 0.9] as [string, number] },
      lemmas: { [surface]: "houden" },
    });
    const houdenKeys = (rows: { key: string }[]) =>
      rows.map((r) => r.key).filter((k) => k.startsWith("houden"));
    async function holding(levels: number[], english: string[]) {
      const r = await reading(
        english.map((e, n) => read(e, ["hield", "houd", "hou"][n]!)),
        { dict },
      );
      const houden = (await loadStarterWords()).find((w) => w.word === "houden")!;
      if (levels.length)
        await addStarterWords((e) => r.repo.append(e), {
          lang: "nl",
          words: [houden],
          levels,
          held: new Map(),
          tags: defaultProfile("nl").tags,
        });
      return { ...r, houden };
    }

    it("lists the meaning read when the learner holds the word's starter card", async () => {
      const { services } = await holding([1], ["loved"]);
      const rows = await services.wordsToDecide({ limit: 5 });
      expect(houdenKeys(rows)).toEqual([LOVE]);
      expect(rows.find((r) => r.key === LOVE)?.sentence).toBe("Hij hield van kleren.");
      expect(houdenKeys(await services.wordsToDecide({ countOnly: true }))).toEqual([LOVE]);
    });

    it("takes the starter's English as the main meaning, with or without its card", async () => {
      const { houden } = await holding([], []);
      expect(houden.gloss).toBe("to keep, to hold");
      for (const levels of [[], [1]]) {
        const { services } = await holding(levels, ["hold", "care for", "loved"]);
        expect(houdenKeys(await services.wordsToDecide({ limit: 9 }))).toEqual(
          levels.length ? [LOVE] : ["houden", LOVE],
        );
      }
    });

    it("marks the word as it was read on the row", async () => {
      const { services } = await holding([1], ["loved"]);
      const row = (await services.wordsToDecide({ limit: 5 })).find((r) => r.key === LOVE)!;
      expect(row.sentenceHighlight).toEqual([4, 9]);
    });
  });

  it("lists the word alone when it was met only in its main meaning", async () => {
    const { services } = await reading([
      { id: "b", content: B, english: { kruk: ["money bank", 0.9] } },
    ]);
    expect(keysOf(await services.wordsToDecide({}))).toEqual(["kruk"]);
  });

  it("lists a one-sense word once, however its English reads", async () => {
    const { services } = await reading(
      [{ id: "a", content: A, english: { kruk: ["bench", 0.9] } }],
      { dict: { kruk: [{ pos: "noun", article: "de", glosses: ["bench, sofa"] }] } },
    );
    expect(keysOf(await services.wordsToDecide({}))).toEqual(["kruk"]);
  });

  it("gives a low-confidence match the word row only", async () => {
    const { services } = await reading([
      { id: "a", content: A, english: { kruk: ["bench", 0.1] } },
    ]);
    expect(keysOf(await services.wordsToDecide({}))).toEqual(["kruk"]);
  });

  it("lists no meanings of a word that is ignored", async () => {
    const { services } = await reading([
      { id: "a", content: A, english: { kruk: ["bench", 0.9] } },
    ]);
    await services.setWordState("kruk", "ignored");
    expect(keysOf(await services.wordsToDecide({}))).toEqual([]);
    expect(keysOf(await services.wordsToDecide({ countOnly: true }))).toEqual([]);
  });

  it("does not list a meaning that has a state", async () => {
    const { services } = await reading([
      { id: "a", content: A, english: { kruk: ["bench", 0.9] } },
    ]);
    expect(keysOf(await services.wordsToDecide({}))).toContain(BENCH);
    // A word with no state of its own reads as its meaning's state, so only the meaning is checked.
    await services.setWordState(BENCH, "ignored");
    expect(keysOf(await services.wordsToDecide({}))).not.toContain(BENCH);
    await services.setWordState(BENCH, "known");
    expect(keysOf(await services.wordsToDecide({ countOnly: true }))).not.toContain(BENCH);
  });

  /** The bench meaning met in text a, the main meaning in text b: the bench row as a card. */
  async function benchRow() {
    const r = await reading([
      { id: "a", content: A, english: { kruk: ["bench", 0.9] } },
      { id: "b", content: B, english: { kruk: ["bank", 0.9] } },
    ]);
    const row = (await r.services.wordsToDecide({})).find((x) => x.key === BENCH)!;
    const entry = metMeaningEntry(await r.services.inspectWord(BENCH), row.gloss!, row.sentence!);
    // Deciding the meaning leaves the word row listed and undecided.
    const wordStays = async () => {
      const rows = await r.services.wordsToDecide({});
      expect(keysOf(rows)).toEqual(["kruk"]);
      expect(rows.find((x) => x.key === "kruk")).toMatchObject({ state: "unknown", noteIds: [] });
    };
    return { ...r, entry, wordStays };
  }

  it("Study on a meaning row adds that meaning's card with its sentence", async () => {
    const { services, repo, entry, wordStays } = await benchRow();
    const { noteId } = await services.addToAnki(entry);
    const [bench] = await repo.wordsByKeys("nl", [BENCH]);
    expect(bench!.noteIds).toEqual([noteId]);
    expect(bench!.sentence).toContain("op de kruk");
    await wordStays();
  });

  it("I know it on a meaning row marks that meaning known", async () => {
    const { services, repo, entry, wordStays } = await benchRow();
    await services.markKnown(entry);
    expect((await repo.wordsByKeys("nl", [BENCH]))[0]!.state).toBe("known");
    await wordStays();
  });

  it("ignoring a meaning row ignores that meaning only", async () => {
    const { services, repo, wordStays } = await benchRow();
    await services.setWordState(BENCH, "ignored");
    expect((await repo.wordsByKeys("nl", [BENCH]))[0]!.state).toBe("ignored");
    await wordStays();
  });

  it("lists no meanings in Anki mode, and asks the dictionary no more than before", async () => {
    const { services, backend } = await reading(
      [{ id: "a", content: A, english: { kruk: ["bench", 0.9] } }],
      { native: false },
    );
    expect(keysOf(await services.wordsToDecide({}))).toEqual(["kruk"]);
    backend.glossRequests.length = 0;
    await services.wordsToDecide({ countOnly: true });
    expect(backend.glossRequests.flat()).not.toContain("kruk");
  });

  it("gives a separable verb's detached particle a meaning only from the joined pair", async () => {
    // "geeft … op" with the English of each word alone ("report" is not the pair's English).
    const backend = fakeBackend({
      dict: {
        opgeven: [
          { pos: "verb", glosses: ["to give up, relinquish", "to report, state, indicate"] },
        ],
      },
    });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const text = "Hans geeft niet op.";
    const tokens = tokenize(text).map((t) =>
      t.text === "geeft"
        ? { ...t, lemma: "opgeven", pos: "VERB" }
        : t.text === "op"
          ? { ...t, pos: "ADP", particle_of: 1 }
          : t,
    );
    await repo.append({
      type: "TextImported",
      textId: "g",
      title: "g",
      lang: "nl",
      source: { kind: "paste" },
      content: text,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: "g",
      contentHash: contentHash(text),
      tokens,
    });
    const extras = (pairs: { nl: number[]; en: number[]; confidence: number }[]) =>
      repo.saveTextExtras({
        textId: "g",
        contentHash: contentHash(text),
        analyzerVersion: null,
        madeAt: 1,
        mtModel: "opus-mt-nl-en",
        sentences: [
          {
            sent: 0,
            english: "Hans does not report.",
            pairs,
            align: [
              [1, "report", 0.9],
              [3, "report", 0.9],
            ],
          },
        ],
      });
    await extras([{ nl: [1], en: [3], confidence: 0.9 }]);
    expect(
      (await services.wordsToDecide({})).map((r) => r.key).filter((k) => k.startsWith("opgeven")),
    ).toEqual(["opgeven"]);
    await extras([{ nl: [1, 3], en: [3], confidence: 0.9 }]);
    // A fresh session: the first one planned the text with the old extras.
    expect(
      (await createLiveServices(repo).wordsToDecide({}))
        .map((r) => r.key)
        .filter((k) => k.startsWith("opgeven")),
    ).toEqual(["opgeven", meaningKey("opgeven", "to report, state, indicate")]);
  });

  it("lists a starter second met in a story under the starter's own key", async () => {
    const backend = fakeBackend({
      dict: {
        houden: [
          {
            pos: "verb",
            glosses: [
              "to keep, preserve",
              "to keep, to care for",
              "to hold, to be engaged in",
              "to love; to like",
            ],
          },
        ],
      },
    });
    const { repo, services } = await setup(backend);
    repoToClose = repo;
    await repo.append({
      type: "LanguageProfileSet",
      profile: { ...defaultProfile("nl"), mode: "native" },
    });
    const story = (await loadStories()).find((s) => s.slug === "de-nieuwe-kleren-van-de-koning")!;
    const id = `story:nl:${story.slug}`;
    await repo.append({
      type: "TextImported",
      textId: id,
      title: story.title,
      lang: "nl",
      source: { kind: "paste", ref: `story:${story.slug}` },
      content: story.content,
    });
    await repo.append({
      type: "TextAnalyzed",
      textId: id,
      contentHash: contentHash(story.content),
      tokens: story.tokens,
    });
    const houden = (await services.wordsToDecide({})).filter((r) => r.key.startsWith("houden"));
    const love = meaningKey("houden", "to love; to like");
    expect(houden.map((r) => r.key)).toEqual(["houden", love]);
    expect(houden[1]!.sentence).toBe("Hij hield van mooie kleren.");
  });
});

describe("live audio", () => {
  it("keeps the voice settings and fetches clips in that voice, a missing one once", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        asked.push(u);
        return u.endsWith("/audio/male/word-7f3acd97cd7cde99.mp3")
          ? new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } })
          : Response.json({ detail: "No such clip." }, { status: 404 });
      }),
    );
    const repo = await createRepository(await createNodeDriver());
    repoToClose = repo;
    const first = createLiveServices(repo);
    expect(await first.getSettings()).toMatchObject({
      voice: "female",
      autoplayWord: true,
      autoplaySentence: true,
      audioRate: 1,
    });
    await first.saveSettings({ voice: "male", audioRate: 0.8, autoplaySentence: false });
    // Read back from the event log, as after a reload.
    const services = createLiveServices(repo);
    expect(await services.getSettings()).toMatchObject({
      voice: "male",
      audioRate: 0.8,
      autoplaySentence: false,
    });
    const clip = await services.audioClip("word-7f3acd97cd7cde99");
    expect(clip?.size).toBe(3);
    expect(await services.audioClip("sentence-0000000000000000")).toBeNull();
    expect(await services.audioClip("sentence-0000000000000000")).toBeNull();
    expect(asked.filter((u) => u.includes("sentence-")).length).toBe(1);
    expect(asked.some((u) => u.includes("/audio/female/"))).toBe(false);
  });
});

describe("live words to decide", () => {
  it("words to decide: the texts at once, no dictionary for a count", async () => {
    const backend = fakeBackend({});
    const { repo } = await setup(backend);
    repoToClose = repo;
    for (const id of ["t2", "t3"]) {
      const content = `${TEXT} ${id}`;
      await repo.append({
        type: "TextImported",
        textId: id,
        title: id,
        lang: "nl",
        source: { kind: "paste" },
        content,
      });
      await repo.append({
        type: "TextAnalyzed",
        textId: id,
        contentHash: contentHash(content),
        tokens: tokenize(content),
      });
    }
    // The seam: the texts are read from the repository; count the reads, one by one or batched.
    const reads = { one: 0, batch: 0 };
    const counted = new Proxy(repo, {
      get(target, prop, receiver) {
        if (prop === "getText") reads.one += 1;
        if (prop === "getTexts") reads.batch += 1;
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const services = createLiveServices(counted);
    backend.glossRequests.length = 0;
    const rows = await services.wordsToDecide({ countOnly: true });
    expect(rows.length).toBeGreaterThan(0);
    // All texts in one batched read, none one by one.
    expect(reads).toEqual({ one: 0, batch: 1 });
    // Planning the views asks about a cloze word; the open words themselves are never asked.
    const asked = new Set(backend.glossRequests.flat());
    expect(rows.filter((r) => asked.has(r.key))).toEqual([]);
  });

  it("words to decide: a word the dictionary lacks shows the English of its sentence", async () => {
    // Compounds and small forms (vriendinnetje, woonwijk) have no entry; the word card then
    // shows the English the word became in its sentence, and so does the list.
    const backend = fakeBackend({ dict: { gracht: [] }, aligned: { gracht: "canal" } });
    const { repo } = await setup(backend);
    repoToClose = repo;
    const services = createLiveServices(repo);
    const rows = await services.wordsToDecide({});
    expect(rows.find((r) => r.key === "gracht")?.gloss).toBe("canal");
    expect(rows.find((r) => r.key === "schuur")?.gloss).toBe("schuur (dictionary)");
  });

  it("words to decide: one gloss lookup for all texts, not one per text", async () => {
    const backend = fakeBackend({});
    const { repo } = await setup(backend);
    repoToClose = repo;
    for (const id of ["t2", "t3", "t4"]) {
      const content = `${TEXT} ${id}`;
      await repo.append({
        type: "TextImported",
        textId: id,
        title: id,
        lang: "nl",
        source: { kind: "paste" },
        content,
      });
      await repo.append({
        type: "TextAnalyzed",
        textId: id,
        contentHash: contentHash(content),
        tokens: tokenize(content),
      });
    }
    const services = createLiveServices(repo);
    backend.glossRequests.length = 0;
    const rows = await services.wordsToDecide({ countOnly: true });
    expect(rows.length).toBeGreaterThan(0);
    expect(backend.glossRequests.length).toBe(1);
  });
});

describe("a phone paired with its computer", () => {
  const PDF = new File(["%PDF"], "a.pdf", { type: "application/pdf" });

  /** The computer's language server: analysis and web pages. */
  function computer(
    opts: {
      away?: boolean;
      answer?: [number, unknown];
      without?: string;
      page?: Record<string, unknown>;
      pdf?: Record<string, unknown>;
    } = {},
  ) {
    const seen: string[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (opts.away) throw new TypeError("Failed to fetch");
      if (opts.answer) return Response.json(opts.answer[1], { status: opts.answer[0] });
      const u = new URL(String(url));
      if (opts.without && u.pathname.endsWith(opts.without))
        return Response.json({ detail: "Not Found" }, { status: 404 });
      seen.push(`${init?.method ?? "GET"} ${u.pathname.replace(/^\/nlp/, "")}`);
      if (u.pathname.endsWith("/extract/pdf"))
        return Response.json({
          title: "",
          text: TEXT,
          pages: 1,
          needs_ocr: false,
          ...opts.pdf,
        });
      if (u.pathname.endsWith("/ocr"))
        return Response.json({ text: TEXT, confidence: 0.9, pages: 1 });
      const body = JSON.parse(String(init?.body ?? "{}")) as { texts?: string[] };
      if (u.pathname.endsWith("/analyze/text"))
        return Response.json((body.texts ?? []).map((t) => ({ tokens: tokenize(t) })));
      if (u.pathname.endsWith("/extract/url"))
        return Response.json({
          title: "Gracht",
          text: TEXT,
          url: "https://nos.nl/a",
          ...opts.page,
        });
      return Response.json({ status: "ok", version: "test" });
    });
    const client = new NlpClient({
      url: "https://pc/nlp",
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    return { seen, importNlp: async () => ({ client, computer: true }) };
  }

  async function phoneTexts(
    importNlp: () => Promise<{ client: NlpClient; computer: boolean }>,
    pageScanner?: () => PageScanner | null,
    extras?: Parameters<typeof createLiveTexts>[0]["extras"],
  ) {
    const repo = await createRepository(await createNodeDriver());
    repoToClose = repo;
    const lang = async () => "nl" as const;
    const texts = createLiveTexts({
      deviceKind: () => "android",
      repo,
      settings: async () => DEFAULT_SETTINGS,
      // The phone's own language calls: there is none.
      nlp: async () => {
        throw new Error("no language server on this device");
      },
      importNlp,
      learner: createLearnerCache(repo, lang),
      dictionary: {} as never,
      autoCover: async () => undefined,
      ...(pageScanner ? { pageScanner } : {}),
      ...(extras ? { extras } : {}),
    });
    return { repo, texts };
  }

  it("a text added here is marked for English from AI before its analysis is stored", async () => {
    const marked: { id: string; analysed: boolean }[] = [];
    const at: { repo?: VuurtorenRepository } = {};
    const extras = {
      seed: async () => undefined,
      fillLater: () => undefined,
      markAdded: async (id: string) =>
        void marked.push({ id, analysed: !!(await at.repo!.getText(id))?.tokens }),
    };
    const phone = await phoneTexts(computer().importNlp, undefined, extras);
    at.repo = phone.repo;
    const id = await phone.texts.services.importText({ kind: "paste", content: TEXT });
    expect(marked).toEqual([{ id, analysed: false }]);
  });

  it("pastes a text through the computer", async () => {
    const pc = computer();
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "paste", content: TEXT });
    expect(pc.seen).toEqual(["POST /analyze/text"]);
    expect((await repo.getText(id))?.content).toBe(TEXT);
  });

  it("a pasted text keeps its Markdown headings", async () => {
    const { repo, texts } = await phoneTexts(computer().importNlp);
    const id = await texts.services.importText({
      kind: "paste",
      content: "# Titel\r\n\r\nEen lange zin over de trein naar Amsterdam die laat was.",
    });
    const text = await repo.getText(id);
    expect(text?.outline).toEqual([{ level: 1, text: "Titel", char: 0 }]);
    expect(text?.content).not.toMatch(/#|\r/);
  });

  it("a pasted text without headings stores the guess", async () => {
    const { repo, texts } = await phoneTexts(computer().importNlp);
    const id = await texts.services.importText({ kind: "paste", content: TEXT });
    const text = await repo.getText(id);
    expect(text?.outline).toEqual(guessOutline(text!.content));
  });

  it("a Talk text stores an empty outline", async () => {
    const { repo, texts } = await phoneTexts(computer().importNlp);
    const id = await texts.services.importText({
      kind: "talk",
      title: "Gesprek",
      content: "Hallo.\n\nHoe gaat het?",
      ref: "talk:c1",
    });
    expect((await repo.getText(id))?.outline).toEqual([]);
  });

  it("says when the text is saved", async () => {
    const { texts } = await phoneTexts(computer().importNlp);
    const saved: string[] = [];
    const id = await texts.services.importText({ kind: "paste", content: TEXT }, undefined, {
      onSaved: (textId) => saved.push(textId),
    });
    expect(saved).toEqual([id]);
  });

  it("saves nothing once the import is cancelled", async () => {
    const { repo, texts } = await phoneTexts(computer().importNlp);
    const ctl = new AbortController();
    ctl.abort();
    await expect(
      texts.services.importText({ kind: "paste", content: TEXT }, undefined, {
        signal: ctl.signal,
      }),
    ).rejects.toBeInstanceOf(ImportCancelledError);
    expect(await repo.listTexts()).toEqual([]);
  });

  it("removes the text again when the import is cancelled while it is saved", async () => {
    const { repo, texts } = await phoneTexts(computer().importNlp);
    const ctl = new AbortController();
    const append = repo.append.bind(repo);
    vi.spyOn(repo, "append").mockImplementation(async (e) => {
      const r = await append(e);
      if (e.type === "TextImported") ctl.abort();
      return r;
    });
    const saved = vi.fn();
    await expect(
      texts.services.importText({ kind: "paste", content: TEXT }, undefined, {
        signal: ctl.signal,
        onSaved: saved,
      }),
    ).rejects.toBeInstanceOf(ImportCancelledError);
    expect(saved).not.toHaveBeenCalled();
    expect(await repo.listTexts()).toEqual([]);
  });

  it("adds a web link through the computer", async () => {
    const pc = computer();
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    expect(pc.seen).toEqual(["POST /extract/url", "POST /analyze/text"]);
    expect((await repo.getText(id))?.title).toBe("Gracht");
  });

  it("a web page's outline is stored", async () => {
    const text = "Kop\n\nEen lange zin over de trein naar Amsterdam die laat was.";
    const pc = computer({ page: { text, outline: [{ level: 2, text: "Kop", char: 0 }] } });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    expect((await repo.getText(id))?.outline).toEqual([{ level: 2, text: "Kop", char: 0 }]);
  });

  it("a web page with no headings stores an empty outline", async () => {
    const pc = computer({ page: { outline: [] } });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    expect((await repo.getText(id))?.outline).toEqual([]);
  });

  it("an older server without outline stores no field", async () => {
    const { repo, texts } = await phoneTexts(computer().importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    expect((await repo.getText(id))?.outline).toBeUndefined();
  });

  it("a web page whose headings are unknown (null) stores no field", async () => {
    const { repo, texts } = await phoneTexts(computer({ page: { outline: null } }).importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    expect((await repo.getText(id))?.outline).toBeUndefined();
  });

  it("a pdf's outline is stored", async () => {
    const text = "Kop\r\n\r\nEen lange zin over de trein naar Amsterdam die laat was.";
    const pc = computer({ pdf: { text, outline: [{ level: 1, text: "Kop", char: 0 }] } });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "pdf", file: PDF });
    expect((await repo.getText(id))?.outline).toEqual([{ level: 1, text: "Kop", char: 0 }]);
  });

  it("a pdf with no headings stores an empty outline", async () => {
    const { repo, texts } = await phoneTexts(computer({ pdf: { outline: [] } }).importNlp);
    const id = await texts.services.importText({ kind: "pdf", file: PDF });
    expect((await repo.getText(id))?.outline).toEqual([]);
  });

  it("a pdf with CRLF line endings keeps its outline offsets", async () => {
    const text = "Kop\r\n\r\nEen zin over de trein.\r\n\r\nTwee\r\n\r\nNog een zin over de gracht.";
    const pc = computer({
      pdf: { text, outline: [{ level: 2, text: "Twee", char: text.indexOf("Twee") }] },
    });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "pdf", file: PDF });
    const stored = await repo.getText(id);
    expect(stored?.outline).toEqual([
      { level: 2, text: "Twee", char: stored!.content.indexOf("Twee") },
    ]);
  });

  it("a scanned pdf stores no outline from extract until the scan route keeps outlines", async () => {
    const pc = computer({
      pdf: { needs_ocr: true, text: "", outline: [{ level: 1, text: "Kop", char: 0 }] },
    });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "pdf", file: PDF });
    expect((await repo.getText(id))?.content).toBe(TEXT);
    expect((await repo.getText(id))?.outline).toBeUndefined();
  });

  it("a PDF, and a photo read by an older server, store no outline, so the reader may guess", async () => {
    const { repo, texts } = await phoneTexts(computer({ without: "/ocr/page" }).importNlp);
    const pdf = await texts.services.importText({
      kind: "pdf",
      file: new File(["%PDF"], "a.pdf", { type: "application/pdf" }),
    });
    const photo = await texts.services.importText({
      kind: "image",
      file: new File(["x"], "a.png", { type: "image/png" }),
    });
    for (const id of [pdf, photo]) {
      const stored = await repo.getText(id);
      expect(stored?.content).toBe(TEXT);
      expect(stored?.outline).toBeUndefined();
    }
  });

  it("an outline entry off a paragraph start is dropped", async () => {
    const text = "Kop\n\nEen lange zin over de trein naar Amsterdam die laat was.";
    const pc = computer({
      page: {
        text,
        outline: [
          { level: 2, text: "Kop", char: 0 },
          { level: 2, text: "lange", char: 8 },
        ],
      },
    });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    expect((await repo.getText(id))?.outline).toEqual([{ level: 2, text: "Kop", char: 0 }]);
  });

  it("a web page with CRLF line endings keeps its outline offsets", async () => {
    const text = "Kop\r\n\r\nEen zin over de trein.\r\n\r\nTwee\r\n\r\nNog een zin over de gracht.";
    const pc = computer({
      page: {
        text,
        outline: [
          { level: 1, text: "Kop", char: 0 },
          { level: 2, text: "Twee", char: text.indexOf("Twee") },
        ],
      },
    });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    const id = await texts.services.importText({ kind: "url", url: "https://nos.nl/a" });
    const stored = await repo.getText(id);
    expect(stored?.content).not.toContain("\r");
    expect(stored?.outline).toEqual([
      { level: 1, text: "Kop", char: 0 },
      { level: 2, text: "Twee", char: stored!.content.indexOf("Twee") },
    ]);
  });

  it("says what is needed when the computer does not answer", async () => {
    const pc = computer({ away: true });
    const { repo, texts } = await phoneTexts(pc.importNlp);
    await expect(texts.services.importText({ kind: "paste", content: TEXT })).rejects.toThrow(
      COMPUTER_AWAY,
    );
    await expect(
      texts.services.importText({ kind: "url", url: "https://nos.nl/a" }),
    ).rejects.toThrow(COMPUTER_AWAY);
    expect((await repo.listTexts()).length).toBe(0);
  });

  it("a phone paired with a computer: the scan is saved and the line names the computer", async () => {
    const pc = computer({ away: true });
    const scanner = {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
      photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    const { repo, texts } = await phoneTexts(pc.importNlp, () => scanner);
    const failed = texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 2 } });
    await expect(failed).rejects.toBeInstanceOf(ScanKeptError);
    await expect(failed).rejects.toThrow(
      "Saved on your phone. Finish it here when your computer is on the same Wi-Fi, with Vuurtoren open.",
    );
    expect(scanner.read).toHaveBeenCalledTimes(2);
    expect(scanner.discard).not.toHaveBeenCalled();
    expect((await repo.listTexts()).length).toBe(0);
  });

  it("a phone whose computer can't be used: the scan is saved", async () => {
    const scanner = {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
      photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    const unusable = async (): Promise<never> => {
      throw new OurError(COMPUTER_NO_TOKEN);
    };
    const { texts } = await phoneTexts(unusable, () => scanner);
    const failed = texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 2 } });
    await expect(failed).rejects.toBeInstanceOf(ScanKeptError);
    await expect(failed).rejects.toThrow(
      "Saved on your phone. Finish it here when your computer is on the same Wi-Fi, with Vuurtoren open.",
    );
    expect(scanner.discard).not.toHaveBeenCalled();
    await expect(texts.services.importText({ kind: "paste", content: TEXT })).rejects.toThrow(
      COMPUTER_NO_TOKEN,
    );
  });

  it("a phone whose computer is on 0.4.3: says to update it, and the scan waits under Saved scans", async () => {
    const scanner = {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
      photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    const old = async (): Promise<never> => {
      throw new OurError(OLD_COMPUTER);
    };
    const { texts } = await phoneTexts(old, () => scanner);
    const failed = texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 1 } });
    // Kept under Saved scans only, with the reason, not also as a failed text.
    await expect(failed).rejects.toBeInstanceOf(ScanKeptError);
    await expect(failed).rejects.toThrow(OLD_COMPUTER);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("a phone with no server: the scan is saved", async () => {
    const client = new NlpClient({
      url: "/nlp",
      fetch: (() =>
        Promise.reject(new Error("no language server on this device"))) as typeof globalThis.fetch,
    });
    const scanner = {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
      photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    const { texts } = await phoneTexts(
      async () => ({ client, computer: false }),
      () => scanner,
    );
    await expect(
      texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 3 } }),
    ).rejects.toThrow("Saved on your phone. Finish it here when your server can be reached.");
    expect(scanner.read).toHaveBeenCalledTimes(3);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("through an older computer without scanned-page reading: says to update it, the scan stays", async () => {
    const pc = computer({ without: "/ocr/text" });
    const scanner = {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
      photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    const { texts } = await phoneTexts(pc.importNlp, () => scanner);
    await expect(
      texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 1 } }),
    ).rejects.toThrow(OLD_COMPUTER_SCAN);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("a scan through a computer that no longer knows this phone says to pair again, the scan stays", async () => {
    const pc = computer({ answer: [404, { ok: false, error: "Not found." }] });
    const scanner = {
      available: vi.fn(async () => ({ ok: true as const })),
      scan: vi.fn(async () => ({ cancelled: true as const })),
      list: vi.fn(async () => []),
      read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
      photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    const { texts } = await phoneTexts(pc.importNlp, () => scanner);
    await expect(
      texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 1 } }),
    ).rejects.toThrow(COMPUTER_UNPAIRED);
    expect(scanner.discard).not.toHaveBeenCalled();
  });

  it("a scan through a computer whose language server is down says why, and the scan stays", async () => {
    for (const status of [502, 504]) {
      const said = "The language server stopped (exit status: 3).";
      const pc = computer({ answer: [status, { detail: said }] });
      const scanner = {
        available: vi.fn(async () => ({ ok: true as const })),
        scan: vi.fn(async () => ({ cancelled: true as const })),
        list: vi.fn(async () => []),
        read: vi.fn(async (_id: string, n: number) => ({ n, width: 10, height: 14, words: [] })),
        photo: vi.fn(async () => ({ src: "data:image/jpeg;base64,AA", width: 10, height: 14 })),
        keepText: vi.fn(async () => {}),
        discard: vi.fn(async () => {}),
      };
      const { texts } = await phoneTexts(pc.importNlp, () => scanner);
      const failed = texts.services.importText({ kind: "scan", scan: { id: "s1", pages: 1 } });
      // It is on the same Wi-Fi with Vuurtoren open: the scan waits under Saved scans only,
      // with what the computer said.
      await expect(failed).rejects.toBeInstanceOf(ScanKeptError);
      await expect(failed).rejects.toThrow(said);
      expect(scanner.discard).not.toHaveBeenCalled();
    }
  });

  it("says the computer's own words when its language server is missing or starting", async () => {
    for (const status of [502, 503, 504]) {
      const said = "This build of Vuurtoren has no language server.";
      const pc = computer({ answer: [status, { detail: said }] });
      const { texts } = await phoneTexts(pc.importNlp);
      await expect(texts.services.importText({ kind: "paste", content: TEXT })).rejects.toThrow(
        said,
      );
    }
  });

  it("says what to do when the computer moved or no longer knows this phone", async () => {
    const moved = computer({ answer: [410, { ok: false, error: COMPUTER_MOVED }] });
    await expect(
      (await phoneTexts(moved.importNlp)).texts.services.importText({
        kind: "paste",
        content: TEXT,
      }),
    ).rejects.toThrow(COMPUTER_MOVED);
    const unknown = computer({ answer: [404, { ok: false, error: "Not found." }] });
    await expect(
      (await phoneTexts(unknown.importNlp)).texts.services.importText({
        kind: "paste",
        content: TEXT,
      }),
    ).rejects.toThrow(COMPUTER_UNPAIRED);
  });
});

describe("live plans and a text's extras", () => {
  it("a plan made before the text's extras changed is not kept", async () => {
    const repo = await createRepository(await createNodeDriver());
    repoToClose = repo;
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Tekst",
      lang: "nl",
      source: { kind: "paste" },
      content: TEXT,
    });
    await repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(TEXT),
      tokens: tokenize(TEXT),
      analyzerVersion: "v1",
    });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const seed = vi.fn(async () => {
      if (seed.mock.calls.length === 1) await gate;
      return undefined;
    });
    const texts = createLiveTexts({
      repo,
      settings: async () => DEFAULT_SETTINGS,
      nlp: async () => {
        throw new Error("no language server");
      },
      learner: createLearnerCache(repo, async () => "nl" as const),
      dictionary: { lookupGlosses: async () => new Map() } as never,
      autoCover: async () => undefined,
      extras: { seed, fillLater: () => undefined },
    });
    const first = texts.view("t1");
    await vi.waitFor(() => expect(seed).toHaveBeenCalledTimes(1));
    // The extras changed while the plan was being made (an AI pass saved its English).
    texts.forget("t1");
    release();
    await first;
    await texts.view("t1");
    expect(seed).toHaveBeenCalledTimes(2);
    // Planned with the new extras: kept.
    await texts.view("t1");
    expect(seed).toHaveBeenCalledTimes(2);
  });
});

describe("the start day on the first open (S29b)", () => {
  const open = async (stored: Record<string, string> = {}) => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
    const m = new Map(Object.entries(stored));
    const services = createLiveServices(repo, {
      platform: {
        fetch: () => Promise.reject(new TypeError("offline")),
        storage: {
          getItem: (k) => m.get(k) ?? null,
          setItem: (k, v) => void m.set(k, v),
          removeItem: (k) => void m.delete(k),
        },
      },
    });
    return { repo, services };
  };

  it("writes today's study day when the app opens", async () => {
    const { repo, services } = await open();
    const before = studyDayStart(Date.now());
    await services.autoSync!("start");
    expect(await repo.startDay("nl")).toBeGreaterThanOrEqual(before);
    expect(await repo.startDay("nl")).toBeLessThanOrEqual(studyDayStart(Date.now()));
  });

  it("waits while the first sync of a joining device has not finished", async () => {
    const saved = {
      place: { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" },
      deviceName: "Phone",
      last: null,
      error: null,
      devices: [],
    };
    const { repo, services } = await open({ "vuurtoren.sync": JSON.stringify(saved) });
    await services.autoSync!("start");
    expect(await repo.startDay("nl")).toBeNull();
  });
});

describe("0.4.x's settings, carried over at the first open (spec 5.6)", () => {
  const open = async (
    stored: Record<string, string> = {},
    mode: "native" | "connected" = "native",
  ) => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
    repoToClose = repo;
    await repo.append({ type: "SettingChanged", key: "settings", value: { newWordsPerDay: 20 } });
    await repo.append({
      type: "LanguageProfileSet",
      profile: defaultProfile("nl", [], mode),
    });
    const m = new Map(Object.entries({ "vuurtoren.practice.options": '{"size":15}', ...stored }));
    const services = createLiveServices(repo, {
      platform: {
        fetch: () => Promise.reject(new TypeError("offline")),
        storage: {
          getItem: (k) => m.get(k) ?? null,
          setItem: (k, v) => void m.set(k, v),
          removeItem: (k) => void m.delete(k),
        },
      },
    });
    return { repo, services };
  };

  it("writes them once, and says the data changed", async () => {
    const { repo, services } = await open();
    expect(await services.autoSync!("start")).toBe(true);
    expect(await services.getSettings()).toMatchObject({ minutesPerDay: 45, lessonSize: 15 });
    expect(await services.minutesNotice()).toBe(45);
    expect(await services.autoSync!("timer")).toBe(false);
    expect(await repo.setting("settings")).toEqual({ newWordsPerDay: 20 });
  });

  // Decision 197: with words in Anki there are no minutes, and no row the note could point to.
  it("has no note about the minutes with words in Anki", async () => {
    const { repo, services } = await open({}, "connected");
    await services.autoSync!("start");
    expect(await repo.setting("settings050.minutesNotice")).toBe("open");
    expect(await services.minutesNotice()).toBeNull();
  });

  it("waits for a sync of this run, also on a device that synced before", async () => {
    const saved = {
      place: { kind: "server", url: "https://vuurtoren.example", token: "ksync_t" },
      deviceName: "Phone",
      last: { at: 1000, sent: 0, received: 0 },
      error: null,
      devices: [],
    };
    const { repo, services } = await open({ "vuurtoren.sync": JSON.stringify(saved) });
    await services.autoSync!("start");
    for (const key of ["lessonSize", "minutesPerDay", "minutesNotice"])
      expect(await repo.setting(`settings050.${key}`)).toBeUndefined();
  });
});
