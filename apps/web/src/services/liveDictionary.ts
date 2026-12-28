/**
 * Meanings and translations: the learner's Anki gloss first, then the Wiktionary dictionary and
 * offline sentence translation of the language server, cached. Both server features are
 * optional: when they fail the app shows words without meanings and reports "translate".
 *
 * A word the dictionary does not know gets a meaning built from its parts or read off the
 * translation of its sentence. Order: derivation ("from woord + -loos"), a confident alignment
 * ("in this sentence"), compound, then a less confident alignment.
 */
import {
  formOfTarget,
  isMeaningKey,
  meaningKey,
  meaningSenses,
  PARTICLE_GLOSSES,
  shortGloss,
  senseInSentence,
  splitMeaningKey,
  usualMeaning,
  withoutArticle,
} from "@app/core";
import type { VuurtorenRepository, WordInfo } from "@app/db";
import type { EntryResult, NlpClient } from "@app/nlp-client";
import { DEGRADED_MESSAGES, clearDegraded, reportDegraded } from "./degraded.js";
import { formBase } from "./formBase.js";
import { nlpOutage } from "./liveSettings.js";
import { studyChanged } from "./studyWrites.js";

export type Dictionary = Awaited<ReturnType<NlpClient["gloss"]>>;

/** What was found without the server, because the question to it failed. */
const serverFailed = new WeakSet<object>();
/** Whether the server answered, if it was asked. Its failure gives a dictionary too. */
export const serverAnswered = (got: object | null): boolean =>
  got !== null && !serverFailed.has(got);
function withoutServer<T extends object>(found: T): T {
  serverFailed.add(found);
  return found;
}

// spaCy universal POS -> Wiktionary (kaikki) part of speech, to pick the sense that fits.
const KAIKKI_POS: Record<string, string[]> = {
  NOUN: ["noun"],
  PROPN: ["name", "noun"],
  VERB: ["verb"],
  AUX: ["verb"],
  ADJ: ["adj"],
  ADV: ["adv"],
  PRON: ["pron"],
  DET: ["det", "article", "pron"],
  ADP: ["prep", "postp"],
  NUM: ["num"],
  CCONJ: ["conj"],
  SCONJ: ["conj"],
  INTJ: ["intj"],
};

/** Max words per /gloss request (server limit 2000). */
const GLOSS_BATCH = 500;

/** Dictionary entries with senses of the token's part of speech first. */
function orderByPos<T extends { pos: string }>(entries: T[], pos?: string): T[] {
  // A name is only a name: "Joost" is "a male given name", not also "Satan, the Devil".
  if (pos === "PROPN" && entries.some((e) => e.pos === "name"))
    return entries.filter((e) => e.pos === "name");
  const wanted = pos ? (KAIKKI_POS[pos] ?? []) : [];
  return [
    ...entries.filter((e) => wanted.includes(e.pos)),
    ...entries.filter((e) => !wanted.includes(e.pos)),
  ];
}

/**
 * A word's dictionary meanings for its part of speech in the sentence (`here`) and for its
 * other parts of speech (`elsewhere`), for `usualMeaning`.
 */
export function meaningsByPos(
  entries: Dictionary[string] | undefined,
  pos: string,
): { here: string[]; elsewhere: string[] } {
  const wanted = KAIKKI_POS[pos] ?? [];
  const of = (fits: boolean) =>
    (entries ?? []).filter((e) => wanted.includes(e.pos) === fits).flatMap((e) => e.glosses);
  return { here: of(true), elsewhere: of(false) };
}

// Wiktionary form-of senses ("inflection of fietsen: …", "plural of …") are noise as glosses.
const FORM_OF =
  /^(inflection|plural|diminutive|singular|past|present|feminine|comparative|superlative)[^:]* of /i;

/**
 * Wiktionary place-name senses ("a hamlet in Weststellingwerf, Friesland, Netherlands") are
 * noise for a learner looking up a common noun; proper nouns are not glossed this way anyway.
 */
const PLACE_SENSE =
  /^an? (hamlet|village|town|city|neighbourhood|neighborhood|municipality|river|surname|placename|place)\b.*\b(in|of)\b/i;

/** Note for a meaning built from the word's parts ("from woord + -loos"), else undefined. */
function partsNote(entry: Dictionary[string][number] | undefined): string | undefined {
  return entry?.origin && entry.formed ? `from ${entry.formed}` : undefined;
}

/** Note shown with a meaning read off the sentence translation. */
export const IN_SENTENCE = "in this sentence";

/** Below this an aligned word is not used as a meaning (see server/nlp align.py). */
export const ALIGN_MIN_CONFIDENCE = 0.5;

/**
 * Meanings of a word: the card's gloss first, then dictionary senses (form-of noise removed).
 * `glossNote` says where the first meaning came from when it is a guess built from the word's
 * parts.
 */
/** The parts of a meaning, for comparing: "mayor, burgomaster (head of a city)" → mayor, burgomaster. */
function meaningParts(g: string): Set<string> {
  return new Set(
    g
      .replace(/\([^)]*\)/g, "")
      .split(/[,;]/)
      .map((p) => p.trim().toLocaleLowerCase().replace(/^to /, ""))
      .filter(Boolean),
  );
}

/**
 * Add a meaning unless the ones shown already say it: "mayor, burgomaster (head of a city…)"
 * adds nothing after "mayor, burgomaster". Never in place of an earlier one: "to do, to have sex
 * with someone" goes after "to do", not over it.
 */
function addMeaning(glosses: string[], g: string): void {
  const parts = meaningParts(g);
  const shown = new Set(glosses.flatMap((x) => [...meaningParts(x)]));
  if (parts.size && ![...parts].every((p) => shown.has(p))) glosses.push(g);
}

/**
 * The dictionary's entry of a meaning key (`blik~a-can-a-tin-container`), which has that
 * meaning's part of speech and article. Undefined for a word's own key.
 */
export function entryOfMeaning<T extends { glosses: string[] }>(
  key: string,
  entries: readonly T[] | undefined,
): T | undefined {
  const { lemma, sense } = splitMeaningKey(key);
  if (sense === null) return undefined;
  return entries?.find((e) => e.glosses.some((g) => meaningKey(lemma, g) === key));
}

export function composeGlosses(
  info: WordInfo | null,
  entries: Dictionary[string] | undefined,
  pos: string,
  key = info?.key ?? "",
): {
  glosses: string[];
  article: string | undefined;
  glossNote?: string;
  guess?: "derivation" | "compound";
} {
  const glosses: string[] = [];
  const card = info?.gloss ? withoutArticle(info.gloss) : undefined;
  // A card of another part of speech ("al": already, for the determiner in "alle mannen")
  // comes after this one's meanings, not first.
  const byPos = meaningsByPos(entries, pos);
  const cardFirst = !!card && usualMeaning(card, byPos.here, byPos.elsewhere) === card;
  if (card && cardFirst) glosses.push(card);
  const ordered = orderByPos(entries ?? [], pos);
  for (const e of ordered)
    for (const g of e.glosses) if (!FORM_OF.test(g) && !PLACE_SENSE.test(g)) addMeaning(glosses, g);
  if (card && !cardFirst) addMeaning(glosses, card);
  // An article only for a word used as a noun, and only from a noun sense: "haar" (her) must not
  // borrow "het haar" (hair), nor "ons" (us) "het ons" (an ounce).
  const asNoun = pos ? /^(NOUN|PROPN)$/i.test(pos) : ordered[0]?.pos === "noun";
  const single = (e: Dictionary[string][number] | undefined) =>
    e?.article === "de" || e?.article === "het" ? e.article : undefined;
  let article: string | undefined;
  if (isMeaningKey(key)) {
    // Another meaning of the word can be of another gender, or no noun: only what the dictionary
    // says of it, or of every meaning.
    const meaning = entryOfMeaning(key, entries);
    const all = new Set((entries ?? []).map((e) => (e.pos === "noun" ? single(e) : undefined)));
    // A noun without one there (a plural, or both) has its card's.
    article = meaning
      ? (single(meaning) ?? (meaning.pos === "noun" ? info?.article : undefined))
      : (info?.article ?? (all.size === 1 ? [...all][0] : undefined));
  } else {
    const noun = asNoun ? ordered.find((e) => e.pos === "noun" && single(e)) : undefined;
    article = info?.article ?? single(noun);
  }
  const note = info?.gloss ? undefined : partsNote(ordered[0]);
  const guess = note ? ordered[0]?.origin : undefined;
  return {
    glosses: glosses.slice(0, 6),
    article,
    ...(note ? { glossNote: note } : {}),
    ...(guess ? { guess } : {}),
  };
}

/**
 * The senses a word's own card is for: every one that a part of `glosses` (the card's English, the
 * starter word's) says, by the same match the reader uses, else the first.
 */
export function mainSenses(senses: readonly string[], glosses: readonly string[]): string[] {
  const own = senses.filter((s) =>
    glosses.some((g) => g.split(/[,;]/).some((part) => senseInSentence(part, [s]) !== null)),
  );
  return own.length ? own : senses.slice(0, 1);
}

/** Same meaning, ignoring case and punctuation ("Wordless." = "wordless"). */
export function sameMeaning(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N} ]+/gu, "")
      .trim();
  return norm(a) === norm(b);
}

/** A word in its sentence: [start, end) inside `sentence`. */
export interface WordInSentence {
  sentence: string;
  start: number;
  end: number;
}

/** A word's English in its sentence; `confident` alignments rank above compound guesses. */
export interface AlignedMeaning {
  text: string;
  confident: boolean;
  /** The aligner's confidence, 0–1 (confident: at least ALIGN_MIN_CONFIDENCE). */
  confidence: number;
}

const alignKey = (w: WordInSentence) => `${w.start}:${w.end}:${w.sentence}`;
/** The sentence of an `alignKey`. */
const sentenceOfKey = (k: string) => k.replace(/^\d+:\d+:/, "");

export interface LiveDictionaryDeps {
  repo: VuurtorenRepository;
  lang: () => Promise<string>;
  nlp: () => Promise<NlpClient>;
  /**
   * The dictionary pack on the device (phones): entries per word, or null when it is not
   * there. Asked before the language server, which then only adds what the pack lacks.
   */
  localGloss?: ((words: string[]) => Promise<Dictionary | null>) | undefined;
  /** The same pack's full entry of one word for the word card (dictionary v2), or null. */
  localEntry?: ((word: string, pos?: string) => Promise<EntryResult | null>) | undefined;
  /** The browser app with no server: its failures are not reported. */
  alone?: () => Promise<boolean>;
}

/** An inline meaning; `note` marks a guess ("from woord + -loos", "in this sentence"). */
export interface FoundGloss {
  text: string;
  note?: string;
  /** Set when the meaning is a guess built from the word's parts. */
  guess?: "derivation" | "compound";
}

export function createLiveDictionary({
  repo,
  lang,
  nlp,
  localGloss,
  localEntry,
  alone,
}: LiveDictionaryDeps) {
  /**
   * Dictionary or sentence translation failed. An outage is already reported as "nlp" by the
   * client watcher; a missing feature (503: dictionary not built, model not fetched) is
   * reported as "translate".
   */
  async function translationFailed(e: unknown): Promise<void> {
    if (!nlpOutage(e) && !(await alone?.()))
      reportDegraded("translate", DEGRADED_MESSAGES.translate, e);
  }

  /**
   * Everything the word card shows about one word: from the pack on the device when it is
   * there, else from the language server; null when neither can answer.
   */
  async function entry(word: string, pos?: string): Promise<EntryResult | null> {
    const local = localEntry ? await localEntry(word, pos).catch(() => null) : null;
    if (local?.entries.length) return local;
    try {
      return await (await nlp()).entry("nl", word, pos);
    } catch {
      return local;
    }
  }

  /**
   * Dictionary entries: from the pack on the device when it is there (words it does not know,
   * such as compounds, from the server when it can be reached), else from the server.
   */
  async function gloss(words: string[]): Promise<Dictionary> {
    const local = localGloss ? await localGloss(words).catch(() => null) : null;
    if (!local) {
      try {
        return await (await nlp()).gloss("nl", words);
      } catch (e) {
        // No server: a text's bundle may still have brought the meanings built from parts.
        const seeded = fromSeeded(words);
        if (Object.keys(seeded).length) return withoutServer(seeded);
        throw e;
      }
    }
    // Words the pack doesn't know (compounds): the meanings a bundle brought, then the server.
    Object.assign(local, fromSeeded(words.filter((w) => !local[w]?.length)));
    const unknown = words.filter((w) => !local[w]?.length);
    if (unknown.length) {
      try {
        Object.assign(local, await (await nlp()).gloss("nl", unknown));
      } catch {
        // The pack answered; the server would only have added the words it does not know.
        withoutServer(local);
      }
    }
    return local;
  }

  /** Meanings built from a word's parts that a text's bundle brought (format 2). */
  const seededGlosses = new Map<string, Dictionary[string]>();
  function seedGlosses(glosses: Record<string, Dictionary[string]>): void {
    for (const [lemma, entries] of Object.entries(glosses)) {
      if (seededGlosses.has(lemma)) continue;
      seededGlosses.set(lemma, entries);
      // A word with English can be asked.
      studyChanged();
    }
  }
  function fromSeeded(words: string[]): Dictionary {
    const out: Dictionary = {};
    for (const w of words) {
      const e = seededGlosses.get(w);
      if (e?.length) out[w] = e;
    }
    return out;
  }

  // Translation per lemma key: Anki gloss first, then the Wiktionary dictionary; null = none.
  const glossCache = new Map<string, FoundGloss | null>();
  const translationCache = new Map<string, string>();
  // English of a word in its sentence (confident alignments only); null = none.
  const alignCache = new Map<string, AlignedMeaning | null>();
  // Empty answers (rejected sentences) per sentence, translate and align together; after
  // MAX_EMPTY_ANSWERS the sentence is not asked again this session.
  const emptyAnswers = new Map<string, number>();
  const MAX_EMPTY_ANSWERS = 2;
  const gaveUp = (sentence: string) => (emptyAnswers.get(sentence) ?? 0) >= MAX_EMPTY_ANSWERS;
  function answered(sentence: string, translation: string): void {
    if (translation) emptyAnswers.delete(sentence);
    else emptyAnswers.set(sentence, (emptyAnswers.get(sentence) ?? 0) + 1);
  }

  /**
   * Translations for (key, lemma, pos) items: the Anki card's gloss first, then the Wiktionary
   * dictionary (sense matching the part of speech preferred), batched: one dictionary request
   * for all misses. `complete` is false when the dictionary could not be reached — callers
   * must not treat missing entries as "no translation".
   */
  async function lookupGlosses(items: { key: string; lemma: string; pos?: string }[]): Promise<{
    found: Map<string, string>;
    notes: Map<string, string>;
    guesses: Map<string, "derivation" | "compound">;
    complete: boolean;
  }> {
    const l = await lang();
    const cacheKey = (it: { key: string; pos?: string }) => `${it.key}|${it.pos ?? ""}`;
    const seen = new Set<string>();
    const missing = items.filter((it) => {
      const k = cacheKey(it);
      if (glossCache.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const needDict: { key: string; lemma: string; pos?: string }[] = [];
    // One repository call for all card glosses, not one per word.
    const infos = new Map(
      (await repo.wordsByKeys(l, [...new Set(missing.map((it) => it.key))])).map((w) => [w.key, w]),
    );
    for (const it of missing) {
      const gloss = infos.get(it.key)?.gloss;
      if (gloss) glossCache.set(cacheKey(it), { text: withoutArticle(gloss) });
      else needDict.push(it);
    }
    let complete = true;
    if (needDict.length) {
      try {
        const lemmas = [...new Set(needDict.map((it) => it.lemma))];
        const dict: Dictionary = {};
        for (let i = 0; i < lemmas.length; i += GLOSS_BATCH) {
          Object.assign(dict, await gloss(lemmas.slice(i, i + GLOSS_BATCH)));
        }
        clearDegraded("translate");
        // A word whose senses only say "form of X" ("ze": unstressed form of zij) borrows X's
        // meaning: one more batched lookup for those targets.
        const senses = (it: { lemma: string; pos?: string }) =>
          orderByPos(dict[it.lemma] ?? [], it.pos).flatMap((e) => e.glosses);
        const targets = new Map<string, string>();
        for (const it of needDict) {
          const all = senses(it);
          if (meaningSenses(all).length) continue;
          const target = all.map(formOfTarget).find((t): t is string => t !== null);
          if (target) targets.set(it.lemma, target);
        }
        const missingTargets = [...new Set(targets.values())].filter((t) => !(t in dict));
        for (let i = 0; i < missingTargets.length; i += GLOSS_BATCH) {
          Object.assign(dict, await gloss(missingTargets.slice(i, i + GLOSS_BATCH)));
        }
        for (const it of needDict) {
          const ordered = orderByPos(dict[it.lemma] ?? [], it.pos);
          const fixed = PARTICLE_GLOSSES[it.lemma];
          if (fixed) {
            glossCache.set(cacheKey(it), { text: fixed });
            continue;
          }
          const target = targets.get(it.lemma);
          const own = meaningSenses(senses(it).filter((x) => !FORM_OF.test(x)));
          const short = shortGloss(
            own.length || !target ? own : meaningSenses(senses({ lemma: target })),
          );
          // "a sweet" → "sweet"; a person's name gets no gloss over it ("a male given name").
          const g =
            it.pos === "PROPN" && /\b(given name|surname|family name)\b/i.test(short)
              ? ""
              : withoutArticle(short);
          const note = partsNote(ordered[0]);
          const guess = note ? ordered[0]?.origin : undefined;
          glossCache.set(
            cacheKey(it),
            g ? { text: g, ...(note ? { note } : {}), ...(guess ? { guess } : {}) } : null,
          );
        }
      } catch (e) {
        // dictionary unavailable (503 when not built, or the server is down): retry next time
        complete = false;
        await translationFailed(e);
      }
    }
    const found = new Map<string, string>();
    const notes = new Map<string, string>();
    const guesses = new Map<string, "derivation" | "compound">();
    for (const it of items) {
      const g = glossCache.get(cacheKey(it));
      if (g) found.set(it.key, g.text);
      if (g?.note) notes.set(it.key, g.note);
      if (g?.guess) guesses.set(it.key, g.guess);
    }
    return { found, notes, guesses, complete };
  }

  /**
   * The English each word became in the translation of its sentence (keyed by `alignKey`), with
   * whether the alignment is confident. Also fills the sentence-translation cache. Empty when
   * the translation model is unavailable.
   */
  async function alignWords(words: WordInSentence[]): Promise<Map<string, AlignedMeaning>> {
    const open = () => words.filter((w) => !alignCache.has(alignKey(w)) && !gaveUp(w.sentence));
    let first = new Map<string, AlignedMeaning>();
    try {
      const { learned, read } = await askWords(open());
      // The server reads a word off its own new English a little differently ("She lives" for
      // "woont") than off a given one ("lives"), as a text's extras do (liveExtras.ts). The words
      // are asked for again with that English, so a tap before the extras says the same.
      first = read;
      if (learned.size) await askWords(open().filter((w) => learned.has(w.sentence)));
      first = new Map();
    } catch (e) {
      // optional: model not fetched (503) or server down
      await translationFailed(e);
    }
    const out = new Map<string, AlignedMeaning>();
    for (const w of words) {
      const key = alignKey(w);
      // The second question failed: the first answer serves this time, and the next asks again.
      const a = alignCache.has(key) ? alignCache.get(key) : first.get(key);
      if (a) out.set(key, a);
    }
    return out;
  }

  /**
   * One request for the English of `words`, kept where it was read off the sentence's English. The
   * sentences whose words still have to be read off the English that came with this answer
   * (`learned`), and what this answer says of those words (`read`).
   */
  async function askWords(
    words: WordInSentence[],
  ): Promise<{ learned: Set<string>; read: Map<string, AlignedMeaning> }> {
    const learned = new Set<string>();
    const read = new Map<string, AlignedMeaning>();
    if (!words.length) return { learned, read };
    const bySentence = new Map<string, [number, number][]>();
    for (const w of words) {
      const spans = bySentence.get(w.sentence) ?? [];
      if (!spans.some(([a, b]) => a === w.start && b === w.end)) spans.push([w.start, w.end]);
      bySentence.set(w.sentence, spans);
    }
    // A sentence whose English is known (stored with the text, or asked this session): the
    // words are read off that English, which stays the sentence's English everywhere.
    const given = new Map([...bySentence.keys()].map((text) => [text, translationCache.get(text)]));
    const res = await (
      await nlp()
    ).align(
      [...bySentence].map(([text, spans]) => {
        const translation = given.get(text);
        return translation ? { text, spans, translation } : { text, spans };
      }),
    );
    clearDegraded("translate");
    for (const r of res) {
      if (!translationCache.has(r.text)) {
        answered(r.text, r.translation);
        // An empty English (the server rejected the sentence) is not kept: asked again.
        if (!r.translation) continue;
        translationCache.set(r.text, r.translation);
      }
      const known = translationCache.get(r.text);
      const asked = given.get(r.text);
      const meanings = r.words.map((word) => ({
        key: alignKey({ sentence: r.text, start: word.start, end: word.end }),
        meaning: word.text
          ? {
              text: word.text,
              confident: word.confidence >= ALIGN_MIN_CONFIDENCE,
              confidence: word.confidence,
            }
          : null,
      }));
      if (asked ? asked !== known : r.source === "mt") {
        learned.add(r.text);
        // Read off another English than the sentence has now: of no use.
        if (r.translation === known)
          for (const { key, meaning } of meanings) if (meaning) read.set(key, meaning);
        continue;
      }
      // An older server ignores the given English and translates: its words fit only when its
      // English is the same.
      if (r.source !== "given" && r.translation !== known) continue;
      for (const { key, meaning } of meanings) {
        // The text's extras came while the server answered: their English stays.
        if (!alignCache.has(key)) alignCache.set(key, meaning);
      }
    }
    return { learned, read };
  }

  /** Sentence translations (offline MT), cached; missing entries when the model is unavailable. */
  async function translateSentences(sentences: string[]): Promise<Map<string, string>> {
    const todo = [
      ...new Set(sentences.filter((s) => s.trim() && !translationCache.has(s) && !gaveUp(s))),
    ];
    if (todo.length) {
      try {
        const res = await (await nlp()).translate(todo, { source: "nl", target: "en" });
        for (const r of res) {
          answered(r.text, r.translation);
          if (r.translation) translationCache.set(r.text, r.translation);
        }
        clearDegraded("translate");
      } catch (e) {
        // optional: model not fetched (503) or server down
        await translationFailed(e);
      }
    }
    const out = new Map<string, string>();
    for (const s of sentences) {
      const t = translationCache.get(s);
      if (t) out.set(s, t);
    }
    return out;
  }

  /** Dictionary entries for lemmas in one request; empty when the dictionary is unavailable. */
  async function dictionaryFor(lemmas: string[]): Promise<Dictionary> {
    if (lemmas.length === 0) return {};
    try {
      const dict = await gloss(lemmas);
      clearDegraded("translate");
      return dict;
    } catch (e) {
      // The dictionary is optional (503 when not built): words show without meanings.
      await translationFailed(e);
      return withoutServer({});
    }
  }

  /**
   * Entries for the Words lists and the search for wrong choices: once per lemma for the session,
   * from the pack on the device only (a word it lacks, a compound, is never sent to the server).
   * With no pack, the server answers once per lemma, and a failure is not kept. A device that can
   * hold a pack and has none yet asks the server only with `orServer`; what the server said is then
   * there for the Words lists too, for those words only.
   */
  const listed = new Map<string, Dictionary[string]>();
  /** The words in `listed` that the pack answered for. */
  const fromPack = new Set<string>();
  async function dictionaryOnDevice(
    lemmas: string[],
    { orServer = false } = {},
  ): Promise<Dictionary> {
    const todo = [...new Set(lemmas)].filter((w) => !listed.has(w));
    const out: Dictionary = {};
    if (todo.length) {
      const got = localGloss ? await localGloss(todo).catch(() => null) : null;
      if (!got && (!localGloss || orServer)) {
        const d = await dictionaryFor(todo);
        if (!serverAnswered(d)) withoutServer(out);
        // Only the words it names (a server names all): when the server is away, the meanings a
        // text brought still answer for a few, and the rest must stay open for a later pack.
        for (const w of todo) if (Object.hasOwn(d, w)) listed.set(w, d[w]!);
        if (todo.some((w) => d[w]?.length)) studyChanged();
      }
      if (got)
        for (const w of todo) {
          listed.set(w, got[w] ?? []);
          fromPack.add(w);
        }
    }
    for (const w of lemmas) {
      const e = listed.get(w);
      if (e?.length) out[w] = e;
    }
    return out;
  }

  /**
   * The entries that are on the device: the pack's, those a text brought, and what the server said
   * before for the search. The server is never asked. `pack` is false without one: then the words
   * that are not here may still have an entry.
   */
  async function dictionaryHere(lemmas: string[]): Promise<{ found: Dictionary; pack: boolean }> {
    const got = localGloss && lemmas.length ? await localGloss(lemmas).catch(() => null) : null;
    const found: Dictionary = {};
    for (const w of lemmas) {
      const entries = [got?.[w], listed.get(w), seededGlosses.get(w)].find((e) => e?.length);
      if (entries) found[w] = entries;
    }
    return { found, pack: got !== null };
  }

  /**
   * The word that a form belongs to, from the pack on the device (formBase.ts). Null without a
   * pack: with no dictionary "grachten" may be a word of its own.
   */
  const baseHere = (form: string, sentence?: string): Promise<string | null> =>
    formBase(
      form,
      sentence,
      async (words) => (await localGloss?.(words)) ?? {},
      async (word) => (await localEntry?.(word))?.word ?? null,
    ).catch(() => null);

  /**
   * Sentence translations and in-context meanings already known (a text's stored extras): the
   * word sheet then needs no language server for them.
   */
  function seedSentences(
    items: {
      sentence: string;
      english: string;
      /** `text` null: the server had no English for the word; don't ask it again. */
      words: { start: number; end: number; text: string | null; confidence: number }[];
    }[],
  ): void {
    for (const it of items) {
      // The stored English wins over the session's, and so do its word meanings.
      const stored = !!it.english;
      if (stored && translationCache.get(it.sentence) !== it.english) {
        for (const k of alignCache.keys()) {
          if (sentenceOfKey(k) === it.sentence) alignCache.delete(k);
        }
        translationCache.set(it.sentence, it.english);
      }
      if (stored) emptyAnswers.delete(it.sentence);
      for (const w of it.words) {
        const k = alignKey({ sentence: it.sentence, start: w.start, end: w.end });
        if (stored || !alignCache.has(k)) {
          alignCache.set(
            k,
            w.text === null
              ? null
              : {
                  text: w.text,
                  confident: w.confidence >= ALIGN_MIN_CONFIDENCE,
                  confidence: w.confidence,
                },
          );
        }
      }
    }
  }

  return {
    entry,
    seedSentences,
    seedGlosses,
    lookupGlosses,
    translateSentences,
    alignWords,
    alignKey,
    dictionaryFor,
    dictionaryOnDevice,
    dictionaryHere,
    baseHere,
    /**
     * Card glosses changed (Anki sync, another device): look them up again. The server's English for a
     * word stays, one entry a word: the numbers of Today count on it, and no card changes it.
     */
    clearGlosses: () => {
      glossCache.clear();
      for (const [w, entries] of listed)
        if (fromPack.has(w) || entries.length === 0) listed.delete(w);
      fromPack.clear();
    },
  };
}

export type LiveDictionary = ReturnType<typeof createLiveDictionary>;
