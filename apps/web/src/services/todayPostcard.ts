/** The week's postcard (spec S56). */
import { studyDayHere, studyDayStart } from "@app/core";
import { takeTurn } from "@app/db";
import { sentencesOf } from "../sentence.js";
import { storySlugOf } from "./stories.js";
import { DAY_MS, addDays, daysBetween } from "./todayDays.js";
import type { Postcard, TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** A heading ends without one of these. A closing quote or bracket may follow. */
const SENTENCE_END = /[.!?…][\p{Pe}\p{Pf}"'“]*$/u;

export function createTodayPostcard(deps: TodayDataDeps): Pick<TodayDataServices, "weekPostcard"> {
  const { repo } = deps;
  /** The day's card waits for a postcard, so that there is none is told with the plan. */
  const early = takeTurn(deps.repo, () => "first");
  const clock = deps.now ?? Date.now;

  /** Whether anything was done before `until`. A day in another time zone ends up to 12 hours later. */
  async function begunBefore(lang: string, until: number): Promise<boolean> {
    if ((await early.lastActiveAt(lang, until + DAY_MS / 2)) !== null) return true;
    return [...(await deps.list.doneDays(lang, early))].some((day) => day < until);
  }

  /**
   * The first sentence that starts inside the last range seen, or inside the one before it when
   * none does. Never a heading. Only of texts that are still there as they were read.
   */
  async function sentenceRead(
    lang: string,
    from: number,
    until: number,
  ): Promise<Postcard["sentence"]> {
    const seen = (await repo.readRanges(lang, from)).filter((r) => r.at >= from && r.at < until);
    const texts = new Map<
      string,
      {
        title: string;
        chars: number;
        headings: Set<number>;
        all: { start: number; text: string }[];
      } | null
    >();
    for (const r of seen.reverse()) {
      let text = texts.get(r.textId);
      if (text === undefined) {
        const t = await repo.getText(r.textId);
        text = t && {
          title: t.title,
          chars: t.content.length,
          headings: new Set(t.outline?.map((o) => o.char)),
          // Without an analysis the text is cut after "Dhr." and at line breaks, so only our own
          // stories are taken. They can still be cut after a quote, and the piece that follows
          // starts with a small letter.
          all: t.tokens?.length || storySlugOf(t.sourceRef) ? sentencesOf(t) : [],
        };
        texts.set(r.textId, text);
      }
      if (text?.chars !== r.chars) continue;
      const { headings } = text;
      const first = text.all.find(
        (s) =>
          s.start >= r.start &&
          s.start < r.end &&
          !headings.has(s.start) &&
          /\p{L}/u.test(s.text) &&
          !/^\p{Ll}/u.test(s.text) &&
          SENTENCE_END.test(s.text.trimEnd()),
      );
      if (first) return { text: first.text.trim().replace(/\s+/g, " "), title: text.title };
    }
    return null;
  }

  return {
    async weekPostcard(weekStart) {
      const lang = await deps.lang();
      const monday = studyDayHere(weekStart);
      const until = addDays(monday, 7);
      // In the first week of use there is no week before it to look for.
      if (!(await begunBefore(lang, until))) return null;
      const startDay = await repo.startDay(lang);
      const start = startDay === null ? monday : studyDayHere(startDay);
      const from = start > monday && start < until ? start : monday;
      const { marks } = await deps
        .services()
        .todayHistory(daysBetween(monday, studyDayStart(clock())) + 1);
      const days = Object.entries(marks).filter(
        ([day, mark]) => mark === "counted" && Number(day) >= from && Number(day) < until,
      ).length;
      if (days === 0) return null;
      const [words, finished, sentence] = await Promise.all([
        repo.wordsPracticed(lang, from, until),
        deps.services().finishedTexts(),
        sentenceRead(lang, from, until),
      ]);
      return {
        from,
        to: addDays(monday, 6),
        days,
        words: words.length,
        finished: finished.filter((t) => t.at >= from && t.at < until).length,
        sentence,
      };
    },
  };
}
