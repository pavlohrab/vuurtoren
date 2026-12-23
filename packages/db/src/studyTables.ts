/**
 * The tables Today reads, so that it does not have to go through years of answers (spec 5.7):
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
  RUNG_OF_KIND,
  rungsReached,
  isItemRef,
  nextStudyDayStart,
  studyDayStart,
  topicScore,
} from "@app/core";
import { WORDS_NOW, withMerged, wordsNow } from "./cards-merge.js";
import { insertMany, packedRows } from "./driver-core.js";
import type { SqlDriver, SqlValue, StudyDay } from "./types.js";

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

const orNull = (v: SqlValue | undefined): number | null => (v == null ? null : Number(v));

/** Read queries (unserialised: the repository wraps them in its mutex). */
export function studyQueries(driver: SqlDriver) {
  return {
    async passedRungs(lang: string, keys?: readonly string[]): Promise<Map<string, Rung>> {
      const rows = await driver.exec(
        `SELECT key, max(rung) AS rung FROM word_rung
          WHERE lang = ? ${keys ? "AND key IN (SELECT value FROM json_each(?))" : ""}
            AND reached_at IS NOT NULL GROUP BY key`,
        keys ? [lang, JSON.stringify(keys)] : [lang],
      );
      return new Map(rows.map((r) => [String(r["key"]), Number(r["rung"]) as Rung]));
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
      return rows.map(([key, firstAt, ...reachedAt]) => ({ key, firstAt, reachedAt }));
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
