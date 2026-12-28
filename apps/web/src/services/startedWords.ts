/** The words the learner has started, in the order a lesson by choice asks them. */
import {
  type EloAnswer,
  type ItemState,
  nextStudyDayStart,
  splitMeaningKey,
  studyDayStart,
} from "@app/core";
import type { NativeCardFacts, WordInfo } from "@app/db";

export interface StartedSources {
  /** The learner's words, without the names that went into another word. */
  infos: readonly WordInfo[];
  /** The name a merged word has now. */
  moved: ReadonlyMap<string, string>;
  items: readonly Pick<ItemState, "key" | "due" | "lastReview">[];
  answers: readonly Pick<EloAnswer, "key" | "at" | "fromTopic">[];
  /** The cards with a schedule. Null when the words are in Anki. */
  cards: readonly NativeCardFacts[] | null;
  /** When words were marked "I know it". */
  marks: readonly { key: string; at: number }[];
  now: number;
}

/**
 * Words with an answered card or an answer in an exercise (S9): the due ones first, by date, then the
 * ones answered longest ago. A word with a card goes by its card's date and its old practice items are
 * not read. A word answered today is not due again before tomorrow (S3). Left out are ignored words
 * with their meanings, words whose cards are all suspended, and words that only have the mark "I know
 * it", which is no answer. With words in Anki, those begun there count too.
 */
export function startedWords(o: StartedSources): WordInfo[] {
  return withLastAnswer(o)
    .sort(
      (a, b) =>
        (a.due === b.due ? a.last - b.last : a.due - b.due) || (a.info.key < b.info.key ? -1 : 1),
    )
    .map((x) => x.info);
}

/** The words of `startedWords`, the ones answered longest ago first, whatever is due. */
export function longestAgo(o: StartedSources): WordInfo[] {
  return withLastAnswer(o)
    .sort((a, b) => a.last - b.last || (a.info.key < b.info.key ? -1 : 1))
    .map((x) => x.info);
}

function withLastAnswer(o: StartedSources): { info: WordInfo; last: number; due: number }[] {
  const today = studyDayStart(o.now);
  const tomorrow = nextStudyDayStart(o.now);
  const ignored = new Set(o.infos.filter((w) => w.state === "ignored").map((w) => w.key));
  const isIgnored = (key: string) => {
    const { lemma } = splitMeaningKey(key);
    return ignored.has(key) || ignored.has(o.moved.get(lemma) ?? lemma);
  };

  const lastAt = new Map<string, number>();
  const answeredAt = (key: string, at: number) =>
    lastAt.set(key, Math.max(at, lastAt.get(key) ?? 0));
  for (const a of o.answers) if (!a.fromTopic) answeredAt(a.key, a.at);

  const dueAt = new Map<string, number>();
  const comesBack = (key: string, due: number) =>
    dueAt.set(key, Math.min(due, dueAt.get(key) ?? Infinity));
  const carded = new Set<string>();
  const markedAt = new Map(o.marks.map((m) => [m.key, m.at]));
  for (const { key, schedule, suspended } of o.cards ?? []) {
    if (!key || !schedule) continue;
    carded.add(key);
    if (suspended) continue;
    // The mark gives a card that was never answered its first schedule.
    const onlyMarked = schedule.reps <= 1 && schedule.lastReview <= (markedAt.get(key) ?? -1);
    if (onlyMarked && !lastAt.has(key)) continue;
    comesBack(key, schedule.due);
    answeredAt(key, schedule.lastReview);
  }
  for (const i of o.items) {
    if (carded.has(i.key)) continue;
    comesBack(i.key, i.due);
    if (i.lastReview !== undefined) answeredAt(i.key, i.lastReview);
  }

  const inAnki = (w: WordInfo) =>
    o.cards === null &&
    (w.ankiLastReview !== undefined ||
      (w.source === "anki" && !w.overridden && (w.state === "learning" || w.state === "known")));
  return o.infos
    .filter((w) => !isIgnored(w.key) && (dueAt.has(w.key) || inAnki(w)))
    .map((info) => {
      const last = Math.max(lastAt.get(info.key) ?? 0, info.ankiLastReview ?? 0);
      const due = dueAt.get(info.key) ?? Infinity;
      return { info, last, due: due < tomorrow && last < today ? due : Infinity };
    });
}
