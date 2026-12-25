/** What the reader says about a text: the minutes left, its levels, and the facts of a report. */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { type GrammarHit, type SegmentPlan, seenShare } from "@app/core";
import type { ReaderMode } from "@app/ui";
import { setReadingFacts } from "../../feedback/readingFacts.js";
import { useServices } from "../../services/context.js";
import { storySlugOf } from "../../services/stories.js";
import {
  grammarLevel,
  levelsLine,
  roughTextLevel,
  starterRanks,
} from "../../services/textLevel.js";
import type { ReadingView } from "../../services/types.js";
import { minutesLeft } from "../../textPages.js";
import type { useReadingSession } from "../readingSession.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import type { useGrammarHits } from "./useReaderGrammar.js";

/** The minutes left in the text, or null until they are known. */
export function useMinutesLeft(
  textId: string,
  data: ReadingView | null | undefined,
  session: Pick<ReturnType<typeof useReadingSession>, "visitSeen" | "wpm">,
  /** After Read it again: the place, a character. The time left then counts from there. */
  again?: number,
) {
  const services = useServices();
  const { wpm } = session;
  // The ranges seen for 2 s on every device before this visit, for the minutes left. Not kept
  // after the visit: the next one asks again, with this visit's ranges in it.
  const seenBefore = useQuery({
    queryKey: ["seenRanges", textId],
    queryFn: async () => (await services.seenRanges?.(textId)) ?? [],
    gcTime: 0,
  });
  const { visitSeen } = session;
  // The minutes left as the library counts them, from the characters not seen yet, in Book and
  // in Scroll. Pages read on an app from before seen ranges count as seen from the start.
  const minutes = useMemo(() => {
    if (!data || !seenBefore.data) return null;
    const legacy = Math.min(data.text.legacySegment ?? 0, data.plans.length);
    const legacyEnd = legacy > 0 ? (data.plans[legacy - 1]?.segment.charEnd ?? 0) : 0;
    const share = seenShare(
      again === undefined
        ? [{ start: 0, end: legacyEnd }, ...seenBefore.data, ...visitSeen]
        : [{ start: 0, end: again }],
      data.text.content.length,
    );
    return minutesLeft(
      { ...data.text, pages: data.plans.length, seenShare: share, rangesRecorded: true },
      wpm,
    );
  }, [data, wpm, seenBefore.data, visitSeen, again]);
  return minutes;
}

/** For a report: the text and how it shows. */
export function useFactsForReport({
  textId,
  data,
  plan,
  current,
  mode,
  prefs,
  grammarQ,
}: {
  textId: string;
  data: ReadingView | null | undefined;
  plan: SegmentPlan | undefined;
  current: number;
  mode: ReaderMode;
  prefs: ReaderPrefs;
  grammarQ: ReturnType<typeof useGrammarHits>["grammarQ"];
}) {
  // For a report sent from here: what this device shows, to compare with another's.
  useEffect(() => {
    if (!data || !plan) return;
    setReadingFacts({
      text: textId,
      analyzer: data.text.analyzerVersion ?? "unknown",
      analysedAt: data.text.analyzedAt ? new Date(data.text.analyzedAt).toISOString() : "unknown",
      words: data.tokens.filter((t) => t.is_word).length,
      page: `${current + 1} of ${data.plans.length}`,
      mode,
      staircase: data.staircase,
      pageCoverage: Math.round(plan.coverage * 1000) / 1000,
      highlighted: plan.introduce.length,
      glossed: plan.gloss.length,
      clozes: plan.clozes.length,
      grammarHits: grammarQ.data?.length ?? "not loaded",
      prefs,
    });
  }, [data, plan, current, mode, prefs, grammarQ.data, textId]);
  useEffect(() => () => setReadingFacts(null), []);
}

/** The text's levels and its number of words, for the bar. */
export function useAboutText(data: ReadingView | null | undefined, hits: readonly GrammarHit[]) {
  const services = useServices();
  // The text's levels, apart: its words (frequency bands) and its grammar.
  const ranksQ = useQuery({
    queryKey: ["starter-ranks"],
    queryFn: () => starterRanks(),
    staleTime: Infinity,
  });
  // A story has its levels from its own analysis, the same as on its cover.
  const storyQ = useQuery({
    queryKey: ["stories"],
    queryFn: () => services.storyShelf(),
    enabled: !!storySlugOf(data?.text.sourceRef),
  });
  const aboutText = useMemo(() => {
    if (!data) return null;
    const slug = storySlugOf(data.text.sourceRef);
    const story = slug ? storyQ.data?.find((c) => c.slug === slug) : undefined;
    const words = story
      ? story.wordsLevel
      : ranksQ.data
        ? roughTextLevel(data.tokens, ranksQ.data)
        : null;
    const levels = levelsLine(words, story ? story.grammarLevel : grammarLevel(hits));
    const count = `${data.text.wordCount.toLocaleString("en")} words`;
    return levels ? `${levels}, ${count}` : count;
  }, [data, ranksQ.data, hits, storyQ.data]);
  return aboutText;
}
