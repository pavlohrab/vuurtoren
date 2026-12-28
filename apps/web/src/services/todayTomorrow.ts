/**
 * What waits tomorrow (S56b): how many words come back, as in "8 words come back". The day's planner
 * makes the list of the next study day from what is known now, and the list is only counted. No plan
 * is written, and Today makes its own tomorrow.
 */
import {
  type DayPlanInput,
  type ItemRef,
  buildDayPlan,
  nextStudyDayStart,
  parseRef,
  wordsHere,
} from "@app/core";
import { onHold, wordsWithoutCard } from "./noCard.js";
import { routePlace } from "./routePlace.js";
import { SILENT_MS, timeLimit } from "./timeLimit.js";
import { dayPlanInput, windowOf } from "./todayInput.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** More sentences than any grammar lesson takes. */
const FULL = 99;

export function createTodayTomorrow(deps: TodayDataDeps): Pick<TodayDataServices, "tomorrowDue"> {
  const { repo, practice } = deps;

  /** The words among `refs` that no flashcard can ask on this device, as Today leaves them out. */
  async function cannotAsk(
    lang: string,
    day: number,
    refs: readonly ItemRef[],
  ): Promise<Set<ItemRef>> {
    const words = refs.flatMap((r) => {
      const p = parseRef(r);
      return "key" in p ? [{ r, key: p.key }] : [];
    });
    if (words.length === 0) return new Set();
    const keys = words.map((w) => w.key);
    const held = onHold(await repo.nativeKeyCards(lang, [...new Set(keys)], day));
    const look = () => wordsWithoutCard(keys, held, deps.wordCards, { look: true });
    const first = await look();
    const { soon } = first;
    let { none } = first;
    if (soon) {
      // The server is asked what these mean. Tomorrow's list has the answer, so the number waits.
      await (practice.serverLimit ?? timeLimit)(SILENT_MS).wait(
        () => soon,
        undefined,
        () => true,
      );
      ({ none } = await look());
    }
    return new Set(words.flatMap(({ r, key }) => (none.has(key) ? [r] : [])));
  }

  async function tomorrowDue() {
    const profile = await deps.profile();
    if (!wordsHere(profile)) return null;
    if (deps.ready && !(await deps.ready())) return null;
    const lang = await deps.lang();
    const window = windowOf(nextStudyDayStart((deps.now ?? Date.now)()));
    const input = await dayPlanInput({
      repo,
      lang,
      ...window,
      now: window.day,
      stop: await routePlace(repo, lang, profile),
      starterFrom: profile.starterFrom ?? 1,
      settings: await deps.settings(),
      freshCount: practice.freshCount,
      starterWords: deps.starterWords,
      firstStory: deps.firstStory,
    });
    // New words and checks of marked words do not come back, and a place for a sentence is no word.
    const backIn = (of: DayPlanInput) =>
      buildDayPlan(of)
        .steps.filter((s) => s.kind === "words")
        .flatMap((s) => s.items)
        .filter((r) => !r.startsWith("n:") && !r.startsWith("k:"));
    // Tomorrow's first look counts the topics that are not counted yet, and their grammar takes
    // places from the words. So the number is also read with those topics full.
    const topics = input.grammar.topics.map((t) =>
      practice.topicCounted?.(t.topic) === false ? { ...t, fresh: FULL } : t,
    );
    const plans = [backIn(input), backIn({ ...input, grammar: { ...input.grammar, topics } })];
    const out = await cannotAsk(lang, window.day, [...new Set(plans.flat())]);
    return { items: Math.min(...plans.map((back) => back.filter((r) => !out.has(r)).length)) };
  }

  // One look with what else a done day asks at the same time.
  return { tomorrowDue: () => repo.oneLook(tomorrowDue) };
}
