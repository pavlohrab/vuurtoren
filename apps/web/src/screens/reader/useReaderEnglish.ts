import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  glossTargets,
  type GrammarHit,
  type SegmentPlan,
  type SentencePairs,
  wordOrderNote,
} from "@app/core";
import type { ReaderMode, StructureNote } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { ReadingView } from "../../services/types.js";
import type { PageView } from "../readingSession.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import type { useCardWords } from "./useWordCard.js";

/** The sentence numbers of a page's words, in text order. */
export function sentencesOf(p: SegmentPlan, tokens: readonly { sent: number }[]): number[] {
  return [...new Set(p.tokens.map((t) => tokens[t.i]?.sent).filter((s) => s !== undefined))].sort(
    (a, b) => a - b,
  );
}

/** Gloss mode translates at least this many words on a page (unless the dial is off). */
const GLOSS_MIN = 2;

/** The English in the text: Gloss's words, Side by side's sentences, and the word pairs. */
export function useReaderEnglish({
  textId,
  data,
  plan,
  plans,
  current,
  epoch,
  mode,
  glossHelp,
  blanks,
  prefs,
  hits,
  words: { entry, opened },
}: {
  textId: string;
  data: ReadingView | null | undefined;
  /** The current segment's plan, as it was frozen. */
  plan: SegmentPlan | undefined;
  plans: ReadingView["plans"] | undefined;
  current: number;
  epoch: number;
  mode: ReaderMode;
  /** The help dial where it rests. */
  glossHelp: number;
  /** The text has blanks now. */
  blanks: boolean;
  prefs: ReaderPrefs;
  hits: readonly GrammarHit[];
  /** The text's word in the card, and the word opened from the card. */
  words: Pick<ReturnType<typeof useCardWords>, "entry" | "opened">;
}) {
  const services = useServices();
  const qc = useQueryClient();
  // The segments that get their English, in the order they are asked for: the current one, three
  // ahead (a spread shows up to four), the one behind. Then the ones asked for before: a segment
  // behind the reader keeps its English, because dropping it moved the text after a turn. One
  // the reader was never near is not asked for: its English would move the text as it lands.
  const near = useMemo(
    () => [current, current + 1, current + 2, current + 3, current - 1].filter((k) => !!plans?.[k]),
    [plans, current],
  );
  // What was asked for counts for one way of asking. A new plan (`epoch`), mode or help setting
  // lays the text out again anyway, and keeping the list would ask for all of it again at once.
  // A new text mounts a new ReaderPage (its key). "Read it again" keeps the list: those answers
  // are here.
  const askKey = [epoch, mode, glossHelp, blanks, prefs.clozeMeaning].join();
  const [asked, setAsked] = useState<{ key: string; segs: number[] }>({ key: askKey, segs: [] });
  const helpSegs = useMemo(() => {
    const before = asked.key === askKey ? asked.segs : [];
    return [...near, ...before.filter((k) => !near.includes(k) && !!plans?.[k])];
  }, [near, asked, askKey, plans]);
  // The words that get help, per segment. One query per segment, so moving on fetches only the
  // new one.
  const glossSets = useMemo(() => {
    if (!plan) return [];
    return helpSegs
      .map((k): [number, SegmentPlan] => [k, k === current ? plan : plans![k]!])
      .map(([seg, p]) => {
        let idx: number[] = [];
        // Detached particles ("op" in "bel ... op") share their verb's translation: show it once.
        if (mode === "gloss") {
          const dial = glossTargets(
            p.tokens.filter((t) => data?.tokens[t.i]?.particle_of == null),
            glossHelp,
            GLOSS_MIN,
          );
          idx = blanks ? [...new Set([...dial, ...p.clozes])] : dial;
        } else if (mode === "cloze" && prefs.clozeMeaning) idx = [...p.clozes];
        return { seg, idx: [...new Set(idx)].sort((a, b) => a - b) };
      })
      .filter((g) => g.idx.length > 0);
  }, [plan, plans, current, helpSegs, glossHelp, mode, data?.tokens, blanks, prefs.clozeMeaning]);
  // The segment on screen first; the others once it is in (SPEED: the language server takes
  // seconds per request, and five at once kept the one on screen waiting).
  const glossHere = glossSets.find((g) => g.seg === current);
  /**
   * The token indices of page `seg` whose English is on screen, or null when every word's is
   * (Side by side). A tapped particle is looked up as its verb, so its verb's index counts.
   */
  const englishOnScreen = (seg: number): ReadonlySet<number> | null =>
    mode === "side" ? null : new Set(glossSets.find((g) => g.seg === seg)?.idx ?? []);
  /** How page `seg` shows, for the reading session. */
  const pageView = (seg: number): PageView => ({ blanks, english: englishOnScreen(seg) });
  const glossHereKey = glossHere ? ["glosses", textId, current, glossHere.idx.join(",")] : null;
  const hereReady = !glossHereKey || qc.getQueryState(glossHereKey)?.status === "success";
  const glossData = useQueries({
    queries: glossSets.map((g) => ({
      queryKey: ["glosses", textId, g.seg, g.idx.join(",")],
      queryFn: () => services.glosses(textId, g.idx),
      placeholderData: keepPreviousData,
      enabled: g.seg === current || hereReady,
    })),
    // One value that only changes when an answer does.
    combine: (rs) => rs.map((r) => r.data),
  });
  const { glosses, glossNotes } = useMemo(() => {
    const text: Record<number, string> = {};
    const notes: Record<number, string> = {};
    glossSets.forEach((g, k) => {
      for (const i of g.idx) {
        const got = glossData[k]?.[i];
        if (got) text[i] = got.text;
        if (got?.note) notes[i] = got.note;
      }
    });
    return { glosses: text, glossNotes: notes };
  }, [glossSets, glossData]);

  // Side by side: the page's sentences with their English and word pairs, and a word-order
  // note per sentence for the structure view.
  const side = mode === "side";

  // The sentences that get their English, per segment (the same segments, the same order), one
  // query per segment.
  const pairSets = useMemo(() => {
    if (!plan || !side || !data) return [];
    return helpSegs.map((seg) => ({
      seg,
      sents: sentencesOf(seg === current ? plan : plans![seg]!, data.tokens),
    }));
  }, [plan, plans, current, helpSegs, side, data]);
  const sentenceList = useMemo(() => pairSets.flatMap((p) => p.sents), [pairSets]);
  const pairKey = (p: (typeof pairSets)[number]) => ["pairs", textId, p.seg, p.sents.join(",")];
  // The segment on screen first here too.
  const pairsHere = pairSets.find((p) => p.seg === current && p.sents.length > 0);
  const pairsReady = !pairsHere || qc.getQueryState(pairKey(pairsHere))?.status === "success";
  // Remember what is asked for now. The ones near wait for the current one, so they count once
  // it is in.
  const asking = !plan ? [] : hereReady && pairsReady ? near : [current];
  const askedSegs = asked.key === askKey ? asked.segs : [];
  if (asked.key !== askKey || asking.some((k) => !askedSegs.includes(k)))
    setAsked({ key: askKey, segs: [...new Set([...askedSegs, ...asking])] });
  const pairData = useQueries({
    queries: pairSets.map((p) => ({
      queryKey: pairKey(p),
      queryFn: () => services.sentencePairs(textId, p.sents),
      enabled: p.sents.length > 0 && (p.seg === current || pairsReady),
      staleTime: Infinity,
      // Without pairs because the language server was not ready: ask again until it answers;
      // slowly when every sentence already shows its English (a phone away from its computer).
      refetchInterval: (q: { state: { data?: SentencePairs[] | undefined } }) => {
        const d = q.state.data;
        if (!d?.some((x) => x.retry)) return false;
        return d.some((x) => x.retry && !x.english) ? 4000 : 30_000;
      },
    })),
    combine: (rs) => rs.map((r) => r.data),
  });
  const sentencePairs = useMemo(
    () => new Map(pairData.flatMap((d) => d ?? []).map((x) => [x.sent, x])),
    [pairData],
  );
  // The Sentence tab's word pairs: the English lights up with the Dutch.
  const tabSent = entry && !opened ? data?.tokens[entry.tokenIndex]?.sent : undefined;
  const tabPairsQ = useQuery({
    queryKey: ["pairs", textId, "tab", tabSent],
    queryFn: () => services.sentencePairs(textId, [tabSent as number]),
    enabled: tabSent !== undefined && !sentencePairs.has(tabSent),
    staleTime: Infinity,
  });
  const tabPairs =
    tabSent === undefined ? undefined : (sentencePairs.get(tabSent) ?? tabPairsQ.data?.[0]);
  const orderNotes = useMemo(() => {
    const out = new Map<number, StructureNote>();
    if (!side || !data) return out;
    for (const sent of sentenceList) {
      const n = wordOrderNote(hits, sent, data.tokens);
      if (n) out.set(sent, { label: n.label, note: n.note });
    }
    return out;
  }, [side, data, hits, sentenceList]);

  return {
    helpSegs,
    pageView,
    glosses,
    glossNotes,
    side,
    sentencePairs,
    tabSent,
    tabPairs,
    orderNotes,
  };
}
