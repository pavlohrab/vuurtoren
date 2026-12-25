/** The small facts that decide what Today, Words and the end of a story show. */
import { takeTurn } from "@app/db";
import { starterLevelsHeld } from "@app/anki";
import { EXAM_PARTS, type ExamPart, examPartInfo, grammarTopic } from "@app/content";
import {
  type DayPlan,
  type ItemRef,
  daySize,
  newWordPlaces,
  newWordRange,
  PACE_DEFAULT,
  ref,
  studyDayHere,
  studyDayStart,
  textDifficulty,
  wordsHere,
} from "@app/core";
import { readLocalJSON, writeLocalJSON } from "../storage/local.js";
import { addDays, daysBetween, studiedDays } from "./todayDays.js";
import { levelKeys, lessonSizeOf, lessonSizeOn, minutesOf, savedWords } from "./todayInput.js";
import type { LastPart, TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** Reading goes first after this many study days without a finished lesson (S45). */
const NO_LESSON_DAYS = 14;
/** And with reading on at least this many of them. */
const READING_DAYS = 3;
const FIRST_WEEK_DAYS = 7;
/** The end of a story says that you know its words from this share on. */
const KNOWS_FROM = 0.9;
/** The line about Check your level comes at the end of this text. */
const LEVEL_LINE_TEXTS = 3;
/** The part opened last on this device: a grammar page that is only read leaves no event. */
const LAST_PART_KEY = "vuurtoren.lastPart";

/** Keeps the exam page, Talk or a grammar topic as the part used last, when it opens. */
export function rememberPart(p: LastPart, at = Date.now()): void {
  writeLocalJSON(LAST_PART_KEY, { ...p, at });
}

type Used = { part: LastPart; at: number };

/** What `rememberPart` kept, when this app can still read it. */
function remembered(now: number): Used | null {
  const kept = readLocalJSON(LAST_PART_KEY);
  if (typeof kept !== "object" || kept === null) return null;
  const { kind, part, topic, at } = kept as Record<string, unknown>;
  // A time after now is of a clock that ran ahead: that part would stay the last one.
  if (typeof at !== "number" || !(at <= now)) return null;
  if (kind === "talk") return { part: { kind }, at };
  if (kind === "exam") return { part: { kind, part: typeof part === "string" ? part : null }, at };
  if (kind === "grammar" && typeof topic === "string" && grammarTopic(topic))
    return { part: { kind, topic }, at };
  return null;
}

/** Whether the day's list has words. A list of only grammar has none. */
export const hasWords = (plan: Pick<DayPlan, "steps">): boolean =>
  plan.steps.some((s) => s.kind === "words" && s.items.length > 0);

/** The name of an exam part, "Lezen" for "lezen"; null for one this app does not have. */
const examPartName = (part: string): string | null =>
  EXAM_PARTS.includes(part as ExamPart) ? examPartInfo(part as ExamPart).nl : null;

const levelLineKey = (lang: string) => `levelLine:${lang}`;

export function createTodayFacts(
  deps: TodayDataDeps,
): Pick<
  TodayDataServices,
  | "todayFirst"
  | "savedWaiting"
  | "keptForLearning"
  | "lastPart"
  | "commonWordsAgain"
  | "firstWeek"
  | "storyEnd"
  | "storyEndSeen"
> {
  const { repo } = deps;
  /** The day's card waits for the answer, so it is read with the plan. */
  const early = takeTurn(repo, () => "first");
  const clock = deps.now ?? Date.now;

  /** The study days since the start day, or null before it is written. */
  async function daysSinceStart(lang: string, from = repo): Promise<number | null> {
    const start = await from.startDay(lang);
    return start === null ? null : daysBetween(studyDayHere(start), studyDayStart(clock()));
  }

  /** Whether a lesson was finished on a day since `since`: as many answers as one lesson had. */
  async function finishedLesson(
    lang: string,
    since: number,
    days: ReadonlyMap<number, { answers: number }>,
  ): Promise<boolean> {
    const settings = await deps.settings();
    const size = lessonSizeOf(settings);
    if ([...days.values()].some((d) => d.answers >= size)) return true;
    const answered = [...days].flatMap(([day, d]) => (d.answers > 0 ? [day] : []));
    if (answered.length === 0) return false;
    // A day with a smaller size, or with a list smaller than a lesson, needed less.
    const plans = await early.todayPlans(lang, addDays(since, -1), answered);
    return plans.some((plan) => {
      const items = plan.steps.reduce((n, s) => n + s.items.length, 0);
      const need = Math.min(lessonSizeOn(plan, settings), items || Infinity);
      return (days.get(studyDayHere(plan.day))?.answers ?? 0) >= need;
    });
  }

  async function levelLine(): Promise<boolean> {
    const lang = await deps.lang();
    if (await repo.setting<boolean>(levelLineKey(lang))) return false;
    // Deleted texts too: the line comes once, after the third one the learner finished.
    if ((await deps.services().finishedTexts()).length < LEVEL_LINE_TEXTS) return false;
    return ![...(await repo.learnerModel(lang)).values()].some((w) => w.state === "known");
  }

  /** By the share that the reader shows for the text. */
  async function knows90(textId: string): Promise<boolean> {
    const reading = await deps.services().getReading(textId);
    if (!reading || reading.analysisPending || reading.tokens.length === 0) return false;
    return textDifficulty(reading.plans).coverage >= KNOWS_FROM;
  }

  return {
    async todayFirst() {
      if (!wordsHere(await deps.profile())) return "reading";
      const lang = await deps.lang();
      if (((await daysSinceStart(lang, early)) ?? 0) < NO_LESSON_DAYS) return "lesson";
      const today = studyDayStart(clock());
      const since = addDays(today, -NO_LESSON_DAYS);
      const days = await studiedDays(early, lang, since);
      if (await finishedLesson(lang, since, days)) return "lesson";
      const read = new Set([...days].flatMap(([day, d]) => (d.pages > 0 ? [day] : [])));
      for (const r of await early.readRanges(lang, since)) read.add(studyDayStart(r.at));
      const readingDays = [...read].filter((day) => day >= since && day < today).length;
      return readingDays >= READING_DAYS ? "reading" : "lesson";
    },

    async keptForLearning() {
      const fresh = await repo.nativeFresh(await deps.lang());
      return fresh.flatMap(({ key, position }) => (key !== null && position < 0 ? [key] : []));
    },

    async savedWaiting() {
      const now = await deps.list.reviewPlan();
      if (!now) return null;
      const saved = await savedWords(repo, await deps.lang());
      const listed = new Set<ItemRef>(now.plan.steps.flatMap((s) => s.items));
      const waiting = [...saved].filter((key) => !listed.has(ref.newWord(key)));
      if (waiting.length === 0) return null;
      const ofLevel = await levelKeys(deps.starterWords, now.plan.stop);
      const first = waiting.filter((key) => ofLevel.has(key)).length;
      const minutes = minutesOf(await deps.settings());
      const { most } = newWordRange(minutes, daySize(minutes, PACE_DEFAULT));
      // Those of the level can fill the level's places as well.
      return {
        waiting: waiting.length,
        aDay: Math.min(most, newWordPlaces(most).saved + first),
      };
    },

    async lastPart() {
      // A time after now is of a clock that ran ahead: that use would stay the last one.
      const { exam, talk, topic } = await repo.lastUsed(await deps.lang(), clock());
      const used: (Used | null)[] = [
        exam && { part: { kind: "exam", part: examPartName(exam.part) }, at: exam.at },
        talk === null ? null : { part: { kind: "talk" }, at: talk },
        topic && grammarTopic(topic.topic)
          ? { part: { kind: "grammar", topic: topic.topic }, at: topic.at }
          : null,
        remembered(clock()),
      ];
      const last = used.reduce((a, b) => (b && (!a || b.at >= a.at) ? b : a), null)?.part ?? null;
      // The exam page writes no part, also on the way back from one: the last attempt names it.
      if (last?.kind === "exam" && last.part === null && exam)
        return { kind: "exam", part: examPartName(exam.part) };
      return last;
    },

    async commonWordsAgain() {
      const now = await deps.list.reviewPlan();
      if (!now || hasWords(now.plan)) return false;
      const decks = await repo.nativeDecks(await deps.lang(), clock());
      return starterLevelsHeld(decks).length === 0;
    },

    async firstWeek() {
      const days = await daysSinceStart(await deps.lang());
      return days !== null && days < FIRST_WEEK_DAYS;
    },

    async storyEnd(textId) {
      const [known, line] = await Promise.all([
        // Without its analysis the share is not there: the end says that the text is finished.
        knows90(textId).catch(() => false),
        levelLine(),
      ]);
      return { knows90: known, levelLine: line };
    },

    async storyEndSeen() {
      const key = levelLineKey(await deps.lang());
      if (await repo.setting<boolean>(key)) return;
      await repo.append({ type: "SettingChanged", key, value: true });
    },
  };
}
