/**
 * Translate on a selection: the English of the selected sentences, and nothing else, in a pane
 * under the selection bar's row. A tap on an English word colors it and its Dutch words in the
 * text, in the next free highlight color, as the Sentence tab links words. The colors live here
 * only: they go when the pane closes and are never saved, listed or exported. The English of the
 * selected Dutch words is marked when the pane opens.
 */
import type { SentencePairs } from "@app/core";
import type { HighlightColor } from "@app/db";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useServices } from "../../../services/context.js";
import { PairedSentence } from "../../wordcard/PairedSentence.js";
import { HIGHLIGHT_COLORS, type PairMark as Mark, tapPair } from "../../wordcard/pairMarks.js";

/** Dutch tokens colored in the text, in one color. */
export type PairMark = Mark<HighlightColor>;

const NO_TRANSLATION = "No translation for this sentence.";
/** The least width of an English word's target (WCAG 2.5.8). */
const MIN_TARGET = 24;

/** Px rounded down to a tenth: a pad never reaches past what it was given. */
const tenth = (x: number) => Math.floor(Math.max(0, x) * 10) / 10;

/**
 * The padding on each side of each English word (its text's box, in order) that makes a short
 * one a target MIN_TARGET wide: half the shortfall on each side, the rest on the other side when
 * one side has no room. A pad stops short of a neighbor's middle, so every word still takes the
 * tap on its own middle, and of the pane's inner edge (`edge`) at a line's end.
 */
export function targetPads(
  boxes: readonly { left: number; right: number; top: number }[],
  edge: { left: number; right: number },
): { l: number; r: number }[] {
  const line = (a: number, b: number) => Math.abs(boxes[a]!.top - boxes[b]!.top) < 1;
  /** How far a pad may reach on side `side` of word `k`. */
  const room = (k: number, side: "l" | "r") => {
    const b = boxes[k]!;
    const j = side === "l" ? k - 1 : k + 1;
    const n = boxes[j];
    if (!n || !line(j, k)) return side === "l" ? b.left - edge.left : edge.right - b.right;
    const gap = side === "l" ? b.left - n.right : n.left - b.right;
    return Math.max(0, gap) + (n.right - n.left) / 2 - 1;
  };
  return boxes.map((b, k) => {
    const need = MIN_TARGET - (b.right - b.left);
    if (need <= 0) return { l: 0, r: 0 };
    const roomL = Math.max(0, room(k, "l"));
    const roomR = Math.max(0, room(k, "r"));
    let l = Math.min(need / 2, roomL);
    const r = Math.min(need - l, roomR);
    l = Math.min(need - r, roomL);
    return { l: tenth(l), r: tenth(r) };
  });
}

export function TranslatePop(props: {
  textId: string;
  /** The selected sentences (`AnalyzedToken.sent`), in text order. */
  sents: number[];
  /** A sentence's Dutch, for the plain sentence translation when it has no pairs. */
  sentenceText: (sent: number) => string;
  /** A word of the text, for what a colored English word says to a screen reader. */
  wordText?: (i: number) => string;
  /**
   * The selected Dutch tokens, whose paired English is marked. Absent for a selection of whole
   * sentences, which marks nothing.
   */
  lit?: ReadonlySet<number>;
  /** The colors of the highlights under these Dutch words: a new pair takes another one. */
  colorsUnder?: (tokens: number[]) => HighlightColor[];
  /** The pane's id, for Translate's aria-controls. */
  id?: string;
  /** The Dutch words to color in the text; [] when the pane closes. */
  onMarks: (marks: PairMark[]) => void;
}) {
  const services = useServices();
  const { textId, sents } = props;

  const pairsQ = useQuery({
    queryKey: ["pairs", textId, "translate", sents.join(",")],
    queryFn: () => services.sentencePairs(textId, sents),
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

  const [marks, setMarks] = useState<PairMark[]>([]);
  const onMarks = useRef(props.onMarks);
  useLayoutEffect(() => {
    onMarks.current = props.onMarks;
  });
  useEffect(() => {
    onMarks.current(marks);
  }, [marks]);
  // Closed: the colors go.
  useEffect(() => () => onMarks.current([]), []);

  // A short English word ("I", "a") is a 24 px wide target: padding and as much negative margin
  // (reader.css, .tr-w), so its text stays where it was.
  const paneRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    const words = [...(pane?.querySelectorAll<HTMLElement>(".tr-w") ?? [])];
    if (!pane || !words.length) return;
    for (const w of words) {
      w.style.removeProperty("--tr-pl");
      w.style.removeProperty("--tr-pr");
      w.removeAttribute("data-short");
    }
    const r = pane.getBoundingClientRect();
    const pads = targetPads(
      words.map((w) => w.getBoundingClientRect()),
      { left: r.left + pane.clientLeft, right: r.left + pane.clientLeft + pane.clientWidth },
    );
    words.forEach((w, k) => {
      const { l, r: right } = pads[k]!;
      if (l + right <= 0) return;
      w.style.setProperty("--tr-pl", `${l}px`);
      w.style.setProperty("--tr-pr", `${right}px`);
      w.setAttribute("data-short", "");
    });
  });

  // A tap always adds here: what is colored is in the text, and a second tap takes it off.
  const tap = (tokens: number[]) =>
    setMarks(tapPair(marks, tokens, true, HIGHLIGHT_COLORS, props.colorsUnder?.(tokens)));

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
      return (
        <PairedSentence
          key={n}
          sent={n}
          dutchOf={props.wordText}
          pairs={sp}
          english={null}
          marked={marks}
          lit={props.lit}
          onMark={tap}
        />
      );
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
      ref={paneRef}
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
      {tappable ? (
        <p className="tr-hint">Tap an English word to color its Dutch word in the text.</p>
      ) : null}
      {unreachable ? (
        <p className="tr-hint">Vuurtoren can't reach the server that prepares texts right now.</p>
      ) : null}
    </div>
  );
}
