/**
 * What the app knows about each word, as the lesson builder wants it (algorithms.md 5.7.1):
 * from the word list (state, recall now, taps and the last tap, app evidence) and the practice
 * answers (recent misses, how safe the word is). Pure, so it is tested without a database.
 */
import {
  SKILL_OF,
  forgetting,
  recallAt,
  studyDayStart,
  type EloAnswer,
  type ItemState,
  type ExerciseKind,
  type Skill,
  type GrammarPoint,
  type WordSignals,
} from "@app/core";
import type { WordInfo } from "@app/db";

const DAY_MS = 86_400_000;

const sameDay = (a: number, b: number) => studyDayStart(a) === studyDayStart(b);
/** Taps in this window lower a word's starting grip. */
const RECENT_TAPS_DAYS = 14;
/** A word is safe for now after this many right answers in a row. */
const SAFE_STREAK = 3;

/** Words a lesson may use: ones you learn or know, and ones you tapped while reading. */
export const lessonCandidate = (w: WordInfo): boolean =>
  w.state === "learning" || w.state === "known" || (w.state !== "ignored" && w.lookups > 0);

/** The answers as the engine's Elo replay takes them (unknown kinds are dropped). */
export function toEloAnswers(
  rows: readonly {
    key: string;
    kind: string;
    result: number;
    at: number;
    point?: string;
    fromTopic?: true;
  }[],
  kinds: ReadonlySet<string>,
): EloAnswer[] {
  return rows
    .filter((r) => kinds.has(r.kind))
    .map(({ key, result, at, point, fromTopic, kind }) => ({
      key,
      kind: kind as ExerciseKind,
      result,
      at,
      ...(point && point in POINT_NAMES ? { point: point as GrammarPoint } : {}),
      ...(fromTopic ? { fromTopic } : {}),
    }));
}

/** The grammar points an answer can name (choose.ts `GrammarPoint`). */
const POINT_NAMES = {
  gender: 1,
  "adjective-e": 1,
  perfect: 1,
  separable: 1,
  "verb-form": 1,
  "word-order": 1,
} satisfies Record<GrammarPoint, 1>;

export function lessonSignals(
  infos: readonly WordInfo[],
  answers: readonly EloAnswer[],
  now: number,
  zipfOf: (key: string) => number = () => 4,
  /** Words asked for by name ("Practise these words"): in, whatever their state (not ignored). */
  always: ReadonlySet<string> = new Set(),
  /** Words reviewed on their own card today: left out until tomorrow (not when named). */
  reviewedToday: ReadonlySet<string> = new Set(),
  /** The practice schedule (word, skill): how much was forgotten since the last answer. */
  items: readonly ItemState[] = [],
  /** A tuned skill's own FSRS parameters (practiceTuning); undefined: the defaults. */
  paramsOf: (skill: Skill) => readonly number[] | undefined = () => undefined,
): WordSignals[] {
  const byKey = new Map<string, EloAnswer[]>();
  for (const a of answers) {
    // A grammar topic answer counts for the topic only, not for the word.
    if (a.fromTopic) continue;
    const xs = byKey.get(a.key);
    if (xs) xs.push(a);
    else byKey.set(a.key, [a]);
  }
  const itemOf = new Map(items.map((item) => [`${item.key}\0${item.skill}`, item]));
  return infos
    .filter((w) => lessonCandidate(w) || (always.has(w.key) && w.state !== "ignored"))
    .map((w) => {
      const mine = byKey.get(w.key) ?? [];
      const practiceRight = mine.filter((a) => a.result >= 0.5).length;
      const practiceWrong = mine.length - practiceRight;
      // App evidence counts practice and reader answers together; take practice out again.
      const ev = w.evidence;
      const netClozes = ev
        ? Math.max(-3, Math.min(3, ev.correct - ev.wrong - (practiceRight - practiceWrong)))
        : 0;
      const lastMiss = [...mine].reverse().find((a) => a.result < 0.5)?.at;
      const recent =
        w.lastLookupAt !== undefined && now - w.lastLookupAt < RECENT_TAPS_DAYS * DAY_MS;
      const streak = mine.slice(-SAFE_STREAK);
      const s: WordSignals = {
        key: w.key,
        state: w.state,
        pKnown: w.pKnown,
        hasCard: w.state === "learning" || w.state === "known",
        taps: w.lookups,
        recentTaps: recent ? Math.min(w.lookups, 3) : 0,
        netClozes,
        // Reviewed on its own card today: the app's cards (the set), or Anki at the last sync.
        reviewedToday:
          !always.has(w.key) &&
          (reviewedToday.has(w.key) ||
            (w.ankiLastReview !== undefined && sameDay(w.ankiLastReview, now))),
        practiceSafe: streak.length === SAFE_STREAK && streak.every((a) => a.result === 1),
        onPage: false,
        onNextPages: false,
        zipf: zipfOf(w.key),
        dismissed: false,
      };
      if (w.lastLookupAt !== undefined) s.lastTapAt = w.lastLookupAt;
      if (lastMiss !== undefined) s.lastWrongAt = lastMiss;
      // The grip from the answers drops by what FSRS says was forgotten since the last one, with
      // that answer's skill. Not on the day of the answer, so a word answered today gets the
      // same exercise as before (chosen, not fitted).
      const last = mine.reduce<EloAnswer | undefined>(
        (x, a) => (x && x.at >= a.at ? x : a),
        undefined,
      );
      const item = last && itemOf.get(`${w.key}\0${SKILL_OF[last.kind]}`);
      if (last && item && !sameDay(last.at, now)) {
        const params = paramsOf(item.skill);
        s.forgetting = forgetting(recallAt(item, now, params), recallAt(item, last.at, params));
      }
      return s;
    });
}
