/**
 * The words that the sentences of the day's lesson take (300, 303). They are chosen when the lesson
 * opens, because only then is it known what was forgotten today.
 */
import type { StarterWord } from "@app/anki";
import type { DayPlan } from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { checkWaits, dueWordsLeft, lastAnswers, spareWords } from "./todayInput.js";

/**
 * Every word that can have a sentence now, the best first: the words the goal asks a step further
 * (179), then those remembered today, then the others. Within each a word with one right day at its
 * next step comes first, then the earliest due.
 */
export async function sentenceWords(o: {
  repo: VuurtorenRepository;
  lang: string;
  plan: Pick<DayPlan, "day" | "dayEnd" | "stop">;
  starterWords: () => Promise<readonly StarterWord[]>;
}): Promise<string[]> {
  const { repo, lang, plan } = o;
  const [remembered, started, items, infos, waiting, marks, startDay] = await Promise.all([
    repo.remembered(lang),
    repo.nativeCardFacts(lang),
    repo.practiceDue(lang),
    repo.words(lang, { statesOnly: true }),
    dueWordsLeft(repo, lang, plan),
    repo.knownMarks(lang),
    repo.startDay(lang),
  ]);
  const answered = lastAnswers(items, started);
  const found = await spareWords({
    ...{ repo, lang, day: plan.day, stop: plan.stop, started, items, startDay, remembered },
    starterWords: o.starterWords,
    info: new Map(infos.map((w) => [w.key, w])),
    due: new Set(waiting.map((e) => e.key)),
    checked: new Set(
      marks.filter((m) => startDay !== null && checkWaits(m, startDay, answered)).map((m) => m.key),
    ),
  });
  const due = new Map<string, number>();
  for (const { key, schedule, suspended } of started)
    if (key && schedule && !suspended)
      due.set(key, Math.min(schedule.due, due.get(key) ?? Infinity));
  const dueOf = (key: string) => due.get(key) ?? Infinity;
  return found
    .sort(
      (a, b) =>
        Number(b.early) - Number(a.early) ||
        Number(b.today) - Number(a.today) ||
        Number(b.begun) - Number(a.begun) ||
        dueOf(a.key) - dueOf(b.key) ||
        (a.key < b.key ? -1 : 1),
    )
    .map((w) => w.key);
}
