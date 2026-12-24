/**
 * Schema and versioned migrations (tracked with `PRAGMA user_version`).
 * `events` is the append-only source of truth; every other table is a rebuildable projection,
 * except `blobs` and the per-device text analysis cache (`text_tokens`, `text_grammar`,
 * `text_extras`).
 */
import type { SqlDriver } from "./types.js";

const PRACTICE_ITEMS_DUE = `CREATE INDEX practice_items_due
       ON practice_items (lang, key, skill, due, last_review, stability)`;

/** What was read in texts that are deleted or marked as not read (counted.ts). */
const COUNTED = [
  `CREATE TABLE counted_texts (
       text_id TEXT PRIMARY KEY,
       lang TEXT NOT NULL,
       level TEXT,
       source_ref TEXT,
       words INTEGER NOT NULL,
       chars INTEGER NOT NULL
     )`,
  `CREATE TABLE counted_ranges (
       text_id TEXT NOT NULL,
       lang TEXT NOT NULL,
       start INTEGER NOT NULL,
       "end" INTEGER NOT NULL,
       at INTEGER NOT NULL,
       words INTEGER NOT NULL,
       chars INTEGER NOT NULL,
       goal INTEGER NOT NULL
     )`,
  `CREATE INDEX counted_ranges_text ON counted_ranges (text_id)`,
];

/** Each migration is a list of single statements; index + 1 is the schema version it produces. */
export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE meta (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL
     )`,
    `CREATE TABLE events (
       id TEXT PRIMARY KEY,
       device_id TEXT NOT NULL,
       hlc TEXT NOT NULL,
       type TEXT NOT NULL,
       payload TEXT NOT NULL CHECK (json_valid(payload)),
       created_at INTEGER NOT NULL
     )`,
    `CREATE INDEX events_hlc ON events (hlc)`,
    // Append-only: the log can never be edited in place.
    `CREATE TRIGGER events_no_update BEFORE UPDATE ON events
       BEGIN SELECT RAISE(ABORT, 'events is append-only'); END`,
    `CREATE TABLE texts (
       id TEXT PRIMARY KEY,
       title TEXT NOT NULL,
       lang TEXT NOT NULL,
       source_kind TEXT NOT NULL,
       source_ref TEXT,
       content TEXT NOT NULL,
       content_hash TEXT NOT NULL,
       word_count INTEGER NOT NULL,
       created_at INTEGER NOT NULL
     )`,
    `CREATE TABLE text_tokens (
       text_id TEXT PRIMARY KEY,
       content_hash TEXT NOT NULL,
       tokens TEXT NOT NULL
     )`,
    `CREATE TABLE anki_words (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       state TEXT NOT NULL,
       p_known REAL NOT NULL,
       note_ids TEXT NOT NULL,
       decks TEXT NOT NULL,
       gloss TEXT,
       article TEXT,
       PRIMARY KEY (lang, key)
     )`,
    `CREATE TABLE word_overrides (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       state TEXT NOT NULL,
       updated_hlc TEXT NOT NULL,
       PRIMARY KEY (lang, key)
     )`,
    `CREATE TABLE word_lookups (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       count INTEGER NOT NULL,
       PRIMARY KEY (lang, key)
     )`,
    `CREATE TABLE notes_added (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       note_id INTEGER NOT NULL,
       deck TEXT NOT NULL,
       PRIMARY KEY (lang, key)
     )`,
    `CREATE TABLE reading_progress (
       text_id TEXT PRIMARY KEY,
       last_segment INTEGER NOT NULL,
       updated INTEGER NOT NULL
     )`,
    `CREATE TABLE staircase (
       lang TEXT PRIMARY KEY,
       state TEXT NOT NULL
     )`,
    `CREATE TABLE settings (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL
     )`,
  ],
  [
    `ALTER TABLE word_overrides ADD COLUMN marked_anki INTEGER NOT NULL DEFAULT 0`,
    `CREATE TABLE prioritized (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       note_id INTEGER NOT NULL,
       PRIMARY KEY (lang, key)
     )`,
  ],
  [
    `ALTER TABLE anki_words ADD COLUMN sentence TEXT`,
    `ALTER TABLE anki_words ADD COLUMN sentence_translation TEXT`,
    `CREATE TABLE practice_items (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       skill TEXT NOT NULL,
       state TEXT NOT NULL,
       at INTEGER NOT NULL,
       PRIMARY KEY (lang, key, skill)
     )`,
  ],
  [
    `CREATE TABLE courses (
       id TEXT PRIMARY KEY,
       data TEXT NOT NULL,
       created_at INTEGER NOT NULL
     )`,
    `CREATE TABLE course_units (
       course_id TEXT NOT NULL,
       n INTEGER NOT NULL,
       data TEXT NOT NULL,
       PRIMARY KEY (course_id, n)
     )`,
    `CREATE TABLE course_blocks (
       course_id TEXT NOT NULL,
       idx INTEGER NOT NULL,
       page INTEGER NOT NULL,
       data TEXT NOT NULL,
       PRIMARY KEY (course_id, idx)
     )`,
    `CREATE TABLE book_exercises (
       course_id TEXT NOT NULL,
       unit_n INTEGER NOT NULL,
       number INTEGER NOT NULL,
       idx INTEGER NOT NULL,
       data TEXT NOT NULL,
       PRIMARY KEY (course_id, unit_n, number)
     )`,
    `CREATE TABLE unit_words (
       course_id TEXT NOT NULL,
       unit_n INTEGER NOT NULL,
       idx INTEGER NOT NULL,
       data TEXT NOT NULL,
       PRIMARY KEY (course_id, unit_n, idx)
     )`,
    `CREATE TABLE book_answers (
       course_id TEXT NOT NULL,
       unit_n INTEGER NOT NULL,
       number INTEGER NOT NULL,
       item INTEGER NOT NULL,
       answer TEXT NOT NULL,
       correct INTEGER NOT NULL,
       at INTEGER NOT NULL,
       PRIMARY KEY (course_id, unit_n, number, item)
     )`,
  ],
  [
    `CREATE TABLE text_grammar (
       text_id TEXT PRIMARY KEY,
       content_hash TEXT NOT NULL,
       version INTEGER NOT NULL,
       hits TEXT NOT NULL
     )`,
  ],
  [
    `CREATE TABLE language_profiles (
       lang TEXT PRIMARY KEY,
       profile TEXT NOT NULL,
       updated_hlc TEXT NOT NULL
     )`,
  ],
  [
    // App evidence per word: additive sums, so independent of event order.
    `CREATE TABLE word_evidence (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       correct REAL NOT NULL,
       wrong REAL NOT NULL,
       last_at INTEGER NOT NULL,
       last_correct INTEGER NOT NULL,
       PRIMARY KEY (lang, key)
     )`,
  ],
  [
    // Learner-edited text details and cover (TextMetaUpdated / TextCoverSet), LWW per field.
    `CREATE TABLE text_meta (
       text_id TEXT PRIMARY KEY,
       title TEXT,
       author TEXT,
       note TEXT,
       level TEXT,
       cover TEXT,
       hlcs TEXT NOT NULL
     )`,
    // Cover images, content-addressed. Not a projection: rebuild keeps them; backups carry them.
    `CREATE TABLE blobs (
       id TEXT PRIMARY KEY,
       type TEXT NOT NULL,
       bytes BLOB NOT NULL,
       created_at INTEGER NOT NULL
     )`,
  ],
  [
    // Analyzer version of the stored tokens: texts re-analyse when it changes.
    `ALTER TABLE text_tokens ADD COLUMN analyzer_version TEXT`,
  ],
  [
    // Native mode: the cards Vuurtoren holds itself.
    `CREATE TABLE native_notetypes (
       id TEXT PRIMARY KEY,
       data TEXT NOT NULL
     )`,
    `CREATE TABLE native_decks (
       lang TEXT NOT NULL,
       name TEXT NOT NULL,
       options TEXT NOT NULL,
       updated_hlc TEXT,
       PRIMARY KEY (lang, name)
     )`,
    `CREATE TABLE native_notes (
       id INTEGER PRIMARY KEY,
       lang TEXT NOT NULL,
       notetype_id TEXT NOT NULL,
       data TEXT NOT NULL,
       key TEXT,
       origin TEXT NOT NULL,
       created_at INTEGER NOT NULL
     )`,
    `CREATE INDEX native_notes_lang ON native_notes (lang, key)`,
    `CREATE TABLE native_cards (
       id INTEGER PRIMARY KEY,
       lang TEXT NOT NULL,
       note_id INTEGER NOT NULL,
       ord INTEGER NOT NULL,
       deck TEXT NOT NULL,
       schedule TEXT,
       due INTEGER,
       suspended INTEGER NOT NULL DEFAULT 0,
       position REAL NOT NULL
     )`,
    `CREATE INDEX native_cards_note ON native_cards (note_id)`,
    `CREATE INDEX native_cards_due ON native_cards (lang, due)`,
    `CREATE TABLE native_reviews (
       id TEXT PRIMARY KEY,
       lang TEXT NOT NULL,
       card_id INTEGER NOT NULL,
       at INTEGER NOT NULL,
       rating INTEGER NOT NULL,
       kind TEXT NOT NULL,
       duration_ms INTEGER NOT NULL,
       source TEXT NOT NULL,
       previous TEXT
     )`,
    `CREATE INDEX native_reviews_card ON native_reviews (card_id, at)`,
    `CREATE INDEX native_reviews_lang ON native_reviews (lang, at)`,
    `CREATE TABLE native_media (
       lang TEXT NOT NULL,
       name TEXT NOT NULL,
       blob_id TEXT NOT NULL,
       PRIMARY KEY (lang, name)
     )`,
    `CREATE TABLE fsrs_params (
       lang TEXT PRIMARY KEY,
       data TEXT NOT NULL
     )`,
  ],
  [
    // Sync: the version of each event's payload (an older app keeps newer events unapplied).
    `ALTER TABLE events ADD COLUMN v INTEGER NOT NULL DEFAULT 1`,
    `CREATE INDEX events_device ON events (device_id, id)`,
  ],
  [
    // Text analyses are a local cache, not projections: when the stored tokens were made
    // (a replayed old TextAnalyzed event never overwrites a newer analysis).
    `ALTER TABLE text_tokens ADD COLUMN analyzed_at INTEGER NOT NULL DEFAULT 0`,
  ],
  [
    // Per text, what a language server says about each sentence (its English, word pairs, a
    // word's English in context), so a device without one can read with every help. Part of
    // the analysis cache: kept by rebuilds, travels as a text bundle (sync/engine.ts).
    `CREATE TABLE text_extras (
       text_id TEXT PRIMARY KEY,
       content_hash TEXT NOT NULL,
       analyzer_version TEXT,
       made_at INTEGER NOT NULL,
       data TEXT NOT NULL
     )`,
  ],
  [
    // Practice lessons (algorithms.md 5.7): when a word was last tapped, and every practice
    // answer in order, so the Elo model can be replayed without reading the whole log.
    `ALTER TABLE word_lookups ADD COLUMN last_at INTEGER NOT NULL DEFAULT 0`,
    `CREATE TABLE practice_answers (
       id TEXT PRIMARY KEY,
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       kind TEXT NOT NULL,
       result REAL NOT NULL,
       at INTEGER NOT NULL
     )`,
    `CREATE INDEX practice_answers_lang ON practice_answers (lang, at)`,
  ],
  [
    // The newest Anki review per word as of the sync (Practice leaves today's out, 5.7.2).
    `ALTER TABLE anki_words ADD COLUMN last_review INTEGER`,
  ],
  [
    // The reader's place inside a page: the first word on the screen (ReadingPlace).
    `CREATE TABLE reading_place (
       text_id TEXT PRIMARY KEY,
       segment INTEGER NOT NULL,
       char INTEGER NOT NULL,
       updated INTEGER NOT NULL
     )`,
  ],
  [
    // "Use it" (practice step 6): the grammar point the AI saw missed in your sentence. Older
    // answers have none and count as before.
    `ALTER TABLE practice_answers ADD COLUMN point TEXT`,
  ],
  [
    // Where a text came from (TextMetaUpdated credit): a news text's date and reports.
    `ALTER TABLE text_meta ADD COLUMN credit TEXT`,
  ],
  [
    // Headings of an imported text as JSON (TextImported outline); NULL: none recorded.
    `ALTER TABLE texts ADD COLUMN outline TEXT`,
  ],
  [
    // Highlights, notes and bookmarks in a text (Annotation events). Offsets are UTF-16 units.
    `CREATE TABLE annotations (
       ann_id TEXT PRIMARY KEY,
       text_id TEXT NOT NULL,
       kind TEXT NOT NULL,
       start INTEGER NOT NULL,
       "end" INTEGER NOT NULL,
       segment INTEGER NOT NULL,
       quote TEXT NOT NULL,
       color TEXT,
       note TEXT,
       created_at INTEGER NOT NULL
     )`,
    `CREATE INDEX annotations_text ON annotations (text_id, start)`,
  ],
  [
    // What counts as read (TextRangeSeen): the ranges seen for 2 s, the share of a text's
    // characters they cover (UTF-16 units, `char_count`) and when it first reached 90%.
    // `legacy_segment`: the pages of apps without seen ranges, which still finish a text the old
    // way; `ranged`: pages came from an app that records ranges.
    `ALTER TABLE texts ADD COLUMN char_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE reading_progress ADD COLUMN legacy_segment INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE reading_progress ADD COLUMN ranged INTEGER NOT NULL DEFAULT 0`,
    `CREATE TABLE seen_ranges (
       text_id TEXT NOT NULL,
       start INTEGER NOT NULL,
       "end" INTEGER NOT NULL,
       at INTEGER NOT NULL
     )`,
    `CREATE INDEX seen_ranges_text ON seen_ranges (text_id, at)`,
    `CREATE TABLE text_seen (
       text_id TEXT PRIMARY KEY,
       share REAL NOT NULL,
       finished_at INTEGER,
       ranges INTEGER NOT NULL,
       max_at INTEGER NOT NULL
     )`,
  ],
  [
    // The pages of a text counted as read (ReadingProgress not passed unseen), so a page passed
    // unseen and read later counts then.
    `CREATE TABLE read_pages (
       text_id TEXT NOT NULL,
       segment INTEGER NOT NULL,
       PRIMARY KEY (text_id, segment)
     )`,
  ],
  [
    // Grammar topic answers (ExerciseAnswered v2): the page an answer was about, and whether it
    // came from a topic session. Older answers came from word practice.
    `ALTER TABLE practice_answers ADD COLUMN topic TEXT`,
    `ALTER TABLE practice_answers ADD COLUMN from_topic INTEGER NOT NULL DEFAULT 0`,
  ],
  [
    // Today (TodayPlanned): every plan made for a day, and the refs of the plan an answer stands
    // for (a JSON array).
    `CREATE TABLE today_plans (
       lang TEXT NOT NULL,
       day INTEGER NOT NULL,
       plan TEXT NOT NULL,
       hlc TEXT NOT NULL,
       PRIMARY KEY (lang, day, hlc)
     )`,
    `ALTER TABLE practice_answers ADD COLUMN plan_refs TEXT`,
    // Words marked "I know it", with the time of the newest mark.
    `CREATE TABLE known_marks (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       at INTEGER NOT NULL,
       PRIMARY KEY (lang, key)
     )`,
    // The last activity in every quarter of an hour, per language, so that the last one before a
    // study day can be read in any time zone. A table of its own, since a deleted text takes its
    // seen ranges with it. `talk_langs` gives a Talk message its language.
    `CREATE TABLE last_active (
       lang TEXT NOT NULL,
       quarter INTEGER NOT NULL,
       at INTEGER NOT NULL,
       PRIMARY KEY (lang, quarter)
     )`,
    `CREATE TABLE talk_langs (
       conversation_id TEXT PRIMARY KEY,
       lang TEXT NOT NULL
     )`,
    // The next study day of the device that gave the answer, empty for answers from before 0.5.0.
    `ALTER TABLE native_reviews ADD COLUMN not_before INTEGER`,
    // The study day of the first 0.5.0 open per language (SettingChanged `start:<lang>`).
    `CREATE TABLE start_days (
       lang TEXT PRIMARY KEY,
       day INTEGER NOT NULL
     )`,
  ],
  [
    // Notes and cards that were merged into others (NativeCardsMerged), each with the one that
    // stayed, so that later events about them reach it.
    `CREATE TABLE native_note_moves (
       lang TEXT NOT NULL,
       note INTEGER NOT NULL,
       to_note INTEGER NOT NULL,
       -- The word of the note that went, for what is kept by word (exercises, marks, the day's plan).
       key TEXT,
       PRIMARY KEY (lang, note)
     )`,
    `CREATE INDEX native_note_moves_key ON native_note_moves (lang, key)`,
    `CREATE INDEX native_note_moves_to ON native_note_moves (lang, to_note)`,
    `CREATE TABLE native_card_moves (
       lang TEXT NOT NULL,
       card INTEGER NOT NULL,
       to_card INTEGER NOT NULL,
       PRIMARY KEY (lang, card)
     )`,
    `CREATE INDEX native_card_moves_to ON native_card_moves (lang, to_card)`,
    // The English to Dutch setting put the card on hold, so the setting may take it off again. A
    // card suspended in Anki has 0.
    `ALTER TABLE native_cards ADD COLUMN held INTEGER NOT NULL DEFAULT 0`,
    // The cards that became this one, when their answers do not tell all of it (JSON, JoinedPart in
    // cards-merge.ts): an Undo of an answer from before the merge starts from them.
    `ALTER TABLE native_cards ADD COLUMN joined TEXT`,
    // When the card was last made new again ("Learn it again"): answers from before that do not
    // count, also when an import brings them later.
    `ALTER TABLE native_cards ADD COLUMN again_at INTEGER`,
    // Whether Anki had the card on hold at the last import, and what was done with it here since
    // (JSON, InAnki in cards-hold.ts).
    `ALTER TABLE native_cards ADD COLUMN in_anki TEXT`,
  ],
  [
    // What Today reads instead of every answer (studyTables.ts): the study days a word was right on
    // at a rung, with the time it had enough of them, the score of a grammar topic, and what each
    // study day held. `ms` and `items` are the answer times and items of its lessons, for the pace.
    `CREATE TABLE word_rung (
       lang TEXT NOT NULL,
       key TEXT NOT NULL,
       rung INTEGER NOT NULL,
       right_days INTEGER NOT NULL,
       last_day INTEGER NOT NULL,
       reached_at INTEGER,
       PRIMARY KEY (lang, key, rung)
     )`,
    `CREATE TABLE topic_score (
       lang TEXT NOT NULL,
       topic TEXT NOT NULL,
       state TEXT NOT NULL,
       answers INTEGER NOT NULL,
       "window" INTEGER NOT NULL,
       "right" INTEGER NOT NULL,
       last_at INTEGER,
       refresh_on INTEGER,
       in_progress_since INTEGER,
       PRIMARY KEY (lang, topic)
     )`,
    `CREATE TABLE study_day (
       lang TEXT NOT NULL,
       day INTEGER NOT NULL,
       answers INTEGER NOT NULL,
       reviews INTEGER NOT NULL,
       pages INTEGER NOT NULL,
       ms INTEGER NOT NULL DEFAULT 0,
       items INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY (lang, day)
     )`,
    // The day's plan reads when all words come back: from columns, not from thousands of JSON texts.
    "ALTER TABLE practice_items ADD COLUMN due INTEGER",
    "ALTER TABLE practice_items ADD COLUMN last_review INTEGER",
    "ALTER TABLE practice_items ADD COLUMN stability REAL",
    // Everything that read needs: the row itself has a text of some 200 characters in it.
    PRACTICE_ITEMS_DUE,
    // An answer reads the other answers of its word and its topic again.
    `CREATE INDEX practice_answers_key
       ON practice_answers (lang, key, at, kind, result, from_topic)`,
    `CREATE INDEX practice_answers_topic ON practice_answers (lang, topic, at)
       WHERE topic IS NOT NULL`,
    // The app looks for a few kinds of events in a log of years.
    `CREATE INDEX events_type ON events (type, id)`,
    ...COUNTED,
    // A file of a development build can have the projection version already, with these empty.
    `DELETE FROM meta WHERE key = 'projection_version'`,
  ],
  [
    // The route: the moves on, the first time each lighthouse was reached, and the lighthouses
    // whose sheet was shown.
    `CREATE TABLE route_moves (
       id TEXT PRIMARY KEY,
       lang TEXT NOT NULL,
       from_stop TEXT NOT NULL,
       to_stop TEXT NOT NULL,
       at INTEGER NOT NULL
     )`,
    `CREATE TABLE route_reached (
       lang TEXT NOT NULL,
       stop TEXT NOT NULL,
       at INTEGER NOT NULL,
       PRIMARY KEY (lang, stop)
     )`,
    `CREATE TABLE route_sheets (
       lang TEXT NOT NULL,
       stop TEXT NOT NULL,
       PRIMARY KEY (lang, stop)
     )`,
  ],
  [
    // The Undos that left a word as another device had decided.
    `CREATE TABLE undos_left (id TEXT PRIMARY KEY)`,
    // Where the log has the changes of a card (undo.ts): the event, and which of its changes.
    `CREATE TABLE card_changes (
       card INTEGER NOT NULL,
       event TEXT NOT NULL,
       ord INTEGER NOT NULL,
       PRIMARY KEY (card, event, ord)
     ) WITHOUT ROWID`,
    // Filled by the replay after the migrations. A development build has the projection version of
    // this one already, so the note asks for it.
    `INSERT OR REPLACE INTO meta (key, value)
       SELECT 'replay_pending', 'true' WHERE EXISTS (SELECT 1 FROM events)`,
  ],
];

/** Latest schema version. */
export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Projection tables, cleared (in this order) by `rebuild()`. `meta`, `events`, `blobs` and the
 * analysis cache (`text_tokens`, `text_grammar`: this device's language-server results, see
 * `saveTextAnalysis`) are kept.
 */
export const PROJECTION_TABLES = [
  "texts",
  "text_meta",
  "anki_words",
  "word_overrides",
  "word_lookups",
  "notes_added",
  "prioritized",
  "practice_items",
  "practice_answers",
  "today_plans",
  "route_moves",
  "route_reached",
  "route_sheets",
  "known_marks",
  "undos_left",
  "card_changes",
  "last_active",
  "talk_langs",
  "start_days",
  "word_rung",
  "topic_score",
  "study_day",
  "word_evidence",
  "reading_progress",
  "read_pages",
  "reading_place",
  "seen_ranges",
  "text_seen",
  "counted_texts",
  "counted_ranges",
  "annotations",
  "staircase",
  "settings",
  "language_profiles",
  "courses",
  "course_units",
  "course_blocks",
  "book_exercises",
  "unit_words",
  "book_answers",
  "native_notetypes",
  "native_decks",
  "native_notes",
  "native_cards",
  "native_reviews",
  "native_media",
  "native_note_moves",
  "native_card_moves",
  "fsrs_params",
] as const;

/** The database file was written by a newer app version than this one understands. */
export class SchemaTooNewError extends Error {
  override readonly name = "SchemaTooNewError";
  constructor(
    /** The file's `PRAGMA user_version`. */
    readonly found: number,
    /** The newest version this build supports. */
    readonly supported: number = SCHEMA_VERSION,
  ) {
    super(
      `Database schema v${found} is newer than supported v${supported}. Update Vuurtoren to open it.`,
    );
  }
}

/** True for `SchemaTooNewError` (also across duplicated module copies). */
export function isSchemaTooNew(err: unknown): err is SchemaTooNewError {
  return err instanceof Error && err.name === "SchemaTooNewError";
}

/**
 * The schema of 0.4.9, and the first of 0.5.0 that no development build changes any more. No
 * release has a schema between them.
 */
const V049 = 23;
const V050 = 26;

/**
 * A database between the two is of a development build, whose migrations 24 and 25 can have been
 * others, or of an update that stopped halfway. All they add is made from the log, so it goes back
 * to 0.4.9's schema, and the replay after the last migration fills it again.
 */
async function backToRelease(driver: SqlDriver, version: number): Promise<number> {
  if (version <= V049 || version >= V050) return version;
  const added = MIGRATIONS.slice(V049, V050).flat();
  await driver.transaction(async () => {
    // The indexes first: a column in one cannot go.
    for (const sql of added) {
      const index = /^CREATE INDEX (\w+)/.exec(sql)?.[1];
      if (index) await driver.exec(`DROP INDEX IF EXISTS ${index}`);
    }
    for (const sql of added) {
      const table = /^CREATE TABLE (\w+)/.exec(sql)?.[1];
      if (table) await driver.exec(`DROP TABLE IF EXISTS ${table}`);
      const [, of, column] = /^ALTER TABLE (\w+) ADD COLUMN (\w+)/.exec(sql) ?? [];
      if (!of || !column) continue;
      const columns = await driver.exec(`PRAGMA table_info(${of})`);
      if (columns.some((c) => c["name"] === column))
        await driver.exec(`ALTER TABLE ${of} DROP COLUMN ${column}`);
    }
    await driver.exec(`PRAGMA user_version = ${V049}`);
  });
  return V049;
}

/**
 * Bring the database to the latest schema. Idempotent: already-applied migrations are
 * skipped, so it is safe to call on every open. Throws if the DB is from a newer version.
 */
export async function migrate(driver: SqlDriver): Promise<void> {
  const rows = await driver.exec("PRAGMA user_version");
  const current = Number(rows[0]?.["user_version"] ?? 0);
  if (current > SCHEMA_VERSION) {
    throw new SchemaTooNewError(current);
  }
  for (let v = await backToRelease(driver, current); v < SCHEMA_VERSION; v++) {
    await driver.transaction(async () => {
      for (const stmt of MIGRATIONS[v] ?? []) await driver.exec(stmt);
      // PRAGMA cannot be parameterised; v is an integer we control.
      await driver.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}
