/** Which of the plans stored for a study day holds (TodayPlanned, spec 5.1). */
import {
  type DayPlan,
  type ItemRef,
  type Skill,
  answerRefs,
  choosePlan,
  readablePlan,
  reviewRefs,
  studyDayStart,
} from "@app/core";
import type { HeldPlan, Repository, SqlDriver, SqlValue } from "./types.js";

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

/** The answers and card reviews given from `from` up to `to`, with the plan refs each one does. */
async function answersBetween(driver: SqlDriver, lang: string, from: number, to: number) {
  const answers = await driver.exec(
    `SELECT e.hlc, a.at, a.key, a.from_topic, a.plan_refs,
            json_extract(e.payload, '$.skill') AS skill
       FROM practice_answers a JOIN events e ON e.id = a.id
      WHERE a.lang = ? AND a.at >= ? AND a.at < ?`,
    [lang, from, to],
  );
  const reviews = await driver.exec(
    `SELECT e.hlc, r.at, r.card_id, n.key, r.previous IS NULL AS first
       FROM ${OWN_REVIEWS}
       LEFT JOIN native_cards c ON c.id = r.card_id
       LEFT JOIN native_notes n ON n.id = c.note_id
      WHERE r.lang = ? AND r.at >= ? AND r.at < ?`,
    [lang, from, to],
  );
  return [
    ...answers.map((r) => ({
      hlc: String(r["hlc"]),
      at: Number(r["at"]),
      refs: answerRefs({
        key: String(r["key"]),
        skill: String(r["skill"]) as Skill,
        fromTopic: Number(r["from_topic"]) === 1,
        planRefs: r["plan_refs"] == null ? [] : (JSON.parse(String(r["plan_refs"])) as ItemRef[]),
      }),
    })),
    ...reviews.map((r) => ({
      hlc: String(r["hlc"]),
      at: Number(r["at"]),
      refs: reviewRefs({
        cardId: Number(r["card_id"]),
        key: r["key"] == null ? null : String(r["key"]),
        first: Number(r["first"]) === 1,
      }),
    })),
  ];
}

/**
 * The plan that holds for each day of `rows` (day, hlc and plan of today_plans, in day order).
 * Worked out on every read, since an answer or an undone review can change it. Only a day with
 * several plans reads its answers.
 */
async function heldPlans(
  driver: SqlDriver,
  lang: string,
  rows: readonly Record<string, SqlValue>[],
): Promise<{ hlc: string; plan: DayPlan }[]> {
  const days = new Map<number, { hlc: string; plan: DayPlan }[]>();
  for (const r of rows) {
    const day = Number(r["day"]);
    const plan = JSON.parse(String(r["plan"])) as DayPlan;
    days.set(day, [...(days.get(day) ?? []), { hlc: String(r["hlc"]), plan }]);
  }
  const out: { hlc: string; plan: DayPlan }[] = [];
  for (const plans of days.values()) {
    const held = await heldOf(driver, lang, plans);
    if (held) out.push(held);
  }
  return out;
}

/** The one of `plans` that holds. Only more than one reads the answers. */
async function heldOf(
  driver: SqlDriver,
  lang: string,
  plans: readonly { hlc: string; plan: DayPlan }[],
): Promise<{ hlc: string; plan: DayPlan } | null> {
  const from = Math.min(...plans.map((p) => p.plan.day));
  const end = Math.max(...plans.map((p) => p.plan.dayEnd));
  const answers = plans.length > 1 ? await answersBetween(driver, lang, from, end) : [];
  const held = choosePlan(plans, answers);
  return held && { hlc: held.hlc, plan: readablePlan(held.plan) };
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
  const held = await heldOf(
    driver,
    lang,
    rows.map((r) => ({ hlc: String(r["hlc"]), plan: JSON.parse(String(r["plan"])) as DayPlan })),
  );
  if (!held) return null;
  const [late] = await driver.exec(
    `SELECT max(rowid) AS seq FROM events
      WHERE rowid > (SELECT max(rowid) FROM events WHERE hlc = ?) AND created_at < ?`,
    [held.hlc, held.plan.day],
  );
  return { plan: held.plan, late: late?.["seq"] == null ? null : Number(late["seq"]) };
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
