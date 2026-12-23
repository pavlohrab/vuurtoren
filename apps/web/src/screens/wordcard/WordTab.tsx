/**
 * The word card's Word tab. `WordPeek` is its top, which the peek shows too: the form, the meaning
 * here and the sentence. `WordTab` is the rest, from the dictionary.
 */
import type { ReactNode } from "react";
import type { InspectorEntry } from "@app/core";
import { posName, WordCardSentence } from "@app/ui";
import { DictionaryMissing } from "../reader/DictionaryMissing.js";
import {
  CardForms,
  CardMeaning,
  CardRelated,
  CardSenses,
  helperOf,
  levelLine,
  POS_NAME,
  type SenseStudy,
  useWordEntry,
} from "../reader/WordEntry.js";
import { useReaderAudio } from "../../audio/ReaderAudio.js";
import "./wordcard.css";

const HELPER: Record<string, string> = {
  heeft: "hebben",
  is: "zijn",
  "heeft / is": "hebben or zijn",
};

/** The word as the page has it and what kind of form it is, where the caller knows. */
export interface FormSaid {
  said: string;
  what?: string | undefined;
}

export function WordPeek({
  entry,
  form,
  onOpenSentence,
}: {
  entry: InspectorEntry;
  form?: FormSaid | null | undefined;
  onOpenSentence(): void;
}) {
  const dictionary = useWordEntry(entry.lemma, entry.pos);
  const said = form?.said ?? entry.surface;
  const other = !!form || said.toLocaleLowerCase() !== entry.lemma.toLocaleLowerCase();
  const pos = dictionary ? (POS_NAME[dictionary.pos] ?? dictionary.pos) : posName(entry.pos);
  const rest = [form?.what, pos].filter(Boolean).join(", ");
  // The meaning the sentence uses, decided when the card was opened.
  const word = entry.senseHere
    ? { ...entry, sentenceGloss: entry.senseHere, glosses: [entry.senseHere] }
    : entry;
  return (
    <div className="wc-peek">
      {other || rest ? (
        <p className="wc-form">
          {other ? <span lang="nl">{said}</span> : null}
          {other && rest ? ", " : null}
          {rest}
        </p>
      ) : null}
      {said.includes("…") ? (
        <p className="wc-form">
          <span lang="nl">{said}</span> is one verb
        </p>
      ) : null}
      <div className="wc-mean">
        <CardMeaning word={word} commas />
      </div>
      {entry.sentence ? (
        <WordCardSentence
          sentence={entry.sentence}
          highlight={entry.sentenceHighlight}
          english={entry.sentenceTranslation}
          onOpen={onOpenSentence}
        />
      ) : null}
    </div>
  );
}

export function WordTab({
  entry,
  zipf,
  onOpenWord,
  study,
  grammar,
}: {
  entry: InspectorEntry;
  zipf?: number | undefined;
  onOpenWord(key: string): void;
  study: SenseStudy;
  /** Grammar of this word with "More about this word": it needs the text's analysis (the reader). */
  grammar?: ReactNode;
}) {
  const audio = useReaderAudio();
  const dictionary = useWordEntry(entry.lemma, entry.pos);
  const helper = dictionary ? HELPER[helperOf(dictionary.forms ?? {}) ?? ""] : undefined;
  const meta = [
    dictionary?.ipa,
    helper ? `with ${helper}` : null,
    levelLine(zipf, dictionary?.level, ", "),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="wc-word">
      {meta ? <p className="wc-meta">{meta}</p> : null}
      {dictionary ? (
        <>
          <CardSenses word={entry} entry={dictionary} onOpen={onOpenWord} card {...study} />
          <Section title="Forms" when={!!dictionary.forms}>
            <CardForms
              entry={dictionary}
              surface={entry.surface}
              onSay={audio.say}
              word={entry.lemma}
              commas
            />
          </Section>
          <Section
            title="Related words"
            when={
              !!(
                dictionary.base ||
                dictionary.family?.length ||
                dictionary.extras?.antonyms?.length ||
                dictionary.extras?.related?.length ||
                dictionary.extras?.senses?.some((s) => s.antonyms?.length)
              )
            }
          >
            <CardRelated entry={dictionary} onOpen={onOpenWord} withSame={false} full folded />
          </Section>
        </>
      ) : null}
      {grammar ? <div className="wc-section">{grammar}</div> : null}
      <DictionaryMissing />
    </div>
  );
}

function Section({ title, when, children }: { title: string; when: boolean; children: ReactNode }) {
  return when ? (
    <section className="wc-section">
      <h3>{title}</h3>
      {children}
    </section>
  ) : null;
}
