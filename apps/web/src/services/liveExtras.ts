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
import { type AnalyzedToken, splitVerbs } from "@app/core";
import {
  type ExtrasGloss,
  type TextExtraSentence,
  type TextExtras,
  type VuurtorenRepository,
  contentHash,
} from "@app/db";
import type { NlpClient } from "@app/nlp-client";
import {
  ALIGN_MIN_CONFIDENCE,
  type AlignedMeaning,
  type LiveDictionary,
} from "./liveDictionary.js";
import { pairItem, pairedEnglish } from "./livePairs.js";
import type { StorySentencePairs } from "./stories.js";

/** The language server's offline translation model, the one that makes the extras' English. */
const MT_MODEL = "opus-mt-nl-en";

export interface LiveExtrasDeps {
  repo: VuurtorenRepository;
  nlp: () => Promise<NlpClient>;
  dictionary: Pick<LiveDictionary, "seedSentences"> & Partial<Pick<LiveDictionary, "seedGlosses">>;
  /** The bundled story or cached news item of a text's source ref, or null. */
  bundledFor: (ref: string | undefined) => Promise<unknown>;
  /** Wait between two texts of the background run (ms). */
  pauseMs?: number;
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

/**
 * Ask the language server for the extras of analysed tokens; null when it rejected its English
 * for every sentence it was asked.
 */
async function makeExtras(
  client: NlpClient,
  content: string,
  tokens: readonly AnalyzedToken[],
): Promise<TextExtraSentence[] | null> {
  const sentences = [...bySentence(tokens)]
    .map(([sent, toks]) => ({ sent, ...pairItem(content, toks) }))
    .filter((s) => s.words.length > 0);
  if (sentences.length === 0) return [];
  const paired = await client.pairs(sentences.map((s) => s.item));
  const aligned = await client.align(
    sentences.map((s) => ({ text: s.item.text, spans: s.item.spans })),
  );
  const made = sentences.flatMap((s, k): TextExtraSentence[] => {
    const p = paired[k];
    const a = aligned[k];
    const english = p?.translation ?? a?.translation ?? "";
    // Rejected (no English): left out, so the reader asks again instead of keeping nothing.
    if (!english) return [];
    const tokenAt = new Map(s.item.spans.map(([b, e], j) => [`${b}:${e}`, s.words[j]!.i]));
    return [
      {
        sent: s.sent,
        english,
        source: { kind: "offline", model: MT_MODEL },
        pairs: (p?.pairs ?? []).map((w) => ({ nl: w.nl, en: w.en, confidence: w.confidence })),
        // A word with no English is kept as [i, null, 0]: asked, nothing (format 2).
        align: (a?.words ?? []).flatMap((w): [number, string | null, number][] => {
          const i = tokenAt.get(`${w.start}:${w.end}`);
          if (i === undefined) return [];
          return [w.text ? [i, w.text, w.confidence] : [i, null, 0]];
        }),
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
  pauseMs = 1500,
}: LiveExtrasDeps) {
  /**
   * Texts not to make again this session: every sentence came back rejected, or the stored
   * extras were tried once already. The next session tries them again.
   */
  const skipped = new Set<string>();

  /**
   * Make and store a text's extras; false when it has no analysis, the server rejected the
   * English of every sentence (nothing is saved), or the server is not there.
   */
  async function make(textId: string): Promise<boolean> {
    const text = await repo.getText(textId);
    if (!text?.tokens) return false;
    const client = await nlp();
    const sentences = await makeExtras(client, text.content, text.tokens);
    if (!sentences) {
      skipped.add(textId);
      return false;
    }
    const glosses = await builtGlosses(client, text.tokens);
    return repo.saveTextExtras({
      textId,
      contentHash: contentHash(text.content),
      analyzerVersion: text.analyzerVersion ?? null,
      madeAt: Date.now(),
      sentences,
      mtModel: MT_MODEL,
      englishBy: "offline",
      ...(Object.keys(glosses).length ? { glosses } : {}),
    });
  }

  /**
   * Texts that never need extras made: bundled stories and cached news bring their own English
   * and pairs. A news text whose day is gone gets them made like any text.
   */
  const notNeeded = new Set<string>();
  /** Stored extras seen to have English this session (text id and when they were made). */
  const fine = new Set<string>();
  /**
   * The next analysed text that needs extras made, or null: first a text without extras, then
   * one whose extras from before 0.4.8 have no English in any sentence (the 0.4.5 server bug
   * rejected every sentence), once a session.
   */
  async function nextToMake(): Promise<string | null> {
    const states = (await repo.analysisStates()).filter(
      (s) => !notNeeded.has(s.textId) && !skipped.has(s.textId),
    );
    for (const s of states) {
      if (s.extrasAt !== null) continue;
      const text = await repo.getText(s.textId);
      if (text && (await bundledFor(text.sourceRef))) {
        notNeeded.add(s.textId);
        continue;
      }
      return s.textId;
    }
    for (const s of states) {
      if (s.extrasAt === null || fine.has(`${s.textId}:${s.extrasAt}`)) continue;
      const x = await repo.textExtras(s.textId);
      if (x && !x.englishBy && x.sentences.length > 0 && x.sentences.every((t) => !t.english)) {
        skipped.add(s.textId);
        return s.textId;
      }
      fine.add(`${s.textId}:${s.extrasAt}`);
    }
    return null;
  }

  let running: Promise<void> | null = null;
  /** After a failure (no language server), wait a while before trying again. */
  let restUntil = 0;
  const REST_MS = 3 * 60_000;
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
          // Not stored (stale, or nothing to store): not again this session.
          if (!(await make(next))) skipped.add(next);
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
    const joined = new Map<number, AlignedMeaning | undefined>();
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

  /**
   * A separable verb's English from the joined pair in the text's extras ("geeft … op" →
   * "give up"); undefined for any other word, or a text without extras.
   */
  async function joinedAlign(
    text: { id: string; content: string; analyzerVersion?: string | null | undefined },
    tokens: readonly AnalyzedToken[],
    i: number,
  ): Promise<AlignedMeaning | undefined> {
    const t = tokens[i];
    if (!t || !splitVerbs(tokens).has(i)) return undefined;
    const x = await extrasFor(repo, text);
    return pairedEnglish(
      x?.sentences.find((s) => s.sent === t.sent),
      tokens,
      i,
      true,
    );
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

  return { make, fillLater, seed, pairs, joinedAlign };
}
