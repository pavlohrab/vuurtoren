/**
 * Texts and reading: import, analysis by the language server, the list of Your texts, reading plans
 * (cached per learner-model version) and what reading records (lookups, cloze answers,
 * finished segments).
 */
import {
  type AnalyzedToken,
  classifyTokens,
  contextGloss,
  DEFAULT_PLANNER,
  estimateVocabulary,
  hasDetachedParticle,
  type LearnerModel,
  meaningInSentence,
  normalizeKey,
  oneMeaning,
  type PlannerOptions,
  planText,
  segmentTokens,
  type SegmentPlan,
  splitVerbs,
  type StaircaseState,
  textDifficulty,
  tokenKey,
  updateStaircase,
  usualMeaning,
  withReadPrefix,
  type OutlineEntry,
  cleanOutline,
  pasteOutline,
} from "@app/core";
import {
  type Annotation,
  type AppEvent,
  type VuurtorenRepository,
  type StoredText,
  type TextSummary,
  type TextSource,
  contentHash,
  createUlidGenerator,
  takeTurn,
} from "@app/db";
import {
  type NlpClient,
  NlpError,
  type OcrResult,
  type OcrTextPage,
  type TextAnalysis,
} from "@app/nlp-client";
import { READ_SIDE, type PageScanner } from "../platform/pageScan.js";
import type { CarefulOutcome, CarefulPage } from "@app/ai";
import { jpegImage } from "./carefulImage.js";
import {
  IN_SENTENCE,
  composeGlosses,
  meaningsByPos,
  type LiveDictionary,
} from "./liveDictionary.js";
import { DEFAULT_STAIRCASE, type LearnerCache } from "./liveLearner.js";
import { fetchTexts } from "./textBatch.js";
import { asOldest } from "./liveStories.js";
import { computerFailure, nlpOutage } from "./liveSettings.js";
import { type CheckedText, ImportCancelledError, ScanKeptError } from "./ocrReview.js";
import {
  OLD_COMPUTER,
  OLD_COMPUTER_SCAN,
  OLD_SERVER_SCAN,
  OurError,
  scanFallbackNote,
  waitingForAnalysis,
} from "./errors.js";
import { titleFrom } from "./textTitle.js";
import { currentDevice } from "../platform/index.js";
import { grammarLevel, roughTextLevel, starterRanks } from "./textLevel.js";
import { pageTitle, pdfTitle } from "./importTitle.js";
import { coverArtworkFor } from "./coverArtwork.js";
import type {
  AppServices,
  ImportInput,
  ImportOptions,
  ReadingView,
  Settings,
  TextListItem,
} from "./types.js";

/** Max characters per /analyze/text request (server limit is higher; keeps requests snappy). */
const CHUNK_CHARS = 40_000;

/** Texts the list plans before it answers (the rest follow in the background, as many at once). */
const PLAN_FIRST = 8;

/** How long a scan's import waits for the server's health after a page upload got no answer. */
const HEALTH_RECHECK_MS = 5_000;
/** How long a scan's import waits for the server's first health check (one may be starting). */
const HEALTH_FIRST_MS = 20_000;

/** A health check that got no answer within its own limit (not a failed connection). */
class HealthLate extends Error {}

/** Split at paragraph (or line) boundaries into chunks of at most `max` chars. */
export function chunkText(text: string, max = CHUNK_CHARS): { start: number; text: string }[] {
  const chunks: { start: number; text: string }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) {
      const para = text.lastIndexOf("\n\n", end);
      const line = text.lastIndexOf("\n", end);
      const space = text.lastIndexOf(" ", end);
      end = para > start ? para + 2 : line > start ? line + 1 : space > start ? space + 1 : end;
    }
    chunks.push({ start, text: text.slice(start, end) });
    start = end;
  }
  return chunks;
}

/** The server's outline moved to offsets of the text with its line endings normalised; none when it sent none. */
function shiftOutline(
  text: string,
  outline: OutlineEntry[] | undefined,
): OutlineEntry[] | undefined {
  if (!outline) return undefined;
  const removed = (char: number) => (text.slice(0, char).match(/\r\n/g) ?? []).length;
  return outline.map((o) => ({ ...o, char: o.char - removed(o.char) }));
}

/** A text read from pages, with the server's title and outline of it when it is unchanged. */
interface Read {
  text: string;
  title?: string;
  outline?: OutlineEntry[];
  /** The learner checked it. */
  checked?: true;
}

/** Re-base chunk analyses into one token list for the whole text. */
function mergeChunkTokens(chunks: { start: number; tokens: AnalyzedToken[] }[]): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sentBase = 0;
  for (const { start, tokens } of chunks) {
    const base = out.length;
    let maxSent = -1;
    for (const t of tokens) {
      maxSent = Math.max(maxSent, t.sent);
      out.push({
        ...t,
        i: t.i + base,
        head: t.head + base,
        particle_of: t.particle_of === null ? null : t.particle_of + base,
        sent: t.sent + sentBase,
        start: t.start + start,
        end: t.end + start,
      });
    }
    sentBase += maxSent + 1;
  }
  return out;
}

/** The AnnotationAdded event of an annotation (its fields only, without `createdAt`). */
function annotationAdded(a: Omit<Annotation, "createdAt">): AppEvent {
  return {
    type: "AnnotationAdded",
    annId: a.annId,
    textId: a.textId,
    kind: a.kind,
    start: a.start,
    end: a.end,
    segment: a.segment,
    quote: a.quote,
    ...(a.color ? { color: a.color } : {}),
    ...(a.note ? { note: a.note } : {}),
  };
}

/** Text ids: ULIDs (`crypto.randomUUID` does not exist in insecure http contexts). */
const nextUlid = createUlidGenerator();

export interface LiveTextsDeps {
  /** Which device this is, for wording (default: the current device). */
  deviceKind?: () => "browser" | "desktop" | "android";
  repo: VuurtorenRepository;
  settings: () => Promise<Settings>;
  nlp: () => Promise<NlpClient>;
  /**
   * The language server for adding a text: a phone paired with its computer uses the computer's
   * (`computer: true`). Default: `nlp`.
   */
  importNlp?: () => Promise<{ client: NlpClient; computer: boolean }>;
  learner: LearnerCache;
  dictionary: LiveDictionary;
  /** After importing a PDF or a photo: make its cover (best effort; liveLibrary). */
  autoCover: (textId: string, file: Blob, filename: string, nlp: NlpClient) => Promise<void>;
  /** Scan pages on the phone (Android; default: none). */
  pageScanner?: () => PageScanner | null;
  /** Careful mode: one page read against its photo by the AI provider (AIServices.carefulCorrect). */
  careful?: (
    page: CarefulPage,
    opts: { flags: number; signal?: AbortSignal },
  ) => Promise<CarefulOutcome>;
  /** A page photo as careful mode sends it (default: a JPEG of at most 2000 px, `jpegImage`). */
  carefulImage?: (src: Blob | string) => Promise<CarefulPage["image"]>;
  /** Native mode: reading and blanks as evidence for the word's card (liveNative). */
  evidence?: () => ReadingEvidence;
  /** Keys that may become clozes without evidence, and are not introduced (assumedFamiliar.ts). */
  assumedFamiliar?: () => Promise<ReadonlySet<string>>;
  /**
   * The bundled analysis of a story or news text whose content is the bundle's, else null
   * (liveStories). Used before asking the language server.
   */
  bundledAnalysis?: (text: StoredText) => Promise<TextAnalysis | null>;
  /** A text's stored extras: seeded into the word sheet on opening; made after an analysis. */
  extras?: {
    /** Returns each word's English in its sentence, by token index (none: no extras). */
    seed: (
      text: StoredText,
      tokens: readonly AnalyzedToken[],
    ) => Promise<ReadonlyMap<number, string> | undefined>;
    fillLater: () => void;
    /** A text was just added on this device (English from AI is for these only). */
    markAdded?: (textId: string) => Promise<void>;
  };
}

/** What reading tells the native cards (see liveNative `evidence`). */
interface ReadingEvidence {
  /** Kept from now, answered when the result is called. */
  keepCloze: (key: string, correct: boolean, hinted: boolean) => () => Promise<unknown>;
}

/** Evidence is a side effect: a failure never stops reading. */
const quietly = (p: Promise<unknown> | undefined) =>
  p?.catch((e: unknown) => console.warn("Could not update the card:", e));

/**
 * A page photo from the phone (`data:image/jpeg;base64,…`) as a JPEG Blob to send to the server.
 * Any other URL is refused, so nothing but the phone's own photo is sent.
 */
function blobOf(src: string): Blob {
  const bytes = Uint8Array.from(atob(phoneJpeg(src)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: "image/jpeg" });
}

/** The base64 of a page photo from the phone; any other URL is refused. */
function phoneJpeg(src: string): string {
  const prefix = "data:image/jpeg;base64,";
  if (!src.startsWith(prefix))
    throw new OurError("A scanned page could not be opened on the phone. Scan the pages again.");
  return src.slice(prefix.length);
}

export function createLiveTexts({
  repo,
  settings,
  nlp,
  importNlp,
  learner,
  dictionary,
  autoCover,
  evidence,
  assumedFamiliar,
  extras,
  bundledAnalysis,
  pageScanner = () => null,
  deviceKind = () => currentDevice().kind,
  careful,
  carefulImage = jpegImage,
}: LiveTextsDeps) {
  // Text content never changes under an id within this client (imports get new ids); another
  // device's changes clear the cache through `autoSync`.
  const planCache = new Map<string, { version: number; view: ReadingView }>();
  /** Bumped when a text changed (its extras, details or cover): a plan made before is not kept. */
  const changedAt = new Map<string, number>();
  const inFlight = new Map<string, Promise<ReadingView | null>>();

  async function plannerOptions(): Promise<PlannerOptions> {
    const s = await settings();
    const st = (await learner.staircase(s.lang)) ?? DEFAULT_STAIRCASE;
    // The starter words below the start level.
    const below = await assumedFamiliar?.();
    return {
      ...DEFAULT_PLANNER,
      targetCoverage: st.targetCoverage,
      newWordBudget: s.newWords === "auto" ? st.newWordBudget : s.newWords,
      vocabEstimate: estimateVocabulary(await learner.counted()),
      ...(st.blankCut !== undefined ? { clozeMinRecall: st.blankCut } : {}),
      ...(below ? { assumedFamiliar: below, belowLevel: below } : {}),
    };
  }

  async function analyzeText(content: string, through?: NlpClient): Promise<TextAnalysis> {
    const client = through ?? (await nlp());
    const chunks = chunkText(content);
    const analyses = await client.analyzeText(
      "nl",
      chunks.map((c) => c.text),
    );
    if (
      !Array.isArray(analyses) ||
      analyses.length !== chunks.length ||
      analyses.some((analysis) => !Array.isArray(analysis?.tokens))
    ) {
      throw new Error("The server that prepares texts returned an incomplete text analysis.");
    }
    const tokens = mergeChunkTokens(
      chunks.map((c, k) => ({ start: c.start, tokens: analyses[k]!.tokens })),
    );
    const analyzerVersion = analyses[0]?.analyzerVersion;
    return { tokens, ...(analyzerVersion ? { analyzerVersion } : {}) };
  }

  /**
   * A story or news text synced from another device without its analysis: the bundle is here,
   * so no server is needed. Null for any other text.
   */
  async function fromBundle(text: StoredText): Promise<AnalyzedToken[] | null> {
    const bundled = await bundledAnalysis?.(text).catch(() => null);
    if (!bundled) return null;
    await repo.saveTextBundle(asOldest(text, bundled));
    return bundled.tokens;
  }

  /** The language server's analysis of a text, stored or not yet. */
  async function analysisOf(
    text: Pick<StoredText, "content" | "sourceKind" | "tokens">,
    client?: NlpClient,
  ): Promise<TextAnalysis> {
    try {
      const analysis = await analyzeText(text.content, client);
      if (text.sourceKind === "ai" && !analysis.tokens.some((t) => t.is_word))
        throw new Error("The server that prepares texts returned no words for the story.");
      return analysis;
    } catch (e) {
      if (nlpOutage(e) && !text.tokens)
        throw new OurError(waitingForAnalysis(deviceKind()), { cause: e });
      throw e;
    }
  }

  async function analyze(text: StoredText): Promise<AnalyzedToken[]> {
    const analysis = await analysisOf(text);
    await storeAnalysis(text, analysis);
    return analysis.tokens;
  }

  async function storeAnalysis(text: { id: string; content: string }, analysis: TextAnalysis) {
    // Derived data: kept in this device's analysis cache, not in the synced event log.
    await repo.saveTextAnalysis({
      textId: text.id,
      contentHash: contentHash(text.content),
      tokens: analysis.tokens,
      analyzerVersion: analysis.analyzerVersion ?? null,
    });
    // Its English and in-context meanings, for this device and the ones it syncs with.
    extras?.fillLater();
  }

  // Texts analysed before the language server's analyzer appeared on this device are
  // re-analysed once, in the background, when opened. A different but not newer analysis (an
  // older analyzer brought back, another device's analysis from an old log) is kept. The
  // server's version is asked once per session (null: unknown or offline).
  let serverAnalyzer: Promise<{ version: string; since: number } | null> | null = null;
  const refreshed = new Set<string>();
  function refreshIfStale(text: StoredText): void {
    if (!text.tokens || refreshed.has(text.id)) return;
    refreshed.add(text.id);
    serverAnalyzer ??= nlp()
      .then((c) => c.health())
      .then(
        async (h) =>
          h.analyzerVersion
            ? { version: h.analyzerVersion, since: await repo.analyzerSeen(h.analyzerVersion) }
            : null,
        () => null,
      );
    void serverAnalyzer
      .then(async (current) => {
        if (!current || current.version === text.analyzerVersion) return;
        if ((text.analyzedAt ?? 0) >= current.since) return;
        await analyze(text);
        planCache.delete(text.id);
      })
      .catch(() => {
        // Offline or the text is gone: the stored analysis stays in use.
      });
  }

  /** Concurrent callers for the same text share one computation (and one analysis). */
  function view(textId: string): Promise<ReadingView | null> {
    const running = inFlight.get(textId);
    if (running) return running;
    const p: Promise<ReadingView | null> = computeView(textId).finally(() => {
      if (inFlight.get(textId) === p) inFlight.delete(textId);
    });
    inFlight.set(textId, p);
    return p;
  }

  /**
   * Views of several texts, in their order: the cached ones as they are, the rest planned
   * together with one gloss lookup instead of one per text.
   */
  async function views(
    texts: readonly Pick<TextSummary, "id" | "wordCount">[],
  ): Promise<(ReadingView | null)[]> {
    const ready = new Map<string, ReadingView | null>();
    const running: Promise<void>[] = [];
    const rest: Pick<TextSummary, "id" | "wordCount">[] = [];
    for (const t of texts) {
      const hit = cachedView(t.id);
      const p = inFlight.get(t.id);
      if (hit) ready.set(t.id, hit);
      else if (p) running.push(p.then((v) => void ready.set(t.id, v)));
      else rest.push(t);
    }
    const planned = await computeViews(await fetchTexts(repo, rest));
    for (const v of planned) ready.set(v.text.id, v);
    await Promise.all(running);
    return texts.map((t) => ready.get(t.id) ?? null);
  }

  /** Texts waiting to be planned in the background (one run at a time). */
  let backlog: Promise<void> | null = null;
  function planLater(texts: TextSummary[]): void {
    if (backlog) return;
    backlog = (async () => {
      for (let i = 0; i < texts.length; i += PLAN_FIRST) {
        const batch = texts.slice(i, i + PLAN_FIRST).filter((t) => !cachedView(t.id));
        // After what the open screen reads.
        const behind = takeTurn(repo, () => "later");
        if (batch.length) await computeViews(await fetchTexts(behind, batch));
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        backlog = null;
      });
  }

  /** A fresh cached view (same learner-model version), if any. */
  function cachedView(textId: string): ReadingView | null {
    const cached = planCache.get(textId);
    return cached && cached.version === learner.version() ? cached.view : null;
  }

  async function computeView(textId: string): Promise<ReadingView | null> {
    // Only a text opened on its own is re-analyzed: planning many (Your texts, Words) never sends a
    // request per text.
    const hit = cachedView(textId);
    if (hit) {
      refreshIfStale(hit.text);
      return hit;
    }
    const text = await repo.getText(textId);
    if (!text) return null;
    if (text.tokens) refreshIfStale(text);
    return (await computeViews([text]))[0] ?? null;
  }

  /**
   * Plan several texts with one learner model, one planner-options read and one gloss lookup
   * for all their clozes (Your texts plans every text).
   */
  async function computeViews(texts: StoredText[]): Promise<ReadingView[]> {
    if (texts.length === 0) return [];
    const version = learner.version();
    const at = new Map(texts.map((t) => [t.id, changedAt.get(t.id) ?? 0]));
    const m = await learner.model();
    const opts = await plannerOptions();
    const staircase = { targetCoverage: opts.targetCoverage, newWordBudget: opts.newWordBudget };
    const views: ReadingView[] = [];
    const englishHere = new Map<string, ReadonlyMap<number, string>>();
    for (const text of texts) {
      let tokens: AnalyzedToken[];
      try {
        tokens = text.tokens ?? (await fromBundle(text)) ?? (await analyze(text));
      } catch (error) {
        if (text.sourceKind !== "ai") throw error;
        views.push({ text, tokens: [], plans: [], staircase, analysisPending: true });
        continue;
      }
      const here = await extras?.seed(text, tokens).catch(() => undefined);
      if (here) englishHere.set(text.id, here);
      const plans: SegmentPlan[] = planText(tokens, m, opts, text.content, here);
      views.push({
        text: { ...text, tokens },
        tokens,
        plans,
        staircase,
        ...(here ? { english: here } : {}),
      });
    }
    const cacheable = await dropUnhintableClozes(views, m, englishHere).catch(() => false);
    if (cacheable && version === learner.version()) {
      for (const v of views)
        if (!v.analysisPending && at.get(v.text.id) === (changedAt.get(v.text.id) ?? 0))
          planCache.set(v.text.id, { version, view: v });
    }
    return views;
  }

  /**
   * A cloze needs a meaning hint to be fair (one sentence often fits several words), so clozes
   * whose word has no translation are turned back into normal words. One lookup for all views.
   */
  async function dropUnhintableClozes(
    views: ReadingView[],
    m: LearnerModel,
    englishHere: ReadonlyMap<string, ReadonlyMap<number, string>>,
  ): Promise<boolean> {
    const split = new Set(views.flatMap((v) => [...splitVerbs(v.tokens)].map((i) => v.tokens[i]!)));
    const keyOf = (t: AnalyzedToken) => tokenKey(t, m, split.has(t));
    const clozeTokens = views.flatMap((v) =>
      v.plans.flatMap((p) => p.clozes).map((i) => v.tokens[i]!),
    );
    if (!clozeTokens.length) return true;
    const { found, complete } = await dictionary.lookupGlosses(
      clozeTokens.map((t) => ({ key: keyOf(t), lemma: t.lemma, pos: t.pos })),
    );
    // Dictionary unreachable: keep the clozes rather than silently removing them all.
    if (!complete) return false;
    for (const { text, tokens, plans } of views) {
      let base: ReturnType<typeof classifyTokens> | null = null;
      for (const plan of plans) {
        const drop = new Set(plan.clozes.filter((i) => !found.has(keyOf(tokens[i]!))));
        if (!drop.size) continue;
        base ??= classifyTokens(tokens, m, englishHere.get(text.id));
        plan.clozes = plan.clozes.filter((i) => !drop.has(i));
        for (const p of plan.tokens) if (drop.has(p.i)) p.label = base[p.i]?.label ?? "known";
      }
    }
    return true;
  }

  /** Save the story and reuse the analysis of the draft chosen during the coverage check. */
  async function saveText(
    t: { title: string; content: string; source: TextSource },
    analysis?: TextAnalysis,
  ) {
    const textId = nextUlid();
    await repo.append({
      type: "TextImported",
      textId,
      title: t.title,
      lang: (await settings()).lang,
      source: t.source,
      content: t.content,
      outline: [],
    });
    if (analysis) {
      await storeAnalysis({ id: textId, content: t.content }, analysis).catch((error: unknown) =>
        console.warn("Could not save the story’s analysis:", error),
      );
    }
    return textId;
  }

  /**
   * ML Kit's layout of every page of a scan, read on the phone and kept there with the photos,
   * so a scan made while no language server answers is ready to be read later.
   */
  async function readLayouts(
    scan: { id: string; pages: number },
    onProgress: ((msg: string) => void) | undefined,
    opts: ImportOptions,
  ): Promise<OcrTextPage[]> {
    const scanner = pageScanner();
    if (!scanner) throw new OurError("Scanning pages needs the Android app.");
    const layouts: OcrTextPage[] = [];
    for (let n = 1; n <= scan.pages; n++) {
      if (opts.signal?.aborted) throw new ImportCancelledError();
      onProgress?.(`Getting page ${n} of ${scan.pages} ready…`);
      layouts.push(await scanner.read(scan.id, n));
    }
    return layouts;
  }

  /**
   * Add a text through `client`: read it (a page, a PDF, a photo), analyse it, store it.
   * `layouts`: every page of a scan as read on the phone (`readLayouts`). `checked` gets a scan's
   * text once the learner has checked it on the check screen, and the server's title of it.
   */
  async function importWith(
    client: NlpClient,
    input: ImportInput,
    onProgress: ((msg: string) => void) | undefined,
    opts: ImportOptions,
    layouts: OcrTextPage[] = [],
    checked: { text?: string; title?: string } = {},
  ): Promise<string> {
    /** What the server read, with its title and outline (a text no one checked). */
    const asRead = (r: OcrResult): Read => {
      const outline = shiftOutline(r.text, r.outline);
      return {
        text: r.text,
        ...(r.title ? { title: r.title } : {}),
        ...(outline ? { outline } : {}),
      };
    };
    /** What the check screen is shown of `r` besides its text and flags. */
    const layoutOf = (r: OcrResult) => ({
      ...(r.outline ? { outline: r.outline } : {}),
      ...(r.blocks ? { blocks: r.blocks } : {}),
      ...(r.left_out ? { leftOut: r.left_out } : {}),
    });
    /**
     * Careful mode, when ticked: each page of `r` goes with its photo (`image(n)`) to the AI
     * provider, one after the other. A page with no blocks is not sent, and one that fails stays
     * as we read it ("unchanged"); Cancel stops them all.
     */
    const carefulPass = async (
      r: OcrResult,
      pages: number,
      image: (n: number) => Promise<CarefulPage["image"]>,
    ): Promise<{ careful?: { n: number; outcome: CarefulOutcome }[] }> => {
      if (!opts.careful || !careful || !opts.review) return {};
      const done: { n: number; outcome: CarefulOutcome }[] = [];
      for (let n = 1; n <= pages; n++) {
        const blocks = (r.blocks ?? []).filter((b) => b.page === n);
        if (blocks.length === 0) {
          done.push({ n, outcome: { status: "unchanged", reason: "empty" } });
          continue;
        }
        if (opts.signal?.aborted) throw new ImportCancelledError();
        onProgress?.(`Correcting page ${n} of ${pages} with AI…`);
        let outcome: CarefulOutcome;
        try {
          const page: CarefulPage = {
            n,
            blocks: blocks.map((b, i) => ({ id: String(i + 1), kind: b.kind, text: b.text })),
            leftOut: (r.left_out ?? [])
              .filter((d) => d.page === n)
              .map((d) => ({ reason: d.reason, text: d.text })),
            image: await image(n),
          };
          const flags = (r.review?.flags ?? []).filter((f) => f.box.page === n).length;
          outcome = await careful(page, { flags, ...(opts.signal ? { signal: opts.signal } : {}) });
        } catch (e) {
          if (opts.signal?.aborted) throw new ImportCancelledError();
          console.warn(`Careful mode could not correct page ${n}:`, e);
          outcome = { status: "unchanged", reason: "provider" };
        }
        done.push({ n, outcome });
      }
      return { careful: done };
    };
    /**
     * The checked text with its outline from the check screen, edited or not. When the server
     * sent no outline and the learner marked no heading, it stays unknown (the reader may guess
     * one). The server's title only while the text is unchanged.
     */
    const fromCheck = (r: OcrResult, c: CheckedText): Read => {
      const outline =
        r.outline !== undefined || c.outline.length > 0
          ? shiftOutline(c.text, c.outline)
          : undefined;
      return {
        text: c.text,
        ...(c.text === r.text && r.title ? { title: r.title } : {}),
        ...(outline ? { outline } : {}),
        checked: true,
      };
    };
    /** OCR, then (when asked for and something looks misread) the learner's review. */
    /** `photo`: a chosen photo, whose careful mode (when ticked) is skipped on this path. */
    const recognise = async (file: File, photo = false): Promise<Read> => {
      const r = await client.ocr(file, "nl", file.name, { review: Boolean(opts.review) });
      if (!opts.review || !r.review || r.review.flags.length === 0) return asRead(r);
      onProgress?.("Waiting for you to check the text…");
      const checked = await opts.review({
        text: r.text,
        flags: r.review.flags,
        pages: r.review.pages,
        ...layoutOf(r),
        ...(photo && opts.careful ? { carefulSkipped: true as const } : {}),
      });
      if (checked === null) throw new ImportCancelledError();
      return fromCheck(r, checked);
    };
    /** The server's health, or null when it does not answer; Cancel stops the wait. */
    const healthOrNull = () =>
      client.health(opts.signal ? { signal: opts.signal } : {}).catch(() => {
        if (opts.signal?.aborted) throw new ImportCancelledError();
        return null;
      });
    /**
     * A photo chosen on the computer, read like a scan's page: `/ocr/page` with no layout, then
     * `/ocr/pages`, when the server has the layout detector (health `layoutDetector`). Without
     * it, or when `/ocr/page` is missing, has no engine or refuses the file, `/ocr` reads the
     * photo as before. The check screen shows the page as the server read it (straightened,
     * so the boxes fit), or, from a server that sends no picture, the photo on the computer.
     */
    const readPhoto = async (file: File): Promise<Read> => {
      if ((await healthOrNull())?.layoutDetector !== true) return recognise(file, true);
      let page: OcrTextPage;
      try {
        page = await client.ocrPage(
          1,
          file,
          null,
          "nl",
          opts.signal ? { signal: opts.signal } : {},
        );
      } catch (e) {
        if (e instanceof NlpError && [404, 405, 415, 422, 503].includes(e.status ?? 0))
          return recognise(file, true);
        throw e;
      }
      const { image, ...read } = page;
      const r = await client.ocrPages([read], "nl", {
        review: Boolean(opts.review),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      // The page as the server read it, so the blocks fit the picture; else the photo itself.
      const changes = await carefulPass(r, 1, () => carefulImage(image ?? file));
      const flags = r.review?.flags ?? [];
      // Careful mode always opens the check screen, also with no word to check: it shows the AI's
      // changes, or says the AI left the page as read or could not check it.
      if (!opts.review || (flags.length === 0 && !changes.careful)) return asRead(r);
      onProgress?.("Waiting for you to check the text…");
      let url: string | undefined;
      try {
        const checked = await opts.review({
          text: r.text,
          flags,
          pages: [{ n: 1 }],
          photo: async () =>
            image
              ? { src: image, width: page.width, height: page.height }
              : { src: (url ??= URL.createObjectURL(file)) },
          ...layoutOf(r),
          ...changes,
        });
        if (checked === null) throw new ImportCancelledError();
        return fromCheck(r, checked);
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    };
    /**
     * Pages scanned on the phone. ML Kit's layout of each page is read there; the page's photo
     * and that layout go to the server (or the paired computer), whose engine reads the letters
     * and drops the photo, and `/ocr/pages` builds the text and its title. A server that can't
     * read photos (health `scanEngine` not true, or no `/ocr/page`), or a page whose upload
     * fails while the server still answers, gets ML Kit's words for the whole scan instead
     * (`/ocr/text`). The check screen shows the phone's own photos.
     */
    /**
     * The server's health, asked for no longer than `limitMs`, and stopped on Cancel. With no
     * answer by then it fails with `HealthLate`.
     */
    const quickHealth = async (limitMs = HEALTH_RECHECK_MS) => {
      const late = new AbortController();
      const timer = setTimeout(() => late.abort(), limitMs);
      const signal = opts.signal ? AbortSignal.any([opts.signal, late.signal]) : late.signal;
      try {
        return await client.health({ signal });
      } catch (e) {
        if (late.signal.aborted && !opts.signal?.aborted) throw new HealthLate("", { cause: e });
        throw e;
      } finally {
        clearTimeout(timer);
      }
    };
    /**
     * Is the server away after an upload got no answer? `failure`: how the first health check
     * failed, if it did. Otherwise it is asked again (`quickHealth`).
     */
    const serverAway = async (failure: unknown): Promise<boolean> => {
      if (failure !== undefined) return nlpOutage(failure);
      return quickHealth().then(
        () => false,
        (h: unknown) => h instanceof HealthLate || nlpOutage(h),
      );
    };
    const readScan = async (scan: { id: string; pages: number }): Promise<Read> => {
      const scanner = pageScanner();
      if (!scanner) throw new OurError("Scanning pages needs the Android app.");
      let healthFailure: unknown;
      // A slow or starting server is not away: with no answer by then, the first photo decides.
      const health = await quickHealth(HEALTH_FIRST_MS).catch((e: unknown) => {
        if (!(e instanceof HealthLate)) healthFailure = e;
        return null;
      });
      const cancelled = () => {
        if (opts.signal?.aborted) throw new ImportCancelledError();
      };
      cancelled();
      // No answer at all (the phone is away from home): the scan waits on the phone now. A
      // health that answered with an error: send the photos anyway, and the first one decides.
      if (health === null && nlpOutage(healthFailure)) throw healthFailure;
      // No `scanEngine`: older than `/ocr/page`. Some builds have `/ocr/text` (the phone's words),
      // 0.4.3 has neither; its 404 there says to update.
      const photos = health === null || health.scanEngine === true;
      const read: OcrTextPage[] = [];
      let fromPhotos = photos;
      for (let n = 1; n <= scan.pages; n++) {
        cancelled();
        const layout = layouts[n - 1];
        if (!layout || !fromPhotos) continue;
        onProgress?.(`Reading page ${n} of ${scan.pages}…`);
        try {
          const photo = blobOf((await scanner.photo(scan.id, n, READ_SIDE)).src);
          cancelled();
          read.push(
            await client.ocrPage(
              n,
              photo,
              layout,
              "nl",
              opts.signal ? { signal: opts.signal } : {},
            ),
          );
        } catch (e) {
          cancelled();
          if (!(e instanceof NlpError)) throw e;
          // A server older than `/ocr/page`, or one without its engine: ML Kit's words, as before.
          const old = [404, 405, 503].includes(e.status ?? 0);
          // The server or the computer's language server is down: the scan waits on the phone.
          if (e.status === 502 || e.status === 504) throw e;
          // A lost connection, a refused photo or an engine that failed: ML Kit's words for
          // every page, since `/ocr/pages` takes only pages its engine read.
          // No answer and no health either: the server is away, and the scan waits for it. A
          // server whose first health check got no answer is not asked again.
          if (e.status === null) {
            const away = await serverAway(healthFailure);
            cancelled();
            if (away) throw e;
          }
          if (!old) onProgress?.(scanFallbackNote(n));
          fromPhotos = false;
        }
      }
      cancelled();
      onProgress?.("Cleaning up and checking the text…");
      let r: OcrResult;
      try {
        r = fromPhotos
          ? await client.ocrPages(read, "nl", { review: Boolean(opts.review) })
          : await client.ocrText(layouts, "nl", { review: Boolean(opts.review) });
      } catch (e) {
        if (e instanceof NlpError && (e.status === 404 || e.status === 405))
          throw new OurError(OLD_SERVER_SCAN, { cause: e });
        throw e;
      }
      if (!opts.review) return asRead(r);
      const changes = await carefulPass(r, scan.pages, async (n) => ({
        mediaType: "image/jpeg",
        data: phoneJpeg((await scanner.photo(scan.id, n, READ_SIDE)).src),
      }));
      // A scan always opens the check screen; each page's photo is loaded once it is shown there.
      // The pages read for the text: the engine's when it read them, else ML Kit's.
      const emptyPages = (fromPhotos ? read : layouts)
        .filter((p) => p.words.length === 0)
        .map((p) => p.n);
      onProgress?.("Waiting for you to check the text…");
      const checked = await opts.review({
        text: r.text,
        flags: r.review?.flags ?? [],
        pages: Array.from({ length: scan.pages }, (_, i) => ({ n: i + 1 })),
        photo: (n) => scanner.photo(scan.id, n),
        emptyPages,
        ...layoutOf(r),
        ...changes,
      });
      if (checked === null) throw new ImportCancelledError();
      return fromCheck(r, checked);
    };
    let title: string;
    let content: string;
    let ref: string | undefined;
    // Pasted text keeps its headings; Talk writes none. The web link and a PDF keep the server's
    // when it sent them; a checked scan, photo or scanned PDF keeps the check screen's. A saved
    // scan finished with its kept text has none (the phone keeps only text and title).
    let outline: OutlineEntry[] | undefined;
    // The learner checked this text just now: kept, should adding it fail.
    let wasChecked = false;
    if ("checked" in input && input.checked) {
      ({ text: content, outline, title } = input.checked);
      if (input.kind === "scan") {
        checked.text = content;
        checked.title = title;
      } else ref = input.file.name;
    } else if (input.kind === "paste") {
      ({ content, outline } = pasteOutline(input.content));
      title = input.title?.trim() || titleFrom(content);
      ref = input.ref;
    } else if (input.kind === "talk") {
      content = input.content;
      outline = [];
      title = input.title?.trim() || titleFrom(content);
      ref = input.ref;
    } else if (input.kind === "url") {
      onProgress?.("Fetching the page…");
      const page = await client.extractUrl(input.url);
      // The line endings are normalised below, so the server's offsets move with them.
      content = page.text.replace(/\r\n?/g, "\n");
      outline = shiftOutline(page.text, page.outline);
      title =
        input.title?.trim() ||
        (page.title && pageTitle(page.title, page.url)) ||
        titleFrom(content);
      ref = page.url;
    } else if (input.kind === "pdf") {
      onProgress?.("Reading the PDF…");
      const pdf = await client.extractPdf(input.file, input.file.name);
      if (pdf.needs_ocr) {
        if ((await healthOrNull())?.ocr === false) {
          throw new OurError(
            "This PDF is scanned. Reading scanned pages needs text recognition, which the server that prepares texts does not have.",
          );
        }
        onProgress?.(
          "This PDF is scanned, so Vuurtoren is reading the text from the pages. This can take a while…",
        );
        const scanned = await recognise(input.file);
        ({ text: content, outline } = scanned);
        wasChecked = scanned.checked === true;
      } else {
        content = pdf.text;
        outline = shiftOutline(pdf.text, pdf.outline);
      }
      title = input.title?.trim() || pdfTitle(pdf.title, content, input.file.name);
      ref = input.file.name;
    } else if (input.kind === "scan" && input.text !== undefined) {
      // A saved scan whose text was checked before: it goes straight to the analysis.
      content = input.text;
      title = input.title?.trim() || input.textTitle || titleFrom(content);
    } else if (input.kind === "scan") {
      const scanned = await readScan(input.scan);
      wasChecked = scanned.checked === true;
      content = scanned.text;
      outline = scanned.outline;
      title = input.title?.trim() || scanned.title || titleFrom(content);
      if (scanned.checked) {
        checked.text = content;
        if (scanned.title) checked.title = scanned.title;
      }
    } else {
      onProgress?.("Recognizing text in the photo…");
      const photo = await readPhoto(input.file);
      wasChecked = photo.checked === true;
      content = photo.text;
      outline = photo.outline;
      title = input.title?.trim() || photo.title || titleFrom(content);
      ref = input.file.name;
    }
    if (wasChecked && content.trim())
      opts.onChecked?.({ text: content, ...(outline ? { outline } : {}), title });
    // Normalise line endings so paragraph detection ("\n\n") works for Windows text too.
    content = content.replace(/\r\n?/g, "\n");
    if (!content.trim()) throw new Error("No text found to import.");
    const textId = nextUlid();
    onProgress?.("Analyzing the text…");
    // The text is stored only once its analysis is in, so a failed analysis leaves no text
    // behind for a retry to double.
    const sourceKind = input.kind === "scan" ? "image" : input.kind;
    const analysis = await analysisOf({ content, sourceKind, tokens: null }, client);
    if (opts.signal?.aborted) throw new ImportCancelledError();
    await repo.append({
      type: "TextImported",
      textId,
      title,
      lang: (await settings()).lang,
      source: ref === undefined ? { kind: sourceKind } : { kind: sourceKind, ref },
      content,
      ...(outline ? { outline: cleanOutline(content, outline) } : {}),
    });
    // Cancel while it was being saved: Cancel still means the text is not added.
    if (opts.signal?.aborted) {
      await repo.append({ type: "TextDeleted", textId });
      throw new ImportCancelledError();
    }
    // Before its analysis is stored, which starts the background work on it.
    await extras
      ?.markAdded?.(textId)
      .catch((e: unknown) => console.warn("Could not mark the text:", e));
    opts.onSaved?.(textId);
    // The text is in the library: the scan's photos leave the phone now, so Android closing
    // the app during the steps below can't leave it under Saved scans for a second Finish.
    if (input.kind === "scan")
      await pageScanner()
        ?.discard(input.scan.id)
        .catch((e: unknown) => console.warn("Could not delete the scanned pages:", e));
    // The text is in, so the import does not fail here: the reader analyses it when it opens.
    await storeAnalysis({ id: textId, content }, analysis).catch((error: unknown) =>
      console.warn("Could not save the text's analysis:", error),
    );
    if (input.kind === "pdf" || input.kind === "image") {
      onProgress?.("Making a cover…");
      await autoCover(textId, input.file, input.file.name, client);
    }
    return textId;
  }

  /**
   * Texts read partly on an app from before seen ranges and read on with them: their old pages
   * count as a seen start of the text (`withReadPrefix`), so the share seen and the finish add
   * both up. The pages' last character comes from the text's segments, as the reader cuts them.
   */
  async function withReadPrefixes<T extends TextListItem>(items: T[]): Promise<T[]> {
    const mixed = items.filter(
      (t) =>
        (t.legacySegment ?? 0) > 0 &&
        (t.rangesRecorded || t.seenShare !== undefined) &&
        t.finishedAt === undefined &&
        !(t.pages != null && t.legacySegment! >= t.pages),
    );
    if (mixed.length === 0) return items;
    const ranges = await repo.seenRanges();
    const prefixed = new Map<string, { share: number; finishedAt: number | null }>();
    for (const s of await fetchTexts(repo, mixed)) {
      if (!s.tokens) continue;
      const segments = segmentTokens(s.tokens, undefined, s.content);
      const legacy = Math.min(segments.length, mixed.find((t) => t.id === s.id)!.legacySegment!);
      const end = segments[legacy - 1]?.charEnd ?? 0;
      prefixed.set(
        s.id,
        withReadPrefix(
          ranges.filter((r) => r.textId === s.id),
          end,
          s.content.length,
        ),
      );
    }
    return items.map((t) => {
      const p = prefixed.get(t.id);
      if (!p) return t;
      const { finishedAt: _old, ...rest } = t;
      void _old;
      return {
        ...rest,
        seenShare: p.share,
        ...(p.finishedAt !== null ? { finishedAt: p.finishedAt } : {}),
      } as T;
    });
  }

  const services: Pick<
    AppServices,
    | "listTexts"
    | "getReading"
    | "importText"
    | "deleteText"
    | "glosses"
    | "recordLookup"
    | "recordClozeAnswer"
    | "finishSegment"
    | "savePlace"
    | "markNotRead"
    | "recordSeen"
    | "seenRanges"
    | "annotations"
    | "addAnnotation"
    | "restoreAnnotation"
    | "setAnnotationNote"
    | "setAnnotationColor"
    | "removeAnnotation"
  > = {
    async listTexts(opts?: { quick?: boolean }): Promise<TextListItem[]> {
      const texts = await repo.listTexts({ includeCoverSample: true });
      // Titles and progress come at once; plans (coverage, pages) only for the texts the
      // learner sees first: those being read, then the newest. The rest are planned after the
      // list is back, a batch at a time, and say so (`planning`) until then.
      const stale = texts
        .filter((t) => t.analyzed && !cachedView(t.id))
        .sort(
          (a, b) =>
            Number(b.lastSegment > 0) - Number(a.lastSegment > 0) || b.createdAt - a.createdAt,
        );
      const now = stale.slice(0, PLAN_FIRST);
      const later = stale.slice(PLAN_FIRST);
      if (opts?.quick) {
        // The plan's pages are the text's segments: counted from the stored tokens at once,
        // without the learner model, the planner options and the gloss lookup a plan waits for.
        const pagesOf = new Map(
          (await fetchTexts(repo, now)).map((s) => [
            s.id,
            s.tokens ? segmentTokens(s.tokens, undefined, s.content).length : null,
          ]),
        );
        return withReadPrefixes(
          texts.map(({ coverSample, ...t }) => {
            const v = t.analyzed ? cachedView(t.id) : null;
            const d = v ? textDifficulty(v.plans) : null;
            return {
              ...t,
              ...coverArtworkFor(t, coverSample),
              coverage: d?.coverage ?? null,
              newTypes: d?.newTypes ?? null,
              pages: v ? v.plans.length : (pagesOf.get(t.id) ?? null),
            };
          }),
        );
      }
      // Batched text reads and one gloss lookup for the batch instead of several per text.
      const planned = new Map(
        (await computeViews(await fetchTexts(repo, now))).map((v) => [v.text.id, v]),
      );
      if (later.length) planLater(later);
      const waiting = new Set(later.map((t) => t.id));
      const rank = await starterRanks().catch(() => null);
      // The grammar level from each analyzed text's stored grammar hits. One read for all texts
      // (200 statements → 1), of the topics alone.
      const grammarOf = new Map(
        (await repo.allTextGrammarTopics()).map(
          (g) => [g.textId, grammarLevel(g.topics.map((topic) => ({ topic })))] as const,
        ),
      );
      return withReadPrefixes(
        texts.map(({ coverSample, ...t }) => {
          const v = t.analyzed ? (cachedView(t.id) ?? planned.get(t.id)) : undefined;
          const d = v ? textDifficulty(v.plans) : null;
          return {
            ...t,
            ...coverArtworkFor(t, coverSample),
            coverage: d?.coverage ?? null,
            newTypes: d?.newTypes ?? null,
            roughLevel: v && rank ? roughTextLevel(v.tokens, rank) : null,
            grammarLevel: grammarOf.get(t.id) ?? null,
            pages: v ? v.plans.length : null,
            ...(waiting.has(t.id) && !v ? { planning: true } : {}),
          };
        }),
      );
    },

    async getReading(textId) {
      const v = await view(textId);
      // Read fresh each time: the cached view does not follow the pages recorded since.
      return v && { ...v, readPages: await repo.readPages(textId) };
    },

    async importText(
      input: ImportInput,
      onProgress?: (msg: string) => void,
      opts: ImportOptions = {},
    ): Promise<string> {
      // A scan's layout is read on the phone first, so it is kept even when no server answers.
      const layouts =
        input.kind === "scan" && input.text === undefined && !input.checked
          ? await readLayouts(input.scan, onProgress, opts)
          : [];
      let through: { client: NlpClient; computer: boolean };
      try {
        through = importNlp ? await importNlp() : { client: await nlp(), computer: false };
      } catch (e) {
        // A computer too old to add texts: updating it is what helps, not waiting for it. A scan
        // still waits under Saved scans, with that reason.
        if (e instanceof OurError && e.message === OLD_COMPUTER)
          throw input.kind === "scan" ? new ScanKeptError(true, OLD_COMPUTER, { cause: e }) : e;
        // The paired computer can't be used now (its sync stopped, no token): the scan waits
        // on the phone, as when no language server answers.
        if (input.kind === "scan" && !opts.signal?.aborted)
          throw new ScanKeptError(e instanceof OurError);
        throw e;
      }
      const { client, computer } = through;
      const checked: { text?: string; title?: string } = {};
      try {
        return await importWith(client, input, onProgress, opts, layouts, checked);
      } catch (e) {
        // No language server answered: the scan waits on the phone, with the text the learner
        // checked, so Finish skips reading it and the check screen.
        const failure = e instanceof OurError ? e.cause : e;
        if (input.kind === "scan" && !opts.signal?.aborted && nlpOutage(failure)) {
          if (checked.text !== undefined)
            await pageScanner()
              ?.keepText(input.scan.id, checked.text, checked.title)
              .catch((w: unknown) => console.warn("Could not keep the scan's text:", w));
          // The computer answered (its language server is missing or failed): it is on the
          // same Wi-Fi with Vuurtoren open, so say what it said. The scan still waits.
          const said =
            computer && failure instanceof NlpError && failure.status !== null
              ? computerFailure(failure)
              : null;
          throw new ScanKeptError(computer, said ?? undefined, { cause: failure });
        }
        // A 404 to /ocr/text: an old build without it, or, from a computer, a phone it no
        // longer knows. A computer that answers its /health is the old build.
        if (e instanceof OurError && e.message === OLD_SERVER_SCAN) {
          if (!computer) throw e;
          const health = await client.health().then(
            () => null,
            (h: unknown) => h,
          );
          if (health === null) throw new OurError(OLD_COMPUTER_SCAN, { cause: e.cause });
          const said = computerFailure(health);
          throw said ? new OurError(said, { cause: health }) : e;
        }
        // The paired computer did not answer, or can't add texts now: say what it needs.
        const cause = e instanceof OurError ? e.cause : e;
        const said = computer ? computerFailure(cause) : null;
        if (said) throw new OurError(said, { cause });
        throw e;
      }
    },

    async deleteText(textId: string): Promise<void> {
      await repo.append({ type: "TextDeleted", textId });
      planCache.delete(textId);
    },

    async glosses(
      textId: string,
      tokenIndices: number[],
    ): Promise<Record<number, { text: string; note?: string }>> {
      const v = await view(textId);
      if (!v) return {};
      const m = await learner.model();
      const out: Record<number, { text: string; note?: string }> = {};
      const split = splitVerbs(v.tokens);
      const items = tokenIndices.flatMap((i) => {
        const clicked = v.tokens[i];
        if (!clicked) return [];
        const t =
          clicked.particle_of !== null ? (v.tokens[clicked.particle_of] ?? clicked) : clicked;
        // Grammar and structure first (contextGloss.ts): possessives, names, diminutives.
        const here = contextGloss(t, v.tokens);
        if (here.fixed) {
          out[i] = { text: here.fixed };
          return [];
        }
        const lemma = here.lemma ?? t.lemma;
        // A key no card has: the dictionary answers for this form, not the lemma's card.
        const key = here.notTheCard
          ? `form:${normalizeKey(lemma)}`
          : tokenKey(t, m, split.has(t.i));
        return [{ i, t, key, lemma, pos: t.pos }];
      });
      if (!items.length) return out;
      const { found, notes, guesses } = await dictionary.lookupGlosses(items);

      // Every word in its sentence: the English it became in the sentence's translation (kept
      // with the text, so usually no request), and that translation.
      const spans = new Map<number, [number, number]>();
      for (const t of v.tokens) {
        const s = spans.get(t.sent);
        if (s) s[1] = t.end;
        else spans.set(t.sent, [t.start, t.end]);
      }
      const inSentence = (it: (typeof items)[number]) => {
        const [s0, s1] = spans.get(it.t.sent) ?? [it.t.start, it.t.end];
        return {
          sentence: v.text.content.slice(s0, s1),
          start: it.t.start - s0,
          end: it.t.end - s0,
        };
      };
      const words = items.filter((it) => it.t.is_word).map((it) => ({ it, w: inSentence(it) }));
      const aligned = await dictionary.alignWords(words.map((x) => x.w));
      const translations = await dictionary.translateSentences([
        ...new Set(words.map((x) => x.w.sentence)),
      ]);
      // All of a word's meanings, for the sentence to choose from (one dictionary request).
      const dict = await dictionary
        .dictionaryFor([...new Set(items.map((it) => it.lemma))])
        .catch(() => ({}) as Awaited<ReturnType<LiveDictionary["dictionaryFor"]>>);

      for (const { it, w } of words) {
        // The card's meaning, unless it is another part of speech's ("al": already, not all).
        const byPos = meaningsByPos(dict[it.lemma], it.pos);
        const usual = usualMeaning(found.get(it.key), byPos.here, byPos.elsewhere);
        const a = aligned.get(dictionary.alignKey(w));
        const guess = guesses.get(it.key);
        if (usual && guess !== "compound") {
          const chosen = meaningInSentence({
            pos: it.t.pos,
            usual,
            meanings: [usual, ...composeGlosses(null, dict[it.lemma], it.pos).glosses],
            aligned: a,
            translation: translations.get(w.sentence),
            separable: hasDetachedParticle(v.tokens, it.t),
          });
          if (chosen)
            out[it.i] = chosen.inSentence
              ? { text: chosen.text, note: IN_SENTENCE }
              : { text: chosen.text };
          else {
            const note = notes.get(it.key);
            const one = oneMeaning(usual);
            out[it.i] = note ? { text: one, note } : { text: one };
          }
        } else if (a && (a.confident || !usual)) {
          // No meaning, or only a compound guess: the English it became in its sentence.
          out[it.i] = { text: a.text, note: IN_SENTENCE };
        } else if (usual) {
          const note = notes.get(it.key);
          const one = oneMeaning(usual);
          out[it.i] = note ? { text: one, note } : { text: one };
        }
      }
      return out;
    },

    async recordLookup(textId: string, key: string): Promise<void> {
      // A lookup feeds suggestions and Practice, not the review schedule.
      await repo.append({ type: "WordLookedUp", lang: (await settings()).lang, key, textId });
      // The word becomes "seen": update it in the model (that word only; its note's other forms
      // follow at the next full read), and keep the current page's plan stable.
      learner.refreshWord(key);
    },

    async recordClozeAnswer(key: string, correct: boolean, hinted: boolean): Promise<void> {
      // Its card is answered after the blank is saved, also when that failed.
      const card = evidence?.().keepCloze(key, correct, hinted);
      try {
        const { lang } = await settings();
        await repo.append({ type: "ClozeAnswered", lang, key, correct, hinted, at: Date.now() });
      } finally {
        await quietly(card?.());
      }
      // Like a lookup: update that word in the model, keep the current page's plan stable.
      learner.refreshWord(key);
    },

    async markNotRead(textId): Promise<void> {
      await repo.append({ type: "ReadingReset", textId });
      planCache.delete(textId);
    },

    async recordSeen(textId, start, end, at): Promise<void> {
      await repo.append({ type: "TextRangeSeen", textId, start, end, at });
    },

    seenRanges: (textId) => repo.seenRanges(textId),

    async savePlace(textId, segment, char): Promise<void> {
      await repo.append({ type: "ReadingPlace", textId, segment, char });
      // The cached view keeps its text record: give it the new place too.
      const cached = planCache.get(textId);
      if (cached) {
        cached.view = { ...cached.view, text: { ...cached.view.text, place: { segment, char } } };
      }
    },

    annotations: (textId) => repo.annotations(textId),

    async addAnnotation(a): Promise<string> {
      const annId = nextUlid();
      await repo.append(annotationAdded({ ...a, annId }));
      return annId;
    },

    async restoreAnnotation(a): Promise<void> {
      await repo.append(annotationAdded(a));
    },

    async setAnnotationNote(annId, note): Promise<void> {
      await repo.append({ type: "AnnotationNoteSet", annId, note });
    },

    async setAnnotationColor(annId, color): Promise<void> {
      await repo.append({ type: "AnnotationColorSet", annId, color });
    },

    async removeAnnotation(annId): Promise<void> {
      await repo.append({ type: "AnnotationRemoved", annId });
    },

    async finishSegment(textId, segment, outcome): Promise<StaircaseState> {
      const { lang } = await settings();
      const current = (await repo.staircase(lang)) ?? DEFAULT_STAIRCASE;
      const page = {
        type: "ReadingProgress",
        textId,
        segment,
        clozeAccuracy: outcome.clozeAccuracy,
        lookupsPer100: outcome.lookupsPer100,
        // The seen ranges finish the text, not the pages.
        rangesRecorded: true,
      } as const;
      // Passed without being seen: the place moves on, nothing was read.
      if (outcome.seen === false) {
        await repo.append({ ...page, unseen: true });
        return current;
      }
      const next = updateStaircase(current, outcome);
      // Both or neither: a page tried again after a failure must not be recorded twice.
      await repo.appendAll([page, { type: "StaircaseUpdated", lang, state: next }]);
      learner.changed();
      return next;
    },
  };

  return {
    view,
    views,
    analyze,
    saveText,
    analyzeText,
    /** Plans depend on card glosses and shared data: recompute them (sync, another device). */
    clearPlans: () => planCache.clear(),
    /** One text changed (its extras, details or cover): plan it again. */
    forget: (textId: string) => {
      planCache.delete(textId);
      inFlight.delete(textId);
      changedAt.set(textId, (changedAt.get(textId) ?? 0) + 1);
    },
    services,
  };
}

export type LiveTexts = ReturnType<typeof createLiveTexts>;
