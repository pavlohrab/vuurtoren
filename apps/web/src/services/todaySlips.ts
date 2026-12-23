/**
 * The slips of words and grammar, for Optional on Today and for Practice. Everything is read from the
 * database, so the slips are the same after a restart and on another device.
 */
import {
  type DayPlan,
  type Tap,
  metExtra,
  mistakesExtra,
  mondayFirst,
  parseRef,
  splitMeaningKey,
  studyDayStart,
  wordsHere,
} from "@app/core";
import type { NativeCardFacts, WordInfo } from "@app/db";
import { addDays } from "./todayDays.js";
import { orElse } from "./todayInput.js";
import type { Slip, Slips, TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** Fewest words of a slip, and the text whose tapped words are taken. */
const PLACES = {
  today: { least: 5, pick: "most" },
  practice: { least: 1, pick: "last" },
} as const;
type Place = (typeof PLACES)[keyof typeof PLACES];
/** The words a slip shows. */
const SHOWN = 3;
const NONE: ReadonlySet<string> = new Set();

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
): Pick<TodayDataServices, "slips" | "startMoreWords"> {
  const { repo } = deps;
  const clock = deps.now ?? Date.now;

  /** The list of now. Practice can be the first page of a day, and then the list is made. */
  async function planNow(lang: string): Promise<DayPlan | null> {
    const held = await repo.planAt(lang, clock());
    if (held) return held.plan;
    return (await orElse(() => deps.list.reviewPlan(), null))?.plan ?? null;
  }

  /** What both slips of words go by. */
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

  const askable = async (keys: readonly string[], textId?: string): Promise<ReadonlySet<string>> =>
    (await deps.practice.askableKeys?.(keys, textId)) ?? new Set(keys);

  async function slipOf(keys: string[]): Promise<Slip> {
    const shown = keys.slice(0, SHOWN);
    const words =
      (await deps.practice.wordNames?.(shown)) ?? shown.map((key) => splitMeaningKey(key).lemma);
    return { keys, words };
  }

  /**
   * The tapped words of one text. The texts are asked about one at a time, in the order they would be
   * taken in, until no other can take the place of the best one.
   */
  async function metSlip(lang: string, w: Words, { least, pick }: Place): Promise<Slips["met"]> {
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
      for (const key of await askable(next.keys, next.textId)) can.add(key);
      looked.push(...left.filter((t) => t.textId === next.textId));
      left = left.filter((t) => t.textId !== next.textId);
    }
  }

  async function mistakesSlip(lang: string, w: Words, { least }: Place): Promise<Slip | null> {
    const now = clock();
    const week = mondayOf(now);
    const misses = w.answers.filter((a) => a.at >= week && a.result < 0.5);
    if (misses.length === 0) return null;
    // A card answered right on Review counts too. In a lesson the exercise said it already.
    const keyOf = new Map(w.cards.map((c) => [c.id, c.key]));
    const reviews = (await repo.cardAnswers(lang, week, now + 1)).flatMap((r) => {
      const key = keyOf.get(r.cardId);
      return key && r.via !== "practice" && r.rating >= 2 ? [{ key, at: r.at }] : [];
    });
    // "I know it" after the miss takes the word out as a right answer does.
    const marks = (await repo.knownMarks(lang)).map((m) => ({
      ...m,
      key: w.moved.get(m.key) ?? m.key,
    }));
    const rights = [
      ...w.answers.filter((a) => a.at >= week && a.result >= 0.5),
      ...reviews,
      ...marks,
    ];
    const open = missesLeft(misses, rights).filter((m) => {
      // Both by the word.
      const word = w.wordOf(m.key);
      return !w.ignored.has(word) && !w.planned.has(word);
    });
    if (!mistakesExtra(open, NONE, week, least)) return null;
    const can = await askable([...new Set(open.map((m) => m.key))]);
    // By the whole key: of two meanings one can be askable and the other not.
    const asked = open.filter((m) => can.has(m.key));
    const found = mistakesExtra(asked, NONE, week, least);
    return found && slipOf(found.keys);
  }

  return {
    async slips(place) {
      const lang = await deps.lang();
      const words = await readWords(lang);
      const at = PLACES[place];
      return {
        met: await metSlip(lang, words, at),
        mistakes: await mistakesSlip(lang, words, at),
        more: null,
        topics: [],
      };
    },
    startMoreWords: async () => [],
  };
}
