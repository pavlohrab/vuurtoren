import { plural } from "../../format.js";

/**
 * The line under a cover: "about A2 · 12 new words", "about A2" when nothing is new, "12 new words"
 * when there is no level, null when there is neither.
 */
export function coverLine(
  level: string | null | undefined,
  newWords: number | null | undefined,
): string | null {
  const parts = coverLines(level, newWords);
  return parts.length ? parts.join(" · ") : null;
}

/** The same, one part per line, as the shelves show it (it fits under a phone's cover). */
function coverLines(
  level: string | null | undefined,
  newWords: number | null | undefined,
): string[] {
  return [
    level ? `about ${level}` : null,
    newWords ? `${newWords} new ${newWords === 1 ? "word" : "words"}` : null,
  ].filter((x): x is string => !!x);
}

/** The one line under a cover on a shelf. */
export function shelfLine(t: {
  waiting: boolean;
  finished: boolean;
  newWords: number | null | undefined;
  /** Reading was started. */
  started: boolean;
  minutes: number;
}): string {
  if (t.waiting) return "Waiting for your computer";
  if (t.finished) return "Finished";
  if (t.newWords) return `${t.newWords} new ${t.newWords === 1 ? "word" : "words"}`;
  return `${plural(t.minutes, "minute")}${t.started ? " left" : ""}`;
}

/** The one line under a story: how long it takes, or where you are in it. */
export function storyLine(s: {
  finished: boolean;
  /** Minutes left of a story that was started, else null. */
  left: number | null;
  /** Opened before: it is one of your texts. */
  opened: boolean;
  minutes: number;
}): string {
  if (s.finished) return "Finished";
  if (s.left !== null) return `${plural(s.left, "minute")} left`;
  return s.opened ? "In your texts" : plural(s.minutes, "minute");
}

/** The pair palette (the side by side colours), of which the texts' covers take seven. */
/** Your texts' colours as deep covers: the pair palette without yellow and slate (muddy dark). */
const TEXT_HUES = [1, 2, 3, 4, 5, 6, 8];

/** A text's cover colour, picked from its id so it stays the same everywhere. */
export function textHue(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `var(--pair-hue-${TEXT_HUES[h % TEXT_HUES.length]})`;
}
