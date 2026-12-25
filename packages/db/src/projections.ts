/**
 * Event -> projection logic. `applyEvent` is the only code that writes projection tables;
 * it is used both for live appends and for `rebuild()` replays, so the two cannot diverge.
 * `composeWord` is the pure rule for the effective state of a word.
 */
import {
  STOPS,
  type AppEvidence,
  type DayPlan,
  type StaircaseState,
  type WordState,
  answerEvidence,
  FINISH_SHARE,
  UNGRADED,
  addRange,
  finishedAt,
  topicOfKind,
  withAppEvidence,
} from "@app/core";
import { applyNativeEvent } from "./cards.js";
import { removable, wordsNow } from "./cards-merge.js";
import { applyCourseEvent, courseLang } from "./course.js";
import { deletedLang, keepBefore, keepDeleted, keepLate, keepReset } from "./counted.js";
import { insertMany } from "./driver-core.js";
import { contentHash } from "./hash.js";
import { compareHlc, parseHlc } from "./ids.js";
import { StudyFacts, writeStudyTables } from "./studyTables.js";
import { applyTextMeta, metaPatchFields } from "./library.js";
import { noteChanges, undoBesideOthers } from "./undo.js";
import type {
  AnkiWordEntry,
  AppEvent,
  SqlDriver,
  SqlValue,
  TextExtras,
  WordInfo,
} from "./types.js";
import { canApply } from "./types.js";

/** An event plus the metadata the projections need. */
export interface EventContext {
  id: string;
  hlc: string;
  /** Wall-clock ms the event was appended (from the events table, so replays are stable). */
  createdAt: number;
  /** Payload version (absent: 1). An event newer than this app understands is not applied. */
  v?: number;
  event: AppEvent;
}

export type Row = Record<string, SqlValue>;

/** pKnown assigned to words that were only looked up (state "seen"). */
const SEEN_P_KNOWN = 0.1;
/** pKnown for a word whose Anki note was created by the app but not yet in a snapshot. */
const NOTE_ADDED_P_KNOWN = 0.2;
/** Minimum pKnown for a word the user manually marked known. */
const MARKED_KNOWN_P_KNOWN = 0.95;
/** pKnown for a manually "learning" word with no Anki learning evidence. */
const MARKED_LEARNING_P_KNOWN = 0.3;

/** Word count = number of Unicode letter runs. */
export function countWords(content: string): number {
  return content.match(/\p{L}+/gu)?.length ?? 0;
}

/** A language-server analysis of one text version (see `VuurtorenRepository.saveTextAnalysis`). */
interface TextAnalysisInput {
  textId: string;
  contentHash: string;
  tokens: unknown[];
  analyzerVersion?: string | null | undefined;
}

/** Grammar hits found in one text version (see `VuurtorenRepository.saveTextGrammar`). */
interface TextGrammarInput {
  textId: string;
  contentHash: string;
  version: number;
  hits: unknown[];
}

async function currentHash(driver: SqlDriver, textId: string): Promise<SqlValue | undefined> {
  return (await driver.exec("SELECT content_hash FROM texts WHERE id = ?", [textId]))[0]?.[
    "content_hash"
  ];
}

/**
 * Write an analysis made at `at` into the analysis cache (one row per text). Ignored for unknown
 * texts, for content that has since changed, and, for an old TextAnalyzed event (`local`
 * false), when the cache holds a newer analysis of the same content. A `local` analysis (this
 * device's language server, just now) always wins and is stamped after the one it replaces, so
 * a replayed event can never overwrite it, whatever the other device's clock said.
 * @returns true when stored
 */
export async function writeTextAnalysis(
  driver: SqlDriver,
  a: TextAnalysisInput,
  at: number,
  local = false,
): Promise<boolean> {
  if ((await currentHash(driver, a.textId)) !== a.contentHash) return false;
  const version = a.analyzerVersion ?? null;
  const old = (
    await driver.exec(
      "SELECT content_hash, analyzer_version, analyzed_at FROM text_tokens WHERE text_id = ?",
      [a.textId],
    )
  )[0];
  const sameContent = old !== undefined && old["content_hash"] === a.contentHash;
  const before = sameContent ? Number(old["analyzed_at"]) : 0;
  if (!local && before > at) return false;
  const stamp = local ? Math.max(at, before + 1) : at;
  // Another analyzer may shift token indices: the grammar hits refer to the old tokens, so they
  // are dropped and recomputed (liveGrammar).
  if (old && (old["analyzer_version"] ?? null) !== version) {
    await driver.exec("DELETE FROM text_grammar WHERE text_id = ?", [a.textId]);
  }
  await driver.exec(
    "INSERT OR REPLACE INTO text_tokens (text_id, content_hash, tokens, analyzer_version, analyzed_at) VALUES (?,?,?,?,?)",
    [a.textId, a.contentHash, JSON.stringify(a.tokens), version, stamp],
  );
  return true;
}

/**
 * Write grammar hits found at `at` into the analysis cache. They refer to the cached tokens, so
 * they are stored only when those tokens are of the same content and, for an old
 * TextGrammarDetected event (`local` false), not newer than the hits; never over hits of a newer
 * grammar version.
 * @returns true when stored
 */
export async function writeTextGrammar(
  driver: SqlDriver,
  g: TextGrammarInput,
  at: number,
  local = false,
): Promise<boolean> {
  if ((await currentHash(driver, g.textId)) !== g.contentHash) return false;
  const tokens = (
    await driver.exec("SELECT content_hash, analyzed_at FROM text_tokens WHERE text_id = ?", [
      g.textId,
    ])
  )[0];
  if (!tokens || tokens["content_hash"] !== g.contentHash) return false;
  if (!local && Number(tokens["analyzed_at"]) > at) return false;
  const old = (
    await driver.exec("SELECT content_hash, version FROM text_grammar WHERE text_id = ?", [
      g.textId,
    ])
  )[0];
  if (old && old["content_hash"] === g.contentHash && Number(old["version"]) > g.version) {
    return false;
  }
  await driver.exec(
    "INSERT OR REPLACE INTO text_grammar (text_id, content_hash, version, hits) VALUES (?,?,?,?)",
    [g.textId, g.contentHash, g.version, JSON.stringify(g.hits)],
  );
  return true;
}

/**
 * Write a text's extras. They index the cached tokens, so they are stored only for the text's
 * current content and the analyzer of its stored tokens, and never over newer extras.
 * @returns true when stored
 */
export async function writeTextExtras(driver: SqlDriver, x: TextExtras): Promise<boolean> {
  if ((await currentHash(driver, x.textId)) !== x.contentHash) return false;
  const tokens = (
    await driver.exec("SELECT content_hash, analyzer_version FROM text_tokens WHERE text_id = ?", [
      x.textId,
    ])
  )[0];
  if (!tokens || tokens["content_hash"] !== x.contentHash) return false;
  if ((tokens["analyzer_version"] ?? null) !== (x.analyzerVersion ?? null)) return false;
  const old = (
    await driver.exec("SELECT content_hash, made_at FROM text_extras WHERE text_id = ?", [x.textId])
  )[0];
  if (old && old["content_hash"] === x.contentHash && Number(old["made_at"]) > x.madeAt) {
    return false;
  }
  await driver.exec(
    "INSERT OR REPLACE INTO text_extras (text_id, content_hash, analyzer_version, made_at, data) VALUES (?,?,?,?,?)",
    [
      x.textId,
      x.contentHash,
      x.analyzerVersion ?? null,
      x.madeAt,
      JSON.stringify(
        x.mtModel || x.glosses || x.englishBy
          ? {
              sentences: x.sentences,
              ...(x.mtModel ? { mtModel: x.mtModel } : {}),
              ...(x.englishBy ? { englishBy: x.englishBy } : {}),
              ...(x.glosses ? { glosses: x.glosses } : {}),
            }
          : x.sentences,
      ),
    ],
  );
  return true;
}

/** Last-write-wins (by HLC, independent of arrival order) write of a word's manual state. */
async function setOverride(
  driver: SqlDriver,
  hlc: string,
  lang: string,
  key: string,
  state: WordState | "",
  markedInAnki: boolean,
): Promise<void> {
  const rows = await driver.exec(
    "SELECT updated_hlc FROM word_overrides WHERE lang = ? AND key = ?",
    [lang, key],
  );
  const prev = rows[0]?.["updated_hlc"];
  if (typeof prev === "string" && compareHlc(prev, hlc) >= 0) return;
  await driver.exec(
    "INSERT OR REPLACE INTO word_overrides (lang, key, state, updated_hlc, marked_anki) VALUES (?,?,?,?,?)",
    [lang, key, state, hlc, markedInAnki ? 1 : 0],
  );
}

/**
 * Add one answer to a word's app evidence. Sums and "newest answer" are combined in
 * SQL so the result is the same whatever order the events are applied in.
 */
async function addEvidence(
  driver: SqlDriver,
  lang: string,
  key: string,
  ev: AppEvidence,
): Promise<void> {
  if (!key) return;
  await driver.exec(
    `INSERT INTO word_evidence (lang, key, correct, wrong, last_at, last_correct) VALUES (?,?,?,?,?,?)
     ON CONFLICT(lang, key) DO UPDATE SET
       correct = correct + excluded.correct,
       wrong = wrong + excluded.wrong,
       last_correct = CASE
         WHEN excluded.last_at > last_at THEN excluded.last_correct
         WHEN excluded.last_at < last_at THEN last_correct
         ELSE min(last_correct, excluded.last_correct) END,
       last_at = max(last_at, excluded.last_at)`,
    [lang, key, ev.correct, ev.wrong, ev.lastAt, ev.lastCorrect ? 1 : 0],
  );
}

/** Takes out the misses that a right answer stands in for ("I said it right"), wherever they count. */
async function takeOutMisses(
  driver: SqlDriver,
  e: Extract<AppEvent, { type: "ExerciseAnswered" }>,
  facts: StudyFacts,
): Promise<void> {
  if (!Array.isArray(e.corrects)) return;
  const ids = JSON.stringify(e.corrects);
  const rows = await driver.exec(
    `SELECT key, at, topic, from_topic FROM practice_answers
      WHERE lang = ? AND result = 0 AND id IN (SELECT value FROM json_each(?))`,
    [e.lang, ids],
  );
  if (!rows.length) return;
  await driver.exec(
    `DELETE FROM practice_answers
      WHERE lang = ? AND result = 0 AND id IN (SELECT value FROM json_each(?))`,
    [e.lang, ids],
  );
  for (const r of rows) {
    const at = Number(r["at"]);
    facts.push({
      lang: e.lang,
      at,
      takenBack: true,
      lesson: true,
      ...(r["topic"] == null ? {} : { topic: String(r["topic"]) }),
    });
    if (Number(r["from_topic"]) === 1) continue;
    await driver.exec(
      `UPDATE word_evidence SET wrong = max(0, wrong - 1),
          last_correct = CASE WHEN last_at = ?1 THEN 1 ELSE last_correct END,
          last_at = CASE WHEN last_at = ?1 THEN ?2 ELSE last_at END
        WHERE lang = ?3 AND key = ?4`,
      [at, e.at, e.lang, String(r["key"])],
    );
  }
  // The right answer has the time of the first miss, and it replaces the schedule of them all.
  await driver.exec(
    `UPDATE practice_items SET at = ?
      WHERE lang = ? AND key = ? AND skill = ? AND at IN (SELECT value FROM json_each(?))`,
    [e.at, e.lang, e.key, e.skill, JSON.stringify(rows.map((r) => Number(r["at"])))],
  );
}

/** The merged seen ranges of each text, per database, with how many ranges they hold. */
const seenUnions = new WeakMap<
  SqlDriver,
  Map<string, { ranges: [number, number][]; count: number }>
>();

/**
 * The union of a text's `count` seen ranges, before the range being applied. Kept in memory while
 * it holds as many ranges as the table says; else read again from `seen_ranges` (a new start, a
 * rebuild, Mark as not read).
 */
async function mergedSeen(
  driver: SqlDriver,
  textId: string,
  count: number,
  length: number,
): Promise<{ ranges: [number, number][]; count: number }> {
  let byText = seenUnions.get(driver);
  if (!byText) seenUnions.set(driver, (byText = new Map()));
  const kept = byText.get(textId);
  if (kept && kept.count === count) return kept;
  const fresh = { ranges: [] as [number, number][], count };
  if (count > 0) {
    // Every range but the one just inserted (the newest rowid).
    const rows = await driver.exec(
      `SELECT start, "end" FROM seen_ranges WHERE text_id = ?
        AND rowid < (SELECT max(rowid) FROM seen_ranges WHERE text_id = ?)`,
      [textId, textId],
    );
    for (const r of rows)
      addRange(fresh.ranges, { start: Number(r["start"]), end: Number(r["end"]) }, length);
  }
  byText.set(textId, fresh);
  return fresh;
}

const MARK_KNOWN = "ON CONFLICT(lang, key) DO UPDATE SET at = max(at, excluded.at)";

/**
 * The word was marked "I know it" (`known`), or is no longer known by a mark. `markChanges` in
 * today.ts reads the same events from the log, so a new one goes there too.
 */
async function setKnownMark(
  driver: SqlDriver,
  lang: string,
  word: string,
  known: boolean,
  at: number,
): Promise<void> {
  // The word may have been merged into another one that this device did not know of.
  const key = (await wordsNow(driver, lang, word)).get(word) ?? word;
  if (known)
    await driver.exec(`INSERT INTO known_marks (lang, key, at) VALUES (?,?,?) ${MARK_KNOWN}`, [
      lang,
      key,
      at,
    ]);
  else await driver.exec("DELETE FROM known_marks WHERE lang = ? AND key = ?", [lang, key]);
}

/**
 * "I know it" and its undo on Vuurtoren's own cards. Runs before the event changes the cards,
 * while a removed note still has its key and an added card is not held yet.
 * `markChanges` in today.ts lists these events too.
 */
async function applyNativeMarks(driver: SqlDriver, at: number, e: AppEvent): Promise<void> {
  if (e.type === "NativeCardsChanged" && (e.reason === "known" || e.reason === "undo")) {
    const cards = JSON.stringify(e.changes.map((c) => c.cardId));
    const keys = `SELECT n.key FROM native_cards c JOIN native_notes n ON n.id = c.note_id
      WHERE n.key IS NOT NULL AND c.id IN
        (SELECT coalesce((SELECT to_card FROM native_card_moves m
                           WHERE m.lang = c.lang AND m.card = value), value) FROM json_each(?))`;
    if (e.reason === "undo")
      await driver.exec(`DELETE FROM known_marks WHERE lang = ? AND key IN (${keys})`, [
        e.lang,
        cards,
      ]);
    else
      await driver.exec(
        `INSERT INTO known_marks (lang, key, at)
          SELECT ?, k.key, ? FROM (${keys}) k WHERE true ${MARK_KNOWN}`,
        [e.lang, at, cards],
      );
  } else if (e.type === "NativeNotesAdded" && e.origin === "vuurtoren") {
    // Only a word added as known comes with a schedule.
    const keyOf = new Map(e.notes.map((n) => [n.id, n.key]));
    for (const c of e.cards) {
      const key = keyOf.get(c.noteId);
      if (!c.schedule || !key) continue;
      const held = await driver.exec(
        `SELECT 1 AS x FROM native_cards WHERE id = ?1
          UNION ALL SELECT 1 FROM native_card_moves WHERE lang = ?2 AND card = ?1`,
        [c.id, e.lang],
      );
      if (held.length === 0) await setKnownMark(driver, e.lang, key, true, at);
    }
  } else if (e.type === "NativeNotesRemoved") {
    // Merging a word held twice removes one note; the word and its mark stay.
    const ids = JSON.stringify(await removable(driver, e));
    const gone = "(SELECT value FROM json_each(?))";
    await driver.exec(
      `DELETE FROM known_marks WHERE lang = ?
        AND key IN (SELECT key FROM native_notes WHERE id IN ${gone} AND key IS NOT NULL)
        AND key NOT IN (SELECT key FROM native_notes
                         WHERE lang = ? AND id NOT IN ${gone} AND key IS NOT NULL)`,
      [e.lang, ids, e.lang, ids],
    );
    // The Undo of a word added as known, beside a note of another device that is only being learned.
    if (e.was?.some((c) => c.schedule))
      await driver.exec(
        `DELETE FROM known_marks WHERE lang = ?
          AND key IN (SELECT key FROM native_notes WHERE id IN ${gone} AND key IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM native_notes n JOIN native_cards c ON c.note_id = n.id
                           WHERE n.lang = known_marks.lang AND n.key = known_marks.key
                             AND n.id NOT IN ${gone} AND c.schedule IS NOT NULL)`,
        [e.lang, ids, ids],
      );
  }
}

/**
 * The marks of words that went in a merge go to the words that stayed, the newest time of both.
 * A mark does not move over a Learning set after it under another of the word's names.
 */
async function moveMarks(driver: SqlDriver, lang: string): Promise<void> {
  const words = await wordsNow(driver, lang);
  if (!words.size) return;
  const names = JSON.stringify([...words.keys(), ...words.values()]);
  const ofNames = "WHERE lang = ? AND key IN (SELECT value FROM json_each(?))";
  const marks = await driver.exec(`SELECT key, at FROM known_marks ${ofNames}`, [lang, names]);
  if (!marks.length) return;
  const states = await newestStates(driver, lang, words, names);
  const kept = new Map<string, number>();
  for (const r of marks) {
    const key = String(r["key"]);
    const word = words.get(key) ?? key;
    const state = states.get(word);
    let at = Number(r["at"]);
    if (state?.state === "learning") {
      // Setting Learning takes the mark of its own name away, so a mark under that name is newer,
      // whatever the clocks say. It keeps a time after Learning, since its name can change here.
      const { ms } = parseHlc(state.hlc);
      if (key !== state.key && at <= ms) continue;
      at = Math.max(at, ms + 1);
    }
    kept.set(word, Math.max(at, kept.get(word) ?? 0));
  }
  await driver.exec(`DELETE FROM known_marks ${ofNames}`, [lang, names]);
  for (const [word, at] of kept)
    await driver.exec("INSERT INTO known_marks (lang, key, at) VALUES (?,?,?)", [lang, word, at]);
}

/** The newest state of each word merged with others, and the name it was set under. */
async function newestStates(
  driver: SqlDriver,
  lang: string,
  words: ReadonlyMap<string, string>,
  names: string,
): Promise<Map<string, { key: string; state: string; hlc: string }>> {
  const newest = new Map<string, { key: string; state: string; hlc: string }>();
  for (const r of await driver.exec(
    `SELECT key, state, updated_hlc FROM word_overrides
      WHERE lang = ? AND key IN (SELECT value FROM json_each(?))`,
    [lang, names],
  )) {
    const key = String(r["key"]);
    const word = words.get(key) ?? key;
    const hlc = String(r["updated_hlc"]);
    // Ignore under a name that went stays with that name.
    if (r["state"] === "ignored" && word !== key) continue;
    const had = newest.get(word);
    if (!had || compareHlc(had.hlc, hlc) < 0)
      newest.set(word, { key, state: String(r["state"]), hlc });
  }
  return newest;
}

/** Events that can change which word is which (`wordsNow`). */
const CHANGES_WORDS: ReadonlySet<AppEvent["type"]> = new Set([
  "NativeNotesAdded",
  "NativeNotesRemoved",
  "NativeNoteMeaningSet",
  "NativeNotesConverted",
  "NativeCardsMerged",
]);

/** Apply one event to the projection tables. Must run inside a transaction. */
export async function applyEvent(driver: SqlDriver, ctx: EventContext): Promise<void> {
  const facts = new StudyFacts();
  await applyOne(driver, ctx, facts);
  await writeStudyTables(driver, facts);
}

/**
 * A route event of another device is left out when a field of it is broken, or names a level this
 * version does not know. It stays in the log.
 */
function isRouteEvent(e: { lang: unknown; at: unknown }, ...stops: unknown[]): boolean {
  return (
    typeof e.lang === "string" &&
    Number.isFinite(e.at) &&
    stops.every((s) => (STOPS as readonly unknown[]).includes(s))
  );
}

/**
 * Apply one of several events to every table but those of studyTables.ts. What it adds there comes
 * in `facts`, for `writeStudyTables` after the last event.
 */
export async function applyOne(
  driver: SqlDriver,
  ctx: EventContext,
  facts: StudyFacts,
): Promise<void> {
  const e = ctx.event;
  if (!canApply(e.type, ctx.v ?? 1)) return;
  switch (e.type) {
    case "TextImported": {
      const hash = contentHash(e.content);
      // A text emptied by `compact` says how long it was.
      const words = e.content === "" ? (e.words ?? 0) : countWords(e.content);
      const chars = e.content === "" ? (e.chars ?? 0) : e.content.length;
      await keepBefore(driver, e.textId, chars);
      await driver.exec(
        `INSERT INTO texts (id, title, lang, source_kind, source_ref, content, content_hash, word_count, created_at, outline, char_count)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, lang=excluded.lang,
           source_kind=excluded.source_kind, source_ref=excluded.source_ref,
           content=excluded.content, content_hash=excluded.content_hash,
           word_count=excluded.word_count, outline=excluded.outline,
           char_count=excluded.char_count`,
        [
          e.textId,
          e.title,
          e.lang,
          e.source.kind,
          e.source.ref ?? (e.source.kind === "ai" ? e.source.topic : null),
          e.content,
          hash,
          words,
          ctx.createdAt,
          e.outline ? JSON.stringify(e.outline) : null,
          chars,
        ],
      );
      // Tokens and grammar hits computed for different content are stale.
      for (const t of ["text_tokens", "text_grammar", "text_extras"]) {
        await driver.exec(`DELETE FROM ${t} WHERE text_id = ? AND content_hash <> ?`, [
          e.textId,
          hash,
        ]);
      }
      return;
    }
    // Analyses held in the log fill the analysis cache. Vuurtoren writes analyses to the cache
    // directly, never as events (`saveTextAnalysis`).
    case "TextGrammarDetected":
      await writeTextGrammar(driver, e, ctx.createdAt);
      return;
    case "TextAnalyzed":
      await writeTextAnalysis(driver, e, ctx.createdAt);
      return;
    case "TextMetaUpdated":
      await applyTextMeta(driver, ctx.hlc, e.textId, metaPatchFields(e.patch ?? {}));
      return;
    case "TextCoverSet":
      await applyTextMeta(driver, ctx.hlc, e.textId, { cover: e.blobId ?? null });
      return;
    case "TextDeleted":
      await keepDeleted(driver, e.textId);
      for (const t of [
        "texts",
        "text_meta",
        "text_tokens",
        "text_grammar",
        "text_extras",
        "reading_progress",
        "read_pages",
        "reading_place",
        "seen_ranges",
        "text_seen",
        "annotations",
      ]) {
        await driver.exec(`DELETE FROM ${t} WHERE ${t === "texts" ? "id" : "text_id"} = ?`, [
          e.textId,
        ]);
      }
      return;
    case "AnkiSnapshotImported": {
      await driver.exec("DELETE FROM anki_words WHERE lang = ?", [e.lang]);
      await insertMany(
        driver,
        "INSERT OR REPLACE INTO anki_words (lang, key, state, p_known, note_ids, decks, gloss, article, sentence, sentence_translation, last_review)",
        11,
        e.entries.map((a) => [
          e.lang,
          a.key,
          a.state,
          a.pKnown,
          JSON.stringify(a.noteIds),
          JSON.stringify(a.decks),
          a.gloss ?? null,
          a.article ?? null,
          a.sentence ?? null,
          a.sentenceTranslation ?? null,
          a.lastReviewMs ?? null,
        ]),
      );
      await driver.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?,?)", [
        `snapshot:${e.lang}`,
        JSON.stringify({ at: ctx.createdAt, sources: e.sources }),
      ]);
      return;
    }
    case "ExerciseAnswered": {
      await takeOutMisses(driver, e, facts);
      // An older answer names no topic; its kind may still be about one grammar page. A second
      // go in a topic session names none, since it counts for no score.
      const topic = e.topic ?? (e.fromTopic ? null : (topicOfKind(e.kind) ?? null));
      // Every answer, for the Elo replay (a hinted right answer counts half).
      await driver.exec(
        "INSERT OR IGNORE INTO practice_answers (id, lang, key, kind, result, at, point, topic, from_topic, plan_refs) VALUES (?,?,?,?,?,?,?,?,?,?)",
        [
          ctx.id,
          e.lang,
          e.key,
          e.kind,
          e.correct ? (e.grade === "hard" ? 0.5 : 1) : 0,
          e.at,
          e.point ?? null,
          topic,
          e.fromTopic ? 1 : 0,
          Array.isArray(e.planRefs) ? JSON.stringify(e.planRefs) : null,
        ],
      );
      facts.push({
        lang: e.lang,
        at: e.at,
        lesson: true,
        answers: UNGRADED.has(e.kind) ? 0 : 1,
        ...(e.fromTopic ? {} : { key: e.key }),
        ...(topic === null ? {} : { topic }),
      });
      // A grammar-session answer counts for the topic only: no evidence, no schedule.
      // A v1 answer with no state (no writer makes one) feeds only the replay.
      if (e.fromTopic || !e.state) return;
      await addEvidence(driver, e.lang, e.key, answerEvidence("practice", e.correct, e.at));
      // "Use it": the other words of the sentence, as a little evidence; no card moves.
      for (const key of new Set(e.used ?? []))
        await addEvidence(driver, e.lang, key, answerEvidence("used", true, e.at));
      for (const key of new Set(e.misused ?? []))
        await addEvidence(driver, e.lang, key, answerEvidence("used", false, e.at));
      // Keep the newest answer per (key, skill), independent of arrival order.
      await driver.exec(
        `INSERT INTO practice_items (lang, key, skill, state, at, due, last_review, stability)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(lang, key, skill) DO UPDATE SET state = excluded.state, at = excluded.at,
           due = excluded.due, last_review = excluded.last_review, stability = excluded.stability
           WHERE excluded.at >= at`,
        [
          e.lang,
          e.key,
          e.skill,
          JSON.stringify(e.state),
          e.at,
          e.state.due ?? null,
          e.state.lastReview ?? null,
          e.state.stability ?? null,
        ],
      );
      return;
    }
    case "TodayPlanned":
      // A damaged plan would fail every read of its day.
      if (!Array.isArray(e.plan?.steps) || !e.plan.steps.every((x) => Array.isArray(x.items)))
        return;
      // Every plan of a day is kept; which one holds is worked out when read (today.ts).
      await driver.exec(
        "INSERT OR REPLACE INTO today_plans (lang, day, plan, hlc) VALUES (?,?,?,?)",
        [
          e.lang,
          e.day,
          JSON.stringify({ ...e.plan, day: e.day, dayEnd: e.dayEnd } satisfies DayPlan),
          ctx.hlc,
        ],
      );
      return;
    case "RouteMovedOn":
      if (!isRouteEvent(e, e.from, e.to)) return;
      await driver.exec(
        "INSERT OR IGNORE INTO route_moves (id, lang, from_stop, to_stop, at) VALUES (?,?,?,?,?)",
        [ctx.id, e.lang, e.from, e.to, e.at],
      );
      return;
    case "RouteStopReached":
      if (!isRouteEvent(e, e.stop)) return;
      await driver.exec(
        `INSERT INTO route_reached (lang, stop, at) VALUES (?,?,?)
         ON CONFLICT(lang, stop) DO UPDATE SET at = excluded.at WHERE excluded.at < at`,
        [e.lang, e.stop, e.at],
      );
      return;
    case "RouteStopSheetSeen":
      if (!isRouteEvent(e, e.stop)) return;
      await driver.exec("INSERT OR IGNORE INTO route_sheets (lang, stop) VALUES (?,?)", [
        e.lang,
        e.stop,
      ]);
      return;
    case "WordStateSet":
      await setOverride(driver, ctx.hlc, e.lang, e.key, e.state, false);
      await setKnownMark(driver, e.lang, e.key, e.state === "known", ctx.createdAt);
      return;
    case "MarkedKnownInAnki":
      await setOverride(driver, ctx.hlc, e.lang, e.key, "known", true);
      await setKnownMark(driver, e.lang, e.key, true, ctx.createdAt);
      return;
    case "WordStateCleared":
      // A tombstone (empty state) rather than a DELETE, so last-write-wins still holds when
      // events arrive out of order.
      await setOverride(driver, ctx.hlc, e.lang, e.key, "", false);
      await setKnownMark(driver, e.lang, e.key, false, ctx.createdAt);
      return;
    case "CardsPrioritized":
      await driver.exec("INSERT OR REPLACE INTO prioritized (lang, key, note_id) VALUES (?,?,?)", [
        e.lang,
        e.key,
        e.noteId,
      ]);
      return;
    case "WordLookedUp":
      await driver.exec(
        `INSERT INTO word_lookups (lang, key, count, last_at) VALUES (?,?,1,?)
         ON CONFLICT(lang, key) DO UPDATE SET count = count + 1,
           last_at = max(last_at, excluded.last_at)`,
        [e.lang, e.key, ctx.createdAt],
      );
      return;
    case "ClozeAnswered":
      await addEvidence(driver, e.lang, e.key, answerEvidence("cloze", e.correct, e.at, e.hinted));
      facts.push({ lang: e.lang, at: e.at });
      return;
    case "NoteAddedToAnki":
      await driver.exec(
        "INSERT OR REPLACE INTO notes_added (lang, key, note_id, deck) VALUES (?,?,?,?)",
        [e.lang, e.key, e.noteId, e.deck],
      );
      return;
    case "ReadingProgress": {
      // Progress for a deleted/unknown text is dropped (keeps replays free of orphans).
      // Read before the delete was known, it still counts for its day.
      const rows = await driver.exec("SELECT lang FROM texts WHERE id = ?", [e.textId]);
      if (rows.length === 0) {
        const lang = e.unseen ? null : await deletedLang(driver, e.textId);
        if (lang !== null) facts.push({ lang, at: ctx.createdAt, pages: 1 });
        return;
      }
      // The event records the segment that was just finished; the projection stores the NEXT
      // segment to read (finished + 1), so resuming never re-reads a finished segment. A text
      // is finished when last_segment >= its segment count (the UI clamps to the last one).
      // The furthest finished segment wins: reading an earlier page again (Read again, or another
      // device that was offline) never makes later pages unread. Same result in any order.
      // `legacy_segment`: the same, from apps that do not record seen ranges. Those pages still
      // finish a text (a text read to the end before seen ranges stays finished); the others not.
      await driver.exec(
        `INSERT INTO reading_progress (text_id, last_segment, updated, legacy_segment, ranged)
          VALUES (?,?,?,?,?)
          ON CONFLICT(text_id) DO UPDATE SET
            last_segment = max(last_segment, excluded.last_segment),
            updated = max(updated, excluded.updated),
            legacy_segment = max(legacy_segment, excluded.legacy_segment),
            ranged = max(ranged, excluded.ranged)`,
        [
          e.textId,
          e.segment + 1,
          ctx.createdAt,
          e.rangesRecorded ? 0 : e.segment + 1,
          e.rangesRecorded ? 1 : 0,
        ],
      );
      // A page counts as read once it is recorded as seen, also after it was passed unseen.
      if (!e.unseen) {
        await driver.exec("INSERT OR IGNORE INTO read_pages (text_id, segment) VALUES (?,?)", [
          e.textId,
          e.segment,
        ]);
        facts.push({ lang: String(rows[0]!["lang"]), at: ctx.createdAt, pages: 1 });
      }
      return;
    }
    case "TextRangeSeen": {
      const rows = await driver.exec("SELECT char_count, lang FROM texts WHERE id = ?", [e.textId]);
      if (rows.length === 0) {
        const lang = await keepLate(driver, e);
        if (lang !== null) facts.push({ lang, at: e.at });
        return;
      }
      facts.push({ lang: String(rows[0]!["lang"]), at: e.at });
      await driver.exec('INSERT INTO seen_ranges (text_id, start, "end", at) VALUES (?,?,?,?)', [
        e.textId,
        e.start,
        e.end,
        e.at,
      ]);
      // The union so far is kept merged in memory (`mergedSeen`), so a range costs one insert,
      // not a recount. Finished at the range that first brought the union to 90%, by `at`: the
      // same on every device. In time order (the usual case, and a rebuild) that is this range;
      // once finished, a later range keeps it. A range seen earlier that comes in late counts
      // again from the start, which can only move the finish earlier.
      const length = Number(rows[0]!["char_count"]);
      const old = (
        await driver.exec("SELECT ranges, finished_at, max_at FROM text_seen WHERE text_id = ?", [
          e.textId,
        ])
      )[0];
      const count = old ? Number(old["ranges"]) : 0;
      const merged = await mergedSeen(driver, e.textId, count, length);
      addRange(merged.ranges, e, length);
      merged.count = count + 1;
      const covered = merged.ranges.reduce((n, [s, t]) => n + t - s, 0);
      const share = length > 0 ? covered / length : 0;
      const was = old?.["finished_at"] == null ? null : Number(old["finished_at"]);
      const maxAt = old ? Number(old["max_at"]) : -Infinity;
      let finished: number | null;
      if (was !== null && e.at >= was) finished = was;
      else if (e.at >= maxAt) finished = share >= FINISH_SHARE ? e.at : null;
      else {
        const ranges = (
          await driver.exec('SELECT start, "end", at FROM seen_ranges WHERE text_id = ?', [
            e.textId,
          ])
        ).map((r) => ({ start: Number(r["start"]), end: Number(r["end"]), at: Number(r["at"]) }));
        finished = finishedAt(ranges, length);
      }
      await driver.exec(
        `INSERT OR REPLACE INTO text_seen (text_id, share, finished_at, ranges, max_at)
          VALUES (?,?,?,?,?)`,
        [e.textId, share, finished, count + 1, Math.max(maxAt, e.at)],
      );
      return;
    }
    case "ReadingPlace": {
      const rows = await driver.exec("SELECT 1 AS x FROM texts WHERE id = ?", [e.textId]);
      if (rows.length === 0) return;
      await driver.exec(
        "INSERT OR REPLACE INTO reading_place (text_id, segment, char, updated) VALUES (?,?,?,?)",
        [e.textId, e.segment, e.char, ctx.createdAt],
      );
      return;
    }
    case "ReadingReset":
      await keepReset(driver, e.textId);
      // Unread again: later pages read raise it as usual. (Applied in log order on a rebuild.)
      await driver.exec("DELETE FROM reading_progress WHERE text_id = ?", [e.textId]);
      await driver.exec("DELETE FROM read_pages WHERE text_id = ?", [e.textId]);
      await driver.exec("DELETE FROM reading_place WHERE text_id = ?", [e.textId]);
      await driver.exec("DELETE FROM seen_ranges WHERE text_id = ?", [e.textId]);
      await driver.exec("DELETE FROM text_seen WHERE text_id = ?", [e.textId]);
      return;
    case "StaircaseUpdated":
      await driver.exec("INSERT OR REPLACE INTO staircase (lang, state) VALUES (?,?)", [
        e.lang,
        JSON.stringify(e.state satisfies StaircaseState),
      ]);
      return;
    case "SentencesGenerated":
    case "WordSuggested":
    case "WordSuggestionDismissed":
    case "ShelfCreated":
    case "ShelfRenamed":
    case "ShelfDeleted":
    case "ShelfTextAdded":
    case "ShelfTextRemoved":
    case "UnitExercisesGenerated":
      // Read straight from the event log (see generated.ts, suggested.ts, course.ts): no table.
      return;
    // Attempts and conversations are read straight from the event log (see exam.ts and
    // conversations.ts). Only the last activity is kept here.
    case "ExamAttempt":
      facts.push({ lang: e.lang, at: e.at, answers: e.total });
      return;
    case "ConversationStarted":
      await driver.exec("INSERT OR REPLACE INTO talk_langs (conversation_id, lang) VALUES (?,?)", [
        e.conversationId,
        e.lang,
      ]);
      return;
    case "MessageAdded": {
      if (e.role !== "user") return;
      const rows = await driver.exec("SELECT lang FROM talk_langs WHERE conversation_id = ?", [
        e.conversationId,
      ]);
      if (rows[0]) facts.push({ lang: String(rows[0]["lang"]), at: ctx.createdAt });
      return;
    }
    case "SettingChanged":
      await driver.exec("INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)", [
        e.key,
        JSON.stringify(e.value ?? null),
      ]);
      // The start day: the earliest one written holds, not the last (spec S29b).
      if (e.key.startsWith("start:") && typeof e.value === "number") {
        await driver.exec(
          `INSERT INTO start_days (lang, day) VALUES (?,?)
           ON CONFLICT(lang) DO UPDATE SET day = excluded.day WHERE excluded.day < day`,
          [e.key.slice("start:".length), e.value],
        );
      }
      return;
    case "LanguageProfileSet": {
      // Last write wins by HLC, independent of arrival order.
      const rows = await driver.exec("SELECT updated_hlc FROM language_profiles WHERE lang = ?", [
        e.profile.lang,
      ]);
      const prev = rows[0]?.["updated_hlc"];
      if (typeof prev === "string" && compareHlc(prev, ctx.hlc) >= 0) return;
      await driver.exec(
        "INSERT OR REPLACE INTO language_profiles (lang, profile, updated_hlc) VALUES (?,?,?)",
        [e.profile.lang, JSON.stringify(e.profile), ctx.hlc],
      );
      return;
    }
    case "CourseImported":
    case "CourseDeleted":
    case "UnitDefined":
    case "UnitEdited":
    case "BlocksExtracted":
    case "BookExerciseExtracted":
    case "BookExerciseEdited":
    case "UnitWordsSet":
      await applyCourseEvent(driver, ctx.createdAt, e);
      return;
    case "BookExerciseAnswered": {
      await applyCourseEvent(driver, ctx.createdAt, e);
      const lang = e.lang ?? (await courseLang(driver, e.courseId));
      if (lang) facts.push({ lang, at: e.at, answers: 1 });
      if (e.lang) {
        for (const key of new Set(e.keys ?? [])) {
          await addEvidence(driver, e.lang, key, answerEvidence("book", e.correct, e.at));
        }
      }
      return;
    }
    case "NativeNotesAdded":
    case "NativeNotesRemoved":
    case "NativeNotesFilled":
    case "NativeNotesRevised":
    case "NativeNoteMeaningSet":
    case "NativeNotesConverted":
    case "NativeCardsMerged":
    case "NativeReviewsAdded":
    case "NativeDeckOptionsSet":
    case "CardReviewed":
    case "CardReviewUndone":
    case "NativeCardsChanged":
    case "FsrsParamsSet": {
      if (CHANGES_WORDS.has(e.type)) await facts.wordsBefore(driver, e.lang);
      if (e.type === "NativeCardsChanged") await noteChanges(driver, e, ctx.id);
      const { event, left, knownAt } = await undoBesideOthers(driver, e, ctx);
      await applyNativeMarks(driver, ctx.createdAt, event);
      if (knownAt !== undefined && event.type === "NativeCardsChanged")
        await applyNativeMarks(driver, knownAt, { ...event, reason: "known" });
      if (left) await driver.exec("INSERT OR IGNORE INTO undos_left (id) VALUES (?)", [ctx.id]);
      const review = await applyNativeEvent(driver, ctx, event);
      if (e.type === "CardReviewed") facts.push({ lang: e.lang, at: e.at });
      if (review) facts.push(review);
      if (e.type === "NativeCardsMerged") await moveMarks(driver, e.lang);
      return;
    }
    // Applied in HLC order (an older event arriving replays the log), so plain writes give the
    // last write per annotation.
    case "AnnotationAdded": {
      const rows = await driver.exec("SELECT 1 AS x FROM texts WHERE id = ?", [e.textId]);
      if (rows.length === 0) return;
      await driver.exec(
        `INSERT OR REPLACE INTO annotations
           (ann_id, text_id, kind, start, "end", segment, quote, color, note, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [
          e.annId,
          e.textId,
          e.kind,
          e.start,
          e.end,
          e.segment,
          e.quote,
          e.color ?? null,
          e.note || null,
          ctx.createdAt,
        ],
      );
      return;
    }
    case "AnnotationNoteSet":
      await driver.exec("UPDATE annotations SET note = ? WHERE ann_id = ?", [
        e.note || null,
        e.annId,
      ]);
      return;
    case "AnnotationColorSet":
      await driver.exec("UPDATE annotations SET color = ? WHERE ann_id = ?", [e.color, e.annId]);
      return;
    case "AnnotationRemoved":
      await driver.exec("DELETE FROM annotations WHERE ann_id = ?", [e.annId]);
      return;
    default: {
      // An event written by a newer app version (or a future sync peer). It stays in the log
      // untouched and is skipped here, so an older app can still open the database instead of
      // failing the whole rebuild.
      const unknown: never = e;
      console.warn(
        `[vuurtoren-db] skipping unknown event type ${(unknown as { type?: unknown }).type}`,
      );
      return;
    }
  }
}

/** Raw per-word facts gathered from the projection tables. */
export interface WordFacts {
  anki?: AnkiWordEntry & Pick<WordInfo, "sentenceHighlight">;
  override?: WordState;
  lookups: number;
  /** When the word was last tapped (ms), 0 if never or before this was recorded. */
  lastLookupAt?: number;
  note?: { noteId: number; deck: string };
  /** Note whose card(s) "Learn next" moved to the front. */
  prioritizedNoteId?: number;
  /** The override was set by "Mark known" (written to Anki too). */
  markedKnownInAnki?: boolean;
  /** Answers given in Vuurtoren. */
  evidence?: AppEvidence;
}

/**
 * Effective word info, or null if nothing is known about the word.
 *
 * Precedence: manual override > Anki snapshot > app-created or prioritised note ("learning", 0.2) >
 * looked-up only ("seen", 0.1).
 * - known: pKnown = max(anki pKnown, 0.95); ignored: 1; unknown: 0; seen: 0.1
 * - learning: keep the Anki pKnown if Anki also says "learning", otherwise 0.3
 *
 * App evidence (`withAppEvidence`) is overlaid on everything below a manual override:
 * it can raise pKnown and turn an unknown / seen / absent word into "learning" ("Learning (in
 * Vuurtoren)"), but never touches known or ignored words and never makes a word known.
 * `nowMs` only affects how much old evidence has faded.
 */
export function composeWord(
  key: string,
  f: WordFacts,
  nowMs: number = Date.now(),
): WordInfo | null {
  const { anki, override, note, lookups } = f;
  const prioritized = f.prioritizedNoteId !== undefined;
  // Anki changes the app caused (added note, moved card) that its snapshot cannot show yet.
  const pending = note !== undefined || prioritized;
  let state: WordState;
  let pKnown: number;
  let source: "anki" | "app";
  if (override) {
    source = "app";
    state = override;
    switch (override) {
      case "known":
        pKnown = Math.max(anki?.pKnown ?? 0, MARKED_KNOWN_P_KNOWN);
        break;
      case "ignored":
        pKnown = 1;
        break;
      case "learning":
        pKnown = anki?.state === "learning" ? anki.pKnown : MARKED_LEARNING_P_KNOWN;
        break;
      case "seen":
        pKnown = SEEN_P_KNOWN;
        break;
      default:
        pKnown = 0;
    }
  } else if (anki && !(pending && anki.state === "unknown")) {
    // (A note added or prioritised from the app stays "learning" until Anki has real evidence:
    // the next snapshot still lists the card as new, which must not demote the word.)
    source = "anki";
    state = anki.state;
    pKnown = anki.pKnown;
  } else if (pending) {
    source = "app";
    state = "learning";
    pKnown = NOTE_ADDED_P_KNOWN;
  } else if (lookups > 0) {
    source = "app";
    state = "seen";
    pKnown = SEEN_P_KNOWN;
  } else if (f.evidence) {
    source = "app";
    state = "unknown";
    pKnown = 0;
  } else {
    return null;
  }
  let appLearning = false;
  if (f.evidence && !override) {
    // A word that only has evidence starts from "nothing known" (withAppEvidence makes it seen).
    const base = source === "app" && state === "unknown" ? undefined : { state, pKnown };
    const r = withAppEvidence(base, f.evidence, nowMs);
    state = r.state;
    pKnown = r.pKnown;
    appLearning = r.appLearning;
  }
  const decks = [...(anki?.decks ?? [])];
  if (note && !decks.includes(note.deck)) decks.push(note.deck);
  const info: WordInfo = { key, state, pKnown, source, decks, lookups, noteIds: [] };
  if (f.lastLookupAt) info.lastLookupAt = f.lastLookupAt;
  if (anki?.lastReviewMs) info.ankiLastReview = anki.lastReviewMs;
  if (anki?.gloss) info.gloss = anki.gloss;
  if (anki?.article) info.article = anki.article;
  if (anki?.sentence) info.sentence = anki.sentence;
  if (anki?.sentenceTranslation) info.sentenceTranslation = anki.sentenceTranslation;
  if (anki?.sentenceHighlight) info.sentenceHighlight = anki.sentenceHighlight;
  if (note) info.addedNoteId = note.noteId;
  const noteIds = [...(anki?.noteIds ?? [])];
  for (const id of [note?.noteId, f.prioritizedNoteId]) {
    if (id !== undefined && !noteIds.includes(id)) noteIds.push(id);
  }
  info.noteIds = noteIds;
  if (prioritized) info.prioritized = true;
  if (override) {
    info.overridden = true;
    if (override === "known" && f.markedKnownInAnki) info.markedKnownInAnki = true;
  }
  if (f.evidence) {
    const { correct, wrong, lastAt } = f.evidence;
    info.evidence = { correct, wrong, lastAt };
  }
  if (appLearning) info.appLearning = true;
  return info;
}
