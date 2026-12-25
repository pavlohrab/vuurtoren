/** One word of the list: the word, its meaning, when it comes back, and its state. On a computer also its sentence. */
import { memo, useId } from "react";
import { starterBand } from "@app/anki";
import { Checkbox, WordStateChip, deckName } from "@app/ui";
import { pct } from "../../format.js";
import { type RowSentence, type StarterSentences, sentenceOf } from "./rowSentence.js";
import type { WordColumns, WordRow } from "./wordsList.js";

export interface WordRowViewProps {
  row: WordRow;
  /** When it comes back, or how late it is. */
  when: string | undefined;
  /** The level it is of: null outside the starter list. */
  level: number | null;
  computer: boolean;
  columns: WordColumns;
  /** On a computer, once it is read: for the sentence of the row. */
  starter: StarterSentences | undefined;
  /** Undefined where the row has no box. */
  chosen: boolean | undefined;
  /** Words are being chosen, so a press on the row chooses it. */
  choosing: boolean;
  /** Tab stops at this row. */
  tab: boolean;
  onSelect: (key: string, on: boolean) => void;
  onOpen: (key: string, el: Element) => void;
}

export const WordRowView = memo(function WordRowView(p: WordRowViewProps) {
  const { row, computer, columns, chosen } = p;
  const tabIndex = p.tab ? undefined : -1;
  const word = row.article ? `${row.article} ${row.lemma}` : row.lemma;
  const state = (
    <WordStateChip state={row.state} inVuurtoren={row.appLearning} noCard={!row.hasCard} />
  );
  const sentence = computer && p.starter ? sentenceOf(row, p.starter) : null;
  const sentenceId = useId();
  const gloss = row.gloss || "No meaning yet";
  const text = computer ? (
    <>
      <span className="wl-text">
        <b lang="nl" title={word}>
          {word}
        </b>{" "}
        <span title={row.gloss}>{gloss}</span>
      </span>{" "}
      {sentence ? <Sentence id={sentenceId} {...sentence} /> : null}
      {columns.recall ? (
        <span className="wl-fact wl-num" title="Recall">
          {row.pKnown === null || row.state !== "learning" ? "–" : pct(row.pKnown)}
        </span>
      ) : null}{" "}
      {columns.decks ? (
        <span className="wl-fact wl-decks" title={row.decks.join(", ")}>
          {row.decks.map(deckName).join(", ")}
        </span>
      ) : null}{" "}
      <span className="wl-fact wl-level">{p.level === null ? "–" : starterBand(p.level)}</span>{" "}
      <span className="wl-state">
        {p.when ? <When text={p.when} /> : null} {state}
      </span>
    </>
  ) : (
    <>
      <span className="wl-text">
        <b lang="nl">{word}</b> <span>{gloss}</span> {p.when ? <span>{p.when}</span> : null}
      </span>{" "}
      <span className="wl-state">{state}</span>
    </>
  );
  const box =
    chosen === undefined ? null : (
      <Checkbox
        tabIndex={tabIndex}
        checked={chosen}
        onCheckedChange={(on) => p.onSelect(row.key, on)}
      />
    );
  // On a phone the whole row is the box's label while words are chosen.
  if (p.choosing && !computer)
    return (
      <label className="wl-open wl-pick">
        {box}
        {text}
      </label>
    );
  return (
    <>
      {box ? (
        <label className="wl-box">
          {box}
          <span className="k-sr">Select {row.lemma}</span>
        </label>
      ) : null}
      <button
        type="button"
        className="wl-open"
        tabIndex={tabIndex}
        aria-describedby={sentence ? sentenceId : undefined}
        onClick={(e) => p.onOpen(row.key, e.currentTarget)}
      >
        {text}
      </button>
    </>
  );
});

const NEXT = "Next review ";
/** Beside the state "in 3 days" is enough to see. A screen reader gets all of it. */
const When = ({ text }: { text: string }) => (
  <span className="wl-when">
    {text.startsWith(NEXT) ? (
      <>
        <span className="k-sr">{NEXT}</span>
        {text.slice(NEXT.length)}
      </>
    ) : (
      text
    )}
  </span>
);

/**
 * The sentence with the word at the middle of its column, so the words stand under each other. What
 * does not fit is cut off at both ends. It would make the name of the row long, so a screen reader
 * gets it as the description of the row's button.
 */
function Sentence({ id, text, span }: { id: string } & RowSentence) {
  if (!span)
    return (
      <span id={id} className="wl-sent" lang="nl" aria-hidden data-whole="">
        {text}
      </span>
    );
  return (
    <span id={id} className="wl-sent" lang="nl" aria-hidden>
      <span>
        <bdi>{text.slice(0, span[0])}</bdi>
      </span>
      <span>
        <mark>{text.slice(...span)}</mark>
        {text.slice(span[1])}
      </span>
    </span>
  );
}
