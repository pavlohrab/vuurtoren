import { useMemo } from "react";
import { cleanOutline, guessOutline, shouldGuessOutline } from "@app/core";
import type { OutlineEntry } from "@app/core";
import type { StoredText } from "@app/db";

/**
 * The headings of a text: its stored outline, cleaned against the content; else the guess, for
 * an old imported text that has none; else none. The guess is only shown, never written.
 */
export function useOutline(text: StoredText | undefined): OutlineEntry[] {
  const content = text?.content ?? "";
  const guess = text ? shouldGuessOutline(text) : false;
  // A refetch gives an equal outline as a new array: keep it by value.
  const outlineKey = text?.outline ? JSON.stringify(text.outline) : null;
  const outline = useMemo(
    () => (outlineKey === null ? null : (JSON.parse(outlineKey) as OutlineEntry[])),
    [outlineKey],
  );
  return useMemo(() => {
    if (outline) return cleanOutline(content, outline);
    return guess ? guessOutline(content) : [];
  }, [content, outline, guess]);
}
