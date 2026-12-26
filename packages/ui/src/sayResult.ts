import { createContext } from "react";

/** What a screen reader is told. A part with `nl` is Dutch, and is read as Dutch. */
export type Said = string | readonly (string | { nl: string })[];

/** Says a text in LessonFrame's live region; returns the way to take it back. */
export const SayResult = createContext<((said: Said) => () => void) | null>(null);
