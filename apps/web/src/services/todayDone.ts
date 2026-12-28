/** What of a day's list is done, for the day itself and for a day that is over. */
import {
  type DayPlan,
  type DoneFacts,
  type ItemRef,
  isDone,
  isIgnored,
  parseRef,
  studyDayHere,
} from "@app/core";
import type { VuurtorenRepository } from "@app/db";

/** Longer ago than this, a word answered before the day was planned early on purpose (S13). */
const LATELY_MS = 5 * 86_400_000;

/** When a word was last answered and is due, on its card or in an exercise. */
export interface Practiced {
  due: number;
  lastReview?: number | undefined;
}

/** How the cards and words of a list stand. */
export interface Standing {
  /** Undefined for a card that is gone. */
  card(
    id: number,
  ): { key: string | null; suspended: boolean; last: Practiced | undefined } | undefined;
  /** "known", "ignored" and so on. */
  state(key: string): string | undefined;
  /** The word is marked "I know it". */
  marked(key: string): boolean;
  /** The last answers of a word on its cards, and in its exercises. */
  cardsOf(key: string): readonly Practiced[];
  itemsOf(key: string): readonly (Practiced & { skill: string })[];
}

/** The graded answers and reviews of a study day, also of one that began in another time zone. */
export async function answersOnDay(
  repo: VuurtorenRepository,
  lang: string,
  day: number,
): Promise<number> {
  const here = studyDayHere(day);
  return (await repo.studyDays(lang, here - 86_400_000))
    .filter((d) => studyDayHere(d.day) === here)
    .reduce((n, d) => n + d.answers + d.reviews, 0);
}

const itemsOf = (plan: DayPlan): ItemRef[] => plan.steps.flatMap((s) => s.items);

/**
 * The items a day needs before it counts (180). The places for sentences are not among them: only
 * the device that opened the lesson knows which of them had no sentence.
 */
const neededItems = (plan: DayPlan): ItemRef[] =>
  [...new Set(itemsOf(plan))].filter((r) => parseRef(r).type !== "s");

/** How many answers a list asks before its day counts: at least 1, and 0 for an empty list. */
export const answersNeeded = (plan: DayPlan, needed: readonly ItemRef[] = neededItems(plan)) =>
  itemsOf(plan).length === 0 ? 0 : Math.max(1, needed.length);

/** Whether all that a day needs of its list is done. The day counts then with one answer. */
export const enoughDone = (plan: DayPlan, facts: DoneFacts): boolean =>
  itemsOf(plan).length > 0 && neededItems(plan).every((r) => isDone(r, facts));

const copyOf = (facts: DoneFacts) => ({
  ...facts,
  items: new Set(facts.items),
  keys: new Set(facts.keys),
  cards: new Set(facts.cards),
  planRefs: new Set(facts.planRefs),
});

/**
 * The facts, with what needs no answer any more counted as done, so that a day can end: a card or
 * word that is gone, and what another device did before the day while this plan did not know it.
 */
export function withoutGone(plan: DayPlan, facts: DoneFacts, now: Standing): DoneFacts {
  const open = itemsOf(plan)
    .filter((r) => !isDone(r, facts))
    .map((r) => ({ r, p: parseRef(r) }));
  if (open.length === 0) return facts;
  const cardKeys = new Set(
    open.flatMap(({ p }) => (p.type === "c" ? [now.card(p.cardId)?.key] : [])),
  );
  /** Also an answer of today that came in with a deck: it is no answer of the day's window. */
  const started = (s: Practiced) => s.lastReview != null && s.lastReview < plan.dayEnd;
  /** Answered shortly before the day or in it, and not due in it any more. */
  const notDue = (s: Practiced) =>
    started(s) && plan.day - s.lastReview! <= LATELY_MS && s.due >= plan.dayEnd;
  /** Missed in Anki today: due again there, but a word gets one answer a day. */
  const inDay = (s: Practiced) => started(s) && s.lastReview! >= plan.day;
  const out = { ...copyOf(facts), inStep: new Set(facts.inStep) };
  const ignored = (key: string) => isIgnored(key, (k) => now.state(k) === "ignored");
  for (const { r, p } of open) {
    // An ignored word is not asked for its next step.
    const named = p.type === "c" ? now.card(p.cardId)?.key : "key" in p ? p.key : null;
    if (named && ignored(named)) out.inStep.delete(r);
    if (p.type === "c") {
      const card = now.card(p.cardId);
      // Merged away, deleted, taken out of the reviews, or its word ignored since.
      if (!card || card.suspended || (card.key && ignored(card.key))) out.cards.add(p.cardId);
      else if (card.last && (notDue(card.last) || inDay(card.last))) out.cards.add(p.cardId);
    } else if (p.type === "x") {
      const mine = now.itemsOf(p.key).filter((i) => i.skill === p.skill);
      const word = now.cardsOf(p.key);
      const did = [...mine, ...word].some(notDue) || word.some(inDay);
      // The word's card stands for its exercises (S9), also when it is on the list itself: a
      // merge can bring the two together.
      if (cardKeys.has(p.key) || did || ignored(p.key)) out.items.add(`${p.key}\u0000${p.skill}`);
    } else if (p.type === "k") {
      // A check is of the mark: without it there is none to do.
      if (ignored(p.key) || !now.marked(p.key)) out.keys.add(p.key);
    } else if (p.type === "n") {
      const did = [...now.itemsOf(p.key), ...now.cardsOf(p.key)].some(started);
      if (did || ignored(p.key) || now.state(p.key) === "known") out.keys.add(p.key);
    }
  }
  return out;
}

/** The facts, with what cannot be asked on this device (`stuck`) as done when nothing else is left. */
export function withoutStuck(
  plan: DayPlan,
  facts: DoneFacts,
  stuck: ReadonlySet<ItemRef>,
): DoneFacts {
  const left = itemsOf(plan).filter((r) => !isDone(r, facts));
  if (left.length === 0 || !left.every((r) => stuck.has(r))) return facts;
  const out = copyOf(facts);
  for (const r of left) {
    const p = parseRef(r);
    if (p.type === "x") out.items.add(`${p.key}\u0000${p.skill}`);
    else if (p.type === "g" || p.type === "s") out.planRefs.add(r);
    else if (p.type !== "c") out.keys.add(p.key);
  }
  return out;
}

const group = <K, V>(list: readonly V[], of: (v: V) => K): Map<K, V[]> => {
  const out = new Map<K, V[]>();
  for (const v of list) {
    const k = of(v);
    const had = out.get(k);
    if (had) had.push(v);
    else out.set(k, [v]);
  }
  return out;
};

/** The last of `answers` before `end`. */
const lastBefore = <T extends Practiced>(answers: readonly T[], end: number): T | undefined =>
  answers.reduce<T | undefined>(
    (last, a) =>
      a.lastReview! < end && (last === undefined || a.lastReview! > last.lastReview!) ? a : last,
    undefined,
  );

/**
 * What is done of each of `plans`, as it stood when its day ended: an answer of a later day changes
 * nothing. In as many reads for many plans as for one. What a device could not ask is known on that
 * device only, so it stays open here; the device that saw its list finished wrote that down
 * (`noteDone` in liveToday.ts).
 */
export const doneAtEnd = async (
  repo: VuurtorenRepository,
  lang: string,
  plans: readonly DayPlan[],
): Promise<DoneFacts[]> => (await factsAtEnd(repo, lang, plans)).map((f) => f.done);

/** `doneAtEnd`, with what the answers and marks of the day did themselves (`given`). */
export async function factsAtEnd(
  repo: VuurtorenRepository,
  lang: string,
  plans: readonly DayPlan[],
): Promise<{ given: DoneFacts; done: DoneFacts }[]> {
  if (plans.length === 0) return [];
  const parsed = plans.flatMap(itemsOf).map(parseRef);
  const planCards = [...new Set(parsed.flatMap((p) => (p.type === "c" ? [p.cardId] : [])))];
  const keys = [...new Set(parsed.flatMap((p) => ("key" in p ? [p.key] : [])))];
  const since = Math.min(...plans.map((p) => p.day));
  const [cardFacts, keyCards, ignored] = await Promise.all([
    repo.nativeCardFacts(lang, planCards),
    repo.nativeKeyCards(lang, keys, since),
    repo.ignoredMarks(lang),
  ]);
  const cardIds = [...new Set([...planCards, ...keyCards.map((c) => c.card.id)])];
  const history = await repo.practiceHistory(lang, { cards: cardIds, keys, since });

  const facts = new Map(cardFacts.map((c) => [c.id, c]));
  const current = new Map<number, Practiced>();
  for (const c of cardFacts) if (c.schedule) current.set(c.id, c.schedule);
  for (const { card } of keyCards) if (card.schedule) current.set(card.id, card.schedule);
  const reviews = group(history.reviews, (r) => r.cardId);
  /** Every schedule a card had after an answer. */
  const schedules = new Map(
    cardIds.map((id) => {
      const found = reviews.get(id) ?? [];
      const kept: Practiced[] = found.flatMap((r) => (r.before ? [r.before] : []));
      const now = current.get(id);
      if (now?.lastReview != null) kept.push(now);
      const known = new Set(kept.map((s) => s.lastReview));
      // An answer from Anki or from before a merge: when the card was due after it is not kept, and
      // an unknown date must not take a day away.
      const others = found.filter((r) => !known.has(r.at));
      return [id, [...kept, ...others.map((r) => ({ lastReview: r.at, due: Infinity }))]] as const;
    }),
  );
  const cardsOfKey = new Map(
    [...group(keyCards, (c) => c.key)].map(([k, list]) => [k, list.map((c) => c.card.id)]),
  );
  const answersOf = group(history.answers, (a) => a.key);
  const ignoredAt = new Map(ignored.map((m) => [m.key, m.at]));
  const changesOf = group(history.marks, (m) => m.key);
  /** The word was marked when the day ended; undefined when the log does not say. */
  const markAtEnd = (key: string, end: number) =>
    changesOf.get(key)?.findLast((m) => m.at < end)?.known;

  return plans.map((plan) => {
    const end = plan.dayEnd;
    const inDay = (a: { at: number }) => a.at >= plan.day && a.at < end;
    const mine = [...new Set(itemsOf(plan))].map(parseRef);
    const words = [...new Set(mine.flatMap((p) => ("key" in p ? [p.key] : [])))];
    const reviewed = (id: number) => (reviews.get(id) ?? []).some((r) => r.own && inDay(r));
    const items = new Set<string>();
    const answered = new Set<string>();
    for (const key of words) {
      for (const a of (answersOf.get(key) ?? []).filter(inDay)) {
        items.add(`${key}\u0000${a.skill}`);
        answered.add(key);
      }
      // A word planned as an exercise before it had a card is done by the card's review.
      if (!(cardsOfKey.get(key) ?? []).some(reviewed)) continue;
      answered.add(key);
      for (const p of mine)
        if (p.type === "x" && p.key === key) items.add(`${key}\u0000${p.skill}`);
    }
    const given: DoneFacts = {
      items,
      keys: answered,
      cards: new Set(mine.flatMap((p) => (p.type === "c" && reviewed(p.cardId) ? [p.cardId] : []))),
      planRefs: new Set(history.planRefs.filter(inDay).flatMap((a) => a.refs)),
      marked: new Set(words.filter((key) => markAtEnd(key, end))),
    };
    const last = (id: number) => lastBefore(schedules.get(id) ?? [], end);
    const done = withoutGone(plan, given, {
      card: (id) => {
        const c = facts.get(id);
        // When a card was put on hold is not known: it may have been later.
        return c && { key: c.key, suspended: false, last: last(id) };
      },
      // Marked on a later day, or known by an answer, says nothing about this one.
      state: (key) =>
        (ignoredAt.get(key) ?? Infinity) < end
          ? "ignored"
          : markAtEnd(key, end)
            ? "known"
            : undefined,
      // A check is only planned for a marked word, so without a word in the log it still was.
      marked: (key) => markAtEnd(key, end) ?? true,
      cardsOf: (key) => (cardsOfKey.get(key) ?? []).flatMap((id) => last(id) ?? []),
      itemsOf: (key) =>
        [...group(answersOf.get(key) ?? [], (a) => a.skill)].flatMap(([skill, list]) => {
          const after = list.flatMap((a) => a.after ?? []);
          const l = lastBefore(after, end);
          return l ? [{ ...l, skill }] : [];
        }),
    });
    return { given, done };
  });
}
