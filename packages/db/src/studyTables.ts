/**
 * The tables Today reads, so that it does not have to go through years of answers:
 * `word_rung`, `topic_score`, `study_day` and `last_active`.
 *
 * An event says what it adds as `StudyFact`s, and `writeStudyTables` works the rows out from the
 * facts, for one event as well as for a whole log. The rungs, the scores and the pace of a day are
 * read again from the answers of that word, topic or day, so the order the answers come in makes no
 * difference. The other counts of a day are sums.
 *
 * A word that was merged into another one counts as that one (`wordsNow`), in its rungs and in the
 * items of a day. When the events change which word is which, the rows of those words and the days
 * of their answers are made again.
 */
import {
  type EloAnswer,
  type ItemRef,
  type Rung,
  type TopicScore,
  type WordSteps,
  OPEN_DAYS,
  RUNG_OF_KIND,
  rungsReached,
  isItemRef,
  nextStudyDayStart,
  studyDayStart,
  topicScore,
} from "@app/core";
import { WORDS_NOW, withMerged, wordsNow } from "./cards-merge.js";
import { insertMany, packedRows } from "./driver-core.js";
import { OWN_REVIEWS } from "./today.js";
import type { AppEvent, Remembered, SqlDriver, SqlValue, StudyDay } from "./types.js";

/** What one event adds to the study day of `at`. Without counts, the learner was only active. */
export interface StudyFact {
  lang: string;
  at: number;
  /** Graded answers, in any part of the app. */
  answers?: number;
  /** An answer that another one stands in for: it no longer counts. */
  takenBack?: true;
  /** A review on the Review screen, or -1 for one taken back. */
  reviews?: number;
  pages?: number;
  /** The word of an exercise answer, which counts for its rungs. */
  key?: string;
  /** The grammar topic of an exercise answer. */
  topic?: string;
  /** An exercise answer: it counts for the pace of the day. */
  lesson?: true;
}

type Words = ReadonlyMap<string, string>;

/** What one or several events add. */
export class StudyFacts {
  readonly list: StudyFact[] = [];
  /** Per language, the merged words as they were before the events. */
  readonly before = new Map<string, Words>();

  push(fact: StudyFact): void {
    this.list.push(fact);
  }

  /** Call before an event that can change which word is which. */
  async wordsBefore(driver: SqlDriver, lang: string): Promise<void> {
    if (!this.before.has(lang)) this.before.set(lang, await wordsNow(driver, lang));
  }
}

/** An answer counts at most this long for the pace (spec S12). */
const ANSWER_MAX_MS = 60_000;

const QUARTER_MS = 15 * 60_000;

const whole = (n: unknown): number => (Number.isFinite(n) ? Math.round(n as number) : 0);

/** Puts `value` in the set that `map` holds for `lang`. */
function put<T>(map: Map<string, Set<T>>, lang: string, value: T): void {
  const set = map.get(lang);
  if (set) set.add(value);
  else map.set(lang, new Set([value]));
}

/**
 * Brings the tables up to date with `facts`, whose events are in the other tables already. False
 * when there was nothing to write.
 */
export async function writeStudyTables(driver: SqlDriver, facts: StudyFacts): Promise<boolean> {
  const days = new Map<string, { lang: string } & StudyDay>();
  /** The latest activity of each quarter of an hour. */
  const quarters = new Map<string, [lang: string, quarter: number, at: number]>();
  const keys = new Map<string, Set<string>>();
  const topics = new Map<string, Set<string>>();
  const lessons = new Map<string, Set<number>>();
  for (const f of facts.list) {
    // From a broken event: no language, no time, or one no clock can show. It must not stop an
    // import or a rebuild.
    if (typeof f.lang !== "string") continue;
    const day = studyDayStart(f.at);
    if (typeof f.at !== "number" || !Number.isFinite(day)) continue;
    const quarter = Math.floor(f.at / QUARTER_MS);
    const last = quarters.get(`${quarter} ${f.lang}`)?.[2] ?? -Infinity;
    if (f.at > last) quarters.set(`${quarter} ${f.lang}`, [f.lang, quarter, f.at]);
    const id = `${day} ${f.lang}`;
    let d = days.get(id);
    if (!d) days.set(id, (d = { lang: f.lang, day, answers: 0, reviews: 0, pages: 0 }));
    d.answers += f.takenBack ? -1 : Math.max(0, whole(f.answers));
    d.reviews += whole(f.reviews);
    d.pages += whole(f.pages);
    if (f.key !== undefined) put(keys, f.lang, f.key);
    if (f.topic !== undefined) put(topics, f.lang, f.topic);
    if (f.lesson) put(lessons, f.lang, day);
  }
  const words = new Map<string, Words>();
  /** Words that are another one since, or a word of their own again. */
  const changed = new Map<string, Set<string>>();
  for (const [lang, before] of facts.before) {
    const now = await wordsNow(driver, lang);
    words.set(lang, now);
    for (const key of [...before.keys(), ...now.keys()]) {
      if (before.get(key) === now.get(key)) continue;
      for (const k of [key, before.get(key), now.get(key)]) if (k) put(changed, lang, k);
    }
  }
  if (days.size === 0 && changed.size === 0) return false;
  await driver.exec(
    `INSERT INTO last_active (lang, quarter, at)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
        FROM json_each(?) WHERE true
      ON CONFLICT(lang, quarter) DO UPDATE SET at = excluded.at WHERE excluded.at > at`,
    [JSON.stringify([...quarters.values()])],
  );
  await driver.exec(
    `INSERT INTO study_day (lang, day, answers, reviews, pages)
        SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]')
          FROM json_each(?) WHERE true
        ON CONFLICT(lang, day) DO UPDATE SET answers = answers + excluded.answers,
          reviews = reviews + excluded.reviews, pages = pages + excluded.pages`,
    [JSON.stringify([...days.values()].map((d) => [d.lang, d.day, d.answers, d.reviews, d.pages]))],
  );
  for (const [lang, set] of changed) {
    for (const day of await daysOf(driver, lang, set)) put(lessons, lang, day);
    for (const key of set) put(keys, lang, key);
    await driver.exec(
      "DELETE FROM word_rung WHERE lang = ? AND key IN (SELECT value FROM json_each(?))",
      [lang, JSON.stringify([...set])],
    );
  }
  for (const lang of new Set([...lessons.keys(), ...keys.keys()]))
    if (!words.has(lang)) words.set(lang, await wordsNow(driver, lang));
  for (const [lang, set] of lessons) await writePace(driver, lang, set, words.get(lang)!);
  for (const [lang, set] of keys) await writeRungs(driver, lang, set, words.get(lang)!);
  for (const [lang, set] of topics) await writeScores(driver, lang, set);
  return true;
}

/** The study days on which one of `keys` was answered. */
async function daysOf(
  driver: SqlDriver,
  lang: string,
  keys: ReadonlySet<string>,
): Promise<number[]> {
  const rows = await driver.exec(
    `SELECT at FROM practice_answers
      WHERE lang = ? AND key IN (SELECT value FROM json_each(?)) AND from_topic = 0`,
    [lang, JSON.stringify([...keys])],
  );
  return rows.map((r) => studyDayStart(Number(r["at"]))).filter(Number.isFinite);
}

/** The answer times and the items of each of `days`, from its answers. */
async function writePace(
  driver: SqlDriver,
  lang: string,
  days: ReadonlySet<number>,
  words: Words,
): Promise<void> {
  const from = Math.min(...days);
  const until = nextStudyDayStart(Math.max(...days));
  const rows = await driver.exec(
    `SELECT a.at, a.key, a.from_topic, a.topic, a.plan_refs,
            json_extract(e.payload, '$.skill') AS skill, json_extract(e.payload, '$.ms') AS ms
       FROM practice_answers a JOIN events e ON e.id = a.id
      WHERE a.lang = ? AND a.at >= ? AND a.at < ?`,
    [lang, from, until],
  );
  const byDay = new Map([...days].map((d) => [d, { ms: 0, items: new Set<string>() }]));
  for (const [i, r] of rows.entries()) {
    const d = byDay.get(studyDayStart(Number(r["at"])));
    if (!d) continue;
    d.ms += Math.min(ANSWER_MAX_MS, Math.max(0, whole(Number(r["ms"]))));
    for (const item of itemsOf(r, i, words)) d.items.add(item);
  }
  // The rows are there already. An UPDATE from the list reads the whole list again for each day of
  // the language.
  await driver.exec(
    `INSERT INTO study_day (lang, day, answers, reviews, pages, ms, items)
      SELECT ?, json_extract(value, '$[0]'), 0, 0, 0, json_extract(value, '$[1]'), json_extract(value, '$[2]')
        FROM json_each(?) WHERE true
      ON CONFLICT(lang, day) DO UPDATE SET ms = excluded.ms, items = excluded.items`,
    [lang, JSON.stringify([...byDay].map(([day, d]) => [day, d.ms, d.items.size]))],
  );
}

/**
 * A word in one skill is one item however often it was answered. A grammar exercise is one each, or
 * the plan refs it did, and its second go, which names no topic, is none.
 */
function itemsOf(r: Record<string, SqlValue>, i: number, words: Words): string[] {
  const key = String(r["key"]);
  if (Number(r["from_topic"]) !== 1) return [`${words.get(key) ?? key}\u0000${String(r["skill"])}`];
  if (r["topic"] == null) return [];
  const refs =
    r["plan_refs"] == null
      ? []
      : (JSON.parse(String(r["plan_refs"])) as unknown[]).filter((x): x is ItemRef => isItemRef(x));
  return refs.length > 0 ? refs : [`answer ${i}`];
}

/** The rungs of `keys` with the days they were answered right on. */
async function writeRungs(
  driver: SqlDriver,
  lang: string,
  keys: ReadonlySet<string>,
  words: Words,
): Promise<void> {
  const rows = (await packedRows(
    driver,
    "key, kind, at",
    "at, id",
    `FROM practice_answers WHERE lang = ? AND key IN (SELECT value FROM json_each(?))
      AND result = 1 AND from_topic = 0`,
    [lang, JSON.stringify([...withMerged(words, keys)])],
  )) as [string, EloAnswer["kind"], number][];
  const answers = new Map<string, Pick<EloAnswer, "kind" | "at">[]>();
  for (const [was, kind, at] of rows) {
    const key = words.get(was) ?? was;
    const list = answers.get(key);
    if (list) list.push({ kind, at });
    else answers.set(key, [{ kind, at }]);
  }
  await insertMany(
    driver,
    "INSERT OR REPLACE INTO word_rung (lang, key, rung, right_days, last_day, reached_at)",
    6,
    [...answers].flatMap(([key, list]) =>
      rungsReached(list).map((r) => [lang, key, r.rung, r.rightDays, r.lastDay, r.reachedAt]),
    ),
  );
}

/** The score of each of `topics`, from all its answers. */
async function writeScores(
  driver: SqlDriver,
  lang: string,
  topics: ReadonlySet<string>,
): Promise<void> {
  const rows = (await packedRows(
    driver,
    "topic, result, at",
    "at, id",
    `FROM practice_answers
      WHERE lang = ? AND topic IN (SELECT value FROM json_each(?)) AND topic IS NOT NULL`,
    [lang, JSON.stringify([...topics])],
  )) as [string, number, number][];
  const answers = new Map<string, { correct: boolean; at: number }[]>();
  for (const [topic, result, at] of rows) {
    if (!Number.isFinite(studyDayStart(at))) continue;
    const list = answers.get(topic);
    if (list) list.push({ correct: result > 0, at });
    else answers.set(topic, [{ correct: result > 0, at }]);
  }
  await insertMany(
    driver,
    `INSERT OR REPLACE INTO topic_score
       (lang, topic, state, answers, "window", "right", last_at, refresh_on, in_progress_since)`,
    9,
    [...answers].map(([topic, list]) => {
      // What depends on the time of the read (percent, refreshDue) is worked out then.
      const s = topicScore(list, 0);
      return [
        lang,
        topic,
        s.state,
        s.answers,
        s.window,
        s.right,
        s.lastAt,
        s.refreshOn,
        s.inProgressSince,
      ];
    }),
  );
}

const earlier = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? (a ?? b) : Math.min(a, b);

const orNull = (v: SqlValue | undefined): number | null => (v == null ? null : Number(v));

/** `from`: where a Hard can be half a right answer, else 0 (a flashcard). */
type Answer = readonly [key: string, at: number, rating: number, from: number];
const BLANK = 1;
const LESSON = 2;

/**
 * What `remembered` asks of an answer, as the last digit of its time in the read of all cards: Again,
 * no right answer (or one with a hint), a right one, and a right one in a lesson.
 */
const GIVEN = `CASE WHEN r.rating = 1 THEN 1
  WHEN r.source = 'practice' THEN CASE WHEN r.rating > 2 THEN 4 ELSE 2 END
  WHEN r.source = 'cloze' AND r.rating = 2 THEN 2 ELSE 3 END`;
/** The rating and place that count the same as each of `GIVEN`. */
const AS_GIVEN: Readonly<Record<number, readonly [rating: number, from: number]>> = {
  1: [1, 0],
  2: [2, LESSON],
  3: [3, 0],
  4: [3, LESSON],
};

/**
 * The answers of each word by time, from the text of each card (the ms after `since`, then a digit of
 * `GIVEN`). `unsure`: words with two answers of the same moment, or with a time that is no whole
 * number, which are read by themselves.
 */
function answersOf(
  cards: readonly (readonly [key: string, again: number | null, list: string])[],
  since: number,
): { given: Answer[]; unsure: Set<string> } {
  const words = new Map<string, Answer[]>();
  const unsure = new Set<string>();
  for (const [key, again, list] of cards) {
    let answers = words.get(key);
    if (!answers) words.set(key, (answers = []));
    for (const text of list.split(",")) {
      const n = Number(text);
      const as = AS_GIVEN[n % 10];
      const at = since + Math.floor(n / 10);
      if (!as || !Number.isSafeInteger(n)) unsure.add(key);
      else if (at > (again ?? 0)) answers.push([key, at, as[0], as[1]]);
    }
  }
  for (const [key, answers] of words) {
    answers.sort((a, b) => a[1] - b[1]);
    if (answers.some((a, i) => a[1] === answers[i - 1]?.[1])) unsure.add(key);
  }
  return { given: [...words.values()].flat(), unsure };
}

const DAY_MS = 86_400_000;

/** `studyDayStart` for thousands of times: it is slow, so it is worked out once for a day. */
export function studyDays(): (at: number) => number {
  /** The study days in each day of UTC, whatever the time zone and its clock changes. */
  const starts = new Map<number, number[]>();
  return (at) => {
    const n = Math.floor(at / DAY_MS);
    let days = starts.get(n);
    if (!days) {
      days = [studyDayStart(n * DAY_MS)];
      for (;;) {
        const next = nextStudyDayStart(days.at(-1)!);
        if (!(next < (n + 1) * DAY_MS)) break;
        days.push(next);
      }
      starts.set(n, days);
    }
    let day = days[0]!;
    for (const d of days) if (d <= at) day = d;
    return day;
  };
}

/** See `Repository.remembered`: from the answers on the cards, those of each word in the order they were given. */
function rememberedOf(
  answers: readonly Answer[],
  /** The word and study day of each right answer with a hint. */
  helped: ReadonlySet<string>,
): Map<string, Remembered> {
  const words = new Map<string, Remembered>();
  /** The day of the last answer so far, and whether the word is remembered on it. */
  const last = new Map<string, { day: number; counts: boolean }>();
  const studyDayOf = studyDays();
  for (const [key, at, rating, from] of answers) {
    const day = studyDayOf(at);
    if (!Number.isFinite(day)) continue;
    let w = words.get(key);
    if (!w) {
      w = { rightDays: 0, reachedAt: null, firstAt: at, lastAt: at, again: null };
      words.set(key, w);
    }
    // Hard is a right answer only on a flashcard. In a reader's blank it is one with a hint. A
    // lesson saved a miss or a hint as Hard, and 0.5.0 to 0.5.2 saved a hint as Good too. An answer
    // that is not right still is the first one of its day.
    const right = rating > (from ? 2 : 1) && !(from === LESSON && helped.has(`${day} ${key}`));
    const had = last.get(key);
    let counts = had?.day === day ? had.counts : right;
    if (counts && had?.day !== day && ++w.rightDays === OPEN_DAYS) w.reachedAt = at;
    if (rating === 1) {
      w.again = at;
      // Again takes the day, also after a right answer (303).
      if (counts && --w.rightDays < OPEN_DAYS) w.reachedAt = null;
      counts = false;
    }
    last.set(key, { day, counts });
    w.lastAt = at;
  }
  return words;
}

/** Events that change nothing that `remembered` reads, or only the words that they name. */
const KEEPS_REMEMBERED: ReadonlySet<string> = new Set<AppEvent["type"]>([
  "CardReviewed",
  "ClozeAnswered",
  "ExerciseAnswered",
  "ReadingPlace",
  "ReadingProgress",
  "SentencesGenerated",
  "SettingChanged",
  "StaircaseUpdated",
  "TextRangeSeen",
  "TodayPlanned",
  "WordLookedUp",
  "WordStateSet",
]);
/** With more new events than this all answers are read again. */
const MOST_NEW = 500;

/** What `remembered` found for all words of a language, up to the event at `seq`. */
interface KeptRemembered {
  /** The study day and the time zone of the read. */
  of: string;
  seq: number;
  words: ReadonlyMap<string, Remembered>;
}

/** By their first answer, so that every read gives the same order. */
const inOrder = (words: Iterable<[string, Remembered]>): Map<string, Remembered> =>
  new Map(
    [...words].sort(([k, a], [l, b]) => a.firstAt - b.firstAt || (k < l ? -1 : k > l ? 1 : 0)),
  );

/**
 * Read queries (unserialised: the repository wraps them in its mutex). `isNative` says whether the
 * words of a language are in Vuurtoren. `kept` holds the answers of `remembered`, by language: a
 * write that is not only new events in the log has to empty it.
 */
export function studyQueries(
  driver: SqlDriver,
  isNative: (lang: string) => Promise<boolean>,
  kept = new Map<string, KeptRemembered>(),
  now: () => number = Date.now,
) {
  /**
   * Read from the answers and not stored, so it is right after an undo, a merge, a sync and in
   * another time zone. The answer for all words is kept for the study day: the events since then,
   * of this app or of another program, say which words are read again.
   */
  async function remembered(
    lang: string,
    keys?: readonly string[],
  ): Promise<Map<string, Remembered>> {
    if (!(await isNative(lang))) return new Map();
    if (keys) return (await readRemembered(lang, keys)).words;
    const of = `${studyDayStart(now())} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    const had = kept.get(lang);
    const next =
      (had?.of === of && (await broughtUpToDate(lang, had))) ||
      ({ of, ...(await readRemembered(lang)) } satisfies KeptRemembered);
    kept.set(lang, next);
    return new Map(next.words);
  }

  /** `had` with the words of the events since then read again, or null when that is not enough. */
  async function broughtUpToDate(
    lang: string,
    had: KeptRemembered,
  ): Promise<KeptRemembered | null> {
    const events = await driver.exec(
      `SELECT rowid AS seq, type, CASE type
                WHEN 'CardReviewed' THEN coalesce(json_extract(payload, '$.corrects'), id)
                WHEN 'ExerciseAnswered' THEN json_extract(payload, '$.key') END AS of
         FROM events WHERE rowid > ? ORDER BY rowid LIMIT ${MOST_NEW + 1}`,
      [had.seq],
    );
    if (events.length === 0) return had;
    if (events.length > MOST_NEW || events.some((e) => !KEEPS_REMEMBERED.has(String(e["type"]))))
      return null;
    const seq = Number(events.at(-1)!["seq"]);
    const named = (type: AppEvent["type"]) =>
      events.flatMap((e) => (e["type"] === type ? [String(e["of"])] : []));
    const reviews = named("CardReviewed");
    // An exercise says that a right answer in a lesson had a hint.
    const exercises = named("ExerciseAnswered");
    const keys = new Set(exercises);
    if (exercises.length > 0) {
      const words = await wordsNow(driver, lang);
      for (const key of exercises) keys.add(words.get(key) ?? key);
    }
    if (reviews.length > 0)
      for (const row of await driver.exec(
        `SELECT DISTINCT n.key FROM native_reviews r
           JOIN native_cards c ON c.id = r.card_id
           JOIN native_notes n ON n.id = c.note_id AND n.key IS NOT NULL
          WHERE r.id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(reviews)],
      ))
        keys.add(String(row["key"]));
    if (keys.size === 0) return { ...had, seq };
    const words = new Map(had.words);
    for (const key of keys) words.delete(key);
    const { words: read } = await readRemembered(lang, [...keys]);
    return { ...had, seq, words: inOrder([...words, ...read]) };
  }

  /** `seq`: the newest event at the read of all words. */
  async function readRemembered(
    lang: string,
    keys?: readonly string[],
  ): Promise<{ seq: number; words: Map<string, Remembered> }> {
    const answers = (columns: string, from: string, params: readonly SqlValue[]) =>
      packedRows(
        driver,
        `${columns}, r.at, r.rating,
          CASE r.source WHEN 'practice' THEN ${LESSON} WHEN 'cloze' THEN ${BLANK} ELSE 0 END`,
        "r.at, r.id",
        `FROM ${from} WHERE r.lang = ? AND r.rating > 0`,
        [...params, lang],
      );
    /** `answers`, and the word and study day of each right answer with a hint, when a lesson gave any. */
    const withHelp = async (answers: readonly Answer[]) => {
      const helped = new Set<string>();
      if (answers.some(([, , rating, from]) => from === LESSON && rating > 2)) {
        const words = await wordsNow(driver, lang);
        // Of the words asked only, under each of their names.
        const names = keys && [...withMerged(words, keys)];
        const half = (await packedRows(
          driver,
          "key, at",
          "at",
          `FROM practice_answers INDEXED BY practice_answers_key
            WHERE lang = ? AND result = 0.5 AND from_topic = 0
              ${names ? "AND key IN (SELECT value FROM json_each(?))" : ""}`,
          names ? [lang, JSON.stringify(names)] : [lang],
        )) as [string, number][];
        for (const [key, at] of half) helped.add(`${studyDayStart(at)} ${words.get(key) ?? key}`);
      }
      return [answers, helped] as const;
    };
    if (keys) {
      // CROSS JOIN: the words asked first, so that each finds its cards and answers by the index.
      const rows = await answers(
        "n.key",
        `(SELECT DISTINCT value AS key FROM json_each(?)) k
          CROSS JOIN native_notes n ON n.key = k.key AND n.lang = ?
          CROSS JOIN native_cards c ON c.note_id = n.id
          CROSS JOIN native_reviews r ON r.card_id = c.id AND +r.at > coalesce(c.again_at, 0)`,
        [JSON.stringify(keys), lang],
      );
      const words = rememberedOf(...(await withHelp(rows as unknown as Answer[])));
      return { seq: 0, words: inOrder(words) };
    }
    // A row for each card, so that its word comes once: with a join for each of 50,000 answers this
    // takes three times as long.
    const [row] = await driver.exec(
      `SELECT json_group_array(json_array(n.key, c.again_at, g.list)) AS list,
              (SELECT min(at) FROM native_reviews WHERE lang = ?1) AS since,
              (SELECT max(rowid) FROM events) AS seq
         FROM (SELECT r.card_id, group_concat((r.at - s.since) || ${GIVEN}) AS list
                 FROM (SELECT min(at) AS since FROM native_reviews WHERE lang = ?1) s
                 CROSS JOIN native_reviews r INDEXED BY native_reviews_lang
                WHERE r.lang = ?1 AND r.rating > 0 GROUP BY r.card_id) g
         JOIN native_cards c ON c.id = g.card_id AND c.lang = ?1
         JOIN native_notes n ON n.id = c.note_id AND n.key IS NOT NULL`,
      [lang],
    );
    const since = Number(row?.["since"] ?? 0);
    const cards = JSON.parse(String(row?.["list"] ?? "[]")) as [string, number | null, string][];
    const { given, unsure } = answersOf(cards, since);
    const words = rememberedOf(...(await withHelp(given)));
    // The time alone does not say which of these answers came first; their ids do.
    if (unsure.size > 0)
      for (const [key, r] of (await readRemembered(lang, [...unsure])).words) words.set(key, r);
    return { seq: Number(row?.["seq"] ?? 0), words: inOrder(words) };
  }

  return {
    remembered,

    async cardPaceDays(
      lang: string,
      before: number,
      days: number,
    ): Promise<{ cards: number; ms: number }[]> {
      const rows = (await packedRows(
        driver,
        "r.at, r.card_id, r.duration_ms",
        "r.at DESC",
        `FROM ${OWN_REVIEWS}
          WHERE r.lang = ?1 AND r.at < ?2 AND r.source = 'vuurtoren'
            AND r.at >= (SELECT min(day) FROM (SELECT day FROM study_day
                          WHERE lang = ?1 AND day < ?2 AND reviews > 0 ORDER BY day DESC LIMIT ?3))`,
        [lang, before, days],
      )) as [number, number, number | null][];
      const byDay = new Map<number, { cards: Set<number>; ms: number }>();
      for (const [at, card, ms] of rows) {
        const day = studyDayStart(at);
        let d = byDay.get(day);
        if (!d) byDay.set(day, (d = { cards: new Set(), ms: 0 }));
        d.cards.add(card);
        d.ms += Math.min(ANSWER_MAX_MS, Math.max(0, whole(Number(ms))));
      }
      return [...byDay.values()].slice(0, days).map((d) => ({ cards: d.cards.size, ms: d.ms }));
    },

    async rungDays(
      lang: string,
      keys: readonly string[],
    ): Promise<Map<string, { rung: Rung; rightDays: number; lastDay: number }[]>> {
      const rows = (await packedRows(
        driver,
        "key, rung, right_days, last_day",
        "key, rung",
        "FROM word_rung WHERE lang = ? AND key IN (SELECT value FROM json_each(?))",
        [lang, JSON.stringify(keys)],
      )) as [string, Rung, number, number][];
      const words = new Map<string, { rung: Rung; rightDays: number; lastDay: number }[]>();
      for (const [key, rung, rightDays, lastDay] of rows) {
        const of = { rung, rightDays, lastDay };
        const list = words.get(key);
        if (list) list.push(of);
        else words.set(key, [of]);
      }
      return words;
    },

    async passedRungs(lang: string, keys?: readonly string[]): Promise<Map<string, Rung>> {
      const rows = await driver.exec(
        `SELECT key, max(rung) AS rung FROM word_rung
          WHERE lang = ? ${keys ? "AND key IN (SELECT value FROM json_each(?))" : ""}
            AND reached_at IS NOT NULL GROUP BY key`,
        keys ? [lang, JSON.stringify(keys)] : [lang],
      );
      const passed = new Map(rows.map((r) => [String(r["key"]), Number(r["rung"]) as Rung]));
      for (const [key, { reachedAt }] of await remembered(lang, keys))
        if (reachedAt !== null && !passed.has(key)) passed.set(key, 1);
      return passed;
    },

    async wordSteps(lang: string): Promise<WordSteps[]> {
      const reached = (rung: Rung) => `max(CASE WHEN r.rung = ${rung} THEN r.reached_at END)`;
      const rows = (await packedRows(
        driver,
        "key, first_at, r1, r2, r3",
        "key",
        `FROM (
          SELECT f.key, f.first_at, ${reached(1)} AS r1, ${reached(2)} AS r2, ${reached(3)} AS r3
            FROM (SELECT coalesce(w."to", a.key) AS key, min(a.at) AS first_at
                    FROM (SELECT key, min(at) AS at FROM practice_answers
                           WHERE lang = ? AND from_topic = 0 GROUP BY key) a
                    LEFT JOIN (${WORDS_NOW}) w ON w.key = a.key
                   GROUP BY 1) f
            LEFT JOIN word_rung r ON r.lang = ? AND r.key = f.key
           GROUP BY f.key)`,
        [lang, lang, lang],
      )) as [string, number, ...WordSteps["reachedAt"]][];
      const steps = new Map(
        rows.map(([key, firstAt, ...reachedAt]): [string, WordSteps] => [
          key,
          { key, firstAt, reachedAt },
        ]),
      );
      for (const [key, card] of await remembered(lang)) {
        const { firstAt, reachedAt } = steps.get(key) ?? {
          firstAt: Infinity,
          reachedAt: [null, null, null] as const,
        };
        const [understand, build, write] = reachedAt;
        steps.set(key, {
          key,
          firstAt: Math.min(firstAt, card.firstAt),
          reachedAt: [earlier(understand, card.reachedAt), build, write],
        });
      }
      return [...steps.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
    },

    async rungsBefore(
      lang: string,
      before: number | null,
      keys: readonly string[],
    ): Promise<Map<string, Rung>> {
      // Each word, and the ones that went into it. CROSS JOIN: these first, so the answers of each
      // are found by the index.
      const rows = await driver.exec(
        `WITH asked AS (SELECT value AS key FROM json_each(?)),
              words AS (SELECT key AS was, key AS now FROM asked
                        UNION ALL SELECT key, "to" FROM (${WORDS_NOW}) WHERE "to" IN asked)
         SELECT w.now AS key, max(k.value) AS rung
           FROM words w
           CROSS JOIN practice_answers a ON a.lang = ? AND a.key = w.was AND a.at < ?
           CROSS JOIN json_each(?) k ON k.key = a.kind
          WHERE a.result >= 0.5 AND a.from_topic = 0 GROUP BY w.now`,
        [
          JSON.stringify(keys),
          lang,
          lang,
          before ?? Number.MAX_SAFE_INTEGER,
          JSON.stringify(RUNG_OF_KIND),
        ],
      );
      return new Map(rows.map((r) => [String(r["key"]), Number(r["rung"]) as Rung]));
    },

    async topicScores(lang: string, now: number): Promise<Record<string, TopicScore>> {
      const rows = await driver.exec("SELECT * FROM topic_score WHERE lang = ? ORDER BY topic", [
        lang,
      ]);
      return Object.fromEntries(
        rows.map((r): [string, TopicScore] => {
          const [window, right] = [Number(r["window"]), Number(r["right"])];
          const refreshOn = orNull(r["refresh_on"]);
          return [
            String(r["topic"]),
            {
              state: String(r["state"]) as TopicScore["state"],
              answers: Number(r["answers"]),
              window,
              right,
              percent: window ? Math.round((right / window) * 100) : 0,
              lastAt: orNull(r["last_at"]),
              refreshDue: refreshOn !== null && now >= refreshOn,
              refreshOn,
              inProgressSince: orNull(r["in_progress_since"]),
            },
          ];
        }),
      );
    },

    async studyDays(lang: string, sinceDay: number): Promise<StudyDay[]> {
      const rows = await driver.exec(
        `SELECT day, answers, reviews, pages FROM study_day
          WHERE lang = ? AND day >= ? ORDER BY day`,
        [lang, sinceDay],
      );
      return rows.map((r) => ({
        day: Number(r["day"]),
        answers: Number(r["answers"]),
        reviews: Number(r["reviews"]),
        pages: Number(r["pages"]),
      }));
    },

    async paceDays(
      lang: string,
      before: number,
      n: number,
    ): Promise<{ ms: number; items: number }[]> {
      const rows = await driver.exec(
        `SELECT ms, items FROM study_day
          WHERE lang = ? AND day < ? AND items > 0 ORDER BY day DESC LIMIT ?`,
        [lang, before, n],
      );
      return rows.map((r) => ({ ms: Number(r["ms"]), items: Number(r["items"]) }));
    },
  };
}
