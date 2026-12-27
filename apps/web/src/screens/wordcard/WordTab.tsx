/**
 * The word card's Word tab. `WordPeek` is its top, which the peek shows too: the form, the meaning
 * here and the sentence. `WordTab` is the rest, from the dictionary.
 */
import { Fragment, type ReactNode } from "react";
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

const HELPER: Record<string, string[]> = {
  heeft: ["hebben"],
  is: ["zijn"],
  "heeft / is": ["hebben", "zijn"],
};

/** The word as the page has it and what kind of form it is, where the caller knows. */
export interface FormSaid {
  said: string;
  what?: string | undefined;
  /** The text's part of speech, for a word without a dictionary entry. */
  pos?: string | undefined;
}

/** "present, ze" with its pronouns marked as Dutch. */
function dutchPronouns(what: string): ReactNode[] {
  return what
    .split(/\b(ik|jij|je|u|hij|zij|ze|het|wij|we|jullie|men)\b/)
    .map((s, i) => (i % 2 ? <Dutch key={i} word={s} /> : s));
}
const Dutch = ({ word }: { word: string }) => <span lang="nl">{word}</span>;

export function WordPeek({
  entry,
  form,
  onOpenSentence,
  marks,
  rule,
  oneVerbSaid = false,
}: {
  entry: InspectorEntry;
  form?: FormSaid | null | undefined;
  onOpenSentence(): void;
  marks?: readonly (readonly [number, number])[] | undefined;
  /** A rule under the sentence. */
  rule?: ReactNode;
  /** The card's rule says that the two parts are one verb, so the line here does not. */
  oneVerbSaid?: boolean | undefined;
}) {
  const dictionary = useWordEntry(entry.lemma, entry.pos);
  const said = form?.said ?? entry.surface;
  const other = !!form || said.toLocaleLowerCase() !== entry.lemma.toLocaleLowerCase();
  const pos = dictionary
    ? (POS_NAME[dictionary.pos] ?? dictionary.pos)
    : (posName(entry.pos) ?? posName(form?.pos ?? ""));
  // The meaning the sentence uses, decided when the card was opened.
  const word = entry.senseHere
    ? { ...entry, sentenceGloss: entry.senseHere, glosses: [entry.senseHere] }
    : entry;
  return (
    <div className="wc-peek">
      {other || pos ? (
        <p className="wc-form">
          {other ? <span lang="nl">{said}</span> : null}
          {form?.what ? <> ({dutchPronouns(form.what)})</> : null}
          {other && pos ? ", " : null}
          {pos}
        </p>
      ) : null}
      {said.includes("…") && !oneVerbSaid ? (
        <p className="wc-form">
          <span lang="nl">{said}</span> is one verb
        </p>
      ) : null}
      <div className="wc-mean">
        <CardMeaning word={word} />
      </div>
      {entry.sentence ? (
        <WordCardSentence
          sentence={entry.sentence}
          highlight={entry.sentenceHighlight}
          english={entry.sentenceTranslation}
          marks={marks}
          onOpen={onOpenSentence}
        />
      ) : null}
      {rule}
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
  const meta: ReactNode[] = [
    dictionary?.ipa,
    helper ? (
      <>
        with{" "}
        {helper.map((verb, i) => (
          <Fragment key={verb}>
            {i ? " or " : null}
            <span lang="nl">{verb}</span>
          </Fragment>
        ))}
      </>
    ) : null,
    levelLine(zipf, dictionary?.level),
  ].filter(Boolean);
  return (
    <div className="wc-word">
      {meta.length ? (
        <p className="wc-meta">
          {meta.map((part, i) => (
            <Fragment key={i}>
              {i ? ", " : null}
              {part}
            </Fragment>
          ))}
        </p>
      ) : null}
      {dictionary ? (
        <>
          <CardSenses word={entry} entry={dictionary} onOpen={onOpenWord} {...study} />
          {dictionary.forms ? (
            <section className="wc-section">
              <CardForms
                title="Forms"
                entry={dictionary}
                surface={entry.surface}
                onSay={audio.say}
                word={entry.lemma}
              />
            </section>
          ) : null}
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
            <CardRelated entry={dictionary} onOpen={onOpenWord} />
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
