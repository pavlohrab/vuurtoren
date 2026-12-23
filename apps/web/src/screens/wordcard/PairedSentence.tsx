/**
 * A sentence whose words light up with their English, for the Sentence tab and for Translate in
 * the reader. With `tokens` it has the Dutch over the English; without them it is the English
 * alone, inline, and its Dutch is colored in the text.
 */
import type { AnalyzedToken, SentencePairs } from "@app/core";
import { Fragment, type ReactNode } from "react";
import { type PairMark, pairedDutch, tapNearest, usePick } from "./pairMarks.js";

/** A word or a mark, and what stands before it: null when it touches the one before. */
type Piece = { gap: ReactNode; node: ReactNode };

/** What touches a word ("mouth" and its full stop) stays on the word's line. */
function held(pieces: Piece[]): ReactNode[] {
  const out: ReactNode[] = [];
  for (let k = 0; k < pieces.length; k++) {
    const from = k;
    while (pieces[k + 1] && !pieces[k + 1]!.gap) k++;
    const run = pieces.slice(from, k + 1).map((p) => p.node);
    out.push(
      <Fragment key={from}>
        {pieces[from]!.gap}
        {run.length > 1 ? <span className="tr-hold">{run}</span> : run}
      </Fragment>,
    );
  }
  return out;
}

export function PairedSentence({
  tokens,
  sent,
  text,
  dutchOf,
  pairs,
  english,
  marked,
  lit,
  onMark,
}: {
  tokens?: readonly AnalyzedToken[] | undefined;
  sent: number;
  /** The text's content: the Dutch words are slices of it. */
  text?: string | undefined;
  /** A Dutch word, for what a colored English word says to a screen reader. */
  dutchOf?: ((i: number) => string) | undefined;
  pairs: SentencePairs | null;
  /** The English while there are no pairs. */
  english: string | null;
  marked: readonly PairMark[];
  /** The selected Dutch words: their English is marked. */
  lit?: ReadonlySet<number> | undefined;
  onMark: (tokens: number[], add: boolean) => void;
}) {
  const bind = usePick(onMark);
  const colorOf = (dutch: readonly number[]) =>
    marked.find((m) => m.tokens.some((i) => dutch.includes(i)))?.c;

  const button = (key: string, word: string, dutch: number[], partner: string, sel = false) => {
    const c = colorOf(dutch);
    return (
      <button
        key={key}
        type="button"
        className="tr-w"
        aria-pressed={c !== undefined}
        {...(c && partner ? { "aria-description": partner } : {})}
        {...(sel ? { "data-sel": "" } : {})}
        {...(c ? { "data-c": c } : {})}
        {...bind(dutch)}
      >
        <span className="tr-ink">{word}</span>
      </button>
    );
  };

  const dutchWords = (): ReactNode[] => {
    const words = tokens!.filter((t) => t.sent === sent);
    return held(
      words.map((t, n) => {
        const gap = n ? text!.slice(words[n - 1]!.end, t.start) : null;
        const word = text!.slice(t.start, t.end);
        if (t.pos === "PUNCT" || t.pos === "SPACE")
          return { gap, node: <Fragment key={t.i}>{word}</Fragment> };
        const own = pairedDutch(pairs, "nl", t.i);
        const partner = (pairs?.englishTokens ?? []).filter((_, k) =>
          pairs!.pairs.some((p) => p.nl.includes(t.i) && p.en.includes(k)),
        );
        const said = partner.map((w) => w.text).join(" ");
        return { gap, node: button(`${t.i}`, word, own.length ? own : [t.i], said) };
      }),
    );
  };

  const englishWords = (sp: SentencePairs): ReactNode[] => {
    const dutch = sp.englishTokens.map((_, k) => pairedDutch(sp, "en", k));
    const isLit = (k: number) => !!dutch[k]?.some((i) => lit?.has(i));
    /** A space between two marked words is marked too, so a run reads as one. Inside a tapped pair
        it takes the pair's color. */
    const space = (gap: string, k: number): ReactNode => {
      if (!gap || !isLit(k - 1) || !isLit(k)) return gap;
      const c = colorOf(dutch[k]!);
      return (
        <span
          className="tr-gap tr-ink"
          data-sel=""
          {...(c && c === colorOf(dutch[k - 1]!) ? { "data-c": c } : {})}
        >
          {gap}
        </span>
      );
    };
    const pieces = sp.englishTokens.map((w, k): Piece => {
      const gap = space(sp.english.slice(sp.englishTokens[k - 1]?.end ?? 0, w.start), k);
      if (!dutch[k]!.length)
        return {
          gap,
          node: (
            <span key={k} data-plain="">
              {w.text}
            </span>
          ),
        };
      const said = dutchOf ? dutch[k]!.map(dutchOf).join(" ") : "";
      return { gap, node: button(`${k}`, w.text, dutch[k]!, said, isLit(k)) };
    });
    return [...held(pieces), sp.english.slice(sp.englishTokens.at(-1)?.end ?? 0)];
  };

  const en = pairs?.english ? englishWords(pairs) : english;
  // The words are the controls. A tap between them goes to the nearest one.
  if (!tokens) return <span onClick={tapNearest}>{en}</span>;
  return (
    <div className="wc-pairs" onClick={tapNearest}>
      <p lang="nl">{dutchWords()}</p>
      {en ? <p lang="en">{en}</p> : null}
    </div>
  );
}
