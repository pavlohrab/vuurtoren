import { createContext } from "react";

/** Says a text in LessonFrame's live region; returns the way to take it back. */
export const SayResult = createContext<((text: string) => () => void) | null>(null);
