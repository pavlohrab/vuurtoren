/** HTTP client for server/nlp. Types mirror server/nlp/src/vuurtoren_nlp/models.py. */

export type NlpLang = "nl";

export interface Token {
  i: number;
  text: string;
  lemma: string;
  /** Other plausible lemmas (model vs dictionary); the matcher tries all of them. */
  alt_lemmas: string[];
  pos: string;
  morph: string;
  dep: string;
  head: number;
  sent: number;
  start: number;
  end: number;
  is_word: boolean;
  is_propn: boolean;
  is_num: boolean;
  particle_of: number | null;
  /** wordfreq Zipf frequency of the lemma: ~7 very common, ~1 rare, 0 unknown. */
  zipf: number;
}

export interface TextAnalysis {
  tokens: Token[];
  /** Version of the server's analyzer; absent from older servers. */
  analyzerVersion?: string;
}

export interface TermAnalysis {
  input: string;
  /** Normalised headword (citation form). Empty if the field had nothing usable. */
  key: string;
  /** Alternative forms given on the card (e.g. "ze" for "zij, ze"). */
  aliases: string[];
  /** spaCy's lemma guess, informational only. */
  lemma: string;
  pos: string;
  article: string | null;
  reflexive: boolean;
  multiword: boolean;
}

export interface Detection {
  lang: string | null;
  confidence: number;
}

/** The language `/ocr` and `/course/ocr` read (RapidOCR): Dutch only. */
export type OcrLang = "nl";

/** True when `lang` is a code the OCR endpoints accept. */
export const isOcrLang = (lang: string): lang is OcrLang => lang === "nl";

/** A heading of an extracted page; mirrors `OutlineEntry` in `@app/core`. `char` is a UTF-16 offset. */
export interface OutlineEntry {
  level: 1 | 2 | 3;
  text: string;
  char: number;
}

export interface UrlExtraction {
  title: string;
  text: string;
  /** The page's headings; absent when unknown (an older server, or a page it could not parse). */
  outline?: OutlineEntry[];
  /** Final URL after redirects. */
  url: string;
}

export interface PdfExtraction {
  title: string;
  text: string;
  pages: number;
  /** The PDF's headings; absent when unknown, and for a PDF that needs `ocr()`. */
  outline?: OutlineEntry[];
  /** True when the PDF has (almost) no text layer: send it to `ocr()` instead. */
  needs_ocr: boolean;
}

/**
 * A word OCR may have misread in the text it belongs to. `start` and `end` count code points (the
 * server's Python str), not UTF-16 units; `initReview` converts them. `box` is the word's first
 * line on its page, in fractions of the page.
 */
export interface OcrFlag {
  start: number;
  end: number;
  word: string;
  /**
   * `unknown`: not a word; `hyphen`: a line-end hyphenation joined (or left split) wrongly;
   * `confusable`: a rare short word next to a very common reading; `low`: the OCR engine was unsure.
   */
  reason: "unknown" | "hyphen" | "confusable" | "low";
  /** The OCR engine's confidence for the word, 0..1. */
  conf: number;
  /** Likely intended words, best first (may be empty). */
  suggestions: string[];
  box: { page: number; x: number; y: number; w: number; h: number };
}

/** A page of an `ocr(..., { review: true })` result: a small grayscale picture and its size. */
export interface OcrReviewPage {
  n: number;
  confidence: number;
  /** WebP data URL. */
  image: string;
  width: number;
  height: number;
}

export interface OcrResult {
  text: string;
  /** Mean word confidence, 0..1. */
  confidence: number;
  pages: number;
  /** Only when asked for (`review: true`) and the server supports it. */
  review?: { pages: OcrReviewPage[]; flags: OcrFlag[] };
  /** The page's title when the layout found one; from `ocrPages`, and from `ocr` on a server that reads it like a scan. */
  title?: string;
  /**
   * The title (level 1) and headings (level 2), possibly none; from `ocrPages`, and from `ocr` on
   * a server that reads it like a scan. Absent: unknown, the app may guess.
   */
  outline?: OutlineEntry[];
  /** The blocks of `text` in order (where `outline` comes). */
  blocks?: OcrBlock[];
  /** The page furniture left out of `text`, in reading order. */
  left_out?: LeftOutBlock[];
}

/** A title, heading, list item or paragraph of a scan's text. `offset` is in UTF-16 code units. */
export interface OcrBlock {
  /** The page it starts on. */
  page: number;
  kind: "title" | "heading" | "list" | "para";
  text: string;
  offset: number;
  /** A caption, footnote or side text the layout detector found; it stays in the text. */
  mark?: "caption" | "footnote" | "aside";
}

/** Page furniture left out of a scan's text. */
export interface LeftOutBlock {
  page: number;
  /** Why it was left out: `header`, `footer`, `number`, `head`, `sideways`, `address`, ... */
  reason: string;
  text: string;
  /** Absent when it has none. */
  box?: { page: number; x: number; y: number; w: number; h: number };
  /** Where it would go back into the text, in UTF-16 code units. */
  at: number;
}

/** A region the layout detector found on a scanned page; the box is in fractions of the page. */
export interface OcrRegion {
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One word read on the phone (ML Kit): box in fractions of the page, confidence 0..1 or null. */
export interface OcrTextWord {
  text: string;
  conf: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
  block: number;
  /** Line index within the page. */
  line: number;
  /** The index in the page's `regions` of the region that holds the word (`ocrPage`). */
  region?: number;
}

/**
 * One page of a scan: its size in pixels and its words in reading order, as ML Kit read them on
 * the phone or as `ocrPage` read them on the server.
 */
export interface OcrTextPage {
  n: number;
  width: number;
  height: number;
  words: OcrTextWord[];
  /** The server engine that read the words (`ocrPage` sets it); absent for ML Kit's. */
  engine?: string;
  /** The layout detector's regions (`ocrPage`), in its reading order; empty when it did not run. */
  regions?: OcrRegion[];
  /** The layout detector that found `regions`; absent when it did not run. */
  layout?: string;
  /**
   * From `ocrPage` without a hint only: a small WebP (data URL) of the page as the server read
   * it (straightened), which the words' boxes fit. Leave it out when sending pages back.
   */
  image?: string;
}

/** One OCR'd page of a course job: full text plus layout blocks (box = fractions of the page). */
export interface CoursePage {
  n: number;
  text: string;
  confidence: number;
  blocks: { text: string; x: number; y: number; w: number; h: number }[];
  /**
   * Words that may be misread (offsets into `text`). `image`: the job serves a picture of the
   * page (`courseOcrPageImage`). Absent when nothing was flagged.
   */
  review?: { flags: OcrFlag[]; image: boolean };
}

/** Progress of a `/course/ocr` job; `pages` holds the pages from the requested index on. */
export interface CourseOcrStatus {
  id: string;
  status: "running" | "done" | "error";
  error: string | null;
  done: number;
  total: number;
  /** Pages that needed no OCR (cache hits, text layer, EPUB). */
  cached?: number;
  /** Seconds since the job started. */
  elapsed?: number;
  /** Estimated seconds left, or null before there is a pace. */
  eta?: number | null;
  pages: CoursePage[];
}

export interface GlossEntry {
  pos: string;
  /** "de" / "het" for nouns ("de/het" if senses disagree), else null. */
  article: string | null;
  /** Short English senses (at most 5). */
  glosses: string[];
  /**
   * True when the word has no dictionary entry and was analysed as a Dutch compound. Then
   * `glosses` is a single string like "souvenir shop", and `pos` / `article` are the head's
   * (last part). Absent for ordinary entries.
   */
  compound?: boolean;
  /**
   * Set when the word has no dictionary entry and the meaning was built from its parts:
   * "derivation" (base + affix, "woordeloos" = "wordless") or "compound". Absent for ordinary
   * entries.
   */
  origin?: "derivation" | "compound";
  /** With `origin`: the parts the meaning was built from, e.g. "woord + -loos". */
  formed?: string;
  /** Compound parts in order (only when `compound`); `gloss` is the part's first full sense. */
  parts?: { part: string; gloss: string | null }[];
}

/** Gloss lookup result: every requested word maps to its entries (empty if unknown). */
export type GlossResult = Record<string, GlossEntry[]>;

/** One sense of a word-card entry (dictionary v2). */
export interface EntrySense {
  gloss: string;
  /** An old or specialist meaning (packs from 2026.11.4): last, and only in the full entry. */
  /** Shown last, labelled: an old, rude (vulgar, offensive, slang) or specialist meaning. */
  mark?: "old" | "vulgar" | "offensive" | "slang" | "specialist";
  examples?: { nl: string; en: string | null }[];
  synonyms?: string[];
  antonyms?: string[];
}

/** One part of speech of a word, as the word card shows it (`POST /entry`, dictionary v2). */
export interface WordEntry {
  pos: string;
  article: string | null;
  glosses: string[];
  ipa?: string;
  /** Verbs: present per person, past, participle, hebben/zijn, the separable split. */
  forms?: Record<string, unknown>;
  extras?: {
    senses?: EntrySense[];
    synonyms?: string[];
    antonyms?: string[];
    derived?: string[];
    related?: string[];
    hyphenation?: string;
    /** Wikimedia Commons file name of a recording (played on demand, with its credit). */
    audio?: string;
  };
  /** Verbs: the separable verbs made from this one (doen: opendoen, dichtdoen …). */
  family?: string[];
  /** A separable verb's base verb (opendoen: doen). */
  base?: string;
  /** A rough CEFR level from NT2Lex ("A2"): the first level of learner texts it appears in. */
  level?: string;
}

/** Everything the word card shows about a word; a form gives its lemma ("doet": doen). */
export interface EntryResult {
  word: string;
  entries: WordEntry[];
}

/** Languages `/translate` supports (offline OPUS-MT): Dutch to English only. */
export interface TranslateOptions {
  source?: "nl";
  target?: "en";
  /** The texts are consecutive sentences of one document (accepted; no effect yet). */
  context?: boolean;
}

export interface Translation {
  /** The input text, echoed. */
  text: string;
  translation: string;
}

/** A text and the [start, end) character ranges of the words to align in it. */
export interface AlignItem {
  text: string;
  spans: [number, number][];
  /**
   * English to read the words' English from (forced decoding); without it the offline model
   * translates.
   */
  translation?: string;
}

/** One word's English in the translation of its sentence. */
export interface AlignedWord {
  start: number;
  end: number;
  /** The English the word became, or null when unclear. */
  text: string | null;
  /** 0-1; below 0.5 the English is not a reliable meaning of the word. */
  confidence: number;
}

export interface AlignedText extends Translation {
  /**
   * "mt": the offline model's translation; "given": the item's own `translation`. Absent from
   * an older server.
   */
  source?: "mt" | "given";
  words: AlignedWord[];
}

/** A lemma with its spaCy universal POS (`VERB`, `NOUN`, `ADJ`, ...). */
export interface LemmaPos {
  lemma: string;
  pos: string;
}

/**
 * Morphology for form exercises (`/forms`). Mirrors `WordForms` in `@app/core`
 * (packages/core/src/practice/types.ts); every field is omitted when unknown. For separable
 * verbs `past` / `present` are the main-clause forms with the particle ("belde op", "bel op").
 */
export interface WordForms {
  participle?: string;
  aux?: "hebben" | "zijn" | "both";
  past?: [string, string];
  present?: Partial<Record<"ik" | "jij" | "hij" | "wij" | "jullie" | "zij", string>>;
  separable?: { particle: string; stem: string };
  plural?: string;
  diminutive?: string;
  inflected?: string;
  comparative?: string;
  superlative?: string;
}

/** Tatoeba example sentence (`/sentences`); `target` = [start, end) of the word, UTF-16 offsets. */
export interface ExampleSentence {
  text: string;
  translation?: string;
  target: [number, number];
  source: "anki" | "text" | "tatoeba";
}

export interface SentencesOptions {
  /** Sentences per lemma (server: 1-10, default 3). */
  limit?: number;
  /** Maximum words per sentence (server: 3-40, default 15). */
  maxWords?: number;
}

/**
 * One grammar construction found by `/grammar` (mirrors `GrammarHit` in models.py). `tokens` index
 * the tokens `/analyze/text` returns for the same text; `start`/`end` are the sentence's
 * UTF-16 offsets in that text.
 */
export interface GrammarHit {
  /** Grammar topic id (a page in packages/content/grammar, e.g. "inversion"). */
  topic: string;
  tokens: number[];
  /** Sentence number (`Token.sent`). */
  sent: number;
  sentence: string;
  start: number;
  end: number;
  /** One short plain-English line about this occurrence. */
  note: string;
}

/** A Tatoeba sentence in which a topic's detector fired (`/grammar/examples`). */
export interface GrammarExample {
  text: string;
  translation: string;
  /** [start, end) UTF-16 spans of the construction's words in `text`. */
  marks: [number, number][];
  note: string;
  source: "tatoeba";
}

/** Server limit for `/grammar/examples?limit=`. */
const GRAMMAR_EXAMPLES_MAX = 400;
/** A sentence to pair word by word with its English (`/translate/pairs`). */
export interface PairItem {
  text: string;
  /** [start, end) of the sentence's words, in order. */
  spans: [number, number][];
  /** Word indices (into `spans`) that are one unit: a separable verb's particle and its verb. */
  joins?: [number, number][];
  /** English to pair with (from an AI provider); without it the offline model translates. */
  translation?: string;
}

/** A word or punctuation mark of the English, with its place in `translation`. */
export interface EnglishToken {
  start: number;
  end: number;
  text: string;
}

/** Dutch words (indices into `spans`) and the English words (into `english`) they became. */
export interface WordPair {
  nl: number[];
  en: number[];
  /** Mean attention of the English to the Dutch words, 0-1. */
  confidence: number;
}

export interface PairedText extends Translation {
  /** "mt": the offline model's translation; "given": the item's own `translation`. */
  source: "mt" | "given";
  /**
   * Checks that flag the English as likely bad; "rejected" when it is empty. Absent from an
   * older server.
   */
  flags?: string[];
  english: EnglishToken[];
  /** Per word of `spans`: its English tokens and its pair (null when unpaired). */
  words: { start: number; end: number; en: number[]; pair: number | null; confidence: number }[];
  pairs: WordPair[];
}

/** Characters per `/grammar` request (server: 2,000,000 in total). */
const GRAMMAR_CHARS = 1_000_000;

/** Max items per `/forms`, `/sentences` and `/similar` request (server limit). */
const PRACTICE_BATCH = 500;
/** Texts and characters per `/translate` and `/translate/align` request (server limits). */
const TRANSLATE_TEXTS = 64;
const TRANSLATE_CHARS = 20_000;

/**
 * Split `items` into runs of at most `maxItems` items and `maxChars` characters, in order.
 * An item longer than `maxChars` gets a run of its own.
 */
function chunked<T>(
  items: readonly T[],
  maxItems: number,
  maxChars: number,
  length: (item: T) => number,
): T[][] {
  const out: T[][] = [];
  let chunk: T[] = [];
  let chars = 0;
  for (const item of items) {
    const n = length(item);
    if (chunk.length && (chunk.length >= maxItems || chars + n > maxChars)) {
      out.push(chunk);
      chunk = [];
      chars = 0;
    }
    chunk.push(item);
    chars += n;
  }
  if (chunk.length) out.push(chunk);
  return out;
}

export interface NlpClientOptions {
  url?: string;
  fetch?: typeof fetch;
  /** Max items per request; larger inputs are split. */
  batchSize?: number;
  /** Per-request timeout in ms (default 120 s; OCR of a multi-page PDF is slow). */
  timeoutMs?: number;
}

/** Error from the NLP service, carrying its HTTP status and `detail` message. */
export class NlpError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "NlpError";
  }
}

/** A request that failed later than this is not sent again. */
const RETRY_WITHIN_MS = 500;

export class NlpClient {
  readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly batchSize: number;
  private readonly timeoutMs: number;

  constructor(opts: NlpClientOptions = {}) {
    this.url = (opts.url ?? "http://localhost:8000").replace(/\/$/, "");
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.batchSize = opts.batchSize ?? 1000;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  private async request<T>(path: string, init: RequestInit = {}, stop?: AbortSignal): Promise<T> {
    let res: Response;
    const send = () => {
      const timeout = AbortSignal.timeout(this.timeoutMs);
      return this.fetchImpl(`${this.url}${path}`, {
        ...init,
        signal: stop ? AbortSignal.any([timeout, stop]) : timeout,
      });
    };
    const began = performance.now();
    try {
      try {
        res = await send();
      } catch (e) {
        // A kept-alive connection the server already closed fails once ("fetch failed"); every
        // JSON endpoint is a pure function, so one retry is safe. Uploads are not retried. That
        // failure comes at once: after a slow one the server is out of reach, and a second try
        // would only double the wait.
        if (!(e instanceof TypeError) || init.body instanceof FormData) throw e;
        if (performance.now() - began > RETRY_WITHIN_MS) throw e;
        res = await send();
      }
    } catch (e) {
      // Stopped by the caller (Cancel): the server was not asked to the end, so this says
      // nothing about whether it can be reached.
      if (stop?.aborted) throw stop.reason;
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      throw new NlpError(
        timedOut
          ? `NLP ${path}: no answer within ${this.timeoutMs / 1000}s`
          : `NLP service unreachable at ${this.url} (${String(e)})`,
        null,
      );
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new NlpError(
        `NLP ${path}: HTTP ${res.status}, not JSON: ${text.slice(0, 120)}`,
        res.status,
      );
    }
    if (!res.ok) {
      const detail = (json as { detail?: unknown }).detail;
      throw new NlpError(
        `NLP ${path}: HTTP ${res.status} ${typeof detail === "string" ? detail : text.slice(0, 200)}`,
        res.status,
      );
    }
    return json as T;
  }

  private post<T>(path: string, body: unknown, stop?: AbortSignal): Promise<T> {
    return this.request<T>(
      path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      stop,
    );
  }

  private postForm<T>(path: string, form: FormData, stop?: AbortSignal): Promise<T> {
    return this.request<T>(path, { method: "POST", body: form }, stop);
  }

  private async batched<T>(
    path: string,
    texts: string[],
    extra: Record<string, unknown>,
  ): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      out.push(
        ...(await this.post<T[]>(path, { ...extra, texts: texts.slice(i, i + this.batchSize) })),
      );
    }
    return out;
  }

  /** `signal` stops the request. */
  health(opts: { signal?: AbortSignal } = {}): Promise<{
    status: string;
    version: string;
    analyzerVersion?: string;
    /** True when the server can read photos and scanned pages. */
    ocr?: boolean;
    /** True when `ocrPage` can read a scanned page's photo; absent on servers older than it. */
    scanEngine?: boolean;
    /** True when the page layout detector runs; absent on servers older than it. */
    layoutDetector?: boolean;
    /** What data is installed; `speech` is the Dutch voice behind `speech()`, `listen` the
     * speech recognition behind `listen()`. */
    data?: Record<string, boolean>;
  }> {
    return this.request("/health", {}, opts.signal);
  }

  analyzeText(lang: NlpLang, texts: string[]): Promise<TextAnalysis[]> {
    return this.batched("/analyze/text", texts, { lang });
  }

  analyzeTerms(lang: NlpLang, terms: string[]): Promise<TermAnalysis[]> {
    return this.batched("/analyze/terms", terms, { lang });
  }

  detect(texts: string[]): Promise<Detection[]> {
    return this.batched("/detect", texts, {});
  }

  /**
   * Start a background OCR job over a whole book: one PDF, or photos of its pages (read in the
   * given order as consecutive pages).
   */
  courseOcrStart(
    files: File | readonly File[],
    lang: OcrLang = "nl",
  ): Promise<{ id: string; total: number }> {
    const form = new FormData();
    const list: readonly File[] = files instanceof Blob ? [files] : files;
    for (const f of list) form.append("file", f, f.name);
    return this.postForm(`/course/ocr?lang=${lang}`, form);
  }

  /** Progress of an OCR job plus the pages with index >= `after`. */
  courseOcrStatus(id: string, after = 0): Promise<CourseOcrStatus> {
    return this.request(`/course/ocr/${encodeURIComponent(id)}?after=${after}`);
  }

  /** A small grayscale WebP of a flagged page of an OCR job (for the review screen). */
  async courseOcrPageImage(id: string, n: number): Promise<Blob> {
    const path = `/course/ocr/${encodeURIComponent(id)}/page/${n}/image`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}${path}`, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new NlpError(`NLP service unreachable at ${this.url} (${String(e)})`, null);
    }
    if (!res.ok) throw new NlpError(`NLP ${path}: HTTP ${res.status}`, res.status);
    return res.blob();
  }

  /**
   * A spoken starter word or sentence from the audio pack (`/audio/<voice>/<id>.mp3`); null when
   * the server has no such clip (no audio pack, or a word without one).
   * `signal` stops the request, in place of the client's own limit.
   */
  async audioClip(
    voice: "female" | "male",
    id: string,
    opts: { signal?: AbortSignal } = {},
  ): Promise<Blob | null> {
    const path = `/audio/${voice}/${encodeURIComponent(id)}.mp3`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}${path}`, {
        signal: opts.signal ?? AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new NlpError(`NLP service unreachable at ${this.url} (${String(e)})`, null);
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new NlpError(`NLP ${path}: HTTP ${res.status}`, res.status);
    return res.blob();
  }

  /**
   * `text` said by the server's Dutch voice (Piper), as WAV; `rate` 0.5-2. For a computer without a
   * Dutch system voice. Rejects with NlpError when the server has no voice (503).
   */
  async speech(text: string, rate = 1): Promise<Blob> {
    const path = `/speech?text=${encodeURIComponent(text)}&rate=${rate}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}${path}`, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new NlpError(`NLP service unreachable at ${this.url} (${String(e)})`, null);
    }
    if (!res.ok) throw new NlpError(`NLP /speech: HTTP ${res.status}`, res.status);
    return res.blob();
  }

  /**
   * What was said in a WAV recording of one Dutch sentence (the speaking exercise). Rejects with
   * NlpError when the server can't listen (503: no asr-nl model).
   */
  async listen(wav: Blob): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}/listen`, {
        method: "POST",
        headers: { "content-type": "audio/wav" },
        body: wav,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new NlpError(`NLP service unreachable at ${this.url} (${String(e)})`, null);
    }
    if (!res.ok) throw new NlpError(`NLP /listen: HTTP ${res.status}`, res.status);
    return ((await res.json()) as { text: string }).text;
  }

  /** Stop an OCR job and free its memory on the server. */
  courseOcrCancel(id: string): Promise<{ status: string }> {
    return this.request(`/course/ocr/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  }

  /** Fetch a web page server-side (SSRF-protected) and extract its main text. */
  extractUrl(url: string): Promise<UrlExtraction> {
    return this.post("/extract/url", { url });
  }

  /** Extract text from a text-layer PDF (max 30 MB). `needs_ocr` flags scans. */
  extractPdf(file: Blob, filename = "document.pdf"): Promise<PdfExtraction> {
    const form = new FormData();
    form.append("file", file, filename);
    return this.postForm("/extract/pdf", form);
  }

  /**
   * A 600x750 WebP cover of a PDF's first page or of a photo (covers in Your texts). Rejects with
   * NlpError when the service cannot make one (older servers answer 404).
   */
  async thumbnail(file: Blob, filename = "file"): Promise<Blob> {
    const form = new FormData();
    form.append("file", file, filename);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}/thumbnail`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new NlpError(`NLP service unreachable at ${this.url} (${String(e)})`, null);
    }
    if (!res.ok) throw new NlpError(`NLP /thumbnail: HTTP ${res.status}`, res.status);
    return res.blob();
  }

  /**
   * OCR an image (png/jpg/webp/tiff) or PDF. Rejects with HTTP 503 if the server has no OCR.
   * With `review` the result also has page pictures and the words that may be misread (older
   * servers ignore the option and leave `review` out).
   */
  ocr(
    file: Blob,
    lang: OcrLang = "nl",
    filename = "scan",
    opts: { review?: boolean } = {},
  ): Promise<OcrResult> {
    const form = new FormData();
    form.append("file", file, filename);
    const review = opts.review ? "&review=true" : "";
    return this.postForm(`/ocr?lang=${encodeURIComponent(lang)}${review}`, form);
  }

  /**
   * Pages already read on the phone: the server cleans and checks the text from the words alone
   * and answers like `ocr`, with an empty `image` on each review page (the photos stay on the
   * phone). Needs no OCR on the server; a server older than this route answers 404 or 405.
   */
  ocrText(
    pages: OcrTextPage[],
    lang: OcrLang = "nl",
    opts: { review?: boolean } = {},
  ): Promise<OcrResult> {
    return this.post("/ocr/text", { lang, pages, review: Boolean(opts.review) });
  }

  /**
   * One scanned page: its photo (the scanner's cleaned page) and ML Kit's layout as `hint`. The
   * server's engine reads the letters, puts them in ML Kit's blocks and drops the photo; the
   * answer is the page for `ocrPages`. 503 when the server has no engine for it (health
   * `scanEngine` false); 404 or 405 from a server older than this route. `signal` stops the
   * upload.
   */
  ocrPage(
    n: number,
    photo: Blob,
    hint: OcrTextPage | null,
    lang: OcrLang = "nl",
    opts: { signal?: AbortSignal } = {},
  ): Promise<OcrTextPage> {
    const form = new FormData();
    form.append("photo", photo, `page-${n}.jpg`);
    form.append("n", String(n));
    form.append("lang", lang);
    if (hint) form.append("hint", JSON.stringify(hint));
    return this.postForm("/ocr/page", form, opts.signal);
  }

  /**
   * The pages of a scan as `ocrPage` read them: one text in reading order, with its title,
   * paragraphs and the words to check. Needs no engine.
   */
  ocrPages(
    pages: OcrTextPage[],
    lang: OcrLang = "nl",
    opts: { review?: boolean; signal?: AbortSignal } = {},
  ): Promise<OcrResult> {
    return this.post("/ocr/pages", { lang, pages, review: Boolean(opts.review) }, opts.signal);
  }

  /**
   * Dictionary lookup (short English glosses); unknown Dutch compounds get a `compound` entry.
   * Split into requests of at most 1000 words (server limit 2000). Rejects with HTTP 503 if the
   * dictionary is not built.
   */
  async gloss(lang: NlpLang, words: string[]): Promise<GlossResult> {
    const out: GlossResult = {};
    for (let i = 0; i < words.length; i += 1000) {
      Object.assign(
        out,
        await this.post<GlossResult>("/gloss", { lang, words: words.slice(i, i + 1000) }),
      );
    }
    return out;
  }

  /** Everything the word card shows about one word (dictionary v2; older packs answer with less). */
  async entry(lang: NlpLang, word: string, pos?: string): Promise<EntryResult> {
    return this.post<EntryResult>("/entry", { lang, word, ...(pos ? { pos } : {}) });
  }

  /**
   * Offline machine translation (default nl to en). Server limits are 64 texts of at most 2000
   * characters (20,000 in total), so larger inputs are split into requests of at most 64 texts
   * and 20,000 characters. Rejects with HTTP 503 if the model is not installed.
   */
  async translate(texts: string[], opts: TranslateOptions = {}): Promise<Translation[]> {
    const body = {
      source: opts.source ?? "nl",
      target: opts.target ?? "en",
      context: !!opts.context,
    };
    const out: Translation[] = [];
    for (const chunk of chunked(texts, TRANSLATE_TEXTS, TRANSLATE_CHARS, (t) => t.length)) {
      out.push(...(await this.post<Translation[]>("/translate", { ...body, texts: chunk })));
    }
    return out;
  }

  /**
   * Translate texts (nl to en), or take the item's English, and read the English of the given
   * words off the translation: the in-context meaning of words the dictionary does not know.
   * Sent in requests of at most 64 texts and 20,000 characters (texts and English together).
   * Rejects with HTTP 503 if the model is not installed.
   */
  async align(items: AlignItem[]): Promise<AlignedText[]> {
    const out: AlignedText[] = [];
    const size = (it: AlignItem) => it.text.length + (it.translation?.length ?? 0);
    for (const chunk of chunked(items, TRANSLATE_TEXTS, TRANSLATE_CHARS, size)) {
      out.push(
        ...(await this.post<AlignedText[]>("/translate/align", {
          source: "nl",
          target: "en",
          items: chunk,
        })),
      );
    }
    return out;
  }

  /**
   * Translate sentences (or take the item's English) and pair each Dutch word with the English
   * words it became, for the side-by-side reader. A rejected translation comes back with an
   * empty `translation` and no pairs. Sent in requests of at most 64 sentences and 20,000
   * characters. Rejects with HTTP 503 if the model is not installed.
   */
  async pairs(items: PairItem[]): Promise<PairedText[]> {
    const out: PairedText[] = [];
    const size = (it: PairItem) => it.text.length + (it.translation?.length ?? 0);
    for (const chunk of chunked(items, TRANSLATE_TEXTS, TRANSLATE_CHARS, size)) {
      out.push(
        ...(await this.post<PairedText[]>("/translate/pairs", {
          source: "nl",
          target: "en",
          items: chunk,
        })),
      );
    }
    return out;
  }

  /**
   * Grammar constructions in each text (rule-based detectors), one list per text in input
   * order. Texts are sent in requests of at most 1,000,000 characters.
   */
  async grammar(lang: NlpLang, texts: string[]): Promise<GrammarHit[][]> {
    const out: GrammarHit[][] = [];
    for (const chunk of chunked(texts, this.batchSize, GRAMMAR_CHARS, (t) => t.length)) {
      out.push(...(await this.post<GrammarHit[][]>("/grammar", { lang, texts: chunk })));
    }
    return out;
  }

  /**
   * Tatoeba example sentences for a grammar topic, best first (at most 10). Topics without a
   * detector give []. The server scans lazily, so a rare topic may return fewer at first.
   * Rejects with HTTP 503 if the sentence DB is not built.
   */
  grammarExamples(topic: string, limit = GRAMMAR_EXAMPLES_MAX): Promise<GrammarExample[]> {
    const n = Math.max(1, Math.min(GRAMMAR_EXAMPLES_MAX, Math.floor(limit)));
    return this.request(`/grammar/examples?topic=${encodeURIComponent(topic)}&limit=${n}`);
  }

  /** POST `path` in chunks of 500 items and merge the per-lemma result objects. */
  private async practiceBatched<T>(
    path: string,
    key: "lemmas" | "words",
    items: unknown[],
    extra: Record<string, unknown>,
  ): Promise<Record<string, T>> {
    const out: Record<string, T> = {};
    for (let i = 0; i < items.length; i += PRACTICE_BATCH) {
      Object.assign(
        out,
        await this.post<Record<string, T>>(path, {
          ...extra,
          [key]: items.slice(i, i + PRACTICE_BATCH),
        }),
      );
    }
    return out;
  }

  /**
   * Morphology (Wiktionary) per lemma for form exercises: `{ [lemma]: WordForms }` (`{}` when
   * unknown). Rejects with HTTP 503 if the dictionary is missing or built by an older version.
   */
  forms(lang: NlpLang, lemmas: LemmaPos[]): Promise<Record<string, WordForms>> {
    return this.practiceBatched("/forms", "lemmas", lemmas, { lang });
  }

  /**
   * Tatoeba example sentences with English translations, shortest / commonest vocabulary first:
   * `{ [lemma]: ExampleSentence[] }`. Rejects with HTTP 503 if the sentence DB is not built.
   */
  sentences(
    lang: NlpLang,
    lemmas: string[],
    opts: SentencesOptions = {},
  ): Promise<Record<string, ExampleSentence[]>> {
    return this.practiceBatched("/sentences", "lemmas", lemmas, {
      lang,
      ...(opts.limit !== undefined && { limit: opts.limit }),
      ...(opts.maxWords !== undefined && { maxWords: opts.maxWords }),
    });
  }

  /**
   * Distractor lemmas per word (same POS and frequency band, related but not synonyms):
   * `{ [lemma]: string[] }`. The first call after a server start takes a few seconds.
   */
  similar(lang: NlpLang, words: LemmaPos[], k?: number): Promise<Record<string, string[]>> {
    return this.practiceBatched("/similar", "words", words, {
      lang,
      ...(k !== undefined && { k }),
    });
  }
}
