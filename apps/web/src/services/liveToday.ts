/**
 * Today (spec S2 to S14, S26, S64): the day's plan, made at the first look of the day and kept as
 * a synced event, how much of it is done, and the lesson that comes next.
 */
import type { StarterWord } from "@app/anki";
import type { KeyValueStorage } from "@app/ai";
import {
  type DayPlan,
  type DoneFacts,
  type Exercise,
  type ItemRef,
  type LanguageProfile,
  type PlanStep,
  type StopLevel,
  UNGRADED,
  answerRefs,
  buildDayPlan,
  isDone,
  minutesFor,
  nextStudyDayStart,
  openLessons,
  parseRef,
  planProgress,
  studyDayStart,
  wordsHere,
} from "@app/core";
import { grammarTopic } from "@app/content";
import { type AppEvent, type HeldPlan, type VuurtorenRepository, takeTurn } from "@app/db";
import { startStop } from "./startStop.js";
import {
  type PlanSources,
  dayPlanInput,
  lessonSizeOf,
  minutesOf,
  orElse,
  windowOf,
} from "./todayInput.js";
import { topicOrder } from "./topicOrder.js";
import { type Practiced, withoutGone } from "./todayDone.js";
import type { TodayOptions } from "./todayTypes.js";
import type { Settings, TodayServices, TodayView } from "./types.js";

/** The name of the step with the day's words. */
const YOUR_WORDS = "Your words";
/** The first look of a day waits this long for the sync at the app's start. */
const SYNC_WAIT_MS = 2000;
/** The study day the sentences of topics were last counted for, per device. */
const COUNTED_KEY = "vuurtoren.topicsCounted";
/** The refs of today's plan that this device found no exercise for. */
const NOT_ASKED_KEY = "vuurtoren.notAsked";

export interface LiveTodayDeps {
  repo: VuurtorenRepository;
  lang: () => Promise<string>;
  settings: () => Promise<Settings>;
  profile: () => Promise<LanguageProfile>;
  practice: {
    lessonFromRefs(
      refs: readonly ItemRef[],
      plan: DayPlan,
      opts?: TodayOptions,
    ): Promise<Exercise[]>;
    freshCount: PlanSources["freshCount"];
    /** Asks the server how many sentences the first few of `topics` have; true when it answered. */
    countTopics?(topics: readonly string[]): Promise<boolean>;
  };
  starterWords: () => Promise<readonly StarterWord[]>;
  firstStory?: (stop: StopLevel) => Promise<readonly string[] | null>;
  /** Saves the level found on this device in the profile, when it has none. */
  adoptStart?: () => Promise<void>;
  /** False while setup is not done, or a joining device waits for its first sync. */
  ready?: () => Promise<boolean>;
  /** Resolves when a sync of this study day has ended, at once when none is set up. */
  synced?: (day: number) => Promise<void>;
  /** Writes the start day when there is none yet: the plan reads it. */
  startDay?: () => Promise<void>;
  storage?: KeyValueStorage;
  now?: () => number;
}

const itemsOf = (plan: DayPlan): ItemRef[] => plan.steps.flatMap((s) => s.items);
const topicTitle = (id: string | undefined): string => (id && grammarTopic(id)?.title) || "Grammar";

/** The words marked I know it: each counts as Understand from the mark on (S20). */
export async function knownCredit(repo: VuurtorenRepository, lang: string): Promise<Set<string>> {
  return new Set((await repo.knownMarks(lang)).map((m) => m.key));
}

/**
 * A missed check sets the word back to Learning (R14.6), and its cards come back the next study day
 * (decision 239); one that is due sooner keeps its date. A word no longer marked keeps its state.
 * The events go in one write with the answer.
 */
export const missedCheck = async (...args: Parameters<typeof checkMissed>): Promise<AppEvent[]> =>
  (await checkMissed(...args)).missed;

/** `missedCheck`, and the events that put the word and its cards back ("I said it right"). */
export async function checkMissed(
  repo: VuurtorenRepository,
  lang: string,
  key: string,
  now: number,
): Promise<{ missed: AppEvent[]; back: AppEvent[] }> {
  const mark = (await repo.knownMarks(lang)).find((m) => m.key === key);
  if (!mark) return { missed: [], back: [] };
  const next = nextStudyDayStart(now);
  const away = (await repo.nativeKeyCards(lang, [key], studyDayStart(now))).flatMap(({ card }) =>
    card.schedule && !card.suspended && card.schedule.due > next
      ? [{ cardId: card.id, lastReview: card.schedule.lastReview, was: card.schedule.due }]
      : [],
  );
  const learning: AppEvent = { type: "WordStateSet", lang, key, state: "learning" };
  const known: AppEvent = { type: "WordStateSet", lang, key, state: "known", markedAt: mark.at };
  if (!away.length) return { missed: [learning], back: [known] };
  // Synced as the move of a word looked up while reading. An answer given since then wins.
  const changes = away.map(({ cardId, lastReview }) => ({
    cardId,
    due: { to: "now" as const, at: next, days: 0, dayEnd: next, lastReview },
  }));
  // Only a card that is still due then, and not answered since, goes back to its date.
  const goBack = away.map(({ cardId, lastReview, was }) => ({
    cardId,
    due: { to: "later" as const, at: was, days: 0, dayEnd: next + 1, lastReview },
  }));
  const moved = (list: typeof changes | typeof goBack): AppEvent => ({
    type: "NativeCardsChanged",
    lang,
    reason: "reading",
    changes: list,
  });
  return { missed: [learning, moved(changes)], back: [known, moved(goBack)] };
}

export function createLiveToday(deps: LiveTodayDeps) {
  /** How many wait for the plan now: the screen of today, and the others that show a count of it. */
  const waits = { first: 0, normal: 0 };
  /** The plan's calls go as early as the one who waits for it needs, also after they were asked. */
  const repo = takeTurn(deps.repo, () =>
    waits.first > 0 ? "first" : waits.normal > 0 ? "normal" : "later",
  );
  async function waitingFor<T>(turn: keyof typeof waits, work: () => Promise<T>): Promise<T> {
    waits[turn]++;
    try {
      return await work();
    } finally {
      waits[turn]--;
    }
  }
  const clock = deps.now ?? Date.now;

  /** The answers, reviews and marks "I know it" in the plan's window, by what they do. */
  async function givenFacts(lang: string, plan: DayPlan) {
    const [answers, reviewed, marks] = await Promise.all([
      repo.answersBetween(lang, plan.day, plan.dayEnd),
      repo.reviewedCardIds(lang, plan.day, plan.dayEnd),
      repo.knownMarks(lang),
    ]);
    const words = answers.filter((a) => !a.fromTopic);
    const cards = await repo.nativeCardFacts(lang, reviewed);
    const reviewedKeys = new Set(cards.flatMap((c) => (c.key ? [c.key] : [])));
    const items = new Set(words.map((a) => `${a.key}\u0000${a.skill}`));
    // A word planned as an exercise before it had a card is done by the card's review.
    for (const r of itemsOf(plan)) {
      const p = parseRef(r);
      if (p.type === "x" && reviewedKeys.has(p.key)) items.add(`${p.key}\u0000${p.skill}`);
    }
    return {
      answers,
      facts: {
        items,
        keys: new Set([...words.map((a) => a.key), ...reviewedKeys]),
        cards: new Set(reviewed),
        planRefs: new Set(answers.flatMap((a) => a.planRefs ?? [])),
        marked: new Set(
          marks.filter((m) => m.at >= plan.day && m.at < plan.dayEnd).map((m) => m.key),
        ),
      },
    };
  }

  let notAsked: { day: number; refs: string[] } | null = null;
  /** The refs of the plan's day that this device found no exercise for, at the last try. */
  function notAskedOn(day: number): ReadonlySet<string> {
    if (notAsked?.day !== day) {
      notAsked = { day, refs: [] };
      try {
        const kept = JSON.parse(deps.storage?.getItem(NOT_ASKED_KEY) ?? "null") as typeof notAsked;
        if (kept?.day === day && Array.isArray(kept.refs)) notAsked = kept;
      } catch {
        // Blocked or broken storage: the next Start finds them again.
      }
    }
    return new Set(notAsked.refs);
  }

  /** Remembers which refs of a lesson no exercise stands for. Not an answer, and on this device only. */
  function noteNotAsked(day: number, refs: readonly ItemRef[], exercises: readonly Exercise[]) {
    const asked = new Set(exercises.filter((e) => !UNGRADED.has(e.kind)).flatMap(answerRefs));
    const before = notAskedOn(day);
    const now = new Set(before);
    for (const r of refs) {
      // A card is answered on Review, whatever a lesson can do with it.
      if (asked.has(r) || parseRef(r).type === "c") now.delete(r);
      else now.add(r);
    }
    if (now.size === before.size && [...now].every((r) => before.has(r))) return;
    notAsked = { day, refs: [...now] };
    try {
      deps.storage?.setItem(NOT_ASKED_KEY, JSON.stringify(notAsked));
    } catch {
      // Blocked storage: known until the app closes.
    }
  }

  /** The facts, with what needs no answer any more counted as done (`withoutGone`). */
  async function withGone(lang: string, plan: DayPlan, facts: DoneFacts): Promise<DoneFacts> {
    const open = itemsOf(plan)
      .filter((r) => !isDone(r, facts))
      .map((r) => ({ r, p: parseRef(r) }));
    if (open.length === 0) return facts;
    const ids = open.flatMap(({ p }) => (p.type === "c" ? [p.cardId] : []));
    const there = new Map((await repo.nativeCardFacts(lang, ids)).map((c) => [c.id, c]));
    const keys = open.flatMap(({ p }) => ("key" in p ? [p.key] : []));
    const cardKeys = [...there.values()].flatMap((c) => (c.key ? [c.key] : []));
    const state = new Map(
      (await repo.wordsByKeys(lang, [...new Set([...keys, ...cardKeys])])).map((w) => [
        w.key,
        w.state,
      ]),
    );
    const words = open.flatMap(({ p }) => (p.type === "x" || p.type === "n" ? [p.key] : []));
    const cardsOf = new Map<string, Practiced[]>();
    const itemsOfWord = new Map<string, (Practiced & { skill: string })[]>();
    if (words.length > 0) {
      for (const { key, card } of await repo.nativeKeyCards(lang, words, plan.day))
        if (card.schedule) cardsOf.set(key, [...(cardsOf.get(key) ?? []), card.schedule]);
      for (const i of await repo.practiceItems(lang, words))
        itemsOfWord.set(i.key, [...(itemsOfWord.get(i.key) ?? []), i]);
    }
    // A check is of the mark: without it (Follow your practice here, Undo) there is none to do.
    const checks = open.some(({ p }) => p.type === "k");
    const marked = checks ? await knownCredit(repo, lang) : new Set<string>();
    const moved = checks ? await repo.nativeWordsNow(lang) : new Map<string, string>();
    return withoutGone(
      plan,
      facts,
      {
        card: (id) => {
          const c = there.get(id);
          return c && { key: c.key, suspended: c.suspended, last: c.schedule };
        },
        state: (key) => state.get(key),
        marked: (key) => marked.has(moved.get(key) ?? key),
        cardsOf: (key) => cardsOf.get(key) ?? [],
        itemsOf: (key) => itemsOfWord.get(key) ?? [],
      },
      notAskedOn(plan.day),
    );
  }

  async function doneFacts(lang: string, plan: DayPlan): Promise<DoneFacts> {
    return withGone(lang, plan, (await givenFacts(lang, plan)).facts);
  }

  async function build(lang: string, window: { day: number; dayEnd: number }): Promise<DayPlan> {
    // The words come from a file and are needed after most reads: loaded while those run.
    void orElse(async () => deps.starterWords(), []);
    // A start day that can't be written now is written at a later start.
    await orElse(async () => deps.startDay?.(), undefined);
    const settings = await deps.settings();
    const profile = await deps.profile();
    const input = await dayPlanInput({
      repo,
      lang,
      ...window,
      now: clock(),
      stop: startStop(profile),
      starterFrom: profile.starterFrom ?? 1,
      settings,
      freshCount: deps.practice.freshCount,
      starterWords: deps.starterWords,
      firstStory: deps.firstStory,
    });
    return { ...buildDayPlan(input), lessonSize: input.lessonSize };
  }

  async function keep(lang: string, plan: DayPlan): Promise<DayPlan> {
    await repo.append({ type: "TodayPlanned", lang, day: plan.day, dayEnd: plan.dayEnd, plan });
    return plan;
  }

  /** What a plan was compared with last, so the same news is looked at once. */
  let looked = "";
  /** Sentences were counted since the plan was made. */
  let counted = false;

  /** Why the plan of now may have to be made again; empty when there is nothing new. */
  async function news({ plan, late }: HeldPlan): Promise<string> {
    const settings = await deps.settings();
    const why: string[] = [];
    if (plan.minutes !== minutesOf(settings)) why.push("minutes");
    if (plan.lessonSize !== undefined && plan.lessonSize !== lessonSizeOf(settings))
      why.push("size");
    if (plan.stop !== startStop(await deps.profile())) why.push("stop");
    if (late !== null) why.push(`late ${late}`);
    if (counted && !plan.steps.some((s) => s.kind === "grammar")) why.push("counts");
    // An empty list has nothing to keep: it fills when words come in.
    if (itemsOf(plan).length === 0) why.push(`empty ${(await repo.head()).seq}`);
    return why.join(", ");
  }

  /** The plan of now; `first` when this look made the day's first one. */
  async function makePlan(): Promise<{ lang: string; plan: DayPlan; first?: true } | null> {
    if (!wordsHere(await deps.profile())) return null;
    if (deps.ready && !(await deps.ready())) return null;
    const lang = await deps.lang();
    let held = await repo.planAt(lang, clock());
    if (!held && deps.synced) {
      await waitAtMost(deps.synced(windowOf(clock()).day), SYNC_WAIT_MS);
      held = await repo.planAt(lang, clock());
    }
    if (!held) {
      await orElse(async () => deps.adoptStart?.(), undefined);
      // The sync may have brought another profile.
      if (!wordsHere(await deps.profile())) return null;
      counted = false;
      return { lang, plan: await keep(lang, await build(lang, windowOf(clock()))), first: true };
    }
    const { plan } = held;
    const why = await news(held);
    if (why === "" || why === looked) return { lang, plan };
    // A list never changes under someone who began it, on any device.
    const { facts } = await givenFacts(lang, plan);
    if (itemsOf(plan).some((r) => isDone(r, facts))) return { lang, plan };
    const again = await build(lang, plan);
    looked = why;
    if (JSON.stringify(again) === JSON.stringify(plan)) return { lang, plan };
    await keep(lang, again);
    looked = "";
    return { lang, plan: again };
  }

  let turn: Promise<unknown> = Promise.resolve();
  /** The plan of now. One look at a time, so that looks at the same moment make one plan. */
  function currentPlan(): ReturnType<typeof makePlan> {
    const mine = turn.then(makePlan, makePlan);
    turn = mine.catch(() => undefined);
    return mine;
  }

  /** The topic of the lesson a grammar step had when that took another topic's place (S14). */
  const nameOf = (step: PlanStep, answers: Awaited<ReturnType<typeof givenFacts>>["answers"]) =>
    step.kind !== "grammar"
      ? YOUR_WORDS
      : topicTitle(
          answers.find((a) => a.topic && a.planRefs?.some((r) => step.items.includes(r)))?.topic ??
            step.topic,
        );

  async function today(): Promise<TodayView | null> {
    const now = await currentPlan();
    if (!now) return null;
    const { lang, plan } = now;
    const { answers, facts } = await givenFacts(lang, plan);
    const size = lessonSizeOf(await deps.settings());
    // A plan made from the log a moment ago holds nothing that is gone.
    const fresh = now.first && notAskedOn(plan.day).size === 0;
    const done = fresh ? facts : await withGone(lang, plan, facts);
    const progress = planProgress(plan, done, size);
    countLater(lang, plan);
    return {
      plan,
      progress,
      size,
      minutes: minutesFor(progress.total, plan.pace),
      minutesLeft: minutesFor(progress.left, plan.pace),
      stepNames: plan.steps.map((s) => nameOf(s, answers)),
      spentMinutes: 0,
      holds: [],
    };
  }

  const startToday: TodayServices["startToday"] = async (opts) => {
    const now = await currentPlan();
    if (!now) return null;
    const { lang, plan } = now;
    const size = lessonSizeOf(await deps.settings());
    for (const lesson of openLessons(plan, await doneFacts(lang, plan), size)) {
      const exercises = await deps.practice.lessonFromRefs(lesson.refs, plan, opts);
      noteNotAsked(plan.day, lesson.refs, exercises);
      // Nothing to ask here: the lesson waits, and the next one opens.
      if (exercises.length === 0) continue;
      const stepName = lesson.step === "grammar" ? topicTitle(exercises[0]!.topic) : YOUR_WORDS;
      return { lesson, stepName, exercises, before: { done: 0, right: 0 } };
    }
    return null;
  };

  /** The plan and its refs not done yet, for Review; null without a plan. */
  async function openRefs(): Promise<{ plan: DayPlan; open: ItemRef[] } | null> {
    const now = await currentPlan();
    if (!now) return null;
    const facts = await doneFacts(now.lang, now.plan);
    const refs = [...new Set(itemsOf(now.plan))];
    return { plan: now.plan, open: refs.filter((r) => !isDone(r, facts)) };
  }

  let countedDay = 0;
  /**
   * Once a day, after the list is there: how many sentences the server has for the topics that come
   * next, so that a learner who never opens Grammar gets it in the day too.
   */
  function countLater(lang: string, plan: DayPlan): void {
    const { countTopics } = deps.practice;
    if (!countTopics || countedDay === plan.day) return;
    countedDay = plan.day;
    try {
      if (deps.storage?.getItem(COUNTED_KEY) === String(plan.day)) return;
      deps.storage?.setItem(COUNTED_KEY, String(plan.day));
    } catch {
      // Blocked storage: once per start of the app.
    }
    setTimeout(() => {
      void (async () => {
        const { order } = await topicOrder(repo, lang, plan.stop, plan.day);
        if (!(await countTopics(order))) return;
        counted = true;
        await currentPlan();
      })().catch(() => undefined);
    }, 0);
  }

  return {
    today: () => waitingFor("first", today),
    startToday: ((opts) =>
      waitingFor("first", () => startToday(opts))) as TodayServices["startToday"],
    doneFacts,
    /** With `later` nobody waits for it: the plan is read after what the open screen needs. */
    reviewPlan: (opts?: { later?: boolean | undefined }) =>
      opts?.later ? openRefs() : waitingFor("normal", openRefs),
    knownCredit: (lang: string) => knownCredit(repo, lang),
  };
}

/** `p` or the time is up, whichever comes first. A failure is as good as an end. */
async function waitAtMost(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    p.catch(() => undefined),
    new Promise<void>((done) => (timer = setTimeout(done, ms))),
  ]);
  clearTimeout(timer);
}
