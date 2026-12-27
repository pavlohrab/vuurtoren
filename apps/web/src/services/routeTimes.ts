/** What the learner did so far, for how long the goals of their stop still take (spec S38b). */
import {
  EIGHT_WEEKS,
  type GoalTimes,
  STOPS,
  type StopGoals,
  type TextRead,
  type TopicAnswer,
  type TopicScore,
  type WordRungRow,
  goalTimes,
  paceStart,
  studyDayHere,
  studiedEnough,
  studyDayStart,
  topicScore,
  wordsPace,
  wordsRead,
} from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { practicableTopics } from "./grammarLevels.js";
import { addDays, textsOn } from "./todayDays.js";

/** The topics that were Mastered on `day` already. */
async function masteredOn(repo: VuurtorenRepository, lang: string, day: number) {
  const topics = new Map<string, TopicAnswer[]>();
  for (const a of await repo.topicAnswers(lang, undefined, day)) {
    const of = topics.get(a.topic);
    if (of) of.push(a);
    else topics.set(a.topic, [a]);
  }
  return new Set(
    [...topics].flatMap(([t, of]) => (topicScore(of, day).state === "mastered" ? [t] : [])),
  );
}

/** The study that the times are told from, or null when no time can be told. Cheap to read. */
export async function studyForTimes(
  repo: VuurtorenRepository,
  lang: string,
  now: number,
  goals: StopGoals,
) {
  const { words, grammar, reading } = goals;
  // Its topics or its word list are missing.
  if ([grammar, reading, ...(words?.parts ?? [])].some((g) => g.need === 0)) return null;

  const today = studyDayStart(now);
  const [startDay, done] = await Promise.all([repo.startDay(lang), repo.doneDays(lang)]);
  if (startDay === null) return null;
  const counted = [...new Set(done.map(studyDayHere))];
  const since = paceStart(studyDayHere(startDay), counted, today);
  const daysCounted = counted.filter((day) => day >= since).length;
  const study = { now: today, startDay: since, daysCounted };
  return studiedEnough(study) ? study : null;
}

/** The times of the goals of the stop where the learner is; null when nothing can be said. */
export async function routeTimes(o: {
  repo: VuurtorenRepository;
  lang: string;
  study: NonNullable<Awaited<ReturnType<typeof studyForTimes>>>;
  goals: StopGoals;
  /** Null with words in Anki. */
  rungs: readonly WordRungRow[] | null;
  scores: Readonly<Record<string, TopicScore>>;
  texts: readonly TextRead[];
}): Promise<GoalTimes | null> {
  const { repo, lang, rungs, study } = o;
  const { stop, words, grammar, reading } = o.goals;
  const { now: today, startDay: since } = study;

  const recent = addDays(today, -EIGHT_WEEKS);
  const [steps, marks, early, before] = await Promise.all([
    rungs ? repo.wordSteps(lang) : [],
    rungs ? repo.knownMarks(lang) : [],
    masteredOn(repo, lang, since),
    textsOn(repo, lang, o.texts, recent),
  ]);
  const mastered = STOPS.flatMap(practicableTopics).filter(
    (t) => o.scores[t]?.state === "mastered" && !early.has(t),
  ).length;
  return goalTimes({
    ...study,
    words: words && rungs && wordsPace({ goal: words, rows: rungs, steps, marks, since, recent }),
    grammar: { left: grammar.need - grammar.have, mastered },
    reading: {
      left: reading.need - reading.have,
      last8Weeks: wordsRead(o.texts, stop, stop) - wordsRead(before, stop, stop),
    },
  });
}
