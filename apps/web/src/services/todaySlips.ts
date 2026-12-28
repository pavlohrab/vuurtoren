/**
 * The slips of words and grammar, for Optional on Today and for Practice. Everything is read from the
 * database, so the slips are the same after a restart and on another device.
 */
import { grammarTopic } from "@app/content";
import {
  ALL_SKILLS,
  type DayPlan,
  GRAMMAR_SET_MIN,
  type Exercise,
  type Tap,
  metExtra,
  mistakesExtra,
  mondayFirst,
  nextStudyDayStart,
  parseRef,
  ref,
  splitMeaningKey,
  studyDayStart,
  wordsHere,
} from "@app/core";
import { type NativeCardFacts, type Turn, type WordInfo, takeTurn } from "@app/db";
import { addDays } from "./todayDays.js";
import { GRAMMAR_LEVELS } from "./grammarLevels.js";
import { routePlace } from "./routePlace.js";
import { longestAgo } from "./startedWords.js";
import {
  checkWaits,
  dueWordsLeft,
  lastAnswers,
  levelKeys,
  newWordOrder,
  orElse,
} from "./todayInput.js";
import type {
  GrammarSlip,
  Slip,
  Slips,
  TodayDataDeps,
  TodayDataServices,
  TodayOptions,
} from "./todayTypes.js";
import { topicOrder } from "./topicOrder.js";

/** Fewest words of a slip, and the text whose tapped words are taken. */
const PLACES = {
  today: { least: 5, pick: "most" },
  practice: { least: 1, pick: "last" },
} as const;
type Place = (typeof PLACES)[keyof typeof PLACES];
/** The words a slip shows. */
const SHOWN = 3;
/** The words of Learn new words. */
const MORE = 10;
/** The words of Words you know, and the days a card is remembered on before its word is one. */
const KNOWN = 10;
const KNOWN_DAYS = 2;
/** The topics on Practice. */
const TOPICS = 3;
const NONE: ReadonlySet<string> = new Set();
const EMPTY: Slips = { met: null, mistakes: null, more: null, known: null, topics: [] };

/** What the page says about a Dutch voice. */
type Voice = Pick<TodayOptions, "noVoice">;

/** Monday 4:00 of the week that `now` is in. */
function mondayOf(now: number): number {
  const day = studyDayStart(now);
  return addDays(day, -mondayFirst(new Date(day).getDay()));
}

interface Answer {
  key: string;
  at: number;
}

/**
 * Whether a right answer takes a missed word out. The keys are compared whole when both name a
 * meaning, as two meanings are two things to learn. A key without a meaning is the word as a whole.
 */
function takesOut(right: Answer, miss: Answer): boolean {
  if (right.at < miss.at) return false;
  const [a, b] = [splitMeaningKey(right.key), splitMeaningKey(miss.key)];
  return a.lemma === b.lemma && (a.sense === null || b.sense === null || a.sense === b.sense);
}

/** The words whose newest answer was wrong. */
function missesLeft(misses: readonly Answer[], rights: readonly Answer[]): Answer[] {
  const byWord = new Map<string, Answer[]>();
  for (const r of rights) {
    const { lemma } = splitMeaningKey(r.key);
    byWord.set(lemma, [...(byWord.get(lemma) ?? []), r]);
  }
  return misses.filter(
    (m) => !(byWord.get(splitMeaningKey(m.key).lemma) ?? []).some((r) => takesOut(r, m)),
  );
}

export function createTodaySlips(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "slips" | "startMoreWords" | "startKnownWords"> {
  /** How many wait for the new words alone: the button of a done day, which goes before the slips. */
  let waiting = 0;
  const turn = (): Turn => (waiting > 0 ? "first" : "normal");
  const repo = takeTurn(deps.repo, turn);
  const clock = deps.now ?? Date.now;

  /** The list of now. Practice can be the first page of a day, and then the list is made. */
  async function planNow(lang: string): Promise<DayPlan | null> {
    const held = await repo.planAt(lang, clock());
    if (held) return held.plan;
    return (await orElse(() => deps.list.reviewPlan(), null))?.plan ?? null;
  }

  /** What the slips of words go by. */
  async function readWords(lang: string) {
    const here = wordsHere(await deps.profile());
    const plan = here ? await planNow(lang) : null;
    const [infos, moved, cards, fresh, answers] = await Promise.all([
      repo.words(lang, { statesOnly: true }),
      repo.nativeWordsNow(lang),
      repo.nativeCardFacts(lang),
      here ? repo.nativeFresh(lang) : [],
      repo.practiceAnswers(lang),
    ]);
    /** The word of a key, under the name it has after a merge. */
    const wordOf = (key: string): string => {
      const { lemma } = splitMeaningKey(moved.get(key) ?? key);
      return splitMeaningKey(moved.get(lemma) ?? lemma).lemma;
    };
    const wordsOf = (keys: readonly (string | null)[]): Set<string> =>
      new Set(keys.flatMap((key) => (key ? [wordOf(key)] : [])));
    const inState = (state: WordInfo["state"]) =>
      wordsOf(infos.filter((w) => w.state === state).map((w) => w.key));
    const listed = (plan?.steps ?? []).flatMap((s) => s.items).map(parseRef);
    return {
      here,
      plan,
      infos,
      fresh,
      moved,
      wordOf,
      cards,
      // A grammar answer counts for its topic only.
      answers: answers.filter((a) => !a.fromTopic),
      planned: wordsOf([
        ...listed.flatMap((p) => ("key" in p ? [p.key] : [])),
        ...(await cardKeys(
          lang,
          cards,
          listed.flatMap((p) => (p.type === "c" ? [p.cardId] : [])),
        )),
      ]),
      known: inState("known"),
      ignored: inState("ignored"),
      /** With words in Anki: added to Anki from here, or answered there. */
      saved: wordsOf(
        here
          ? fresh.filter((c) => c.position < 0).map((c) => c.key)
          : infos
              .filter((w) => w.addedNoteId !== undefined || w.ankiLastReview !== undefined)
              .map((w) => w.key),
      ),
    };
  }
  type Words = Awaited<ReturnType<typeof readWords>>;

  /** The words of these cards. One that was never answered is not in `started`. */
  async function cardKeys(
    lang: string,
    started: readonly NativeCardFacts[],
    ids: readonly number[],
  ): Promise<(string | null)[]> {
    const keyOf = new Map(started.map((c) => [c.id, c.key]));
    // By the id of the card.
    const others = ids.filter((id) => !keyOf.has(id));
    for (const c of others.length > 0 ? await repo.nativeCardFacts(lang, others) : [])
      keyOf.set(c.id, c.key);
    return ids.map((id) => keyOf.get(id) ?? null);
  }

  const askable = async (
    keys: readonly string[],
    textId: string | null | undefined,
    voice: Voice,
  ): Promise<ReadonlySet<string>> =>
    (await deps.practice.askableKeys?.(keys, textId, { ...voice, turn })) ?? new Set(keys);

  async function slipOf(keys: string[]): Promise<Slip> {
    const shown = keys.slice(0, SHOWN);
    const words =
      (await deps.practice.wordNames?.(shown, { turn })) ??
      shown.map((key) => splitMeaningKey(key).lemma);
    return { keys, words };
  }

  /**
   * The tapped words of one text. The texts are asked about one at a time, in the order they would be
   * taken in, until no other can take the place of the best one.
   */
  async function metSlip(
    lang: string,
    w: Words,
    { least, pick }: Place,
    voice: Voice,
    asCards = false,
  ): Promise<Slips["met"]> {
    const [lookups, texts] = await Promise.all([repo.lookups(lang), repo.listTexts()]);
    const titles = new Map(texts.map((t) => [t.id, t.title]));
    const practiced = new Set([
      ...w.answers.map((a) => w.wordOf(a.key)),
      ...w.cards.flatMap((c) => (c.key ? [w.wordOf(c.key)] : [])),
    ]);
    const out = new Set([...w.planned, ...w.known, ...w.ignored, ...w.saved]);
    let left: Tap[] = lookups
      // By the id of the text.
      .filter((t) => titles.has(t.textId))
      .map((t) => ({ ...t, key: w.moved.get(t.key) ?? t.key }));
    const looked: Tap[] = [];
    const can = new Set<string>();
    for (;;) {
      const best = metExtra(looked, practiced, out, { least, pick, askable: can });
      const next = metExtra(left, practiced, out, { least, pick });
      if (best && (pick === "last" || !next || next.keys.length <= best.keys.length)) {
        const textId = best.textId!;
        return { ...(await slipOf(best.keys)), textId, title: titles.get(textId)! };
      }
      if (!next) return null;
      // With words in Anki they open as a lesson.
      const cards = asCards && w.here;
      // A flashcard needs no voice, so the tile and its run find the same words with or without one.
      const asked = await askable(next.keys, next.textId, cards ? { noVoice: true } : voice);
      // As flashcards a word counts only when it can have a card: not one that only the server can
      // explain, before it did.
      const carded = cards ? (await deps.wordCards.ensure([...asked])).made : null;
      for (const key of asked) if (carded?.has(key) ?? true) can.add(key);
      looked.push(...left.filter((t) => t.textId === next.textId));
      left = left.filter((t) => t.textId !== next.textId);
    }
  }

  async function mistakesSlip(
    lang: string,
    w: Words,
    { least }: Place,
    voice: Voice,
  ): Promise<Slip | null> {
    const now = clock();
    const week = mondayOf(now);
    const misses = w.answers.filter((a) => a.at >= week && a.result < 0.5);
    if (misses.length === 0) return null;
    // Asked today as more due (S28b): like the words of the day's list, not asked here again today.
    const day = studyDayStart(now);
    const more = (await repo.answersBetween(lang, day, nextStudyDayStart(now))).filter((a) =>
      a.planRefs?.some((r) => parseRef(r).type !== "g"),
    );
    const asMore = new Set(more.map((a) => w.wordOf(a.key)));
    // A card answered right on Review counts too. In a lesson the exercise said it already.
    const keyOf = new Map(w.cards.map((c) => [c.id, c.key]));
    const reviews = (await repo.cardAnswers(lang, week, now + 1)).flatMap((r) => {
      const key = keyOf.get(r.cardId);
      return key && r.via !== "practice" && r.rating >= 2 ? [{ key, at: r.at }] : [];
    });
    // "I know it" after the miss takes the word out as a right answer does.
    const marks = await repo.knownMarks(lang);
    const rights = [
      ...w.answers.filter((a) => a.at >= week && a.result >= 0.5),
      ...reviews,
      ...marks,
    ];
    const open = missesLeft(misses, rights).filter((m) => {
      // Both by the word.
      const word = w.wordOf(m.key);
      return !w.ignored.has(word) && !w.planned.has(word) && !asMore.has(word);
    });
    if (!mistakesExtra(open, NONE, week, least)) return null;
    const can = await askable([...new Set(open.map((m) => m.key))], undefined, voice);
    // By the whole key: of two meanings one can be askable and the other not.
    const asked = open.filter((m) => can.has(m.key));
    const found = mistakesExtra(asked, NONE, week, least);
    return found && slipOf(found.keys);
  }

  /**
   * Whether a word outside the day's list got its card today, in a lesson or on Review. `today` has
   * the ids of the cards answered today. A meaning is a word of its own here. It is read from the
   * answers, so every device says the same.
   */
  async function begunOutside(
    lang: string,
    w: Words,
    plan: DayPlan,
    today: ReadonlySet<number>,
  ): Promise<boolean> {
    // A word practiced before without its card is no new word at its first card answer.
    const answeredBefore = new Set(
      w.answers.filter((a) => a.at < plan.day).map((a) => w.moved.get(a.key) ?? a.key),
    );
    const keys = new Set(
      w.cards.flatMap((c) =>
        c.key && today.has(c.id) && !answeredBefore.has(c.key) && !w.planned.has(w.wordOf(c.key))
          ? [c.key]
          : [],
      ),
    );
    if (keys.size === 0) return false;
    // By the whole key: the cards of these words, both directions.
    const cards = w.cards.filter((c) => c.key && keys.has(c.key));
    const reviews = await repo.nativeCardReviews(
      lang,
      cards.map((c) => c.id),
    );
    const begunBefore = new Set(
      cards.flatMap((c) => {
        const own = reviews.filter((r) => r.cardId === c.id);
        // A card can come in with its schedule and without its answers.
        const older = own.some((r) => r.at < plan.day) || (c.schedule?.reps ?? 0) > own.length;
        return older ? [c.key] : [];
      }),
    );
    return [...keys].some((key) => !begunBefore.has(key));
  }

  /** The ids of the cards answered today. */
  const cardsToday = async (lang: string, { day, dayEnd }: DayPlan): Promise<ReadonlySet<number>> =>
    new Set((await repo.cardAnswers(lang, day, dayEnd)).map((a) => a.cardId));

  /** The next new words after the list, those that this device can ask. */
  async function moreKeys(
    lang: string,
    w: Words,
    plan: DayPlan,
    today: ReadonlySet<number>,
    voice: Voice,
  ): Promise<string[]> {
    const [items, profile] = await Promise.all([repo.practiceDue(lang), deps.profile()]);
    const taken = new Set([
      ...w.planned,
      ...w.answers.filter((a) => a.at >= plan.day).map((a) => w.wordOf(a.key)),
      ...w.cards.flatMap((c) => (c.key && today.has(c.id) ? [w.wordOf(c.key)] : [])),
    ]);
    let left = newWordOrder({
      fresh: w.fresh,
      info: new Map(w.infos.map((i) => [i.key, i])),
      practiced: new Set(items.map((i) => i.key)),
      cardKeys: new Set(w.cards.flatMap((c) => c.key ?? [])),
      stop: plan.stop,
      starterFrom: profile.starterFrom ?? 1,
      ofLevel: await levelKeys(deps.starterWords, plan.stop),
    });
    const keys: string[] = [];
    for (let look = MORE; keys.length < MORE; look *= 2) {
      left = left.filter((key) => !taken.has(w.wordOf(key)));
      if (left.length === 0) break;
      const next = left.slice(0, look);
      left = left.slice(look);
      const can = await askable(next, null, voice);
      for (const key of next) {
        const word = w.wordOf(key);
        // By the whole key: of two meanings one can be askable and the other not.
        if (keys.length === MORE || !can.has(key) || taken.has(word)) continue;
        taken.add(word);
        keys.push(key);
      }
    }
    return keys;
  }

  async function moreSlip(lang: string, w: Words, voice: Voice): Promise<Slips["more"]> {
    if (!w.here || !w.plan) return null;
    const today = await cardsToday(lang, w.plan);
    const keys = await moreKeys(lang, w, w.plan, today, voice);
    if (keys.length === 0) return null;
    return { ...(await slipOf(keys)), usedToday: await begunOutside(lang, w, w.plan, today) };
  }

  /**
   * Which of these words have a card that was remembered on two days and is not forgotten now. An
   * answer that came in with a card and has no date of its own counts as a day.
   */
  async function remembered(
    lang: string,
    w: Words,
    keys: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const own = new Set(keys);
    const cards = w.cards.filter(
      (c) => c.key && own.has(c.key) && !c.suspended && c.schedule?.state === 2,
    );
    const reviews = await repo.nativeCardReviews(
      lang,
      cards.map((c) => c.id),
    );
    const of = new Map<number, { answers: number; days: Set<number> }>();
    for (const r of reviews) {
      const card = of.get(r.cardId) ?? { answers: 0, days: new Set() };
      card.answers++;
      if (r.rating >= 2) card.days.add(studyDayStart(r.at));
      of.set(r.cardId, card);
    }
    return new Set(
      cards.flatMap((c) => {
        const { answers, days } = of.get(c.id) ?? { answers: 0, days: new Set() };
        const undated = Math.max(0, c.schedule!.reps - answers);
        return days.size + undated >= KNOWN_DAYS ? [c.key!] : [];
      }),
    );
  }

  /**
   * Words you know (301e). Not those of the day's list, which are asked there, not a word marked
   * "I know it" whose check still waits, and not a word that is due, which stays for Today's offer
   * of more due words (244). With words in Anki they are the ones it says you know.
   */
  async function knownKeys(lang: string, w: Words, voice: Voice): Promise<string[]> {
    const now = clock();
    const [items, marks, startDay, due] = await Promise.all([
      repo.practiceDue(lang),
      repo.knownMarks(lang),
      repo.startDay(lang),
      dueWordsLeft(repo, lang, { day: studyDayStart(now), dayEnd: nextStudyDayStart(now) }),
    ]);
    const stays = new Set(due.map((e) => w.wordOf(e.key)));
    const answered = lastAnswers(items, w.cards);
    const waits = new Set(
      startDay === null
        ? []
        : marks.filter((m) => checkWaits(m, startDay, answered)).map((m) => m.key),
    );
    const order = longestAgo({
      infos: w.infos.filter((i) => !w.moved.has(i.key) && (w.here || i.state === "known")),
      moved: w.moved,
      items,
      answers: w.answers,
      cards: w.here ? w.cards : null,
      marks,
      now,
    })
      .map((i) => i.key)
      .filter((key) => !waits.has(key) && !w.planned.has(w.wordOf(key)))
      .filter((key) => !stays.has(w.wordOf(key)));
    const keys: string[] = [];
    for (let from = 0, look = KNOWN; from < order.length && keys.length < KNOWN; look *= 2) {
      const next = order.slice(from, from + look);
      from += look;
      const kept = w.here ? await remembered(lang, w, next) : new Set(next);
      const ask = next.filter((key) => kept.has(key));
      if (ask.length === 0) continue;
      const can = await askable(ask, null, voice);
      keys.push(...ask.filter((key) => can.has(key)));
    }
    return keys.slice(0, KNOWN);
  }

  async function knownSlip(lang: string, w: Words, voice: Voice): Promise<Slip | null> {
    const keys = await knownKeys(lang, w, voice);
    return keys.length > 0 ? slipOf(keys) : null;
  }

  async function moreAlone(voice: Voice): Promise<Slips["more"]> {
    waiting++;
    try {
      const lang = await deps.lang();
      return await moreSlip(lang, await readWords(lang), voice);
    } finally {
      waiting--;
    }
  }

  /**
   * On Today one topic of the stop that the day's list has not and that has sentences to practice,
   * on Practice the next three.
   */
  async function topicSlips(
    lang: string,
    { plan }: Words,
    place: "today" | "practice",
  ): Promise<GrammarSlip[]> {
    const day = plan?.day ?? studyDayStart(clock());
    const stop = plan?.stop ?? (await routePlace(repo, lang, await deps.profile()));
    const [{ order }, scores] = await Promise.all([
      topicOrder(repo, lang, stop, day),
      repo.topicScores(lang, day),
    ]);
    const open = order.flatMap((id): GrammarSlip[] => {
      const score = scores[id];
      if (score?.state === "mastered") return [];
      const answers = score?.answers ?? 0;
      return [
        {
          id,
          title: grammarTopic(id)?.title ?? "Grammar",
          percent: score && answers > 0 ? score.percent : null,
          state: answers > 0 ? "progress" : "new",
        },
      ];
    });
    if (place === "practice") return open.slice(0, TOPICS);
    const listed = new Set((plan?.steps ?? []).map((s) => s.topic));
    const best = open
      .filter((t) => GRAMMAR_LEVELS[t.id] === stop && !listed.has(t.id))
      .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1));
    // Counted on the device, all asked together so that the log is read once for them all. A topic
    // that the server was not asked about yet has no sentences here until it was.
    const fresh = await Promise.all(
      best.map((t) => orElse(() => deps.practice.freshCount(t.id), 0)),
    );
    return best.filter((_, i) => fresh[i]! >= GRAMMAR_SET_MIN).slice(0, 1);
  }

  async function moreLesson(opts?: TodayOptions): Promise<Exercise[]> {
    const lang = await deps.lang();
    const w = await readWords(lang);
    if (!w.here || !w.plan) return [];
    const keys = await moreKeys(lang, w, w.plan, await cardsToday(lang, w.plan), opts ?? {});
    if (keys.length === 0) return [];
    return deps.practice.lessonFromRefs(keys.map(ref.newWord), w.plan, opts);
  }
  /** The lesson that is being made. */
  let making: Promise<Exercise[]> | null = null;

  /** By choice, as every lesson of named words on Practice: its exercises name no card. */
  async function knownLesson({ off, ...opts }: TodayOptions = {}): Promise<Exercise[]> {
    const lang = await deps.lang();
    const keys = await knownKeys(lang, await readWords(lang), opts);
    if (keys.length === 0) return [];
    const skills = off ? { skills: ALL_SKILLS.filter((s) => !off.includes(s)) } : {};
    return deps.services().startPractice({ keys, size: keys.length, ...opts, ...skills });
  }
  let makingKnown: Promise<Exercise[]> | null = null;

  return {
    // Asked at the same time, as on a done day, both are of one look.
    slips: (place, { only, asCards, ...voice } = {}) =>
      deps.repo.oneLook(async () => {
        if (only === "more") return { ...EMPTY, more: await moreAlone(voice) };
        const lang = await deps.lang();
        const words = await readWords(lang);
        const at = PLACES[place];
        const met = await metSlip(lang, words, at, voice, asCards);
        if (only) return { ...EMPTY, met, more: await moreSlip(lang, words, voice) };
        return {
          met,
          mistakes: await mistakesSlip(lang, words, at, voice),
          more: await moreSlip(lang, words, voice),
          known: place === "practice" ? await knownSlip(lang, words, voice) : null,
          topics: await topicSlips(lang, words, place),
        };
      }),
    startMoreWords: (opts) =>
      (making ??= moreLesson(opts).finally(() => {
        making = null;
      })),
    startKnownWords: (opts) =>
      (makingKnown ??= knownLesson(opts).finally(() => {
        makingKnown = null;
      })),
  };
}
