/**
 * The word card's Sentence tab: the sentence, its English, the text it is from and "Explain this
 * sentence". In the reader (`reader`) a tap colors a word with its English, and Structure and
 * Grammar in this sentence follow.
 */
import {
  type AnalyzedToken,
  type FurtherSentence,
  type InspectorEntry,
  type SentencePairs,
  notYet,
  sameText,
} from "@app/core";
import { useCallback, useMemo, useState } from "react";
import { type SentenceGrammar, SentencePanel } from "../ReaderAI.js";
import { SentenceFrameView } from "../reader/SentenceFrameView.js";
import { PairedSentence } from "./PairedSentence.js";
import {
  englishOf,
  type PairMark,
  pairedDutch,
  TAB_COLORS,
  tapPair,
  usePick,
} from "./pairMarks.js";
import "./wordcard.css";

/** The sentence as the reader has it. */
export interface ReaderSentence {
  tokens: readonly AnalyzedToken[];
  sent: number;
  /** The text's content: words are slices of it. */
  text: string;
  /** The card's word, colored with its English when the tab opens. */
  word?: number | undefined;
  pairs: SentencePairs | null;
  grammar: SentenceGrammar[];
  onShowInText(topic: string): void;
}

export function SentenceTab({
  entry,
  sentence = entry.sentence,
  english = sentence === entry.sentence ? entry.sentenceTranslation : undefined,
  from,
  reader,
}: {
  entry: InspectorEntry;
  sentence?: string | undefined;
  english?: string | undefined;
  from?: { title: string; textId: string } | undefined;
  reader?: ReaderSentence | undefined;
}) {
  const { before, after, said } = onceEach(entry.anki?.further, sentence, english);
  // In the reader the sentence is the text's, and the card's come under it.
  if (reader)
    return (
      <div className="wc-sentence">
        <InReader sentence={sentence} english={english} reader={reader} />
        <Further sentences={[...before, ...after]} />
      </div>
    );
  if (!sentence && before.length + after.length)
    return (
      <div className="wc-sentence">
        <Further sentences={[...before, ...after]} />
      </div>
    );
  const [start, end] = sentence === entry.sentence ? entry.sentenceHighlight : [0, 0];
  return (
    <div className="wc-sentence">
      <Further sentences={before} />
      <SentencePanel
        sentence={sentence}
        text={
          <>
            <p lang="nl">
              {end > start ? (
                <>
                  {sentence.slice(0, start)}
                  <mark>{sentence.slice(start, end)}</mark>
                  {sentence.slice(end)}
                </>
              ) : (
                sentence
              )}
            </p>
            <English texts={english ? [english, ...said] : said} />
            {from ? (
              <p className="wc-meta" lang="nl" dir="auto">
                {from.title}
              </p>
            ) : null}
            <Further sentences={after} />
          </>
        }
      />
    </div>
  );
}

interface Once {
  text: string;
  english: string[];
}

/**
 * The further sentences without the one that is shown, each once, with every English the cards have
 * for it. `said` is what they have for the shown one besides `english`.
 */
function onceEach(
  further: { before: FurtherSentence[]; after: FurtherSentence[] } | undefined,
  shown: string,
  english: string | undefined,
): { before: Once[]; after: Once[]; said: string[] } {
  const seen = new Map<string, Once>([
    [sameText(shown), { text: shown, english: english ? [english] : [] }],
  ]);
  const fresh = (list: readonly FurtherSentence[] = []) =>
    list.flatMap(({ text, translation }) => {
      const had = seen.get(sameText(text));
      const s = had ?? { text, english: [] };
      if (translation) s.english = notYet([], [...s.english, translation], sameText);
      seen.set(sameText(text), s);
      return had ? [] : [s];
    });
  const [before, after] = [fresh(further?.before), fresh(further?.after)];
  return { before, after, said: seen.get(sameText(shown))!.english.slice(english ? 1 : 0) };
}

function English({ texts }: { texts: readonly string[] }) {
  return texts.map((t) => (
    <p key={t} className="wc-meta" lang="en">
      {t}
    </p>
  ));
}

/** Sentences that the learner's cards keep, each with its English. */
function Further({ sentences }: { sentences: readonly Once[] }) {
  return sentences.map((s) => (
    <div key={s.text} className="wc-further">
      <p lang="nl">{s.text}</p>
      <English texts={s.english} />
    </div>
  ));
}

function InReader({
  sentence,
  english,
  reader: { tokens, sent, text, word, pairs: given, grammar, onShowInText },
}: {
  sentence: string;
  english: string | undefined;
  reader: ReaderSentence;
}) {
  // A late answer for another sentence is not this one's.
  const pairs = given?.sent === sent ? given : null;
  const start = (): PairMark[] =>
    word === undefined ? [] : [{ c: TAB_COLORS[0]!, tokens: [word] }];
  const [kept, setKept] = useState({ word, sent, marks: start(), tapped: false });
  if (kept.word !== word || kept.sent !== sent)
    setKept({ word, sent, marks: start(), tapped: false });
  // The pairs can come after a word was colored: its partners join it then.
  const marks = useMemo(
    () =>
      kept.marks.map((m) => ({
        ...m,
        tokens: [...new Set(m.tokens.flatMap((i) => [i, ...pairedDutch(pairs, "nl", i)]))],
      })),
    [kept.marks, pairs],
  );
  const mark = useCallback(
    (picked: number[], add: boolean) =>
      setKept({ word, sent, marks: tapPair(marks, picked, add, TAB_COLORS), tapped: true }),
    [marks, word, sent],
  );
  const bind = usePick(mark);
  // Structure takes the colors of a tap. Until then the card's word is colored in the sentence only.
  const colors = useMemo(
    () => new Map(kept.tapped ? marks.flatMap((m) => m.tokens.map((i) => [i, m.c] as const)) : []),
    [marks, kept.tapped],
  );
  const bindWord = (i: number) => {
    const own = pairedDutch(pairs, "nl", i);
    return bind(own.length ? own : [i]);
  };
  const dutchOf = (i: number) => text.slice(tokens[i]?.start, tokens[i]?.end);
  return (
    <SentencePanel
      sentence={sentence}
      grammar={grammar}
      onFocusTopic={onShowInText}
      text={
        <PairedSentence
          tokens={tokens}
          sent={sent}
          text={text}
          dutchOf={dutchOf}
          pairs={pairs}
          english={english ?? null}
          marked={marks}
          onMark={mark}
        />
      }
      frame={
        <SentenceFrameView
          key={sent}
          tokens={tokens}
          sent={sent}
          text={text}
          marked={colors}
          bindWord={bindWord}
          said={(i) => englishOf(pairs, i)}
        />
      }
    />
  );
}
