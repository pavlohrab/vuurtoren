/** One word of the list: the word, its meaning, when it comes back, and its state. */
import { memo } from "react";
import { starterBand } from "@app/anki";
import { Checkbox, WordStateChip, deckName } from "@app/ui";
import { pct } from "../../format.js";
import type { WordColumns, WordRow } from "./wordsList.js";

export interface WordRowViewProps {
  row: WordRow;
  /** When it comes back, or how late it is. */
  when: string | undefined;
  /** The level it is of: null outside the starter list. */
  level: number | null;
  computer: boolean;
  columns: WordColumns;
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
  const text = (
    <>
      <span className="wl-text">
        <b lang="nl">{word}</b> <span>{row.gloss || "No meaning yet"}</span>{" "}
        {p.when ? <span>{p.when}</span> : null}
      </span>{" "}
      {computer ? (
        <>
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
          <span className="wl-fact">{p.level === null ? "–" : starterBand(p.level)}</span>{" "}
        </>
      ) : null}
      <span className="wl-state">
        <WordStateChip state={row.state} inVuurtoren={row.appLearning} noCard={!row.hasCard} />
      </span>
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
        onClick={(e) => p.onOpen(row.key, e.currentTarget)}
      >
        {text}
      </button>
    </>
  );
});
