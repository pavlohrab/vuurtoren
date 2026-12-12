import type { WordState } from "@app/core";
import { cn } from "./cn.js";
import { useNativeMode } from "./mode.js";
import type { InspectorAnki } from "@app/core";

/**
 * Word states as the learner sees them.
 * `toLearn` is not a stored state: it marks the new words the reader suggests learning now.
 */
export type WordStateKind = WordState | "toLearn";

export const WORD_STATE_LABEL: Record<WordStateKind, string> = {
  known: "Known",
  learning: "Learning",
  toLearn: "To learn",
  unknown: "New",
  seen: "New",
  ignored: "Ignored",
};

const WORD_STATE_HINT: Record<WordStateKind, string> = {
  known: "You know this word",
  learning: "You are learning this word",
  toLearn: "A new word worth learning now; highlighted in the reader",
  unknown: "A word you have not learned yet",
  seen: "Met while reading, not learned yet",
  ignored: "Left out of coverage and suggestions",
};

/**
 * A new word with no card, as Words names it: it can only have come from your reading. With a
 * card it is "New", like the New folder.
 */
const MET_LABEL = "Met while reading";

/** Label of a word that is "learning" only because of answers given in Vuurtoren. */
const IN_VUURTOREN_LABEL = "Learning (in Vuurtoren)";

export interface WordStateChipProps {
  state: WordStateKind;
  /** The state comes from answers in Vuurtoren, not from Anki: "Learning (in Vuurtoren)". */
  inVuurtoren?: boolean | undefined;
  /** The word has no card: a new word is then "Met while reading", as in Words. */
  noCard?: boolean | undefined;
  /** Show a count instead of the bare label, e.g. "3 to learn". */
  count?: number;
  className?: string;
  /** The shown word's state just changed (from the panel or a sync): the inspector pops the chip. */
  changed?: boolean;
  /** The pop has played; the owner clears `changed`. */
  onAnimationEnd?: () => void;
}

/** The one chip for a word's state, used everywhere a state is shown. */
export function WordStateChip({
  state,
  count,
  className,
  inVuurtoren,
  noCard,
  changed,
  onAnimationEnd,
}: WordStateChipProps) {
  const appOnly = inVuurtoren === true && state === "learning";
  const met = noCard === true && (state === "unknown" || state === "seen");
  const label = appOnly ? IN_VUURTOREN_LABEL : met ? MET_LABEL : WORD_STATE_LABEL[state];
  return (
    <span
      className={cn("k-chip", "k-state", `k-state--${state}`, className)}
      data-state={state}
      data-changed={changed ? "" : undefined}
      onAnimationEnd={onAnimationEnd}
      title={
        appOnly
          ? "You answered this word correctly in Vuurtoren; it is not learned in Anki yet"
          : WORD_STATE_HINT[state]
      }
    >
      {count === undefined ? label : `${count.toLocaleString("en")} ${label.toLowerCase()}`}
    </span>
  );
}

export type AnkiStatus = InspectorAnki["status"];

/** A word's card in Anki, kept apart from the word state. */
const ANKI_STATUS_LABEL: Record<AnkiStatus, string> = {
  absent: "Not in Anki",
  new: "In Anki: new",
  learning: "In Anki: learning",
  review: "In Anki: review",
  suspended: "In Anki: suspended",
  unavailable: "Anki not reachable",
};

/** The same statuses for Vuurtoren's own cards (native mode). */
const NATIVE_STATUS_LABEL: Record<AnkiStatus, string> = {
  absent: "Not in your words",
  new: "Card: new",
  learning: "Card: learning",
  review: "Card: review",
  suspended: "Card: suspended",
  unavailable: "Card not available",
};

/** Chip for a word's card status (in Anki, or Vuurtoren's own card with `native`). */
export function AnkiStatusChip({
  status,
  className,
  native: nativeProp,
}: {
  status: AnkiStatus;
  className?: string;
  native?: boolean;
}) {
  const nativeMode = useNativeMode();
  const native = nativeProp ?? nativeMode;
  return (
    <span className={cn("k-chip", "k-anki", `k-anki--${status}`, className)} data-status={status}>
      {(native ? NATIVE_STATUS_LABEL : ANKI_STATUS_LABEL)[status]}
    </span>
  );
}

export interface LemmaProps {
  lemma: string;
  /** de / het; shown muted before the lemma. */
  article?: string | null | undefined;
  lang?: string;
  className?: string;
}

/** A headword in the reading font with its article muted. */
export function Lemma({ lemma, article, lang = "nl", className }: LemmaProps) {
  return (
    <span className={cn("k-lemma", className)} lang={lang}>
      {article ? <span className="k-lemma-article">{article} </span> : null}
      {lemma}
    </span>
  );
}
