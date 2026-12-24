import type { FlowAnchor } from "./flowAnchor.js";

/** The words on screen, and from where they can count as read. */
export interface ScreenWords {
  /** Token index of the first word or open blank on screen, and of the last. */
  first: number;
  last: number;
  /** Token index of the learner's word, which a new cut of the pages keeps on the screen. */
  i: number;
  /**
   * The character from which this screen counts. A new cut can start the page with earlier words,
   * which the learner did not go to: they count once the learner turns or scrolls to them.
   */
  from: number;
}

/**
 * The words of `a`, after `was`. The learner did not move when the word they are at is the same,
 * or the same words show, or `stays` says so (Scroll, when the lines moved). `opened`: the text
 * opened at this character.
 */
export function screenWords(
  was: ScreenWords | null,
  a: FlowAnchor | null,
  charOf: (i: number) => number | undefined,
  { opened, stays = false }: { opened?: number | undefined; stays?: boolean } = {},
): ScreenWords | null {
  if (a?.first == null || a.last == null) return null;
  const { first, last } = a;
  if (was && (stays || was.i === a.i || (was.first === first && was.last === last)))
    return { ...was, first, last };
  return { first, last, i: a.i, from: opened ?? charOf(first) ?? 0 };
}
