/**
 * Grammar in the reader: the text's hits, the margin marks, and the topic shown all through the
 * text with its ‹ and ›. The hooks are apart because the page calls them at different places: the
 * hits come before the English, and the marks after it, on the pages that have English.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { type GrammarHit, hitsInSentence, type SegmentPlan } from "@app/core";
import { type GrammarTopic, grammarTopic } from "@app/content";
import { scrollBehavior } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { ReadingView } from "../../services/types.js";
import { notesFor } from "../GrammarNotes.js";
import { topicsReadyChanged } from "../grammar/topicReady.js";
import {
  hitsForTopic,
  levelFromVocabulary,
  type MarginMark,
  marginMarks,
  type MarkContext,
  noteRecentTopic,
  readRecentTopics,
  suggestTopics,
  topicsInText,
} from "./grammarMarks.js";
import { sentencesOf, type useReaderEnglish } from "./useReaderEnglish.js";

/** What is chosen of the grammar. `backTopic` is the focus topic a visit to a topic page left. */
export function useGrammarChoice(backTopic: string | null | undefined) {
  /** Grammar: the focus topic, the open margin mark and the focus hit jumped to. */
  const [focusTopic, setFocusTopic] = useState<GrammarTopic | null>(() =>
    backTopic ? (grammarTopic(backTopic) ?? null) : null,
  );
  const [openMark, setOpenMark] = useState<{ sent: number; el: HTMLElement } | null>(null);
  const [hitIndex, setHitIndex] = useState<number | null>(null);
  return { focusTopic, setFocusTopic, openMark, setOpenMark, hitIndex, setHitIndex };
}

/** The text's grammar hits: the stored ones, then fresh ones. */
export function useGrammarHits(textId: string, data: ReadingView | null | undefined) {
  const services = useServices();
  const qc = useQueryClient();
  // Hits of an older grammar version stay shown while the newer ones are made.
  const storedGrammarQ = useQuery({
    queryKey: ["grammar", "stored", textId],
    queryFn: () => services.storedGrammar?.(textId) ?? null,
    enabled: data != null && !data.analysisPending && services.storedGrammar != null,
    staleTime: Infinity,
  });
  const grammarQ = useQuery({
    queryKey: ["grammar", "text", textId],
    queryFn: () => services.textGrammar(textId),
    enabled: data != null && !data.analysisPending,
    staleTime: Infinity,
    retry: 1,
    placeholderData: () => storedGrammarQ.data ?? undefined,
  });
  // Fresh hits can make a grammar topic ready for practice.
  const hitsAt = grammarQ.isSuccess && !grammarQ.isPlaceholderData ? grammarQ.dataUpdatedAt : 0;
  useEffect(() => {
    if (hitsAt) topicsReadyChanged(qc);
  }, [hitsAt, qc]);
  const hits = useMemo(() => grammarQ.data ?? [], [grammarQ.data]);
  return { grammarQ, hits };
}

/** What the marks and the suggested topics go by: the learner's level and the last topics. */
export function useMarkContext() {
  const services = useServices();
  const learnerQ = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const [recent, setRecent] = useState(readRecentTopics);
  const markContext = useMemo(
    () => ({
      level: levelFromVocabulary(learnerQ.data?.vocabEstimate),
      recentTopics: new Set(recent),
    }),
    [learnerQ.data?.vocabEstimate, recent],
  );
  return { markContext, setRecent };
}

/** The marks, the topic shown and its hits. */
export function useReaderGrammar({
  data,
  plan,
  hits,
  marksOn,
  english: { side, helpSegs },
  flowPlans,
  screenWords,
  selected,
  onShown,
  markContext,
  setRecent,
  focusTopic,
  setFocusTopic,
  openMark,
  setOpenMark,
  hitIndex,
  setHitIndex,
}: {
  data: ReadingView | null | undefined;
  plan: SegmentPlan | undefined;
  hits: readonly GrammarHit[];
  /** The margin marks are on in Settings. */
  marksOn: boolean;
  /** Side by side shows, and the segments that get their English. */
  english: Pick<ReturnType<typeof useReaderEnglish>, "side" | "helpSegs">;
  flowPlans: readonly SegmentPlan[];
  /** The words on screen. */
  screenWords: { first: number; last: number } | null;
  selected: number | null;
  /** A topic is shown in the text from the word card: the card closes. */
  onShown: () => void;
  markContext: MarkContext;
  setRecent: (topics: string[]) => void;
} & ReturnType<typeof useGrammarChoice>) {
  const selectedSent = selected !== null ? data?.tokens[selected]?.sent : undefined;
  const sentenceGrammar = useMemo(
    () =>
      selectedSent === undefined
        ? []
        : notesFor(hitsInSentence(hits, selectedSent)).map(({ topic, note }) => ({
            id: topic.id,
            title: topic.title,
            note,
          })),
    [hits, selectedSent],
  );

  // The pages whose grammar shows: the same ones as the English, in Book too (a spread shows two
  // pages, and a mark sits in the margin, so it does not move the text).
  const grammarPages = useMemo(
    () => helpSegs.map((k) => flowPlans[k]).filter((p) => p !== undefined),
    [helpSegs, flowPlans],
  );
  const pageTokens = useMemo(
    () => new Set(grammarPages.flatMap((p) => p.tokens.map((t) => t.i))),
    [grammarPages],
  );
  const marks = useMemo(() => {
    const out = new Map<number, MarginMark>();
    if (!marksOn || focusTopic || side) return out;
    // Each page on its own, so a page keeps its marks while the reader scrolls.
    for (const p of grammarPages) {
      const sents = new Set(sentencesOf(p, data?.tokens ?? []));
      for (const [sent, m] of marginMarks(hits, markContext, sents))
        if (!out.has(sent)) out.set(sent, m);
    }
    return out;
  }, [marksOn, focusTopic, hits, markContext, grammarPages, data?.tokens, side]);
  const markLabels = useMemo(
    () => new Map([...marks].map(([sent, m]) => [sent, `Grammar: ${m.topic.title}`])),
    [marks],
  );
  const openMarkData = openMark ? marks.get(openMark.sent) : undefined;
  // Focus topic: its hits in the whole text, in text order (for the highlighting and ‹ ›).
  const focusHits = useMemo(
    () => (focusTopic ? hitsForTopic(hits, focusTopic) : []),
    [focusTopic, hits],
  );
  const spotlights = useMemo(() => {
    // The pages near the reader are marked, and the place ‹ › lead to wherever it is.
    const shown = focusTopic
      ? focusHits.filter((h, k) => k === hitIndex || h.tokens.some((i) => pageTokens.has(i)))
      : (openMarkData?.hits ?? []);
    if (shown.length === 0) return undefined;
    const label = focusTopic?.title ?? openMarkData?.topic.title ?? "";
    const out = new Map<number, string>();
    for (const h of shown) for (const i of h.tokens) out.set(i, label);
    return out;
  }, [focusTopic, focusHits, openMarkData, hitIndex, pageTokens]);
  // Fresh hits can come while one is jumped to: it stays the same one.
  const [hitsWere, setHitsWere] = useState(focusHits);
  if (plan && hitsWere !== focusHits) {
    setHitsWere(focusHits);
    const hit = hitIndex !== null ? hitsWere[hitIndex] : undefined;
    if (hit) {
      const k = focusHits.indexOf(hit);
      setHitIndex(k >= 0 ? k : null);
    }
  }
  // The count covers the hits on screen.
  const screenHits = useMemo(
    () =>
      screenWords
        ? focusHits.filter((h) =>
            h.tokens.some((i) => i >= screenWords.first && i <= screenWords.last),
          )
        : focusHits,
    [focusHits, screenWords],
  );
  const hitOnScreen = hitIndex === null ? -1 : screenHits.indexOf(focusHits[hitIndex]!);
  const currentHitTokens = useMemo(
    () => new Set(hitIndex !== null ? (focusHits[hitIndex]?.tokens ?? []) : []),
    [hitIndex, focusHits],
  );
  const pickerTopics = useMemo(() => topicsInText(hits), [hits]);
  const suggestedTopics = useMemo(
    () => suggestTopics(pickerTopics, markContext),
    [pickerTopics, markContext],
  );
  const chooseFocus = (topic: GrammarTopic | null) => {
    setOpenMark(null);
    setHitIndex(null);
    setFocusTopic(topic);
    if (topic) {
      noteRecentTopic(topic.id);
      setRecent(readRecentTopics());
    }
  };
  /** The words on screen; before Book or Scroll has reported them, all of the text. */
  const onScreen = screenWords ?? { first: 0, last: Infinity };
  /**
   * "Show in the text" in the word card: the card closes, and the text goes to the first one from
   * here on, or stays when it is on screen.
   */
  const showInText = (id: string) => {
    const t = pickerTopics.find((p) => p.topic.id === id)?.topic;
    if (!t) return;
    chooseFocus(t);
    onShown();
    const all = hitsForTopic(hits, t);
    const from = all.findIndex((h) => h.tokens.some((i) => i >= onScreen.first));
    const next = Math.max(0, from);
    if (!all[next]) return;
    setHitIndex(next);
    if (!all[next].tokens.some((i) => i >= onScreen.first && i <= onScreen.last))
      setAway(all[next].tokens[0] ?? null);
  };
  // Once the card has closed: under a card pulled all the way up the text takes no focus.
  const [away, setAway] = useState<number | null>(null);
  useEffect(() => {
    if (away === null || selected !== null) return;
    setAway(null);
    goToWord(away);
  }, [away, selected]);
  const stepHit = (dir: 1 | -1) => {
    if (focusHits.length === 0) return;
    const n = focusHits.length;
    // The first step goes to a hit on screen, or to the nearest one in that direction.
    const { first: from, last: to } = onScreen;
    const start =
      dir === 1
        ? focusHits.findIndex((h) => h.tokens.some((i) => i >= from))
        : focusHits.findLastIndex((h) => h.tokens.some((i) => i <= to));
    const next =
      hitIndex !== null ? (hitIndex + dir + n) % n : start >= 0 ? start : dir === 1 ? 0 : n - 1;
    setHitIndex(next);
    goToWord(focusHits[next]?.tokens[0]);
  };
  return {
    sentenceGrammar,
    markLabels,
    openMarkData,
    spotlights,
    currentHitTokens,
    focusHits,
    screenHits,
    hitOnScreen,
    pickerTopics,
    suggestedTopics,
    chooseFocus,
    showInText,
    stepHit,
  };
}

/** The text goes to this word. Book turns to it as it takes the focus. */
function goToWord(i: number | undefined): void {
  const el = document.querySelector<HTMLElement>(`.k-reader [data-i="${i}"]`);
  el?.scrollIntoView?.({ block: "center", behavior: scrollBehavior() });
  el?.focus({ preventScroll: true });
}
