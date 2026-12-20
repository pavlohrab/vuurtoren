/**
 * Translate on a selection: the English of the selected sentences, and nothing else, in a pane
 * under the selection bar's row. A tap on an English word colors it and its Dutch words in the
 * text, in the next free highlight color, as the Sentence tab links words. The colors live here
 * only: they go when the pane closes and are never saved, listed or exported.
 */
import type { SentencePairs } from "@app/core";
import type { HighlightColor } from "@app/db";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useServices } from "../../../services/context.js";
import { HIGHLIGHT_COLORS } from "./SelectionBar.js";

/** Dutch tokens colored in the text, in one color. */
export interface PairMark {
  c: HighlightColor;
  tokens: number[];
}

/** A colored pair here: its sentence and its pairs (indices into `SentencePairs.pairs`). */
interface Mark extends PairMark {
  sent: number;
  pairs: number[];
}

const NO_TRANSLATION = "No translation for this sentence.";

export function TranslatePop(props: {
  textId: string;
  /** The selected sentences (`AnalyzedToken.sent`), in text order. */
  sents: number[];
  /** A sentence's Dutch, for the plain sentence translation when it has no pairs. */
  sentenceText: (sent: number) => string;
  /** The learner chose AI English (Settings): only then does a provider see the text. */
  ai?: boolean;
  /** The colors of the highlights under these Dutch words: a new pair takes another one. */
  colorsUnder?: (tokens: number[]) => HighlightColor[];
  /** The pane's id, for Translate's aria-controls. */
  id?: string;
  /** The Dutch words to color in the text; [] when the pane closes. */
  onMarks: (marks: PairMark[]) => void;
}) {
  const services = useServices();
  const { textId, sents } = props;
  const ai = props.ai === true;

  const pairsQ = useQuery({
    queryKey: ["pairs", textId, "translate", ai, sents.join(",")],
    queryFn: () => services.sentencePairs(textId, sents, { ai }),
    staleTime: Infinity,
    // The language server was not ready: ask again until it answers.
    refetchInterval: (q: { state: { data?: SentencePairs[] | undefined } }) =>
      q.state.data?.some((x) => x.retry && !x.english.trim()) ? 4000 : false,
  });
  const bySent = new Map((pairsQ.data ?? []).map((p) => [p.sent, p]));
  // Sentences the pairs left without English: the plain sentence translation, without pairs.
  const missing = pairsQ.isSuccess
    ? sents.filter((n) => !bySent.get(n)?.english.trim()).map(props.sentenceText)
    : [];
  const plainQ = useQuery({
    queryKey: ["sentence-translations", missing],
    queryFn: () => services.textSentenceTranslations!(missing),
    enabled: missing.length > 0 && !!services.textSentenceTranslations,
    staleTime: Infinity,
  });
  const plainDone = missing.length === 0 || !services.textSentenceTranslations || !plainQ.isPending;

  const [marks, setMarks] = useState<Mark[]>([]);
  const onMarks = useRef(props.onMarks);
  useLayoutEffect(() => {
    onMarks.current = props.onMarks;
  });
  useEffect(() => {
    onMarks.current(marks.map(({ c, tokens }) => ({ c, tokens })));
  }, [marks]);
  // Closed: the colors go.
  useEffect(() => () => onMarks.current([]), []);

  const markAt = (sent: number, pair: number) =>
    marks.find((m) => m.sent === sent && m.pairs.includes(pair));
  const tap = (sp: SentencePairs, j: number) => {
    const pairs = sp.pairs.flatMap((p, k) => (p.en.includes(j) ? [k] : []));
    const on = marks.find((m) => m.sent === sp.sent && pairs.some((k) => m.pairs.includes(k)));
    if (on) {
      setMarks(marks.filter((m) => m !== on));
      return;
    }
    const tokens = [...new Set(pairs.flatMap((k) => sp.pairs[k]!.nl))];
    const used = new Set([...marks.map((m) => m.c), ...(props.colorsUnder?.(tokens) ?? [])]);
    const c =
      HIGHLIGHT_COLORS.find((x) => !used.has(x)) ??
      HIGHLIGHT_COLORS[marks.length % HIGHLIGHT_COLORS.length]!;
    setMarks([...marks, { c, tokens, sent: sp.sent, pairs }]);
  };

  const english = (sp: SentencePairs): ReactNode[] => {
    const out: ReactNode[] = [];
    let cursor = 0;
    sp.englishTokens.forEach((et, j) => {
      const gap = sp.english.slice(cursor, et.start);
      if (gap) out.push(gap);
      cursor = et.end;
      const pair = sp.pairs.findIndex((p) => p.en.includes(j));
      if (pair < 0) {
        out.push(et.text);
        return;
      }
      const m = markAt(sp.sent, pair);
      out.push(
        <button
          key={j}
          type="button"
          className="tr-w"
          aria-pressed={!!m}
          {...(m ? { "data-c": m.c } : {})}
          onClick={() => tap(sp, j)}
        >
          {et.text}
        </button>,
      );
    });
    const rest = sp.english.slice(cursor);
    if (rest) out.push(rest);
    return out;
  };

  const waiting = pairsQ.isPending || (pairsQ.isSuccess && !plainDone);
  const plainOf = (n: number) => plainQ.data?.[props.sentenceText(n)]?.trim();
  const found = (n: number) => !!bySent.get(n)?.english.trim() || !!plainOf(n);
  const tappable = sents.some((n) => {
    const sp = bySent.get(n);
    return !!sp?.english.trim() && sp.pairs.length > 0;
  });
  // The language server could not be asked, and a sentence has no English at all.
  const unreachable =
    !waiting &&
    sents.some((n) => {
      const sp = bySent.get(n);
      return !!sp?.retry && !found(n);
    });
  // Not one sentence has English: said once for all of them.
  const nothing = !waiting && !sents.some(found);
  const lines = sents.map((n) => {
    const sp = bySent.get(n);
    if (sp?.english.trim()) {
      return <span key={n}>{english(sp)}</span>;
    }
    if (waiting)
      return (
        <span key={n} className="k-sbs-wait" role="status">
          <span className="tr-sr">Translating</span>
        </span>
      );
    const plain = plainOf(n);
    if (plain) return <span key={n}>{plain}</span>;
    return (
      <span key={n} className="tr-none">
        {NO_TRANSLATION}
      </span>
    );
  });

  return (
    // A polite live region: a screen reader reads the English when it arrives.
    <div
      className="sel-bar-pane tr-pane"
      aria-live="polite"
      {...(props.id ? { id: props.id } : {})}
    >
      {nothing ? (
        <p className="tr-en tr-none">
          {sents.length > 1 ? "No translation for these sentences." : NO_TRANSLATION}
        </p>
      ) : (
        <p className="tr-en" lang="en">
          {lines.flatMap((l, k) => (k ? [" ", l] : [l]))}
        </p>
      )}
      {tappable ? <p className="tr-hint">Tap to highlight the translated word.</p> : null}
      {unreachable ? (
        <p className="tr-hint">Vuurtoren can't reach the translation server right now.</p>
      ) : null}
    </div>
  );
}
