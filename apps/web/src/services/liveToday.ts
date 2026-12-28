/**
 * Today (spec S2 to S14, S26, S64): the day's plan, made at the first look of the day and kept as
 * a synced event, how much of it is done, and the lesson that comes next.
 */
import type { StarterWord } from "@app/anki";
import type { KeyValueStorage } from "@app/ai";
import {
  type CardSchedule,
  DEFAULT_FSRS_PARAMS,
  type DayPart,
  type DayPlan,
  type DoneFacts,
  type Exercise,
  type ItemRef,
  type LanguageProfile,
  type PartSlot,
  type PlanStep,
  type ScheduleContext,
  type StopLevel,
  answerCard,
  answerRefs,
  buildDayPlan,
  dayParts,
  LEARN_AHEAD_MS,
  isDone,
  measuredMinutes,
  nextStudyDayStart,
  openLessons,
  parseRef,
  partHolds,
  partSlots,
  planProgress,
  ref,
  refsInStep,
  reviewRefs,
  splitMeaningKey,
  stepOfLesson,
  studyDayHere,
  studyDayStart,
  wordsHere,
} from "@app/core";
import { grammarTopic } from "@app/content";
import {
  type AppEvent,
  type CardAnswer,
  type HeldPlan,
  type NativeCardChange,
  type Turn,
  type VuurtorenRepository,
  takeTurn,
} from "@app/db";
import type { GrammarAhead, OpenQuestion, RefFacts } from "./livePractice.js";
import { onHold, wordsWithoutCard } from "./noCard.js";
import { routePlace, stopOfList } from "./routePlace.js";
import {
  type PlanSources,
  dayPlanInput,
  levelKeys,
  lessonSizeOf,
  minutesOf,
  orElse,
  windowOf,
} from "./todayInput.js";
import { type GrammarLesson, createTodayGrammar } from "./todayGrammar.js";
import { topicOrder } from "./topicOrder.js";
import { SILENT_MS, type TimeLimit, timeLimit } from "./timeLimit.js";
import {
  type Practiced,
  answersNeeded,
  answersOnDay,
  enoughDone,
  withoutGone,
  withoutStuck,
} from "./todayDone.js";
import { sentenceWords } from "./todaySentences.js";
import type { TodayOptions } from "./todayTypes.js";
import type { Settings, TodayServices, TodayView } from "./types.js";
import type { MadeCards, WordCards } from "./wordCards.js";

/** The name of the step with the day's words. */
const YOUR_WORDS = "Your words";
/** The name of a lesson with sentences. */
const LESSON = "Lesson";
/** After a try without the server, Continue goes past places that wait for it for this long. */
const AWAY_MS = 60_000;
/** The first look of a day waits this long for the sync at the app's start. */
const SYNC_WAIT_MS = 2000;
const DAY_MS = 86_400_000;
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
    /**
     * The sentences of the day's lesson: the first of `words` that can have one get the `places` in
     * their order. It grades no card. `onAway` is called when the server did not answer, so that a
     * place without an exercise may still get one. Not there: the day has no sentences.
     */
    sentenceLesson?(
      o: {
        places: readonly ItemRef[];
        words: readonly string[];
        plan: DayPlan;
        onAway?: () => void;
      },
      opts?: TodayOptions,
    ): Promise<Exercise[]>;
    freshCount: PlanSources["freshCount"];
    /** False while `freshCount` still lacks what the server has for the topic. */
    topicCounted?(topicId: string): boolean;
    /** A grammar lesson of the plan, made before it is opened. Without it the day has none. */
    grammarAhead?(
      refs: readonly ItemRef[],
      plan: DayPlan,
      avoid: ReadonlySet<string>,
    ): Promise<GrammarAhead>;
    /** The learner gets a grammar lesson that an earlier run of the app made. */
    grammarShown?(exercises: readonly Exercise[]): void;
    /** Which of these words and cards a lesson can ask on this device now. Without it all of them. */
    askableRefs?(
      refs: readonly ItemRef[],
      opts: { noVoice: boolean; read?: RefFacts; turn?: () => Turn },
    ): Promise<Set<ItemRef>>;
    /** The same for named words, with the text they were tapped in; null reads no text. */
    askableKeys?(
      keys: readonly string[],
      textId?: string | null,
      opts?: Pick<TodayOptions, "noVoice"> & { turn?: () => Turn },
    ): Promise<Set<string>>;
    /** The words with their article, as far as this device knows. Without it the words alone. */
    wordNames?(keys: readonly string[], opts?: { turn?: () => Turn }): Promise<string[]>;
    /** The open question to the server for the English of words that it was not asked about before. */
    englishAsked?(): Promise<void> | null;
    /** That question for as long as it has no answer, also when no number waits for it any more. */
    englishOpen?(): OpenQuestion | null;
    /** A limit for a wait on the server, short when it was silent less than a minute ago. */
    serverLimit?(ms: number): TimeLimit;
    /** Resolves when the lesson that Practice makes for its own count is there. */
    counting?(): Promise<void>;
    /** Asks the server how many sentences the first few of `topics` have; true when it answered. */
    countTopics?(topics: readonly string[]): Promise<boolean>;
  };
  /** The first cards of words without one. */
  wordCards: Pick<WordCards, "make" | "ensure">;
  starterWords: () => Promise<readonly StarterWord[]>;
  firstStory?: (stop: StopLevel) => Promise<readonly string[] | null>;
  /** Saves the level found on this device in the profile, when it has none. */
  adoptStart?: () => Promise<void>;
  /** False while setup is not done, or a joining device waits for its first sync. */
  ready?: () => Promise<boolean>;
  /** The tables don't have the whole log yet: `ready` waits for it, and nothing is made till then. */
  behind?: () => boolean;
  /** Resolves when a sync of this study day has ended, at once when none is set up. */
  synced?: (day: number) => Promise<void>;
  /** Writes the start day when there is none yet: the plan reads it. */
  startDay?: () => Promise<void>;
  storage?: KeyValueStorage;
  now?: () => number;
}

const itemsOf = (plan: DayPlan): ItemRef[] => plan.steps.flatMap((s) => s.items);
/** The step of the grammar among `refs`, which are of one topic at most. */
const grammarStep = (plan: DayPlan, refs: readonly ItemRef[]): PlanStep | undefined =>
  plan.steps.find((s) => s.kind === "grammar" && s.items.some((r) => refs.includes(r)));
/** About how long these parts take, in minutes: at least 1 when there is something. */
function minutesOfParts(parts: readonly DayPart[], of: "seconds" | "secondsLeft"): number {
  const seconds = parts.reduce((sum, p) => sum + p[of], 0);
  return seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0;
}
const topicTitle = (id: string | undefined): string => (id && grammarTopic(id)?.title) || "Grammar";

/** The words marked I know it: each counts as Understand from the mark on (S20). */
async function knownCredit(repo: VuurtorenRepository, lang: string): Promise<Set<string>> {
  return new Set((await repo.knownMarks(lang)).map((m) => m.key));
}

/**
 * The memory of a card whose check was missed. Its last answer stays the mark, so Good would count
 * the days since then as remembered. The stability is therefore lower than the one Again leaves:
 * with it, Good a day from now gives the same memory as Good after Again.
 */
function missedMemory(
  schedule: CardSchedule,
  now: number,
  ctx: ScheduleContext,
): Pick<CardSchedule, "stability" | "difficulty"> {
  const dayEnd = nextStudyDayStart(now);
  const again = answerCard(schedule, 1, now, ctx, dayEnd);
  const { difficulty } = again;
  const good = (s: CardSchedule) => answerCard(s, 3, now + DAY_MS, ctx, dayEnd + DAY_MS).stability;
  const wanted = good(again);
  let low = 0.01;
  let high = again.stability;
  // Halved 30 times, the gap is far under a minute.
  for (let i = 0; i < 30; i++) {
    const stability = (low + high) / 2;
    if (good({ ...schedule, stability, difficulty }) > wanted) high = stability;
    else low = stability;
  }
  return { stability: high, difficulty };
}

/**
 * A missed check sets the word back to Learning (R14.6), and its cards come back the next study
 * day; one that is due sooner keeps its date. The next Good sends them as far as any forgotten word
 * (`missedMemory`). A word no longer marked keeps its state.
 * The events go in one write with the answer.
 */
export async function missedCheck(
  repo: VuurtorenRepository,
  lang: string,
  key: string,
  now: number,
): Promise<AppEvent[]> {
  if (!(await knownCredit(repo, lang)).has(key)) return [];
  const learning: AppEvent = { type: "WordStateSet", lang, key, state: "learning" };
  const next = nextStudyDayStart(now);
  const cards = (await repo.nativeKeyCards(lang, [key], studyDayStart(now))).filter(
    ({ card }) => card.schedule && !card.suspended,
  );
  if (!cards.length) return [learning];
  const params = (await repo.fsrsParams(lang))?.params ?? [...DEFAULT_FSRS_PARAMS];
  const merged = (await repo.nativeMerged(lang)).cards;
  // Synced as the move of a word looked up while reading. An answer given since then wins.
  const changes = cards.flatMap(({ card, options }): NativeCardChange[] => {
    const schedule = card.schedule!;
    const { lastReview } = schedule;
    const away = schedule.due > next;
    // A card in its learning steps has no long memory to lose.
    if (!away && schedule.state !== 2) return [];
    const memory = missedMemory(schedule, now, { options, params, fuzz: false });
    const from = merged.get(card.id);
    return [
      {
        cardId: card.id,
        ...(away ? { due: { to: "now", at: next, days: 0, dayEnd: next, lastReview } } : {}),
        ...(schedule.state === 2 ? { memory: { ...memory, lastReview } } : {}),
        ...(from ? { merged: from } : {}),
      },
    ];
  });
  if (!changes.length) return [learning];
  return [learning, { type: "NativeCardsChanged", lang, reason: "reading", params, changes }];
}

/** The facts by the answers alone: a card in a step has an answer. */
const withoutSteps = (facts: DoneFacts): DoneFacts => ({ ...facts, inStep: new Set() });
/** Something of the list was answered or marked: it is not made again. */
const begun = (plan: DayPlan, facts: DoneFacts): boolean => {
  const given = withoutSteps(facts);
  return itemsOf(plan).some((r) => isDone(r, given));
};

export function createLiveToday(deps: LiveTodayDeps) {
  /** How many wait for the plan now: the screen of today, and the others that show a count of it. */
  const waits = { first: 0, normal: 0 };
  /** The plan's calls go as early as the one who waits for it needs, also after they were asked. */
  const turnNow = (): Turn => (waits.first > 0 ? "first" : waits.normal > 0 ? "normal" : "later");
  const repo = takeTurn(deps.repo, turnNow);
  async function waitingFor<T>(turn: keyof typeof waits, work: () => Promise<T>): Promise<T> {
    waits[turn]++;
    try {
      return await deps.repo.oneLook(work);
    } finally {
      waits[turn]--;
    }
  }
  const clock = deps.now ?? Date.now;
  const serverLimit = deps.practice.serverLimit ?? timeLimit;

  /**
   * The cards that hold the day open while they are in a step: those answered on Review alone. One
   * that was done for the day stays done: missed in a reader's blank first, or answered after a step
   * that the day did not wait for.
   */
  async function openInReview(
    lang: string,
    plan: DayPlan,
    reviews: readonly CardAnswer[],
  ): Promise<ReadonlySet<number>> {
    const elsewhere = new Set(reviews.flatMap((r) => (r.via ? [r.cardId] : [])));
    const open = new Set(reviews.map((r) => r.cardId).filter((id) => !elsewhere.has(id)));
    const seen = new Set<number>();
    const again = new Set<number>();
    for (const { cardId } of reviews) {
      if (seen.has(cardId) && open.has(cardId)) again.add(cardId);
      seen.add(cardId);
    }
    for (const { cardId, before: b } of await repo.nativeCardReviews(lang, [...again]))
      if (b && b.lastReview >= plan.day && b.due - b.lastReview > LEARN_AHEAD_MS)
        open.delete(cardId);
    return open;
  }

  /**
   * The answers, reviews and marks "I know it" in the plan's window, by what they do. A list that was
   * made a moment ago (`fresh`) has no word twice and nothing that is done, so its cards are not read.
   */
  async function givenFacts(lang: string, plan: DayPlan, { fresh = false } = {}) {
    const [answers, reviews, marks] = await Promise.all([
      repo.answersBetween(lang, plan.day, plan.dayEnd),
      repo.cardAnswers(lang, plan.day, plan.dayEnd),
      repo.knownMarks(lang),
    ]);
    const words = answers.filter((a) => !a.fromTopic);
    const reviewed = new Set(reviews.map((r) => r.cardId));
    // With the cards of the list, for the questions that follow.
    const listed = itemsOf(plan).flatMap((r) => {
      const p = parseRef(r);
      return p.type === "c" ? [p.cardId] : [];
    });
    const listCards = fresh
      ? []
      : await repo.nativeCardFacts(lang, [...new Set([...reviewed, ...listed])]);
    const cards = listCards.filter((c) => reviewed.has(c.id));
    const inStep = refsInStep(plan, cards, await openInReview(lang, plan, reviews));
    const reviewedKeys = new Set(cards.flatMap((c) => (c.key ? [c.key] : [])));
    const items = new Set(words.map((a) => `${a.key}\u0000${a.skill}`));
    // A word planned as an exercise before it had a card is done by the card's review.
    for (const r of itemsOf(plan)) {
      const p = parseRef(r);
      if (p.type === "x" && reviewedKeys.has(p.key)) items.add(`${p.key}\u0000${p.skill}`);
    }
    return {
      answers,
      reviews,
      listCards,
      /** The word of each card that was answered. */
      cardKeys: new Map(cards.map((c) => [c.id, c.key])),
      facts: {
        items,
        keys: new Set([...words.map((a) => a.key), ...reviewedKeys]),
        cards: reviewed,
        planRefs: new Set(answers.flatMap((a) => a.planRefs ?? [])),
        marked: new Set(
          marks.filter((m) => m.at >= plan.day && m.at < plan.dayEnd).map((m) => m.key),
        ),
        inStep,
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

  /**
   * Remembers which refs of a lesson no exercise stands for. Not an answer, and on this device only.
   * Of the words that is one the lesson found nothing for although it could be asked, so that the day
   * does not wait for it.
   */
  function noteNotAsked(day: number, refs: readonly ItemRef[], asked: ReadonlySet<ItemRef>) {
    const before = notAskedOn(day);
    const now = new Set(before);
    for (const r of refs) {
      if (asked.has(r)) now.delete(r);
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

  const grammar = createTodayGrammar({
    now: clock,
    day: async () => {
      const lang = await deps.lang();
      const plan = (await repo.planAt(lang, clock()))?.plan;
      return plan
        ? { plan, answers: await repo.answersBetween(lang, plan.day, plan.dayEnd) }
        : null;
    },
    ahead: deps.practice.grammarAhead,
    limit: serverLimit,
    notAsked: notAskedOn,
    storage: deps.storage,
    shown: (exercises) => deps.practice.grammarShown?.(exercises),
  });
  type GrammarLessons = ReadonlyMap<PlanStep, GrammarLesson>;

  /** Keeps what no exercise stands for, so that the day can end without it. */
  function noteGrammar(plan: DayPlan, lessons: GrammarLessons): void {
    for (const { exercises, asks, out } of lessons.values())
      if (exercises) noteNotAsked(plan.day, [...asks, ...out], new Set(asks));
  }

  /** The new words whose word has a card on the list too, as after a merge: the card stands for both. */
  function onCard(plan: DayPlan, { listCards }: Pick<Given, "listCards">): Set<ItemRef> {
    const items = new Set(itemsOf(plan));
    const keys = new Set(listCards.flatMap((c) => (items.has(ref.card(c.id)) ? [c.key] : [])));
    return new Set(
      [...items].filter((r) => {
        const p = parseRef(r);
        return p.type === "n" && keys.has(p.key);
      }),
    );
  }

  /** What is in no number: grammar past a lesson's length, what is in `cannot`, and `onCard`. */
  const leftOut = (
    plan: DayPlan,
    lessons: GrammarLessons,
    cannot: ReadonlySet<ItemRef>,
    given: Pick<Given, "listCards">,
  ): { out: Set<ItemRef> } => ({
    out: new Set([
      ...[...lessons.values()].flatMap((l) => l.out),
      ...cannot,
      ...onCard(plan, given),
    ]),
  });

  /** The screen found no Dutch voice, as it said at its last look or Start. */
  let noVoice = false;

  /** The question for the English of the list's words, and the wait of the day's numbers for it. */
  let english = null as { open: Promise<void>; wait: Promise<void> | null } | null;
  /** Words whose English the numbers waited for once. */
  const askedFor = new Set<string>();
  const englishAsked = () => english?.wait ?? null;
  function noteEnglish(later: readonly string[], soon: MadeCards["soon"]): void {
    if (!soon || english || later.every((key) => askedFor.has(key))) return;
    for (const key of later) askedFor.add(key);
    const end = () => void (english = null);
    const mine: { open: Promise<void>; wait: Promise<void> | null } = {
      open: soon.then(end, end),
      wait: null,
    };
    english = mine;
    mine.wait = serverLimit(SILENT_MS)
      .wait(
        () => soon,
        false,
        (answered) => answered,
      )
      .then(
        () => void (mine.wait = null),
        () => void (mine.wait = null),
      );
  }

  /** Words that no sentence was found for today, while the server answered. */
  let unusable: { day: number; keys: Set<string> } = { day: 0, keys: new Set() };
  /** Until then no sentence is asked again of a server that was away. */
  let awayTill = 0;

  /** `sentenceWords` of the plan, with the newest event that it was read with. */
  let ready: { of: string; words: Promise<string[]> } | null = null;
  /** It reads all cards and words, so it is read again only after something was written. */
  async function readyNow(lang: string, plan: DayPlan): Promise<string[]> {
    const { deviceId, seq } = await repo.head();
    const of = JSON.stringify([lang, plan.day, plan.dayEnd, plan.stop, deviceId, seq]);
    if (ready?.of === of) return ready.words;
    const mine = {
      of,
      words: sentenceWords({ repo, lang, plan, starterWords: deps.starterWords }),
    };
    ready = mine;
    mine.words.catch(() => {
      if (ready === mine) ready = null;
    });
    return mine.words;
  }

  /** The words that can have a sentence of the day now, in their order. */
  async function wordsNow(lang: string, plan: DayPlan): Promise<string[]> {
    if (unusable.day !== plan.day) unusable = { day: plan.day, keys: new Set() };
    const words = await readyNow(lang, plan);
    return words.filter((key) => !unusable.keys.has(key));
  }

  const isPlace = (r: ItemRef) => parseRef(r).type === "s";
  const isGrammar = (r: ItemRef) => parseRef(r).type === "g";
  const isFlashcard = (r: ItemRef) => !isPlace(r) && !isGrammar(r);

  /** Open words without English here: all of them, and those the server is asked about right now. */
  interface EnglishOf {
    missing: Set<ItemRef>;
    asking: Set<ItemRef>;
  }

  /**
   * The open refs that can't be asked on this device now. This is the one place that says so, for
   * every number and for Start. Of the flashcards these are the words without a card and without
   * English. A place for a sentence is one when no word is left for it. That is known when the last
   * flashcard is answered: each one before that can still make a word ready. From then on it is out of
   * the day, unless a flashcard is open again.
   */
  async function cannotAsk(
    lang: string,
    plan: DayPlan,
    done: DoneFacts,
    held: ReadonlyMap<string, boolean>,
    /** Gets those of them whose English only the server can say. */
    english?: EnglishOf,
  ): Promise<Set<ItemRef>> {
    const open = [...new Set(itemsOf(plan))].filter((r) => !isDone(r, done) && !isGrammar(r));
    const noted = notAskedOn(plan.day);
    const cannot = new Set(open.filter((r) => noted.has(r)));
    const words = open.flatMap((r) => {
      const p = parseRef(r);
      return "key" in p && !noted.has(r) ? [{ r, key: p.key }] : [];
    });
    if (words.length > 0) {
      const keys = words.map((w) => w.key);
      const { none, later, soon } = await wordsWithoutCard(keys, held, deps.wordCards, {
        look: true,
        turn: turnNow,
      });
      for (const { r, key } of words) {
        if (none.has(key)) cannot.add(r);
        if (!later.includes(key)) continue;
        english?.missing.add(r);
        if (soon) english?.asking.add(r);
      }
      noteEnglish(later, soon);
    }
    if (open.some((r) => isFlashcard(r) && !cannot.has(r))) {
      // Its answer was taken back, or its English came: it can still make a word ready.
      const back = open.filter((r) => isPlace(r) && noted.has(r));
      for (const r of back) cannot.delete(r);
      if (back.length > 0) noteNotAsked(plan.day, back, new Set(back));
      return cannot;
    }
    const places = open.filter((r) => isPlace(r) && !cannot.has(r));
    if (places.length === 0 || (englishAsked() && open.some(isFlashcard))) return cannot;
    const cut = places.slice((await wordsNow(lang, plan)).length);
    for (const r of cut) cannot.add(r);
    // Written down: words that Review makes ready after the list open the day no more (244).
    if (cut.length > 0) noteNotAsked(plan.day, cut, new Set());
    return cannot;
  }

  const openOf = (slot: PartSlot, done: DoneFacts) => slot.refs.filter((r) => !isDone(r, done));

  /**
   * The part that Continue opens: the first with something to ask now, by its place in `slots`, or
   * -1. A lesson with only places can wait for the server, or for words of a later round. It is gone
   * past as long as another part has something to ask.
   */
  async function partNow(
    lang: string,
    plan: DayPlan,
    slots: readonly PartSlot[],
    done: DoneFacts,
  ): Promise<number> {
    const open = slots.map((s) => openOf(s, done));
    let ready: boolean | undefined;
    for (const [i, refs] of open.entries()) {
      if (refs.length === 0) continue;
      if (!refs.every(isPlace)) return i;
      ready ??= clock() >= awayTill && (await wordsNow(lang, plan)).length > 0;
      if (ready) return i;
    }
    return open.findIndex((refs) => refs.length > 0);
  }

  /** What was answered of the plan, also once: a mark "I know it" is no answer. */
  const answeredOf = (facts: DoneFacts): DoneFacts => ({
    ...withoutSteps(facts),
    marked: new Set(),
  });

  /**
   * What a lesson's slot had before this Start: its refs with an answer, and those whose first
   * answer of the day was right. On Review that is Hard and up. In a lesson the exercise says it:
   * a miss there can grade the card Hard.
   */
  function beforeOf(refs: readonly ItemRef[], given: Awaited<ReturnType<typeof givenFacts>>) {
    const answered = answeredOf(given.facts);
    const had = [...new Set(refs)].filter((r) => isDone(r, answered));
    const all = [
      ...given.answers.map((a) => ({ at: a.at, right: !a.wrong, refs: answerRefs(a) })),
      ...given.reviews.map((v) => {
        const key = given.cardKeys.get(v.cardId) ?? null;
        const done = reviewRefs({ cardId: v.cardId, key, first: true });
        // The card is saved right after the exercise of its word.
        const exercise =
          v.via === "practice"
            ? given.answers.findLast((a) => a.key === key && !a.fromTopic && a.at <= v.at)
            : undefined;
        return { at: v.at, right: exercise ? !exercise.wrong : v.rating >= 2, refs: done };
      }),
      // At one time the exercise's own answer comes before the card's.
    ].sort((a, b) => a.at - b.at);
    const right = had.filter((r) => all.find((a) => a.refs.includes(r))?.right);
    return { done: had.length, right: right.length };
  }

  /** What each part holds: what was answered of it, and what is still to ask. */
  async function partsOf(
    lang: string,
    plan: DayPlan,
    slots: readonly PartSlot[],
    given: DoneFacts,
    { done }: Pick<Standing, "done">,
    lessons: GrammarLessons,
    /** Whether the number of a part with these refs is not known yet. */
    unknown: (refs: readonly ItemRef[]) => boolean,
  ): Promise<Pick<TodayView, "holds" | "lessonSteps" | "next"> & { from: From }> {
    const answered = answeredOf(given);
    const parts = slots.map((slot) => {
      const open = openOf(slot, done);
      // A card in a step has an answer and is open.
      const had = slot.refs.filter((r) => isDone(r, answered) && !open.includes(r));
      const made = lessons.get(grammarStep(plan, slot.refs)!);
      const counted = made?.exercises !== null && !unknown(open);
      return { kind: slot.step, open, had, counted, step: stepOfLesson(plan, slot) };
    });
    const isNew = (r: ItemRef) => parseRef(r).type === "n";
    const levelWords = slots.some((s) => s.refs.some(isNew))
      ? await levelKeys(deps.starterWords, plan.stop)
      : new Set<string>();
    const from = { stop: plan.stop, levelWords };
    const at = await partNow(lang, plan, slots, done);
    const now = parts[at];
    return {
      from,
      holds: parts.map(({ open, had, counted }) =>
        counted ? partHolds([...had, ...open], from) : null,
      ),
      lessonSteps: parts.map((s) => s.step),
      next: !now
        ? null
        : now.kind === "cards"
          ? { review: now.open.length }
          : {
              index: at + 1,
              of: parts.length,
              left: now.counted ? now.open.length : null,
              done: now.had.length,
            },
    };
  }

  /** How the open items of a list stand now. */
  interface Standing {
    /** The facts, with what needs no answer any more counted as done (`withoutGone`). */
    done: DoneFacts;
    /** The open words with a card, and whether all their cards are on hold. */
    held: ReadonlyMap<string, boolean>;
  }
  type From = { stop: StopLevel; levelWords: ReadonlySet<string> };
  type Given = Awaited<ReturnType<typeof givenFacts>>;

  async function withGone(
    lang: string,
    plan: DayPlan,
    { facts, listCards }: Pick<Given, "facts" | "listCards">,
  ): Promise<Standing> {
    const open = itemsOf(plan)
      .filter((r) => !isDone(r, facts))
      .map((r) => ({ r, p: parseRef(r) }));
    if (open.length === 0) return { done: facts, held: new Map() };
    const there = new Map(listCards.map((c) => [c.id, c]));
    const keys = open.flatMap(({ p }) => ("key" in p ? [p.key] : []));
    const cardKeys = open.flatMap(({ p }) =>
      p.type === "c" ? (there.get(p.cardId)?.key ?? []) : [],
    );
    // With the word before the `~`: ignored, it takes its meanings along.
    const asked = [...keys, ...cardKeys].flatMap((key) => [key, splitMeaningKey(key).lemma]);
    const infos = await repo.wordsByKeys(lang, [...new Set(asked)]);
    const state = new Map(infos.map((w) => [w.key, w.state]));
    const words = open.flatMap(({ p }) => (p.type === "x" || p.type === "n" ? [p.key] : []));
    let held: ReadonlyMap<string, boolean> = new Map();
    const cardsOf = new Map<string, Practiced[]>();
    const itemsOfWord = new Map<string, (Practiced & { skill: string })[]>();
    if (keys.length > 0) {
      const found = await repo.nativeKeyCards(lang, [...new Set(keys)], plan.day);
      held = onHold(found);
      for (const { key, card } of found)
        if (card.schedule) cardsOf.set(key, [...(cardsOf.get(key) ?? []), card.schedule]);
    }
    if (words.length > 0)
      for (const i of await repo.practiceItems(lang, words))
        itemsOfWord.set(i.key, [...(itemsOfWord.get(i.key) ?? []), i]);
    // A check is of the mark: without it (Follow your practice here, Undo) there is none to do.
    const checks = open.some(({ p }) => p.type === "k");
    const marked = checks ? await knownCredit(repo, lang) : new Set<string>();
    const moved = checks ? await repo.nativeWordsNow(lang) : new Map<string, string>();
    const done = withoutGone(plan, facts, {
      card: (id) => {
        const c = there.get(id);
        return c && { key: c.key, suspended: c.suspended, last: c.schedule };
      },
      state: (key) => state.get(key),
      marked: (key) => marked.has(moved.get(key) ?? key),
      cardsOf: (key) => cardsOf.get(key) ?? [],
      itemsOf: (key) => itemsOfWord.get(key) ?? [],
    });
    return { done, held };
  }

  /**
   * What is done of the list, for whoever asks if it is finished: when only items are left that this
   * device can't ask, they count as done (S28), but not while the server is still asked about them.
   */
  async function finishedFacts(
    lang: string,
    plan: DayPlan,
    given: Pick<Given, "facts" | "listCards">,
  ): Promise<
    { done: DoneFacts; cannot: ReadonlySet<ItemRef>; stuck: ReadonlySet<ItemRef> } & EnglishOf
  > {
    const { done, held } = await withGone(lang, plan, given);
    const of: EnglishOf = { missing: new Set(), asking: new Set() };
    const cannot = await cannotAsk(lang, plan, done, held, of);
    if (cannot.size > 0 && english) return { done, cannot, stuck: new Set(), ...of };
    const stuck = new Set([...notAskedOn(plan.day), ...cannot]);
    return { done: withoutStuck(plan, done, stuck), cannot, stuck, ...of };
  }

  async function doneFacts(lang: string, plan: DayPlan): Promise<DoneFacts> {
    return (await openFacts(lang, plan)).done;
  }

  /** `doneFacts`, with the open refs that this device can't ask (`out`). */
  async function openFacts(
    lang: string,
    plan: DayPlan,
  ): Promise<{ done: DoneFacts; out: ReadonlySet<ItemRef> }> {
    const { done, cannot } = await finishedFacts(lang, plan, await givenFacts(lang, plan));
    // While the server is asked what words mean they are open.
    return { done, out: english ? notAskedOn(plan.day) : cannot };
  }

  /** The days this run of the app wrote down, per language, by their start here. */
  const noted = new Map<string, Set<number>>();
  const notedIn = (lang: string): Set<number> => {
    const days = noted.get(lang) ?? new Set();
    noted.set(lang, days);
    return days;
  };

  /** The days written down as counted, by their start here, also those still being written. */
  async function doneDays(lang: string, from = deps.repo): Promise<ReadonlySet<number>> {
    const stored = await from.doneDays(lang);
    return new Set([...stored.map(studyDayHere), ...notedIn(lang)]);
  }

  /**
   * Writes down that these days counted, so that they count from now on, whatever happens to their
   * answers, their lists or the lesson size. Nobody waits for it.
   */
  function noteDone(lang: string, days: readonly number[]): void {
    const mine = notedIn(lang);
    const fresh = days.filter((day) => !mine.has(studyDayHere(day)));
    if (fresh.length === 0) return;
    for (const day of fresh) mine.add(studyDayHere(day));
    void takeTurn(deps.repo, () => "later")
      .appendAll(
        fresh.map((day) => ({
          type: "SettingChanged" as const,
          key: `done:${lang}:${day}`,
          value: true,
        })),
      )
      // The next look tries again.
      .catch(() => fresh.forEach((day) => mine.delete(studyDayHere(day))));
  }

  /** After a look at a list that is finished: the day counts when something was answered in it. */
  async function noteFinished(lang: string, { day }: DayPlan): Promise<void> {
    if (notedIn(lang).has(studyDayHere(day))) return;
    const later = takeTurn(deps.repo, () => "later");
    if ((await answersOnDay(later, lang, day)) === 0) return;
    if (!(await doneDays(lang, later)).has(studyDayHere(day))) noteDone(lang, [day]);
  }

  /** The list of now and whether Today shows it as finished, for the days that count. Makes none. */
  async function listNow(): Promise<{
    plan: DayPlan;
    total: number;
    finished: boolean;
    /** How many answers the day needs of it (`answersNeeded`), and whether it has them. */
    needs: number;
    enough: boolean;
    /** A flashcard of the list still needs an answer. */
    cardsOpen: boolean;
  } | null> {
    if (!wordsHere(await deps.profile())) return null;
    const lang = await deps.lang();
    const plan = (await repo.planAt(lang, clock()))?.plan;
    if (!plan) return null;
    const given = await givenFacts(lang, plan);
    const twice = onCard(plan, given);
    const all = [...new Set(itemsOf(plan))].filter((r) => !twice.has(r));
    const needed = all.filter((r) => !isPlace(r));
    if (await cardsLeft(lang, plan, given)) {
      const needs = answersNeeded(plan, needed);
      return { plan, total: all.length, finished: false, needs, enough: false, cardsOpen: true };
    }
    const { done, cannot, stuck } = await finishedFacts(lang, plan, given);
    const open = all.filter((r) => !isDone(r, done));
    // What is stuck here must not wait for places that still can be asked.
    const withoutPlaces = plan.steps.filter((s) => s.kind !== "sentences");
    return {
      plan,
      total: all.filter((r) => !cannot.has(r)).length,
      finished: all.length > 0 && open.length === 0,
      needs: answersNeeded(
        plan,
        needed.filter((r) => !cannot.has(r)),
      ),
      enough: enoughDone(plan, withoutStuck({ ...plan, steps: withoutPlaces }, done, stuck)),
      cardsOpen: open.some((r) => isFlashcard(r) && !cannot.has(r)),
    };
  }

  /** Whether a card of the list still needs an answer: told in one read, and often enough. */
  async function cardsLeft(
    lang: string,
    plan: DayPlan,
    { facts, listCards }: Pick<Given, "facts" | "listCards">,
  ): Promise<boolean> {
    const open = itemsOf(plan).filter((r) => !isDone(r, facts) && parseRef(r).type === "c");
    if (open.length === 0) return false;
    const byId = new Map(listCards.map((c) => [c.id, { ...c, last: c.schedule }]));
    const ignored = new Set((await repo.ignoredMarks(lang)).map((m) => m.key));
    const cards: DayPlan = { ...plan, steps: [{ kind: "words", items: open }] };
    const done = withoutGone(cards, facts, {
      card: (id) => byId.get(id),
      state: (key) => (ignored.has(key) ? "ignored" : undefined),
      // Only cards are asked here, and none of them is a check.
      marked: () => true,
      cardsOf: () => [],
      itemsOf: () => [],
    });
    return !open.every((r) => isDone(r, done));
  }

  async function build(
    lang: string,
    window: { day: number; dayEnd: number; stop?: StopLevel },
  ): Promise<{ plan: DayPlan; held: ReadonlyMap<string, boolean> }> {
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
      stop: window.stop ?? (await routePlace(repo, lang, profile)),
      starterFrom: profile.starterFrom ?? 1,
      settings,
      freshCount: deps.practice.freshCount,
      starterWords: deps.starterWords,
      firstStory: deps.firstStory,
    });
    // Read for the list already, so the look that made it asks nothing more.
    const [started, fresh] = await Promise.all([
      repo.nativeCardFacts(lang),
      repo.nativeFresh(lang),
    ]);
    const cards = [...started, ...fresh.map((c) => ({ key: c.key, suspended: false }))];
    return {
      plan: { ...buildDayPlan(input), lessonSize: input.lessonSize },
      held: onHold(
        cards.flatMap(({ key, suspended }) => (key ? [{ key, card: { suspended } }] : [])),
      ),
    };
  }

  async function keep(lang: string, plan: DayPlan): Promise<DayPlan> {
    await repo.append({ type: "TodayPlanned", lang, day: plan.day, dayEnd: plan.dayEnd, plan });
    return plan;
  }

  /** What a plan was compared with last, so the same news is looked at once. */
  let looked = "";
  /** Sentences were counted since the plan was made. */
  let counted = false;

  /** The stop that the list of now should have. */
  const stopNow = async (lang: string, plan: DayPlan): Promise<StopLevel> =>
    stopOfList(repo, lang, await deps.profile(), plan);

  /**
   * What the last look said: the lessons by their size, and what was in none of them. Start asks the
   * same, also when more can be asked since.
   */
  let said: {
    plan: string;
    size: number;
    out: Set<ItemRef>;
    /** The server was still asked about some of the words. */
    asked: boolean;
  } | null = null;
  const saidOf = (plan: DayPlan) => (said?.plan === JSON.stringify(plan) ? said : null);

  /** Who reads the list: Today, Start, or another screen. */
  type Reader = "today" | "start" | "other";

  /**
   * Why the plan of now may have to be made again; empty when there is nothing new. A list that Today
   * said the numbers of stays for Start, and another screen changes it only when the learner did.
   */
  async function news(lang: string, { plan, late }: HeldPlan, by: Reader): Promise<string> {
    const kept = by !== "today" && saidOf(plan) !== null;
    if (kept && by === "start") return "";
    const settings = await deps.settings();
    const why: string[] = [];
    if (plan.minutes !== minutesOf(settings)) why.push("minutes");
    if (plan.lessonSize !== undefined && plan.lessonSize !== lessonSizeOf(settings))
      why.push("size");
    if (plan.stop !== (await stopNow(lang, plan))) why.push("stop");
    if (kept) return why.join(", ");
    if (late !== null) why.push(`late ${late}`);
    // Made by 0.5.2: its words were for lessons, and it has no sentences.
    if (plan.cardPace === undefined) why.push("flashcards");
    if (counted && !plan.steps.some((s) => s.kind === "grammar")) why.push("counts");
    // An empty list has nothing to keep: it fills when words come in.
    if (itemsOf(plan).length === 0) why.push(`empty ${(await repo.head()).seq}`);
    return why.join(", ");
  }

  /** The plan of now. `first` when this look made the day's first one: which words have a card. */
  async function makePlan(
    by: Reader,
  ): Promise<{ lang: string; plan: DayPlan; first?: ReadonlyMap<string, boolean> } | null> {
    if (!wordsHere(await deps.profile())) return null;
    if (deps.ready && !(await deps.ready())) return null;
    const lang = await deps.lang();
    const asked = clock();
    let held = await repo.planAt(lang, asked);
    if (!held && deps.synced) {
      await waitAtMost(deps.synced(windowOf(clock()).day), SYNC_WAIT_MS);
      // The same question within the study day: only a sync that wrote something makes it go out again.
      const now = clock();
      held = await repo.planAt(lang, windowOf(now).day === windowOf(asked).day ? asked : now);
    }
    if (!held) {
      await orElse(async () => deps.adoptStart?.(), undefined);
      // The sync may have brought another profile.
      if (!wordsHere(await deps.profile())) return null;
      counted = false;
      const { plan, held: first } = await build(lang, windowOf(clock()));
      return { lang, plan: await keep(lang, plan), first };
    }
    const { plan } = held;
    const why = await news(lang, held, by);
    if (why === "" || why === looked) return { lang, plan };
    // A list never changes under someone who began it, on any device.
    const { facts } = await givenFacts(lang, plan);
    if (begun(plan, facts)) return { lang, plan };
    const { day, dayEnd } = plan;
    const { plan: again } = await build(lang, { day, dayEnd, stop: await stopNow(lang, plan) });
    looked = why;
    if (JSON.stringify(again) === JSON.stringify(plan)) return { lang, plan };
    await keep(lang, again);
    looked = "";
    return { lang, plan: again };
  }

  /** The plan that is there, for a count that is read again when the tables have the whole log. */
  async function heldPlan(): ReturnType<typeof makePlan> {
    if (!wordsHere(await deps.profile())) return null;
    const lang = await deps.lang();
    const held = await repo.planAt(lang, clock());
    return held && { lang, plan: held.plan };
  }

  let turn: Promise<unknown> = Promise.resolve();
  /** The plan of now. One look at a time, so that looks at the same moment make one plan. */
  function currentPlan(by: Reader): ReturnType<typeof makePlan> {
    if (by === "other" && deps.behind?.()) return heldPlan();
    const make = () => makePlan(by);
    const mine = turn.then(make, make);
    turn = mine.catch(() => undefined);
    return mine;
  }

  /** The topic of the lesson a grammar step has, also when that took another topic's place (S14). */
  const nameOf = (
    step: PlanStep,
    answers: Awaited<ReturnType<typeof givenFacts>>["answers"],
    lessons: GrammarLessons,
  ) =>
    step.kind !== "grammar"
      ? step.kind === "words"
        ? YOUR_WORDS
        : LESSON
      : topicTitle(
          answers.find((a) => a.topic && a.planRefs?.some((r) => step.items.includes(r)))?.topic ??
            lessons.get(step)?.topic ??
            step.topic,
        );

  /** The list may still get grammar: the topics are being counted, and nothing of it was answered. */
  const getsGrammar = (plan: DayPlan, facts: DoneFacts): boolean =>
    countingTopics !== null && !plan.steps.some((s) => s.kind === "grammar") && !begun(plan, facts);

  async function today(opts?: Pick<TodayOptions, "noVoice">): Promise<TodayView | null> {
    noVoice = opts?.noVoice ?? false;
    const now = await currentPlan("today");
    if (!now) return null;
    const { lang, plan } = now;
    const given = await givenFacts(lang, plan, { fresh: now.first !== undefined });
    const { answers, reviews, facts } = given;
    const settings = await deps.settings();
    const size = lessonSizeOf(settings);
    const { mixRounds } = settings;
    const { lessons, waiting } = grammar.look(plan, answers);
    noteGrammar(plan, lessons);
    // A plan made from the log a moment ago holds nothing that is gone.
    const stand: Standing = now.first
      ? { done: facts, held: now.first }
      : await withGone(lang, plan, given);
    const { done } = stand;
    const cannot = await cannotAsk(lang, plan, done, stand.held);
    const asked = cannot.size > 0 && englishAsked() !== null;
    countLater(lang, plan);
    const changes = getsGrammar(plan, facts);
    // Words the server is asked about stay in their part, whose number is not known yet.
    const not = leftOut(plan, lessons, asked ? new Set() : cannot, given);
    said = changes ? null : { plan: JSON.stringify(plan), size, out: not.out, asked };
    const slots = partSlots(plan, size, not, { mixRounds });
    const counts = planProgress(plan, done, size, not, slots);
    // The server may still give English for what is left, however long it takes.
    const mayGrow = cannot.size > 0 && english !== null;
    const progress = { ...counts, finished: counts.finished && !mayGrow };
    const counting = changes || asked || [...lessons.values()].some((l) => l.exercises === null);
    // After this look: nobody waits for a lesson to see the page.
    if (waiting) setTimeout(() => void makeLessons().catch(() => undefined), 0);
    if (progress.finished && progress.total > 0)
      void noteFinished(lang, plan).catch(() => undefined);
    const { from, ...lessonsNow } = await partsOf(
      lang,
      plan,
      slots,
      facts,
      stand,
      lessons,
      (refs) => changes || (asked && refs.some((r) => cannot.has(r))),
    );
    const parts = dayParts(plan, done, size, not, from, { mixRounds });
    return {
      plan,
      progress,
      size,
      minutes: minutesOfParts(parts, "seconds"),
      minutesLeft: minutesOfParts(parts, "secondsLeft"),
      counting,
      parts,
      stepNames: plan.steps.map((s) => nameOf(s, answers, lessons)),
      // A lesson's answer to a card has its time in the exercise already.
      spentMinutes: measuredMinutes(
        [...answers, ...reviews.filter((r) => r.via !== "practice")].map((a) => a.ms),
      ),
      ...lessonsNow,
    };
  }

  /** The exercises for these places. What no word was found for is left out of the day. */
  async function sentencesFor(
    lang: string,
    plan: DayPlan,
    places: readonly ItemRef[],
    /** Flashcards that are still open can make more words ready. */
    cardsOpen: boolean,
    opts?: TodayOptions,
  ): Promise<Exercise[]> {
    const words = await wordsNow(lang, plan);
    let away = false;
    const onAway = () => void (away = true);
    const made =
      words.length > 0
        ? ((await deps.practice.sentenceLesson?.({ places, words, plan, onAway }, opts)) ?? [])
        : [];
    if (made.length >= places.length) return made;
    if (away) {
      // The places stay in the day: the words may have a sentence on the server.
      awayTill = clock() + AWAY_MS;
      return made;
    }
    const asked = new Set(made.map((e) => e.key));
    for (const key of words) if (!asked.has(key)) unusable.keys.add(key);
    if (!cardsOpen) noteNotAsked(plan.day, places, new Set(made.flatMap((e) => e.planRefs ?? [])));
    return made;
  }

  const nextLesson: TodayServices["startToday"] = async (opts) => {
    noVoice = opts?.noVoice ?? false;
    const now = await currentPlan("start");
    if (!now) return null;
    const { lang, plan } = now;
    const given = await givenFacts(lang, plan);
    if (getsGrammar(plan, given.facts)) {
      // Nothing said its number yet, and it is made again in a moment.
      await countingTopics;
      return nextLesson(opts);
    }
    const before = saidOf(plan);
    const settings = await deps.settings();
    const size = before?.size ?? lessonSizeOf(settings);
    const lessons = grammar.lessonsOf(plan, given.answers);
    noteGrammar(plan, lessons);
    const { done, held } = await withGone(lang, plan, given);
    const cannot = await cannotAsk(lang, plan, done, held);
    const asked = englishAsked();
    if (!before && cannot.size > 0 && asked) {
      // No look since the app started, so what an earlier one said may count these words.
      await asked;
      return nextLesson(opts);
    }
    const not = leftOut(plan, lessons, cannot, given);
    // What was in no part then is in none now.
    for (const r of before?.out ?? []) if (!isDone(r, done)) not.out.add(r);
    const slots = partSlots(plan, size, not, { mixRounds: settings.mixRounds });
    const cardsOpen = slots.some((s) => s.step === "cards" && openOf(s, done).length > 0);
    const at = await partNow(lang, plan, slots, done);
    for (const lesson of openLessons(plan, done, size, not, slots)) {
      if (lesson.index <= at) continue;
      // Its flashcards are asked on Review first.
      if (lesson.step === "cards") return null;
      const step = grammarStep(plan, lesson.refs);
      const made = step && lessons.get(step);
      if (made?.exercises === null) {
        // Not made yet, and nothing said its number. Then the day is read again.
        await grammar.make();
        return nextLesson(opts);
      }
      const places = lesson.refs.filter(isPlace);
      const sentences =
        places.length > 0 ? await sentencesFor(lang, plan, places, cardsOpen, opts) : [];
      const exercises = [...sentences, ...(made?.exercises ?? [])];
      // Nothing to ask here: the lesson waits, and the next one opens.
      if (exercises.length === 0) continue;
      if (step && made) grammar.open(plan, step);
      return {
        lesson,
        day: plan.day,
        stepName: sentences.length > 0 ? LESSON : topicTitle(made?.topic),
        exercises,
        before: beforeOf(slots[lesson.index - 1]!.refs, given),
      };
    }
    return null;
  };

  /** Makes the day's lessons, after the one that Practice is making for its count. */
  async function makeLessons(): Promise<void> {
    await deps.practice.counting?.();
    await grammar.make();
  }

  /**
   * The day's list is there. Start on Practice waits for it, as the one on Today does. With `again`
   * it is made again when a look at Today would do that, for the count of Practice.
   */
  async function dayListed({ again = false } = {}): Promise<void> {
    if (again) await waitingFor("normal", () => currentPlan("today"));
    else await waitingFor("first", () => currentPlan("start"));
  }

  /** The day's count is over. Practice waits for it before it makes a lesson for its own count. */
  async function dayCounted(): Promise<void> {
    // The first look of a day may still be making the list.
    await currentPlan("other").catch(() => undefined);
    await countingTopics;
    await grammar.make();
    await englishAsked();
  }

  /** Resolves when nothing of the day is being counted: a look then has all numbers. */
  async function todayCounted(): Promise<void> {
    await deps.practice.counting?.();
    await dayCounted();
  }

  /**
   * The plan and its refs not done yet, for Review; null without a plan. With `part` only the
   * flashcards that Continue opens: with rounds (304) those of the open round, and none while its
   * exercises come next. `more` then says that a later round has flashcards too.
   */
  async function openRefs({ part = false } = {}): Promise<{
    plan: DayPlan;
    open: ItemRef[];
    more?: true;
    done?: number;
  } | null> {
    const now = await currentPlan("other");
    if (!now) return null;
    const { lang, plan } = now;
    const given = await givenFacts(lang, plan);
    const { done, cannot, asking, missing } = await finishedFacts(lang, plan, given);
    const refs = [...new Set(itemsOf(plan))];
    const open = refs.filter((r) => !isDone(r, done));
    if (refs.length > 0 && open.length === 0) void noteFinished(lang, plan).catch(() => undefined);
    // Review waits for the English of its words itself, and says how many still have none.
    if (!part) return { plan, open: refs.filter((r) => !isDone(r, done) || missing.has(r)) };
    const settings = await deps.settings();
    const size = saidOf(plan)?.size ?? lessonSizeOf(settings);
    const lessons = grammar.lessonsOf(plan, given.answers);
    // As on Today: once it waited for the English, the day goes on without these words.
    const no = englishAsked() ? [...cannot].filter((r) => !asking.has(r)) : [...cannot];
    const not = leftOut(plan, lessons, new Set(no), given);
    const slots = partSlots(plan, size, not, { mixRounds: settings.mixRounds });
    const at = await partNow(lang, plan, slots, done);
    const cards = slots.map((s) =>
      s.step === "cards" ? s.refs.filter((r) => !isDone(r, done) || asking.has(r)) : [],
    );
    const mine = cards[at] ?? [];
    const more = cards.slice(at + 1).some((c) => c.length > 0);
    // With rounds the words that wait can be of a later one, so they come after the last flashcard.
    const alone = more || (settings.mixRounds && mine.length > 0);
    return {
      plan,
      done: slots[at]?.step === "cards" ? slots[at].refs.length - mine.length : 0,
      // Words that wait don't hold the part open. Review says how many there are.
      open: alone ? mine : [...new Set([...mine, ...missing])],
      ...(more && { more: true as const }),
    };
  }

  let countedDay = 0;
  /** The count of today's topics, for as long as the numbers of a list without grammar wait for it. */
  let countingTopics: Promise<void> | null = null;
  /**
   * Once a day, after the list is there: how many sentences the server has for the topics that come
   * next, so that a learner who never opens Grammar gets it in the day too. A list without grammar and
   * without an answer is then made again.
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
    const count = async () => {
      // After this look.
      await new Promise((done) => setTimeout(done, 0));
      const { order } = await topicOrder(repo, lang, plan.stop, plan.day);
      const asked = countTopics(order).then((got) => {
        if (got) counted = true;
        return got;
      });
      // An answer that comes later is for the next look, as this list has its numbers by then.
      asked.catch(() => undefined);
      await serverLimit(SILENT_MS).wait(() => asked, false);
      if (counted) await currentPlan("other");
    };
    const mine = count()
      .catch(() => undefined)
      .finally(() => {
        if (countingTopics === mine) countingTopics = null;
      });
    countingTopics = mine;
  }

  const startToday: TodayServices["startToday"] = (opts) =>
    waitingFor("first", () => nextLesson(opts));

  return {
    today: (opts?: Pick<TodayOptions, "noVoice">) => waitingFor("first", () => today(opts)),
    startToday,
    todayCounted,
    dayCounted,
    dayListed,
    doneFacts,
    openFacts,
    listNow: ({ first = false } = {}) => waitingFor(first ? "first" : "normal", listNow),
    doneDays,
    noteDone,
    notAskedOn,
    noteNotAsked,
    /** The screen found no Dutch voice at its last look or Start. */
    voiceOff: () => noVoice,
    /** A sync changed the tables, maybe without a new event. */
    invalidate: () => void (ready = null),
    /** With `later` nobody waits for it: the plan is read after what the open screen needs. */
    reviewPlan: ({
      later,
      part = false,
    }: { later?: boolean | undefined; part?: boolean | undefined } = {}) =>
      later ? openRefs({ part }) : waitingFor("normal", () => openRefs({ part })),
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
