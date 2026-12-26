/**
 * A text's extras: what the language server says about each sentence (its English, the word
 * pairs of side by side, each word's English in that sentence), made once on a device that has
 * a language server and kept with the analysis (`repo.saveTextExtras`). Sync carries them, with
 * the analysis and the grammar hits, to the other devices as the text's bundle, so a phone
 * without a language server reads a text added on the computer with every help.
 *
 * Making them is background work: after a text is analysed, and for older texts now and then,
 * one text at a time, stopping when the language server is not there.
 */
import type { KeyValueStorage } from "@app/ai";
import { type AnalyzedToken, splitVerbs } from "@app/core";
import {
  type ExtrasGloss,
  type TextExtraSentence,
  type TextExtras,
  type VuurtorenRepository,
  contentHash,
  takeTurn,
} from "@app/db";
import type { NlpClient, PairItem } from "@app/nlp-client";
import {
  ALIGN_MIN_CONFIDENCE,
  type AlignedMeaning,
  type LiveDictionary,
} from "./liveDictionary.js";
import { pairItem, pairedEnglish } from "./livePairs.js";
import type { StorySentencePairs } from "./stories.js";

/** A device's marks on texts, kept across sessions. */
export interface TextMarks {
  has: (textId: string) => boolean;
  add: (textId: string) => void;
  list: () => string[];
}

/** Marks on texts kept in the device's storage under `key` (never synced). */
export function shownMarks(
  storage: Pick<KeyValueStorage, "getItem" | "setItem">,
  key: string,
): TextMarks {
  let ids: Set<string>;
  try {
    ids = new Set(JSON.parse(storage.getItem(key) ?? "[]") as string[]);
  } catch {
    // Unreadable: no marks.
    ids = new Set();
  }
  return {
    has: (textId) => ids.has(textId),
    add(textId) {
      if (ids.has(textId)) return;
      ids.add(textId);
      try {
        storage.setItem(key, JSON.stringify([...ids]));
      } catch {
        // Storage full or blocked: the mark lasts for this session.
      }
    },
    list: () => [...ids],
  };
}

const memMarks = (): TextMarks => {
  const ids = new Set<string>();
  return { has: (id) => ids.has(id), add: (id) => void ids.add(id), list: () => [...ids] };
};

/** Where the English comes from, by the settings. On with no switch-on time: nothing is sent. */
export type EnglishSource = { kind: "offline" } | { kind: "ai"; since: number | null };

export function englishSource(s: {
  translationSource?: "offline" | "ai" | undefined;
  translationSourceSince?: number | undefined;
}): EnglishSource {
  return s.translationSource === "ai"
    ? { kind: "ai", since: s.translationSourceSince ?? null }
    : { kind: "offline" };
}

/** How long after a text was added sync still looks for its English from AI from another device. */
const NEWER_BUNDLE_MS = 24 * 3_600_000;

/** The language server's offline translation model, the one that makes the extras' English. */
const MT_MODEL = "opus-mt-nl-en";

export interface LiveExtrasDeps {
  repo: VuurtorenRepository;
  nlp: () => Promise<NlpClient>;
  dictionary: Pick<LiveDictionary, "seedSentences"> & Partial<Pick<LiveDictionary, "seedGlosses">>;
  /** The bundled story or cached news item of a text's source ref, or null. */
  bundledFor: (ref: string | undefined) => Promise<unknown>;
  /** Whether the reader showed the text this session (a `readAt` also counts as opened). */
  opened?: (textId: string) => boolean;
  /** Wait between two texts of the background run (ms). */
  pauseMs?: number;
  /** The AI provider (Settings → AI settings): English for every sentence when the learner chose it. */
  ai?: { ready: () => boolean; translate: (s: string[]) => Promise<string[]>; model: () => string };
  /**
   * Where the English comes from (Settings, Reading): the offline model, or the AI for texts
   * added since it was turned on (`since`, ms).
   */
  source?: () => Promise<EnglishSource>;
  /** Texts added here with English from AI on whose English the reader has shown here. */
  shown?: TextMarks;
  /** Texts sent to the AI from this device: never sent again, whatever came back. */
  sent?: TextMarks;
  /** Texts added on this device while English from AI was on: the only ones sent. */
  added?: TextMarks;
  /** A text's stored extras changed: a plan made from the ones before is not kept. */
  changed?: (textId: string) => void;
  /** How long a text's first opening waits for its running AI pass (ms). */
  openWaitMs?: number;
}

/** The tokens of each sentence, by sentence index, in order. */
function bySentence(tokens: readonly AnalyzedToken[]): Map<number, AnalyzedToken[]> {
  const out = new Map<number, AnalyzedToken[]>();
  for (const t of tokens) {
    const list = out.get(t.sent);
    if (list) list.push(t);
    else out.set(t.sent, [t]);
  }
  return out;
}

/** A sentence's stored English to keep, by the token indices of its words ("0,1,2"). */
type KeptEnglish = Map<string, Pick<TextExtraSentence, "english" | "source">>;

const wordsKey = (indices: readonly number[]) => indices.join(",");
const nlKey = (hash: string) => `nl:${hash}`;

/**
 * The English of stored extras that a new analysis of the same content can keep: a sentence
 * whose words are the same tokens as before (its Dutch is unchanged). Extras from before 0.4.8
 * have no source; their English is offline.
 */
function keptEnglish(old: TextExtras): KeptEnglish {
  const out: KeptEnglish = new Map();
  for (const s of old.sentences) {
    if (!s.english) continue;
    const source = s.source ?? { kind: "offline" as const, model: old.mtModel ?? MT_MODEL };
    // AI English from an older server has no words: kept by its sentence's Dutch.
    if (s.align.length === 0) {
      if (source.kind === "ai" && s.nlHash)
        out.set(nlKey(s.nlHash), { english: s.english, source });
      continue;
    }
    out.set(wordsKey(s.align.map(([i]) => i)), { english: s.english, source });
  }
  return out;
}

/**
 * Ask the language server for the extras of analysed tokens; null when it rejected its English
 * for every sentence it was asked. A sentence in `kept` keeps that English: its pairs and word
 * meanings are read off it (forced decoding).
 */
async function makeExtras(
  client: NlpClient,
  content: string,
  tokens: readonly AnalyzedToken[],
  kept: KeptEnglish = new Map(),
): Promise<TextExtraSentence[] | null> {
  const sentences = [...bySentence(tokens)]
    .map(([sent, toks]) => {
      const s = { sent, ...pairItem(content, toks) };
      return {
        ...s,
        kept:
          kept.get(wordsKey(s.words.map((t) => t.i))) ?? kept.get(nlKey(contentHash(s.item.text))),
      };
    })
    .filter((s) => s.words.length > 0);
  if (sentences.length === 0) return [];
  const paired = await client.pairs(
    sentences.map((s) => (s.kept ? { ...s.item, translation: s.kept.english } : s.item)),
  );
  // The words' English is read off the sentence's English, so the two agree.
  const englishOf = sentences.map((s, k) => s.kept?.english ?? paired[k]?.translation ?? "");
  const aligned = await client.align(
    sentences.map((s, k) => ({
      text: s.item.text,
      spans: s.item.spans,
      ...(englishOf[k] ? { translation: englishOf[k] } : {}),
    })),
  );
  const made = sentences.flatMap((s, k): TextExtraSentence[] => {
    const p = paired[k];
    const a = aligned[k];
    const english = s.kept?.english ?? p?.translation ?? a?.translation ?? "";
    // Rejected (no English): left out, so the reader asks again instead of keeping nothing.
    if (!english) return [];
    // A kept English's pairs count only when the server paired that English; an older align
    // ignores the given English, and its words then fit only when its English is the same.
    const pairsFit = !s.kept || p?.source === "given";
    const alignFit = a?.source === "given" || a?.translation === english;
    const tokenAt = new Map(s.item.spans.map(([b, e], j) => [`${b}:${e}`, s.words[j]!.i]));
    const source = s.kept?.source ?? { kind: "offline" as const, model: MT_MODEL };
    // A word with no English is kept as [i, null, 0]: asked, nothing (format 2).
    const align = (alignFit ? (a?.words ?? []) : []).flatMap(
      (w): [number, string | null, number][] => {
        const i = tokenAt.get(`${w.start}:${w.end}`);
        if (i === undefined) return [];
        return [w.text ? [i, w.text, w.confidence] : [i, null, 0]];
      },
    );
    return [
      {
        sent: s.sent,
        english,
        source,
        pairs: (pairsFit ? (p?.pairs ?? []) : []).map((w) => ({
          nl: w.nl,
          en: w.en,
          confidence: w.confidence,
        })),
        align,
        // AI English without words: kept at a newer analysis only for the same Dutch.
        ...(source.kind === "ai" && align.length === 0 ? { nlHash: contentHash(s.item.text) } : {}),
      },
    ];
  });
  return made.length ? made : null;
}

/** Words per `/gloss` request when collecting a text's built meanings. */
const GLOSS_BATCH = 200;

/**
 * The meanings the language server builds from a word's parts (compounds, derivations) for the
 * text's words: a phone's dictionary pack has none of these, so the bundle carries them. Empty
 * when the dictionary isn't there.
 */
async function builtGlosses(
  client: NlpClient,
  tokens: readonly AnalyzedToken[],
): Promise<Record<string, ExtrasGloss[]>> {
  const lemmas = [...new Set(tokens.filter((t) => t.is_word && !t.is_propn).map((t) => t.lemma))];
  const out: Record<string, ExtrasGloss[]> = {};
  try {
    for (let i = 0; i < lemmas.length; i += GLOSS_BATCH) {
      const got = await client.gloss("nl", lemmas.slice(i, i + GLOSS_BATCH));
      for (const [lemma, entries] of Object.entries(got)) {
        const built = entries.filter((e) => e.origin || e.compound);
        if (built.length) out[lemma] = built;
      }
    }
  } catch {
    // No dictionary on the server: the extras go without built meanings.
  }
  return out;
}

/** The extras of `text` if they index these tokens (same content and analyzer), else null. */
async function extrasFor(
  repo: VuurtorenRepository,
  text: { id: string; content: string; analyzerVersion?: string | null | undefined },
): Promise<TextExtras | null> {
  const x = await repo.textExtras(text.id);
  if (!x || x.contentHash !== contentHash(text.content)) return null;
  return (x.analyzerVersion ?? null) === (text.analyzerVersion ?? null) ? x : null;
}

export function createLiveExtras({
  repo,
  nlp,
  dictionary,
  bundledFor,
  opened = () => false,
  pauseMs = 1500,
  ai,
  source = async () => ({ kind: "offline" }),
  shown = memMarks(),
  sent = memMarks(),
  added = memMarks(),
  changed = () => undefined,
  openWaitMs = 3000,
}: LiveExtrasDeps) {
  /** For looking what is still to be made: after what the open screen reads. */
  const behind = takeTurn(repo, () => "later");
  /**
   * Texts not to make again this session: every sentence came back rejected, or the stored
   * extras were tried once already. The next session tries them again.
   */
  const skipped = new Set<string>();
  /** How long to wait after a failure of the language server or the AI provider. */
  const REST_MS = 3 * 60_000;

  /** After a provider failure, the AI is not asked again until then. */
  let aiRestUntil = 0;
  /** Since when texts get English from AI, or null while they get none. */
  const aiSince = async () => {
    const src = await source();
    return src.kind === "ai" && src.since !== null && ai?.ready() && Date.now() >= aiRestUntil
      ? src.since
      : null;
  };

  /**
   * The made sentences with each sentence's English from the AI where it gave one, their pairs
   * and word meanings read off that English. A sentence already from the AI is not asked again.
   */
  async function withAI(
    client: NlpClient,
    content: string,
    tokens: readonly AnalyzedToken[],
    made: TextExtraSentence[],
  ): Promise<TextExtraSentence[]> {
    const fromAI = new Set(made.filter((s) => s.source?.kind === "ai").map((s) => s.sent));
    const ask = [...bySentence(tokens)]
      .filter(([sent]) => !fromAI.has(sent))
      .map(([, toks]) => pairItem(content, toks))
      .filter((s) => s.words.length > 0);
    if (ask.length === 0) return made;
    let answers: string[];
    try {
      answers = await ai!.translate(ask.map((s) => s.item.text));
    } catch {
      // Provider failure: the offline English, and a rest.
      aiRestUntil = Date.now() + REST_MS;
      return made;
    }
    const model = ai!.model();
    const given: KeptEnglish = new Map();
    ask.forEach((s, k) => {
      const english = answers[k]?.trim();
      if (english)
        given.set(wordsKey(s.words.map((t) => t.i)), { english, source: { kind: "ai", model } });
    });
    if (given.size === 0) return made;
    const sents = new Set(
      ask.filter((s) => given.has(wordsKey(s.words.map((t) => t.i)))).map((s) => s.words[0]!.sent),
    );
    const redone = await makeExtras(
      client,
      content,
      tokens.filter((t) => sents.has(t.sent)),
      given,
    );
    const bySent = new Map(made.map((s) => [s.sent, s]));
    for (const s of redone ?? []) bySent.set(s.sent, s);
    return [...bySent.values()].sort((a, b) => a.sent - b.sent);
  }

  /** Opened: a synced page, place or seen range, this session's reader, or the shown mark. */
  const isOpened = (t: {
    id: string;
    readAt?: number | undefined;
    seenShare?: number | undefined;
  }) => !!t.readAt || t.seenShare !== undefined || opened(t.id) || shown.has(t.id);
  /** A text whose English comes from the AI: added since `since`, not a story, news or course unit. */
  const forAI = (t: { createdAt: number; sourceRef?: string | undefined }, since: number) =>
    t.createdAt >= since && !/^(story|news|course):/.test(t.sourceRef ?? "");

  /** Running AI passes, by text. */
  const aiRuns = new Map<string, Promise<boolean>>();
  /** Texts whose AI pass has saved or is saving: an opening waits for the outcome. */
  const saving = new Set<string>();

  /**
   * Give an unopened text added here with English from AI on its English from the AI,
   * with its pairs and word meanings read off it. True when that English was stored.
   */
  function aiPass(textId: string): Promise<boolean> {
    let p = aiRuns.get(textId);
    if (!p) {
      p = (async () => {
        const since = await aiSince();
        if (since === null) return false;
        if (!added.has(textId) || sent.has(textId)) return false;
        const text = await repo.getText(textId);
        if (!text?.tokens || isOpened(text) || !forAI(text, since)) return false;
        const x = await extrasFor(repo, text);
        if (!x || x.englishBy === "offline+ai") return false;
        const client = await nlp();
        // Sent once: a failure, an empty answer or a closed app is not paid for again.
        sent.add(textId);
        const sentences = await withAI(client, text.content, text.tokens, x.sentences);
        if (sentences === x.sentences) return false;
        saving.add(textId);
        // Opened while the AI answered: the offline English the learner saw stays (RF3).
        const now = await repo.getText(textId);
        if (!now || isOpened(now)) return false;
        const saved = await repo.saveTextExtras({
          ...x,
          madeAt: Date.now(),
          sentences,
          englishBy: "offline+ai",
        });
        if (saved) changed(textId);
        return saved;
      })()
        .catch(() => false)
        .finally(() => {
          aiRuns.delete(textId);
          saving.delete(textId);
        });
      aiRuns.set(textId, p);
    }
    return p;
  }

  /**
   * Before the reader shows a text: a running AI pass for it is waited for, `openWaitMs` at
   * most; then a text added here is marked shown, whatever the switch says, so its English never
   * changes after. True when the English shown is the AI's.
   */
  async function prepareOpen(textId: string): Promise<boolean> {
    const run = aiRuns.get(textId);
    let done = false;
    if (run) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      done = await Promise.race([
        run,
        new Promise<false>((r) => (timer = setTimeout(() => r(false), openWaitMs))),
      ]);
      clearTimeout(timer);
    }
    if (added.has(textId)) shown.add(textId);
    // Past the opened check already: the save lands before the reader reads the extras.
    if (run && saving.has(textId)) done = await run;
    return done || (await repo.textExtras(textId))?.englishBy === "offline+ai";
  }

  /**
   * Make and store a text's extras; false when it has no analysis, the server rejected the
   * English of every sentence (nothing is saved), or the server is not there.
   */
  async function make(textId: string): Promise<boolean> {
    const text = await repo.getText(textId);
    if (!text?.tokens) return false;
    const openedBefore = isOpened(text);
    // Stored extras of the same content (a newer analyzer made them stale): each unchanged
    // sentence keeps its English.
    const old = await repo.textExtras(textId);
    const sameContent = old?.contentHash === contentHash(text.content) ? old : null;
    const kept = sameContent ? keptEnglish(sameContent) : new Map();
    const src = await source();
    // English from the offline model: AI English this device gave an unopened text is made again.
    if (src.kind === "offline" && !openedBefore && added.has(textId))
      for (const [k, v] of kept) if (v.source?.kind === "ai") kept.delete(k);
    const client = await nlp();
    const sentences = await makeExtras(client, text.content, text.tokens, kept);
    if (!sentences) {
      skipped.add(textId);
      return false;
    }
    const glosses = await builtGlosses(client, text.tokens);
    // Opened while this was made: the English the learner saw stays (first extras always save).
    const storedEnglish = sameContent?.sentences.filter((s) => s.english).length ?? 0;
    const keptSents = new Set(
      [...bySentence(text.tokens)].flatMap(([sent, toks]) =>
        kept.has(wordsKey(toks.filter((t) => t.is_word).map((t) => t.i))) ||
        kept.has(nlKey(contentHash(pairItem(text.content, toks).item.text)))
          ? [sent]
          : [],
      ),
    );
    const keptCount = sentences.filter((s) => keptSents.has(s.sent)).length;
    const changes =
      storedEnglish > 0 && (keptCount < storedEnglish || keptCount < sentences.length);
    if (changes && !openedBefore) {
      const now = await repo.getText(textId);
      if (now && isOpened(now)) return false;
    }
    const saved = await repo.saveTextExtras({
      textId,
      contentHash: contentHash(text.content),
      analyzerVersion: text.analyzerVersion ?? null,
      madeAt: Date.now(),
      sentences,
      mtModel: MT_MODEL,
      englishBy: sentences.some((s) => s.source?.kind === "ai") ? "offline+ai" : "offline",
      ...(Object.keys(glosses).length ? { glosses } : {}),
    });
    if (saved) changed(textId);
    return saved;
  }

  /**
   * Texts that never need extras made: bundled stories and cached news bring their own English
   * and pairs. A news text whose day is gone gets them made like any text.
   */
  const notNeeded = new Set<string>();
  /** Stored extras seen to have English this session (text id and when they were made). */
  const fine = new Set<string>();
  /** Texts the AI was asked for (or checked) this session: once a session. */
  const aiTried = new Set<string>();
  /** Texts seen to need no offline re-make this session. */
  const fineOffline = new Set<string>();
  /**
   * The next analysed text that needs extras made, or null: first a text without extras, then,
   * once a session, one whose extras index an older analysis (stale, opened or not) or whose
   * extras from before 0.4.8 have no English in any sentence (the 0.4.5 server bug rejected
   * every sentence). Then, once a session, an unopened text whose English is not from the
   * source chosen: added here with English from AI on and without it ("ai": its AI pass
   * only), or with AI English while the offline model is chosen.
   */
  async function nextToMake(): Promise<{ id: string; aiOnly?: boolean } | null> {
    const states = (await behind.analysisStates()).filter(
      (s) => !notNeeded.has(s.textId) && !skipped.has(s.textId),
    );
    for (const s of states) {
      if (s.extrasAt !== null) continue;
      const text = await behind.getText(s.textId);
      if (text && (await bundledFor(text.sourceRef))) {
        notNeeded.add(s.textId);
        continue;
      }
      return { id: s.textId };
    }
    for (const s of states) {
      const key = `${s.textId}:${s.extrasAt}:${s.analyzerVersion}`;
      if (s.extrasAt === null || fine.has(key)) continue;
      const x = await behind.textExtras(s.textId);
      const stale = !!x && (x.analyzerVersion ?? null) !== s.analyzerVersion;
      const noEnglish =
        !!x && !x.englishBy && x.sentences.length > 0 && x.sentences.every((t) => !t.english);
      if (stale || noEnglish) {
        skipped.add(s.textId);
        return { id: s.textId };
      }
      fine.add(key);
    }
    // Only texts this device added: another device's are left as they are.
    const since = await aiSince();
    const offline = (await source()).kind === "offline";
    for (const id of added.list()) {
      if (skipped.has(id)) continue;
      if (since !== null && !sent.has(id) && !aiTried.has(id)) {
        aiTried.add(id);
        const text = await behind.getText(id);
        if (!text || isOpened(text) || !forAI(text, since)) continue;
        const x = await extrasFor(behind, text);
        if (x && x.englishBy !== "offline+ai") return { id, aiOnly: true };
      }
      if (offline && !fineOffline.has(id)) {
        fineOffline.add(id);
        if ((await behind.textExtras(id))?.englishBy !== "offline+ai") continue;
        const text = await behind.getText(id);
        if (text && !isOpened(text)) {
          skipped.add(id);
          return { id };
        }
      }
    }
    return null;
  }

  let running: Promise<void> | null = null;
  /** After a failure (no language server), wait a while before trying again. */
  let restUntil = 0;
  /**
   * Make the extras of every analysed text that lacks them, in the background. Resolves when
   * the run ends.
   */
  function fillLater(): Promise<void> {
    if (Date.now() < restUntil) return Promise.resolve();
    return (running ??= (async () => {
      try {
        for (;;) {
          const next = await nextToMake();
          if (!next) return;
          if (!next.aiOnly) {
            // Not stored (stale, or nothing to store): not again this session.
            if (!(await make(next.id))) {
              skipped.add(next.id);
              continue;
            }
          }
          if (!aiTried.has(next.id) || next.aiOnly) {
            aiTried.add(next.id);
            await aiPass(next.id);
          }
          await new Promise((r) => setTimeout(r, pauseMs));
        }
      } catch {
        // No language server (a phone on its own, or it is starting): another time.
        restUntil = Date.now() + REST_MS;
      } finally {
        running = null;
      }
    })());
  }

  /**
   * Put a text's stored English and in-context meanings where the word sheet looks first, so
   * they need no language server.
   */
  async function seed(
    text: { id: string; content: string; analyzerVersion?: string | null | undefined },
    tokens: readonly AnalyzedToken[],
  ): Promise<ReadonlyMap<number, string> | undefined> {
    const x = await extrasFor(repo, text);
    if (!x) return undefined;
    if (x.glosses) dictionary.seedGlosses?.(x.glosses);
    const sents = bySentence(tokens);
    // A verb whose particle stands elsewhere: the English of the joined pair ("geeft … op" →
    // "give up"), not of the verb alone ("gives"), or none.
    const split = splitVerbs(tokens);
    const joined = new Map<number, AlignedMeaning | null | undefined>();
    for (const s of x.sentences)
      for (const t of sents.get(s.sent) ?? [])
        if (split.has(t.i)) joined.set(t.i, pairedEnglish(s, tokens, t.i, true));
    const english = (i: number, en: string | null, confidence: number) => {
      const j = joined.get(i);
      return j ? { text: j.text, confidence: j.confidence } : { text: en, confidence };
    };
    dictionary.seedSentences(
      x.sentences.flatMap((s) => {
        const toks = sents.get(s.sent);
        if (!toks?.length) return [];
        const start = toks[0]!.start;
        const sentence = text.content.slice(start, toks[toks.length - 1]!.end);
        const at = new Map(toks.map((t) => [t.i, t]));
        return [
          {
            sentence,
            english: s.english,
            words: s.align.flatMap(([i, en, confidence]) => {
              const t = at.get(i);
              return t
                ? [{ start: t.start - start, end: t.end - start, ...english(i, en, confidence) }]
                : [];
            }),
          },
        ];
      }),
    );
    // Each word's English in its sentence (sure enough to trust), by token index: which meaning
    // the reader marks.
    const here = new Map<number, string>();
    for (const s of x.sentences)
      for (const [i, en, confidence] of s.align) {
        // The verb alone does not tell the meaning of a separable verb.
        if (joined.has(i) && !joined.get(i)) continue;
        const e = english(i, en, confidence);
        if (e.text && e.confidence >= ALIGN_MIN_CONFIDENCE) here.set(i, e.text);
      }
    return here;
  }

  /** The pairs asked for by a tap, by question: each once in a session. */
  const askedPairs = new Map<
    string,
    Promise<Pick<StorySentencePairs, "english" | "pairs"> | undefined>
  >();
  function askPairs(item: PairItem) {
    const key = JSON.stringify(item);
    let answer = askedPairs.get(key);
    if (!answer) {
      answer = nlp()
        .then((client) => client.pairs([item]))
        .then(([a]) => (a?.translation ? { english: a.translation, pairs: a.pairs } : undefined))
        .catch(() => undefined);
      askedPairs.set(key, answer);
      // No answer is not kept: the next tap asks again.
      void answer.then((a) => a ?? askedPairs.delete(key));
    }
    return answer;
  }

  /**
   * A separable verb's English from the joined pair in the text's extras ("geeft … op" →
   * "give up"); undefined for any other word. For a text without extras yet it is undefined too,
   * or with `ask` read off the pairs that the extras will have.
   */
  async function joinedAlign(
    text: { id: string; content: string; analyzerVersion?: string | null | undefined },
    tokens: readonly AnalyzedToken[],
    i: number,
    ask = false,
  ): Promise<AlignedMeaning | null | undefined> {
    const t = tokens[i];
    if (!t || !splitVerbs(tokens).has(i)) return undefined;
    const x = await extrasFor(repo, text);
    let sentence: Pick<StorySentencePairs, "english" | "pairs"> | undefined = x?.sentences.find(
      (s) => s.sent === t.sent,
    );
    if (!x && ask) {
      const { item } = pairItem(text.content, bySentence(tokens).get(t.sent) ?? []);
      sentence = await askPairs(item);
    }
    return pairedEnglish(sentence, tokens, i, true);
  }

  /** Side by side's English and pairs per sentence, from the stored extras (empty if none). */
  async function pairs(text: {
    id: string;
    content: string;
    analyzerVersion?: string | null | undefined;
  }): Promise<Map<number, StorySentencePairs>> {
    const x = await extrasFor(repo, text);
    const out = new Map<number, StorySentencePairs>();
    for (const s of x?.sentences ?? []) {
      if (s.english)
        out.set(s.sent, {
          english: s.english,
          pairs: s.pairs,
          ...(s.source ? { source: s.source.kind } : {}),
        });
    }
    return out;
  }

  /** A text was just added on this device: marked when English from AI is on. */
  async function markAdded(textId: string): Promise<void> {
    const src = await source();
    if (src.kind === "ai" && src.since !== null) added.add(textId);
  }

  /**
   * Sync: whether another device's newer bundle of a text may replace its extras here. Only an
   * unopened text that gets English from AI and has none yet, so the English the device that
   * added it gave it reaches this one too. Not past a day after the text was added: its AI pass
   * is over by then, and sync stops downloading its bundle again.
   */
  async function takesNewerBundle(textId: string): Promise<boolean> {
    const src = await source();
    if (src.kind !== "ai" || src.since === null) return false;
    const text = await repo.getText(textId);
    if (!text || isOpened(text) || !forAI(text, src.since)) return false;
    if (Date.now() - text.createdAt > NEWER_BUNDLE_MS) return false;
    return (await repo.textExtras(textId))?.englishBy !== "offline+ai";
  }

  return {
    make,
    prepareOpen,
    markAdded,
    fillLater,
    seed,
    pairs,
    joinedAlign,
    takesNewerBundle,
  };
}
