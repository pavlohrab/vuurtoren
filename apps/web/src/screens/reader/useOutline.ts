import { useMemo } from "react";
import { cleanOutline, guessOutline, shouldGuessOutline } from "@app/core";
import type { OutlineEntry } from "@app/core";
import type { StoredText } from "@app/db";

/**
 * The headings of a text: its stored outline, cleaned against the content; else the guess, for
 * an old imported text that has none; else none. The guess is only shown, never written.
 */
export function useOutline(text: StoredText | undefined): OutlineEntry[] {
  const id = text?.id;
  const content = text?.content ?? "";
  const outline = text?.outline;
  const guess = text ? shouldGuessOutline(text) : false;
  // A refetch gives an equal outline as a new array: compare it by value.
  const outlineKey = outline ? JSON.stringify(outline) : null;
  return useMemo(() => {
    if (outline) return cleanOutline(content, outline);
    return guess ? guessOutline(content) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- outlineKey stands for outline
  }, [id, content, outlineKey, guess]);
}
