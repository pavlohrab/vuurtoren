import { type InspectorEntry, isAlternative, lostConnection, oneMeaning } from "@app/core";
import { deckName } from "./AddToAnki.js";

/**
 * What a button of the word card does. `add` makes a card for a word that has none (its label
 * may say Learn too), `learn` moves a card to the front.
 */
export type CardAct =
  | "learn"
  | "add"
  | "know"
  | "relearn"
  | "undo"
  | "unignore"
  | "followPractice"
  | "followAnki"
  | "retry";

export interface CardFooterState {
  /** The word's state, said once on the card. */
  line: string;
  /** The start of `line` that names the state: it pops when the state changes. */
  word?: string;
  acts: { act: CardAct; label: string; main?: boolean }[];
  disabled?: boolean;
  /** A request is running. */
  busy?: boolean;
  /** Loading or failed: there is no state yet, so what comes next is no change of it. */
  pending?: boolean;
  /** Under the buttons: the deck a new card goes to. */
  hint?: string;
}

type Act = CardFooterState["acts"][number];

/** The most letters of a meaning that a button quotes. */
const QUOTE_MAX = 24;

const KNOW: Act = { act: "know", label: "I know it" };

/**
 * The footer of the word card for a word. Which buttons a word has is as on the card of 0.4
 * (WordCardFooter.test.tsx has the list). A word with a card that you marked known has Learn it
 * again only here.
 */
export function wordCardState({
  entry,
  error,
  native,
  busy,
  canUndo,
  meaning,
  deck,
  credited,
}: {
  entry: InspectorEntry | null;
  /** What was thrown when the word was asked for, or nothing while there is no fault. */
  error: unknown;
  /** The words are in Vuurtoren, not in Anki. */
  native: boolean;
  busy: boolean;
  canUndo: "added" | "known" | null;
  /** The meaning on the card, for a word whose entry names none to study. */
  meaning?: string | undefined;
  deck?: string | undefined;
  /** Known by the rung the word counts at; null while that is read; left out with Anki. */
  credited?: boolean | null | undefined;
}): CardFooterState {
  if (!entry) {
    if (!error) return { line: "Loading the word", acts: [], pending: true };
    const why = lostConnection(error instanceof Error ? error.message : String(error));
    return {
      line: `This word didn't load${why ? " because there is no connection" : ""}. Press Try again.`,
      acts: [{ act: "retry", label: "Try again", main: true }],
      disabled: busy,
      busy,
      pending: true,
    };
  }
  const of = (line: string, word: string | undefined, acts: Act[], off = false) => ({
    line,
    ...(word ? { word } : {}),
    acts,
    disabled: busy || off,
    busy,
  });
  if (canUndo) {
    const word = canUndo === "added" ? "Added" : "Known";
    const rest = canUndo === "added" ? ", new card" : ", marked just now";
    return of(word + rest, word, [{ act: "undo", label: "Undo" }]);
  }

  const { anki, state } = entry;
  const { status } = anki;
  const byHand = anki.markedKnown || anki.overridden || anki.knownByYou;
  if (native && state === "known" && byHand)
    return of("Known, marked by you", "Known", [{ act: "relearn", label: "Learn it again" }]);
  if (state === "ignored")
    return of("Ignored", "Ignored", [{ act: "unignore", label: "Stop ignoring" }]);
  const follow: Act | null = anki.overridden
    ? native
      ? { act: "followPractice", label: "Follow your practice here" }
      : { act: "followAnki", label: "Follow your Anki card" }
    : null;
  const studied = status === "absent" ? entry.studiedMeanings : undefined;
  if (studied?.length) {
    const line = `You study ${studied.map((m) => `“${m.gloss}”`).join(" and ")}`;
    // Through a meaning the list says Known or Learning, so the line does first.
    const row = !native || typeof credited !== "boolean" ? null : credited ? "Known" : "Learning";
    return row
      ? of(`${row}, ${lowerFirst(line)}`, row, follow ? [follow] : [])
      : of(line, undefined, follow ? [follow] : []);
  }

  const unavailable = status === "unavailable";
  const inProgress = status === "learning" || status === "review";
  const met = native && status === "absent" && state === "seen";
  const gloss = native
    ? (entry.studyGloss ?? entry.meaning?.gloss ?? meaning)
    : entry.meaning?.gloss;
  // The button quotes the English that the card shows first, and only when that is what is learned.
  // A card with another English word keeps it, so the button then names the Dutch word.
  const shown = entry.senseHere ?? entry.sentenceGloss ?? meaning ?? entry.glosses[0];
  const first = shown ? oneMeaning(shown) : "";
  const quoted = gloss && first && isAlternative(first, gloss) ? first : "";
  const learn = `Learn ${entry.lemma}`;
  const named = !gloss ? null : quoted && quoted.length <= QUOTE_MAX ? `Learn “${quoted}”` : learn;

  const acts: Act[] = [];
  const isNew = status === "new" || status === "suspended";
  // Learn moved it to the front. A buried card does not come before tomorrow.
  const buried = anki.detail?.includes("buried until tomorrow") ?? false;
  const next = status === "new" && !buried && (anki.detail?.includes("· next in") ?? false);
  if (isNew || (unavailable && anki.noteIds.length)) {
    const label = status === "suspended" ? "Turn the card on and learn next" : (named ?? learn);
    // In front already, so another press changes nothing that a person would see.
    acts.push({ act: "learn", label, ...(next ? {} : { main: true }) });
  } else if (status === "absent" || unavailable) {
    const add = native ? "Add to my words" : "Add to Anki";
    acts.push({ act: "add", label: named ?? add, main: true });
  }
  if (!anki.markedKnown && !(inProgress && state === "known")) acts.push(KNOW);
  if (unavailable) {
    const line = native
      ? "Card not available"
      : `Anki not reachable${anki.detail ? `. ${anki.detail}` : ""}`;
    // Following the card again needs no Anki, so it stays on and the rest, which would be off, goes.
    if (follow) return of(line, undefined, [follow]);
    return of(line, undefined, acts, true);
  }
  if (follow) acts.push(follow);

  const setKnown = anki.overridden && state === "known";
  if (status === "absent") {
    // Known by hand says so even when the card is gone.
    const line = setKnown
      ? "Known, set by hand"
      : !native
        ? "Not in Anki"
        : met
          ? "Met while reading"
          : "Not in your words";
    // Known from practice without a card of its own, as the list says it.
    if (native && !setKnown && credited) return of("Known", "Known", acts);
    const made = acts.some((a) => a.act === "add");
    return {
      ...of(line, setKnown ? "Known" : undefined, acts),
      ...(made && deck ? { hint: `New cards go to ${deckName(deck)}` } : {}),
    };
  }
  if (setKnown) return of("Known, set by hand", "Known", acts);
  // The state the word's row shows, from the rung; none for a new word, and none with Anki.
  const row =
    !native || typeof credited !== "boolean"
      ? undefined
      : credited
        ? "Known"
        : state === "learning" || state === "known"
          ? "Learning"
          : undefined;
  const after = (detail: string) =>
    of(row ? `${row}, ${lowerFirst(detail)}` : detail, row ?? detail, acts);
  if (status === "new") {
    const wait = buried ? ", buried until tomorrow" : "";
    return row
      ? of(`${row}, new card${wait}`, row, acts)
      : next
        ? of("New card. You learn it next.", "New card", acts)
        : of(`New card${wait}`, "New card", acts);
  }
  if (status === "suspended" || anki.detail?.includes("suspended")) return after("Suspended");
  // The line keeps its place until it can say which of the two it is.
  if (state !== "known" && credited === null) return of("\u00a0", undefined, acts);
  const word = state === "known" || credited ? "Known" : "Learning";
  const due = anki.detail?.match(/due [^·]*[^·\s]/)?.[0];
  return of(due ? `${word}, ${due}` : word, word, acts);
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Parts of speech in plain words; tags without a plain name (X, PROPN, …) are not shown. */
const POS_NAME: Record<string, string> = {
  NOUN: "noun",
  VERB: "verb",
  AUX: "verb",
  ADJ: "adjective",
  ADV: "adverb",
  ADP: "preposition",
  PRON: "pronoun",
  DET: "article",
  NUM: "number",
  CCONJ: "conjunction",
  SCONJ: "conjunction",
  INTJ: "interjection",
};

/** "verb" for "VERB"; undefined for tags that mean nothing to a learner. */
export function posName(pos: string): string | undefined {
  return POS_NAME[pos.toUpperCase()];
}
