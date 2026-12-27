/**
 * Repository over any `SqlDriver`: appends events and keeps projections in sync, answers queries.
 */
import {
  type StopLevel,
  addEvidence,
  type AppEvidence,
  type AnalyzedToken,
  type OutlineEntry,
  type Skill,
  type GrammarHit,
  type ItemState,
  type LanguageProfile,
  type LearnerModel,
  type NativeNoteRevision,
  type StaircaseState,
  type WordState,
  isItemRef,
  profileMode,
} from "@app/core";
import {
  compareHlc,
  createHlc,
  createUlidGenerator,
  formatHlc,
  isHlc,
  isUlid,
  parseHlc,
  randomDeviceId,
  ulidTime,
} from "./ids.js";
import {
  type Row,
  type WordFacts,
  applyOne,
  composeWord,
  countWords,
  writeTextAnalysis,
  writeTextExtras,
  writeTextGrammar,
} from "./projections.js";
import { readRanges, textsSeen } from "./counted.js";
import { courseQueries } from "./course.js";
import { nativeQueries, nativeWordEntries, nativeWordStates } from "./cards.js";
import { projectGeneratedSentences } from "./generated.js";
import { projectSuggestedWords } from "./suggested.js";
import { projectExamAttempts } from "./exam.js";
import { SHELF_EVENT_TYPES, blobId, blobProblem, isBlobId, projectShelves } from "./library.js";
import { DatabaseTerminatedError, packedRows } from "./driver-core.js";
import { type Looks, createLooks } from "./looks.js";
import { type KeptStore, canPass, keptActs } from "./kept.js";
import { applyGuarded, replayLog, toSync } from "./replay.js";
import { StudyFacts, studyQueries, writeStudyTables } from "./studyTables.js";
import {
  OWN_REVIEWS,
  answerDays,
  lastUsed,
  planAt,
  plansOfDays,
  practiceHistory,
  wordsMoved,
  wordsPracticed,
} from "./today.js";
import { WORDS_NOW, itemsNow, withMerged, wordsNow } from "./cards-merge.js";
import { SCHEMA_VERSION, migrate } from "./schema.js";
import { type Turns, createTurns } from "./turns.js";
import { LESSON_LOOKUP, canApply, eventVersion } from "./types.js";
import type {
  Annotation,
  ReadRange,
  SeenRange,
  TextSeen,
  AnnotationKind,
  AnkiWordEntry,
  AppEvent,
  Press,
  ExamAttemptRecord,
  GeneratedSentenceSet,
  CardAnswer,
  GivenAnswer,
  HighlightColor,
  SuggestedWord,
  PracticeLogEntry,
  ActivityEntry,
  Repository,
  SqlDriver,
  SqlValue,
  StoredEvent,
  StoredText,
  SyncEvent,
  TextExtraSentence,
  TextExtras,
  TextGrammar,
  TextSummary,
  WordInfo,
} from "./types.js";

/** How far ahead of this device's clock another device's event may be (one day). */
const MAX_AHEAD_MS = 86_400_000;

/**
 * A well-formed event of another device: an id and a clock as this app makes them, of that
 * device, not from the far future (a clock that far ahead would hold every device's clock
 * there), and a payload with a type. Events that claim to be this device's are refused: only
 * this device writes them.
 */
function isSyncEvent(x: unknown, self: string, now: number): x is SyncEvent {
  if (!x || typeof x !== "object") return false;
  const e = x as Partial<SyncEvent>;
  if (!isUlid(e.id) || ulidTime(e.id) > now + MAX_AHEAD_MS) return false;
  if (typeof e.deviceId !== "string" || e.deviceId === self) return false;
  if (!isHlc(e.hlc, e.deviceId) || parseHlc(e.hlc).ms > now + MAX_AHEAD_MS) return false;
  return (
    typeof e.createdAt === "number" &&
    Number.isFinite(e.createdAt) &&
    typeof e.v === "number" &&
    Number.isInteger(e.v) &&
    e.v >= 1 &&
    !!e.event &&
    typeof e.event === "object" &&
    typeof (e.event as { type?: unknown }).type === "string"
  );
}

/**
 * What a host can read off the repository (the speed report does). Every hook is optional and
 * nothing is kept here: without a probe the repository does no extra work.
 */
export interface RepositoryProbe {
  /** Set by the host just before a repository call; read when that call joins the queue. */
  caller?: string | undefined;
  /** A call waited `ms` for the calls before it to finish. */
  waited?(caller: string | undefined, ms: number, behind?: string): void;
  /** A full replay of the log took `ms`. */
  replayed?(ms: number): void;
  /** One event of a replay was applied with `execs` database calls. */
  applied?(type: string, execs: number): void;
}

/** Up to this many events in the log, a start does its replay before the first screen. */
const SHORT_REPLAY = 300;
/** How long an opening writes the saves that an earlier page left, before the rest waits. */
const WRITE_KEPT_MS = 500;

export interface RepositoryOptions {
  /** Override the persisted device id (mainly for tests). */
  deviceId?: string;
  /** Hooks for a host that measures (the speed report). */
  probe?: RepositoryProbe;
  /** Clock in ms since epoch; injectable for tests. */
  now?: () => number;
  /**
   * How many reads may be under way together (turns.ts). More than one is for a driver where the
   * way to the database takes longer than the question.
   */
  readsAtOnce?: number;
  /**
   * The device's time zone now. The study days in the tables start at 4:00 in it, so a database
   * whose days were counted in another zone, also in part (a trip with the app open), is rebuilt
   * once at the next start. Without it the days stay as they are: a tool that opens the app's file
   * may run in another zone.
   */
  timeZone?: () => string;
  /**
   * Where a save waits until it is written, for the next start when the page goes before that
   * (kept.ts). Only for the one repository of a database that stays.
   */
  kept?: KeptStore;
}

/** `Repository` plus lifecycle, log access and snapshot metadata. */
export interface VuurtorenRepository
  extends Repository, Pick<Turns, "inTurn">, Pick<Looks, "oneLook"> {
  /** The time of a press now, for a save that a later page may have to make (`append`). */
  press(): Press;
  /** Close the underlying driver. */
  close(): Promise<void>;
  /** The saves of an earlier page that did not fit in the moment that the opening has for them. */
  writeKept(): Promise<void>;
  /** Whether `importEvents([])` has a replay to do, and whether a screen can wait for it. */
  replayDue(): Promise<"none" | "short" | "long">;
  /** Until no call waited or ran for `ms`, or until `atMost` ms from now. */
  quiet(ms: number, atMost: number): Promise<void>;
  /**
   * Set `key` to what `change` makes of its value in the data when the turn of this write comes, so
   * what a sync brought meanwhile stays. `known` is that value as the caller knows it now: when the
   * page goes first, the next start writes what `change` makes of that.
   */
  changeSetting<T>(
    key: string,
    known: T | undefined,
    change: (now: T | undefined) => T,
  ): Promise<StoredEvent>;
  /** The same for the language profile of `lang`. */
  changeProfile(
    lang: string,
    known: LanguageProfile | null,
    change: (now: LanguageProfile | null) => LanguageProfile,
  ): Promise<StoredEvent>;
  /** Events with id > `sinceId` (all if omitted), in id order. */
  events(sinceId?: string): Promise<StoredEvent[]>;
  /**
   * Distinct keys the user looked up (clicked) while reading `textId`, in order of first
   * lookup. Reads only WordLookedUp events of that text, not the whole log.
   */
  lookedUpKeys(lang: string, textId: string): Promise<string[]>;
  /**
   * The words looked up in each text on any device, once per word and text with the last time (ms),
   * oldest first. Without those of lessons.
   */
  lookups(lang: string): Promise<{ key: string; textId: string; at: number }[]>;
  /** The words looked up in lessons on any device, by the name they have now, with the last time. */
  lessonLookups(lang: string): Promise<Map<string, number>>;
  /** When (ms) and from which sources the current Anki snapshot of `lang` was imported. */
  lastSnapshot(lang: string): Promise<{ at: number; sources: string[] } | null>;
  /** Number of events in the log. */
  eventCount(): Promise<number>;
  /**
   * Cheap change marker: the device id of the database plus the rowid of the newest
   * event. Every appended event raises `seq` by one; an import (new device id) changes `deviceId`.
   */
  head(): Promise<{ deviceId: string; seq: number }>;
  /** `word` for many keys in one call; unknown keys are left out, key order. */
  wordsByKeys(lang: string, keys: string[]): Promise<WordInfo[]>;
  /**
   * The meaning rows (`houden~love`) of these words, with states only (no notes' text): one
   * read of the states, as the learner model does, not one query per word.
   */
  meaningWords(lang: string, lemmas: readonly string[]): Promise<WordInfo[]>;
  /** `getText` for many ids in one call; missing ids are left out, request order. */
  getTexts(ids: string[]): Promise<StoredText[]>;
  /** Highlights and bookmarks of a text, by start, then created_at. */
  annotations(textId: string): Promise<Annotation[]>;
  /**
   * The ranges of a text's characters seen for 2 s (TextRangeSeen), of every text when `textId`
   * is absent, from every device, oldest first. Offsets are UTF-16 units into the content.
   */
  seenRanges(textId?: string): Promise<SeenRange[]>;
  /**
   * The ranges read of a language, also in texts that are deleted or marked as not read, oldest
   * first. With `since`, those of the texts read since then.
   */
  readRanges(lang: string, since?: number): Promise<ReadRange[]>;
  /**
   * The texts of a language with seen ranges, by id, deleted ones too. What was read before a Mark
   * as not read is left out.
   */
  textsSeen(lang: string): Promise<TextSeen[]>;
  /**
   * The pages of a text counted as read (ReadingProgress not passed unseen) since its last Mark
   * as not read, from every device, in order. A page passed unseen counts once it is read.
   */
  readPages(textId: string): Promise<number[]>;
  /** ConversationStarted / MessageAdded events in id order (fold with `projectConversations`). */
  conversationEvents(): Promise<StoredEvent[]>;
  /** Accepted AI example sentences of a language, one set per (key, topic) (see generated.ts). */
  generatedSentences(lang: string): Promise<GeneratedSentenceSet[]>;
  /** Open word suggestions of a language (from an assistant over MCP), newest first. */
  suggestedWords(lang: string): Promise<SuggestedWord[]>;
  /** Finished exam-preparation sessions of a language, oldest first (see exam.ts). */
  examAttempts(lang: string): Promise<ExamAttemptRecord[]>;
  /**
   * Run `fn` while no other repository call is in flight or can start (the repository's own
   * mutex). Used for operations on the raw file: export while no transaction is open.
   * `fn` must not call this repository's methods (it would wait for itself).
   */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  /** This device's id. */
  readonly deviceId: string;
  /** Sync: this device's events after `afterId` (all when absent), oldest first, at most `limit`. */
  exportEvents(afterId?: string, limit?: number, device?: string): Promise<SyncEvent[]>;
  /**
   * Sync: the events whose clock names another device than the event does, after `afterId`,
   * oldest first. A restore in 0.4.9 and older left them so, and the other devices refused them.
   */
  refusedEvents(afterId?: string, limit?: number): Promise<SyncEvent[]>;
  /**
   * Every device that has events in this log (this one included), so starting sync again can write
   * each device's events under its own name.
   */
  eventDevices(): Promise<string[]>;
  /**
   * Sync: store events of other devices (ids already held are skipped) and apply them in clock
   * order: at the end when all are newer than the log, else by replaying the whole log.
   * Events newer than this app understands are kept, and applied once the app is updated.
   * An event a projection cannot apply stays in the log and is reported in `failed`.
   *
   * With `deferReplay`, an import that needs a replay only notes it: the next import without
   * it (an empty one is enough) replays once for all of them. A sync brings in many files and
   * replays at most once. A noted replay survives a restart: opening the repository does it, or
   * leaves a long one to the host (`replayDue`).
   */
  importEvents(events: SyncEvent[], opts?: { deferReplay?: boolean }): Promise<ImportResult>;
  /**
   * Sync, a device that joins: the account's language profiles replace this device's own. For
   * each language with a profile from one of `devices`, this device's profiles after `sentId`
   * (never sent) leave the log, and the newest profile left is the one in force. Its minutes a
   * day too, when one of `devices` has them.
   */
  takeJoinedProfiles(devices: string[], sentId?: string): Promise<JoinedProfiles>;
  /**
   * Drop what later events made useless: Anki snapshots older than the newest of their
   * language, and the contents and analyses of deleted texts (their words and characters stay
   * known). The projections do not change.
   */
  compact(): Promise<{ removed: number; emptied: number }>;
  /** This device's sync bookkeeping (cursors), never synced; null before the first sync. */
  syncState(): Promise<unknown>;
  setSyncState(state: unknown): Promise<void>;
}

/** What `takeJoinedProfiles` did. */
interface JoinedProfiles {
  /** Languages that have a profile from one of the devices. */
  found: number;
  /** This device's own profiles and minutes a day that left the log. */
  replaced: number;
  /** Its own that are not sent yet and stay: the devices have no profile in that language, or no minutes. */
  unsent: number;
}

/** What `importEvents` did. */
export interface ImportResult {
  /** New events stored. */
  added: number;
  /** Events that were not well formed and were left out. */
  invalid: number;
  /** True when the whole log was replayed (some events were older than the log's end). */
  rebuilt: boolean;
  /** Events kept in the log that a projection could not apply, with the reason. */
  failed: { id: string; error: string }[];
}

/**
 * Bump when a projection's meaning changes. 2: reading_progress.last_segment = next segment to read. 3: write-action events. 4: anki_words sentences, practice_items. 5: course tables. 6: text_grammar. 7: language_profiles. 8: word_evidence. 9: text_meta (edited details, covers). 10: native cards. 11: text analyses are a per-device cache (text_tokens.analyzed_at), kept by rebuilds. 12: word_lookups.last_at, practice_answers. 13: text_meta.credit. 14: texts.outline. 15: annotations. 16: seen ranges (text_seen), texts.char_count, reading_progress.legacy_segment and ranged. 17: read_pages. 18: practice_answers.topic, from_topic. 19: start_days, today_plans, known_marks, last_active, talk_langs, practice_answers.plan_refs and topic from the kind, native_reviews.not_before. 20: native_note_moves, native_card_moves. 21: both together (a second go in a topic session has no topic). 22: word_rung, topic_score, study_day, practice_items.due. 23: counted_texts, counted_ranges. 24: an answer and a review that stand in for a miss (corrects). 25: route_moves, route_reached, route_sheets.
 */
export const PROJECTION_VERSION = 25;

/** For a write that changes the study tables only by the events that it adds to the log. */
const ADDS = { adds: true } as const;

/** Wrap every query function in the repository's queue. */
function serialised<T extends Record<string, (...a: never[]) => Promise<unknown>>>(
  fns: T,
  read: <R>(fn: () => Promise<R>) => Promise<R>,
): T {
  return Object.fromEntries(
    Object.entries(fns).map(([k, f]) => [k, (...args: never[]) => read(() => f(...args))]),
  ) as T;
}

const json = <T>(v: SqlValue | undefined): T => JSON.parse(String(v)) as T;

function textSummary(r: Row): TextSummary {
  const opt = (col: string, field: string): Record<string, string> =>
    typeof r[col] === "string" && r[col] ? { [field]: r[col] } : {};
  const edited = typeof r["m_title"] === "string" && r["m_title"] ? r["m_title"] : null;
  return {
    id: String(r["id"]),
    title: edited ?? String(r["title"]),
    ...(edited ? { importedTitle: String(r["title"]) } : {}),
    ...opt("m_author", "author"),
    ...opt("m_note", "note"),
    ...opt("m_level", "level"),
    ...opt("m_credit", "credit"),
    ...opt("m_cover", "coverId"),
    lang: String(r["lang"]),
    sourceKind: String(r["source_kind"]) as TextSummary["sourceKind"],
    ...(r["source_ref"] != null ? { sourceRef: String(r["source_ref"]) } : {}),
    createdAt: Number(r["created_at"]),
    wordCount: Number(r["word_count"]),
    analyzed: r["analyzed"] !== null,
    lastSegment: Number(r["last_segment"] ?? 0),
    // The place counts when it is at least as new as the last finished page, or when its page is
    // not finished yet (the app closed while the pages before the place were being recorded).
    ...(r["pl_segment"] != null &&
    (Number(r["pl_updated"]) >= Number(r["rp_updated"] ?? 0) ||
      Number(r["pl_segment"]) >= Number(r["last_segment"] ?? 0))
      ? { place: { segment: Number(r["pl_segment"]), char: Number(r["pl_char"]) } }
      : {}),
    ...(r["pl_updated"] != null || r["rp_updated"] != null
      ? { readAt: Math.max(Number(r["pl_updated"] ?? 0), Number(r["rp_updated"] ?? 0)) }
      : {}),
    ...(r["finished_at"] != null ? { finishedAt: Number(r["finished_at"]) } : {}),
    ...(r["seen_share"] != null ? { seenShare: Number(r["seen_share"]) } : {}),
    ...(Number(r["ranged"] ?? 0) > 0 ? { rangesRecorded: true as const } : {}),
    ...(Number(r["legacy_segment"] ?? 0) > 0 ? { legacySegment: Number(r["legacy_segment"]) } : {}),
  };
}

const TEXT_COLS = `t.id, t.title, t.lang, t.source_kind, t.source_ref, t.created_at, t.word_count,
    tt.text_id AS analyzed, rp.last_segment, rp.updated AS rp_updated, rp.legacy_segment,
    ts.finished_at, ts.share AS seen_share, rp.ranged,
    pl.segment AS pl_segment, pl.char AS pl_char, pl.updated AS pl_updated,
    m.title AS m_title, m.author AS m_author, m.note AS m_note, m.level AS m_level, m.cover AS m_cover,
    m.credit AS m_credit`;
const TEXT_FROM = `FROM texts t
  LEFT JOIN text_meta m ON m.text_id = t.id
  LEFT JOIN text_tokens tt ON tt.text_id = t.id
  LEFT JOIN reading_progress rp ON rp.text_id = t.id
  LEFT JOIN reading_place pl ON pl.text_id = t.id
  LEFT JOIN text_seen ts ON ts.text_id = t.id`;

function textExtrasOf(r: Row): TextExtras {
  // `data` is the sentence list (older rows) or { sentences, mtModel, englishBy, glosses }.
  const data = json<
    | TextExtraSentence[]
    | ({ sentences: TextExtraSentence[] } & Pick<TextExtras, "mtModel" | "englishBy" | "glosses">)
  >(r["data"]);
  const sentences = Array.isArray(data) ? data : data.sentences;
  const mtModel = Array.isArray(data) ? undefined : data.mtModel;
  const englishBy = Array.isArray(data) ? undefined : data.englishBy;
  const glosses = Array.isArray(data) ? undefined : data.glosses;
  return {
    textId: String(r["text_id"]),
    contentHash: String(r["content_hash"]),
    analyzerVersion: r["analyzer_version"] == null ? null : String(r["analyzer_version"]),
    madeAt: Number(r["made_at"]),
    sentences,
    ...(mtModel ? { mtModel } : {}),
    ...(englishBy ? { englishBy } : {}),
    ...(glosses ? { glosses } : {}),
  };
}

function textGrammar(r: Row): TextGrammar {
  return {
    textId: String(r["text_id"]),
    version: Number(r["version"]),
    hits: json<GrammarHit[]>(r["hits"]),
  };
}

function ankiEntry(r: Row): AnkiWordEntry {
  const a: AnkiWordEntry = {
    key: String(r["key"]),
    state: String(r["state"]) as WordState,
    pKnown: Number(r["p_known"]),
    noteIds: json<number[]>(r["note_ids"]),
    decks: json<string[]>(r["decks"]),
  };
  if (r["gloss"] !== null && r["gloss"] !== undefined) a.gloss = String(r["gloss"]);
  if (r["article"] !== null && r["article"] !== undefined) a.article = String(r["article"]);
  if (r["sentence"] !== null && r["sentence"] !== undefined) a.sentence = String(r["sentence"]);
  if (r["sentence_translation"] !== null && r["sentence_translation"] !== undefined) {
    a.sentenceTranslation = String(r["sentence_translation"]);
  }
  if (r["last_review"] !== null && r["last_review"] !== undefined)
    a.lastReviewMs = Number(r["last_review"]);
  return a;
}

/**
 * Open (migrating if needed) a repository on `database`.
 *
 * All public calls are put in order internally, because a driver is a single connection: a write
 * runs alone, as transactions must not interleave, and reads run together at most `readsAtOnce`.
 *
 * @example
 * const repo = await createRepository(await createNodeDriver(":memory:"));
 * await repo.append({ type: "SettingChanged", key: "theme", value: "dark" });
 */
export async function createRepository(
  database: SqlDriver,
  opts: RepositoryOptions = {},
): Promise<VuurtorenRepository> {
  const looks = createLooks(database);
  const { driver } = looks;
  const now = opts.now ?? Date.now;
  const startZone = opts.timeZone?.();
  const probe = opts.probe;

  // A probe is only an observer: whatever a hook throws is dropped.
  const safely = (f: () => void): void => {
    try {
      f();
    } catch {
      // Ignored on purpose.
    }
  };

  // Each call at its turn (turns.ts). With a probe it also knows which call was queued last, so a call
  // that waits can say what it waited behind.
  const turns = createTurns(opts.readsAtOnce);
  let lastQueued: string | undefined;
  let pending = 0;
  let open = 0;
  let quietFrom = performance.now();
  const queue = <T>(fn: () => Promise<T>, kind: "read" | "write"): Promise<T> => {
    open += 1;
    return inOrder(async () => {
      try {
        return await fn();
      } finally {
        open -= 1;
        quietFrom = performance.now();
      }
    }, kind);
  };
  const inOrder = <T>(fn: () => Promise<T>, kind: "read" | "write"): Promise<T> => {
    if (!probe?.waited) return turns.queue(fn, kind);
    const queued = performance.now();
    const who = probe.caller;
    const behind = pending > 0 ? (lastQueued ?? "(other)") : undefined;
    pending += 1;
    lastQueued = who;
    return turns.queue(async () => {
      safely(() => probe.waited?.(who, performance.now() - queued, behind));
      try {
        return await fn();
      } finally {
        pending -= 1;
      }
    }, kind);
  };
  /** Writes nothing: a call with a better turn may pass it. */
  const read = <T>(fn: () => Promise<T>): Promise<T> => queue(() => looks.reading(fn), "read");
  /** What the reads of `remembered` found, for the next one. */
  const rememberedKept: NonNullable<Parameters<typeof studyQueries>[2]> = new Map();
  /**
   * May write: every call asked after it waits for it. `adds`: the study tables change only by the
   * events that it adds to the log.
   */
  const write = <T>(fn: () => Promise<T>, { adds = false } = {}): Promise<T> =>
    queue(() => {
      if (!adds) rememberedKept.clear();
      return fn();
    }, "write");

  const wasVersion = Number((await driver.exec("PRAGMA user_version"))[0]?.["user_version"] ?? 0);
  await migrate(driver);

  const stored = await driver.exec("SELECT value FROM meta WHERE key = 'device_id'");
  let deviceId: string;
  if (stored[0]) {
    deviceId = opts.deviceId ?? json<string>(stored[0]["value"]);
  } else {
    deviceId = opts.deviceId ?? randomDeviceId();
    await driver.exec("INSERT INTO meta (key, value) VALUES ('device_id', ?)", [
      JSON.stringify(deviceId),
    ]);
  }

  // Resume clocks past this device's newest event so ids and clocks stay monotonic across
  // restarts. Ids follow this device's own events only: another device's id never decides
  // what this one writes. The clock also moves past the newest event of any device, unless
  // that one is beyond what an import would accept.
  const own = (
    await driver.exec("SELECT id, hlc FROM events WHERE device_id = ? ORDER BY id DESC LIMIT 1", [
      deviceId,
    ])
  )[0];
  const lastHlc = (await driver.exec("SELECT hlc FROM events ORDER BY hlc DESC LIMIT 1"))[0]?.[
    "hlc"
  ];
  const hlc = createHlc(deviceId, now, isHlc(own?.["hlc"]) ? own["hlc"] : undefined);
  if (isHlc(lastHlc) && parseHlc(lastHlc).ms <= now() + MAX_AHEAD_MS) hlc.receive(lastHlc);
  let newestOwn = typeof own?.["id"] === "string" ? own["id"] : "";
  const kept = keptActs(opts.kept, deviceId);
  // Saves that an earlier page could not finish; written below, before anything is read, or by
  // `writeKept`. New ids and times come after theirs.
  const left = kept.left();
  for (const e of left.flatMap(({ act }) => act)) hlc.receive(e.hlc);
  const lastId = left
    .flatMap(({ act }) => act.map((e) => e.id))
    .reduce((a, b) => (a > b ? a : b), newestOwn);
  const nextId = createUlidGenerator(now, undefined, lastId || undefined);
  /** The newest clock in the log, of any device, but for one from beyond what an import accepts. */
  let end = isHlc(lastHlc) && parseHlc(lastHlc).ms <= now() + MAX_AHEAD_MS ? lastHlc : "";
  const inLog = (stamp: string): void => {
    if (!end || compareHlc(stamp, end) > 0) end = stamp;
  };
  /** The log has events that the tables don't have yet: their replay runs behind the first screen. */
  let behind = false;

  /**
   * An event as it leaves this device: its clock names its own device, else the others refuse
   * it. Only the log of a backup restored with 0.4.9 or older holds events where it does not.
   */
  const toSend = (r: Row): SyncEvent => {
    const e = toSync(r);
    return isHlc(e.hlc)
      ? { ...e, hlc: formatHlc({ ...parseHlc(e.hlc), deviceId: e.deviceId }) }
      : e;
  };

  /**
   * After study days were written: when the device has moved to another time zone since the start,
   * these are of that zone and the others are not. Without a stored zone the next start counts them
   * all again.
   */
  async function noteZone(): Promise<void> {
    if (opts.timeZone?.() !== startZone)
      await driver.exec("DELETE FROM meta WHERE key = 'study_zone'");
  }

  async function writeStudyDays(facts: StudyFacts): Promise<void> {
    if (await writeStudyTables(driver, facts)) await noteZone();
  }

  /**
   * Clear the projections and apply the whole log again (replay.ts), inside a transaction. A driver
   * whose database is in the browser's worker does it there.
   */
  async function replayAll(): Promise<ImportResult["failed"]> {
    rememberedKept.clear();
    const counted = probe?.applied !== undefined;
    const t0 = probe?.replayed ? performance.now() : 0;
    try {
      const { failed, counts } = await (driver.replay
        ? driver.replay(counted)
        : replayLog(driver, counted));
      await noteZone();
      const applied = probe?.applied;
      if (applied) for (const [type, n] of counts) safely(() => applied(type, n));
      return failed;
    } finally {
      const replayed = probe?.replayed;
      if (replayed) {
        const ms = performance.now() - t0;
        safely(() => replayed(ms));
      }
    }
  }

  const toStored = (r: Row): StoredEvent => ({
    id: String(r["id"]),
    deviceId: String(r["device_id"]),
    hlc: String(r["hlc"]),
    event: json<AppEvent>(r["payload"]),
  });

  /** Gather facts for all words (or only `keys`) of a language and compose them. */
  /** Anki was synced or written to for `lang`. */
  async function usedAnki(lang: string): Promise<boolean> {
    const rows = await driver.exec(
      `SELECT 1 FROM meta WHERE key = ? UNION ALL SELECT 1 FROM notes_added WHERE lang = ? LIMIT 1`,
      [`snapshot:${lang}`, lang],
    );
    return rows.length > 0;
  }

  /** Whether the words of `lang` are in Vuurtoren. */
  async function isNative(lang: string): Promise<boolean> {
    const [row] = await driver.exec("SELECT profile FROM language_profiles WHERE lang = ?", [lang]);
    // No profile yet: Vuurtoren's own cards, like profileMode, unless Anki was used before
    // profiles existed (synced or written to; that learner stays connected).
    return row
      ? profileMode(json<LanguageProfile>(row["profile"])) === "native"
      : !(await usedAnki(lang));
  }

  /**
   * Every fact of `keys` (all words when absent). `statesOnly`: only what state and pKnown come
   * from (the learner model), without the notes' text; the words carry no gloss or decks.
   */
  async function loadWords(
    lang: string,
    keys?: string[],
    statesOnly = false,
    own = false,
  ): Promise<Map<string, WordInfo>> {
    // One JSON parameter instead of one per key: no SQLite variable limit for large batches.
    const k = keys === undefined ? "" : " AND key IN (SELECT value FROM json_each(?))";
    const p = keys === undefined ? [lang] : [lang, JSON.stringify(keys)];
    const facts = new Map<string, WordFacts>();
    const get = (key: string): WordFacts => {
      let f = facts.get(key);
      if (!f) facts.set(key, (f = { lookups: 0 }));
      return f;
    };
    const native = own || (await isNative(lang));
    if (native) {
      // Native mode: Vuurtoren's own cards are the record; Anki snapshots and notes added to Anki
      // from connected days are left aside.
      const n =
        statesOnly && !keys
          ? await nativeWordStates(driver, lang, now())
          : await nativeWordEntries(driver, lang, now(), keys ? new Set(keys) : undefined);
      for (const [key, entry] of n.entries) get(key).anki = entry;
      for (const [key, note] of n.pending) get(key).note = note;
    } else {
      for (const r of await driver.exec(`SELECT * FROM anki_words WHERE lang = ?${k}`, p)) {
        get(String(r["key"])).anki = ankiEntry(r);
      }
    }
    // A state and the evidence are of one word under all its names: the word that stayed and the
    // ones merged into it, which its note still answers to.
    const moved = await wordsNow(driver, lang);
    const nowOf = (key: string): string => moved.get(key) ?? key;
    const names = new Map<string, string[]>();
    for (const [from, to] of moved) names.set(to, [...(names.get(to) ?? [to]), from]);
    const namesOf = (word: string): string[] => names.get(word) ?? [word];
    const wanted = new Set(keys);
    const kept =
      keys === undefined
        ? p
        : [lang, JSON.stringify([...new Set(keys.flatMap((key) => namesOf(nowOf(key))))])];
    /** The facts of `word`, under each of its names that was asked for. */
    const factsOf = (word: string): WordFacts[] =>
      namesOf(word).flatMap((key) => (keys === undefined || wanted.has(key) ? [get(key)] : []));
    /**
     * Of the states of one word under its names, the newest. `ignoredMarks` works out the ignored
     * ones again in SQL, so a change here is a change there.
     */
    const states = new Map<string, Row>();
    /**
     * Ignore under a name that went stays with that name: a double is ignored to be rid of it,
     * not of the word it is merged into.
     */
    const doubles: Row[] = [];
    for (const r of await driver.exec(`SELECT * FROM word_overrides WHERE lang = ?${k}`, kept)) {
      const key = nowOf(String(r["key"]));
      if (r["state"] === "ignored" && key !== r["key"]) {
        doubles.push(r);
        continue;
      }
      const held = states.get(key);
      if (!held || compareHlc(String(held["updated_hlc"]), String(r["updated_hlc"])) < 0)
        states.set(key, r);
    }
    /** The marks I know it of each word, under its names; read only when a word is Learning. */
    const marked = new Map<string, { name: string; at: number }[]>();
    if ([...states.values()].some((r) => r["state"] === "learning"))
      for (const r of await driver.exec(
        `SELECT key, at FROM known_marks WHERE lang = ?${k}`,
        kept,
      )) {
        const mark = { name: String(r["key"]), at: Number(r["at"]) };
        const word = nowOf(mark.name);
        marked.set(word, [...(marked.get(word) ?? []), mark]);
      }
    /**
     * I know it after a missed check: the newer mark wins, and its Undo brings Learning back.
     * Setting Learning takes the mark of its own name away, so a mark under that name is newer.
     * Only under another name do the times tell, and those can be of two clocks.
     */
    const markWins = (word: string, learning: Row): boolean =>
      (marked.get(word) ?? []).some(
        (m) => m.name === learning["key"] || m.at > parseHlc(String(learning["updated_hlc"])).ms,
      );
    for (const [key, r] of states) {
      // An empty state is the tombstone left by WordStateCleared.
      if (r["state"] === "") continue;
      if (r["state"] === "learning" && markWins(key, r)) continue;
      for (const f of factsOf(key)) {
        f.override = String(r["state"]) as WordState;
        f.markedKnownInAnki = r["marked_anki"] === 1;
      }
    }
    for (const r of doubles) {
      const name = String(r["key"]);
      const newer = states.get(nowOf(name));
      if (newer && compareHlc(String(newer["updated_hlc"]), String(r["updated_hlc"])) > 0) continue;
      if (keys === undefined || wanted.has(name)) get(name).override = "ignored";
    }
    for (const r of await driver.exec(`SELECT * FROM word_lookups WHERE lang = ?${k}`, p)) {
      const f = get(String(r["key"]));
      f.lookups = Number(r["count"]);
      if (Number(r["last_at"] ?? 0) > 0) f.lastLookupAt = Number(r["last_at"]);
    }
    if (!native) {
      for (const r of await driver.exec(`SELECT * FROM notes_added WHERE lang = ?${k}`, p)) {
        get(String(r["key"])).note = { noteId: Number(r["note_id"]), deck: String(r["deck"]) };
      }
      for (const r of await driver.exec(`SELECT * FROM prioritized WHERE lang = ?${k}`, p)) {
        get(String(r["key"])).prioritizedNoteId = Number(r["note_id"]);
      }
    }
    const evidence = (await packedRows(
      driver,
      "key, correct, wrong, last_at, last_correct",
      "key",
      `FROM word_evidence WHERE lang = ?${k}`,
      kept,
    )) as [string, number, number, number, number][];
    const answers = new Map<string, AppEvidence>();
    for (const [name, correct, wrong, lastAt, lastCorrect] of evidence) {
      const word = nowOf(name);
      const own = { correct, wrong, lastAt, lastCorrect: lastCorrect === 1 };
      answers.set(word, addEvidence(answers.get(word), own));
    }
    for (const [word, all] of answers) for (const f of factsOf(word)) f.evidence = all;
    const nowMs = now();
    const out = new Map<string, WordInfo>();
    for (const [key, f] of [...facts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const info = composeWord(key, f, nowMs);
      if (info) out.set(key, info);
    }
    return out;
  }

  /** Full texts (content and tokens) for `ids`, in request order; missing ids left out. */
  async function loadTexts(ids: string[]): Promise<StoredText[]> {
    if (ids.length === 0) return [];
    const rows = await driver.exec(
      `SELECT ${TEXT_COLS}, t.content, t.outline, tt.tokens, tt.analyzer_version, tt.analyzed_at ${TEXT_FROM}
        WHERE t.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    );
    const byId = new Map(
      rows.map((r): [string, StoredText] => [
        String(r["id"]),
        {
          ...textSummary(r),
          content: String(r["content"]),
          ...(r["outline"] == null ? {} : { outline: json<OutlineEntry[]>(r["outline"]) }),
          tokens: r["tokens"] === null ? null : json<AnalyzedToken[]>(r["tokens"]),
          analyzerVersion: r["analyzer_version"] == null ? null : String(r["analyzer_version"]),
          analyzedAt: Number(r["analyzed_at"] ?? 0),
        },
      ]),
    );
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async function profileOf(lang: string): Promise<LanguageProfile | null> {
    const [row] = await driver.exec("SELECT profile FROM language_profiles WHERE lang = ?", [lang]);
    return row ? json<LanguageProfile>(row["profile"]) : null;
  }

  const EVENT_ROW =
    "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)";
  const eventRow = (e: SyncEvent): SqlValue[] => [
    e.id,
    e.deviceId,
    e.hlc,
    e.event.type,
    JSON.stringify(e.event),
    e.createdAt,
    e.v,
  ];

  /**
   * Write one new event to the log and apply it. Run inside a transaction. One of several puts what
   * it adds to a study day in `facts`, for one `writeStudyDays` after the last.
   */
  async function insertEvent(e: SyncEvent, facts?: StudyFacts): Promise<StoredEvent> {
    await driver.exec(EVENT_ROW, eventRow(e));
    const own = new StudyFacts();
    const { id, hlc: stamp, createdAt, v, event } = e;
    await applyOne(driver, { id, hlc: stamp, createdAt, v, event }, facts ?? own);
    if (!facts) await writeStudyDays(own);
    return { id, deviceId, hlc: stamp, event };
  }

  /** The newest event of `type` in the log that says something of `id`, for tables that are behind. */
  async function newestInLog<T extends AppEvent["type"]>(
    type: T,
    path: string,
    id: string,
  ): Promise<Extract<AppEvent, { type: T }> | undefined> {
    const rows = await driver.exec(
      `SELECT payload, v FROM events WHERE type = ? AND json_extract(payload, ?) = ?
        ORDER BY hlc DESC, id DESC LIMIT 20`,
      [type, path, id],
    );
    const row = rows.find((r) => canApply(type, Number(r["v"])));
    return row && json<Extract<AppEvent, { type: T }>>(row["payload"]);
  }

  /** The projections do not have an event of the log in its place yet. */
  const noteReplay = () =>
    driver.exec(
      "INSERT INTO meta (key, value) VALUES ('replay_pending', 'true') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );

  /**
   * Write the events of one act, all or none. They get their ids and times now, and are kept until
   * they are in the data. `remake` gives the events again when the turn of the write comes.
   */
  async function writeAct(
    events: readonly AppEvent[],
    { remake, press }: { remake?: () => Promise<AppEvent>; press?: Press | undefined } = {},
  ): Promise<StoredEvent[]> {
    const pressed = isHlc(press?.hlc, deviceId) ? press : undefined;
    let act = events.map((event): SyncEvent => ({
      id: nextId(),
      deviceId,
      hlc: pressed?.hlc ?? hlc.tick(),
      createdAt: pressed?.at ?? now(),
      v: eventVersion(event),
      event,
    }));
    const name = act[0]?.id ?? "";
    const isKept = kept.keep(name, act);
    try {
      const stored = await write(async () => {
        const was = act;
        // What is made from the data comes after all that was kept.
        if (remake && left.length) await writeLeft(false);
        if (remake) act = [{ ...act[0]!, event: await remake() }];
        // A sync before this one can have brought a later time: this act comes after it, in the log
        // and in every replay.
        const late = !!act[0] && !!end && compareHlc(act[0].hlc, end) <= 0;
        if (late && !pressed) {
          act = act.map((e) => ({ ...e, hlc: hlc.tick() }));
        }
        // The one that was kept would take back what the sync brought.
        if (isKept && act !== was && !kept.keep(name, act)) kept.drop(name);
        const done: StoredEvent[] = [];
        await driver.transaction(async () => {
          const facts = act.length > 1 ? new StudyFacts() : undefined;
          for (const e of act) done.push(await insertEvent(e, facts));
          if (facts) await writeStudyDays(facts);
          // It is applied for what is asked after it, and the replay puts it in its place.
          if (late && pressed) await noteReplay();
        });
        if (act.length) inLog(act.at(-1)!.hlc);
        for (const { id } of act) if (id > newestOwn) newestOwn = id;
        return done;
      }, ADDS);
      if (isKept) kept.drop(name);
      return stored;
    } catch (e) {
      // The page is going: the next start writes it. Of any other failure the caller is told.
      if (isKept && !(e instanceof DatabaseTerminatedError)) kept.drop(name);
      throw e;
    }
  }

  /**
   * Write what an earlier page left, each act on its own, and answer whether the log has to be
   * replayed for it. With `replays` that comes anyway, and the acts only go into the log. After
   * `forMs` the rest stays in `left`.
   */
  const renamed = new Map<string, string>();
  async function writeLeft(replays: boolean, forMs = Infinity): Promise<boolean> {
    let replay = false;
    const from = performance.now();
    while (left[0] && performance.now() - from < forMs) {
      const { id: name, act: was } = left[0];
      const isLate = await writeOneLeft(name, was, replays);
      left.shift();
      replay ||= isLate;
      behind ||= isLate;
    }
    return replay;
  }

  /** True when the act is older than the end of the log. */
  async function writeOneLeft(name: string, was: SyncEvent[], replays: boolean): Promise<boolean> {
    const held = await driver.exec(
      "SELECT 1 AS x FROM events WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1",
      [JSON.stringify(was.map((e) => e.id))],
    );
    // Written just before the page went: an act goes in whole or not at all.
    if (held.length > 0) {
      kept.drop(name);
      return false;
    }
    let act = was;
    // Sync sends this device's events in the order of their ids: one that comes after a later one
    // gets a new id, or it could stay behind for ever. Its time stays, and the replay goes by that.
    if (act.some((e) => e.id <= newestOwn) || renamed.size > 0) {
      let text = JSON.stringify(act);
      for (const [from, to] of renamed) text = text.replaceAll(from, to);
      for (const e of act) {
        if (e.id > newestOwn) continue;
        const id = nextId();
        renamed.set(e.id, id);
        text = text.replaceAll(e.id, id);
      }
      act = JSON.parse(text) as SyncEvent[];
      kept.keep(name, act);
    }
    const late = !!end && compareHlc(act[0]!.hlc, end) <= 0;
    try {
      await driver.transaction(async () => {
        const facts = new StudyFacts();
        for (const e of act) {
          const understood = canApply(e.event.type, e.v);
          if (replays || late || !understood) await driver.exec(EVENT_ROW, eventRow(e));
          else await insertEvent(e, facts);
          if (!understood)
            await driver.exec(
              "INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            );
        }
        await writeStudyDays(facts);
        // Noted with the act: a start that stops here replays at the next one.
        if (late) await noteReplay();
      });
    } catch (e) {
      if (e instanceof DatabaseTerminatedError) throw e;
      console.warn("Could not write a save of the last time:", e);
      // It can't hold up the others or the start. A full disk can be over the next time.
      if (!canPass(e)) kept.drop(name);
      return false;
    }
    kept.drop(name);
    inLog(act.at(-1)!.hlc);
    return late;
  }

  const has = async (key: string) =>
    (await driver.exec("SELECT 1 AS x FROM meta WHERE key = ?", [key])).length > 0;
  /** The first screen can wait for a replay of this log. */
  const isShort = async () =>
    Number((await driver.exec("SELECT max(rowid) AS n FROM events"))[0]?.["n"] ?? 0) <=
    SHORT_REPLAY;

  const repo: VuurtorenRepository = {
    deviceId,

    inTurn: turns.inTurn,

    oneLook: looks.oneLook,

    press: () => ({ hlc: hlc.tick(), at: now() }),

    append: async (event, press) => (await writeAct([event], { press }))[0]!,

    appendAll: (events) => writeAct(events),

    changeSetting: async (key, known, change) => {
      const event = (value: unknown): AppEvent => ({ type: "SettingChanged", key, value });
      const remake = async () => {
        if (behind) {
          const newest = await newestInLog("SettingChanged", "$.key", key);
          return event(change(newest?.value as Parameters<typeof change>[0]));
        }
        const rows = await driver.exec("SELECT value FROM settings WHERE key = ?", [key]);
        return event(change(rows[0] ? json(rows[0]["value"]) : undefined));
      };
      const made = await writeAct([event(change(known))], { remake });
      return made[0]!;
    },

    changeProfile: async (lang, known, change) => {
      const event = (now: LanguageProfile | null): AppEvent => ({
        type: "LanguageProfileSet",
        profile: change(now),
      });
      const remake = async () =>
        event(
          behind
            ? ((await newestInLog("LanguageProfileSet", "$.profile.lang", lang))?.profile ?? null)
            : await profileOf(lang),
        );
      const made = await writeAct([event(known)], { remake });
      return made[0]!;
    },

    listTexts: (options) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT ${TEXT_COLS}${options?.includeCoverSample ? ", substr(t.content, 1, 800) AS cover_sample" : ""}
              ${TEXT_FROM} ORDER BY t.created_at DESC, t.id DESC`,
          )
        ).map((row) => ({
          ...textSummary(row),
          ...(typeof row["cover_sample"] === "string" ? { coverSample: row["cover_sample"] } : {}),
        })),
      ),

    getText: (id) => read(async () => (await loadTexts([id]))[0] ?? null),

    getTexts: (ids) => read(() => loadTexts(ids)),

    seenRanges: (textId) =>
      read(async () =>
        (
          (await packedRows(
            driver,
            'text_id, start, "end", at',
            'at, text_id, start, "end"',
            `FROM seen_ranges ${textId === undefined ? "" : "WHERE text_id = ?"}`,
            textId === undefined ? [] : [textId],
          )) as [string, number, number, number][]
        ).map(([id, start, end, at]) => ({ textId: id, start, end, at })),
      ),

    readRanges: (lang, since) => read(() => readRanges(driver, lang, since)),

    textsSeen: (lang) => read(() => textsSeen(driver, lang)),

    readPages: (textId) =>
      read(async () =>
        (
          await driver.exec("SELECT segment FROM read_pages WHERE text_id = ? ORDER BY segment", [
            textId,
          ])
        ).map((r) => Number(r["segment"])),
      ),

    annotations: (textId) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT * FROM annotations WHERE text_id = ? ORDER BY start, created_at, ann_id`,
            [textId],
          )
        ).map((r): Annotation => ({
          annId: String(r["ann_id"]),
          textId: String(r["text_id"]),
          kind: String(r["kind"]) as AnnotationKind,
          start: Number(r["start"]),
          end: Number(r["end"]),
          segment: Number(r["segment"]),
          quote: String(r["quote"]),
          ...(r["color"] == null ? {} : { color: String(r["color"]) as HighlightColor }),
          ...(r["note"] == null ? {} : { note: String(r["note"]) }),
          createdAt: Number(r["created_at"]),
        })),
      ),

    learnerModel: (lang, opts) =>
      read(async () => {
        const model: LearnerModel = new Map();
        const meanings: [string, { state: WordState; pKnown: number }][] = [];
        for (const [key, w] of await loadWords(lang, undefined, true, opts?.own)) {
          model.set(key, { state: w.state, pKnown: w.pKnown });
          // A meaning key (`bank~bench`) also speaks for its word below.
          if (key.includes("~")) meanings.push([key.slice(0, key.indexOf("~")), w]);
        }
        // A word with no state of its own reads as its strongest meaning: one meaning studied,
        // the word is not new in the text any more.
        const rank: Record<WordState, number> = {
          unknown: 0,
          seen: 1,
          ignored: 1,
          learning: 2,
          known: 3,
        };
        for (const [word, w] of meanings) {
          const own = model.get(word);
          if (own && own.state !== "unknown" && own.state !== "seen" && !own.fromMeaning) continue;
          if (own && rank[own.state] >= rank[w.state]) continue;
          model.set(word, { state: w.state, pKnown: w.pKnown, fromMeaning: true });
        }
        return model;
      }),

    word: (lang, key) => read(async () => (await loadWords(lang, [key])).get(key) ?? null),

    wordsByKeys: (lang, keys) =>
      read(async () => (keys.length ? [...(await loadWords(lang, keys)).values()] : [])),

    meaningWords: (lang, lemmas) =>
      read(async () => {
        const of = new Set(lemmas);
        return [...(await loadWords(lang, undefined, true)).values()].filter(
          (w) => w.key.includes("~") && of.has(w.key.slice(0, w.key.indexOf("~"))),
        );
      }),

    words: (lang, q = {}) =>
      read(async () => {
        const prefix = q.query?.toLowerCase();
        let list = [...(await loadWords(lang, undefined, q.statesOnly)).values()];
        if (q.state) list = list.filter((w) => w.state === q.state);
        if (prefix) list = list.filter((w) => w.key.toLowerCase().startsWith(prefix));
        const offset = q.offset ?? 0;
        return list.slice(offset, q.limit === undefined ? undefined : offset + q.limit);
      }),

    staircase: (lang) =>
      read(async () => {
        const rows = await driver.exec("SELECT state FROM staircase WHERE lang = ?", [lang]);
        return rows[0] ? json<StaircaseState>(rows[0]["state"]) : null;
      }),

    cardReviewedKeys: (lang, since) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT DISTINCT n.key AS key FROM native_reviews r
             JOIN native_cards c ON c.id = r.card_id
             JOIN native_notes n ON n.id = c.note_id
             WHERE r.lang = ? AND r.at >= ? AND n.key IS NOT NULL
               AND r.source NOT IN ('practice', 'cloze')`,
            [lang, since],
          )
        ).map((r) => String(r["key"])),
      ),

    practiceAnswers: (lang, key) =>
      read(async () => {
        const words = await wordsNow(driver, lang);
        // Of one word: also the answers to the words merged into it.
        const now = key === undefined ? undefined : (words.get(key) ?? key);
        const names =
          now === undefined
            ? []
            : [now, ...[...words].flatMap(([from, to]) => (to === now ? [from] : []))];
        return (
          await driver.exec(
            `SELECT key, kind, result, at, point, topic, from_topic FROM practice_answers
              WHERE lang = ?${now === undefined ? "" : " AND key IN (SELECT value FROM json_each(?))"}
              ORDER BY at, key, kind`,
            now === undefined ? [lang] : [lang, JSON.stringify(names)],
          )
        ).map((r) => ({
          key: words.get(String(r["key"])) ?? String(r["key"]),
          kind: String(r["kind"]),
          result: Number(r["result"]),
          at: Number(r["at"]),
          ...(r["point"] ? { point: String(r["point"]) } : {}),
          ...(r["topic"] ? { topic: String(r["topic"]) } : {}),
          ...(Number(r["from_topic"]) === 1 ? { fromTopic: true as const } : {}),
        }));
      }),

    practiceItems: (lang, keys) =>
      read(async () => {
        const words = await wordsNow(driver, lang);
        const names = keys && [...withMerged(words, keys)];
        // All states as one text: thousands of rows take long to come over from the worker.
        const [row] = await driver.exec(
          `SELECT '[' || group_concat(state, ',' ORDER BY key, skill) || ']' AS states
             FROM practice_items
            WHERE lang = ?${names ? " AND key IN (SELECT value FROM json_each(?))" : ""}`,
          names ? [lang, JSON.stringify(names)] : [lang],
        );
        const states = row?.["states"] == null ? [] : json<ItemState[]>(row["states"]);
        return itemsNow(words, states);
      }),

    practiceDue: (lang) =>
      read(async () => {
        const rows = (await packedRows(
          driver,
          "key, skill, due, last_review, stability",
          "key, skill",
          "FROM practice_items WHERE lang = ?",
          [lang],
        )) as [string, Skill, number, number | null, number][];
        return itemsNow(
          await wordsNow(driver, lang),
          rows.map(([key, skill, due, lastReview, stability]) => ({
            key,
            skill,
            due,
            stability,
            ...(lastReview === null ? {} : { lastReview }),
          })),
        );
      }),

    todayPlan: (lang, day) =>
      read(async () => {
        const rows = await driver.exec(
          "SELECT day, hlc, plan FROM today_plans WHERE lang = ? AND day = ?",
          [lang, day],
        );
        return (await plansOfDays(driver, lang, rows))[0] ?? null;
      }),

    planAt: (lang, at) => read(() => planAt(driver, lang, at)),

    todayPlans: (lang, sinceDay, days) =>
      read(async () =>
        plansOfDays(
          driver,
          lang,
          await driver.exec(
            `SELECT day, hlc, plan FROM today_plans WHERE lang = ? AND day >= ?
              ${days ? "AND EXISTS (SELECT 1 FROM json_each(?) d WHERE abs(d.value - day) <= 43200000)" : ""}
              ORDER BY day`,
            [lang, sinceDay, ...(days ? [JSON.stringify(days)] : [])],
          ),
        ),
      ),

    practiceHistory: (lang, of) => read(() => practiceHistory(driver, lang, of)),

    lastPlansBefore: (lang, day, n) =>
      read(async () =>
        plansOfDays(
          driver,
          lang,
          await driver.exec(
            `SELECT day, hlc, plan FROM today_plans WHERE lang = ? AND day IN
               (SELECT DISTINCT day FROM today_plans WHERE lang = ? AND day < ?
                 ORDER BY day DESC LIMIT ?)
              ORDER BY day`,
            [lang, lang, day, Math.max(0, Math.floor(n))],
          ),
        ),
      ),

    routeMoves: (lang) =>
      read(async () =>
        (
          await driver.exec(
            "SELECT from_stop, to_stop, at FROM route_moves WHERE lang = ? ORDER BY at, id",
            [lang],
          )
        ).map((r) => ({
          from: String(r["from_stop"]) as StopLevel,
          to: String(r["to_stop"]) as StopLevel,
          at: Number(r["at"]),
        })),
      ),

    routeReached: (lang) =>
      read(async () =>
        Object.fromEntries(
          (await driver.exec("SELECT stop, at FROM route_reached WHERE lang = ?", [lang])).map(
            (r) => [String(r["stop"]), Number(r["at"])],
          ),
        ),
      ),

    routeSheetsSeen: (lang) =>
      read(async () => {
        const rows = await driver.exec("SELECT stop FROM route_sheets WHERE lang = ?", [lang]);
        return new Set(rows.map((r) => String(r["stop"]) as StopLevel));
      }),

    startDay: (lang) =>
      read(async () => {
        const rows = await driver.exec("SELECT day FROM start_days WHERE lang = ?", [lang]);
        return rows[0] ? Number(rows[0]["day"]) : null;
      }),

    topicAnswers: (lang, after, before) =>
      read(async () => {
        const rows = (await packedRows(
          driver,
          "topic, result, at",
          "at, id",
          "FROM practice_answers WHERE lang = ? AND at > ? AND at < ? AND topic IS NOT NULL",
          [lang, after ?? Number.MIN_SAFE_INTEGER, before ?? Number.MAX_SAFE_INTEGER],
        )) as [string, number, number][];
        return rows.map(([topic, result, at]) => ({ topic, correct: result > 0, at }));
      }),

    lastUsed: (lang, until) => read(() => lastUsed(driver, lang, until)),

    knownMarks: (lang) =>
      read(async () =>
        (
          await driver.exec("SELECT key, at FROM known_marks WHERE lang = ? ORDER BY at, key", [
            lang,
          ])
        ).map((r) => ({ key: String(r["key"]), at: Number(r["at"]) })),
      ),

    wordsMoved: (lang, since, until) => read(() => wordsMoved(driver, lang, since, until)),

    ignoredMarks: (lang) =>
      read(async () => {
        const rows = await driver.exec(
          // Of the states of one word under its names the newest counts, as in `loadWords`, which
          // works out the states. A change to one is a change to the other.
          `WITH now AS MATERIALIZED (${WORDS_NOW})
           SELECT o.key, o.updated_hlc FROM word_overrides o
             LEFT JOIN now m ON m.key = o.key
            WHERE o.lang = ?1 AND o.state = 'ignored'
              AND NOT EXISTS (SELECT 1 FROM word_overrides n LEFT JOIN now w ON w.key = n.key
                 WHERE n.lang = ?1 AND coalesce(w."to", n.key) = coalesce(m."to", o.key)
                   AND n.state <> 'ignored' AND n.updated_hlc > o.updated_hlc)
            ORDER BY o.key`,
          [lang],
        );
        return rows.map((r) => ({
          key: String(r["key"]),
          at: parseHlc(String(r["updated_hlc"])).ms,
        }));
      }),

    doneDays: (lang) =>
      read(async () => {
        const [row] = await driver.exec(
          `SELECT json_group_array(substr(key, length(?1) + 1)) AS days FROM settings
            WHERE key >= ?1 AND key < ?1 || ';' AND value = 'true'`,
          [`done:${lang}:`],
        );
        return json<string[]>(row?.["days"] ?? "[]")
          .map(Number)
          .filter(Number.isFinite)
          .sort((a, b) => a - b);
      }),

    reviewedCardIds: (lang, since, until) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT DISTINCT r.card_id FROM ${OWN_REVIEWS}
              WHERE r.lang = ? AND r.at >= ? AND r.at < ? ORDER BY r.card_id`,
            [lang, since, until],
          )
        ).map((r) => Number(r["card_id"])),
      ),

    cardAnswers: (lang, since, until) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT r.card_id, r.at, r.rating, r.duration_ms,
                    json_extract(e.payload, '$.via') AS via
               FROM ${OWN_REVIEWS}
              WHERE r.lang = ? AND r.at >= ? AND r.at < ? ORDER BY r.at, r.id`,
            [lang, since, until],
          )
        ).map((r): CardAnswer => ({
          cardId: Number(r["card_id"]),
          at: Number(r["at"]),
          rating: Number(r["rating"]),
          ms: Number(r["duration_ms"]),
          ...(r["via"] === "practice" || r["via"] === "cloze" ? { via: r["via"] } : {}),
        })),
      ),

    planRefsAnswered: (lang, since, until) =>
      read(async () => {
        const rows = await driver.exec(
          `SELECT plan_refs FROM practice_answers
            WHERE lang = ? AND at >= ? AND at < ? AND plan_refs IS NOT NULL`,
          [lang, since, until],
        );
        return new Set(rows.flatMap((r) => json<unknown[]>(r["plan_refs"]).filter(isItemRef)));
      }),

    lastActiveAt: (lang, before) =>
      read(async () => {
        const [row] = await driver.exec(
          "SELECT max(at) AS at FROM last_active WHERE lang = ? AND at < ?",
          [lang, before ?? Number.MAX_SAFE_INTEGER],
        );
        return row?.["at"] == null ? null : Number(row["at"]);
      }),

    answersBetween: (lang, since, until) =>
      read(async () => {
        const words = await wordsNow(driver, lang);
        return (
          await driver.exec(
            `SELECT a.key, a.at, a.topic, a.from_topic, a.plan_refs, a.result,
                    json_extract(e.payload, '$.skill') AS skill, json_extract(e.payload, '$.ms') AS ms
               FROM practice_answers a JOIN events e ON e.id = a.id
              WHERE a.lang = ? AND a.at >= ? AND a.at < ? ORDER BY a.at, a.id`,
            [lang, since, until],
          )
        ).map((r): GivenAnswer => {
          const refs =
            r["plan_refs"] == null ? [] : json<unknown[]>(r["plan_refs"]).filter(isItemRef);
          return {
            key: words.get(String(r["key"])) ?? String(r["key"]),
            skill: String(r["skill"]) as Skill,
            at: Number(r["at"]),
            ms: Number(r["ms"] ?? 0),
            ...(Number(r["result"]) > 0 ? {} : { wrong: true as const }),
            ...(Number(r["from_topic"]) === 1 ? { fromTopic: true as const } : {}),
            ...(r["topic"] == null ? {} : { topic: String(r["topic"]) }),
            ...(refs.length ? { planRefs: refs } : {}),
          };
        });
      }),

    wordsPracticed: (lang, since, until) => read(() => wordsPracticed(driver, lang, since, until)),

    lastAnswerAt: (lang) =>
      read(async () => {
        const [row] = await driver.exec(
          "SELECT max(at) AS at FROM practice_answers WHERE lang = ?",
          [lang],
        );
        return row?.["at"] == null ? null : Number(row["at"]);
      }),

    answerDays: (lang, before, n) => read(() => answerDays(driver, lang, before, n)),

    activity: (sinceMs) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT type,
                    -- "I said it right" counts when the exercise was done.
                    CASE WHEN type = 'ExerciseAnswered'
                          AND json_type(payload, '$.corrects') IS NOT NULL
                      THEN json_extract(payload, '$.at') ELSE created_at END AS done
               FROM events
              WHERE created_at >= ?1 AND done >= ?1 AND type IN
                ('ReadingProgress', 'ExerciseAnswered', 'ClozeAnswered', 'NoteAddedToAnki')
                -- A page passed without being seen is no page read.
                AND coalesce(json_extract(payload, '$.unseen'), 0) = 0
                -- A miss that "I said it right" stands in for is no answer of its own.
                AND (type <> 'ExerciseAnswered' OR id IN (SELECT id FROM practice_answers))
              ORDER BY done`,
            [Math.max(0, Math.floor(sinceMs))],
          )
        )
          .map((r): ActivityEntry => ({
            kind:
              r["type"] === "ReadingProgress"
                ? "page"
                : r["type"] === "NoteAddedToAnki"
                  ? "added"
                  : "exercise",
            at: Number(r["done"]),
          }))
          .concat(
            // Native reviews answered in Vuurtoren (an undone answer is gone from the table).
            (
              await driver.exec(
                `SELECT at FROM native_reviews
                  WHERE source = 'vuurtoren' AND rating > 0 AND at >= ? ORDER BY at`,
                [Math.max(0, Math.floor(sinceMs))],
              )
            ).map((r): ActivityEntry => ({ kind: "review", at: Number(r["at"]) })),
          )
          .sort((a, b) => a.at - b.at),
      ),

    skillAnswers: (lang) =>
      read(async () => {
        const rows = await driver.exec(
          `SELECT json_extract(payload, '$.skill') AS skill, count(*) AS n FROM events
            WHERE type = 'ExerciseAnswered' AND json_extract(payload, '$.lang') = ?
              AND json_extract(payload, '$.fromTopic') IS NOT 1
              AND id IN (SELECT id FROM practice_answers) GROUP BY 1`,
          [lang],
        );
        return new Map(rows.map((r) => [String(r["skill"]) as Skill, Number(r["n"])]));
      }),

    practiceLog: (lang, limit) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT payload FROM events
              WHERE type = 'ExerciseAnswered' AND json_extract(payload, '$.lang') = ?
                AND id IN (SELECT id FROM practice_answers)
              ORDER BY id DESC LIMIT ?`,
            [lang, Math.max(0, Math.floor(limit))],
          )
        ).map((r) => {
          const e = json<Extract<AppEvent, { type: "ExerciseAnswered" }>>(r["payload"]);
          const entry: PracticeLogEntry = {
            key: e.key,
            skill: e.skill,
            kind: e.kind,
            grade: e.grade,
            correct: e.correct,
            ms: e.ms,
            at: e.at,
            ...(e.fromTopic ? { fromTopic: true as const } : {}),
          };
          return entry;
        }),
      ),

    ...serialised(studyQueries(driver, isNative, rememberedKept, now), read),

    ...serialised(courseQueries(driver), read),

    ...serialised(nativeQueries(driver), read),

    textGrammar: (textId) =>
      read(async () => {
        const rows = await driver.exec(
          "SELECT text_id, version, hits FROM text_grammar WHERE text_id = ?",
          [textId],
        );
        return rows[0] ? textGrammar(rows[0]) : null;
      }),

    grammarPlaces: () =>
      read(async () => {
        const rows = (await packedRows(
          driver,
          "t.id, json_extract(h.value, '$.topic'), json_extract(h.value, '$.start')",
          "t.id, h.key",
          `${TEXT_FROM} JOIN text_grammar g ON g.text_id = t.id JOIN json_each(g.hits) h
            WHERE tt.text_id IS NOT NULL`,
          [],
        )) as [string, string, number][];
        return rows.map(([textId, topic, start]) => ({ textId, topic, start }));
      }),

    allTextGrammarTopics: () =>
      read(async () =>
        (
          await driver.exec(
            `SELECT g.text_id,
                    (SELECT json_group_array(json_extract(h.value, '$.topic'))
                       FROM (SELECT value FROM json_each(g.hits) ORDER BY key) h) AS topics
               FROM text_grammar g
               JOIN texts t ON t.id = g.text_id
              ORDER BY t.created_at DESC, t.id DESC`,
          )
        ).map((r) => ({ textId: String(r["text_id"]), topics: json<string[]>(r["topics"]) })),
      ),

    // The analysis cache: this device's language-server results, outside the event log.
    saveTextAnalysis: (analysis) => write(() => writeTextAnalysis(driver, analysis, now(), true)),

    saveTextGrammar: (grammar) => write(() => writeTextGrammar(driver, grammar, now(), true)),

    textExtras: (textId) =>
      read(async () => {
        const r = (
          await driver.exec(
            `SELECT x.text_id, x.content_hash, x.analyzer_version, x.made_at, x.data
               FROM text_extras x JOIN texts t ON t.id = x.text_id AND t.content_hash = x.content_hash
              WHERE x.text_id = ?`,
            [textId],
          )
        )[0];
        return r ? textExtrasOf(r) : null;
      }),

    saveTextExtras: (extras) => write(() => writeTextExtras(driver, extras)),

    analysisStates: () =>
      read(async () =>
        (
          await driver.exec(
            `SELECT tt.text_id, tt.content_hash, tt.analyzer_version, tt.analyzed_at,
                    g.version AS grammar, x.made_at AS extras_at
               FROM text_tokens tt
               JOIN texts t ON t.id = tt.text_id AND t.content_hash = tt.content_hash
               LEFT JOIN text_grammar g ON g.text_id = tt.text_id AND g.content_hash = tt.content_hash
               LEFT JOIN text_extras x ON x.text_id = tt.text_id AND x.content_hash = tt.content_hash
              ORDER BY t.created_at DESC, t.id DESC`,
          )
        ).map((r) => ({
          textId: String(r["text_id"]),
          contentHash: String(r["content_hash"]),
          analyzerVersion: r["analyzer_version"] == null ? null : String(r["analyzer_version"]),
          analyzedAt: Number(r["analyzed_at"]),
          grammar: r["grammar"] == null ? null : Number(r["grammar"]),
          extrasAt: r["extras_at"] == null ? null : Number(r["extras_at"]),
        })),
      ),

    unanalysedTexts: () =>
      read(async () =>
        (
          await driver.exec(
            `SELECT t.id, t.content_hash FROM texts t
               LEFT JOIN text_tokens tt ON tt.text_id = t.id AND tt.content_hash = t.content_hash
              WHERE tt.text_id IS NULL
              ORDER BY t.created_at DESC, t.id DESC`,
          )
        ).map((r) => ({ textId: String(r["id"]), contentHash: String(r["content_hash"]) })),
      ),

    textBundle: (textId) =>
      read(async () => {
        const r = (
          await driver.exec(
            `SELECT tt.content_hash, tt.tokens, tt.analyzer_version, tt.analyzed_at
               FROM text_tokens tt JOIN texts t ON t.id = tt.text_id AND t.content_hash = tt.content_hash
              WHERE tt.text_id = ?`,
            [textId],
          )
        )[0];
        if (!r) return null;
        const hash = String(r["content_hash"]);
        const g = (
          await driver.exec(
            "SELECT version, hits FROM text_grammar WHERE text_id = ? AND content_hash = ?",
            [textId, hash],
          )
        )[0];
        const x = (
          await driver.exec(
            "SELECT text_id, content_hash, analyzer_version, made_at, data FROM text_extras WHERE text_id = ? AND content_hash = ?",
            [textId, hash],
          )
        )[0];
        const analyzerVersion =
          r["analyzer_version"] == null ? null : String(r["analyzer_version"]);
        const extras = x ? textExtrasOf(x) : null;
        return {
          textId,
          contentHash: hash,
          analyzerVersion,
          analyzedAt: Number(r["analyzed_at"]),
          tokens: json<AnalyzedToken[]>(r["tokens"]),
          grammar: g
            ? { version: Number(g["version"]), hits: json<GrammarHit[]>(g["hits"]) }
            : null,
          extras:
            extras && extras.analyzerVersion === analyzerVersion
              ? {
                  madeAt: extras.madeAt,
                  sentences: extras.sentences,
                  ...(extras.mtModel ? { mtModel: extras.mtModel } : {}),
                  ...(extras.englishBy ? { englishBy: extras.englishBy } : {}),
                  ...(extras.glosses ? { glosses: extras.glosses } : {}),
                }
              : null,
        };
      }),

    saveTextBundle: (b) =>
      write(() =>
        driver.transaction(async () => {
          // As an analysis from another device: never over a newer one of this device.
          const stored = await writeTextAnalysis(
            driver,
            {
              textId: b.textId,
              contentHash: b.contentHash,
              tokens: b.tokens,
              analyzerVersion: b.analyzerVersion,
            },
            b.analyzedAt,
          );
          if (!stored) return false;
          if (b.grammar) {
            await writeTextGrammar(
              driver,
              { textId: b.textId, contentHash: b.contentHash, ...b.grammar },
              b.analyzedAt,
            );
          }
          if (b.extras) {
            await writeTextExtras(driver, {
              textId: b.textId,
              contentHash: b.contentHash,
              analyzerVersion: b.analyzerVersion,
              ...b.extras,
            });
          }
          return true;
        }),
      ),

    analyzerSeen: (version) =>
      write(async () => {
        const row = (await driver.exec("SELECT value FROM meta WHERE key = 'analyzers'"))[0];
        const seen = row ? json<Record<string, number>>(row["value"]) : {};
        const at = seen[version];
        if (at !== undefined) return at;
        seen[version] = now();
        await driver.exec(
          "INSERT INTO meta (key, value) VALUES ('analyzers', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          [JSON.stringify(seen)],
        );
        return seen[version];
      }),

    setting: <T>(key: string) =>
      read(async () => {
        const rows = await driver.exec("SELECT value FROM settings WHERE key = ?", [key]);
        return rows[0] ? json<T>(rows[0]["value"]) : undefined;
      }),

    languageProfile: (lang) => read(() => profileOf(lang)),

    shelves: () =>
      read(async () =>
        projectShelves(
          (
            await driver.exec(
              `SELECT * FROM events WHERE type IN (${SHELF_EVENT_TYPES.map(() => "?").join(",")}) ORDER BY id`,
              [...SHELF_EVENT_TYPES],
            )
          ).map(toStored),
        ),
      ),

    putBlob: (bytes, type) =>
      write(async () => {
        const problem = blobProblem(bytes, type);
        if (problem) throw new Error(problem);
        const id = blobId(bytes);
        await driver.exec(
          "INSERT OR IGNORE INTO blobs (id, type, bytes, created_at) VALUES (?,?,?,?)",
          [id, type, bytes, now()],
        );
        return id;
      }),

    getBlob: (id) =>
      read(async () => {
        if (!isBlobId(id)) return null;
        const r = (await driver.exec("SELECT type, bytes FROM blobs WHERE id = ?", [id]))[0];
        const bytes = r?.["bytes"];
        // ArrayBuffer.isView rather than instanceof: the driver's realm may differ (worker, jsdom).
        if (!r || !ArrayBuffer.isView(bytes)) return null;
        return {
          type: String(r["type"]),
          bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        };
      }),

    rebuild: () =>
      write(() =>
        driver
          .transaction(async () => {
            await replayAll();
          })
          .then(() => void (behind = false)),
      ),

    exportEvents: (afterId, limit = 10_000, device = deviceId) =>
      read(async () =>
        (
          await driver.exec(
            `SELECT * FROM events WHERE device_id = ? AND id > ? ORDER BY id LIMIT ?`,
            [device, afterId ?? "", Math.max(1, Math.floor(limit))],
          )
        ).map(toSend),
      ),

    refusedEvents: (afterId, limit = 10_000) =>
      read(async () =>
        (
          await driver.exec(
            // The device id of a clock starts at its 23rd character (`formatHlc`).
            `SELECT * FROM events WHERE id > ? AND substr(hlc, 23) <> device_id ORDER BY id LIMIT ?`,
            [afterId ?? "", Math.max(1, Math.floor(limit))],
          )
        ).map(toSend),
      ),

    eventDevices: () =>
      read(async () =>
        (await driver.exec(`SELECT DISTINCT device_id AS d FROM events ORDER BY d`)).map((r) =>
          String(r["d"]),
        ),
      ),

    importEvents: (incoming, opts = {}) =>
      write(async () => {
        const at = now();
        const valid = incoming.filter((e) => isSyncEvent(e, deviceId, at));
        const ids = valid.map((e) => e.id);
        const held = new Set<string>();
        for (let i = 0; i < ids.length; i += 500) {
          for (const r of await driver.exec(
            "SELECT id FROM events WHERE id IN (SELECT value FROM json_each(?))",
            [JSON.stringify(ids.slice(i, i + 500))],
          )) {
            held.add(String(r["id"]));
          }
        }
        const seen = new Set<string>();
        const fresh = valid
          .filter((e) => !held.has(e.id) && !seen.has(e.id) && seen.add(e.id))
          .sort((a, b) => compareHlc(a.hlc, b.hlc) || (a.id < b.id ? -1 : 1));
        const result: ImportResult = {
          added: fresh.length,
          invalid: incoming.length - valid.length,
          rebuilt: false,
          failed: [],
        };
        const pending =
          (await driver.exec("SELECT 1 AS x FROM meta WHERE key = 'replay_pending'")).length > 0;
        if (fresh.length === 0 && (!pending || opts.deferReplay)) return result;
        const last = (await driver.exec("SELECT hlc FROM events ORDER BY hlc DESC LIMIT 1"))[0]?.[
          "hlc"
        ];
        // A replay already due covers these events too: they are only stored.
        const inOrder =
          !pending &&
          (fresh.length === 0 || typeof last !== "string" || compareHlc(fresh[0]!.hlc, last) > 0);
        for (const e of fresh) hlc.receive(e.hlc);
        await driver.transaction(async () => {
          const facts = new StudyFacts();
          for (const e of fresh) {
            await driver.exec(EVENT_ROW, eventRow(e));
            if (inOrder) {
              const error = await applyGuarded(driver, e, facts);
              if (error !== null) result.failed.push({ id: e.id, error });
            }
          }
          await writeStudyDays(facts);
          if (!inOrder) {
            if (opts.deferReplay) {
              await noteReplay();
            } else {
              result.failed.push(...(await replayAll()));
              result.rebuilt = true;
            }
          }
          if (fresh.some((e) => !canApply(e.event.type, e.v))) {
            await driver.exec(
              "INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            );
          }
        });
        if (fresh.length) inLog(fresh.at(-1)!.hlc);
        if (result.rebuilt) behind = false;
        return result;
      }, ADDS),

    takeJoinedProfiles: (devices, sentId = "") =>
      write(() =>
        driver.transaction(async () => {
          const rows = (
            await driver.exec(
              "SELECT * FROM events WHERE type = 'LanguageProfileSet' ORDER BY hlc, id",
            )
          )
            .map(toSync)
            .flatMap((e) =>
              e.event.type === "LanguageProfileSet" && canApply(e.event.type, e.v)
                ? [{ ...e, profile: e.event.profile }]
                : [],
            );
          const langs = new Set(
            rows.filter((e) => devices.includes(e.deviceId)).map((e) => e.profile.lang),
          );
          const own = rows.filter((e) => e.deviceId === deviceId && e.id > sentId);
          const replaced = own.filter((e) => langs.has(e.profile.lang));
          for (const e of replaced) await driver.exec("DELETE FROM events WHERE id = ?", [e.id]);
          for (const lang of new Set(replaced.map((e) => e.profile.lang))) {
            const newest = rows.findLast((e) => e.profile.lang === lang && !replaced.includes(e))!;
            await driver.exec(
              "INSERT OR REPLACE INTO language_profiles (lang, profile, updated_hlc) VALUES (?,?,?)",
              [lang, JSON.stringify(newest.profile), newest.hlc],
            );
          }
          // The minutes a day, as the app stores them (`KEYS_050` in its liveSettings.ts).
          const key = "settings050.minutesPerDay";
          const minutes = (
            await driver.exec(
              "SELECT * FROM events WHERE type = 'SettingChanged' AND json_extract(payload, '$.key') = ? ORDER BY hlc, id",
              [key],
            )
          ).map(toSync);
          const ownMinutes = minutes.filter((e) => e.deviceId === deviceId && e.id > sentId);
          const gone = minutes.some((e) => devices.includes(e.deviceId)) ? ownMinutes : [];
          if (gone.length > 0) {
            for (const e of gone) await driver.exec("DELETE FROM events WHERE id = ?", [e.id]);
            const { event } = minutes.findLast((e) => !gone.includes(e))!;
            await driver.exec("INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)", [
              key,
              JSON.stringify((event.type === "SettingChanged" && event.value) ?? null),
            ]);
          }
          return {
            found: langs.size,
            replaced: replaced.length + gone.length,
            unsent: own.length + ownMinutes.length - replaced.length - gone.length,
          };
        }),
      ),

    compact: () =>
      write(async () => {
        const result = await driver.transaction(async () => {
          let removed = 0;
          let emptied = 0;
          // Anki snapshots: each replaces the last; only the newest per language matters.
          const newest = new Map<string, string>();
          const snaps = await driver.exec(
            "SELECT id, json_extract(payload, '$.lang') AS lang FROM events WHERE type = 'AnkiSnapshotImported' ORDER BY hlc, id",
          );
          for (const r of snaps) newest.set(String(r["lang"]), String(r["id"]));
          const keep = new Set(newest.values());
          for (const r of snaps) {
            if (keep.has(String(r["id"]))) continue;
            await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
            removed++;
          }
          // Starter words added again: every device that set up its own words added the same
          // starter notes (the same ids), and sync brought each copy to every device. A later
          // copy changes nothing (the notes and cards are inserted or ignored), so an event
          // whose notes and cards were all added before goes. Only Vuurtoren's own adds, never
          // one with reviews or media, and a note taken out (Undo) counts as gone again.
          const adds = await driver.exec(
            `SELECT id, type, json_extract(payload, '$.origin') AS origin,
                    json_array_length(json_extract(payload, '$.reviews')) AS reviews,
                    json_extract(payload, '$.media') AS media,
                    (SELECT json_group_array(json_extract(n.value, '$.id'))
                       FROM json_each(payload, '$.notes') n) AS notes,
                    (SELECT json_group_array(json_extract(c.value, '$.id'))
                       FROM json_each(payload, '$.cards') c) AS cards,
                    (SELECT json_group_array(json_extract(c.value, '$.noteId'))
                       FROM json_each(payload, '$.cards') c) AS cardNotes,
                    json_extract(payload, '$.noteIds') AS removedIds
               FROM events WHERE type IN ('NativeNotesAdded', 'NativeNotesRemoved')
              ORDER BY hlc, id`,
          );
          const notesSeen = new Set<number>();
          /** Cards added, each with its note: they go when the note does. */
          const cardsSeen = new Map<number, number>();
          for (const r of adds) {
            if (r["type"] === "NativeNotesRemoved") {
              const gone = new Set(JSON.parse(String(r["removedIds"] ?? "[]")) as number[]);
              for (const n of gone) notesSeen.delete(n);
              for (const [c, n] of cardsSeen) if (gone.has(n)) cardsSeen.delete(c);
              continue;
            }
            const notes = JSON.parse(String(r["notes"] ?? "[]")) as number[];
            const cards = JSON.parse(String(r["cards"] ?? "[]")) as number[];
            const repeat =
              r["origin"] === "vuurtoren" &&
              !Number(r["reviews"] ?? 0) &&
              r["media"] == null &&
              notes.length > 0 &&
              notes.every((n) => notesSeen.has(n)) &&
              cards.every((c) => cardsSeen.has(c));
            if (repeat) {
              await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
              removed++;
              continue;
            }
            for (const n of notes) notesSeen.add(n);
            const cardNotes = JSON.parse(String(r["cardNotes"] ?? "[]")) as number[];
            cards.forEach((c, i) => cardsSeen.set(c, cardNotes[i]!));
          }
          // Starter revisions written again: an older app wrote the same revision every session.
          // A note's entry changes nothing when the same entry came before it and no other event
          // touched the note since: the note then has the text that entry left (the same text
          // again, or an old text that does not match). A reset that keeps the old English
          // matches again and makes the cards new again, so it stays. A revision goes when all
          // its entries change nothing; the first copy stays.
          const revisions = await driver.exec(
            `SELECT id, type,
                    CASE type WHEN 'NativeNotesRevised' THEN json_extract(payload, '$.notes') END AS revised,
                    CASE type
                      WHEN 'NativeNotesRemoved' THEN json_extract(payload, '$.noteIds')
                      WHEN 'NativeNoteMeaningSet' THEN json_array(json_extract(payload, '$.noteId'))
                      ELSE (SELECT json_group_array(json_extract(n.value, '$.id'))
                              FROM json_each(payload, '$.notes') n)
                    END AS ids
               FROM events
              WHERE type IN ('NativeNotesAdded', 'NativeNotesRemoved', 'NativeNotesFilled',
                             'NativeNotesRevised', 'NativeNoteMeaningSet', 'NativeNotesConverted')
              ORDER BY hlc, id`,
          );
          const lastEntry = new Map<number, string>();
          for (const r of revisions) {
            if (r["type"] !== "NativeNotesRevised") {
              for (const n of JSON.parse(String(r["ids"] ?? "[]")) as number[]) lastEntry.delete(n);
              continue;
            }
            const entries = JSON.parse(String(r["revised"] ?? "[]")) as NativeNoteRevision[];
            const keys = entries.map((n) => JSON.stringify([n.expect, n.set, n.reset === true]));
            const matchesAgain = (n: NativeNoteRevision) =>
              n.set.gloss === n.expect.gloss &&
              (n.set.sentence === undefined || n.set.sentence === (n.expect.sentence ?? ""));
            const repeat =
              entries.length > 0 &&
              entries.every(
                (n, i) => lastEntry.get(n.id) === keys[i] && !(n.reset && matchesAgain(n)),
              );
            if (repeat) {
              await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
              removed++;
              continue;
            }
            entries.forEach((n, i) => lastEntry.set(n.id, keys[i]!));
          }
          // The reader's place: only the newest per text matters.
          const places = await driver.exec(
            "SELECT id, json_extract(payload, '$.textId') AS t FROM events WHERE type = 'ReadingPlace' ORDER BY hlc DESC, id DESC",
          );
          const placed = new Set<string>();
          for (const r of places) {
            const t = String(r["t"]);
            if (!placed.has(t)) {
              placed.add(t);
              continue;
            }
            await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
            removed++;
          }
          // Deleted texts: their analyses and annotations go, their content is emptied (the
          // import stays). A text still deleted loses all of them. A story or news text opened
          // again after its newest delete (replay order: hlc, id) keeps the same id, so only
          // what came before that delete goes.
          const deletes = new Map<string, { h: string; i: string; reopened: boolean }>();
          for (const r of await driver.exec(
            `SELECT id, hlc, type, json_extract(payload, '$.textId') AS t FROM events
              WHERE type IN ('TextDeleted', 'TextImported') ORDER BY hlc, id`,
          )) {
            const t = String(r["t"]);
            if (r["type"] === "TextDeleted")
              deletes.set(t, { h: String(r["hlc"]), i: String(r["id"]), reopened: false });
            else if (deletes.has(t)) deletes.get(t)!.reopened = true;
          }
          if (deletes.size) {
            const gone = `gone AS (SELECT json_extract(value, '$[0]') AS t,
                json_extract(value, '$[1]') AS h, json_extract(value, '$[2]') AS i,
                json_extract(value, '$[3]') AS reopened FROM json_each(?))`;
            const before = "(NOT g.reopened OR e.hlc < g.h OR (e.hlc = g.h AND e.id < g.i))";
            const list = JSON.stringify(
              [...deletes].map(([t, d]) => [t, d.h, d.i, d.reopened ? 1 : 0]),
            );
            const heavy = await driver.exec(
              `WITH ${gone} SELECT e.id FROM events e
                 JOIN gone g ON json_extract(e.payload, '$.textId') = g.t
                WHERE e.type IN ('TextAnalyzed', 'TextGrammarDetected') AND ${before}`,
              [list],
            );
            for (const r of heavy)
              await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
            removed += heavy.length;
            // Their annotations, tombstones included (the ids come from the text's adds).
            const marksOfGone = await driver.exec(
              `WITH ${gone} SELECT e.id FROM events e
                 JOIN (SELECT DISTINCT json_extract(a.payload, '$.annId') AS ann, g.h, g.i,
                              g.reopened
                         FROM events a JOIN gone g ON json_extract(a.payload, '$.textId') = g.t
                        WHERE a.type = 'AnnotationAdded') g
                   ON json_extract(e.payload, '$.annId') = g.ann
                WHERE e.type IN ('AnnotationAdded', 'AnnotationNoteSet', 'AnnotationColorSet',
                                 'AnnotationRemoved') AND ${before}`,
              [list],
            );
            for (const r of marksOfGone)
              await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
            removed += marksOfGone.length;
            const imports = await driver.exec(
              `WITH ${gone} SELECT e.* FROM events e
                 JOIN gone g ON json_extract(e.payload, '$.textId') = g.t
                WHERE e.type = 'TextImported' AND json_extract(e.payload, '$.content') != ''
                  AND ${before}`,
              [list],
            );
            for (const r of imports) {
              // The log is append-only (no UPDATE): the row is replaced, same id and clock.
              const was = json<{ content: string }>(r["payload"]);
              const payload = JSON.stringify({
                ...was,
                content: "",
                words: countWords(was.content),
                chars: was.content.length,
              });
              await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
              await driver.exec(
                "INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES (?,?,?,?,?,?,?)",
                [
                  String(r["id"]),
                  String(r["device_id"]),
                  String(r["hlc"]),
                  String(r["type"]),
                  payload,
                  Number(r["created_at"]),
                  Number(r["v"] ?? 1),
                ],
              );
              emptied++;
            }
          }
          // Annotations: the newest add, and the newest note and color set after it, hold all an
          // annotation is (an add carries its color and note). The newest removal after that add
          // stays as a tombstone, so a device that has the add removes it too. When a removal is
          // the newest event, the add, notes and colors before it go.
          const marks = await driver.exec(
            `SELECT id, type, json_extract(payload, '$.annId') AS ann FROM events
              WHERE type IN ('AnnotationAdded', 'AnnotationNoteSet', 'AnnotationColorSet',
                             'AnnotationRemoved')
              ORDER BY hlc DESC, id DESC`,
          );
          // Newest first: the newest of each type stays until the annotation's newest add, or
          // only the removal when that is its newest event; everything older goes.
          const marked = new Map<string, { done: boolean; types: Set<string> }>();
          for (const r of marks) {
            const ann = String(r["ann"]);
            const type = String(r["type"]);
            const m = marked.get(ann) ?? { done: false, types: new Set<string>() };
            const first = !marked.has(ann);
            marked.set(ann, m);
            if (!m.done && !m.types.has(type)) {
              m.types.add(type);
              m.done = type === "AnnotationAdded" || (first && type === "AnnotationRemoved");
              continue;
            }
            await driver.exec("DELETE FROM events WHERE id = ?", [String(r["id"])]);
            removed++;
          }
          return { removed, emptied };
        });
        // Give the freed space back to the disk (outside the transaction). Best effort: a
        // driver that can't just keeps the free pages for later writes.
        if (result.removed + result.emptied > 0) await driver.exec("VACUUM").catch(() => {});
        return result;
      }),

    syncState: () =>
      read(async () => {
        const r = (await driver.exec("SELECT value FROM meta WHERE key = 'sync_state'"))[0];
        return r ? json<unknown>(r["value"]) : null;
      }),

    setSyncState: (state) =>
      write(async () => {
        await driver.exec(
          "INSERT INTO meta (key, value) VALUES ('sync_state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          [JSON.stringify(state)],
        );
      }, ADDS),

    events: (sinceId) =>
      read(async () =>
        (
          await driver.exec(
            sinceId === undefined
              ? "SELECT * FROM events ORDER BY id"
              : "SELECT * FROM events WHERE id > ? ORDER BY id",
            sinceId === undefined ? [] : [sinceId],
          )
        ).map(toStored),
      ),

    lookedUpKeys: (lang, textId) =>
      read(async () => {
        const rows = await driver.exec(
          `SELECT DISTINCT json_extract(payload, '$.key') AS key, MIN(id) AS first
             FROM events
            WHERE type = 'WordLookedUp'
              AND json_extract(payload, '$.textId') = ?
              AND json_extract(payload, '$.lang') = ?
            GROUP BY key ORDER BY first`,
          [textId, lang],
        );
        return rows.map((r) => String(r["key"]));
      }),

    lookups: (lang) =>
      read(async () => {
        const rows = await driver.exec(
          `SELECT json_extract(payload, '$.key') AS key,
                  json_extract(payload, '$.textId') AS text_id, MAX(hlc) AS last
             FROM events
            WHERE type = 'WordLookedUp' AND json_extract(payload, '$.lang') = ?
              AND json_extract(payload, '$.textId') IS NOT ?
            GROUP BY 1, 2 ORDER BY last`,
          [lang, LESSON_LOOKUP],
        );
        return rows.map((r) => ({
          key: String(r["key"]),
          textId: String(r["text_id"]),
          at: parseHlc(String(r["last"])).ms,
        }));
      }),

    lessonLookups: (lang) =>
      read(async () => {
        const words = await wordsNow(driver, lang);
        // The time of the tap itself: after the clock of a device was ahead, the clocks of its events
        // stay there (`hlc`).
        const rows = await driver.exec(
          `SELECT json_extract(payload, '$.key') AS key, MAX(created_at) AS last
             FROM events
            WHERE type = 'WordLookedUp' AND json_extract(payload, '$.lang') = ?
              AND json_extract(payload, '$.textId') = ?
            GROUP BY 1 ORDER BY last`,
          [lang, LESSON_LOOKUP],
        );
        // Oldest first, so of the names of one word the last time stays.
        return new Map(
          rows.map((r) => {
            const key = String(r["key"]);
            return [words.get(key) ?? key, Number(r["last"])];
          }),
        );
      }),

    lastSnapshot: (lang) =>
      read(async () => {
        const rows = await driver.exec("SELECT value FROM meta WHERE key = ?", [
          `snapshot:${lang}`,
        ]);
        return rows[0] ? json<{ at: number; sources: string[] }>(rows[0]["value"]) : null;
      }),

    hasNewerEvents: () =>
      read(
        async () =>
          (await driver.exec("SELECT 1 AS x FROM meta WHERE key = 'unapplied_events'")).length > 0,
      ),

    eventCount: () =>
      read(async () => Number((await driver.exec("SELECT count(*) AS c FROM events"))[0]?.["c"])),

    // max(rowid) is O(1) on a rowid table; events are never deleted (append-only triggers).
    head: () =>
      read(async () => ({
        deviceId,
        seq: Number((await driver.exec("SELECT max(rowid) AS s FROM events"))[0]?.["s"] ?? 0),
      })),

    conversationEvents: () =>
      read(async () =>
        (
          await driver.exec(
            "SELECT * FROM events WHERE type IN ('ConversationStarted','MessageAdded') ORDER BY id",
          )
        ).map(toStored),
      ),

    generatedSentences: (lang) =>
      read(async () =>
        projectGeneratedSentences(
          (
            await driver.exec(
              "SELECT * FROM events WHERE type = 'SentencesGenerated' AND json_extract(payload, '$.lang') = ? ORDER BY id",
              [lang],
            )
          ).map(toStored),
        ),
      ),

    suggestedWords: (lang) =>
      read(async () =>
        projectSuggestedWords(
          (
            await driver.exec(
              "SELECT * FROM events WHERE type IN ('WordSuggested','WordSuggestionDismissed') AND json_extract(payload, '$.lang') = ? ORDER BY id",
              [lang],
            )
          ).map(toStored),
        ),
      ),

    examAttempts: (lang) =>
      read(async () =>
        projectExamAttempts(
          (
            await driver.exec(
              "SELECT * FROM events WHERE type = 'ExamAttempt' AND json_extract(payload, '$.lang') = ? ORDER BY id",
              [lang],
            )
          ).map(toStored),
          lang,
        ),
      ),

    exclusive: (fn) => write(fn),

    writeKept: async () => {
      // In parts: what a screen reads meanwhile comes between them.
      while (left.length) await write(() => writeLeft(false, WRITE_KEPT_MS));
    },

    replayDue: () =>
      read(async () =>
        !(await has("replay_pending")) ? "none" : (await isShort()) ? "short" : "long",
      ),

    quiet: async (ms, atMost) => {
      const until = performance.now() + atMost;
      const isQuiet = () => open === 0 && performance.now() - quietFrom >= ms;
      const from = performance.now();
      while (performance.now() < until && !(isQuiet() && performance.now() - from >= ms))
        await new Promise((done) => setTimeout(done, 100));
    },

    close: () => write(() => driver.close()),
  };

  // What is worked out from the log is made again, once a start at most, for any of these reasons:
  // a sync stopped before its replay (the replay clears the note);
  const noted = await has("replay_pending");
  // the log keeps events of a newer app version, and this version understands them all;
  const understood =
    (await has("unapplied_events")) &&
    (await driver.exec("SELECT type, max(v) AS v FROM events GROUP BY type")).every((r) =>
      canApply(String(r["type"]), Number(r["v"])),
    );
  // the meaning of a projection changed (PROJECTION_VERSION), or the time zone, on which the study
  // days depend.
  const pv = (await driver.exec("SELECT value FROM meta WHERE key = 'projection_version'"))[0];
  const zone = (await driver.exec("SELECT value FROM meta WHERE key = 'study_zone'"))[0];
  const changed =
    !pv ||
    json<number>(pv["value"]) !== PROJECTION_VERSION ||
    (startZone !== undefined && zone?.["value"] !== JSON.stringify(startZone));
  // Tables of another version can't be shown.
  const unreadable = understood || changed || wasVersion !== SCHEMA_VERSION;
  const late = left.length > 0 && (await writeLeft(unreadable, WRITE_KEPT_MS));
  // Without the profile the app would take the learner for a new one.
  const profileMissing = async () =>
    (await driver.exec("SELECT 1 AS x FROM language_profiles LIMIT 1")).length === 0 &&
    (await driver.exec("SELECT 1 AS x FROM events WHERE type = 'LanguageProfileSet' LIMIT 1"))
      .length > 0;
  // Else a long replay runs behind the first screen, when the host asks for it.
  behind = (noted || late) && !unreadable && !(await isShort()) && !(await profileMissing());
  if (unreadable || ((noted || late) && !behind)) {
    const hasEvents = (await driver.exec("SELECT 1 AS x FROM events LIMIT 1")).length > 0;
    // The speed test (today-speed.e2e.ts) times this rebuild; its init script sets the flag.
    const timing =
      (globalThis as { __vuurtorenTiming?: unknown }).__vuurtorenTiming === true && hasEvents;
    if (timing) performance.mark("projections:start");
    if (hasEvents || noted || late) await repo.rebuild();
    if (timing) performance.measure("projections:rebuild", "projections:start");
    if (understood) await driver.exec("DELETE FROM meta WHERE key = 'unapplied_events'");
    const made = {
      projection_version: PROJECTION_VERSION,
      // Not when the zone changed meanwhile: the next start counts the days again.
      study_zone: opts.timeZone?.() === startZone ? startZone : undefined,
    };
    for (const [key, value] of Object.entries(made))
      if (value !== undefined)
        await driver.exec(
          "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          [key, JSON.stringify(value)],
        );
  }
  return repo;
}
