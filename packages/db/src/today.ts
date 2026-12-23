/** Which of the plans stored for a study day holds (TodayPlanned, spec 5.1). */
import {
  type DayPlan,
  type ItemRef,
  type Skill,
  answerRefs,
  choosePlan,
  parseRef,
  isItemRef,
  readablePlan,
  ref,
  reviewRefs,
  studyDayStart,
} from "@app/core";
import { BEFORE_MERGE, WORDS_NOW } from "./cards-merge.js";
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
 * become the same one; both stay, so the day keeps its size, and one answer does both.
 */
function followed(r: ItemRef, { cards, words }: Moved): ItemRef {
  if (!isItemRef(r)) return r;
  const p = parseRef(r);
  if (p.type === "g") return r;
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

/**
 * The answers and card reviews given from `from` up to `to`, with the plan refs each one does. A
 * review from before a merge does the ref of the card it was given on, when a plan has that one
 * (`written`), so the merge does not give the day to another plan.
 */
async function answersBetween(
  driver: SqlDriver,
  lang: string,
  from: number,
  to: number,
  moved: Moved,
  written: ReadonlySet<ItemRef>,
) {
  const answers = await driver.exec(
    `SELECT e.hlc, a.at, a.key, a.from_topic, a.plan_refs,
            json_extract(e.payload, '$.skill') AS skill
       FROM practice_answers a JOIN events e ON e.id = a.id
      WHERE a.lang = ? AND a.at >= ? AND a.at < ?`,
    [lang, from, to],
  );
  const reviews = await driver.exec(
    `SELECT e.hlc, r.at, r.card_id, n.key, json_extract(e.payload, '$.cardId') AS given_on,
            r.previous IS NULL OR r.previous = ?4 AS first, r.previous IN (?4, ?5) AS before_merge
       FROM ${OWN_REVIEWS}
       LEFT JOIN native_cards c ON c.id = r.card_id
       LEFT JOIN native_notes n ON n.id = c.note_id
      WHERE r.lang = ?1 AND r.at >= ?2 AND r.at < ?3`,
    [lang, from, to, BEFORE_MERGE.fresh, BEFORE_MERGE.studied],
  );
  return [
    ...answers.map((r) => ({
      hlc: String(r["hlc"]),
      at: Number(r["at"]),
      refs: answerRefs({
        key: moved.words.get(String(r["key"])) ?? String(r["key"]),
        skill: String(r["skill"]) as Skill,
        fromTopic: Number(r["from_topic"]) === 1,
        planRefs: r["plan_refs"] == null ? [] : (JSON.parse(String(r["plan_refs"])) as ItemRef[]),
      }),
    })),
    ...reviews.map((r) => {
      const refs = reviewRefs({
        cardId: Number(r["card_id"]),
        key: r["key"] == null ? null : String(r["key"]),
        first: Number(r["first"]) === 1,
      });
      const own = ref.card(Number(r["given_on"]));
      const kept = Number(r["before_merge"]) === 1 && written.has(own);
      return {
        hlc: String(r["hlc"]),
        at: Number(r["at"]),
        refs: kept
          ? [asWritten(own), ...refs.filter((x) => x !== ref.card(Number(r["card_id"])))]
          : refs,
      };
    }),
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
): Promise<Stored[]> {
  if (rows.length === 0) return [];
  const moved = await movedOf(driver, lang);
  const days = new Map<number, Stored[]>();
  for (const r of rows) {
    const day = Number(r["day"]);
    const plan = JSON.parse(String(r["plan"])) as DayPlan;
    days.set(day, [...(days.get(day) ?? []), { hlc: String(r["hlc"]), plan }]);
  }
  const out: Stored[] = [];
  for (const plans of days.values()) {
    const held = await heldOf(driver, lang, plans, moved);
    if (held) out.push(held);
  }
  return out;
}

/** The one of `plans` that holds. Only more than one reads the answers. */
async function heldOf(
  driver: SqlDriver,
  lang: string,
  plans: readonly Stored[],
  moved: Moved,
): Promise<Stored | null> {
  const from = Math.min(...plans.map((p) => p.plan.day));
  const end = Math.max(...plans.map((p) => p.plan.dayEnd));
  const now = (r: ItemRef) => followed(r, moved);
  const written = new Set(plans.flatMap((p) => p.plan.steps.flatMap((s) => s.items)));
  const answers =
    plans.length > 1 ? await answersBetween(driver, lang, from, end, moved, written) : [];
  const held = choosePlan(
    plans.map(({ hlc, plan }) => ({
      hlc,
      plan: withItems(plan, (list) => [...list.map(now), ...list.map(asWritten)]),
      stored: plan,
    })),
    answers,
  );
  return (
    held && { hlc: held.hlc, plan: readablePlan(withItems(held.stored, (list) => list.map(now))) }
  );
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
  const held = await heldOf(
    driver,
    lang,
    rows.map((r) => ({ hlc: String(r["hlc"]), plan: JSON.parse(String(r["plan"])) as DayPlan })),
    await movedOf(driver, lang),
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
