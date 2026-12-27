/** Which of the plans stored for a study day holds (TodayPlanned). */
import {
  type DayPlan,
  type ItemRef,
  type Skill,
  UNGRADED,
  answerRefs,
  choosePlan,
  parseRef,
  isItemRef,
  readablePlan,
  ref,
  reviewRefs,
  splitMeaningKey,
  studyDayStart,
} from "@app/core";
import { BEFORE_MERGE, WORDS_NOW, withMerged, wordsNow } from "./cards-merge.js";
import { packedRows } from "./driver-core.js";
import type {
  HeldPlan,
  LastUsed,
  PracticeHistory,
  Repository,
  SqlDriver,
  SqlValue,
} from "./types.js";

/** Writes the start day once per language: the study day of `now`, when none is there yet. */
export async function ensureStartDay(repo: Repository, lang: string, now: number): Promise<void> {
  if ((await repo.startDay(lang)) !== null) return;
  await repo.append({ type: "SettingChanged", key: `start:${lang}`, value: studyDayStart(now) });
}

/**
 * The reviews given in Vuurtoren (`r`, with their event `e`): each has the id of its CardReviewed
 * event, which is also what `last_active` counts. A review from an import has no event of its own.
 */
export const OWN_REVIEWS = "native_reviews r JOIN events e ON e.id = r.id";

type Stored = { hlc: string; plan: DayPlan };

/** Where the cards and words of merged notes are now. */
interface Moved {
  cards: ReadonlyMap<number, number>;
  words: ReadonlyMap<string, string>;
}

/** In one statement, since every look at Today asks it. */
async function movedOf(driver: SqlDriver, lang: string): Promise<Moved> {
  const rows = await driver.exec(
    `SELECT card AS was, to_card AS "to", 1 AS card FROM native_card_moves WHERE lang = ?
     UNION ALL SELECT key, "to", 0 FROM (${WORDS_NOW})`,
    [lang, lang],
  );
  const of = (card: number) => rows.filter((r) => r["card"] === card);
  return {
    cards: new Map(of(1).map((r) => [Number(r["was"]), Number(r["to"])])),
    words: new Map(of(0).map((r) => [String(r["was"]), String(r["to"])])),
  };
}

/**
 * A ref of a plan from before a merge, as the card or word that stayed. Two refs of a plan can
 * become the same one; both stay, so each lesson keeps its place, and they count as one item.
 */
function followed(r: ItemRef, { cards, words }: Moved): ItemRef {
  if (!isItemRef(r)) return r;
  const p = parseRef(r);
  if (p.type === "g" || p.type === "s") return r;
  if (p.type === "c") return ref.card(cards.get(p.cardId) ?? p.cardId);
  const key = words.get(p.key) ?? p.key;
  if (p.type === "x") return ref.item(key, p.skill);
  return p.type === "n" ? ref.newWord(key) : ref.known(key);
}

const withItems = (plan: DayPlan, items: (list: readonly ItemRef[]) => ItemRef[]): DayPlan => ({
  ...plan,
  steps: plan.steps.map((s) => ({ ...s, items: items(s.items) })),
});

/** A card ref as the plan was written, beside the ones that follow the merges. */
const asWritten = (r: ItemRef): ItemRef => `written ${r}`;

/** The plans stored for one study day, and the time they cover together. */
interface PlansOfDay {
  plans: readonly Stored[];
  from: number;
  to: number;
  /** Their refs as they were written. */
  written: ReadonlySet<ItemRef>;
}

/**
 * The answers and card reviews given on each of `days`, with the plan refs each one does. A
 * review from before a merge does the ref of the card it was given on, when a plan has that one
 * (`written`), so the merge does not give the day to another plan.
 */
async function answersOn(
  driver: SqlDriver,
  lang: string,
  days: readonly PlansOfDay[],
  moved: Moved,
): Promise<{ hlc: string; at: number; refs: ItemRef[] }[][]> {
  const windows = JSON.stringify(days.map((d) => [d.from, d.to]));
  const inWindow = (t: string) =>
    `${t}.at >= json_extract(w.value, '$[0]') AND ${t}.at < json_extract(w.value, '$[1]')`;
  // CROSS JOIN: the days first, so that each finds its answers by the index.
  const answers = await driver.exec(
    `SELECT w.key AS day, coalesce(first.hlc, e.hlc) AS hlc, a.at, a.key, a.from_topic, a.plan_refs,
            json_extract(e.payload, '$.skill') AS skill
       FROM json_each(?1) w
       CROSS JOIN practice_answers a ON a.lang = ?2 AND ${inWindow("a")}
       JOIN events e ON e.id = a.id
       -- "I said it right" was answered when its first miss was.
       LEFT JOIN events first ON first.id = json_extract(e.payload, '$.corrects[0]')`,
    [windows, lang],
  );
  const reviews = await driver.exec(
    `SELECT w.key AS day, e.hlc, r.at, r.card_id, n.key,
            json_extract(e.payload, '$.cardId') AS given_on,
            r.previous IS NULL OR r.previous = ?3 AS first, r.previous IN (?3, ?4) AS before_merge
       FROM json_each(?1) w
       CROSS JOIN native_reviews r ON r.lang = ?2 AND ${inWindow("r")}
       JOIN events e ON e.id = r.id
       LEFT JOIN native_cards c ON c.id = r.card_id
       LEFT JOIN native_notes n ON n.id = c.note_id`,
    [windows, lang, BEFORE_MERGE.fresh, BEFORE_MERGE.studied],
  );
  const out: { hlc: string; at: number; refs: ItemRef[] }[][] = days.map(() => []);
  for (const r of answers)
    out[Number(r["day"])]!.push({
      hlc: String(r["hlc"]),
      at: Number(r["at"]),
      refs: answerRefs({
        key: moved.words.get(String(r["key"])) ?? String(r["key"]),
        skill: String(r["skill"]) as Skill,
        fromTopic: Number(r["from_topic"]) === 1,
        planRefs: r["plan_refs"] == null ? [] : (JSON.parse(String(r["plan_refs"])) as ItemRef[]),
      }),
    });
  for (const r of reviews) {
    const day = Number(r["day"]);
    const refs = reviewRefs({
      cardId: Number(r["card_id"]),
      key: r["key"] == null ? null : String(r["key"]),
      first: Number(r["first"]) === 1,
    });
    const own = ref.card(Number(r["given_on"]));
    const kept = Number(r["before_merge"]) === 1 && days[day]!.written.has(own);
    out[day]!.push({
      hlc: String(r["hlc"]),
      at: Number(r["at"]),
      refs: kept
        ? [asWritten(own), ...refs.filter((x) => x !== ref.card(Number(r["card_id"])))]
        : refs,
    });
  }
  return out;
}

/**
 * The plan that holds for each day of `rows` (day, hlc and plan of today_plans, in day order).
 * Worked out on every read, since an answer or an undone review can change it.
 */
async function heldPlans(
  driver: SqlDriver,
  lang: string,
  rows: readonly Record<string, SqlValue>[],
): Promise<Stored[]> {
  if (rows.length === 0) return [];
  const days = new Map<number, Stored[]>();
  for (const r of rows) {
    const day = Number(r["day"]);
    const plan = JSON.parse(String(r["plan"])) as DayPlan;
    days.set(day, [...(days.get(day) ?? []), { hlc: String(r["hlc"]), plan }]);
  }
  return heldOf(driver, lang, [...days.values()], await movedOf(driver, lang));
}

/** The one that holds of the plans of each day. Only days with more than one read their answers. */
async function heldOf(
  driver: SqlDriver,
  lang: string,
  perDay: readonly (readonly Stored[])[],
  moved: Moved,
): Promise<Stored[]> {
  const days = perDay.map((plans): PlansOfDay => ({
    plans,
    from: Math.min(...plans.map((p) => p.plan.day)),
    to: Math.max(...plans.map((p) => p.plan.dayEnd)),
    written: new Set(plans.flatMap((p) => p.plan.steps.flatMap((s) => s.items))),
  }));
  const several = days.filter((d) => d.plans.length > 1);
  const given = several.length > 0 ? await answersOn(driver, lang, several, moved) : [];
  const answers = new Map(several.map((d, i) => [d, given[i]!]));
  const now = (r: ItemRef) => followed(r, moved);
  return days.flatMap((d) => {
    const held = choosePlan(
      d.plans.map(({ hlc, plan }) => ({
        hlc,
        plan: withItems(plan, (list) => [...list.map(now), ...list.map(asWritten)]),
        stored: plan,
      })),
      answers.get(d) ?? [],
    );
    if (!held) return [];
    const plan = readablePlan(withItems(held.stored, (list) => list.map(now)));
    return [{ hlc: held.hlc, plan }];
  });
}

/** The plans of `heldPlans`, without when they were made. */
export const plansOfDays = async (...args: Parameters<typeof heldPlans>): Promise<DayPlan[]> =>
  (await heldPlans(...args)).map((h) => h.plan);

/**
 * The plan whose window holds `now`. Two devices in different time zones can leave two: the one
 * with an answer holds, then the one with the latest day (`choosePlan`).
 */
export async function planAt(
  driver: SqlDriver,
  lang: string,
  now: number,
): Promise<HeldPlan | null> {
  const rows = await driver.exec(
    `SELECT hlc, plan FROM today_plans
      WHERE lang = ?1 AND day <= ?2 AND json_extract(plan, '$.dayEnd') > ?2`,
    [lang, now],
  );
  if (rows.length === 0) return null;
  const [held] = await heldOf(
    driver,
    lang,
    [rows.map((r) => ({ hlc: String(r["hlc"]), plan: JSON.parse(String(r["plan"])) as DayPlan }))],
    await movedOf(driver, lang),
  );
  if (!held) return null;
  const [late] = await driver.exec(
    `SELECT max(rowid) AS seq FROM events
      WHERE rowid > (SELECT max(rowid) FROM events WHERE hlc = ?) AND created_at < ?`,
    [held.hlc, held.plan.day],
  );
  return {
    plan: held.plan,
    id: held.hlc,
    late: late?.["seq"] == null ? null : Number(late["seq"]),
  };
}

/** The study days with an answer before `before`, newest first, at most `n`. */
export async function answerDays(
  driver: SqlDriver,
  lang: string,
  before: number,
  n: number,
): Promise<number[]> {
  const days: number[] = [];
  for (let until = before; days.length < n;) {
    const [row] = await driver.exec(
      "SELECT max(at) AS at FROM practice_answers WHERE lang = ? AND at < ?",
      [lang, until],
    );
    if (row?.["at"] == null) break;
    until = studyDayStart(Number(row["at"]));
    days.push(until);
  }
  return days;
}

/**
 * The marks "I know it" of `keys` and what took them away, oldest first. From the log, since
 * `known_marks` keeps only the newest mark a word has now. That one comes first: the log has no
 * entry of its own for a word added as known.
 *
 * It lists the events that `setKnownMark` and `applyNativeMarks` in projections.ts handle. A new
 * event that sets or removes a mark goes in both places. An Undo that left the word as another
 * device had decided (undo.ts) took no mark away and is not listed.
 */
async function markChanges(
  driver: SqlDriver,
  lang: string,
  words: ReadonlyMap<string, string>,
  keys: readonly string[],
): Promise<PracticeHistory["marks"]> {
  const rows = await driver.exec(
    `WITH names AS (SELECT value AS key FROM json_each(?2))
     SELECT hlc, created_at AS at, json_extract(payload, '$.key') AS key,
            type = 'MarkedKnownInAnki' OR coalesce(json_extract(payload, '$.state'), '') = 'known'
              AS known
       FROM events
      WHERE type IN ('WordStateSet', 'WordStateCleared', 'MarkedKnownInAnki')
        AND json_extract(payload, '$.lang') = ?1
        AND json_extract(payload, '$.key') IN (SELECT key FROM names)
     UNION ALL
     SELECT e.hlc, e.created_at, n.key, json_extract(e.payload, '$.reason') = 'known'
       FROM events e
       CROSS JOIN json_each(e.payload, '$.changes') c
       LEFT JOIN native_card_moves m
         ON m.lang = ?1 AND m.card = json_extract(c.value, '$.cardId')
       JOIN native_cards k ON k.id = coalesce(m.to_card, json_extract(c.value, '$.cardId'))
       JOIN native_notes n ON n.id = k.note_id
      WHERE e.type = 'NativeCardsChanged'
        AND json_extract(e.payload, '$.reason') IN ('known', 'undo')
        AND json_extract(e.payload, '$.lang') = ?1
        AND n.key IN (SELECT key FROM names)
        AND e.id NOT IN (SELECT id FROM undos_left)
     UNION ALL
     SELECT '', at, key, 1 FROM known_marks WHERE lang = ?1 AND key IN (SELECT key FROM names)
      ORDER BY 1`,
    [lang, JSON.stringify([...withMerged(words, keys)])],
  );
  return rows.map((r) => ({
    key: words.get(String(r["key"])) ?? String(r["key"]),
    at: Number(r["at"]),
    known: Number(r["known"]) === 1,
  }));
}

/** See `Repository.wordsMoved`. */
export async function wordsMoved(
  driver: SqlDriver,
  lang: string,
  since: number,
  until: number,
): Promise<Set<string>> {
  const words = await wordsNow(driver, lang);
  const rows = await driver.exec(
    `SELECT json_extract(payload, '$.key') AS key FROM events
      WHERE type IN ('WordStateSet', 'WordStateCleared', 'MarkedKnownInAnki')
        AND created_at >= ?2 AND created_at < ?3 AND json_extract(payload, '$.lang') = ?1
     UNION
     SELECT n.key FROM events e
       CROSS JOIN json_each(e.payload, '$.changes') c
       LEFT JOIN native_card_moves m
         ON m.lang = ?1 AND m.card = json_extract(c.value, '$.cardId')
       JOIN native_cards k ON k.id = coalesce(m.to_card, json_extract(c.value, '$.cardId'))
       JOIN native_notes n ON n.id = k.note_id
      WHERE e.type = 'NativeCardsChanged' AND e.created_at >= ?2 AND e.created_at < ?3
        AND json_extract(e.payload, '$.lang') = ?1 AND n.key IS NOT NULL
        AND e.id NOT IN (SELECT id FROM undos_left)
        AND (json_type(c.value, '$.schedule') IS NOT NULL OR json_type(c.value, '$.due') IS NOT NULL)`,
    [lang, since, until],
  );
  return new Set(rows.map((r) => words.get(String(r["key"])) ?? String(r["key"])));
}

/** See `Repository.practiceHistory`. */
export async function practiceHistory(
  driver: SqlDriver,
  lang: string,
  of: { cards: readonly number[]; keys: readonly string[]; since: number },
): Promise<PracticeHistory> {
  const words = await wordsNow(driver, lang);
  const reviews = (await packedRows(
    driver,
    `r.card_id, r.at, e.id IS NOT NULL,
      json_extract(r.previous, '$.due'), json_extract(r.previous, '$.lastReview')`,
    "r.at, r.id",
    `FROM native_reviews r LEFT JOIN events e ON e.id = r.id
      WHERE r.card_id IN (SELECT value FROM json_each(?)) AND r.lang = ? AND r.rating > 0`,
    [JSON.stringify(of.cards), lang],
  )) as [number, number, number, number | null, number | null][];
  const answers = (await packedRows(
    driver,
    `a.key, json_extract(e.payload, '$.skill'), a.at,
      json_extract(e.payload, '$.state.due'), json_extract(e.payload, '$.state.lastReview')`,
    "a.at, a.id",
    `FROM practice_answers a JOIN events e ON e.id = a.id
      WHERE a.lang = ? AND a.key IN (SELECT value FROM json_each(?)) AND a.from_topic = 0`,
    [lang, JSON.stringify([...withMerged(words, of.keys)])],
  )) as [string, Skill, number, number | null, number | null][];
  const refs = (await packedRows(
    driver,
    "at, json(plan_refs)",
    "at, id",
    "FROM practice_answers WHERE lang = ? AND at >= ? AND plan_refs IS NOT NULL",
    [lang, of.since],
  )) as [number, unknown[]][];
  const schedule = (due: number | null, lastReview: number | null) =>
    due === null || lastReview === null ? null : { due, lastReview };
  return {
    reviews: reviews.map(([cardId, at, own, due, lastReview]) => {
      const before = schedule(due, lastReview);
      return { cardId, at, own: own === 1, ...(before ? { before } : {}) };
    }),
    answers: answers.map(([key, skill, at, due, lastReview]) => {
      const after = schedule(due, lastReview);
      return { key: words.get(key) ?? key, skill, at, ...(after ? { after } : {}) };
    }),
    planRefs: refs.map(([at, list]) => ({ at, refs: list.filter(isItemRef) })),
    marks: await markChanges(driver, lang, words, of.keys),
  };
}

/** See `Repository.lastUsed`. */
export async function lastUsed(
  driver: SqlDriver,
  lang: string,
  until = Number.MAX_SAFE_INTEGER,
): Promise<LastUsed> {
  const newest = async (sql: string) => (await driver.exec(sql, [lang, until]))[0];
  const exam = await newest(
    `SELECT json_extract(payload, '$.part') AS part, json_extract(payload, '$.at') AS at FROM events
      WHERE type = 'ExamAttempt' AND json_extract(payload, '$.lang') = ?
        AND json_extract(payload, '$.at') <= ?
      ORDER BY 2 DESC, id DESC LIMIT 1`,
  );
  const talk = await newest(
    `SELECT max(created_at) AS at FROM events
      WHERE type = 'ConversationStarted' AND json_extract(payload, '$.lang') = ?
        AND created_at <= ?`,
  );
  const topic = await newest(
    `SELECT topic, at FROM practice_answers
      WHERE lang = ? AND from_topic = 1 AND topic IS NOT NULL AND plan_refs IS NULL AND at <= ?
      ORDER BY at DESC, id DESC LIMIT 1`,
  );
  return {
    exam: exam ? { part: String(exam["part"]), at: Number(exam["at"]) } : null,
    talk: talk?.["at"] == null ? null : Number(talk["at"]),
    topic: topic ? { topic: String(topic["topic"]), at: Number(topic["at"]) } : null,
  };
}

/** See `Repository.wordsPracticed`. */
export async function wordsPracticed(
  driver: SqlDriver,
  lang: string,
  since: number,
  until: number,
): Promise<string[]> {
  const words = await wordsNow(driver, lang);
  const rows = await driver.exec(
    `SELECT key FROM practice_answers
      WHERE lang = ?1 AND at >= ?2 AND at < ?3 AND from_topic = 0
        AND kind NOT IN (SELECT value FROM json_each(?4))
     UNION
     SELECT n.key FROM ${OWN_REVIEWS}
       JOIN native_cards c ON c.id = r.card_id JOIN native_notes n ON n.id = c.note_id
      WHERE r.lang = ?1 AND r.at >= ?2 AND r.at < ?3 AND r.rating > 0 AND n.key IS NOT NULL`,
    [lang, since, until, JSON.stringify([...UNGRADED])],
  );
  const now = (key: string) => words.get(key) ?? key;
  return [...new Set(rows.map((r) => now(splitMeaningKey(now(String(r["key"]))).lemma)))].sort();
}
