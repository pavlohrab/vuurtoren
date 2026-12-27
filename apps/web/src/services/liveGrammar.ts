/**
 * Grammar services on top of the local database and the NLP service.
 *
 * Grammar hits are computed once per text content by `POST /grammar` and stored in this
 * device's analysis cache next to the tokens (same content hash, so editing a text invalidates
 * both; a new analyzer version drops the hits). Like the tokens they are not events. A bundled
 * story brings its hits, computed at build time by the same detectors, so it needs no request
 * (and gets marks without the server). The server analyses each chunk
 * again, so its token indices and offsets are rebased exactly like the analysis chunks
 * (`chunkText` / `mergeChunkTokens`) and checked against the stored tokens.
 */
import {
  type AnalyzedToken,
  type ExampleSentence,
  type GrammarHit,
  type LearnerModel,
  type TopicScore,
  type TopicSentence,
  countHits,
  matchToken,
  normalizeKey,
} from "@app/core";
import { type VuurtorenRepository, type StoredText, contentHash } from "@app/db";
import { NlpError, type NlpClient } from "@app/nlp-client";
import { GRAMMAR_LEVELS } from "./grammarLevels.js";
import { nlpOutage } from "./liveSettings.js";
import type {
  GrammarOverview,
  LibraryGrammarExample,
  ReadingView,
  TatoebaGrammarExample,
  TopicExamples,
} from "./types.js";

/**
 * Bump when the detectors, the stored hit format or the rebasing change. Older hits stay shown
 * until newer ones are made: for the opened text at once, for the rest in the background
 * (`fillGrammar`), or by another device and taken in by sync.
 */
export const GRAMMAR_VERSION = 2;
/** Max characters per /grammar request text (same chunks as /analyze/text). */
const CHUNK_CHARS = 40_000;
/**
 * The background round rests after each text as long as the text took, at least this long, so
 * the language server is busy at most half the time.
 */
const MIN_REST_MS = 1000;

/** Material for a topic exercise session (see `buildTopicSession` in @app/core). */
export interface TopicMaterial {
  sentences: TopicSentence[];
  /** Words of the hits with the hit sentence they occur in. */
  words: { key: string; lemma: string; pos: string; zipf: number; sentence: ExampleSentence }[];
  /** The server's examples were asked for and the server could not be reached. */
  unreachable?: true;
  /**
   * How many examples the server gave, when it answered; `capped`: as many as were asked for,
   * so it may have more.
   */
  server?: { count: number; capped: boolean };
}

export interface LiveGrammarDeps {
  repo: VuurtorenRepository;
  nlp: () => Promise<NlpClient>;
  /** The analysed text (analysing it first if needed). */
  view: (textId: string) => Promise<ReadingView | null>;
  model: () => Promise<LearnerModel>;
  /** Split text into analysis chunks (shared with the analysis, see live.ts). */
  chunkText: (text: string, max?: number) => { start: number; text: string }[];
  /** Offline sentence translation; missing entries when unavailable. */
  translate: (sentences: string[]) => Promise<Map<string, string>>;
  /** A bundled story's or news item's own English per analysed sentence, else empty. */
  storyLines?: (text: StoredText, tokens: readonly AnalyzedToken[]) => Promise<Map<number, string>>;
  /** A bundled story's precomputed hits for its analysed text, else null (see stories.ts). */
  storyGrammar?: (text: StoredText) => Promise<GrammarHit[] | null>;
  /**
   * True where no language server is expected (the browser app alone, a phone without one): a
   * request that gets no answer there is no outage.
   */
  noServer?: () => Promise<boolean>;
  /** Tests only: the background round's rest between texts. */
  pause?: (ms: number) => Promise<void>;
}

/**
 * Rebase the hits of each chunk onto the whole text and drop any hit whose tokens do not match
 * the stored analysis (a different model version would give different token indices).
 */
export function rebaseHits(
  chunks: { start: number; text: string }[],
  perChunk: {
    topic: string;
    tokens: number[];
    sent: number;
    start: number;
    end: number;
    note: string;
  }[][],
  tokens: AnalyzedToken[],
): GrammarHit[] {
  const out: GrammarHit[] = [];
  let tokenBase = 0;
  let sentBase = 0;
  chunks.forEach((c, k) => {
    const end = c.start + c.text.length;
    const inChunk = tokens.filter((t) => t.start >= c.start && t.start < end);
    for (const h of perChunk[k] ?? []) {
      const hit: GrammarHit = {
        topic: h.topic,
        tokens: h.tokens.map((i) => i + tokenBase),
        sent: h.sent + sentBase,
        start: h.start + c.start,
        end: h.end + c.start,
        note: h.note,
      };
      const ok = hit.tokens.every((i) => {
        const t = tokens[i];
        return t !== undefined && t.sent === hit.sent && t.start >= hit.start && t.end <= hit.end;
      });
      if (ok && hit.tokens.length > 0) out.push(hit);
    }
    tokenBase += inChunk.length;
    if (inChunk.length) sentBase = Math.max(...inChunk.map((t) => t.sent)) + 1;
  });
  return out;
}

/** [start, end) of each hit token, relative to the hit's sentence. */
function marksOf(hit: GrammarHit, tokens: AnalyzedToken[]): [number, number][] {
  return hit.tokens
    .map((i) => tokens[i])
    .filter((t): t is AnalyzedToken => t !== undefined)
    .map((t) => [t.start - hit.start, t.end - hit.start] as [number, number])
    .sort((a, b) => a[0] - b[0]);
}

/** Parts of speech the word exercises (gender, separable, perfect, adjective-e…) work on. */
const WORD_POS = new Set(["NOUN", "VERB", "ADJ"]);
/**
 * Tatoeba sentences a topic session asks for per topic: all the server keeps, then what older
 * servers allow per request (40, before that 10).
 */
const TOPIC_EXAMPLES = [400, 40, 10] as const;

/**
 * A grammar request failed for another reason than an outage (which the NLP client watcher
 * reports as "nlp"): keep it in the console for bug reports, the screen shows the gap.
 */
function reportGrammarFailure(e: unknown): void {
  if (!(e instanceof NlpError && (e.status === null || e.status === 502 || e.status === 504))) {
    console.warn("[vuurtoren] grammar request failed:", e);
  }
}

export function createLiveGrammar(deps: LiveGrammarDeps) {
  const { repo } = deps;
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const inFlight = new Map<string, Promise<GrammarHit[]>>();
  /** Texts opened now: the background round waits for them. */
  const opened = new Set<Promise<GrammarHit[]>>();
  let round: Promise<number> | null = null;

  /** One computation per text at a time. */
  function once(textId: string): Promise<GrammarHit[]> {
    const running = inFlight.get(textId);
    if (running) return running;
    const p = compute(textId).finally(() => inFlight.delete(textId));
    inFlight.set(textId, p);
    return p;
  }

  /**
   * Hits of the opened text: the stored ones, or made and stored now, ahead of the background
   * round. When older hits cannot be made again (no language server), the older ones.
   */
  function textGrammar(textId: string): Promise<GrammarHit[]> {
    const p = once(textId).catch(async (e: unknown) => {
      const stored = await repo.textGrammar(textId);
      if (!stored) throw e;
      reportGrammarFailure(e);
      return stored.hits;
    });
    opened.add(p);
    void p.catch(() => undefined).finally(() => opened.delete(p));
    return p;
  }

  /** The stored hits of a text, of any grammar version, or null: never asks the server. */
  async function storedGrammar(textId: string): Promise<GrammarHit[] | null> {
    return (await repo.textGrammar(textId))?.hits ?? null;
  }

  async function analysed(textId: string): Promise<StoredText | null> {
    const text = await repo.getText(textId);
    if (!text) return null;
    if (text.tokens) return text;
    const v = await deps.view(textId);
    return v && !v.analysisPending ? { ...v.text, tokens: v.tokens } : null;
  }

  async function fromServer(text: StoredText, tokens: AnalyzedToken[]): Promise<GrammarHit[]> {
    const chunks = deps.chunkText(text.content, CHUNK_CHARS);
    const perChunk = await (
      await deps.nlp()
    ).grammar(
      "nl",
      chunks.map((c) => c.text),
    );
    return rebaseHits(chunks, perChunk, tokens);
  }

  async function compute(textId: string): Promise<GrammarHit[]> {
    const stored = await repo.textGrammar(textId);
    if (stored && stored.version === GRAMMAR_VERSION) return stored.hits;
    const text = await analysed(textId);
    if (!text?.tokens) return stored?.hits ?? [];
    return save(text, (await deps.storyGrammar?.(text)) ?? (await fromServer(text, text.tokens)));
  }

  async function save(text: StoredText, hits: GrammarHit[]): Promise<GrammarHit[]> {
    await repo.saveTextGrammar({
      textId: text.id,
      contentHash: contentHash(text.content),
      version: GRAMMAR_VERSION,
      hits,
    });
    return hits;
  }

  /** The grammar a bundled story comes with, stored; null for any other text. Asks no server. */
  async function bundled(textId: string): Promise<GrammarHit[] | null> {
    const text = await repo.getText(textId);
    const hits = text?.tokens ? await deps.storyGrammar?.(text) : null;
    return text && hits ? save(text, hits) : null;
  }

  /**
   * Each analysed text with its hits: older hits as they are (the background round renews them),
   * computed when there are none; `missing` = texts that failed. After one failure only the
   * bundled stories, which need no server. `read` gives the stored hits of a text, or as much of
   * them as `fn` needs; `fn` returns false to end at this text.
   */
  async function eachText<H>(
    read: (textId: string) => Promise<H[] | null>,
    fn: (textId: string, hits: (H | GrammarHit)[]) => Promise<void | false> | void,
  ): Promise<{ texts: number; missing: number }> {
    const summaries = (await repo.listTexts()).filter((t) => t.analyzed);
    let texts = 0;
    let missing = 0;
    let serverDown = false;
    for (const s of summaries) {
      let hits: (H | GrammarHit)[] | null = await read(s.id);
      if (!hits) {
        try {
          hits = serverDown ? await bundled(s.id) : await once(s.id);
        } catch (e) {
          // One failure (server down) is enough: do not wait for every text to time out. The
          // text counts as `missing` in the overview; an outage shows in the degraded indicator.
          serverDown = true;
          reportGrammarFailure(e);
        }
      }
      if (!hits) {
        missing++;
        continue;
      }
      texts++;
      if ((await fn(s.id, hits)) === false) break;
    }
    return { texts, missing };
  }

  async function grammarOverview(): Promise<GrammarOverview> {
    const counts: Record<string, number> = {};
    const textCounts: Record<string, number> = {};
    const stored = new Map(
      (await repo.allTextGrammarTopics()).map((g) => [
        g.textId,
        g.topics.map((topic) => ({ topic })),
      ]),
    );
    const { texts, missing } = await eachText(
      async (id) => stored.get(id) ?? null,
      (_id, hits) => {
        for (const [topic, n] of Object.entries(countHits(hits))) {
          counts[topic] = (counts[topic] ?? 0) + n;
          textCounts[topic] = (textCounts[topic] ?? 0) + 1;
        }
      },
    );
    return { counts, textCounts, texts, missing };
  }

  /**
   * Sentences in Your texts with hits of `detects`, newest text first, one per sentence. Those
   * `later` names come after all the others, and only fill what is left of `limit`.
   */
  async function librarySentences(
    detects: ReadonlySet<string>,
    limit: number,
    later?: (sentence: string) => boolean,
  ): Promise<{ example: LibraryGrammarExample; hit: GrammarHit; text: StoredText }[]> {
    const out: { example: LibraryGrammarExample; hit: GrammarHit; text: StoredText }[] = [];
    const last: typeof out = [];
    const seen = new Set<string>();
    await eachText(storedGrammar, async (textId, hits) => {
      const wanted = hits.filter((h) => detects.has(h.topic));
      if (!wanted.length) return;
      const text = await repo.getText(textId);
      if (!text?.tokens) return;
      for (const hit of wanted) {
        if (out.length >= limit) break;
        const sentence = text.content.slice(hit.start, hit.end);
        const key = sentence.trim().replace(/\s+/g, " ");
        // Long sentences (or headings run into the text) make poor examples.
        if (seen.has(key) || sentence.includes("\n") || key.split(" ").length > 30) continue;
        seen.add(key);
        (later?.(sentence) ? last : out).push({
          example: {
            textId,
            title: text.title,
            topic: hit.topic,
            sentence,
            marks: marksOf(hit, text.tokens),
            note: hit.note,
          },
          hit,
          text,
        });
      }
      // Enough: the texts after this one are not read.
      return out.length >= limit ? false : undefined;
    });
    return [...out, ...last].slice(0, limit);
  }

  /**
   * The number of examples that worked on an older server, until the app restarts or connects to
   * another one.
   */
  let worked: { url: string; limit: number } | null = null;
  /** Example requests on their way, by topic and limit: topics sharing a detector ask once. */
  const asking = new Map<string, ReturnType<NlpClient["grammarExamples"]>>();
  function examplesOf(client: NlpClient, topic: string, limit: number) {
    const key = `${topic}\u0000${limit}`;
    let p = asking.get(key);
    if (!p) {
      p = client.grammarExamples(topic, limit).finally(() => asking.delete(key));
      asking.set(key, p);
    }
    return p;
  }

  async function tatoeba(
    detects: string[],
    limit: number,
  ): Promise<{
    examples: TatoebaGrammarExample[];
    unavailable: boolean;
    unreachable?: true;
    capped: boolean;
  }> {
    const examples: TatoebaGrammarExample[] = [];
    let unavailable = false;
    let unreachable = false;
    const client = await deps.nlp();
    const seen = new Set<string>();
    if (worked && worked.url !== client.url) worked = null;
    let n = Math.min(limit, worked?.limit ?? limit);
    let capped = false;
    for (const topic of detects) {
      try {
        let got;
        let lowered = false;
        while (!got) {
          try {
            got = await examplesOf(client, topic, n);
          } catch (e) {
            // An older server allows fewer: ask it for the next number down.
            const next = TOPIC_EXAMPLES.find((x) => x < n);
            if (!(e instanceof NlpError && e.status === 422 && next)) throw e;
            n = next;
            lowered = true;
          }
        }
        if (lowered) worked = { url: client.url, limit: n };
        if (got.length >= n) capped = true;
        for (const e of got) {
          if (seen.has(e.text)) continue;
          seen.add(e.text);
          examples.push({
            topic,
            text: e.text,
            translation: e.translation,
            marks: e.marks,
            note: e.note,
          });
        }
      } catch (e) {
        // The screen shows "examples unavailable"; an outage shows in the degraded indicator.
        unavailable = true;
        unreachable = nlpOutage(e) && !(await deps.noServer?.());
        reportGrammarFailure(e);
        break;
      }
    }
    return {
      examples,
      unavailable,
      capped,
      ...(unreachable ? { unreachable: true as const } : {}),
    };
  }

  async function grammarExamples(
    detects: string[],
    opts: { limit?: number } = {},
  ): Promise<TopicExamples> {
    const limit = opts.limit ?? 8;
    if (detects.length === 0) return { library: [], tatoeba: [], tatoebaUnavailable: false };
    const [library, t] = await Promise.all([
      librarySentences(new Set(detects), limit),
      tatoeba(detects, Math.min(10, limit)),
    ]);
    return {
      library: library.map((l) => l.example),
      tatoeba: t.examples,
      tatoebaUnavailable: t.unavailable,
    };
  }

  /**
   * Hit sentences and hit words for a topic session, with up to `examples` from the server. Of
   * the learner's sentences, those `used` names are taken only when there are not enough others.
   */
  async function topicMaterial(
    detects: string[],
    examples: number = TOPIC_EXAMPLES[0],
    used?: (sentence: string) => boolean,
  ): Promise<TopicMaterial> {
    const wanted = new Set(detects);
    const [lib, tat, model] = await Promise.all([
      librarySentences(wanted, 40, used),
      // Optional extra sentences; `unavailable` tells the screen, outages show in the indicator.
      tatoeba(detects, examples).catch((): Awaited<ReturnType<typeof tatoeba>> => ({
        examples: [],
        unavailable: true,
        capped: false,
      })),
      deps.model(),
    ]);
    const keyOf = (t: AnalyzedToken) => matchToken(t, model) ?? normalizeKey(t.lemma);
    // A story's own English first; the offline translator only for the rest (marked as such).
    const given = new Map<string, string>();
    const lines = new Map<string, Promise<Map<number, string>>>();
    for (const { example, hit, text } of lib) {
      if (!deps.storyLines) break;
      const tokens = text.tokens ?? [];
      let byText = lines.get(text.id);
      if (!byText) lines.set(text.id, (byText = deps.storyLines(text, tokens)));
      const sent = tokens[hit.tokens[0] ?? -1]?.sent;
      const en = sent == null ? undefined : (await byText).get(sent);
      if (en) given.set(example.sentence, en);
    }
    const translations = await deps.translate(
      lib.map((l) => l.example.sentence).filter((s) => !given.has(s)),
    );
    const sentences: TopicSentence[] = [];
    const words: TopicMaterial["words"] = [];
    for (const { example, hit, text } of lib) {
      const tokens = text.tokens ?? [];
      const own = hit.tokens.map((i) => tokens[i]).filter((t): t is AnalyzedToken => !!t);
      // A particle stands for its verb; a determiner or adjective also brings its noun.
      const candidates = new Map<number, AnalyzedToken>();
      for (const t of own) {
        const base = t.particle_of != null ? tokens[t.particle_of] : t;
        if (base) candidates.set(base.i, base);
        const head = tokens[t.head];
        if (head && head.pos === "NOUN" && head.sent === t.sent) candidates.set(head.i, head);
      }
      const first = own.find((t) => t.is_word);
      const ts: TopicSentence = {
        text: example.sentence,
        marks: example.marks,
        note: example.note,
        source: "text",
        key: first ? keyOf(first) : normalizeKey(example.sentence.split(/\s+/)[0] ?? ""),
      };
      const fromStory = given.get(example.sentence);
      const tr = fromStory ?? translations.get(example.sentence);
      if (tr) ts.translation = tr;
      if (tr && !fromStory) ts.machineEnglish = true;
      sentences.push(ts);
      for (const t of candidates.values()) {
        if (!t.is_word || t.is_propn || !WORD_POS.has(t.pos)) continue;
        const sentence: ExampleSentence = {
          text: example.sentence,
          target: [t.start - hit.start, t.end - hit.start],
          source: "text",
        };
        if (tr) sentence.translation = tr;
        words.push({
          key: keyOf(t),
          lemma: t.lemma,
          pos: t.pos,
          zipf: t.zipf,
          sentence,
        });
      }
    }
    for (const e of tat.examples) {
      const [s, end] = e.marks[0] ?? [0, 0];
      sentences.push({
        text: e.text,
        translation: e.translation,
        marks: e.marks,
        note: e.note,
        source: "tatoeba",
        key: normalizeKey(e.text.slice(s, end)),
      });
    }
    return {
      sentences,
      words,
      ...(tat.unreachable ? { unreachable: true as const } : {}),
      ...(tat.unavailable ? {} : { server: { count: tat.examples.length, capped: tat.capped } }),
    };
  }

  /**
   * Grammar for every analyzed text that has none yet or older hits, so what the bundle sync sends
   * a phone is whole. One text at a time, after any opened text, with a rest after each; one round
   * at a time. After the first failure (the language server isn't up yet) only bundled stories.
   * Returns how many texts got their grammar.
   */
  function fillGrammar(): Promise<number> {
    if (round) return round.then(() => 0);
    round = fill().finally(() => (round = null));
    return round;
  }

  async function fill(): Promise<number> {
    let made = 0;
    let serverDown = false;
    for (const s of (await repo.listTexts()).filter((t) => t.analyzed)) {
      while (opened.size) await Promise.allSettled([...opened]);
      const stored = await repo.textGrammar(s.id);
      if (stored && stored.version === GRAMMAR_VERSION) continue;
      const began = Date.now();
      try {
        await (serverDown ? bundled(s.id) : once(s.id));
      } catch {
        serverDown = true;
        continue;
      }
      // A text whose analysis is not ready yet is left for a later round.
      if ((await repo.textGrammar(s.id))?.version !== GRAMMAR_VERSION) continue;
      made++;
      await pause(Math.max(MIN_REST_MS, Date.now() - began));
    }
    return made;
  }

  const practisedKey = (topicId: string) => `grammar.practised.${topicId}`;

  async function practisedTopics(): Promise<string[]> {
    const read = await Promise.all(
      Object.keys(GRAMMAR_LEVELS).map(
        async (id) => [id, await repo.setting<number>(practisedKey(id))] as const,
      ),
    );
    return read.filter(([, at]) => typeof at === "number").map(([id]) => id);
  }

  async function markTopicPractised(topicId: string): Promise<void> {
    await repo.append({ type: "SettingChanged", key: practisedKey(topicId), value: Date.now() });
  }

  const grammarScores = (): Promise<Record<string, TopicScore>> =>
    repo.topicScores("nl", Date.now());

  return {
    grammarScores,
    textGrammar,
    storedGrammar,
    grammarOverview,
    grammarExamples,
    topicMaterial,
    fillGrammar,
    practisedTopics,
    markTopicPractised,
  };
}
