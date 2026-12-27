/** The weather on the lighthouse after a day back (spec S13b). */
import {
  type DayPlan,
  type DoneFacts,
  type ItemRef,
  daysBack,
  isDone,
  lessonSlots,
  partSlots,
  studyDayHere,
  studyDayStart,
  weatherLayers,
  weatherState,
} from "@app/core";
import { takeTurn } from "@app/db";
import { localDate } from "./activity.js";
import { addDays, firstFinishes, studiedDays } from "./todayDays.js";
import { factsAtEnd } from "./todayDone.js";
import { lessonSizeOf, lessonSizeOn } from "./todayInput.js";
import type { TodayDataDeps, TodayDataServices, Weather } from "./todayTypes.js";

/** The most layers that `weatherLayers` gives. */
const LAYERS = [1, 2, 3, 4] as const;

const noteKey = (lang: string) => `weatherNote:${lang}`;
/** Holds the study day on which the `n`th layer went, of the weather of the day back. */
const layerKey = (lang: string, back: number, n: number) =>
  `weather:${lang}:${localDate(back)}:${n}`;

/** Flashcards of a repair, about: as many as a round has (304). */
const REPAIR_CARDS = 20;

/**
 * The repairs of a list (306): one for about every 20 flashcards of it that were answered, at least
 * one when all are, and one for each finished lesson. The setting for rounds makes no difference. A
 * list of 0.5.2 keeps its lessons, so that no layer comes back by the update. `out` can't be asked.
 */
function repairsOf(
  plan: DayPlan,
  size: number,
  given: DoneFacts,
  done: DoneFacts,
  out: ReadonlySet<ItemRef> = new Set(),
): number {
  // A lesson of words that are all gone or marked "I know it" was not done by the learner.
  const answers: DoneFacts = { ...given, marked: new Set() };
  const answered = (r: ItemRef) => isDone(r, answers);
  if (plan.cardPace === undefined)
    return lessonSlots(plan, size).filter(
      ({ refs }) => refs.every((r) => isDone(r, done)) && refs.some(answered),
    ).length;
  const open = (r: ItemRef) => !isDone(r, done) && !out.has(r);
  const parts = partSlots(plan, size);
  const lessons = parts.filter(
    ({ step, refs }) => step === "lesson" && !refs.some(open) && refs.some(answered),
  );
  const cards = parts.flatMap(({ step, refs }) => (step === "cards" ? refs : []));
  const had = cards.filter(answered).length;
  // What needs no answer any more is no flashcard of the day.
  const all = cards.filter((r) => answered(r) || open(r)).length;
  const runs = Math.max(1, Math.round(all / REPAIR_CARDS));
  return lessons.length + (had > 0 ? Math.floor((had * runs) / all) : 0);
}

/**
 * The study day of each layer that went: `gone` as the log has it now, or the layers written down
 * up to a day and what came after that day, when those are more.
 */
function withKept(gone: number[], kept: readonly (number | undefined)[]): number[] {
  return kept.reduce<number[]>((most, day, i) => {
    if (day === undefined) return most;
    const own = [...Array.from({ length: i + 1 }, () => day), ...gone.filter((d) => d > day)];
    return own.length > most.length ? own : most;
  }, gone);
}

export function createTodayWeather(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "weather" | "weatherNoteSeen"> {
  // The day's card waits for the weather, so it is read with the plan.
  const repo = takeTurn(deps.repo, () => "first");
  const clock = deps.now ?? Date.now;

  /** The repairs of each of `days`, which are study days with their answers. */
  async function repairsOn(
    lang: string,
    days: ReadonlyMap<number, number>,
    today: number,
  ): Promise<Map<number, number>> {
    if (days.size === 0) return new Map();
    const settings = await deps.settings();
    const size = lessonSizeOf(settings);
    const out = new Map([...days].map(([day, n]) => [day, Math.floor(n / size)]));
    const from = addDays(Math.min(...days.keys()), -1);
    const plans = await repo.todayPlans(lang, from, [...days.keys()]);
    const facts = await factsAtEnd(repo, lang, plans);
    for (const [i, plan] of plans.entries()) {
      const day = studyDayHere(plan.day);
      const { given, done } = facts[i]!;
      if (day === today) {
        // Today as its screen shows it. A day that is over keeps the size it had.
        const now = await deps.list.openFacts(lang, plan);
        out.set(day, repairsOf(plan, lessonSizeOn(plan, settings), given, now.done, now.out));
      } else out.set(day, repairsOf(plan, plan.lessonSize ?? size, given, done));
    }
    return out;
  }

  /** The study day of each layer taken away since the day back, the first one first. */
  async function layersSince(
    lang: string,
    back: number,
    today: number,
    studied: ReadonlyMap<number, { answers: number }>,
  ): Promise<number[]> {
    const days = new Map(
      [...studied].flatMap(([day, { answers }]) =>
        day >= back && day <= today && answers > 0 ? [[day, answers]] : [],
      ),
    );
    const [repairs, texts] = await Promise.all([
      repairsOn(lang, days, today),
      firstFinishes(repo, lang, back),
    ]);
    return [
      ...[...repairs].flatMap(([day, n]) => Array.from({ length: n }, () => day)),
      ...texts.map(studyDayStart).filter((day) => day <= today),
    ].sort((a, b) => a - b);
  }

  /** The keys this run of the app wrote. */
  const written = new Set<string>();
  /**
   * Writes down that a layer went, so that it stays away whatever a sync, the settings or the next
   * day make of the lessons and texts. Nobody waits for it.
   */
  function noteLayer(key: string, day: number): void {
    if (written.has(key)) return;
    written.add(key);
    void takeTurn(deps.repo, () => "later")
      .append({ type: "SettingChanged", key, value: day })
      // The next look tries again.
      .catch(() => written.delete(key));
  }

  /** What one break alone still shows, and the study day on which its last layer went. */
  async function weatherOf(
    lang: string,
    back: { day: number; days: number },
    today: number,
    studied: ReadonlyMap<number, { answers: number }>,
  ): Promise<{ stage: Weather["stage"]; lit: boolean; litOn: number }> {
    const layers = weatherLayers(back.days);
    const noted = await Promise.all(
      LAYERS.map((n) => repo.setting<number>(layerKey(lang, back.day, n))),
    );
    const kept = noted.map((day) => (day === undefined ? undefined : studyDayHere(day)));
    const lit = kept.slice(layers - 1).find((day) => day !== undefined);
    if (lit !== undefined) return { ...weatherState(back.days, layers), litOn: lit };
    const cleared = kept.findLastIndex((day) => day !== undefined) + 1;
    const gone = withKept(await layersSince(lang, back.day, today, studied), kept);
    const now = Math.min(gone.length, layers);
    if (now > cleared) noteLayer(layerKey(lang, back.day, now), gone[now - 1]!);
    return { ...weatherState(back.days, now), litOn: now === layers ? gone[layers - 1]! : 0 };
  }

  return {
    async weather() {
      const lang = await deps.lang();
      const today = studyDayStart(clock());
      const startDay = await repo.startDay(lang);
      // Not written yet, or by a clock that ran ahead: this is the day the learner starts.
      const start = Math.min(today, startDay === null ? today : studyDayHere(startDay));
      const [studied, before] = await Promise.all([
        studiedDays(repo, lang, start),
        repo.lastActiveAt(lang, start),
      ]);
      // Of the days before the start day only the last one tells: older breaks had no weather.
      const active = [...(before === null ? [] : [studyDayStart(before)]), ...studied.keys()];
      const backs = daysBack(active, today);
      if (!backs[0]) return null;
      // What was left of an earlier break is still there: being away again takes nothing away.
      let stage: Weather["stage"] = 0;
      let [lit, litOn, most] = [true, 0, 0];
      for (const back of backs) {
        // An older break that was not longer has no more left than this one.
        if (weatherLayers(back.days) <= most) continue;
        most = weatherLayers(back.days);
        const b = await weatherOf(lang, back, today, studied);
        if (b.stage > stage) stage = b.stage;
        lit &&= b.lit;
        litOn = Math.max(litOn, b.litOn);
      }
      if (lit && litOn < today) return null;
      const seen = await repo.setting<boolean>(noteKey(lang));
      return { stage, lit, days: backs[0].days, note: !seen };
    },

    async weatherNoteSeen() {
      const key = noteKey(await deps.lang());
      if (await repo.setting<boolean>(key)) return;
      await repo.append({ type: "SettingChanged", key, value: true });
    },
  };
}
