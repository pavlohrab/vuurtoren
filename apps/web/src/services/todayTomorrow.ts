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
import { readPrefs } from "../screens/reader/readerPrefs.js";
import { routePlace } from "./routePlace.js";
import { dayPlanInput, windowOf } from "./todayInput.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** More sentences than any grammar lesson takes. */
const FULL = 99;

export function createTodayTomorrow(deps: TodayDataDeps): Pick<TodayDataServices, "tomorrowDue"> {
  const { repo, practice, list } = deps;

  /** The words among `refs` that no lesson can ask on this device, as Today leaves them out. */
  async function cannotAsk(refs: readonly ItemRef[]): Promise<Set<ItemRef>> {
    const noVoice = list.voiceOff();
    const look = async () => {
      const can = await practice.askableRefs?.(refs, { noVoice });
      return new Set(refs.filter((r) => can !== undefined && !can.has(r)));
    };
    const cannot = await look();
    const question = cannot.size > 0 ? practice.englishAsked?.() : null;
    if (!question) return cannot;
    // The server is asked what these mean. Tomorrow's list has the answer, so the number waits.
    await question;
    return look();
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
    // New words and checks of marked words do not come back, and neither do early words (S13).
    const early = new Set(input.early.map((e) => e.ref));
    const backIn = (of: DayPlanInput) =>
      buildDayPlan(of)
        .steps.filter((s) => s.kind === "words")
        .flatMap((s) => s.items)
        .filter((r) => !r.startsWith("n:") && !r.startsWith("k:") && !early.has(r));
    // Tomorrow's first look counts the topics that are not counted yet, and their grammar takes
    // places from the words. So the number is also read with those topics full.
    const topics = input.grammar.topics.map((t) =>
      practice.topicCounted?.(t.topic) === false ? { ...t, fresh: FULL } : t,
    );
    const plans = [backIn(input), backIn({ ...input, grammar: { ...input.grammar, topics } })];
    // A card that no lesson can ask is asked on Review, so it stays.
    const out = await cannotAsk([...new Set(plans.flat())].filter((r) => parseRef(r).type !== "c"));
    /** A word with two skills due is one word. */
    const words = (back: readonly ItemRef[]) =>
      new Set(
        back
          .filter((r) => !out.has(r))
          .map((r) => {
            const p = parseRef(r);
            return p.type === "x" ? p.key : r;
          }),
      ).size;
    return {
      items: Math.min(...plans.map(words)),
      newStory: lang === "nl" && readPrefs().daily,
    };
  }

  return { tomorrowDue };
}
