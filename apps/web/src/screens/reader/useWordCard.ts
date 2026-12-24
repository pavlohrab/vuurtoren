/**
 * The word card's state, in one place: the words opened from the card (its base verb, a family word
 * …). It lives in
 * the page that shows the card, not in the card, so loading the next word changes nothing, and
 * the reader can keep it when a grammar link leaves the page (readerReturn.ts).
 *
 * Back undoes one step: back one word, then the card closes (the page does that last step).
 * There is one entry: the card grows into it when pulled up, so no "full entry" state.
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { formLine } from "@app/core";
import type { CardTab } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { InspectorEntry, ReadingView } from "../../services/types.js";
import { useBackClose } from "../../shell/backStack.js";

export interface WordCardState {
  /** Words opened from the card, the shown one last. */
  stack: string[];
  tab: CardTab;
}

export function useWordCard(initial?: Partial<WordCardState> | null) {
  const [stack, setStack] = useState<string[]>(initial?.stack ?? []);
  const [tab, setTab] = useState<CardTab>(initial?.tab ?? "word");
  /** Another number for each tap: the card then starts again, also for the same word. */
  const [tap, setTap] = useState(0);

  const openWord = useCallback((w: string) => {
    setStack((st) => (st.at(-1) === w ? st : [...st, w]));
    setTab("word");
  }, []);
  const backWord = useCallback(() => {
    setStack((st) => st.slice(0, -1));
    setTab("word");
  }, []);
  /** Another word of the text: the card starts over for it. */
  const restart = useCallback(() => {
    setStack([]);
    setTab("word");
    setTap((n) => n + 1);
  }, []);
  /** The card closed: the next one opens with nothing stacked. */
  const close = useCallback(() => setStack([]), []);
  useBackClose(stack.length > 0, backWord);
  return { stack, tab, setTab, tap, openWord, backWord, restart, close };
}

/** The words of the reader's card: the text's word, and the one opened from the card. */
export function useCardWords(
  textId: string,
  data: ReadingView | null | undefined,
  selected: number | null,
  stack: readonly string[],
  /** Off, it keeps what it has and asks for nothing. */
  enabled = true,
) {
  const services = useServices();
  // The query data always belongs to the current key; keepPreviousData only avoids a flash, so
  // placeholder data (the previously selected word) is treated as "still loading".
  const inspect = useQuery({
    queryKey: ["inspect", textId, selected],
    queryFn: () => services.inspect(textId, selected as number),
    enabled: enabled && selected !== null,
    placeholderData: keepPreviousData,
  });
  const entry: InspectorEntry | null =
    selected !== null && !inspect.isPlaceholderData ? (inspect.data ?? null) : null;
  const opened = stack.at(-1) ?? null;
  const openedEntry = useQuery({
    queryKey: ["inspect-word", opened],
    queryFn: () => services.inspectWord(opened as string),
    enabled: enabled && opened !== null,
  });
  /** What the card shows: the word opened from the card, else the text's word. */
  const shown: InspectorEntry | null = opened ? (openedEntry.data ?? null) : entry;
  /** What the page's form is ("doet … open (present, ze)"), for the text's own word. */
  const line = !opened && selected !== null && data ? formLine(data.tokens, selected) : null;
  const token = selected !== null ? data?.tokens[selected] : undefined;
  // A tapped particle ("open" of "doet … open") speaks for its verb.
  const pos = data?.tokens[token?.particle_of ?? -1]?.pos ?? token?.pos;
  const formInfo = line ? { ...line, pos } : null;
  return { inspect, entry, opened, openedEntry, shown, formInfo };
}
