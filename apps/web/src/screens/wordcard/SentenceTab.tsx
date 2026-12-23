/**
 * The word card's Sentence tab outside the reader: the sentence, its English, the text it is from
 * and "Explain this sentence". The word pairs and the grammar need the reader's page.
 */
import type { InspectorEntry } from "@app/core";
import { SentencePanel } from "../ReaderAI.js";
import "./wordcard.css";

export function SentenceTab({
  entry,
  sentence = entry.sentence,
  english = sentence === entry.sentence ? entry.sentenceTranslation : undefined,
  from,
}: {
  entry: InspectorEntry;
  sentence?: string | undefined;
  english?: string | undefined;
  from?: { title: string; textId: string } | undefined;
}) {
  const [start, end] = sentence === entry.sentence ? entry.sentenceHighlight : [0, 0];
  return (
    <div className="wc-sentence">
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
            {english ? (
              <p className="wc-meta" lang="en">
                {english}
              </p>
            ) : null}
            {from ? (
              <p className="wc-meta" lang="nl" dir="auto">
                {from.title}
              </p>
            ) : null}
          </>
        }
      />
    </div>
  );
}
